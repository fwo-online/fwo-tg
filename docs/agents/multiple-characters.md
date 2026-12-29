# Multiple Characters — несколько персонажей

Фича, добавленная в ветке `feat-multiple-character`. Позволяет пользователю иметь несколько персонажей, переключаться между ними.

## Мотивация

- Раньше: 1 персонаж на Telegram-пользователя (`owner` = уникальный)
- Теперь: `owner` = не уникальный, несколько персонажей, один активный

## Схема

```
Char {
  owner: string;          // Telegram user ID (НЕ уникальный)
  active: boolean;        // default: true — только один активный
  deleted: boolean;       // default: false — soft-delete
  ...
}
```

## Миграция

```bash
cd server && bun run migrate-active
```

Устанавливает `active: true` всем существующим не-удалённым персонажам.

## Инварианты

- **Только один активный персонаж на owner** (поддерживается в `createCharacter`, `activate`, `remove`)
- `createCharacter` деактивирует остальных перед созданием нового
- `activate()` деактивирует остальных, оставляет только целевого
- `remove()` при удалении активного авто-активирует любого другого

## Проблемы с кешем (и их решения)

### Проблема
`arena.characters` кеширует `CharacterService` экземпляры. При деактивации персонажа его `charObj.active` остаётся `true` в кеше.

### Решения

1. **`activate()`** — помечает деактивированных в кеше `active: false`, не удаляя их из `arena.characters` (инстанс может участвовать в бою/башне/лесу, его пересоздание потеряет игровое состояние):
```typescript
for (const [id, cached] of Object.entries(arena.characters)) {
  if (cached.owner === this.owner && id !== this.id) {
    cached.charObj.active = false;
  }
}
```

2. **`getAllCharacters()`** — синхронизирует `active` из БД:
```typescript
if (cached) {
  cached.charObj.active = char.active;  // свежие данные из БД
  return cached;
}
```

3. **`deactivateOtherCharacters()`** — явный `new Types.ObjectId(excludeId)` в `$ne`:
```typescript
{ owner, _id: { $ne: new Types.ObjectId(excludeId) }, deleted: false }
```
Mongoose не всегда авто-кастит строку в ObjectId внутри оператора `$ne`.

## Атомарные обновления и гонки

`CharacterService` больше не сохраняет документ целиком: все изменения пишутся точечно через `persistUpdate(query, { filter?, session? })` — только затронутые поля (`$inc`, `$set`/`$unset`/`$push`/`$pull`/`$addToSet`, dotted-пути). Параллельные действия с персонажем (бой, лес, башня, рынок) не перезаписывают чужие изменения ресурсов/статистики.

- Списание ресурсов использует `$inc` с условными guard-фильтрами `$gte` — потерянные обновления, отрицательный баланс и двойное списание невозможны. `takeResources` нормализует компоненты (отбрасывает служебные ключи Mongoose Map) перед проверкой и апдейтом.
- Прокачка/изучение/достижения/контракты выполняются одним условным атомарным апдейтом (`free >=`, `bonus >=`, `claimedAchievements: { $ne }`, dotted-прогресс контрактов) — двойная выдача награды или повторное списание исключены даже между процессами.
- Изучение/повышение магии, умений и пассивных умений дополнительно проверяет ожидаемый предыдущий уровень (`lvl === 1 ? { $in: [null, 0] } : lvl - 1`) — параллельное изучение из другого процесса не перезапишет уже повышенный уровень.
- `CharacterAttributes.increaseAttributes` начисляет только дельты характеристик через `$inc` (`harks.<attr>`) и `free` с guard-фильтром `free >=`, не перезаписывая `harks` целиком.
- `updatePenalty` и `leaveClan` выполняются под `withCharacterLock` (`character:<id>`) для сериализации изменений штрафов/клана с остальными апдейтами персонажа.
- `updateCharacterIf` применяет `{ ...filter, _id: id, deleted: false }`, поэтому переданный вызывающим фильтр не может переопределить `_id` или `deleted`.
- Создание/отмена/покупка лотов маркета выполняются в `mongoose.connection.transaction()` с передачей `session` в `persistUpdate`/операции инвентаря и откатом кэша из снимков при ошибке.
- После успешного апдейта кэш синхронизируется из возвращённого БД документа (`syncFromDocument`, скалярные поля без populated-связей `items`/`equipment`/`clan`).

Подробнее о локах и атомарных операциях — в [server-patterns.md](server-patterns.md#локи-и-атомарные-обновления).

## API

### Сервер

| Метод | Путь | Описание |
|---|---|---|
| GET | `/character/my` | Список всех персонажей пользователя |
| PATCH | `/character/:id/activate` | Сделать персонажа активным (403 если чужой) |
| GET | `/character/list?ids=...` | Публичные объекты по ID (без изменений) |

### Клиент

```typescript
getMyCharacters()      → GET /character/my
activateCharacter(id)  → PATCH /character/:id/activate
```

## Клиентский UX

### `/create` (CharacterCreatePage)
- Вне ProtectedRoute (нет WebSocket)
- `getMyCharacters()` на mount
- 0 персонажей → сразу форма создания
- Есть персонажи → список + «Создать нового» (скрывает/показывает форму)
- Активный: «Войти» → `navigate('/character')`
- Неактивный: «Сменить» → `activateCharacter(id)` → `window.location.reload()`
- После создания: `window.location.href = '/'` (пройти ProtectedRoute)

### `/settings` (SettingsPage)
- Внутри ProtectedRoute
- Секция «Персонажи»: список + кнопки «Активен»(disabled)/«Сменить»
- «Создать нового» → `navigate('/create')`
- «Удалить текущего» → `deleteCharacter()` → `window.location.reload()`

## Перезагрузка страницы

После операций, меняющих активного персонажа, нужен **полный reload** (не SPA-навигация):
- WebSocket должен переподключиться с новым активным персонажем
- ProtectedRoute загружает нового персонажа через `getCharacter`

Точки reload:
- Создание персонажа → `window.location.href = '/'`
- Активация → `window.location.reload()`
- Удаление → `window.location.reload()`

## Файлы, затронутые фичей

### Сервер
- `server/models/character.ts` — поле `active`
- `server/api/character.ts` — `findCharacters`, `deactivateOtherCharacters`, `activateCharacter`, `activateAnyCharacter`
- `server/arena/CharacterService/CharacterService.ts` — `getCharacter(owner)` +active, `getAllCharacters`, `activate()`, `remove()` авто-активация
- `server/server/character.ts` — роуты `/my`, `/:id/activate`
- `server/cli/migrateActive.ts` — миграция
- `shared/character/characterSchema.ts` — `active?: boolean`

### Клиент
- `client/api/character.ts` — `getMyCharacters()`, `activateCharacter()`
- `client/modules/character/pages/CharacterCreatePage.tsx` — список + форма
- `client/modules/settings/pages/SettingsPage.tsx` — секция «Персонажи»
- `client/modules/settings/hooks/useSettingsCharacter.ts` — reload после удаления
- `client/components/ProtectedRoute.tsx` — `hydrated` state
