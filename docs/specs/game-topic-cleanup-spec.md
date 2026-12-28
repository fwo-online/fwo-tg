# Спецификация: Автоматическая очистка старых игровых топиков Telegram

- **Статус:** Draft (на ревью)
- **Затрагиваемые слои:** `server` (`models`, `helpers`, `services/topics`, `fwo.ts`, `.env.example`), `docs/agents/`

---

## 1. Проблема и цель

Для каждого PvP-боя на арене (`createLadderGame`), боя в башне (`createTowerGame`) и PvP-боя в лесу (`createForestGame` против игрока) бот создаёт отдельный топик форума `Game #<gameId>` в супергруппе `BOT_CHAT_ID` (`server/helpers/gameHelper.ts`). По завершении боя бот вызывает `closeForumTopic`, но закрытые топики остаются в супергруппе навсегда. Со временем в Telegram-клиенте накапливаются сотни и тысячи закрытых игровых топиков, что мешает навигации по чату.

**Цели:**
1. Сохранять в MongoDB метаданные всех игровых топиков, создаваемых ботом, вместе с их жизненным циклом (`open` → `closed`).
2. Автоматически удалять через Telegram Bot API (`deleteForumTopic`) старые закрытые игровые топики по истечении настраиваемого срока хранения (**по умолчанию — 5 дней** с момента закрытия).
3. Также очищать «зависшие» открытые игровые топики (например, если сервер перезапустился во время боя или 10-секундной паузы перед `closeTopic`), если они старше TTL и соответствующий бой уже не активен в `arena.games`.
4. Гарантировать, что основной игровой канал (General-топик форума) и любые неигровые топики (changelog, анонсы, обсуждения) **никогда** не будут удалены.
5. Обеспечить бережную работу с лимитами Telegram Bot API (батчинг, паузы между вызовами, корректная обработка `429` и отсутствия прав) и чистую остановку задачи при graceful shutdown (`SIGTERM` / `SIGINT`).

### Вне скоупа (Non-goals)

- **Очистка уже накопившихся до релиза топиков:** Telegram Bot API не предоставляет метода получения списка существующих топиков форума (`getForumTopics`), а ранее `message_thread_id` игровых топиков в БД не сохранялись. Автоматическая очистка охватывает все игровые топики, созданные после выката фичи.
- **Админ-команды в Telegram** (ручной запуск чистки, просмотр статистики очереди) — управление выполняется только через автоматическое расписание и ENV-переменные.
- **Изменение логики создания топиков** (какие режимы создают топик, формат логов в топике, перенос лога в Mini App).

---

## 2. Архитектура решения

### 2.1. Жизненный цикл игрового топика

```mermaid
stateDiagram-v2
    [*] --> open: createTopic("Game #N") + registerGameTopic()
    open --> closed: closeTopic() / TOPIC_NOT_MODIFIED + markGameTopicClosed()
    open --> deleted_external: closeTopic() → TOPIC_ID_INVALID / thread not found
    closed --> deleted: cleanup job (closedAt <= now - TTL) → deleteTopic()
    open --> deleted: cleanup job (createdAt <= now - TTL && !arena.games[gameObjectId]) → deleteTopic()
    deleted --> [*]: deleteOne() из game_topics
    deleted_external --> [*]: deleteOne() из game_topics
```

---

### 2.2. Хранение состояния в MongoDB (`GameTopicModel`)

Добавляется выделенная Mongoose-модель `GameTopicModel` (`server/models/game-topic.ts`, коллекция `game_topics`). Выделенная коллекция (вместо расширения `Games`) выбрана потому, что:
- `Games` включает бои без топиков (тренировки и PvE в лесу, отправляемые в личку) и не имеет `timestamps`;
- `game_topics` содержит только активные для отслеживания игровые топики (несколько десятков–сотен записей за окно TTL) и имеет компактные индексы под выборку на очистку.

```ts
export type GameTopicStatus = 'open' | 'closed';

export interface GameTopic {
  _id: Types.ObjectId;
  chatId: string;           // String(BOT_CHAT_ID), например "-1001483444452"
  threadId: number;         // message_thread_id (> 1)
  gameId?: number;          // Game #<gameId> (для логов и диагностики)
  gameObjectId?: string;    // gameDoc._id.toString() (ключ в arena.games)
  status: GameTopicStatus;  // 'open' | 'closed'
  createdAt: Date;          // время создания топика
  closedAt: Date | null;    // время закрытия топика (null пока status === 'open')
  lastError: string | null; // текст последней нетерминальной ошибки (для диагностики)
  nextAttemptAt: Date | null; // время следующей попытки после topic-level ошибки
}
```

#### Индексы

| Индекс | Назначение |
|---|---|
| `{ chatId: 1, threadId: 1 }` (`unique: true`) | Уникальность пары чат + топик, быстрый поиск при закрытии |
| `{ chatId: 1, status: 1, closedAt: 1 }` | Выборка просроченных закрытых топиков |
| `{ chatId: 1, status: 1, createdAt: 1 }` | Выборка просроченных «зависших» открытых топиков |

После успешного удаления топика в Telegram (или при подтверждении, что топик уже удалён в Telegram) документ удаляется из `game_topics` через `deleteOne({ _id })`.

---

### 2.3. Интеграция с созданием и закрытием топиков

#### `server/helpers/channelHelper.ts`

Рядом с `createTopic` и `closeTopic` добавляется хелпер `deleteTopic`:

```ts
export async function deleteTopic(
  chat: string | number = BOT_CHAT_ID,
  thread: number,
): Promise<true> {
  return bot.api.deleteForumTopic(chat, thread);
}
```

Ошибки `deleteTopic` намеренно **не** глотаются (аналогично `closeTopic` и `broadcastRichMessage`), чтобы сервис очистки мог классифицировать `GrammyError` (`error_code`, `description`, `parameters.retry_after`).

#### `server/helpers/gameHelper.ts`

1. **Регистрация при создании:**
   В `createGame(players, options, chat)` в `Broadcast.createBroadcast(chat, gameDoc.gameId, gameDoc._id.toString())` после успешного `createTopic(...)`:
   - вызывается `registerGameTopic({ chatId: String(BOT_CHAT_ID), threadId: thread, gameId, gameObjectId })`;
   - ошибка записи в MongoDB перехватывается и логируется (`console.error`), **не** прерывая старт игры.

2. **Фиксация закрытия в `Broadcast.close()`:**
   ```ts
   async close() {
     if (!this.thread) {
       return;
     }

     const chatId = String(this.chat);
     try {
       await closeTopic(this.chat, this.thread);
       await markGameTopicClosed(chatId, this.thread);
     } catch (error) {
       if (isTopicAlreadyClosedError(error)) {
         await markGameTopicClosed(chatId, this.thread);
         return;
       }
       if (isTopicNotFoundError(error)) {
         await removeGameTopicRecord(chatId, this.thread);
         return;
       }
       console.error(`Failed to close game topic ${this.thread} in chat ${chatId}:`, error);
     }
   }
   ```
   - Если `closeTopic` вернул `TOPIC_NOT_MODIFIED` (топик уже был закрыт вручную админом) — запись всё равно переводится в `status: 'closed', closedAt: new Date()`.
   - Если `closeTopic` вернул `TOPIC_ID_INVALID` / `message thread not found` (топик уже удалён вручную) — запись сразу удаляется из `game_topics`.
   - `markGameTopicClosed(chatId, threadId, gameId?, gameObjectId?)` (после проверки `threadId > 1`) использует `updateOne({ chatId, threadId }, { $set: { status: 'closed', closedAt: now }, $setOnInsert: { createdAt: now, gameId, gameObjectId, lastError: null, nextAttemptAt: null } }, { upsert: true })` — благодаря этому даже при кратковременном сбое БД в момент `registerGameTopic` закрытый топик всё равно попадёт в очередь на очистку.
   - Если произошла сетевая/временная ошибка или контейнер перезапустился во время 10-секундной паузы `sleep(10000)` перед `broadcast.close()` — запись остаётся в `status: 'open'` и будет безопасно удалена по правилу «зависших» топиков после истечения TTL.
   - Интеграция с `maintenanceService.trackPendingWork` в `game.on('end')` не меняется: `sleep(10000)` и `broadcast.close()` по-прежнему выполняются вне `trackPendingWork`, чтобы не задерживать drain-режим на 10 секунд.

---

### 2.4. Защита основного игрового канала и неигровых топиков

Для гарантии, что основной игровой канал и любые служебные/пользовательские топики никогда не будут удалены, применяются **5 независимых уровней защиты**:

1. **Allowlist по источнику:** в коллекцию `game_topics` попадают исключительно топики, созданные ботом в `Broadcast.createBroadcast()`. Основной игровой канал (General), топик changelog, топики правил/обсуждений в БД никогда не регистрируются.
2. **Инвариант `threadId > 1`:** в супергруппах-форумах Telegram основной (General) топик имеет `message_thread_id === 1`. Любой `threadId`, не являющийся целым числом `> 1`, отклоняется и при регистрации (`registerGameTopic`), и непосредственно перед вызовом `deleteTopic`.
3. **Защита служебных топиков:** непосредственно перед удалением проверяется, что `threadId` не совпадает с:
   - `CHANGELOG_THREAD_ID` (если задан и валиден, и целевой чат changelog совпадает с `chatId` топика);
   - идентификаторами из `TOPIC_CLEANUP_PROTECTED_THREAD_IDS` (опциональный список защищённых топиков).
   Если по какой-то причине защищённый `threadId` оказался в выборке, `deleteTopic` **не** вызывается, в лог пишется `console.warn`, а ошибочная запись удаляется из `game_topics`, чтобы не перебирать её на каждом тике.
4. **Изоляция по `chatId`:** выборка на очистку фильтруется по `chatId: String(currentBotChatId)`. Даже при восстановлении дампа БД одного окружения в другое бот не станет обращаться к чужому чату.
5. **Защита активных игр:** перед удалением любого кандидата проверяется, что `doc.gameObjectId` отсутствует в `arena.games` (`!doc.gameObjectId || !arena.games[doc.gameObjectId]`). Активный бой никогда не будет удалён.

---

### 2.5. Алгоритм периодической очистки (`TopicCleanupService`)

Новый модуль `server/services/topics/gameTopicCleanup.ts` (класс/функции с инъекцией зависимостей для unit-тестов + синглтон/фабрика запуска).

#### Критерии отбора кандидатов

На момент `now = new Date()` вычисляется граница `cutoff = new Date(now.getTime() - ttlDays * 24 * 60 * 60 * 1000)`.

Запрос к `GameTopicModel.find(...)`:
```ts
{
  chatId: String(botChatId),
  $and: [
    {
      $or: [
        { status: 'closed', closedAt: { $lte: cutoff } },
        { status: 'open', createdAt: { $lte: cutoff } },
      ],
    },
    {
      $or: [
        { nextAttemptAt: null },
        { nextAttemptAt: { $lte: now } },
      ],
    },
  ],
}
```
Сортировка: `{ closedAt: 1, createdAt: 1 }`, ограничение: `.limit(batchSize)`.

#### Обработка батча

1. **Защита от реэнтерабельности:** если предыдущий запуск ещё выполняется (`isRunning === true`), новый запуск пропускается (в дополнение к гарантии no-overlap в `Bun.cron`).
2. Для каждого кандидата из батча последовательно:
   - Проверить `abortSignal.aborted` — если запрошена остановка (graceful shutdown), немедленно завершить батч.
   - Проверить защитные инварианты (`threadId > 1`, не в списке защищённых топиков). Если сработала защита — залогировать `console.warn`, удалить ошибочную запись из `game_topics` и перейти к следующей.
   - Проверить, не активна ли игра (`doc.gameObjectId && Boolean(activeGames[doc.gameObjectId])`). Если игра ещё активна — пропустить до следующего тика.
   - Вызвать `deleteTopic(doc.chatId, doc.threadId)`.
   - **Успех:** удалить запись из `game_topics` (`deleteOne({ _id: doc._id })`), увеличить счётчик `deleted`.
   - **Ошибка:** классифицировать ошибку Telegram API (см. таблицу ниже).
   - Если это не последний элемент батча и не получен сигнал прерывания — выждать паузу `delayMs` (с поддержкой немедленного прерывания по `abortSignal`).
3. По итогам батча, если было обработано `> 0` записей (удалено, пропущено или с ошибками), вывести краткую итоговую строку в лог (`[TopicCleanup] Deleted N topics, alreadyGone: M, skipped: K, errors: E`). При пустой выборке логи не зашумляются.

#### Классификация ошибок Telegram Bot API

Проверка выполняется по `error_code` и `description` объекта `GrammyError` (или duck-typed аналога для тестов):

| Категория | Признаки ошибки | Действие |
|---|---|---|
| **Топик уже удалён** | `error_code === 400` и `description` матчит `/message thread not found\|TOPIC_ID_INVALID/i` | Считать удалённым; удалить запись из `game_topics` (`alreadyGone++`), продолжить батч |
| **Rate limit (FloodWait)** | `error_code === 429` | Залогировать `console.warn` с `parameters.retry_after`; **прервать текущий батч**, записи не менять (доудалятся на следующем тике) |
| **Нехватка прав / фатальная ошибка чата** | `error_code === 403` или `error_code === 400` с `/not enough rights\|CHAT_ADMIN_REQUIRED\|chat not found\|BOT_WAS_KICKED/i` | Залогировать `console.error` с указанием на необходимость права `can_delete_messages`; **прервать текущий батч**, записи сохранить в БД |
| **Прочие ошибки (сеть, 5xx, прочий 400)** | Все остальные ошибки | Залогировать `console.error`, обновить на документе `lastError` и `nextAttemptAt = now + 6h` (исключает head-of-line blocking батча), продолжить батч |

> **Почему при `429` батч прерывается, а не ждёт `retry_after`?**
> `retry_after` в Telegram может достигать сотен секунд. Прерывание батча с продолжением на следующем часовом тике не держит длительных таймеров, не создаёт давления на API и не задерживает graceful shutdown.

---

### 2.6. Интеграция в жизненный цикл сервера (`server/fwo.ts`)

1. **Запуск:** в коллбэке `connect(async () => { ... })` рядом с `scheduleResetTower()` и `scheduleResetContracts()` вызывается `scheduleTopicCleanup()`.
   - Используется встроенный `Bun.cron(cronExpression, handler)` (аналогично `contractsHelper.ts` и `towerHelper.ts`).
   - Если `TOPIC_CLEANUP_ENABLED` выключен — задача не регистрируется.
   - Обработчик внутри `Bun.cron` полностью обёрнут в `try / catch`, чтобы исключения не приводили к `unhandledRejection` (см. поведение `Bun.cron`).
2. **Graceful shutdown:** в `gracefulProcessExit(signal)` вызывается `await stopTopicCleanup()` **до** `bot.stop()` и `mongoose.disconnect()`:
   - вызывает `cronJob.stop()` (новые тики не стартуют);
   - вызывает `abortController.abort()` (мгновенно прерывает паузу `delayMs` и запрещает переход к следующему топику батча);
   - дожидается завершения текущего выполняемого шага (если батч был активен), чтобы гарантировать отсутствие обращений к MongoDB после `mongoose.disconnect()`.

---

## 3. Конфигурация (ENV-переменные)

Все параметры имеют безопасные значения по умолчанию и документируются в `server/.env.example`:

| Переменная | По умолчанию | Описание |
|---|---|---|
| `TOPIC_CLEANUP_ENABLED` | `true` при `NODE_ENV === 'production'`, иначе `false` | Включение/отключение периодической очистки топиков (`true` / `false`), по аналогии с `CHANGELOG_ENABLED` |
| `TOPIC_CLEANUP_TTL_DAYS` | `5` | Возраст топика в днях (от `closedAt` для закрытых, от `createdAt` для зависших открытых), после которого он удаляется. Допустимы положительные числа (`> 0`); невалидное значение логирует `warn` и сбрасывается к `5` |
| `TOPIC_CLEANUP_CRON` | `@hourly` | Расписание запуска `Bun.cron`. При невалидном выражении логируется `warn` и используется `@hourly` |
| `TOPIC_CLEANUP_BATCH_SIZE` | `20` | Максимум топиков, удаляемых за один тик (целое число `1..100`). При дефолтных `20` и `@hourly` пропускная способность — до 480 топиков/сутки без риска FloodWait |
| `TOPIC_CLEANUP_DELAY_MS` | `1500` | Пауза в миллисекундах между последовательными вызовами `deleteForumTopic` (целое число `>= 0`) |
| `TOPIC_CLEANUP_PROTECTED_THREAD_IDS` | *(пусто)* | Опциональный список дополнительных защищённых `message_thread_id` через запятую, которые никогда не удаляются (в дополнение к General `1` и `CHANGELOG_THREAD_ID`) |

---

## 4. Операционные требования

> [!IMPORTANT]
> **Права бота в Telegram-супергруппе (`BOT_CHAT_ID`)**
>
> Для создания и закрытия топиков (`createForumTopic`, `closeForumTopic`) боту достаточно права администратора **`can_manage_topics`**.
> Для удаления топиков через `deleteForumTopic` Telegram Bot API **дополнительно требует право администратора `can_delete_messages`** в супергруппе.
>
> Перед включением в `test` и `prod` необходимо убедиться, что у бота в настройках администратора супергруппы включено право **«Удаление сообщений» (`can_delete_messages`)**. Если право не выдано, очистка будет безопасно пропускать батч, писать ошибку в лог и сохранять записи в БД до момента выдачи права.

---

## 5. Структура модулей

Новые файлы:
- `server/models/game-topic.ts` — Mongoose-модель `GameTopicModel` (коллекция `game_topics`) и типы `GameTopic`, `GameTopicStatus`.
- `server/services/topics/gameTopicCleanup.ts` — регистрация/закрытие записей (`registerGameTopic`, `markGameTopicClosed`, `removeGameTopicRecord`), парсинг конфига, `cleanupExpiredGameTopics`, планировщик `scheduleTopicCleanup` / `stopTopicCleanup`.
- `server/services/topics/gameTopicCleanup.test.ts` — unit-тесты.

Изменяемые файлы:
- `server/helpers/channelHelper.ts` — добавление `deleteTopic()`.
- `server/helpers/gameHelper.ts` — вызов `registerGameTopic()` при создании топика и `markGameTopicClosed()` / обработка ошибок в `Broadcast.close()`.
- `server/fwo.ts` — запуск `scheduleTopicCleanup()` при старте и вызов `stopTopicCleanup()` в `gracefulProcessExit()`.
- `server/.env.example` — документация новых ENV-переменных.
- `docs/agents/server-patterns.md` — краткое описание подсистемы очистки игровых топиков (в PR #2 при реализации).

---

## 6. План тестирования (для PR #2)

Unit-тесты (`server/services/topics/gameTopicCleanup.test.ts`):
1. **Конфигурация:**
   - дефолтное включение в `NODE_ENV=production` и выключение в `development`/`test`; явные `true`/`false`;
   - валидация `TOPIC_CLEANUP_TTL_DAYS`, `TOPIC_CLEANUP_BATCH_SIZE`, `TOPIC_CLEANUP_DELAY_MS`, `TOPIC_CLEANUP_CRON` и fallback при невалидных значениях;
   - парсинг `TOPIC_CLEANUP_PROTECTED_THREAD_IDS` и учёт `CHANGELOG_THREAD_ID`.
2. **Регистрация и закрытие:**
   - `registerGameTopic` игнорирует `threadId <= 1` и сохраняет корректную запись с `status: 'open'`;
   - `markGameTopicClosed` переводит запись в `status: 'closed'` с `closedAt`;
   - `Broadcast.close()` при `TOPIC_NOT_MODIFIED` всё равно помечает запись закрытой, а при `TOPIC_ID_INVALID` удаляет запись из БД.
3. **Отбор и удаление кандидатов:**
   - удаляет закрытые топики с `closedAt <= now - 5d` и не трогает более свежие;
   - удаляет «зависшие» открытые топики с `createdAt <= now - 5d`, если `gameObjectId` отсутствует в `arena.games`;
   - **не** удаляет открытый топик, если `gameObjectId` присутствует в `arena.games`;
   - фильтрует строго по текущему `chatId` (не трогает топики другого чата).
4. **Защита основного канала и защищённых топиков:**
   - никогда не вызывает `deleteTopic` для `threadId === 1` (General), `CHANGELOG_THREAD_ID` и ID из `TOPIC_CLEANUP_PROTECTED_THREAD_IDS`.
5. **Обработка ошибок Telegram API:**
   - `400 TOPIC_ID_INVALID` / `message thread not found` → удаляет запись из БД и продолжает батч;
   - `429 Too Many Requests` → прерывает текущий батч, оставшиеся записи не трогает;
   - `403` / `400 not enough rights` → прерывает текущий батч, записи сохраняет в БД;
   - сетевая/5xx ошибка → ставит `nextAttemptAt` (+6h) и `lastError`, продолжает обработку остальных записей батча.
6. **Конкурентность и остановка:**
   - повторный вызов при активном батче пропускается (`isRunning` guard);
   - прерывание по `AbortSignal` останавливает цикл и паузу между удалениями без новых вызовов `deleteTopic`.
