# Спецификация: BaseActionContextOptions — контракт опций каста

- **Статус:** Реализовано
- **Затрагиваемые слои:** `server`
- **Связанные документы:** [`docs/agents/effects-system.md`](../agents/effects-system.md), [`docs/agents/warrior-archer-skills.md`](../agents/warrior-archer-skills.md)

---

## 1. Назначение

`BaseActionContextOptions` — общедвижковый контракт параметров **одного каста**. Опции передаются четвёртым аргументом в `cast(initiator, target, game, options)` и попадают в создаваемый `BaseActionContext`. Через них задаются:

- `proc` — доля силы каста (`0..1`);
- `isAffect` — признак вторичного (аффектного) каста;
- `duration` — длительность длинного эффекта;
- `value` — явное числовое значение эффекта для действий, которые не выводят его из таблицы рангов (например, `concussion` — процент снижения атаки);
- `tags` — не попадающие в лог метки контекста для сценарной обработки действия (например, `'riposte'` помечает контратаку `riposte`; сами теги в лог не пишутся).

Контракт существует потому, что контекст и его статус создаются на каждый каст заново и не хранятся на инстансе действия. Это позволяет вложенным и вторичным кастам (цепные магии, пассивки, перекасты длительных эффектов) не перетирать контекст внешнего каста. Параметры конкретного каста — это состояние контекста, а не состояние действия или игрока.

---

## 2. Определение типа

Файл: `server/arena/Constuructors/BaseActionContext.ts:8-14`

```typescript
export type BaseActionContextOptions = {
  proc?: number;
  isAffect?: boolean;
  duration?: number;
  value?: number;
  tags?: string[];
};
```

Тип экспортируется из `BaseActionContext.ts` и импортируется конструкторами действий, миксином `WithLongEffect` и движком. Поля контекста, в которые он разворачивается, объявлены `readonly` (`BaseActionContext.ts:19-23`):

```typescript
readonly proc: number;
readonly isAffect: boolean;
readonly duration: number;
readonly value?: number;
readonly tags: readonly string[];
```

---

## 3. Значения по умолчанию

Дефолты применяет конструктор `BaseActionContext` (`BaseActionContext.ts:25-36`):

```typescript
constructor(
  public params: BaseActionParams,
  public status: BaseActionStatus,
  readonly action: BaseAction,
  options?: BaseActionContextOptions,
) {
  this.isAffect = options?.isAffect ?? false;
  this.proc = options?.proc ?? 1;
  this.duration = options?.duration ?? 1;
  this.value = options?.value;
  this.tags = options?.tags ?? [];
}
```

| Поле       | Тип              | Дефолт        | Смысл                                                                       |
| ---------- | ---------------- | ------------- | --------------------------------------------------------------------------- |
| `proc`     | `number`         | `1`           | Доля силы каста: `0..1`, где `1` — 100% силы. Умножает эффект, шанс и опыт  |
| `isAffect` | `boolean`        | `false`       | Вторичный каст: `BaseAction.next()` не пишет отдельный результат в лог      |
| `duration` | `number`         | `1`           | Длительность длинного эффекта в раундах; читается из `ctx.duration`         |
| `value`    | `number \| undefined` | `undefined` | Явное значение эффекта; например, `concussion` берёт `ctx.value` как процент снижения атаки |
| `tags`     | `string[]`       | `[]`          | Метки контекста для сценарной обработки действия (например, `'riposte'`); в лог не выводятся |

Важно: для `proc`/`isAffect`/`duration` используется `??`, а не `||`, поэтому явные `proc: 0`, `isAffect: false`, `duration: 0` сохраняются как есть; дефолт подставляется только для `undefined`/`null`. Для `value` сохраняется переданное значение (в том числе `undefined`/`0`) без подстановки; `tags` при отсутствии создаётся как пустой массив. Явный `tags: undefined` в `options` также даёт `[]`.

`duration` имеет смысл только для длительных эффектов. `WithLongEffect.getSuccessResult(ctx)` возвращает `duration: ctx.duration` (`server/arena/Constuructors/mixins/WithLongEffect.ts:26-31`), поэтому длительность берётся из контекста, а не из инстанса действия.

### 3.1. Исключение: `WithLongEffect` подставляет `spellLength`

Файл: `server/arena/Constuructors/mixins/WithLongEffect.ts:13-24`

```typescript
override cast(
  initiator: Player,
  target: Player,
  game: Game,
  options: BaseActionContextOptions,
) {
  // @ts-expect-error вызываем не base action, а magic constructor
  return super.cast(initiator, target, game, {
    duration: initiator.stats.val('spellLength'),
    ...options,
  });
}
```

Для магий, обёрнутых в `WithLongEffect`, дефолт `duration` — не `1`, а `initiator.stats.val('spellLength')`. Переданные `options` спредятся поверх, то есть явный `duration` вызывающего побеждает. Если вызывающий передаст `duration: undefined` явно, спред перезапишет `spellLength` на `undefined`, и конструктор контекста вернёт обычный дефолт `1` (не `spellLength`).

Многие длительные магии дополнительно сами передают `duration: initiator.stats.val('spellLength')` при создании аффекта (`magics/blessing.ts:38-41`, `magics/blight.ts:36-42`, `magics/curse.ts:32-38`, `magics/aura.ts:14-20`, `magics/frostTouch.ts:37-43`, `magics/dustShield.ts:32-38`, `magics/magicWall.ts:35-41`, `magics/lightShield.ts:35-41`, `magics/sleep.ts:34-40`, `passiveSkills/lacerate.ts:40-46`), поэтому записанная в аффект длительность совпадает с той, что ушла бы в контекст.

---

## 4. Передача опций

### 4.1. Фабрика контекста

`BaseAction.createContext()` (`server/arena/Constuructors/BaseAction.ts:82-94`) — единственная точка создания контекста действия:

```typescript
createContext(
  initiator: Player,
  target: Player,
  game: GameService,
  options?: BaseActionContextOptions,
) {
  return new BaseActionContext(
    { initiator, target, game },
    new BaseActionStatus(),
    this,
    options,
  );
}
```

Все конструкторы действий пробрасывают `options` из своего `cast()` в `createContext()`:

| Конструктор                 | Файл и строки                              |
| --------------------------- | ------------------------------------------ |
| `Skill`                     | `server/arena/Constuructors/SkillConstructor.ts:62-63` |
| `Magic`                     | `server/arena/Constuructors/MagicConstructor.ts:69-70` |
| `PhysConstructor`           | `server/arena/Constuructors/PhysConstructor.ts:40-41` |
| `ProtectConstructor`        | `server/arena/Constuructors/ProtectConstructor.ts:21-22` |
| `Heal` (`HealMagicConstructor`) | `server/arena/Constuructors/HealMagicConstructor.ts:39-40` |
| `Regeneration`              | `server/arena/actions/regeneration.ts:28-29` |
| `WithLongEffect` (миксин)   | `server/arena/Constuructors/mixins/WithLongEffect.ts:13-23` |

```typescript
// SkillConstructor.cast — остальные конструкторы устроены аналогично
cast(initiator: Player, target: Player, game: Game, options: BaseActionContextOptions) {
  const ctx = this.createContext(initiator, target, game, options);
  // ... fitsCheck / getCost / checkChance / onBeforeRun / run / next
  return ctx;
}
```

### 4.2. Расхождение сигнатур: `options?` в абстракции и `options` в реализациях

Абстрактный `BaseAction.cast()` объявляет опции **опциональными** (`server/arena/Constuructors/BaseAction.ts:73-78`):

```typescript
abstract cast(
  initiator: Player,
  target: Player,
  game: GameService,
  options?: BaseActionContextOptions,
): BaseActionContext;
```

А все конкретные реализации (`Skill`, `Magic`, `PhysConstructor`, `ProtectConstructor`, `Heal`, `Regeneration`, `WithLongEffect`) объявляют четвёртый параметр **обязательным** (`SkillConstructor.ts:62`, `MagicConstructor.ts:69`, `PhysConstructor.ts:40`, `ProtectConstructor.ts:21`, `HealMagicConstructor.ts:39`, `actions/regeneration.ts:28`, `mixins/WithLongEffect.ts:17`).

Последствия:

- Вызов через ссылку типа `BaseAction` (`ctx.action.cast(...)`) типизируется как вызов с необязательными опциями, поэтому три аргумента допустимы на уровне типов.
- Вызов через конкретный класс требует четвёртый аргумент; на практике все вызовы в коде передают объект опций (в том числе пустой по смыслу `{ proc: 1 }` в тестах).
- Контракт остаётся безопасным при трёх аргументах: `createContext()` принимает `options?:`, а конструктор контекста подставляет дефолты. То есть обязательность в реализациях — это ограничение типов, а не требование рантайма.

---

## 5. Наследование опций при клонировании

### 5.1. Реализация

Файл: `server/arena/Constuructors/BaseActionContext.ts:65-91`

```typescript
clone(options?: BaseActionContextOptions) {
  return this.cloneWith(this.target, options);
}

cloneWith(target: PlayerService, options?: BaseActionContextOptions) {
  const clone = new BaseActionContext(
    {
      initiator: this.initiator,
      target,
      game: this.game,
    },
    new BaseActionStatus(),
    this.action,
    {
      proc: this.proc,
      isAffect: this.isAffect,
      duration: this.duration,
      value: this.value,
      tags: [...this.tags],
      ...options,
    },
  );

  clone.parentCtx = this;

  return clone;
}
```

### 5.2. Что наследуется

| Аспект                | Поведение клона                                                        |
| --------------------- | ---------------------------------------------------------------------- |
| `proc`                | Наследуется от родителя, перезаписывается `options.proc` при передаче  |
| `isAffect`            | Наследуется от родителя, перезаписывается `options.isAffect`           |
| `duration`            | Наследуется от родителя, перезаписывается `options.duration`           |
| `value`               | Наследуется от родителя (`this.value`), перезаписывается `options.value` при передаче |
| `tags`                | Копируется массивом (`[...this.tags]`), перезаписывается `options.tags` при передаче |
| `status`              | **Не наследуется** — всегда новый `BaseActionStatus()`                 |
| `action`              | То же действие (`this.action`)                                         |
| `initiator`, `game`   | Те же (`this.initiator`, `this.game`)                                  |
| `target`              | Новый из `cloneWith(target)`; `clone()` берёт `this.target` (с учётом `overrideTarget`) |
| `parentCtx`           | Указывает на родительский контекст                                     |
| `rootCtx`             | Геттер поднимается по цепочке `parentCtx` до корня (`:50-52`)           |
| `overridedTarget`     | Не копируется; цель клона задаётся значением `params.target`           |

`addAffect(action, ctx)` пишет результат в `rootCtx.status.affects` (`BaseActionContext.ts:58-63`), поэтому вторичные результаты клона агрегируются в статусе корневого каста.

### 5.3. Перезапись поверх и граничный случай `undefined`

Переданные `options` спредятся **после** унаследованных значений, то есть работают как явные переопределения. Граничный случай: `{ proc: undefined }` не «оставляет родительское значение», а перезаписывает его на `undefined`; конструктор затем применяет дефолт `1`. Аналогично `{ isAffect: undefined }` даёт `false`, `{ duration: undefined }` — `1`, `{ tags: undefined }` — `[]`, а `{ value: undefined }` очищает унаследованное значение `value`:

```typescript
// родитель: proc = 0.4, value = 20, tags = ['riposte']
const clone = ctx.clone({ proc: undefined, value: undefined, tags: undefined });
clone.proc; // 1 — дефолт конструктора, а не 0.4
clone.value; // undefined — явное переопределение
clone.tags; // [] — дефолт, а не копия родителя
```

Чтобы клон гарантированно сохранил силу и метки родителя, опции нужно либо не передавать вовсе, либо передать явные значения. `tags` клонируется новым массивом, поэтому последующее изменение исходного массива `options.tags` не влияет на контекст.

### 5.3.1. Отсутствие мутаций и `tags` как маркер каста

`cloneWith` создаёт новый контекст и не мутирует `this.action`, `this.proc` или `player.proc`: `proc` передаётся вложенному касту явно (например, `riposte` вызывает `attack.cast(defender, attacker, ctx.game, { proc: effect / 100, tags: ['riposte'] })`, не меняя бюджет заказа `player.proc`). `tags` — это метки именно контекста конкретного каста; они не записываются в лог и не сохраняются на действии. Например, `riposte` проверяет `ctx.tags.includes('riposte')` в `onBeforeAction`, чтобы добавить запись о контрударе только для собственной контратаки. `value` аналогично не меняет инстанс действия и используется как явное значение эффекта (например, `concussion` берёт `ctx.value ?? 0`).

### 5.4. Типичные сценарии клонирования

- **Цепные и AOE-магии** — клон на каждую цель с тем же `proc`, что и основной каст: `magics/chainLightning.ts:58`, `magics/fireBall.ts:59`, `magics/fireRain.ts:49`.
- **Пассивки, бьющие вторую цель** — `passiveSkills/sweepingBlow.ts:72`.
- **Пассивки, добавляющие аффект от лица клона** — `passiveSkills/fieldMedic.ts:46,62`, `passiveSkills/criticalStrike.ts:41`, `passiveSkills/momentum.ts:75`, `passiveSkills/markedShot.ts:43`, `passiveSkills/huntersMark.ts:52`, `passiveSkills/consussion.ts:47`.

```typescript
// chainLightning.run — клон наследует proc родителя
const context = ctx.cloneWith(target);
context.status.effect = this.effectVal(context) * multiplier;
const val = effectService.rawDamage(context);
```

По состоянию на момент написания спецификации второй аргумент `clone()`/`cloneWith()` нигде в кодовой базе не передаётся — механизм переопределения заложен в контракт, но используется только наследование.

---

## 6. `ctx.proc` и `player.proc` — разные сущности

Оба поля называются `proc`, но относятся к разным слоям и имеют разные единицы.

| Свойство          | `ctx.proc`                                              | `player.proc`                                                  |
| ----------------- | ------------------------------------------------------- | -------------------------------------------------------------- |
| Объявление        | `readonly proc: number` на `BaseActionContext` (`:17`)   | `proc: number` на `PlayerService` (`PlayerService.ts:46`)       |
| Единицы           | Доля силы каста, `0..1`                                 | Проценты бюджета заказов, `0..100`                              |
| Начальное значение| Дефолт `1` (на каждый каст)                             | `100` в конструкторе (`PlayerService.ts:73`)                    |
| Время жизни       | Один каст и его клоны                                   | Один раунд (фаза заказов)                                       |
| Изменяемость      | `readonly`; задаётся только опциями/клоном              | Мутируется методами `setProc`, `takeProc`, `reset`              |
| Кто меняет        | Движок при вызове `cast`, сами касты и клоны            | `OrderService` при размещении/сбросе заказов                    |
| Назначение        | Сила эффекта, шанса и опыта конкретного каста           | Сколько процентов заказа ещё можно потратить в раунде           |

### 6.1. Мост: заказ → каст

Файл: `server/arena/EngineService.ts:30-35`

```typescript
orders?.forEach((order) => {
  const initiator = game.players.getById(order.initiator);
  const target = game.players.getById(order.target);
  if (initiator && target) {
    action.cast(initiator, target, game, { proc: floatNumber(order.proc / 100) });
  }
});
```

`order.proc` — проценты (`0..100`); движок делит их на `100` и округляет `floatNumber` до двух знаков (`server/utils/floatNumber.ts`), получая долю для контекста. Заказ на 30% исполняется с `ctx.proc = 0.3`.

Ключевой инвариант: **`player.proc` расходуется при размещении заказа и не меняется во время каста**. `OrderService.orderAction()` вызывает `initiator.takeProc(order.proc)` (`OrderService.ts:74`) после валидации, где та же проверка `order.proc > initiator.proc` бросает `OrderError` (`OrderService.ts:111-113`). Сам `takeProc` бросает `ValidationError('Недостаточно процентов')` при нехватке (`PlayerService.ts:143-150`). Сброс: `resetOrdersForPlayer` → `setProc(100)` (`OrderService.ts:266-270`), общий `PlayersService.reset()` → `player.reset()` (`PlayersService.ts:103-105`), который возвращает `proc = 100`.

### 6.2. Хранение доли в аффектах и перекаст

`BaseAffect` хранит долю силы отдельно от игрока (`server/arena/Constuructors/interfaces/Affect.ts:13-18`):

```typescript
type BaseAffect = {
  initiator: Player;
  action: ActionKey;
  value?: number;
  proc?: number;
  // ...
};
```

При наложении длительного эффекта аффект запоминает `proc: ctx.proc`, а при перекасте передаёт его обратно в контекст (`skills/fireArrow.ts:71-80`, `magics/blessing.ts:38-47`, `passiveSkills/huntersMark.ts:40-50`):

```typescript
target.affects.addLongEffect({
  action: burning.name,
  duration: 2,
  proc: ctx.proc,
  initiator,
  value: affect.value,
  onCast(game) {
    // this === affect
    burning.cast(initiator, target, game, { duration: this.duration, proc: this.proc });
  },
});
```

`PlayerAffects.onCast` вызывает `affect.onCast?.(game, affect)`; хук получает аффект вторым аргументом, `player.proc` при этом не трогается. Если аффект не сохранил `proc`, перекаст с `{ proc: undefined }` получит дефолт `1` — см. граничный случай в разделе 5.3. Для явных эффектов вроде `concussion` в `cast(..., options)` передаётся также `value` (процент снижения), а при необходимости — `tags` (метки контекста).

---

## 7. Правила и инварианты

1. **Параметры конкретного каста — только через опции контекста.** `proc`/`isAffect`/`duration`/`value`/`tags` передавай в `cast(..., options)` или наследуй клоном. Не храни их на инстансе действия.
2. **Не мутируй `player.proc` из хуков и пассивок.** Это бюджет заказа, а не сила каста; менять его вправе только `OrderService`/`PlayersService` в фазе заказов и сброса. Вложенные действия (например, контратака `riposte`) передают свой `proc` явно в `cast(..., { proc })` и не трогают `player.proc`.
3. **`readonly` защищает только ссылки верхнего уровня.** `ctx.params` и `ctx.status` — публичные изменяемые объекты; `ctx.status.affects`, `ctx.status.expArr` и `ctx.params.target` можно менять. Для смены цели используй `overrideTarget()`, а не прямую запись в `params.target`. `ctx.tags` — `readonly string[]` (клон копирует массив); не мутируй массив тегов, передавай новые `tags` через `options`.
4. **`isAffect` управляет логированием:** `BaseAction.next()` пропускает `recordOrderResult`, если `ctx.isAffect` (`BaseAction.ts:154-163`). Дополнительно `Magic.cast()` для аффектного каста пробрасывает ошибку наверх, а не обрабатывает её через `handleCastError` (`MagicConstructor.ts:79-85`).
5. **`duration` значим только для длинных эффектов** и читается через `ctx.duration`; инстанс действия длительность не хранит.
6. **Явный `undefined` в опциях — это переопределение на дефолт**, а не «оставить как было» (см. 5.3). Не передавай `undefined` для полей, которые хочешь унаследовать.
7. **Клон — это тот же каст, другая цель/статус.** Если клон должен быть слабее или вторичным, задай это явно через `options` (`{ proc: ... }`, `{ isAffect: true }`); по умолчанию он унаследует `proc`/`isAffect`/`duration`/`value` и копию `tags` родителя.
8. **`tags` — не попадающие в лог метки сценария, `value` — явное значение эффекта.** Не используй `tags` как долговременное состояние или способ логирования: теги живут только в контексте одного каста и передаются клоном. `value` читают только действия, явно его поддерживающие (например, `concussion`).

---

## 8. Примеры из репозитория

```typescript
// 1. Движок: заказ в процентах → доля в контекст (EngineService.ts:34)
action.cast(initiator, target, game, { proc: floatNumber(order.proc / 100) });

// 2. Вторичный каст с масштабированной силой и отключённым логом (skills/doubleShot.ts:69-72)
const subCtx = ctx.action.cast(ctx.initiator, randomTarget, ctx.game, {
  proc: ctx.proc * (value / 100),
  isAffect: true,
});

// 3. Клон на другую цель наследует ctx.proc (magics/fireBall.ts:59-60)
const context = ctx.cloneWith(target);
context.status.effect = this.aoeEffectVal(context);

// 4. Перекаст длительного эффекта с сохранёнными proc/duration (skills/fireArrow.ts:78)
burning.cast(initiator, target, game, { duration: this.duration, proc: this.proc });

// 5. Защита использует долю силы атакующего из контекста (ProtectConstructor.ts:49,84-87)
const attack = ctx.initiator.stats.val('phys.attack') * ctx.proc;
const context = this.createContext(initiator, target, game, { proc });

// 6. Явное значение эффекта: перекаст «Контузии» с сохранённым value (passiveSkills/weightyArgument.ts)
concussion.cast(initiator, target, game, {
  duration: affect.type === 'long-effect' ? affect.duration : undefined,
  proc: affect.proc,
  value: affect.value,
});

// 7. Метка контратаки без расхода player.proc (passiveSkills/riposte.ts)
attack.cast(defender, attacker, ctx.game, {
  proc: effect / 100,
  tags: ['riposte'],
});
```

---

## 9. Замечания и известные ограничения

- **Сигнатуры `cast`:** в абстрактном `BaseAction` опции опциональны, в конкретных конструкторах — обязательны (раздел 4.2). Это ограничение типов, рантайм допускает отсутствие четвёртого аргумента.
- **Захардкоженная длительность:** `fireArrow` записывает в аффект `duration: 2` литералом (`fireArrow.ts:73`) и не прокидывает `ctx.duration`; для этого умения длительность не настраивается контекстом.
- **Переопределение клоном не используется:** в текущем коде `clone()`/`cloneWith()` вызываются без второго аргумента, поэтому наследование `proc`/`isAffect`/`duration`/`value` и копия `tags` всегда полные; спред-переопределение покрыто контрактом, но не вызовами.
- **`tags` не пишутся в лог автоматически:** это только метки контекста; например, `riposte` сам добавляет свою запись в результат контратаки через `onBeforeAction`, проверяя `ctx.tags.includes('riposte')`.
- **`WithLongEffect` и `@ts-expect-error`:** вызов `super.cast(...)` в миксине помечен `@ts-expect-error` (`WithLongEffect.ts:19`), поскольку `super` типизирован как абстрактный конструктор, а не конкретный `Magic`.
