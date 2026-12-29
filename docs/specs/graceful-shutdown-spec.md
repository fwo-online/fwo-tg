# Спецификация: Graceful Shutdown и режим обслуживания через Telegram

- **Статус:** Реализовано
- **Затрагиваемые слои:** `server` (`services/maintenance`, `bot`, `arena`, `server/ws`, `helpers`, `fwo.ts`, `.env.example`), `docs/agents/`

---

## 1. Проблема и цель

Все активные игровые сессии в `fwo-tg` (бои на арене, тренировка, походы в лес, башня и очереди матчмейкинга) хранятся в памяти процесса (`arena.games`, `arena.forests`, `arena.towers`, `MatchMakingService`). При обновлении контейнера (`docker compose up -d` / `restart`) сервер перезапускается немедленно:

- обрываются идущие бои на арене и в башне;
- обрываются походы в лес — игроки теряют собранный, но ещё не сохранённый в БД лут (золото, опыт, компоненты);
- процесс не перехватывает `SIGTERM` / `SIGINT`, из-за чего не останавливает `grammy` long polling и не закрывает корректно соединения с MongoDB и Socket.IO.

**Цели:**
1. Дать администратору команду `/maintenance` в Telegram для включения **режима подготовки к обновлению (drain mode)** перед перезапуском контейнера.
2. В drain-режиме немедленно закрывать вход в новые бои и походы в лес (с понятной ошибкой игроку) и очищать текущие очереди поиска, позволяя всем уже начатым активностям спокойно завершиться.
3. По завершении всех активных боёв, башен и походов в лес автоматически отправлять админу в Telegram уведомление о готовности к перезапуску, оставляя вход закрытым до рестарта контейнера (или явной отмены админом).
4. Предоставить админу опциональную кнопку **безопасной эвакуации из леса** (с двухшаговым подтверждением), которая завершает активные походы в лес с сохранением всего собранного лута и без штрафа смерти.
5. Исправить утечку `arena.games` (сейчас завершённые бои не удаляются из `arena.games`) и добавить корректную обработку `SIGTERM` / `SIGINT` в `server/fwo.ts`.

### Вне скоупа (Non-goals)

- Сериализация и восстановление незавершённых боёв/лесов в БД после рестарта.
- Изменения клиентского UI (баннеры, новые экраны) и анонсы в общий игровой канал (`BOT_CHAT_ID`): на клиенте уже реализовано отображение ошибок `lobby:start` (`popup.info`) и `forest:enter`, а также штатная обработка завершения леса (`forest:end`).
- Автоматический `process.exit()` при обнулении сессий (конфликтует с `restart: always` в Docker Compose) и автоматическая интеграция в `scripts/deploy-remote.sh` (при необходимости может быть добавлена позже поверх расширенного `/health`).
- Принудительное прерывание идущих PvP-боёв на арене, тренировок или походов в башню — они всегда доигрываются естественно.

---

## 2. Архитектура решения

### 2.1. Конечный автомат состояний (`MaintenanceService`)

Новый сервис `server/services/maintenance/MaintenanceService.ts` (синглтон + фабрика/класс для unit-тестов) управляет жизненным циклом режима обслуживания:

```mermaid
stateDiagram-v2
    [*] --> running
    running --> draining: startDrain() [есть активные сессии]
    running --> ready: startDrain() [активных сессий 0]
    draining --> ready: все сессии завершены + settle-check
    draining --> running: cancelDrain()
    ready --> running: cancelDrain()
    ready --> [*]: рестарт контейнера (SIGTERM)
```

| Состояние | Вход в новые бои / лес | Активные сессии | Описание |
|---|---|---|---|
| `running` | Открыт | Работают штатно | Обычный режим работы сервера |
| `draining` | Закрыт | Доигрываются до конца | Очереди очищены, сервер ждёт завершения всех активностей |
| `ready` | Закрыт | `0` | Админу отправлено уведомление; сервер готов к перезапуску контейнера |

---

### 2.2. Единый учёт активных сессий и защита от гонок

#### Фикс очистки `arena.games` (`server/arena/GameService.ts`)

Сейчас `GameService.preLoading()` записывает `arena.games[this.info.id] = this`, но `GameService.end()` никогда не удаляет эту запись. Без этого невозможно отличить активный бой от уже завершившегося.

В рамках реализации:
- В `GameService.end()` (внутри финализации в `setTimeout(..., 1000)`) фиксируется строгий порядок:
  1. `this.resetGameIds(this.players.players);`
  2. `this.emit('end', { results });` — синхронно запускает слушателей (в частности, `game.on('end')` в `gameHelper.ts`, который до первого `await` инкрементирует `pendingWork`);
  3. `delete arena.games[this.info.id];`
  4. `GameService.emitter.emit('end', this);` — статическое событие завершения игры, симметричное `ForestService.emitter` и `TowerService.emitter`;
  5. `this.removeAllListeners();`

#### Защита асинхронных переходов и сохранений (`pendingWork`)

В жизненном цикле сессий есть несколько асинхронных окон, когда запись в `arena.*` ещё не появилась или уже удалена, но операция старта/сохранения в БД продолжается:

1. **Старт матчей и тренировок:** между удалением из очереди и регистрацией в `arena.games` / `arena.towers` выполняются DB-вызовы (`createGameApi`, `TowerModel.create`). В частности, для `practice` метод `MatchMakingService.push()` вызывает `queue.start()` напрямую, минуя `MatchMakingService.start(type)`.
2. **Вход в лес:** между вызовом `forest:enter` и регистрацией в `arena.forests`.
3. **Пост-игровое сохранение (`server/helpers/gameHelper.ts`):** обработчик `game.on('end')` сначала дважды выполняет `await broadcast.send(...)` (Telegram API), и только затем сохраняет `updateQuestProgress` и `addGameStat` (а после этого ждёт `sleep(10000)` перед закрытием топика форума). Если учитывать только блок сохранения, при медленном ответе Telegram `pendingWork` оставался бы `0` дольше settle-таймера.
4. **Сохранение наград леса (`server/arena/ForestService/ForestService.ts`):** `endForest()` удаляет запись из `arena.forests` и в `withCharacterLock` выполняет **один атомарный** `await this.character.persistUpdate({ $set, $inc })` (в `$set` — `lastForest`, штраф `forest_death`, `vigor` и прогресс лесных контрактов; в `$inc` — золото, опыт, бонус и компоненты), после чего эмитит статическое событие `ForestService.emitter.emit('end', ...)`; очистка слушателей (`removeAllListeners()`) гарантирована в `finally`.
5. **Сохранение статусов башни (`server/arena/TowerService/TowerService.ts`):** `endTower()` в `maintenanceService.trackPendingWork` ожидает `resetTowerIds()`, который для каждого персонажа выполняет `await character.persistUpdate(...)` (ошибки логируются), и `tower.save()`.

Чтобы сервер гарантированно не перешёл в `ready` ни в одно из этих окон:
- `MaintenanceService` поддерживает счётчик `pendingWork` с хелпером `trackPendingWork<T>(fn: () => Promise<T>): Promise<T>` (синхронный инкремент до вызова `fn()`, декремент в `finally` + перепроверка завершения drain).
- В `trackPendingWork` оборачиваются:
  - запуск матча в `MatchMakingService.start(type)` **и** прямой вызов `queue.start()` для `practice` внутри `MatchMakingService.push()`;
  - создание леса в `forest:enter`;
  - обработчик `game.on('end')` в `server/helpers/gameHelper.ts` — **начиная синхронно с первой строки обработчика** (до первого `await broadcast.send(...)`) и до завершения `Promise.all(...)` с `updateQuestProgress` и `addGameStat` (не включая последующие `sleep(10000)` и `broadcast.close()`, чтобы не задерживать уведомление на 10 лишних секунд);
  - завершение леса в `ForestService.endForest()` — весь метод-сценарий завершения оборачивается в `maintenanceService.trackPendingWork(...)`, включая `await this.forest.save()` и единственный атомарный `await this.character.persistUpdate({ $set, $inc })` (под `withCharacterLock`), что покрывает все пути выхода (`death`, `maxTime`, `exit` и `evacuateForests`);
  - завершение башни в `TowerService.endTower()` — с ожиданием `resetTowerIds()` (все `character.persistUpdate(...)`) и `tower.save()`.
- Переход `draining → ready` дополнительно выполняется через короткий **settle-таймер (`1500 ms`)**: при получении события завершения сессии или обнулении `pendingWork` (если `isEmpty()`) запускается таймер, по истечении которого `isEmpty()` проверяется повторно. Если за это время появилась новая работа или режим был отменён (`cancelDrain()`), таймер сбрасывается.

#### Снимок активности (`getSnapshot()`)

Бой внутри леса или башни одновременно присутствует и в `arena.games`, и в `arena.forests` / `arena.towers`. Чтобы не путать админа двойным подсчётом, снимок дедуплицирует вложенные бои для отображения, но критерий готовности `isEmpty` проверяет **все** реестры напрямую:

```ts
export interface MaintenanceSnapshot {
  state: 'running' | 'draining' | 'ready';
  startedAt: Date | null;
  readyAt: Date | null;
  standaloneGames: Array<{ id: string; players: string[] }>;
  forests: Array<{
    id: string;
    playerName: string;
    inBattle: boolean;
    evacuateAfterBattle: boolean;
  }>;
  towers: Array<{
    id: string;
    lvl: number;
    players: string[];
    inBattle: boolean;
  }>;
  queuedPlayers: number;
  rawCounts: {
    games: number;
    forests: number;
    towers: number;
    pendingWork: number;
  };
  isEmpty: boolean;
}
```

- `forestGameIds` = множество `forest.currentGame?.info.id` по `arena.forests`.
- `towerGameIds` = множество `tower.currentGame?.info.id` по `arena.towers`.
- `standaloneGames` = записи `arena.games`, чьи ID не входят в `forestGameIds` и `towerGameIds`.
- `isEmpty` = `rawCounts.games === 0 && rawCounts.forests === 0 && rawCounts.towers === 0 && rawCounts.pendingWork === 0`.

---

### 2.3. Блокировка новых активностей и очистка очередей

При переходе в `draining` / `ready` (`maintenanceService.isMaintenanceActive() === true`):

1. **Матчмейкинг (`server/arena/MatchMakingService.ts`):**
   - В `validate(item)` **до** проверки/инкремента `playerAttempts` (чтобы не тратить rate-limit игрока) выполняется проверка:
     ```ts
     if (maintenanceService.isMaintenanceActive()) {
       throw new ValidationError('Сервер готовится к обновлению. Новые бои временно закрыты.');
     }
     ```
   - В `main(type)` и `start(type)` добавляется guard: если активен режим обслуживания, таймер старта не создаётся и новая игра не запускается.
   - Добавляется метод `clearAllQueues(): number`:
     - останавливает и удаляет все `this.timers[type]` (через `clearTimeout`);
     - очищает все `this.searchTimeoutTimers` для игроков в очередях;
     - очищает `queue.items` для `ladder`, `tower`, `practice`;
     - один раз вызывает `this.list()`, чтобы у подключённых клиентов в лобби список обновился и кнопка вернулась в «Начать поиск»;
     - **не** эмитит события `'pull'`, чтобы не спамить в игровой канал сообщениями «игрок передумал...»;
     - возвращает общее число игроков, снятых с очередей.
   - `startDrain()` сразу вызывает `arena.mm.clearAllQueues()`.

2. **Вход в лес (`server/server/ws/forest.ts`):**
   - В обработчике `forest:enter` до `createForest(character.id)` добавляется проверка:
     ```ts
     if (maintenanceService.isMaintenanceActive()) {
       throw new ValidationError('Сервер готовится к обновлению. Вход в лес временно закрыт.');
     }
     ```

3. **Случайные PvP-встречи в лесу (`server/arena/ForestService/events/otherPlayer.ts`):**
   - В 25-секундном интервале `ForestEnemyPlayerHandler` добавляется проверка `if (maintenanceService.isMaintenanceActive()) return;` — уже идущие походы не сводятся в новые PvP-встречи, чтобы игроки могли быстрее и спокойнее завершить поход.

---

### 2.4. Безопасная эвакуация из леса (`evacuateForests()`)

Если активные походы в лес затягиваются, админ может воспользоваться кнопкой **«🌲 Эвакуировать лес (с лутом)»** (доступна только в состоянии `draining` при наличии активных лесов и требует двухшагового подтверждения).

Логика эвакуации (`MaintenanceService.evacuateForests()`):

1. Выставляет флаг `evacuationInFlight = true`:
   - новые вызовы `ForestService.handleEventAction()` на время эвакуации отклоняются с `ValidationError('Поход завершается из-за обновления сервера')`;
   - предварительно дожидается завершения уже запущенных асинхронных обработчиков событий по активным лесам (`forest.waitForPendingEvent()`), чтобы не закрыть поход во время создания боя (`createForestGame()`). В качестве дополнительной защиты `startBattle()` и `handleEventAction()` игнорируют уже завершённый лес (`ForestState.Finished`).
2. Отменяет все оставшиеся незавершённые PvP-встречи в лесу через новый метод `ForestEnemyPlayerHandler.clearAllSessions()` (очищает `sessions` и `forestToSession` без вызова `resumeForest()`, так как не-боевые леса сейчас завершатся).
3. Проходит по снимку `Object.values(arena.forests)`:
   - **Если `forest.forest.state === ForestState.Battle`:**
     - Бой **не прерывается**.
     - На экземпляре `ForestService` выставляется флаг `forest.evacuateAfterBattle = true`.
     - В `ForestService.handleBattleEnd()`: если `playerAlive === true` и `this.evacuateAfterBattle === true`, то после `await this.applyRewards(reward)` и `this.forest.battlesWon++` вместо `scheduleNextEvent()` сразу вызывается `await this.endForest('exit')`. (Если игрок погиб — штатно выполняется `await this.endForest('death')`.)
   - **Если `forest.forest.state === ForestState.Waiting` или `ForestState.Event`:**
     - Сбрасывается `forest.currentEvent = undefined`.
     - Вызывается `await forest.endForest('exit')` (внутри `maintenanceService.trackPendingWork`):
       - `winner = true` → игрок сохраняет **100% собранного золота, опыта и компонентов**;
       - дебафф `forest_death` **не накладывается**;
       - прогресс лесных контрактов обновляется штатно;
       - все изменения персонажа (`lastForest`, `vigor`, ресурсы, контракты) записываются одним атомарным `character.persistUpdate({ $set, $inc })`;
       - клиент получает WS-событие `forest:end` и корректно возвращается на главный экран.
4. При вызове `cancelDrain()` флаг `evacuateAfterBattle` сбрасывается в `false` у всех оставшихся лесов.
5. Метод возвращает сводку `{ evacuatedNow, deferredAfterBattle, failed }` для отображения админу.

---

## 3. Интерфейс управления в Telegram (`server/bot/maintenanceHandler.ts`)

### 3.1. Доступ и безопасность (Fail-Closed)

- **Администратор основного канала:** `/maintenance` и callback-кнопки `maint:*` доступны только пользователям со статусом `administrator` или `creator` в основном канале бота (`BOT_CHAT_ID`, читается из `BOT_CHATID`). Проверка выполняется через `getChatMember(BOT_CHAT_ID, userId)` в общей утилите `checkUserIsChannelAdmin` (`server/helpers/channelHelper.ts`), которая вызывается обработчиком `/maintenance` напрямую и использует `bot` из `server/bot/instance.ts` (без инъектируемого предиката). `ADMIN_IDS` и `DEPLOY_ADMIN_IDS` доступ к `/maintenance` больше не выдают (`DEPLOY_ADMIN_IDS` по-прежнему относится только к кнопке деплоя).
- **Fail-closed:** если `ctx.from.id` отсутствует, `getChatMember` вернул ошибку или неожиданный статус, либо проверка администратора недоступна, команда и callback-запросы отклоняются.
- **Только личные сообщения (`ctx.chat?.type === 'private'`):** в групповых чатах и каналах `/maintenance` игнорируется молча (без раскрытия информации о состоянии сервера).
- **Проверка числового `ctx.from.id`:** постороннему пользователю в личке возвращается `Нет доступа` (для callback — `show_alert: true`) с записью `console.warn`.

### 3.2. Команды и inline-кнопки

| Команда | Действие |
|---|---|
| `/maintenance` или `/maintenance status` | Показать текущий статус сервера, список активных сессий и кнопки управления |
| `/maintenance start` | Включить режим обновления (`startDrain`) |
| `/maintenance cancel` | Отменить режим обновления (`cancelDrain`) и открыть вход |

| `callback_data` | Действие |
|---|---|
| `maint:refresh` | Обновить статус и клавиатуру в сообщении (в `draining` также подписывает чат админа на уведомление о готовности) |
| `maint:start` | Включить drain-режим (`startDrain`) |
| `maint:cancel` | Отменить режим обслуживания (`cancelDrain`) |
| `maint:evacuate_ask` | Показать двухшаговое подтверждение эвакуации из леса |
| `maint:evacuate_run` | Выполнить `evacuateForests()` и показать результат |

> Все `callback_data` короткие (≤ 18 байт при лимите Telegram 64 байта) и не требуют хранения состояния в БД.

### 3.3. Сценарии взаимодействия

1. **`/maintenance` в штатном режиме (`running`):**
   ```text
   🟢 Сервер работает штатно

   ⚔️ Бои (арена/тренировка): 1
   🌲 Походы в лес: 2 (Игрок1, Игрок2 [в бою])
   🏰 Башня: 0
   ⏳ В очередях поиска: 1
   ```
   Кнопки: `[🛑 Включить режим обновления]` `[🔄 Обновить]`

2. **Включение режима (`maint:start` / `/maintenance start`), когда есть активные сессии:**
   ```text
   🟡 Режим обновления включён (ожидание завершения)
   Новые бои и походы в лес закрыты. Сброшено из очередей: 1.

   Осталось дождаться:
   ⚔️ Бои (арена/тренировка): 1
   🌲 Походы в лес: 2 (Игрок1, Игрок2 [в бою])
   🏰 Башня: 0

   Когда всё завершится, я пришлю уведомление.
   ```
   Кнопки:
   - `[🔄 Обновить статус]`
   - `[🌲 Эвакуировать лес (с лутом)]` *(только если `forests.length > 0`)*
   - `[▶️ Отменить и открыть вход]`

3. **Подтверждение эвакуации (`maint:evacuate_ask`):**
   ```text
   ⚠️ Безопасно эвакуировать всех из леса (2)?
   Игроки получат весь собранный лут и опыт без штрафа.
   Те, кто сейчас в бою, будут эвакуированы сразу после боя.
   ```
   Кнопки: `[✅ Да, эвакуировать]` `[❌ Назад]`

4. **Переход в `ready` (сразу при старте или автоматически после завершения последней сессии):**
   Отправляется **новое сообщение** всем подписанным админам (`notifyChatIds`), чтобы сработал push на телефоне:
   ```text
   ✅ Все бои и походы завершены!
   Сервер готов к перезапуску / обновлению контейнера.
   Вход в новые бои и лес остаётся закрытым до рестарта.
   ```
   Кнопка: `[▶️ Отменить и открыть вход]`

   После успешной рассылки `notifyChatIds` очищается. Ошибка доставки одному админу логируется и не прерывает доставку остальным.

5. **Отмена (`maint:cancel` / `/maintenance cancel`):**
   ```text
   🟢 Режим обновления отменён. Вход в бои и лес снова открыт.
   ```
   Кнопки: `[🛑 Включить режим обновления]` `[🔄 Обновить]`

---

## 4. Расширение `GET /health` и обработка `SIGTERM` / `SIGINT`

### 4.1. `GET /health` (`server/server/index.ts`)

Сохраняет HTTP `200 OK` и поле `ok: true` (полная обратная совместимость со скриптом `scripts/deploy-remote.sh`), дополняя ответ агрегированным состоянием без персональных данных:

```json
{
  "ok": true,
  "state": "running",
  "active": {
    "games": 0,
    "forests": 0,
    "towers": 0
  }
}
```

Это также позволяет проверять готовность прямо с хоста VPS:
```bash
docker compose exec -T server bun -e 'console.log(await (await fetch("http://127.0.0.1:3000/health")).text())'
```

### 4.2. Корректное завершение процесса на `SIGTERM` / `SIGINT` (`server/fwo.ts`)

При перезапуске контейнера Docker отправляет `SIGTERM` и ждёт `stop_grace_period` (по умолчанию 10 секунд). В `server/fwo.ts` добавляется идемпотентный обработчик `SIGTERM` и `SIGINT`:

1. Проверка флага `isShuttingDown` (повторные сигналы игнорируются).
2. Активация `maintenanceService.startDrain()` (если ещё не был включён — блокирует новые бои/лес и чистит очереди).
3. Запуск страховочного таймера **`8000 ms`** (`unref()` не нужен — гарантирует выход до Docker `SIGKILL` на 10s).
4. Последовательная остановка ресурсов (каждый шаг в `try / catch`, чтобы сбой одного не заблокировал остальные):
   - `await bot.stop()` — освобождает Telegram long polling до старта нового контейнера (предотвращает `409 Conflict`);
   - `await io.close()` — закрывает WebSocket-подключения;
   - `await httpServer.stop()` — останавливает `Bun.serve` (ссылка на экземпляр сохраняется в `server/fwo.ts`);
   - `await maintenanceService.waitForPendingWork(5000)` — дожидается завершения уже запущенных операций `trackPendingWork` (финализация леса/башни с атомарным `persistUpdate()`, квесты, статистика, создание матчей) в пределах 5s;
   - `await mongoose.disconnect()` — корректно закрывает соединение с MongoDB (**не** `closeDatabase()`, которая удаляет базу!).
5. Выход `process.exit(0)`.

---

## 5. Переменные окружения

Новые переменные окружения не требуются: проверка администратора использует существующий `BOT_CHATID` (основной канал). `ADMIN_IDS` и `DEPLOY_ADMIN_IDS` в проверке `/maintenance` не участвуют.

---

## 6. Граничные случаи и защита от ошибок

- **Повторное нажатие `maint:start` / `maint:evacuate_run`:** `startDrain()` идемпотентен (повторный вызов просто добавляет `chatId` в `notifyChatIds` и обновляет статус); `evacuateForests()` защищён in-memory флагом `evacuationInFlight`.
- **`editMessageText` → «message is not modified»:** перехватывается и отвечает `answerCallbackQuery({ text: 'Статус актуален' })`.
- **Игра или лес падает с исключением при создании:** `trackPendingWork` гарантированно уменьшает `pendingWork` в `finally` и перепроверяет `maybeCompleteDrain()`.
- **Лес в бою эвакуирован, затем игрок проиграл бой:** `handleBattleEnd` проверяет `if (!playerAlive)` раньше `evacuateAfterBattle`, поэтому смерть в бою обрабатывается штатно (`endForest('death')`).
- **Лес в бою, затем админ нажал `cancelDrain()`:** флаг `evacuateAfterBattle` сбрасывается, поход продолжается как обычно.
- **Сервер перезапустился до окончания drain:** после рестарта новый процесс всегда стартует в состоянии `running` (состояние maintenance намеренно in-memory, чтобы контейнер никогда не «застрял» в закрытом режиме после обновления).

---

## 7. План реализации (PR #2)

После ревью и апрува этой спецификации реализация выполняется отдельным PR:

1. **Очистка жизненного цикла `GameService`:** удаление `arena.games[this.info.id]` и статическое событие `GameService.emitter.emit('end', this)` в `server/arena/GameService.ts`.
2. **`MaintenanceService`:** `server/services/maintenance/MaintenanceService.ts` — конечный автомат (`running` / `draining` / `ready`), `getSnapshot()`, `trackPendingWork()`, settle-таймер, подписки на `GameService` / `ForestService` / `TowerService`, `evacuateForests()`, уведомление подписчиков.
3. **Интеграция с игровыми сервисами:**
   - `MatchMakingService`: блокировка в `validate()` до `playerAttempts`, guard в `main()` / `start()`, `clearAllQueues()`, `trackPendingWork` в `start()` **и** в ветке прямого запуска `practice` внутри `push()`.
   - `server/server/ws/forest.ts`: блокировка `forest:enter`, `trackPendingWork`.
   - `ForestService` и `ForestEnemyPlayerHandler`: `trackPendingWork` в `endForest()` охватывает завершение целиком, включая `forest.save()` и один атомарный `character.persistUpdate({ $set, $inc })` под `withCharacterLock`, флаг `evacuateAfterBattle`, `clearAllSessions()`, пропуск новых PvP-встреч в drain-режиме.
   - `TowerService`: `trackPendingWork` в `endTower()` с ожиданием `resetTowerIds()` (`persistUpdate()` для каждого персонажа) и `tower.save()`.
   - `server/helpers/gameHelper.ts`: `trackPendingWork` с самого начала `game.on('end')` (до `broadcast.send()`) и до завершения `updateQuestProgress` / `addGameStat`.
4. **Telegram-обработчик `/maintenance`:** `server/bot/maintenanceHandler.ts`, подключение в `server/bot/index.ts` с проверкой администратора основного канала (`BOT_CHATID`).
5. **HTTP `/health` и `SIGTERM`/`SIGINT`:** расширение `/health` в `server/server/index.ts` и корректная остановка ресурсов в `server/fwo.ts`.
6. **Тесты:** unit-тесты для `MaintenanceService` (переходы состояний, дедупликация снимка, `pendingWork`, settle-таймер, эвакуация в `Waiting`/`Event`/`Battle` и отмена), `MatchMakingService` (`clearAllQueues`, блокировка без траты `playerAttempts`), `maintenanceHandler` (fail-closed, проверка администратора основного канала, `private` chat, команды и inline-кнопки, двухшаговое подтверждение эвакуации, рассылка при переходе в `ready`).
7. **Документация:** обновление `docs/agents/server-patterns.md` (описание `MaintenanceService` и `/maintenance`) и фрагмент `changelog.d/` при необходимости.
