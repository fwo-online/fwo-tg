# Клиентские паттерны

## Роутинг

Файл: `client/router.tsx`

```
/                          → редирект на /character
/create                    → CharacterCreatePage (без ProtectedRoute!)
--- ProtectedRoute ---     (middleware: WebSocket, loader: getCharacter)
  /character/*             → страницы персонажа
  /lobby/*                 → лобби (арена, практика, лес)
  /settings                → настройки
  /agora/*                 → рынок
  /game/:gameID            → игра
  /tower/:towerID          → башня
  /forest/:forestID        → лес
/error                     → ошибка
/connection-error          → ошибка подключения
*                          → редирект на /character
```

**Важно**: `/create` — **единственная** страница вне ProtectedRoute. Не имеет WebSocket, не требует активного персонажа.

## ProtectedRoute

Файл: `client/components/ProtectedRoute.tsx`

```typescript
middleware (WebSocket) → loader (GET /character) → компонент
                                                        ├─ useEffect: setCharacter(character)
                                                        ├─ !character     → Navigate /
                                                        ├─ !hydrated      → HydrateFallback
                                                        └─ hydrated       → ProtectedRouteGuards + дети
```

**Гидратация стора** (`hydrated` state): `setCharacter` вызывается в `useEffect`, а не в теле компонента (избегает «Cannot update a component while rendering»).

**HydrateFallback**: показывает «Загрузка...» пока стор не готов.

## Zustand сторы

### useCharacterStore (`client/modules/character/store/character.ts`)

```typescript
interface CharacterState {
  character: Character | undefined;
  setCharacter: (c?: Character) => void;
  setGame: (game?: string) => void;
  setTower: (tower?: string) => void;
  setForest: (forest?: string) => void;
  setClan: (clan: Clan) => void;
}
```

`useCharacter()` — хук-селектор, бросает `'Character is not loaded'` если `character === undefined`.

## API клиент

Файл: `client/src/lib/api.ts`

```typescript
// Типизированный Hono RPC клиент
export const client = hc<Server>(apiUrl ?? '/api', {
  headers: () => ({ Authorization: `tma ${initData.raw()}` }),
});

export class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

// Обработчик запросов: ok → json, не ok → throw RequestError со status
export const createRequest = (method) => async (args) => {
  const res = await method(args);
  if (res.ok) return res.json();
  throw new RequestError(res.status, await res.text());
};
```

### API персонажа (`client/api/character.ts`)

```typescript
getCharacter()            → GET /character
getMyCharacters()         → GET /character/my
createCharacter(dto)      → POST /character
activateCharacter(id)     → PATCH /character/:id/activate
deleteCharacter()         → DELETE /character
getCharacterList(ids)     → GET /character/list?ids=...
```

## WebSocket

Файл: `client/src/lib/api.ts`, `client/src/lib/config.ts`, `client/src/routes/+layout.ts`.

```typescript
const socketUrl = getSocketUrl(apiUrl); // только origin (или undefined для относительного /api)
createWebSocket() → ждёт Socket.IO 'connect' (таймаут 15s; сразу reject при !socket.active)
  auth: { authorization: `tma ${initData.raw()}` }
```

- Корневой `client/src/routes/+layout.ts` делает `depends('app:character')`, запрашивает `GET /character` через `createRequest` и только после загрузки персонажа вызывает `createWebSocket()`.
- При `RequestError` со статусом `404` (нет персонажа) выполняется `redirect(307, '#/create')`, кроме `hashPath === '#/create'` и `'#/help'` — там возвращается `{ character: undefined, socket: undefined }`, чтобы deep-link на помощь работал без персонажа.
- Для `hashPath === '#/help'` пустые данные без сокета возвращаются при любых ошибках загрузки персонажа или подключения WS — справочник не требует персонажа и сокета.
- Любая другая ошибка загрузки персонажа или подключения WS → `redirect(307, '#/error')`. На `hashPath === '#/error'` и `'#/connection-error'` load возвращается сразу с `{ character: undefined, socket: undefined }`, без запроса персонажа и подключения сокета, чтобы не зациклить редирект и не вытеснить новую сессию с другого устройства. На странице ошибки по умолчанию есть кнопка «Перезагрузить» (с учётом safe-area), которая переходит на `#/` и повторяет загрузку персонажа и подключение сокета (простой `reload()` остался бы на `#/error`, где `load` ничего не запрашивает). На `#/connection-error` та же кнопка перезагружает страницу: `resolveStartHash` в `hooks.client.ts` сбрасывает hash на `#/`, после чего сессия переподключается.
- Если сервер закрыл сокет причиной `io server disconnect` (это соединение вытеснено новым подключением того же пользователя), `socket.on('disconnect')` в `client/src/lib/api.ts` перенаправляет на `#/connection-error` (`goto('#/connection-error')`); прочие причины логируются.
- На `document` `visibilitychange` (когда вкладка снова видима) и `window` `online` клиент вызывает `socket.connect()`, только если `!socket.connected && socket.active` — после явного/серверного disconnect (`socket.active === false`) переподключения нет, чтобы не устраивать ping-pong между устройствами.
- Игровые экраны переподписываются на события сокета при каждом `connect`: `initGameState`, `useLobbyQueue`, лес и башня вызывают начальный запрос/регистрацию в `onMount` и повторяют их на `socket.on('connect', …)` (с `socket.off` в cleanup), чтобы после переподключения восстановить состояние.
- В Лесу (`client/src/routes/(app)/lobby/forest/+page.svelte`, `client/src/routes/forest/[forestID]/+page.svelte`) вызовы `emitWithAck` ограничены `socket.timeout(10000)`: при таймауте `forest:connect` отображается ошибка соединения с кнопкой «Повторить» (без редиректа и цикла с `useForestGuard`), а при явном `res.error` от сервера очищается `character().forest` перед переходом на `#/`.

Контекст: `getSocket()` / `setSocket()` (`client/src/lib/constext/socket.ts`)

## Страницы

### CharacterCreatePage
- Вне ProtectedRoute → нет WebSocket, нет активного персонажа
- `getMyCharacters()` на mount
- Если 0 персонажей → сразу форма создания (SelectCharacter)
- Если есть → список + кнопка «Создать нового»
- Активный: кнопка «Войти» → navigate /character
- Неактивный: кнопка «Сменить» → activateCharacter + reload
- Создание: `window.location.href = '/'` (чтобы пройти ProtectedRoute)

### SettingsPage
- Внутри ProtectedRoute → есть активный персонаж
- Секция «Персонажи»: список всех, кнопки «Активен»/«Сменить»
- «Создать нового» → navigate /create
- «Удалить текущего» → deleteCharacter + reload
- «Управление аккаунтом» — только если есть клан

### CharacterPage
- Главная страница персонажа: карточка с классом/уровнем/опытом
- Навигация: Характеристики, Магии/Умения, Пассивные, Инвентарь, Клан

### Создание клана (`client/src/routes/(app)/character/clan/create/+page.svelte`)
- Форма ввода названия клана с подсказкой по формату (`nameSchema`: 3–16 символов, только буквы и цифры) и блокировкой кнопки при пустом вводе (`createRequestRunner` синхронизирует `button.disabled` с `disabled()`).
- Ошибки запросов (включая ошибки валидации `HTTP 400`) отображаются через общий игровой диалог `popup.info` (`client/src/lib/utils/make-request.svelte.ts` → `client/src/lib/components/Popup/popup.svelte.ts`).
- После успешного `POST /clan` (`client/src/lib/clan/clan.svelte.ts`) инвалидируются `app:clans` и `app:character`, выполняется переход на `#/character/clan` (`replaceState: true`) и показывается уведомление.

## Общие компоненты

| Компонент | Файл | Назначение |
|---|---|---|
| `AppLayout` | `client/components/AppLayout.tsx` | Нижняя навигация (Персонаж, Мир, Рынок) + Outlet |
| `ProtectedRoute` | `client/components/ProtectedRoute.tsx` | WebSocket + загрузка персонажа |
| `Card` | `client/components/Card/Card.tsx` | Карточка с заголовком |
| `Button` | `client/components/Button/Button.tsx` | Кнопка (NES.css стиль) |
| `withSettingsButton` | `client/hocs/withSettingsButton.tsx` | Кнопка настроек Telegram Mini App |

## Важные хуки

```typescript
useCharacter()              // Текущий персонаж из стора (бросает если undefined)
useRequest()                // [AsyncState, makeRequest] — асинхронные операции с состоянием загрузки
usePopup()                  // popup.confirm / popup.alert — диалоги подтверждения
useSyncCharacter()          // syncCharacter / clearCharacter — обновление стора
useCharacterGuard()         // Следит за gameId персонажа → навигация в игру
useGameGuard()              // Следит за статусом игры
useMountEffect()            // useEffect с пустыми deps
```

## Стили

- NES.css — ретро-игровая библиотека стилей
- Tailwind CSS — утилитарные классы
- CSS Modules — для специфичных компонентов (CharacterSelect, CharacterExp)
- Telegram Mini App: `var(--tg-theme-*)` — цвета темы Telegram
