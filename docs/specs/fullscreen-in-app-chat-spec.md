# Концепция: игра полностью в Mini App — fullscreen, боевой лог и чаты в UI

> Статус: реализовано частично (фазы 0–3); фазы 4–5 — план. Связано: PR #591 отклоняется (подход «чат в чате»).

---

## 1. Контекст и проблема

Telegram изменил поведение non-fullscreen Mini Apps: жесты «расхлопывания/схлопывания» BottomSheet теперь уводят пользователя в чат бота вместо текущего экрана. Игра, живущая частично в чате (боевой лог в forum-топике, история боя в канале), стала ломаться на ровном месте: игрок тянется к логу или случайно свайпает — и оказывается вне приложения, посреди боя.

Сегодня заказы боя уже приходят в приложение по WS-событию `game:order`, но результаты раундов уходят только в Telegram. В `server/helpers/gameHelper.ts` функция `endRound` вызывает `broadcast.send(log.map(formatMessage))` и публикует лог в forum-топик игры; клиент получает лишь финальный popup `game:end`. Лобби арены даже предлагает покинуть приложение: текст «Перейди в арену, чтобы видеть историю боя» ведёт через `openTelegramLink` (`client/src/routes/(app)/lobby/arena/+page.svelte`).

PR #591 (feat: add dm messages) шёл в обратную сторону: бот-команды `/m`, `/mg` постили от имени игрока в общий чат и рассылали DM — это «чат в чате», и подход отклоняется. Переиспользовать из него имеет смысл две вещи: идею opt-out настройки уведомлений и throttle-хелпер для массовых отправок.

Отдельно важно зафиксировать: фактический клиент — **SvelteKit (Svelte 5, runes)** с hash-роутингом и состоянием в `*.svelte.ts`-модулях. AGENTS.md на момент написания ошибочно описывает клиент как React/Zustand; эта спека опирается на фактический стек.

---

## 2. Цели и принципы

1. Игра целиком живёт в Mini App; чат бота — только канал **уведомлений** (в первую очередь для офлайн-игроков).
2. Приложение работает во fullscreen: никакого BottomSheet — исчезает сам жест, который уводит в чат.
3. Боевой лог отображается в UI, раунд за раундом, без выхода из приложения.
4. Внутриигровая коммуникация — глобальный чат и боевой чат — идёт внутри WS-инфраструктуры приложения, а не через бота.
5. Никаких вторых сокетов: один Socket.IO-коннект на пользователя (существующее ограничение `checkActiveConnection`).

---

## 3. Техническая база (Telegram Mini Apps)

- `web_app_request_fullscreen` / `web_app_exit_fullscreen` (Bot API 8.0+; в tma.js — `viewport.requestFullscreen()` / `exitFullscreen()`): приложение занимает весь экран, панели Telegram скрываются. Режим предназначен в первую очередь для игр.
- `web_app_setup_swipe_behavior` (`vertical: false`): отключает сворачивание свайпом внутри приложения. Жест по шапке остаётся у пользователя — это ещё один аргумент в пользу fullscreen.
- `safeAreaInset` в данных viewport: обязательные отступы под чёлки и системные бары, которые нужно прокинуть в layout.
- Fallback: `web_app_expand` (максимальная высота без fullscreen) для платформ и случаев отказа; на десктопе приложение и так открывается развёрнутым, поэтому `requestFullscreen` запрашивается только на мобильных платформах (`ios`, `android`, `android_x`) — на десктопе (`tdesktop`, `macos`) и в вебе (`web`, `weba`) выполняется только `expand()` (запрос fullscreen в Telegram Desktop приводит к сбою WebView).
- Действие в коде: точка инициализации — `client/src/lib/init.ts` (`initTMA`). После `viewport.mount()` нужно запросить fullscreen (с сохранением выбора в настройках), настроить swipe behavior и забиндить CSS-переменные safe area. **Решено в фазе 0:** текущая версия `@tma.js/sdk-svelte@1.0.23` тянет `@tma.js/sdk@3.3.0`, где Bot API 8.0 уже поддержан (`viewport.requestFullscreen`/`isFullscreen`, `swipeBehavior`, safe-area CSS-переменные) — апгрейд SDK не требуется.
- **Решено в фазе 1:** выбор «Полноэкранный режим» хранится на клиенте в `localStorage` под ключом `fwo:fullscreen` (`'1'`/`'0'`; отсутствие ключа = включено по умолчанию). Настройка читается синхронно в `initTMA` до загрузки персонажа; итоговое действие вычисляется `resolveFullscreenAction(platform, enabled)`: `'fullscreen'` только если включено и платформа мобильная (`ios`/`android`/`android_x`), иначе `'expand'`. Переключение в настройках применяется сразу: включение — `requestFullscreen` (при доступности, иначе `expand`), выключение — `exitFullscreen` (если `isFullscreen` и доступно) с fallback `expand`; ошибки запроса не фатальны.

Схематично:

```ts
// client/src/lib/init.ts — после viewport.mount()
await viewport.requestFullscreen();
viewport.bindCssVars();
await swipeBehavior.disableVertical();
```

---

## 4. Концепция экранов

### 4.1. Основной экран (hub)

Текущий состав (`client/src/routes/(app)/character/+page.svelte`): карточка персонажа, ресурсы, кнопки навигации и нижний таб-бар «Персонаж / Мир / Рынок».

Добавляется **единый `ChatDrawer`** — выдвижная шторка (bottom drawer) поверх контента с каналами чата:

- **Свёрнутое состояние (peek):** тикер высотой в 1–2 строки у нижней границы с последними сообщениями активного канала и бейджем непрочитанных. На экранах боя тикер полностью скрыт.
- **Развёрнутое состояние:** шторка на ~60–70% высоты с внутренними табами каналов (на hub-экранах доступен только «Общий», поэтому табы скрыты или показан один), лента истории с пагинацией, поле ввода и отправка по Enter либо кнопке.
- **Открытие:** тап по тикеру или кнопка 💬 в хедере. **Закрытие:** свайп вниз или BackButton.

`ChatDrawer` — единый компонент чата на всё приложение: глобальный чат и боевой чат — это один и тот же вид с переключением канала, а не два разных чата. На экранах группы `(app)/*` он живёт в `client/src/routes/(app)/+layout.svelte`; на hub-экранах существует только канал «Общий».

### 4.2. Боевой экран (`client/src/routes/game/[gameID]/+page.svelte`)

Сохраняется трёхзонная компоновка: раунд/таймер → игроки и заказы → thumb-zone с приказами.

Чат на боевом экране — это тот же `ChatDrawer`, что и на hub: при входе в бой он автоматически переключается на боевой канал, а развёрнутое состояние показывает внутренние табы «Общий | Игровой» (переключаемые). На боевом экране peek-тикер скрыт (см. §4.1), шторка разворачивается поверх контента над thumb-zone.

Боевой лог («Хроника») вынесен в отдельную панель `BattleLog` — это **не** таб чата: компактная лента по раундам с автоскроллом, цветовым кодированием и иконками (см. §4.3).

Рассмотренные альтернативы фиксируются как отклонённые/уточнённые: единая MMO-лента «лог и чат вперемешку» (лог слишком плотный и утопит сообщения) и чат как отдельный fullscreen-экран (ломает слежение за боем) остаются отклонёнными; более ранний вариант «нижняя панель „Хроника | Чат“ (табы)» уточнён в пользу единого `ChatDrawer` с каналами и отдельной панели `BattleLog`.

Боевой чат включается только в PvP-арене (групповой режим). Башня и лес (соло) — без боевого канала: остаются глобальный `ChatDrawer` и панель `BattleLog`.

### 4.3. Редизайн боевого лога

Боевой лог полностью перерисовывается: компактнее и информативнее за счёт цветового кодирования и кастомных иконок вместо ограниченного набора эмодзи.

- **Данные.** Сервер шлёт `game:log { round, log: BattleLogEntry[], dead: BattleLogPlayer[] }` — не сырой `HistoryItem[]`: `SuccessArgs`/`FailArgs` содержат серверные `PlayerService` (`initiator`, `target`, `expArr[].initiator/target`), функцию `msg?: CustomMessageFn` и в `action` — локализованный `displayName` с эмодзи вместо стабильного ключа. Вводится отдельный облегчённый DTO `BattleLogRound`/`BattleLogEntry`/`BattleLogPlayer` в `@fwo/shared` и серверный конвертер (см. §5.1); сырые `SuccessArgs`/`FailArgs` в shared не переносятся. Рендеринг боевого лога полностью на клиенте.
- **Презентация.** Компактная лента с группировкой по раундам; цветовое кодирование по классу события (урон / лечение / бафф / дебафф / блок / смерть / опыт) в палитре темы Telegram; кастомные SVG-иконки действий и эффектов вместо эмодзи (сегодня `displayName` действий и утилиты форматирования насыщены эмодзи) — заводится мапа `actionKey → иконка` и класс события → цвет; опционально фильтры («только урон», «мои события»).
- **Ограничение на первое время.** Telegram-канал продолжает получать старый текстовый лог как есть (см. §5.1), UI-рендер развивается независимо.
- Это отдельная UI/UX-задача (отрисовка иконок, палитра, плотность строк); её объём заложен в фазу 2.

---

## 5. Архитектурные изменения

### 5.1. Сервер

- **WS-событие лога боя.** `GameService` уже эмитит `endRound { dead, log: HistoryItem[] }` — нужно добавить ретрансляцию в room `game:<id>`: новое событие `game:log: BattleLogRound` (`{ round, log: BattleLogEntry[], dead: BattleLogPlayer[] }`, типы — в `shared/shared/message.ts`). Клиент получает лог раунда ровно там, где сегодня его читают в Telegram.
- **Порядок доставки лога погибшим.** Сейчас `game.on('endRound')` в `server/server/ws/game.ts` сразу шлёт `game:end` (`[]`) погибшим и удаляет их сокеты из комнат `game:<id>` / `game:<id>:<player.id>`. Новый `game:log` за только что завершённый раунд должен уходить в room `game:<id>` **до** отправки `game:end` погибшим и их `socketsLeave` — пока они ещё в комнате. Порядок гарантируется последовательным выполнением в одном обработчике `endRound` (явно: сначала `io.to(game).emit('game:log', ...)`, затем цикл по `dead`), а не порядком регистрации слушателей EventEmitter.
- **DTO боевого лога и конвертер.** В `@fwo/shared` (например, `shared/shared/battleLog.ts`) заводятся типы:
  ```ts
  type BattleLogPlayer = {
    id: string;
    name: string;
    class: string;
    lvl: number;
    clan?: string;
    isBot?: boolean;
  };
  type BattleLogEntry =
    | {
        kind: 'success';
        actionType: ActionType;
        actionKey: ActionKey; // стабильный ключ BaseAction.name, не displayName
        actionName?: string; // fallback для отображения
        initiator: BattleLogPlayer;
        target: BattleLogPlayer;
        effect: number;
        hp: number;
        exp: number;
        expArr: { initiator: BattleLogPlayer; target: BattleLogPlayer; exp?: number; val?: number; hp?: number; reason?: string }[];
        effectType?: EffectType;
        orderType: OrderType;
        duration?: number;
        effectParts?: Partial<Record<EffectType, number>>;
        affects?: BattleLogEntry[];
      }
    | {
        kind: 'fail';
        actionType: ActionType;
        actionKey: ActionKey;
        actionName?: string;
        initiator: BattleLogPlayer;
        target: BattleLogPlayer;
        reason: BreaksMessage | BattleLogEntry | BattleLogEntry[];
        affects?: BattleLogEntry[];
      };
  type BattleLogRound = { round: number; log: BattleLogEntry[]; dead: BattleLogPlayer[] };
  ```
  `BattleLogPlayer` — плоские поля из `Player.toObject()`-подобной формы, без методов и `PlayerService`. Серверный конвертер (`serializeBattleLogItem`/`toBattleLogEntry` в `server/arena/HistoryService/` или helpers) мапит `HistoryItem` → `BattleLogEntry`: `initiator`/`target`/`expArr[].initiator/target` → `BattleLogPlayer`, `reason`/`affects` рекурсивно, `msg` отбрасывается; `actionKey` берётся из `BaseAction.name` (`ActionKey`) — либо результат несёт `name`, либо конвертер резолвит его по действию; `displayName` ключом иконок не служит (допустим `actionName` как fallback). Конвертер используется и для живого `game:log`, и для истории при `game:connected`. **Защита от циклов обязательна:** `SuccessArgs.affects` может ссылаться сам на себя — в `doubleShot` вызов `subCtx.addAffect(this)` возвращает `getSuccessResult(subCtx)`, чей `affects` — это тот же массив `status.affects`, куда сразу пушится результат; рекурсивный обход без защиты переполнит стек в синхронном `endRound` до `game:end` и перехода к следующему раунду. Конвертер должен отслеживать уже посещённые объекты (например, `WeakSet`/набор в стеке обхода) и обрывать/пропускать повторные ссылки (в том числе self-reference), а не полагаться на глубину `formatCause`, который `affects` рекурсивно не обходит. **Важно:** `ActionKey` сейчас — `keyof typeof arena.actions` в `server/arena/ActionService.ts`, а `ActionType`, `BreaksMessage`, `OrderType` определены в серверных конструкторах (`EffectType` уже в `@fwo/shared`); вместе с DTO нужно перенести/реэкспортировать `ActionKey` (стабильный string union / экспортируемый тип) и эти типы в `@fwo/shared`, чтобы shared-типы не импортировали серверные внутренности.
- **Восстановление лога после reconnect/reload.** `HistoryService` уже хранит историю по раундам в памяти (`roundsHistoryMap: Map<number, HistoryItem[]>`, активные игры живут в `arena.games`); рядом (или в `GameService` при `endRound`) хранится `dead` по раунду. Контракт выбран один: расширяем ack `game:connected` в `shared/shared/message.ts` полем `log: BattleLogRound[]` — все завершённые раунды текущей игры (каждый с `round`, `log`, `dead`), сериализованные тем же конвертером. Клиент получает историю в том же handshake, что и `players`/`clans`; отдельное событие `game:history` не вводится.
- **Форматирование для UI не делается на сервере.** Сервер отдаёт структурированный DTO `BattleLogRound`; существующий `formatMessage`-пайплайн (`format-*`, `join*`) остаётся обслуживать только Telegram-канал и в UI-режиме не участвует. Рендеринг и группировка — на клиенте (см. §4.3); типы DTO — в `@fwo/shared`.
- **Чат-модель** (новая, mongoose):

  ```ts
  ChatMessage {
    channel: 'global' | `game:${string}`;
    game?: Ref<Game>;
    author: { id: string; nick: string; clan?: string };
    text: string;
    createdAt: Date;
    deletedAt?: Date;
  }
  ```

  Плюс индекс по `channel + createdAt`. Глобальный чат персистентный; игровой — TTL/очистка по завершении игры. Бои короткоживущие, можно было бы не персистить вовсе, но принято решение персистить с TTL-индексом, чтобы работала история после реконнекта.
- **WS.** Комната `chat:global` (всем сокетам по умолчанию) и `chat:game:<id>` (при входе в бой). События: `chat:history { channel, messages }` (пагинация), `chat:new { message }`, `chat:send` (ack с ошибками). Rate limit на сервере — ~10 сообщений/мин на пользователя, антиспам-очистка текста, максимальная длина ~500 символов. Клиентский чат-стор отслеживает активный канал, а `ChatDrawer` рендерит тот канал, что активен; на боевых экранах боевой канал активируется автоматически.
- **Решено в фазе 3 (инфраструктура чата и глобальная шторка):**
  - Модель `ChatMessage` — `server/models/chat-message.ts` (коллекция `chat_messages`, `versionKey: false`): поля `channel`, `game?`, `author { id, nick, clan? }`, `text`, `createdAt`, `expiresAt?`, `deletedAt?`; индексы `{ channel: 1, createdAt: -1 }` и sparse TTL `{ expiresAt: 1 }` (`expireAfterSeconds: 0`). `expiresAt` выставляется только для игровых каналов (TTL 24 ч, включается в фазе 4); для глобального чата сообщения не истекают. Отдельная миграция не нужна — индексы создаёт mongoose при инициализации модели.
  - Общие типы и хелперы — `shared/chat/index.ts` (реэкспорт из `@fwo/shared`): `ChatChannel` (`'global'` или `game:<id>`), `ChatAuthor`, `ChatMessage` (DTO, `createdAt` — ISO-строка), `ChatHistoryPayload { channel, messages, hasMore }`, константы (`CHAT_MESSAGE_MAX_LENGTH = 500`, `CHAT_HISTORY_PAGE_SIZE = 30`, `CHAT_RATE_LIMIT_MAX = 10`, `CHAT_RATE_LIMIT_WINDOW_MS = 60_000`), `getChatRoom(channel)` (комната `chat:<channel>`), `sanitizeChatText`, `ChatTextSchema` (valibot-схема, на которой построен `validateChatText`) / `validateChatText`.
  - WS-контракт (`shared/shared/message.ts`): клиент→сервер `chat:history` с ack `RPC<ChatHistoryPayload>` (`{ channel, before? }`, курсор `before` — ISO `createdAt` самого старого загруженного сообщения) и `chat:send` с ack `RPC<{ message: ChatMessage }>` (`{ channel, text }`); сервер→клиент `chat:new` (`message`). Отдельное серверное событие `chat:history` не вводится: история и первая загрузка, и пагинация — это ответ на запрос `chat:history` через ack.
  - Обработчики — `server/server/ws/chat.ts` (`onConnection`/`registerChatHandlers`, подключается в `server/server/ws/index.ts`): при подключении сокет сразу входит в `chat:global`; `chat:send` сохраняет сообщение и рассылает `chat:new` в комнату `getChatRoom(channel)`; ошибки валидации/rate limit возвращаются в ack через `withValidationRPC`.
  - Валидация и защита — `server/services/chat/`: `sanitizeChatText` удаляет управляющие (кроме `\n`, `\t`), DEL и невидимые zero-width/bidi/BOM символы, нормализует CRLF→LF, схлопывает пробелы/табы, убирает пробелы вокруг переносов и сжимает `\n{3,}` до `\n\n`, обрезает края; пустое сообщение и длина > 500 code points отклоняются; `SlidingWindowRateLimiter` — 10 сообщений за 60 с sliding-window на ключ `owner:channel` (в фазе 3 — на персонажа/владельца), при превышении ack `{ error: true, message: 'Слишком часто! Попробуйте через N с.' }`. `ChatService` принимает инжектируемые репозиторий/лимитер/часы (`ChatService.test.ts` без MongoDB).
  - В фазе 3 сервер принимает только канал `'global'`; `game:*` отвечает ошибкой «Канал чата недоступен». Фаза 4 расширяет `SUPPORTED_CHANNELS`, добавляет вход в комнату `chat:game:<id>` и `expiresAt`.
  - Фоновый доступ: `activeConnectons`/`checkActiveConnection` не меняются — чат живёт на существующем единственном сокете, второй сокет не открывается.
- **`gameHelper.ts`.** На переходный период дублирование сохраняется: forum-топики и общий канал продолжают получать лог как сегодня, а WS-событие `game:log` добавляется рядом (слушатель рядом с существующим эмитом `endRound`). Отключение Telegram-дублирования — фаза 5, за конфиг-флагом, после стабилизации UI-лога и анонса в канале.
- **Уведомления.** `NotificationService` остаётся источником DM: сегодня он шлёт только `gameStart` (гейтится по `activeConnections` — онлайн-игрокам не шлём, и по `notificationSettings`) и `afkWarning` (только по настройке; в коде помечен «for future use»). `levelUp` в `NotificationService` **нет**: `gameHelper.ts` в `game.on('end')` напрямую вызывает `sendLevelUpCongratulations` (`server/bot/index.ts`, импорт из `@/bot`) и `broadcastLevelUp` — без проверок `activeConnections` и `notificationSettings`, так что правки только в `NotificationService` не повлияют на поздравления онлайн-игроков. Добавляются gameEnd-итоги (победа/поражение и награда) через `NotificationService` — только офлайн-игрокам и по настройке. `lobby:help` («Перейди в арену…») и кнопка-ссылка в лобби удаляются.

### 5.2. Клиент

- `initTMA`: fullscreen + swipe behavior + safe area (см. §3); настройка «Полноэкранный режим» в `(app)/settings` (карточка «Интерфейс»): чекбокс «Вкл/Выкл», на немобильных платформах — disabled с пометкой «Недоступно на этом устройстве» (текущее сохранённое значение при этом отображается). Хранение и применение — см. §3: `localStorage` (`fwo:fullscreen`, по умолчанию включено), чтение синхронно в `initTMA` до загрузки персонажа, переключение сразу через `exitFullscreen`/`requestFullscreen` с fallback `expand`.
- Новый стор `client/src/lib/chat/*.svelte.ts`: подписки на `chat:*`, активный канал, непрочитанные, отправка.
- **Решено в фазе 3 (клиент):**
  - Чистые хелперы — `client/src/lib/chat/chat.ts` (`mergeChatMessages` с дедупликацией по `id` и сортировкой по `createdAt`, `appendChatMessage` с лимитом кэша 200 сообщений, `getChatAuthorName`, `getChatPreviewText`, `formatChatTime`, `getMsUntilNextLocalMidnight`, `isChatTickerHidden`, `isChatNearBottom`, `wasChatTrimmed`), тесты — `client/src/lib/chat/chat.test.ts`. Собственные pointer-drag хелперы шторки (`shouldStartDrawerDrag`/`shouldCloseDrawerOnSwipe`) больше не нужны — свайп и закрытие обрабатывает библиотека.
  - Стор — `client/src/lib/chat/chat.svelte.ts` (`useChat()`): состояние канала (в фазе 3 только «Общий»), `messages` (`$state.raw`), `isOpen`, `unreadCount`, `hasMore`, `isLoading`, `isLoadingOlder`, `isSending` (геттеры, читающие реактивный `pending` соответствующего раннера); первичная загрузка истории и пагинация через `createRequestRunner` (`makeRequest`) поверх `socket.emitWithAck('chat:history', ...)`, подписка `onSocket('chat:new', ...)` (чужой канал игнорируется, непрочитанные растут только при закрытой шторке), отправка `send(text)` с клиентской валидацией `validateChatText`; ошибки валидации, ack и сетевые ошибки бросаются внутри раннера и показываются уведомлением через `makeRequest`; `open()` сбрасывает непрочитанные. `createRequestRunner` отдаёт `pending` через реактивный геттер.
  - Компонент `client/src/lib/chat/ChatDrawer.svelte` построен на `svelte-bottom-sheet@3.0.0-rc.2` (`Root/Trigger/Overlay/Sheet/Handle/Content/Title/Description`), стили собственные — Tailwind + CSS-переменные Telegram, без shadcn-svelte. В свёрнутом состоянии — `Trigger`-peek-бар (💬, превью последнего сообщения, бейдж непрочитанных с капом `99+`), всегда смонтированный в своём слоте layout (при открытой шторке остаётся под overlay); в развёрнутом — `Root` с `bind:isSheetOpen` (синхронизация со стором через `$effect`) и `maxHeight={0.65}`, `Overlay` (`bg-black/40`, `z-40`), `Sheet` (`z-50`, `rounded-t-2xl`, `shadow-2xl`, фон/текст Telegram), `Handle`, заголовок «Общий чат» (`Title` + `Description` для a11y) с кнопкой ✕, `Content` со скроллируемой лентой, кнопкой «Загрузить ещё», пустым/загрузочным состоянием, полем ввода (`textarea`, `maxlength = 500`), отправкой по Enter (Shift+Enter — перенос строки) и кнопкой «➤». Свайп вниз, закрытие по backdrop, Escape и focus-trap обеспечивает библиотека; `onopen`/`onclose` синхронизируют `chat.open()`/`chat.close()`, ✕ и BackButton закрывают шторку через стор. Собственные pointer-drag обработчики удалены; логика автопрокрутки (`isAtBottom`/`isChatNearBottom`) и сохранения позиции при `loadOlder` осталась в компоненте. Отдельный `ChatTicker` не создаётся.
  - Уточнение по полировке UI (ревью PR #657):
    - **Время сообщения** рендерится серым (`text-[10px] opacity-50 whitespace-nowrap`) через `formatChatTime(message.createdAt, now)`: для сообщений текущего локального дня — `HH:MM`, для остальных календарных дат — `HH:MM DD.MM` (например, `09:05 02.01`). `formatChatTime(iso, now = new Date())` использует локальные геттеры `Date` (часовой пояс устройства) и возвращает `''` для некорректной даты; Temporal не используется (недоступен в iOS WebView). `now` в `ChatDrawer` — реактивный `$state`, который обновляется при открытии шторки и по таймеру `getMsUntilNextLocalMidnight(now)` в каждую локальную полночь (таймер живёт, пока шторка открыта), поэтому уже отрисованные вчерашние сообщения получают дату после смены суток.
    - **Плотность ленты:** контейнер сообщений — `gap-1` и `py-1.5`, блок сообщения без дополнительного зазора, текст сообщения — `leading-snug`.
    - **Глобальное подавление зума в Mini App:** viewport meta в `client/src/app.html` — `width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`; в `client/src/routes/layout.css` для `html, body` заданы `touch-action: manipulation` и `text-size-adjust: 100%` (`-webkit-text-size-adjust`), а для `input, textarea, select` — `font-size: 16px` (у `textarea` чата убран `text-sm`), чтобы iOS WebView не зумил при фокусе на поле ввода.
  - Монтаж — в `client/src/routes/(app)/+layout.svelte` между контентом и нижним таб-баром; обёрнут в `{#if !isChatTickerHidden(page.url.hash)}` (на боевых маршрутах тикер скрыт; сейчас `(app)`-layout боевые экраны не обслуживает, проверка нужна фазе 4).
  - BackButton: `useBackButton(fallbackPath, { onBack?, isForcedVisible? })` расширен обратно-совместимыми опциями; при открытой шторке `isForcedVisible` держит кнопку «Назад» видимой даже на корневых экранах, а `onBack` перехватывает нажатие и закрывает шторку, не уходя с экрана.
  - Ошибки rate limit и валидации с сервера приходят в ack `{ error: true, message }`; стор бросает их внутри раннера `createRequestRunner`, и `makeRequest` показывает уведомление через `popup.info`. При сетевой ошибке `emitWithAck` раннер бросает общее сообщение «Не удалось отправить сообщение» (для истории — «Не удалось загрузить историю чата»). Загрузочное состояние (`pending`) и уведомления об ошибках в сторе обеспечивает `createRequestRunner`; его `pending` экспонируется реактивным геттером.
- Компоненты: `ChatDrawer` (единый компонент с каналами и внутренними табами «Общий | Игровой», peek-тикер и непрочитанные), `BattleLog` (новый презентационный слой боевого лога — лента по раундам, цвета и SVG-иконки), набор SVG-иконок действий/эффектов и палитра классов событий (см. §4.3). Отдельный `ChatTicker` не нужен: его роль исполняет peek-состояние `ChatDrawer`.
- Стор боевого лога: раунды хранятся по номеру (`Map<number, BattleLogRound>` или сортированный массив). Начальная синхронизация из `game:connected.log` заменяет весь набор; и синхронизация, и живой `game:log` применяются через upsert/replace по `round` с сортировкой по возрастанию — раунд не рендерится дважды, даже если `game:log` гонится с `game:connected` после reconnect.
- Боевой экран: интеграция `BattleLog`, `ChatDrawer` с автоактивацией боевого канала, подписка на `game:log` и синхронизация истории из ack `game:connected`.
- **Финал для погибшего игрока.** Сейчас обработчик `game:end` (`client/src/lib/game/utils/state.svelte.ts`) в ответ на `game:end` с пустым `[]` от погибшего игрока вызывает `showGameResult(undefined)` (no-op) и сразу `goto('#/')`, закрывая боевой экран. Клиент не должен закрывать боевой экран по `game:end` погибшего до того, как применён и отрисован последний раунд `BattleLog`: финальный раунд показывается на экране смерти/итогов (итоги `showGameResult` выводятся вместе с последним раундом лога, а не поверх мгновенного редиректа), а переход на `#/` выполняется только после применения лога. **Выход для погибшего не должен зависеть от `showGameResult`:** сервер по-прежнему отправляет погибшему `game:end` с пустым `[]` (в `dead` только данные игроков), поэтому `showGameResult` с `undefined` — no-op и окно итогов не откроется. На экране смерти после последнего раунда обязательна собственная явная кнопка выхода (например, «Покинуть бой» / «В лобби»), по нажатию которой выполняется `invalidate('app:character')` и `goto('#/')`; игрок никогда не остаётся на экране боя без возможности выйти. Если для погибшего нужны итоги/награда, сервер должен передавать их в отдельном поле/событии, а не рассчитывать на пустой `game:end`.
- Разметка (решено в фазе 0): вместо `--tg-safe-area-inset-*` в `client/src/routes/layout.css` заводятся переменные `--safe-*` (max из `--tg-viewport-safe-area-inset-*` и `env(safe-area-inset-*)`) и `--content-safe-*` (max из `--tg-viewport-content-safe-area-inset-*` и `--safe-*`), утилиты Tailwind `*-safe-*`/`*-content-safe-*` для layout'ов `(app)` и боевого экрана. Нативные ✕/⚙ в fullscreen не покрываются клиентскими инсетами — компенсируются `--native-controls-height: 48px` и `--fullscreen-extra-top` (включается по `viewport.isFullscreen`). **Решено в фазе 1:** `body` берёт `height: var(--app-stable-height)` (viewport stable height `--tg-viewport-stable-height`, fallback `100dvh`), а не `--app-height`, чтобы layout не прыгал при открытии/закрытии панелей Telegram; `--app-height` оставлена определённой.

---

## 6. Этапы и оценка объёма

Оценка в рабочих днях для одного разработчика, с тестами:

| Фаза | Содержание | Оценка |
|---|---|---|
| 0. Прототип fullscreen | Проверка версии tma.js, `requestFullscreen` на реальных устройствах (iOS/Android), поведение swipe/back | 1–2 дн |
| 1. Fullscreen + layout | `initTMA`, safe area, настройка, адаптация `(app)`-layout и боевого экрана, fallback `expand` | 2–4 дн |
| 2. Боевой лог в UI | DTO `BattleLogEntry`/`BattleLogRound`/`BattleLogPlayer` в `@fwo/shared`, сериализация `HistoryItem` → DTO, `game:log` (для погибших — до `game:end`/удаления из комнаты), показ финального раунда на экране итогов погибшего, история раундов в ack `game:connected` с дедупликацией по `round` на клиенте, клиентский рендер `BattleLog` (цвета, иконки по `actionKey`, группировка); дублирование в Telegram НЕ отключается | 4–6 дн |
| 3. Чат: инфраструктура + глобальная шторка | Модель, rooms/события, rate limit, `ChatDrawer` / peek-тикер, история | 4–6 дн |
| 4. Боевой чат | Канал `chat:game:*` как табы в едином `ChatDrawer`, TTL истории | 1–2 дн |
| 5. Чистка уведомлений и Telegram-дублирования | Аудит broadcast-хелперов (forest/tower/MM-посты), отключение топиков/канала за флагом, DM-политика «только офлайн» (перенос `sendLevelUpCongratulations` из `gameHelper.ts` в `NotificationService` либо проверки `activeConnections`/`notificationSettings` на этом пути; `broadcastLevelUp`/канал — в аудит), удаление `lobby:help` / канал-линка, настройки | 2–4 дн |

Итого: **~14–24 рабочих дней (≈3–4 недели)**. MVP (фазы 0–2), закрывающий основную боль пользователя (fullscreen + боевой лог в UI), — **~1–1.5 недели**.

---

## 7. Риски и открытые вопросы

- ~~**Версия tma.js / поддержка Bot API 8.0**~~ — **закрыто в фазе 0:** `@tma.js/sdk-svelte@1.0.23` (`@tma.js/sdk@3.3.0`) уже поддерживает Bot API 8.0, обновление SDK не требуется.
- **Модерация глобального чата** (спам/токсичность): минимальный набор — rate limit плюс мут/удаление сообщений модератором; кнопка репорта — позже. В фазе 3 на сервере уже работают rate limit (10 сообщений/мин) и антиспам-очистка текста; мут/удаление и репорты остаются открытыми.
- **Привычка комьюнити читать историю в канале.** Переходное дублирование снимает резкость: канал живёт как раньше, пока UI-лог не приживётся; отключение — только после анонса в канале.
- **Дизайн иконок и палитры цветов.** Отдельная UI-работа: нужен набор SVG-иконок для всех `actionKey`/эффектов; можно начинать с малого — иконки для частых событий.
- **Telegram-лимиты на DM** при массовых уведомлениях — уже частично закрыты throttle-подходом из #591.
- **Открытые вопросы:**
  - ~~нужна ли персистентность боевого чата после конца игры;~~ — **решено в фазе 3:** игровые сообщения персистятся с TTL-индексом `expiresAt` (24 ч, включается в фазе 4), глобальный чат персистентный;
  - нужен ли чат в лобби ожидания (перед стартом боя);
  - ~~глубина истории глобального чата: последние N дней или бесконечная пагинация.~~ — **решено в фазе 3:** бесконечная пагинация по 30 сообщений с курсором `before`, глобальные сообщения не истекают.
