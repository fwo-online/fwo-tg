# Спецификация: Лимит слотов персонажей и покупка дополнительных слотов за Telegram Stars

- **Статус:** Черновик на ревью (Draft)
- **Связанный proposal:** [`docs/specs/pve-retention-ux-proposal.md`](pve-retention-ux-proposal.md) (`P8 (prep)`, Фаза 1A)
- **Затрагиваемые слои:** `shared`, `server`, `client`, `docs/agents/multiple-characters.md`, `docs/guide/`

---

## 1. Контекст, проблема и цель

Фича Multiple Characters позволяет одному Telegram-пользователю (`owner`) создать нескольких персонажей с разными профессиями, чтобы попробовать игру за другой класс и другой билд. При этом **играть несколькими персонажами одновременно нельзя** (в каждый момент времени активен только один персонаж), а **прокачка, характеристики, инвентарь, золото, компоненты и прогресс полностью разделены между персонажами**.

Сейчас на количество персонажей у одного `owner` нет никакого ограничения. Даже при поочерёдной игре (переключении между персонажами) неограниченное создание персонажей создаёт проблемы:
- **Поочерёдный фарм асинхронных и суточных наград** в будущих серверных активностях (в частности, Мирового Босса `P8` с гарантированной наградой за участие и лимитом попыток на персонажа, а также суточной Бодрости `vigor` и контрактов).
- **Бесконтрольное занятие уникальных никнеймов** и раздувание коллекции `characters` брошенными персонажами.

**Цели:**
1. Сохранить изначальный смысл Multiple Characters — возможность попробовать разные классы/профессии с независимой прокачкой и инвентарём — в рамках разумного базового лимита **3 бесплатных слота** на пользователя (`owner`).
2. Разрешить покупку дополнительных слотов **исключительно за Telegram Stars** (без оплаты арканитом/золотом) по фиксированной цене **300 ⭐** за слот.
3. Установить верхний предел (hard cap) **6 слотов** на пользователя (`3` базовых + до `3` покупных — достаточно, чтобы покрыть все 4 базовых класса и оставить слоты под эксперименты с ветками/подклассами).
4. Применить политику **soft-cap** к существующим аккаунтам с `> 3` персонажами (и при рефанде оплаты слота): текущие персонажи не удаляются и не блокируются, но создание новых запрещено, пока `used >= max`.
5. Обеспечить защиту от гонок (параллельное создание персонажей, двойная оплата инвойсов, повторная доставка `:successful_payment`) и корректную обработку `:refunded_payment` без удаления персонажей.

---

## 2. Продуктовые правила и инварианты

| Параметр | Значение | Комментарий |
|---|---|---|
| `BASE_CHARACTER_SLOTS` | `3` | Бесплатные слоты на каждого пользователя (`owner`) |
| `MAX_CHARACTER_SLOTS` | `6` | Жёсткий верхний потолок (hard cap) на пользователя |
| `MAX_EXTRA_CHARACTER_SLOTS` | `3` | Максимум покупных слотов (`MAX_CHARACTER_SLOTS - BASE_CHARACTER_SLOTS`) |
| Цена 1 дополнительного слота | `300 ⭐` | Фиксированная, только Telegram Stars (`InvoiceType.CharacterSlot`) |
| Учёт живых персонажей (`used`) | `deleted: false` | Удалённые (`deleted: true`) персонажи слот не занимают |
| Политика превышения (`used > max`) | **Soft-cap** | Все существующие персонажи доступны для игры, переключения и удаления; создание нового заблокировано до выполнения `used < max` |

### Инварианты
1. **Единый лимит на `owner` при полной изоляции персонажей:** квота слотов привязана к Telegram-пользователю (`owner`), при этом сами персонажи по-прежнему полностью независимы (отдельные прокачка, инвентарь, ресурсы, прогресс) и не могут играть одновременно (активен строго один персонаж). Удаление персонажа освобождает занятый слот (`used - 1`), купленные слоты (`extra`) при этом сохраняются навсегда (кроме случая рефанда).
2. **Неразрушимость активного персонажа:** отказ в создании персонажа по лимиту **не должен** деактивировать текущего активного персонажа пользователя.
3. **Защита от двойной оплаты и идемпотентность:**
   - Между `pre_checkout_query` и `:successful_payment` слот временно резервируется на документе `Invoice` (`reservedUntil`, TTL 2 минуты), чтобы два параллельных `pre_checkout_query` при `5/6` или повторная попытка оплаты той же ссылки не получили оба `true`.
   - Повторная доставка `:successful_payment` с тем же `telegram_payment_charge_id` обрабатывается идемпотентно (второй слот не начисляется, ложный рефанд не выполняется).
   - Если списание Stars сверх лимита `6/6` или повторное списание по уже оплаченному инвойсу всё же произошло (например, после истечения TTL резерва), бот автоматически возвращает Stars через `bot.api.refundStarPayment`.
4. **Безопасность рефанда:** `:refunded_payment` по `InvoiceType.CharacterSlot` помечает конкретный платёж (по `telegramPaymentChargeId` с fallback на `invoice`) как возвращённый (уменьшает `extra` на 1), но **не удаляет** персонажей пользователя.
5. **Невозможность оплаты сверх hard cap:** нельзя ни создать инвойс, ни подтвердить `pre_checkout_query`, если сумма уже оплаченных слотов и активных резервов достигла `MAX_CHARACTER_SLOTS`.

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
  /** Количество активных (не рефанднутых) купленных слотов (0..3) */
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

---

## 4. Серверная архитектура (`server/`)

### 4.1. Модели `Invoice` / `Payment` и источник истины (`server/models/invoice.ts`, `server/models/payment.ts`, `server/api/invoice.ts`, `server/api/payment.ts`)

Отдельная коллекция `User` не вводится: источник истины по купленным слотам — существующая коллекция `PaymentModel` в связке с `InvoiceModel`.

**Изменения в `server/models/invoice.ts` и `server/api/invoice.ts`:**
- Добавить опциональное поле `reservedUntil?: Date` на `Invoice` (обратно совместимо, миграция БД не требуется) и индекс `{ user: 1, invoiceType: 1, reservedUntil: 1 }`.
- Константа `INVOICE_RESERVATION_TTL_MS = 2 * 60 * 1000` (2 минуты — перекрывает окно Telegram между `pre_checkout_query` и `:successful_payment`; если оплата не завершилась, резерв автоматически протухает).
- Хелперы в `server/api/invoice.ts`:
  1. **`countActiveReservedInvoices(userId: number, invoiceType: InvoiceType, now?: Date): Promise<number>`** — считает инвойсы пользователя с `reservedUntil > now`, по которым ещё нет активного `Payment`.
  2. **`reserveInvoice(invoiceId: string, reservedUntil: Date, now?: Date): Promise<boolean>`** — атомарно выставляет `reservedUntil` через `findOneAndUpdate({ _id: invoiceId, $or: [{ reservedUntil: null }, { reservedUntil: { $exists: false } }, { reservedUntil: { $lte: now } }] }, { $set: { reservedUntil } })`; возвращает `true`, если резерв успешно захвачен, и `false`, если инвойс уже зарезервирован.
  3. **`releaseInvoiceReservation(invoiceId: string)`** — сбрасывает `reservedUntil: null`.

**Изменения в `server/models/payment.ts`:**
- Добавить опциональные поля (обратно совместимо, миграция БД не требуется):
  - `telegramPaymentChargeId?: string` — уникальный ID списания Stars из `successful_payment.telegram_payment_charge_id` (позволяет отличать ретрай того же апдейта от второго реального списания и точно сопоставлять `:refunded_payment`).
  - `refunded?: boolean` (`default: false`)
  - `refundedAt?: Date`
- Добавить не-уникальные индексы для быстрого поиска:
  - `{ user: 1, refunded: 1 }`
  - `{ invoice: 1 }`
  - `{ telegramPaymentChargeId: 1 }`

**Изменения в `server/api/payment.ts`:**
1. **`createPayment(payment)`** — сохраняет `telegramPaymentChargeId` и идемпотентно защищает от повторной доставки одного и того же апдейта: при наличии `telegramPaymentChargeId` выполняет `findOneAndUpdate({ telegramPaymentChargeId }, { $setOnInsert: payment }, { upsert: true, returnDocument: 'after' })`.
2. **`hasPaymentByChargeId(chargeId: string): Promise<boolean>`** — проверяет, обрабатывалось ли уже конкретное списание Stars (`telegram_payment_charge_id`).
3. **`hasPaymentByInvoice(invoiceId: string): Promise<boolean>`** — проверяет, существует ли уже активный (`refunded: { $ne: true }`) платёж для данного `invoice`.
4. **`markPaymentRefunded({ chargeId, invoiceId }): Promise<boolean>`** — помечает платёж `{ refunded: true, refundedAt: new Date() }` по `{ telegramPaymentChargeId: chargeId, refunded: { $ne: true } }` (с fallback на `{ invoice: invoiceId, refunded: { $ne: true } }` для старых записей без `chargeId`).
5. **`countActivePaymentsByInvoiceType(userId: number, invoiceType: InvoiceType): Promise<number>`** — переиспользует `getPaymentsByInvoiceType({ user: userId, refunded: { $ne: true } }, invoiceType)` и возвращает количество не-рефанднутых оплат нужного типа.

### 4.2. API персонажей (`server/api/character.ts`)

Добавить хелпер:
```ts
export async function countCharacters(owner: string): Promise<number> {
  return CharModel.countDocuments({ owner, deleted: false });
}
```

### 4.3. Расчёт слотов и проверка при создании (`server/arena/CharacterService/CharacterService.ts`)

1. **Метод `CharacterService.getCharacterSlots(owner: string): Promise<CharacterSlotsInfo>`:**
   - Параллельно получает:
     - `used = await countCharacters(owner)`
     - `purchased = await countActivePaymentsByInvoiceType(Number(owner), InvoiceType.CharacterSlot)` (если `Number.isNaN(Number(owner))`, считать `purchased = 0`).
   - Вычисляет:
     - `base = BASE_CHARACTER_SLOTS`
     - `extra = Math.min(purchased, MAX_EXTRA_CHARACTER_SLOTS)`
     - `max = Math.min(base + extra, MAX_CHARACTER_SLOTS)`
     - `hardCap = MAX_CHARACTER_SLOTS`
     - `canCreate = used < max`
     - `canBuySlot = max < hardCap`
     - `slotPriceStars = invoiceTypes[InvoiceType.CharacterSlot].stars`
   - Возвращает `CharacterSlotsInfo`.

2. **Проверка лимита в `CharacterService.createCharacter(charObj)`:**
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
     - `withOwnerLock` (из `server/utils/keyedLock.ts`) гарантирует последовательное выполнение параллельных `POST /character` для одного `owner` — второй запрос при `2/3` увидит `used = 3` и получит `ValidationError`.
     - Так как проверка стоит до `deactivateOtherCharacters`, при отказе текущий активный персонаж пользователя остаётся активным и в БД, и в `arena.characters`.

### 4.4. Покупка слота в `ServiceShop` (`server/arena/ServiceShop.ts`)

Добавить метод (согласован с инвариантом №5 — учитывает и оплаченные слоты, и активные резервы):
```ts
static async getCharacterSlotInvoice(user: User) {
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

### 4.5. HTTP-роуты (`server/server/character.ts`, `server/server/serviceShop.ts`)

1. **`GET /character/slots`** (`server/server/character.ts`, под `userMiddleware`, **до** `characterMiddleware`):
   - Возвращает `CharacterSlotsInfo` (`200 OK`).
   - Отдельный эндпоинт сохраняет обратную совместимость `GET /character/my -> Character[]` и позволяет загружать статус слотов на `/agora/service`, `/settings` и `/create` без лишних данных.

2. **`POST /serviceShop/character-slot/invoice`** (`server/server/serviceShop.ts`, под `userMiddleware`, **до** `characterMiddleware`):
   - Размещается до `characterMiddleware`, так как покупка слота привязана к `user.id` (`owner`), а не к конкретному активному персонажу (и одинаково работает с `/create`, `/settings` и `/agora/service`).
   - Вызывает `withValidation(ServiceShop.getCharacterSlotInvoice(user))` и возвращает `{ url }` (`200 OK`) или `400` при достижении hard cap.

3. **`POST /character`** (`server/server/character.ts`):
   - Контракт успеха не меняется; при превышении лимита `withValidation(...)` возвращает `400` с текстом `ValidationError`.

### 4.6. Обработка платежей и рефандов в Telegram-боте (`server/bot/index.ts`)

Защита от двойного списания Stars строится в **два уровня**: превентивное TTL-резервирование слота в `pre_checkout_query` + страховочный авто-рефанд в `:successful_payment`.

1. **`bot.on('pre_checkout_query')`:**
   - Загружаем `invoice = await getInvoice(ctx.preCheckoutQuery.invoice_payload)`.
   - Если `invoice.invoiceType === InvoiceType.CharacterSlot`:
     - Внутри `withOwnerLock(invoice.user.toString(), ...)`:
       - `const now = new Date()`.
       - **Перечитываем свежий документ внутри лока:** `const freshInvoice = await getInvoice(invoice.id)` *(исключает гонку, когда два параллельных `pre_checkout_query` по одной reusable-ссылке прочитали устаревший `reservedUntil = undefined` до захвата мьютекса)*.
       - Если `await hasPaymentByInvoice(freshInvoice.id)` или `(freshInvoice.reservedUntil && freshInvoice.reservedUntil > now)` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Этот счёт уже обрабатывается или оплачен' })`.
       - Считаем занятую квоту с учётом активных резервов:
         `purchased = await countActivePaymentsByInvoiceType(freshInvoice.user, InvoiceType.CharacterSlot)`
         `reserved = await countActiveReservedInvoices(freshInvoice.user, InvoiceType.CharacterSlot, now)`
       - Если `BASE_CHARACTER_SLOTS + purchased + reserved >= MAX_CHARACTER_SLOTS` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Достигнут максимальный лимит слотов персонажей (6)' })`. *(При `5/6` второй параллельный `pre_checkout_query` до прихода `:successful_payment` первого инвойса гарантированно получит `false`.)*
       - Атомарно резервируем слот **до** ответа Telegram: `const reservedOk = await reserveInvoice(freshInvoice.id, new Date(now.getTime() + INVOICE_RESERVATION_TTL_MS), now)`. Если `!reservedOk` → отклоняем: `answerPreCheckoutQuery(false, { error_message: 'Этот счёт уже обрабатывается или оплачен' })`.
       - Вызываем `await ctx.answerPreCheckoutQuery(true)` — если сам вызов `answerPreCheckoutQuery` упал с ошибкой, в `catch` сбрасываем `await releaseInvoiceReservation(freshInvoice.id)`.
   - Для остальных типов инвойсов — `answerPreCheckoutQuery(true)`.

2. **`bot.on(':successful_payment')`:**
   - Извлекаем `sp = ctx.message?.successful_payment` и `chargeId = sp?.telegram_payment_charge_id`.
   - **Для `InvoiceType.CharacterSlot`** внутри `withOwnerLock(invoice.user.toString(), ...)`:
     1. Если `chargeId && await hasPaymentByChargeId(chargeId)` → это повторная доставка того же апдейта Telegram; снимаем резерв (если остался) и выходим без действий и без рефанда.
     2. Проверяем `alreadyPaid = await hasPaymentByInvoice(invoice.id)` и `purchased = await countActivePaymentsByInvoiceType(invoice.user, InvoiceType.CharacterSlot)`.
     3. Снимаем резерв: `await releaseInvoiceReservation(invoice.id)`.
     4. **Страховочный авто-рефанд (если всё-таки пришло списание сверх `6/6` или повторное списание по тому же инвойсу с новым `chargeId`):**
        - При `alreadyPaid || purchased >= MAX_EXTRA_CHARACTER_SLOTS`:
          - Вызываем `await bot.api.refundStarPayment(invoice.user, chargeId)`.
          - При успехе сохраняем аудиторский `Payment` с `refunded: true, refundedAt: new Date()` и отправляем пользователю в ЛС (`try/catch`): *«Дополнительный слот не начислен (лимит уже достигнут или счёт оплачен ранее) — Stars автоматически возвращены.»*
          - При ошибке `refundStarPayment` логируем `console.error` с `userId`, `invoice.id`, `chargeId` (для ручного разбора), слот не начисляем.
          - Завершаем обработку (`return`).
     5. **Штатный путь:** сохраняем `Payment` (с `telegramPaymentChargeId: chargeId`) и отправляем короткое подтверждение пользователю в ЛС (`try/catch`):
        *«Дополнительный слот персонажа открыт! Доступно слотов: X/6.»*
     - Завершаем обработку (`return`), не вызывая `CharacterService.getCharacter(...)`.
   - **Для всех остальных типов (`Donation`, `ResetAttributes`, `ChangeName`):**
     1. Сначала сохраняем `Payment` через `createPayment({ invoice, amount: sp?.total_amount, currency: sp?.currency, payload: sp?.invoice_payload, user: ctx.from?.id, telegramPaymentChargeId: chargeId })` — гарантирует, что `Donation` всегда записывается в `PaymentModel` и учитывается в `DonationHelper`.
     2. Если `invoice.invoiceType === InvoiceType.Donation` → завершаем обработку (`return`), не вызывая `CharacterService.getCharacter(...)`.
     3. Для `ResetAttributes` / `ChangeName` загружаем `const character = await CharacterService.getCharacter(invoice.user.toString())` и применяем услугу как раньше.

3. **`bot.on(':refunded_payment')`:**
   - Исправить логирование (`ctx.message?.refunded_payment.invoice_payload`).
   - Перевести обработку на `switch (invoice.invoiceType)`:
     - `case InvoiceType.CharacterSlot`: внутри `withOwnerLock(invoice.user.toString(), ...)` вызвать `await markPaymentRefunded({ chargeId: ctx.message?.refunded_payment.telegram_payment_charge_id, invoiceId: invoice.id })`. Сопоставление по `chargeId` гарантирует, что авто-рефанд дублирующего списания не затронет валидный платёж. Персонажи пользователя **не удаляются** (вступает в силу soft-cap).
     - Для прочих типов (`ResetAttributes`, `ChangeName`) сохранить существующее поведение.

---

## 5. Клиентский UX (`client/`)

### 5.1. Общий хелпер покупки слота (`client/src/lib/character/utils/buy-character-slot.ts`)

Единая утилита, переиспользуемая на `/create`, `/settings` и `/agora/service`:
1. Запрашивает `POST /serviceShop/character-slot/invoice` через `createRequest`.
2. Открывает `invoice.openUrl(res.url)` (`@tma.js/sdk-svelte`).
3. При `status === 'paid'`:
   - Делает **polling `GET /character/slots`** (до `5` попыток с интервалом `500 мс`), пока `nextSlots.max > prevMax` — страхует от небольшой задержки между закрытием окна оплаты в Telegram и обработкой `:successful_payment` на сервере.
   - После подтверждения вызывает `invalidate('app:character-slots')` и показывает `popup.info({ message: 'Дополнительный слот персонажа открыт!' })`.
   - Если за 5 попыток `max` ещё не вырос — вызывает `invalidate('app:character-slots')` и показывает мягкое уведомление: `Оплата прошла, слот станет доступен через несколько секунд`.

### 5.2. Экран `/create` (`client/src/routes/create/+page.ts` и `+page.svelte`)

- **Loader (`+page.ts`):**
  - Регистрирует `depends('app:character-slots')`.
  - Загружает параллельно `client.character.my.$get({})` и `client.character.slots.$get({})`.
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
  - Регистрирует `depends('app:character-slots')`.
  - Загружает параллельно `characters` и `slots`.
- **UI (`+page.svelte`):**
  - Заголовок карточки: **`Персонажи ({slots.used} / {slots.max})`**.
  - Кнопки «Активен» / «Сменить» и «Удалить текущего персонажа» работают без ограничений (в т.ч. при `used > max`).
  - Кнопка создания / покупки:
    - Если `slots.canCreate`: кнопка **«Создать нового»** (`href="#/create"`).
    - Если `!slots.canCreate && slots.canBuySlot`: кнопка **«Купить слот ({slots.slotPriceStars} ⭐)»** (прямо на экране настроек) + возможность перейти на `#/create`.
    - Если `!slots.canCreate && !slots.canBuySlot`: disabled-кнопка **`Лимит персонажей ({slots.used} / {slots.hardCap})`**.

### 5.4. Экран `/agora/service` («Седой торговец» — `client/src/routes/(app)/agora/service/`)

- Добавить `+page.ts` с `depends('app:character-slots')` и загрузкой `client.character.slots.$get({})`.
- Добавить карточку услуги **«Дополнительный слот персонажа»** (`invoiceTypes[InvoiceType.CharacterSlot].title`):
  - Подпись с текущим состоянием: `Слоты: {slots.used} / {slots.max} (макс. {slots.hardCap})`.
  - Если `slots.canBuySlot`: кнопка оплаты `{slots.slotPriceStars} ⭐` (сниппет `starsButton`, **без** кнопки арканита).
  - Если `!slots.canBuySlot`: disabled-кнопка `Максимум слотов ({slots.hardCap} / {slots.hardCap})`.

---

## 6. Граничные случаи и риски

| Сценарий | Ожидаемое поведение |
|---|---|
| Существующий аккаунт с 4+ персонажами после релиза | Soft-cap: `used = 4, max = 3, canCreate = false, canBuySlot = true`. Игрок может играть и переключаться между всеми 4 персонажами. Покупка 1 слота даст `4 / 4` (`canCreate = false`), покупка 2-го — `4 / 5` (`canCreate = true`). |
| Двойной клик / два параллельных `POST /character` при `2 / 3` | Сериализуются через `withOwnerLock(owner)`: создаётся ровно 1 персонаж, второй запрос получает `400 ValidationError`, активным остаётся созданный персонаж. |
| Ошибка лимита при `POST /character` (прямой вызов API при `3 / 3`) | `ValidationError` бросается до `deactivateOtherCharacters`; текущий активный персонаж не деактивируется. |
| Открыты 2 инвойса на слот при `5 / 6` (или 2 попытки оплатить одну ссылку) | Первый `pre_checkout_query` ставит TTL-резерв (`reservedUntil = now + 2 мин`), второй получает `false` ещё до списания Stars. Если оплата по первому отменилась — резерв протухает через 2 минуты. |
| Списание Stars сверх `6 / 6` или дубль по той же ссылке (крайний случай после истечения TTL) | В `:successful_payment` срабатывает авто-рефанд через `bot.api.refundStarPayment(userId, chargeId)`, в БД пишется аудиторский платёж `refunded: true`, пользователь получает уведомление в ЛС. |
| Повторная доставка `:successful_payment` с тем же `telegram_payment_charge_id` | Идемпотентно игнорируется (`hasPaymentByChargeId`), второй слот не начисляется и ложный авто-рефанд не запускается. |
| `:refunded_payment` для `CharacterSlot` | Конкретный платёж (по `chargeId` с fallback на `invoice`) помечается `refunded: true`, `extra` уменьшается на 1; существующие персонажи **не удаляются** (soft-cap). |
| Задержка обработки `:successful_payment` после закрытия окна оплаты в TMA | Клиентский polling `GET /character/slots` (5×500 мс) дожидается обновления `max` и обновляет UI. |
| Удаление персонажа при `3 / 3` | `used` становится `2 / 3`, `canCreate` снова `true`; купленные слоты (`extra`) не сгорают. |

---

## 7. План тестирования и критерии приёмки (для PR #2)

### Автотесты (`server`)
- **`CharacterService.getCharacterSlots`:**
  - Новый/обычный пользователь → `base: 3, extra: 0, max: 3, hardCap: 6`.
  - 1..3 оплаты `InvoiceType.CharacterSlot` → `max` растёт до `4..6`; `canBuySlot` становится `false` при `6`.
  - Оплаты других типов (`Donation`, `ResetAttributes`, `ChangeName`) и платежи с `refunded: true` не увеличивают `extra`.
  - При `> 3` платежах `CharacterSlot` (на случай ручной вставки в БД) `max` ограничен `MAX_CHARACTER_SLOTS = 6`.
  - При `used > max` (soft-cap `4 / 3`): `canCreate = false`, `canBuySlot = true`.
- **`CharacterService.createCharacter`:**
  - Успешно создаёт 1-го, 2-го, 3-го персонажа; 4-й падает с `ValidationError`, при этом текущий активный персонаж остаётся `active: true` в БД и кеше.
  - После покупки слота 4-й персонаж успешно создаётся; при `6 / 6` 7-й падает с `ValidationError`.
  - После удаления персонажа при `3 / 3` создание нового снова разрешено.
  - Конкурентный тест: `Promise.allSettled([createCharacter(...), createCharacter(...)])` при `2 / 3` — ровно 1 `fulfilled` и 1 `rejected` (`ValidationError`).
- **`ServiceShop.getCharacterSlotInvoice`:**
  - Создаёт инвойс `InvoiceType.CharacterSlot` при `base + extra + reserved < 6`; бросает `ValidationError` при `max >= 6` или при активном резерве последнего слота (`5/6` + 1 резерв).
- **Платежи и бот (`invoice.ts`, `payment.ts`, `bot`):**
  - TTL-резерв в `pre_checkout_query`:
    - при `5 / 6` первый `pre_checkout_query` ставит `reservedUntil` и возвращает `true`, второй (другой инвойс) до прихода `:successful_payment` получает `false`;
    - два параллельных `pre_checkout_query` по одной reusable-ссылке (в т.ч. при `3 / 3` или `4 / 6`) — перечитывание `invoice` внутри `withOwnerLock` + атомарный `reserveInvoice` пропускают ровно один, второй получает `false`;
    - после истечения `reservedUntil` покупка снова доступна; при ошибке `answerPreCheckoutQuery(true)` резерв снимается.
  - Идемпотентность `:successful_payment` по `telegramPaymentChargeId`: повторный апдейт с тем же `chargeId` не начисляет второй слот и не вызывает `refundStarPayment`.
  - Сохранение `Donation`: `:successful_payment` для `InvoiceType.Donation` сохраняет `Payment` (виден `DonationHelper`) и не требует активного персонажа.
  - Авто-рефанд в `:successful_payment`: новое списание (новый `chargeId`) при уже достигнутом `6 / 6` или уже оплаченном инвойсе вызывает `bot.api.refundStarPayment`, сохраняет `Payment` с `refunded: true` и не увеличивает `extra`.
  - `markPaymentRefunded` сопоставляет платёж по `telegramPaymentChargeId` (с fallback на `invoiceId`), уменьшает количество активных слотов и не удаляет персонажей.

### Документация и чеклист PR #2
- Обновить `docs/agents/multiple-characters.md` (инвариант лимита слотов, `GET /character/slots`, покупка слотов).
- Обновить `docs/guide/01-start.md` (кратко указать лимит 3 персонажей и возможность докупить слот за Stars).
- Создать фрагмент `changelog.d/<YYYY-MM-DD>-character-slots-limit.md` (`### Новое`).
- Обновить статус `P8 (prep)` в `docs/specs/pve-retention-ux-proposal.md`.
- Прогнать тесты, typecheck и `biome` по `shared`, `server`, `client`.
