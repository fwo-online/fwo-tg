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
| `persistUpdate(query, { filter?, session? })` | Атомарное точечное обновление: `updateCharacter`/`updateCharacterIf` с `$inc`, `$set`/`$unset`/`$push`/`$pull`/`$addToSet` и dotted-путями. Опциональный `filter` — условный `findOneAndUpdate`, возвращает `null`, если guard не выполнен. С MongoDB `returnDocument: 'after'` синхронизирует скалярные поля кеша из ответа БД (`syncFromDocument`, кроме populated-связей `items`/`equipment`/`clan`). Боты пропускают БД и применяют апдейт локально (`applyCharacterUpdate`) |
| `remove()` | Soft-delete (`deleted: true`) + авто-активация другого персонажа (под `owner`-локом) |
| `activate()` | Делает персонажа активным, деактивирует остальных и помечает их инстансы в кеше `active: false` (не удаляя из кеша) |
| `toObject()` | Возвращает `Character` для API |

**Ошибки сохранения:** `persistUpdate()` пробрасывает ошибку БД наверх (после `console.error`), чтобы клиент не получал `200 OK` при несохранённых данных. Fire-and-forget вызовы должны сами ловить ошибку (`.catch(...)`).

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
| `character:<id>` | `CharacterResources.addResources/takeResources`, прокачка (`increaseAttributes`, `MagicService`, `SkillService`, `PassiveSkillService`, `BranchService`), `CharacterQuests.claimContract/updateContractProgress/updateForestContractProgress`, ленивая генерация контрактов в `GET /contracts`, `updatePenalty`/`leaveClan`, операции `MarketItemService` (для покупки — сразу два ключа buyer + seller) |

- **Ресурсы (`CharacterResources`):** начисления идут через `$inc` (золото/опыт/бонус/`free`/компоненты dotted-путями), списания — `$inc` с отрицательными значениями и guard-фильтром `$gte` по каждому списываемому полю. Если guard не выполнен, `persistUpdate` возвращает `null` и бросается `ValidationError('Недостаточно ресурсов')` — двойное списание и потерянные обновления исключены. `takeResources` нормализует компоненты перед проверкой и апдейтом; `snapshot()/restore()` сохраняют `vigor: undefined`, если поле ещё не инициализировано.
- **Статистика и прогресс:** `CharacterPerformance` обновляет `statistics.*` через `$inc`, PSR — через `$set`; `CharacterAttributes.increaseAttributes` одним условным апдейтом (`$inc` дельт `harks.<attr>` + `$inc free` с фильтром `free: { $gte }`); изучение магии/умений/пассивок — один условный апдейт с guard-фильтром ожидаемого предыдущего уровня (`{ $in: [null, 0] }` для 1-го уровня) и `bonus: { $gte }`; прогресс контрактов — dotted-пути `contracts.<idx>.progress` через `$set`.
- **Достижения (`AchievementService`):** один условный апдейт с `$addToSet` (`claimedAchievements`, `unlockedTitles`) + `$inc` наград с фильтром `claimedAchievements: { $ne: achievementId }` — повторная выдача награды невозможна.
- `claimContractReward(id, idx, goal, reward)` в `api/character.ts` — условный атомарный `findOneAndUpdate` (`claimed: false` + `progress >= goal`), который в том же запросе помечает `claimed: true` и начисляет награду (`$inc` золота/опыта/бонуса/`free`/компонентов). Защищает от повторной выдачи даже между процессами и не оставляет частичных изменений; кэш синхронизируется через `resources.applyRewardToCache()` после успешного апдейта.
- `MarketItemService` выполняет создание/отмену/покупку лота в `mongoose.connection.transaction()`: `session` передаётся в `persistUpdate` (через `resources`/`inventory`) и в операции над `MarketItemModel` (`create`/`findOneAndDelete`/`updateOne`); `buyMarketItem` дополнительно проверяет `modifiedCount` при пометке `sold: true`. При ошибке или ретрае колбэка кэш персонажей откатывается из снимков (`resources.snapshot()/restore()`, копия `charObj.items`).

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
| `updateCharacter(id, query, session?)` | `findByIdAndUpdate` | `orFail`, `returnDocument: 'after'` |
| `updateCharacterIf(id, filter, query, session?)` | `findOneAndUpdate` | Условное обновление с `filter` (без `orFail`): возвращает `null`, если guard не выполнен; `_id` и `deleted: false` применяются после `filter` и не могут быть переопределены |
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
