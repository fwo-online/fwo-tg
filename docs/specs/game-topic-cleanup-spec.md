# Спецификация: Автоматическая очистка старых игровых топиков Telegram

- **Статус:** Draft (на ревью)
- **Затрагиваемые слои:** `server` (`models/game.ts`, `api/game.ts`, `helpers/channelHelper.ts`, `helpers/gameHelper.ts`, `helpers/topicCleanupHelper.ts`, `fwo.ts`)

---

## 1. Проблема и цель

Для каждого PvP-боя на арене, боя в башне и PvP-боя в лесу бот создаёт отдельный топик форума `Game #<gameId>` в супергруппе `BOT_CHAT_ID`. После завершения боя топик закрывается (`closeForumTopic`), но остаётся в списке топиков навсегда — со временем их скапливается слишком много.

**Цель:** автоматически удалять старые игровые топики старше **5 дней** (константа в коде), не затрагивая основной игровой канал и неигровые топики.

### Вне скоупа
- Удаление топиков, созданных до выката этой фичи (Telegram Bot API не умеет запрашивать список существующих топиков, а ранее `message_thread_id` в БД не сохранялся).
- Настройка через ENV и админ-команды в Telegram.

---

## 2. Решение

### 2.1. Сохранение `threadId` в существующей модели `GameModel`

Без создания новой коллекции — расширяем `server/models/game.ts`:
- добавляем опциональное поле `threadId?: number` (`index: true`);
- включаем `{ timestamps: true }` в опциях схемы (автоматическое поле `createdAt`).

При старте боя в `server/helpers/gameHelper.ts`, если `Broadcast.createBroadcast()` создал топик (`thread > 1`), сохраняем `threadId` в созданный `gameDoc` через хелпер в `server/api/game.ts` (`setGameThreadId`). Ошибка записи логируется и не ломает старт игры.

> **Почему `createdAt`, а не отдельный `closedAt`:**
> Бой длится минуты, не 5 дней. Ориентация на `createdAt` одновременно покрывает и штатно закрытые топики, и «зависшие» открытые топики (если сервер перезапустился до `closeTopic()`), без лишних полей и записей в БД.

### 2.2. Хелпер удаления в `server/helpers/channelHelper.ts`

Рядом с `createTopic` и `closeTopic` добавляем:

```ts
export async function deleteTopic(chat: string | number = BOT_CHAT_ID, thread: number) {
  return bot.api.deleteForumTopic(chat, thread);
}
```

### 2.3. Ежедневная очистка (`server/helpers/topicCleanupHelper.ts`)

По аналогии с `contractsHelper.ts` и `towerHelper.ts` регистрируем `Bun.cron('@daily', ...)` (вызывается в `server/fwo.ts` при старте).

Константы:
- `TOPIC_TTL_DAYS = 5`
- `DELETE_DELAY_MS = 1000` (пауза между запросами к Telegram API)

Алгоритм `cleanupOldGameTopics()`:
1. Выбрать из `GameModel` игры с `threadId: { $gt: 1 }` и `createdAt: { $lte: now - 5 дней }`.
2. Для каждой записи последовательно:
   - пропустить, если игра всё ещё активна в `arena.games[game.id]`;
   - пропустить, если `threadId` совпадает с `CHANGELOG_THREAD_ID` (если переменная задана);
   - вызвать `deleteTopic(BOT_CHAT_ID, game.threadId)`;
   - при успехе — очистить поле в БД (`$unset: { threadId: 1 }`);
   - при ошибке Telegram API:
     - `400` с `message thread not found` / `TOPIC_ID_INVALID` (топик уже удалён вручную) → очистить `threadId` в БД и продолжить;
     - `429` (rate limit) или `403` / `not enough rights` → залогировать ошибку и прервать текущий цикл (повторится на следующий день);
     - прочие ошибки → залогировать и перейти к следующей записи;
   - выждать `DELETE_DELAY_MS` перед следующим удалением.
3. Весь обработчик обёрнут в `try / catch`, чтобы исключения не роняли процесс в `Bun.cron`.

### 2.4. Защита основного игрового канала

Основной игровой канал (General-топик форума) и любые служебные/ручные топики не могут быть удалены, потому что:
- в `GameModel.threadId` записываются только топики, созданные ботом под конкретный бой;
- фильтр и запись проверяют `threadId > 1` (General-топик в Telegram всегда имеет `id = 1`);
- дополнительно пропускается `CHANGELOG_THREAD_ID`, если он настроен.

---

## 3. Требования к правам бота

> [!IMPORTANT]
> Для вызова `deleteForumTopic` боту в супергруппе `BOT_CHAT_ID` требуется право администратора **`can_delete_messages`** (в дополнение к уже выданному `can_manage_topics`). Без него очистка будет логировать ошибку и оставлять `threadId` в БД до выдачи права.

---

## 4. Затрагиваемые файлы (для PR #2)

- `server/models/game.ts` — поле `threadId?: number` и `{ timestamps: true }`.
- `server/api/game.ts` — хелпер `setGameThreadId(id, threadId)`.
- `server/helpers/channelHelper.ts` — `deleteTopic()`.
- `server/helpers/gameHelper.ts` — сохранение `threadId` после создания топика.
- `server/helpers/topicCleanupHelper.ts` — `cleanupOldGameTopics()` и `scheduleCleanupGameTopics()`.
- `server/helpers/topicCleanupHelper.test.ts` — unit-тесты (выборка по TTL, пропуск активных игр / `threadId <= 1` / `CHANGELOG_THREAD_ID`, обработка `TOPIC_ID_INVALID`, `429`, `403`).
- `server/fwo.ts` — вызов `scheduleCleanupGameTopics()` при старте.
