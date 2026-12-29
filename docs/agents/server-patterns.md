# Серверные паттерны

## CharacterService

Файл: `server/arena/CharacterService/CharacterService.ts`

**Это НЕ PlayerService (игрок в бою).** CharacterService — обёртка над Mongoose-документом `Char`, представляет персонажа вне боя.

### Ключевые методы

| Метод | Описание |
|---|---|
| `static getCharacter(owner)` | Загружает **активного** персонажа по tgId. Фильтр: `{ owner, active: true, deleted: false }` |
| `static getCharacterById(id)` | Загружает персонажа по `_id` (без фильтра `active`). Используется для списков, игр |
| `static getAllCharacters(owner)` | Все не-удалённые персонажи пользователя. Синхронизирует `active` с кешем |
| `saveToDb(session?)` | Сохраняет **все** поля персонажа в БД (опциональный `ClientSession` для транзакции) |
| `save(query, session?)` | Частичное обновление через `updateCharacter` |
| `remove()` | Soft-delete (`deleted: true`) + авто-активация другого персонажа (под `owner`-локом) |
| `activate()` | Делает персонажа активным, деактивирует остальных и помечает их инстансы в кеше `active: false` (не удаляя из кеша) |
| `batchSave(fn)` | Объединяет `save()/saveToDb()` внутри `fn` в один запрос (состояние батча хранится в `AsyncLocalStorage`, а не на инстансе) |
| `toObject()` | Возвращает `Character` для API |

**Ошибки сохранения:** `save()` и `saveToDb()` пробрасывают ошибку БД наверх (после `console.error`), чтобы клиент не получал `200 OK` при несохранённых данных. Fire-and-forget вызовы должны сами ловить ошибку (`.catch(...)`).

### in-memory поля
```typescript
mm: { status?, time? }    // matchmaking статус и время
isBot: boolean             // true для ботов/монстров
towerID, forestID          // ID текущей башни/леса
gameId                     // ID текущей игры (get/set через mm.status)
```

### Кеш `arena.characters`

```typescript
// Глобальный объект, ключ — character._id.toString()
arena.characters[id] = CharacterService

// Жизненный цикл:
// - Добавляется при getCharacter / getCharacterById / getAllCharacters
// - Удаляется только при remove()
// - activate() помечает остальные инстансы пользователя active: false, не удаляя их
//   (инстанс может участвовать в бою/башне/лесу и не должен создаваться заново)
// - getAllCharacters синхронизирует active с БД
```

**Singleflight:** параллельные `getCharacter(owner)` / `getCharacterById(id)` на холодный кеш дедуплицируются через `inFlight`-промисы, после `await` кеш проверяется повторно — дубли инстансов не создаются.

**Важно**: кеш хранит `CharacterService`, у которого `charObj.active` может устареть. `getAllCharacters()` обновляет `cached.charObj.active` из БД.

### Локи и атомарные обновления

`server/utils/keyedLock.ts` — in-memory `KeyedLock` (FIFO-очередь по ключу, реентерабельность через `AsyncLocalStorage`, несколько ключей сортируются для защиты от дедлоков).

| Ключ | Где используется |
|---|---|
| `owner:<tgId>` | `createCharacter`, `activate`, `remove` (жизненный цикл персонажа) |
| `character:<id>` | `CharacterResources.addResources/takeResources`, прокачка (`increaseAttributes`, `MagicService`, `SkillService`, `PassiveSkillService`, `BranchService`), `CharacterQuests.claimContract/updateContractProgress/updateForestContractProgress`, ленивая генерация контрактов в `GET /contracts`, операции `MarketItemService` (для покупки — сразу два ключа buyer + seller) |

- `claimContractReward(id, idx, goal, reward)` в `api/character.ts` — условный атомарный `findOneAndUpdate` (`claimed: false` + `progress >= goal`), который в том же запросе помечает `claimed: true` и начисляет награду (`$inc` золота/опыта/бонуса/`free`/компонентов). Защищает от повторной выдачи даже между процессами и не оставляет частичных изменений; кэш синхронизируется через `resources.applyRewardToCache()` после успешного апдейта.
- `MarketItemService.buyMarketItem` выполняет пометку лота проданным и изменения ресурсов/инвентаря в `mongoose.connection.transaction()`: `session` передаётся в `updateCharacter`/`saveToDb` и `resources.takeResources/addResources`, `inventory.addItem`. При ошибке или ретрае колбэка кэш персонажей откатывается из снимков `resources.snapshot()/restore()`. `removeMarketItem` удаляет лот через `findOneAndDelete({ sold: false })`.

### Индексы `CharModel`

В `server/models/character.ts` объявлены индексы:
- `{ owner: 1, deleted: 1 }` — ускоряет поиск персонажей владельца;
- partial unique `one_active_character_per_owner` на `{ owner: 1 }` с `{ active: true, deleted: false }` — гарантия одного активного персонажа на уровне БД;
- `{ deleted: 1, psr: -1, 'statistics.games': 1 }` — ладдер.

Миграция `server/migrations/20261228_001_dedupe_active_characters.ts` перед созданием unique-индекса оставляет у каждого владельца одного активного персонажа (наибольший `exp`, затем более новый `_id`) и вызывает `CharModel.syncIndexes()`.

## API layer (`server/api/`)

Все DB-операции над персонажем — **только через `server/api/character.ts`**:

| Функция | DB-операция | Примечание |
|---|---|---|
| `findCharacter(query)` | `findOne` + populate + toObject | Добавляет `deleted: false` |
| `findCharacters(query)` | `find` + populate + toObject | Без `.lean()` (нужны виртуалы) |
| `hasCharacter(query)` | `exists` | Добавляет `deleted: false, active: true` |
| `createCharacter(obj)` | `create` + деактивация остальных | Убирает старый лимит «1 на owner» |
| `updateCharacter(id, query)` | `findByIdAndUpdate` | |
| `claimContractReward(id, idx, goal, reward)` | `findOneAndUpdate` | Условная пометка `claimed: true` + атомарное начисление награды `$inc` (защита от дюпа награды) |
| `removeCharacter(id)` | `findOneAndUpdate({ deleted: true })` | Soft-delete |
| `deactivateOtherCharacters(owner, excludeId)` | `updateMany` | Явный `new Types.ObjectId(excludeId)` |
| `activateCharacter(id)` | `findByIdAndUpdate` | |
| `activateAnyCharacter(owner)` | `findOne` + деактивация остальных + `updateOne` | Для авто-активации после удаления; оставляет ровно одного активного |
| `getCharactersByPSR()` | `find` + sort + limit | Ладдер |

## Middleware

### userMiddleware (`server/server/middlewares/userMiddleware.ts`)
- Извлекает Telegram init data из заголовка `Authorization: tma <raw>`
- Валидирует через `@tma.js/init-data-node`
- Сохраняет `user` в контекст Hono (`c.get('user')`)

### characterMiddleware (`server/server/middlewares/characterMiddleware.ts`)
- Вызывает `CharacterService.getCharacter(user.id)` (только активный)
- Если активный персонаж не найден (`Персонаж не найден`) → `HTTPException(404)` с сообщением `Персонаж не найден`
- На другие ошибки загрузки персонажа → `HTTPException(500)` с сообщением `Не удалось загрузить персонажа`
- Сохраняет `character` в контекст (`c.get('character')`)
- `401` по-прежнему возвращает `userMiddleware` при невалидной или отсутствующей Telegram-авторизации

## HTTP роуты персонажа

Файл: `server/server/character.ts`

```
POST   /character              → userMiddleware → создать (деактивирует старых)
GET    /character/my           → userMiddleware → список своих (все, не только активные)
PATCH  /character/:id/activate → userMiddleware → переключить активного
--- characterMiddleware ---
GET    /character              → активный персонаж
DELETE /character              → удалить активного
PATCH  /character/attributes   → изменить характеристики
GET    /character/dynamic-attributes → расчёт динамических атрибутов
PATCH  /character/notification-settings → настройки уведомлений
GET    /character/list?ids=…   → публичные объекты по ID
```

## WebSocket

### middleware (`server/server/ws/character.ts`)
- Валидирует токен (как userMiddleware)
- Вызывает `CharacterService.getCharacter(user.id)` (активный)
- Сохраняет в `socket.data.character`
- Отклоняет множественные подключения (`checkActiveConnection`)
- Все отказы авторизации (`User not found`, `No multiple connections`, `Character not found`, ошибки `validateToken`) логируются через `console.warn`
- Любое исключение (включая не-`Error`) передаётся в `next(Error)`: не-`Error` логируется через `console.error` и оборачивается в `Error('Unexpected auth error')`, поэтому handshake не зависает

### Обработчики
- `character` — отправляет `character.toObject()` клиенту
- `lobby:*` — вход/выход из лобби, старт/стоп поиска игры
- `game:*` — действия в бою
- `tower:*`, `forest:*` — аналогично
- `chat:*` (`server/server/ws/chat.ts`) — общий чат: при подключении сокет входит в `chat:global`; `chat:history` (ack) отдаёт последние 30 сообщений/страницу по курсору `before`; `chat:send` (ack) валидирует, проверяет rate limit, сохраняет и рассылает `chat:new` в комнату канала.

## Чат (in-app)

- Модель: `server/models/chat-message.ts` (`chat_messages`): `channel` (`'global'` или `game:<id>`), `author { id, nick, clan? }`, `text`, `createdAt`, `expiresAt?`, `deletedAt?`; индексы `{ channel: 1, createdAt: -1 }` и sparse TTL `expiresAt` (`expireAfterSeconds: 0`).
- Логика: `server/services/chat/ChatService.ts` — `ChatService` с инжектируемыми `ChatRepository`, `SlidingWindowRateLimiter`, часами; репозиторий по умолчанию (`mongoChatRepository`) работает с `ChatMessageModel`. `history()` отдаёт `ChatHistoryPayload { channel, messages, hasMore }` (ASC, страница 30, курсор `before`), `send()` санитизирует текст (`validateChatText` из `@fwo/shared`), проверяет rate limit 10 сообщений / 60 с на ключ `owner:channel`, пишет в БД. В фазе 3 поддерживается только канал `'global'`; `game:*` отклоняется `ValidationError`.
- Общие типы, константы и чистые хелперы (`sanitizeChatText`, `ChatTextSchema`, `validateChatText`, `getChatRoom`) — `shared/chat/index.ts`; WS-события `chat:history`/`chat:send`/`chat:new` — `shared/shared/message.ts`.
- Клиент: чистая логика — `client/src/lib/chat/chat.ts`, рун-стор `useChat()` — `client/src/lib/chat/chat.svelte.ts`, шторка `ChatDrawer.svelte` (на `svelte-bottom-sheet@3.0.0-rc.2`) монтируется в `client/src/routes/(app)/+layout.svelte`. Первичная история и пагинация — через ack `chat:history`; непрочитанные растут только при закрытой шторке; BackButton при открытой шторке показывает кнопку и закрывает шторку (`useBackButton` с опциями `onBack`/`isForcedVisible`).

## Режим обслуживания и Graceful Shutdown

Файлы: `server/services/maintenance/MaintenanceService.ts`, `server/services/maintenance/index.ts`, `server/bot/maintenanceHandler.ts`, `server/fwo.ts`.

- `MaintenanceService` управляет состояниями `running` → `draining` → `ready` (in-memory; после рестарта контейнера процесс всегда запускается в `running`).
- `initMaintenance()` вызывается при старте сервера в `server/fwo.ts`, подписывается на `GameService.emitter`, `ForestService.emitter`, `TowerService.emitter` и подключает очистку PvP-сессий леса (`ForestEnemyPlayerHandler.clearAllSessions()`).
- В режиме `draining` / `ready`:
  - `MatchMakingService.validate()` отклоняет новые заявки до инкремента `playerAttempts`, `clearAllQueues()` очищает очереди без спама `'pull'` в игровой канал;
  - `forest:enter` отклоняет новые походы;
  - `ForestEnemyPlayerHandler.matchPlayers()` не создаёт новые PvP-встречи в лесу;
  - активные бои, походы и башни доигрываются естественно, а асинхронные окна создания/сохранения защищены `maintenanceService.trackPendingWork(...)` (включая прямой запуск `practice`, `game.on('end')`, `ForestService.endForest()` и `TowerService.endTower()`) + settle-таймером `1500 ms`.
- В Telegram администраторам и создателям основного канала (`BOT_CHAT_ID` из `BOT_CHATID`, проверка через `getChatMember`; не `ADMIN_IDS`/`DEPLOY_ADMIN_IDS`) строго в личке и fail-closed доступна команда `/maintenance [status|start|cancel]` и callback-кнопки `maint:*` с уведомлением при переходе в `ready` и опциональной безопасной эвакуацией леса (`evacuateForests()`).
- `GET /health` возвращает `{ ok: true, state, active: { games, forests, towers } }`.
- `server/fwo.ts` перехватывает `SIGTERM` / `SIGINT`, останавливая `bot.stop()`, `io.close()`, `httpServer.stop()`, ожидая активные записи в БД (`maintenanceService.waitForPendingWork(5000)`) и закрывая соединение `mongoose.disconnect()` с общим таймаутом 8s.
