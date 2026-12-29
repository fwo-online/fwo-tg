# Спецификация: Модель `User`, лимит слотов персонажей и покупка дополнительных слотов за Telegram Stars

- **Статус:** Черновик на ревью (Draft)
- **Связанный proposal:** [`docs/specs/pve-retention-ux-proposal.md`](pve-retention-ux-proposal.md) (`P8 (prep)`, Фаза 1A)
- **Затрагиваемые слои:** `shared`, `server` (включая миграцию БД), `client`, `docs/agents/multiple-characters.md`, `docs/agents/server-patterns.md`, `docs/guide/`

---

## 1. Контекст, проблема и цель

Фича Multiple Characters позволяет одному Telegram-пользователю (`owner`) создать нескольких персонажей с разными профессиями, чтобы попробовать игру за другой класс и другой билд. При этом **играть несколькими персонажами одновременно нельзя** (в каждый момент времени активен только один персонаж), а **прокачка, характеристики, инвентарь, золото, компоненты и прогресс полностью разделены между персонажами**.

Сейчас в системе отсутствует модель пользователя (`User`), а на количество персонажей у одного `owner` нет никакого ограничения. Это создаёт две взаимосвязанные проблемы:
- **Неограниченное создание персонажей:** даже при поочерёдной игре это открывает поочерёдный фарм асинхронных и суточных наград в будущих серверных активностях (Мировой Босс `P8`, суточная Бодрость `vigor`, контракты), бесконтрольное занятие уникальных никнеймов и раздувание коллекции `characters` брошенными персонажами.
- **Отсутствие аккаунтного уровня хранения:** данные, относящиеся к самому Telegram-пользователю, а не к конкретному персонажу, либо дублируются на каждом `Character` (как `notificationSettings`, которые рассинхронизируются при переключении персонажей и сбрасываются при создании нового), либо вынужденно вычисляются косвенно через агрегацию/фильтрацию `PaymentModel`.

**Цели:**
1. Ввести модель **`User`** (`server/models/user.ts`, коллекция `users`) как единый источник истины для аккаунтных данных игрока:
   - **`extraCharacterSlots`** — количество купленных дополнительных слотов персонажей (`0..3`);
   - **`notificationSettings`** — единые настройки Telegram-уведомлений на аккаунт (переносятся с `Character` на `User` через идемпотентную миграцию БД).
2. Сохранить изначальный смысл Multiple Characters — возможность попробовать разные классы/профессии с независимой прокачкой и инвентарём — в рамках разумного базового лимита **3 бесплатных слота** на пользователя.
3. Разрешить покупку дополнительных слотов **исключительно за Telegram Stars** (без оплаты арканитом/золотом) по фиксированной цене **300 ⭐** за слот.
4. Установить верхний предел (hard cap) **6 слотов** на пользователя (`3` базовых + до `3` покупных — достаточно, чтобы покрыть все 4 базовых класса и оставить слоты под эксперименты с ветками/подклассами).
5. Применить политику **soft-cap** к существующим аккаунтам с `> 3` персонажами (и при рефанде оплаты слота): текущие персонажи не удаляются и не блокируются, но создание новых запрещено, пока `used >= max`.
6. Обеспечить защиту от гонок (параллельное создание персонажей, двойная оплата инвойсов, повторная доставка `:successful_payment`) и корректную обработку `:refunded_payment` без удаления персонажей.

---

## 2. Продуктовые правила и инварианты

| Параметр | Значение | Комментарий |
|---|---|---|
| `BASE_CHARACTER_SLOTS` | `3` | Бесплатные слоты на каждого пользователя (`User`) |
| `MAX_CHARACTER_SLOTS` | `6` | Жёсткий верхний потолок (hard cap) на пользователя |
| `MAX_EXTRA_CHARACTER_SLOTS` | `3` | Максимум покупных слотов (`MAX_CHARACTER_SLOTS - BASE_CHARACTER_SLOTS`) |
| Цена 1 дополнительного слота | `300 ⭐` | Фиксированная, только Telegram Stars (`InvoiceType.CharacterSlot`) |
| Учёт живых персонажей (`used`) | `deleted: false` | Удалённые (`deleted: true`) персонажи слот не занимают |
| Политика превышения (`used > max`) | **Soft-cap** | Все существующие персонажи доступны для игры, переключения и удаления; создание нового заблокировано до выполнения `used < max` |
| Настройки уведомлений (`notificationSettings`) | Уровень `User` | Единые для всех персонажей одного Telegram-аккаунта; сохраняются при переключении, создании и удалении персонажей |

### Инварианты
1. **Единый аккаунт (`User`) при полной изоляции персонажей:** квота слотов (`extraCharacterSlots`) и настройки уведомлений (`notificationSettings`) хранятся на `User` (ключ — `telegramId`, совпадающий по формату со строковым `Char.owner`). Сами персонажи остаются полностью независимыми (отдельные прокачка, инвентарь, ресурсы, прогресс) и не могут играть одновременно (активен строго один персонаж). Удаление персонажа освобождает занятый слот (`used - 1`), купленные слоты (`extra`) при этом сохраняются навсегда (кроме случая рефанда).
2. **Неразрушимость активного персонажа:** отказ в создании персонажа по лимиту **не должен** деактивировать текущего активного персонажа пользователя.
3. **Защита от двойной оплаты и атомарность начисления:**
   - Между `pre_checkout_query` и `:successful_payment` слот временно резервируется на документе `Invoice` (`reservedUntil`, TTL 2 минуты), чтобы два параллельных `pre_checkout_query` при `5/6` или повторная попытка оплаты той же ссылки не получили оба `true`.
   - Повторная доставка `:successful_payment` с тем же `telegram_payment_charge_id` обрабатывается идемпотентно (второй слот не начисляется, ложный рефанд не выполняется).
   - Начисление слота (`User.extraCharacterSlots += 1`) и запись аудиторского `Payment` выполняются атомарно в MongoDB-транзакции (`mongoose.connection.transaction`).
   - Если списание Stars сверх лимита `6/6` или повторное списание по уже оплаченному инвойсу всё же произошло (например, после истечения TTL резерва), бот автоматически возвращает Stars через `bot.api.refundStarPayment`, не изменяя `User.extraCharacterSlots`.
4. **Безопасность рефанда:** `:refunded_payment` по `InvoiceType.CharacterSlot` **не удаляет** персонажей пользователя; `User.extraCharacterSlots` уменьшается на 1 (не ниже `0`) атомарно в транзакции с пометкой платежа `refunded: true`, причём только если этот платёж ранее начислял слот и ещё не был возвращён (защита от повторной доставки и от ложного списания после авто-рефанда).
5. **Невозможность оплаты сверх hard cap:** нельзя ни создать инвойс, ни подтвердить `pre_checkout_query`, если сумма `BASE_CHARACTER_SLOTS + User.extraCharacterSlots + reserved` достигла `MAX_CHARACTER_SLOTS`.

---

## 3. Shared-контракты (`shared/`)

### 3.1. Константы и типы слотов (`shared/character/characterSlots.ts`)

Реэкспортировать из `shared/character/index.ts` (и тем самым из `@fwo/shared`):

```ts
export const BASE_CHARACTER_SLOTS = 3;
export const MAX_CHARACTER_SLOTS = 6;
export const MAX_EXTRA_CHARACTER_SLOTS = MAX_CHARACTER_SLOTS - BASE_CHARACTER_SLOTS;

export interface CharacterSlotsInfo {
  /** Количество живых (deleted: false) персонажей пользователя */
  used: number;
  /** Базовое количество бесплатных слотов (3) */
  base: number;
  /** Количество купленных слотов из User.extraCharacterSlots (0..3) */
  extra: number;
  /** Текущий лимит пользователя: Math.min(base + extra, MAX_CHARACTER_SLOTS) */
  max: number;
  /** Абсолютный максимум слотов на аккаунт (6) */
  hardCap: number;
  /** Можно ли создать нового персонажа сейчас (used < max) */
  canCreate: boolean;
  /** Можно ли докупить ещё один слот (max < hardCap) */
  canBuySlot: boolean;
  /** Стоимость 1 дополнительного слота в Telegram Stars (300) */
  slotPriceStars: number;
}
```

### 3.2. Тип инвойса (`shared/shared/invoice.ts`)

Добавить `CharacterSlot` в `InvoiceType` и `invoiceTypes`:

```ts
export enum InvoiceType {
  ResetAttributes = 'resetAttributes',
  ChangeName = 'changeName',
  Donation = 'donation',
  CharacterSlot = 'characterSlot',
}

export const invoiceTypes = {
  // ...существующие типы...
  [InvoiceType.CharacterSlot]: {
    stars: 300,
    title: 'Дополнительный слот персонажа',
  },
};
```

> Поле `components` у `InvoiceType.CharacterSlot` намеренно отсутствует — покупка доступна только за Telegram Stars.

### 3.3. Настройки уведомлений (`shared/notifications/notificationSettingsSchema.ts` и `shared/character/characterSchema.ts`)

- В `shared/notifications/notificationSettingsSchema.ts` (где уже определены `NotificationSettings`, `NotificationType`, `DEFAULT_NOTIFICATION_SETTINGS`) добавить Valibot-схему для частичного обновления:
  ```ts
  export const notificationSettingsPatchSchema = v.object({
    gameStart: v.optional(v.boolean()),
    gameEnd: v.optional(v.boolean()),
    afkWarning: v.optional(v.boolean()),
    dailyRewards: v.optional(v.boolean()),
    levelUp: v.optional(v.boolean()),
  });
  ```
- В `shared/character/characterSchema.ts` **удалить** поле `notificationSettings?: NotificationSettings` из типа `Character` (настройки теперь относятся к `User` и запрашиваются/обновляются через `/user/notification-settings`).

---

## 4. Серверная архитектура (`server/`)

### 4.1. Модель `User` (`server/models/user.ts`) и API (`server/api/user.ts`)

Вводится новая Mongoose-модель **`UserModel`** (коллекция `users`) — единый источник истины для аккаунтных данных игрока.

**Схема `server/models/user.ts`:**
```ts
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  MAX_EXTRA_CHARACTER_SLOTS,
  type NotificationSettings,
} from '@fwo/shared';
import mongoose, { type Model, Schema, type Types } from 'mongoose';

export interface User {
  _id: Types.ObjectId;
  id: string;
  telegramId: string;
  extraCharacterSlots: number;
  notificationSettings: NotificationSettings;
  createdAt: Date;
  updatedAt: Date;
}

export type UserModel = Model<User> & typeof User;
export class User {}
```
- `telegramId`: `{ type: String, required: true, unique: true }` (строковый Telegram User ID, тот же формат, что `Char.owner`).
- `extraCharacterSlots`: `{ type: Number, default: 0, min: 0, max: MAX_EXTRA_CHARACTER_SLOTS }`.
- `notificationSettings`: вложенная схема (`{ _id: false }`) с boolean-полями `gameStart`, `gameEnd`, `afkWarning`, `dailyRewards`, `levelUp` и фабрикой `default: () => ({ ...DEFAULT_NOTIFICATION_SETTINGS })` (избегает разделения общего объекта по ссылке между документами).
- Опция схемы `{ timestamps: true }`.

**API-слой `server/api/user.ts`** *(возвращает plain-объекты через `.lean()` / `.toObject()`, чтобы при работе с вложенным `notificationSettings` не утекали внутренние поля Mongoose-поддокументов)*:
1. **`findUser(telegramId: string): Promise<User | null>`** — `UserModel.findOne({ telegramId })`. Используется на read-only путях (`getCharacterSlots`, `NotificationService`, `pre_checkout_query`), чтобы не создавать документы в БД при обычном чтении.
2. **`getOrCreateUser(telegramId: string): Promise<User>`** — атомарный upsert:
   `UserModel.findOneAndUpdate({ telegramId }, { $setOnInsert: { telegramId, extraCharacterSlots: 0, notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS } } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })` (с fallback на `findOne` при редкой ошибке `E11000` при конкурентном upsert вне лока).
3. **`getUserNotificationSettings(telegramId: string): Promise<NotificationSettings>`** — читает `findUser(telegramId)` и возвращает `{ ...DEFAULT_NOTIFICATION_SETTINGS, ...user?.notificationSettings }`.
4. **`updateUserNotificationSettings(telegramId: string, patch: Partial<NotificationSettings>): Promise<NotificationSettings>`** — внутри `withOwnerLock(telegramId, ...)`: вызывает `getOrCreateUser(telegramId)`, собирает `merged = { ...DEFAULT_NOTIFICATION_SETTINGS, ...user.notificationSettings, ...patch }`, сохраняет через `UserModel.findOneAndUpdate({ telegramId }, { $set: { notificationSettings: merged } }, { returnDocument: 'after' })` и возвращает `merged`.
5. **`incrementExtraCharacterSlots(telegramId: string, maxExtra = MAX_EXTRA_CHARACTER_SLOTS): Promise<User | null>`** — атомарно выполняет `UserModel.findOneAndUpdate({ telegramId, extraCharacterSlots: { $lt: maxExtra } }, { $inc: { extraCharacterSlots: 1 } }, { returnDocument: 'after' })`. Вызывается после `getOrCreateUser(telegramId)` внутри `withOwnerLock` и транзакции.
6. **`decrementExtraCharacterSlots(telegramId: string): Promise<User | null>`** — атомарно выполняет `UserModel.findOneAndUpdate({ telegramId, extraCharacterSlots: { $gt: 0 } }, { $inc: { extraCharacterSlots: -1 } }, { returnDocument: 'after' })`.

> В файлах, где уже импортируется `User` из `@tma.js/init-data-node` (`userMiddleware.ts`, `invoice.ts`, `ServiceShop.ts`), для Telegram-типа использовать алиас `type { User as TelegramUser }` при пересечении имён.

### 4.2. Перенос `notificationSettings` с `Character` на `User` и миграция БД

**Изменения в коде:**
- `server/models/character.ts`: удалить `notificationSettings` из интерфейса `Char` и схемы `character`.
- `server/arena/CharacterService/CharacterService.ts`: удалить `notificationSettings` из `saveToDb()` и `toObject()`.
- `server/server/character.ts`: удалить `PATCH /character/notification-settings` (переезжает на `PATCH /user/notification-settings`).
- `server/services/NotificationService.ts`:
  - Перевести `shouldSendNotification(owner: string, notificationType: NotificationType): Promise<boolean>` на чтение `await getUserNotificationSettings(owner)` (из `UserModel`, с дефолтом `DEFAULT_NOTIFICATION_SETTINGS`).
  - В `sendGameStartNotification(character, gameId)` и `sendAfkWarningNotification(character, gameId)` проверять `await this.shouldSendNotification(character.owner, 'gameStart' | 'afkWarning')`.
  - В `sendGameStartNotification` проверка `this.isPlayerConnected(character.owner)` остаётся первой, чтобы не делать запрос в БД для онлайн-игроков.
  - Внешние сигнатуры `sendGameStartNotification` и `sendAfkWarningNotification` (и вызовы в `server/helpers/gameHelper.ts`) не меняются.

**Миграция БД (`server/migrations/<YYYYMMDD>_001_migrate_users_and_notification_settings.ts`):**
Выполняется автоматически через `bun run migrate` перед запуском сервера:
1. Синхронизирует индексы: `await UserModel.syncIndexes()`, `await InvoiceModel.syncIndexes()`, `await PaymentModel.syncIndexes()`.
2. Читает сырую коллекцию `CharModel.collection.aggregate(...)` (т.к. поле `notificationSettings` удалено из Mongoose-схемы `CharModel`):
   - Фильтр `{ deleted: false }`, сортировка `{ active: -1, lastFight: -1, _id: -1 }`, группировка по `owner` (`$first: '$notificationSettings'`).
   - Приоритет отдаётся текущему **активному** персонажу владельца (тому, чьи настройки игрок видел в UI); при отсутствии активного — последнему игравшему / самому новому.
3. Для каждого `owner` формирует нормализованный объект `notificationSettings` (только известные boolean-ключи поверх `DEFAULT_NOTIFICATION_SETTINGS`) и делает идемпотентный upsert:
   ```ts
   await UserModel.updateOne(
     { telegramId: owner },
     {
       $setOnInsert: {
         telegramId: owner,
         extraCharacterSlots: 0,
         notificationSettings,
       },
     },
     { upsert: true },
   );
   ```
   > `$setOnInsert` гарантирует идемпотентность: повторный запуск миграции не перезатрёт уже существующие документы `User`, их `extraCharacterSlots` и актуальные настройки.
4. Удаляет устаревшее поле из коллекции `characters`:
   `await CharModel.collection.updateMany({ notificationSettings: { $exists: true } }, { $unset: { notificationSettings: '' } })`.

### 4.3. Модели `Invoice` и `Payment` (`server/models/invoice.ts`, `server/models/payment.ts`, `server/api/invoice.ts`, `server/api/payment.ts`)

С появлением `UserModel` коллекция `PaymentModel` **не используется** как источник истины для расчёта слотов (никаких `populate('invoice')` и агрегаций при каждом чтении `/user/slots` или создании персонажа) — она остаётся журналом транзакций и механизмом идемпотентности для повторных апдейтов Telegram.

**Изменения в `server/models/invoice.ts` и `server/api/invoice.ts`:**
- Добавить опциональное поле `reservedUntil?: Date` на `Invoice` и индекс `{ user: 1, invoiceType: 1, reservedUntil: 1 }`.
- Константа `INVOICE_RESERVATION_TTL_MS = 2 * 60 * 1000` (2 минуты — перекрывает окно Telegram между `pre_checkout_query` и `:successful_payment`; если оплата не завершилась, резерв автоматически протухает).
- Хелперы в `server/api/invoice.ts`:
  1. **`countActiveReservedInvoices(userId: number, invoiceType: InvoiceType, now?: Date): Promise<number>`** — прямой `InvoiceModel.countDocuments({ user: userId, invoiceType, reservedUntil: { $gt: now } })` (в `:successful_payment` резерв всегда снимается, поэтому join с `PaymentModel` не требуется).
  2. **`reserveInvoice(invoiceId: string, reservedUntil: Date, now?: Date): Promise<boolean>`** — атомарно выставляет `reservedUntil` через `findOneAndUpdate({ _id: invoiceId, $or: [{ reservedUntil: null }, { reservedUntil: { $exists: false } }, { reservedUntil: { $lte: now } }] }, { $set: { reservedUntil } })`; возвращает `true`, если резерв захвачен, и `false`, если инвойс уже зарезервирован.
  3. **`releaseInvoiceReservation(invoiceId: string)`** — сбрасывает `reservedUntil: null`.

**Изменения в `server/models/payment.ts` и `server/api/payment.ts`:**
- Добавить опциональные поля на `Payment` (обратно совместимо со старыми записями):
  - `telegramPaymentChargeId?: string` — уникальный ID списания Stars из `successful_payment.telegram_payment_charge_id`; partial unique индекс `{ telegramPaymentChargeId: 1 }` с `partialFilterExpression: { telegramPaymentChargeId: { $type: 'string' } }`.
  - `refunded?: boolean` (`default: false`) и `refundedAt?: Date` — флаг, позволяющий в `:refunded_payment` отличить реальный рефанд ранее начисленного слота от повторного апдейта или нашего собственного авто-рефанда.
- Добавить индекс `{ invoice: 1 }` (для быстрого `hasPaymentByInvoice`).
- Хелперы в `server/api/payment.ts`:
  1. **`createPayment(payment)`** — сохраняет `Payment` (включая `telegramPaymentChargeId` и `refunded`); при наличии `telegramPaymentChargeId` выполняет идемпотентный `findOneAndUpdate({ telegramPaymentChargeId }, { $setOnInsert: payment }, { upsert: true, returnDocument: 'after' })`.
  2. **`hasPaymentByChargeId(chargeId: string): Promise<boolean>`** — проверяет, обрабатывалось ли уже конкретное списание Stars.
  3. **`hasPaymentByInvoice(invoiceId: string): Promise<boolean>`** — проверяет, существует ли уже активный (`refunded: { $ne: true }`) платёж для данного `invoice`.
  4. **`markPaymentRefunded({ chargeId, invoiceId }): Promise<boolean>`** — атомарно переводит платёж из `refunded: { $ne: true }` в `{ refunded: true, refundedAt: new Date() }` по `telegramPaymentChargeId` (с fallback на `invoice` при отсутствии `chargeId`). Возвращает `true`, **только если** документ был реально обновлён (сигнал для `:refunded_payment`, что слот ранее начислялся и должен быть списан с `User.extraCharacterSlots`).

### 4.4. Расчёт слотов и проверка при создании (`server/api/character.ts`, `server/arena/CharacterService/CharacterService.ts`)

1. **Хелпер в `server/api/character.ts`:**
   ```ts
   export async function countCharacters(owner: string): Promise<number> {
     return CharModel.countDocuments({ owner, deleted: false });
   }
   ```

2. **Метод `CharacterService.getCharacterSlots(owner: string): Promise<CharacterSlotsInfo>`:**
   - Параллельно выполняет два индексированных запроса:
     - `used = await countCharacters(owner)`
     - `user = await findUser(owner)`
   - Вычисляет:
     - `base = BASE_CHARACTER_SLOTS`
     - `extra = Math.min(Math.max(user?.extraCharacterSlots ?? 0, 0), MAX_EXTRA_CHARACTER_SLOTS)`
     - `max = Math.min(base + extra, MAX_CHARACTER_SLOTS)`
     - `hardCap = MAX_CHARACTER_SLOTS`
     - `canCreate = used < max`
     - `canBuySlot = max < hardCap`
     - `slotPriceStars = invoiceTypes[InvoiceType.CharacterSlot].stars`
   - Возвращает `CharacterSlotsInfo`.

3. **Проверка лимита в `CharacterService.createCharacter(charObj)`:**
   - Выполняется **внутри существующего `withOwnerLock(charObj.owner, ...)`** и **строго до `deactivateOtherCharacters(charObj.owner)`**:
     ```ts
     const slots = await CharacterService.getCharacterSlots(charObj.owner);
     if (!slots.canCreate) {
       throw new ValidationError(
         slots.canBuySlot
           ? `Достигнут лимит персонажей (${slots.used}/${slots.max}). Удалите одного из персонажей или купите дополнительный слот.`
           : `Достигнут максимальный лимит персонажей (${slots.used}/${slots.max}). Удалите одного из персонажей, чтобы создать нового.`,
       );
     }
     ```
   - **Почему это надёжно:**
     - `withOwnerLock` (из `server/utils/keyedLock.ts`) сериализует параллельные `POST /character` для одного `owner` — второй запрос при `2/3` увидит `used = 3` и получит `ValidationError`.
     - Проверка стоит до `deactivateOtherCharacters`, поэтому при отказе текущий активный персонаж пользователя остаётся активным и в БД, и в `arena.characters`.

### 4.5. Покупка слота в `ServiceShop` (`server/arena/ServiceShop.ts`)

Добавить метод (учитывает и `User.extraCharacterSlots`, и активные резервы):
```ts
static async getCharacterSlotInvoice(user: TelegramUser) {
  const owner = user.id.toString();

  return withOwnerLock(owner, async () => {
    const now = new Date();
    const [slots, reserved] = await Promise.all([
      CharacterService.getCharacterSlots(owner),
      countActiveReservedInvoices(user.id, InvoiceType.CharacterSlot, now),
    ]);

    if (!slots.canBuySlot) {
      throw new ValidationError(
        `Достигнут максимальный лимит слотов персонажей (${MAX_CHARACTER_SLOTS})`,
      );
    }

    if (slots.base + slots.extra + reserved >= MAX_CHARACTER_SLOTS) {
      throw new ValidationError(
        'Оплата дополнительного слота уже в обработке, подождите пару минут',
      );
    }

    return createInvoice(user, InvoiceType.CharacterSlot);
  });
}
```

### 4.6. HTTP-роуты (`server/server/user.ts`, `server/server/index.ts`, `server/server/character.ts`, `server/server/serviceShop.ts`)

1. **Новый роутер `server/server/user.ts`**, смонтированный в `server/server/index.ts` как `.route('/user', user)` (весь роутер под `userMiddleware`, **без** `characterMiddleware`, т.к. данные принадлежат аккаунту `User`):
   - **`GET /user/slots`** → возвращает `CharacterSlotsInfo` (`200 OK`) через `CharacterService.getCharacterSlots(user.id.toString())`.
   - **`GET /user/notification-settings`** → возвращает `NotificationSettings` (`200 OK`) через `getUserNotificationSettings(user.id.toString())`.
   - **`PATCH /user/notification-settings`** → валидирует JSON через `notificationSettingsPatchSchema`, обновляет настройки через `updateUserNotificationSettings(user.id.toString(), settings)` и возвращает обновлённый `NotificationSettings` (`200 OK`).

2. **`server/server/serviceShop.ts`:**
   - **`POST /serviceShop/character-slot/invoice`** (под `userMiddleware`, **до** `characterMiddleware`, т.к. покупка слота привязана к `user.id`, а не к активному персонажу):
     - Вызывает `withValidation(ServiceShop.getCharacterSlotInvoice(user))` и возвращает `{ url }` (`200 OK`) или `400` при достижении hard cap / активном резерве последнего слота.

3. **`server/server/character.ts`:**
   - Удалить `PATCH /character/notification-settings` (перенесён в `/user/notification-settings`).
   - `POST /character` — контракт успеха не меняется; при превышении лимита `withValidation(...)` возвращает `400` с текстом `ValidationError`.

### 4.7. Обработка платежей и рефандов в Telegram-боте (`server/bot/index.ts`)

Защита от двойного списания Stars строится в **два уровня**: превентивное TTL-резервирование слота в `pre_checkout_query` + страховочный авто-рефанд и транзакционное начисление в `:successful_payment`.

1. **`bot.on('pre_checkout_query')`:**
   - Загружаем `invoice = await getInvoice(ctx.preCheckoutQuery.invoice_payload)`.
   - Если `invoice.invoiceType === InvoiceType.CharacterSlot`:
     - `const owner = invoice.user.toString()`.
     - Внутри `withOwnerLock(owner, ...)`:
       - `const now = new Date()`.
       - **Перечитываем свежий документ внутри лока:** `const freshInvoice = await getInvoice(invoice.id)` *(исключает гонку, когда два параллельных `pre_checkout_query` по одной reusable-ссылке прочитали устаревший `reservedUntil = undefined` до захвата мьютекса)*.
       - Если `await hasPaymentByInvoice(freshInvoice.id)` или `(freshInvoice.reservedUntil && freshInvoice.reservedUntil > now)` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Этот счёт уже обрабатывается или оплачен' })`.
       - Считаем занятую квоту из `User` + активных резервов:
         ```ts
         const [user, reserved] = await Promise.all([
           findUser(owner),
           countActiveReservedInvoices(freshInvoice.user, InvoiceType.CharacterSlot, now),
         ]);
         const extra = user?.extraCharacterSlots ?? 0;
         ```
       - Если `BASE_CHARACTER_SLOTS + extra + reserved >= MAX_CHARACTER_SLOTS` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Достигнут максимальный лимит слотов персонажей (6)' })`. *(При `5/6` второй параллельный `pre_checkout_query` до прихода `:successful_payment` первого инвойса гарантированно получит `false`.)*
       - Атомарно резервируем слот **до** ответа Telegram: `const reservedOk = await reserveInvoice(freshInvoice.id, new Date(now.getTime() + INVOICE_RESERVATION_TTL_MS), now)`. Если `!reservedOk` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Этот счёт уже обрабатывается или оплачен' })`.
       - Вызываем `await ctx.answerPreCheckoutQuery(true)` — если сам вызов `answerPreCheckoutQuery` упал с ошибкой, в `catch` сбрасываем `await releaseInvoiceReservation(freshInvoice.id)`.
   - Для остальных типов инвойсов — `answerPreCheckoutQuery(true)`.

2. **`bot.on(':successful_payment')`:**
   - Извлекаем `sp = ctx.message?.successful_payment` и `chargeId = sp?.telegram_payment_charge_id`.
   - **Для `InvoiceType.CharacterSlot`** внутри `withOwnerLock(owner, ...)` (`owner = invoice.user.toString()`):
     1. Если `chargeId && await hasPaymentByChargeId(chargeId)` → это повторная доставка того же апдейта Telegram; снимаем резерв (если остался) и выходим без действий и без рефанда.
     2. Проверяем `alreadyPaid = await hasPaymentByInvoice(invoice.id)` и гарантируем наличие документа `user = await getOrCreateUser(owner)`.
     3. **Страховочный авто-рефанд (если всё-таки пришло списание сверх `6/6` или повторное списание по тому же инвойсу с новым `chargeId`):**
        - При `alreadyPaid || user.extraCharacterSlots >= MAX_EXTRA_CHARACTER_SLOTS`:
          - Вызываем `await bot.api.refundStarPayment(invoice.user, chargeId)`.
          - При успехе сохраняем аудиторский `Payment` с `refunded: true, refundedAt: new Date(), telegramPaymentChargeId: chargeId` (`User.extraCharacterSlots` не меняется), снимаем резерв `await releaseInvoiceReservation(invoice.id)` и отправляем пользователю в ЛС (`try/catch`): *«Дополнительный слот не начислен (лимит уже достигнут или счёт оплачен ранее) — Stars автоматически возвращены.»*
          - При ошибке `refundStarPayment` логируем `console.error` с `userId`, `invoice.id`, `chargeId` (для ручного разбора), `User.extraCharacterSlots` не меняем.
          - Завершаем обработку (`return`).
     4. **Штатный путь (атомарно в `mongoose.connection.transaction`):**
        - Записываем `Payment` (`invoice, amount: sp?.total_amount, currency: sp?.currency, payload: sp?.invoice_payload, user: ctx.from?.id, telegramPaymentChargeId: chargeId, refunded: false`).
        - Атомарно увеличиваем `User.extraCharacterSlots`: `const updatedUser = await incrementExtraCharacterSlots(owner, MAX_EXTRA_CHARACTER_SLOTS)` (если `null` — бросаем ошибку, чтобы транзакция откатилась).
        - Снимаем резерв: `await releaseInvoiceReservation(invoice.id)` *(внутри транзакции, чтобы при её откате TTL-резерв не сбрасывался раньше времени)*.
        - После коммита транзакции отправляем короткое подтверждение пользователю в ЛС (`try/catch`):
          *«Дополнительный слот персонажа открыт! Доступно слотов: X/6.»* (`X = BASE_CHARACTER_SLOTS + updatedUser.extraCharacterSlots`).
     - Завершаем обработку (`return`), не вызывая `CharacterService.getCharacter(...)`.
   - **Для всех остальных типов (`Donation`, `ResetAttributes`, `ChangeName`):**
     1. Сначала сохраняем `Payment` через `createPayment({ invoice, amount: sp?.total_amount, currency: sp?.currency, payload: sp?.invoice_payload, user: ctx.from?.id, telegramPaymentChargeId: chargeId })` — гарантирует, что `Donation` всегда записывается в `PaymentModel` и учитывается в `DonationHelper`.
     2. Если `invoice.invoiceType === InvoiceType.Donation` → завершаем обработку (`return`), не вызывая `CharacterService.getCharacter(...)`.
     3. Для `ResetAttributes` / `ChangeName` загружаем `const character = await CharacterService.getCharacter(invoice.user.toString())` и применяем услугу как раньше.

3. **`bot.on(':refunded_payment')`:**
   - Исправить логирование (`ctx.message?.refunded_payment.invoice_payload`).
   - Перевести обработку на `switch (invoice.invoiceType)`:
     - `case InvoiceType.CharacterSlot`: внутри `withOwnerLock(invoice.user.toString(), ...)` и `mongoose.connection.transaction(async () => { ... })`:
       - Вызвать `const marked = await markPaymentRefunded({ chargeId: ctx.message?.refunded_payment.telegram_payment_charge_id, invoiceId: invoice.id })`.
       - Только если `marked === true` — вызвать `await decrementExtraCharacterSlots(invoice.user.toString())`. *(Гарантирует, что авто-рефанд дублирующего списания или повторный апдейт `:refunded_payment` не спишут валидный слот пользователя.)*
       - Персонажи пользователя **не удаляются** (вступает в силу soft-cap).
     - Для прочих типов (`ResetAttributes`, `ChangeName`) сохранить существующее поведение.

---

## 5. Клиентский UX (`client/`)

### 5.1. Общий хелпер покупки слота (`client/src/lib/character/utils/buy-character-slot.ts`)

Единая утилита, переиспользуемая на `/create`, `/settings` и `/agora/service`:
1. Запрашивает `POST /serviceShop/character-slot/invoice` через `createRequest`.
2. Открывает `invoice.openUrl(res.url)` (`@tma.js/sdk-svelte`).
3. При `status === 'paid'`:
   - Делает **polling `GET /user/slots`** (до `5` попыток с интервалом `500 мс`), пока `nextSlots.max > prevMax` — страхует от небольшой задержки между закрытием окна оплаты в Telegram и обработкой `:successful_payment` на сервере.
   - После подтверждения вызывает `invalidate('app:character-slots')` и показывает `popup.info({ message: 'Дополнительный слот персонажа открыт!' })`.
   - Если за 5 попыток `max` ещё не вырос — вызывает `invalidate('app:character-slots')` и показывает мягкое уведомление: `Оплата прошла, слот станет доступен через несколько секунд`.

### 5.2. Экран `/create` (`client/src/routes/create/+page.ts` и `+page.svelte`)

- **Loader (`+page.ts`):**
  - Регистрирует `depends('app:character-slots')`.
  - Загружает параллельно `client.character.my.$get({})` и `client.user.slots.$get({})`.
- **UI (`+page.svelte`):**
  - При `characters.length === 0`: поведение без изменений (сразу форма создания первого персонажа).
  - При `characters.length > 0`:
    - Заголовок карточки: **`Твои персонажи ({slots.used} / {slots.max})`**.
    - Если `slots.canCreate`: кнопка **«Создать нового»** (открывает форму создания).
    - Если `!slots.canCreate`:
      - Показывается понятный блок статуса вместо кнопки создания:
        - Если `slots.canBuySlot`: текст *«Слоты заняты ({slots.used} / {slots.max}). Удали персонажа в Настройках или купи дополнительный слот.»* + кнопка **«Купить слот ({slots.slotPriceStars} ⭐)»**.
        - Если `!slots.canBuySlot`: текст *«Достигнут максимум слотов ({slots.used} / {slots.hardCap}). Чтобы создать нового персонажа, удали одного из текущих в Настройках.»*
      - При `slots.used > slots.max` (soft-cap): явно указывать `({slots.used} / {slots.max})` и не блокировать кнопки «Войти» / «Сменить» у существующих персонажей.
    - После успешной покупки слота и обновления `slots`: если `slots.canCreate` стало `true`, кнопка «Создать нового» (или сразу форма) становится доступной.

### 5.3. Экран `/settings` (`client/src/routes/(app)/settings/+page.ts` и `+page.svelte`)

- **Loader (`+page.ts`):**
  - Регистрирует `depends('app:character-slots')` и `depends('app:notification-settings')`.
  - Загружает параллельно `client.character.my.$get({})`, `client.user.slots.$get({})` и `client.user['notification-settings'].$get({})`.
- **UI (`+page.svelte`):**
  - **Карточка «Уведомления»:**
    - Читает состояние тумблеров из `data.notificationSettings[key]` (а не из `character().notificationSettings`).
    - Переключает через `client.user['notification-settings'].$patch({ json: { [type]: enabled } })` и вызывает `invalidate('app:notification-settings')` (без лишней перезагрузки `app:character`).
    - Изменения сразу применяются ко всему аккаунту (для всех персонажей игрока).
  - **Карточка «Персонажи»:**
    - Заголовок карточки: **`Персонажи ({slots.used} / {slots.max})`**.
    - Кнопки «Активен» / «Сменить» и «Удалить текущего персонажа» работают без ограничений (в т.ч. при `used > max`).
    - Кнопка создания / покупки:
      - Если `slots.canCreate`: кнопка **«Создать нового»** (`href="#/create"`).
      - Если `!slots.canCreate && slots.canBuySlot`: кнопка **«Купить слот ({slots.slotPriceStars} ⭐)»** (прямо на экране настроек) + возможность перейти на `#/create`.
      - Если `!slots.canCreate && !slots.canBuySlot`: disabled-кнопка **`Лимит персонажей ({slots.used} / {slots.hardCap})`**.

### 5.4. Экран `/agora/service` («Седой торговец» — `client/src/routes/(app)/agora/service/`)

- Добавить `+page.ts` с `depends('app:character-slots')` и загрузкой `client.user.slots.$get({})`.
- Добавить карточку услуги **«Дополнительный слот персонажа»** (`invoiceTypes[InvoiceType.CharacterSlot].title`):
  - Подпись с текущим состоянием: `Слоты: {slots.used} / {slots.max} (макс. {slots.hardCap})`.
  - Если `slots.canBuySlot`: кнопка оплаты `{slots.slotPriceStars} ⭐` (сниппет `starsButton`, **без** кнопки арканита).
  - Если `!slots.canBuySlot`: disabled-кнопка `Максимум слотов ({slots.hardCap} / {slots.hardCap})`.

---

## 6. Граничные случаи и риски

| Сценарий | Ожидаемое поведение |
|---|---|
| Существующий аккаунт с 4+ персонажами после релиза | Soft-cap: `used = 4, max = 3, canCreate = false, canBuySlot = true`. Игрок может играть и переключаться между всеми 4 персонажами. Покупка 1 слота даст `4 / 4` (`canCreate = false`), покупка 2-го — `4 / 5` (`canCreate = true`). |
| Существующий аккаунт с несколькими персонажами и разными `notificationSettings` при миграции | Миграция берёт настройки **активного** персонажа (приоритет `active: -1, lastFight: -1, _id: -1`), создаёт `User` через `$setOnInsert` и удаляет `notificationSettings` с документов `characters`. Повторный запуск миграции идемпотентен. |
| Новый пользователь без документа `User` в БД | `getCharacterSlots` возвращает `extra: 0, max: 3`, `NotificationService` и `GET /user/notification-settings` используют `DEFAULT_NOTIFICATION_SETTINGS` без создания лишних документов. При первой мутации (покупка слота / смена настроек) документ `User` создаётся через `getOrCreateUser`. |
| Переключение / создание / удаление персонажа | Настройки уведомлений (`User.notificationSettings`) и купленные слоты (`User.extraCharacterSlots`) сохраняются на аккаунте и не сбрасываются. |
| Двойной клик / два параллельных `POST /character` при `2 / 3` | Сериализуются через `withOwnerLock(owner)`: создаётся ровно 1 персонаж, второй запрос получает `400 ValidationError`, активным остаётся созданный персонаж. |
| Ошибка лимита при `POST /character` (прямой вызов API при `3 / 3`) | `ValidationError` бросается до `deactivateOtherCharacters`; текущий активный персонаж не деактивируется. |
| Открыты 2 инвойса на слот при `5 / 6` (или 2 попытки оплатить одну ссылку) | Первый `pre_checkout_query` ставит TTL-резерв (`reservedUntil = now + 2 мин`), второй получает `false` ещё до списания Stars. Если оплата по первому отменилась — резерв протухает через 2 минуты. |
| Списание Stars сверх `6 / 6` или дубль по той же ссылке (крайний случай после истечения TTL) | В `:successful_payment` срабатывает авто-рефанд через `bot.api.refundStarPayment(userId, chargeId)`, пишется аудиторский `Payment` с `refunded: true`, `User.extraCharacterSlots` не меняется, пользователь получает уведомление в ЛС. |
| Повторная доставка `:successful_payment` с тем же `telegram_payment_charge_id` | Идемпотентно игнорируется (`hasPaymentByChargeId`), второй слот не начисляется и ложный авто-рефанд не запускается. |
| `:refunded_payment` для `CharacterSlot` | В транзакции `markPaymentRefunded` переводит платёж в `refunded: true`, и только при реальном переходе `User.extraCharacterSlots` уменьшается на 1 (`>= 0`). Авто-рефанд дубля и повторный апдейт не списывают валидный слот. Персонажи **не удаляются** (soft-cap). |
| Задержка обработки `:successful_payment` после закрытия окна оплаты в TMA | Клиентский polling `GET /user/slots` (5×500 мс) дожидается обновления `max` и обновляет UI. |
| Удаление персонажа при `3 / 3` | `used` становится `2 / 3`, `canCreate` снова `true`; купленные слоты (`User.extraCharacterSlots`) не сгорают. |

---

## 7. План тестирования и критерии приёмки (для PR #2)

### Автотесты (`server`)
- **Модель и API `User` (`server/api/user.ts`):**
  - `findUser` возвращает `null` для нового `telegramId`, `getUserNotificationSettings` возвращает `DEFAULT_NOTIFICATION_SETTINGS`.
  - `getOrCreateUser` идемпотентен (в т.ч. при параллельных вызовах) и задаёт `extraCharacterSlots: 0` и `DEFAULT_NOTIFICATION_SETTINGS`.
  - `updateUserNotificationSettings` обновляет только переданные ключи, не затирая остальные, и безопасен при параллельных `PATCH`.
  - `incrementExtraCharacterSlots` не превышает `MAX_EXTRA_CHARACTER_SLOTS = 3`; `decrementExtraCharacterSlots` не опускается ниже `0`.
- **Миграция `migrate_users_and_notification_settings`:**
  - Переносит `notificationSettings` активного персонажа в `UserModel` и удаляет поле `notificationSettings` из документов `characters`.
  - При нескольких персонажах у одного `owner` выбирает настройки активного персонажа (а при отсутствии активного — последнего игравшего / новейшего).
  - Повторный запуск миграции идемпотентен и не перезатирает уже изменённые `User.notificationSettings` и `User.extraCharacterSlots`.
- **`NotificationService`:**
  - Читает настройки из `UserModel` (единые для всех персонажей одного `owner`), а при отсутствии документа `User` использует `DEFAULT_NOTIFICATION_SETTINGS`.
  - Не шлёт `gameStart` онлайн-игрокам и уважает переключение `gameStart` / `afkWarning` на `User`.
- **`CharacterService.getCharacterSlots`:**
  - Новый/обычный пользователь (без документа `User` или с `extraCharacterSlots: 0`) → `base: 3, extra: 0, max: 3, hardCap: 6`.
  - `extraCharacterSlots = 1..3` → `max` растёт до `4..6`; `canBuySlot` становится `false` при `6`.
  - При значении `> 3` (на случай ручной правки в БД) `max` ограничен `MAX_CHARACTER_SLOTS = 6`.
  - При `used > max` (soft-cap `4 / 3`): `canCreate = false`, `canBuySlot = true`.
- **`CharacterService.createCharacter`:**
  - Успешно создаёт 1-го, 2-го, 3-го персонажа; 4-й падает с `ValidationError`, при этом текущий активный персонаж остаётся `active: true` в БД и кеше.
  - После начисления слота (`User.extraCharacterSlots = 1`) 4-й персонаж успешно создаётся; при `6 / 6` 7-й падает с `ValidationError`.
  - После удаления персонажа при `3 / 3` создание нового снова разрешено.
  - Конкурентный тест: `Promise.allSettled([createCharacter(...), createCharacter(...)])` при `2 / 3` — ровно 1 `fulfilled` и 1 `rejected` (`ValidationError`).
- **`ServiceShop.getCharacterSlotInvoice`:**
  - Создаёт инвойс `InvoiceType.CharacterSlot` при `base + extra + reserved < 6`; бросает `ValidationError` при `max >= 6` или при активном резерве последнего слота (`5/6` + 1 резерв).
- **Платежи и бот (`invoice.ts`, `payment.ts`, `bot`):**
  - TTL-резерв в `pre_checkout_query`:
    - при `5 / 6` первый `pre_checkout_query` ставит `reservedUntil` и возвращает `true`, второй (другой инвойс) до прихода `:successful_payment` получает `false`;
    - два параллельных `pre_checkout_query` по одной reusable-ссылке (в т.ч. при `3 / 3` или `4 / 6`) — перечитывание `invoice` внутри `withOwnerLock` + атомарный `reserveInvoice` пропускают ровно один, второй получает `false`;
    - после истечения `reservedUntil` покупка снова доступна; при ошибке `answerPreCheckoutQuery(true)` резерв снимается.
  - Штатный `:successful_payment` для `CharacterSlot` атомарно в транзакции записывает `Payment` и увеличивает `User.extraCharacterSlots` на 1; при откате транзакции ни `Payment`, ни `extraCharacterSlots` не меняются.
  - Идемпотентность `:successful_payment` по `telegramPaymentChargeId`: повторный апдейт с тем же `chargeId` не начисляет второй слот и не вызывает `refundStarPayment`.
  - Сохранение `Donation`: `:successful_payment` для `InvoiceType.Donation` сохраняет `Payment` (виден `DonationHelper`) и не требует активного персонажа.
  - Авто-рефанд в `:successful_payment`: новое списание (новый `chargeId`) при уже достигнутом `6 / 6` или уже оплаченном инвойсе вызывает `bot.api.refundStarPayment`, сохраняет `Payment` с `refunded: true` и не увеличивает `User.extraCharacterSlots`.
  - `:refunded_payment` для `CharacterSlot`: в транзакции помечает `Payment` как `refunded: true` и уменьшает `User.extraCharacterSlots` на 1 (не удаляя персонажей); повторный `:refunded_payment` или `:refunded_payment` по авто-рефанднутому платежу не уменьшают `User.extraCharacterSlots`.

### Документация и чеклист PR #2
- Обновить `docs/agents/multiple-characters.md` (модель `User`, инвариант лимита слотов, `GET /user/slots`, покупка слотов).
- Обновить `docs/agents/server-patterns.md` (добавить `UserModel` / `server/api/user.ts`, роуты `/user/*`, убрать `PATCH /character/notification-settings`).
- Обновить `docs/guide/01-start.md` (кратко указать лимит 3 персонажей и возможность докупить слот за Stars).
- Создать фрагмент `changelog.d/<YYYY-MM-DD>-character-slots-limit.md` (`### Новое`).
- Обновить статус `P8 (prep)` в `docs/specs/pve-retention-ux-proposal.md`.
- Прогнать тесты, typecheck и `biome` по `shared`, `server`, `client`.
