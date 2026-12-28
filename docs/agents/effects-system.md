# Система эффектов

> Подробная документация: навык `fwo-effects-system`

## Типы аффектов

Файл: `server/arena/Constuructors/interfaces/Affect.ts`

```typescript
BaseAffect {
  initiator: Player;       // Кто наложил
  action: ActionKey;       // Ключ действия ('eclipse', 'glitch'...)
  value?: number;
  proc?: number;

  // Колбэки жизненного цикла (опциональны). Боевые хуки — (ctx, affect);
  // onCast — (game, affect), onCastFail — (ctx, reason); действие — ctx.action
  onBeforeAction?, onBeforeReceive?, onCast?, onRemove?,
  onBeforeDamageDeal?, onBeforeDamageRecieve?, onBeforeTakeDamage?,
  onDamageDealt?, onDamageReceived?,
  onBeforeHealDeal?, onCastFail?, onAfterCast?,
  onAfterCastFailed?, onAfterCastPrevented?
}

// Особые сигнатуры:
// onDamageDealt(ctx, affect, direct: boolean) — direct=true из damage(), false из rawDamage()
// onAfterCastFailed(ctx, affect, result: DeepReadonly<FailArgs>) — неуспешный каст у инициатора
// onAfterCastPrevented(ctx, affect, result: DeepReadonly<FailArgs>) — receive-проверка отменила каст у result.target
// onRemove() — без аргументов, вызывается при снятии аффекта (не в refresh())

Effect     = BaseAffect & { type: 'effect' }        // 1 раунд
LongEffect = BaseAffect & { type: 'long-effect', duration: number }  // N раундов
Passive    = BaseAffect & { type: 'passive' }        // Перманент
```

## Контекст действия (BaseActionContext)

Файл: `server/arena/Constuructors/BaseActionContext.ts`

Контекст создаётся на каждый каст в `cast()` через `createContext(initiator, target, game, options?)` и далее передаётся явно: `fitsCheck(ctx)`, `calculateHit(ctx)`, `onBeforeRun(ctx)`, `run(ctx)`, `calculateExp(ctx)`, `next(ctx)`, `handleCastError(ctx, e)`. На инстансе действия контекст и статус не хранятся — прежние поля контекста/статуса на инстансе удалены, поэтому вложенный каст не перетирает контекст внешнего.

Все параметры конкретного каста хранятся в плоских `readonly`-полях контекста:

- `ctx.proc` (по умолчанию `1`) — доля силы этого каста. Движок передаёт её явно: `action.cast(..., { proc: floatNumber(order.proc / 100) })`.
- `ctx.isAffect` (по умолчанию `false`) — каст является вторичным результатом (аффектом) и не пишет отдельный результат в лог: `BaseAction.next()` пропускает `recordOrderResult`, если `ctx.isAffect`.
- `ctx.duration` (по умолчанию `1`) — длительность длинного эффекта этого каста; `WithLongEffect.getSuccessResult(ctx)` читает её из контекста, а не из инстанса действия.
- `ctx.value` (по умолчанию `undefined`) — явное значение эффекта для действий, которые не выводят его из таблицы рангов (например, `concussion`: процент снижения атаки).
- `ctx.tags` (по умолчанию `[]`, `readonly string[]`) — метки контекста для сценарной обработки действия (например, `riposte` помечает контратаку тегом `'riposte'` и по нему добавляет запись в результат).

Тип опций — `BaseActionContextOptions = { proc?: number; isAffect?: boolean; duration?: number; value?: number; tags?: string[] }`. Это 4-й аргумент конструктора контекста; `cast(initiator, target, game, options?)` есть у всех конструкторов действий (`Skill`, `Magic`, `PhysConstructor`, `ProtectConstructor`, `HealMagic`) и пробрасывает опции в `createContext`.

> Полный контракт опций каста: [`docs/specs/action-context-options-spec.md`](../specs/action-context-options-spec.md) — дефолты, наследование при клонировании, `ctx.proc` vs `player.proc`.

```typescript
// В cast() действия:
const ctx = this.createContext(initiator, target, game, options);

try {
  this.fitsCheck(ctx);
  this.onBeforeRun(ctx);
  this.run(ctx);
  this.next(ctx);
} catch (e) {
  this.handleCastError(ctx, e);
}

return ctx; // контекст возвращают Skill.cast, Magic.cast и PhysConstructor.cast
```

- `ctx.params` — `{ initiator, target, game }`; `ctx.status` — `BaseActionStatus` текущего каста; `ctx.action` — выполняемое действие (`readonly`).
- Геттеры `ctx.initiator`, `ctx.target`, `ctx.game`. `ctx.target` учитывает `overrideTarget()` — так работает смена цели в магиях `glitch` и `madness`.
- `ctx.rootCtx` поднимается по цепочке `parentCtx` до корневого контекста. `clone(options?)`/`cloneWith(target, options?)` создают дочерний контекст с тем же `action`, новым `BaseActionStatus` и `parentCtx = this`. Клон по умолчанию наследует `proc`/`isAffect`/`duration`/`value` родителя и копию `tags` (`[...this.tags]`) («тот же каст — другая цель/статус»); переданные `options` действуют как явные переопределения.
- `ctx.addAffect(action, ctx = this)` вызывает `action.getSuccessResult(ctx)` и кладёт результат в `rootCtx.status.affects`.
- `cast()` возвращает созданный контекст и на успехе, и на ошибке. Это нужно подкастам: `doubleShot` получает `subCtx` и фиксирует по нему результат второй стрелы.

```typescript
// Подкаст в doubleShot: вторичный каст с масштабированной силой
const subCtx = ctx.action.cast(ctx.initiator, randomTarget, ctx.game, {
  proc: ctx.proc * (value / 100),
  isAffect: true,
});
subCtx.addAffect(this);

// Результат второй стрелы пишется в onAfterCast, уже после основного результата:
ctx.game.recordOrderResult(ctx.action.getSuccessResult(subCtx));
```

**Разделение силы каста и бюджета заказа:** `ctx.proc` — единственный источник силы конкретного каста. `PlayerService.proc` (в процентах, стартует со 100) — это бюджет заказа: `takeProc()`/валидация/`ws power`. Движок делит остаток заказа на 100 и передаёт результат в `cast(..., { proc })`; сам `player.proc` на время каста не меняется.

## PlayerAffects

Файл: `server/arena/PlayersService/PlayerAffects.ts`

Каждый `PlayerService` (игрок в бою) имеет `affects: PlayerAffects` (массив `Affect[]`).

### Порядок

Единственный источник приоритета — `config.stages`. `stages.ts` присваивает ранг
каждому листу `config.stages.flat()`: вложенные группы идут последовательно слева
направо, как в `EngineService`. Дубликаты стадий запрещены тестом.

`affects`, `getEffectsByAction` и все dispatch-хуки используют стабильные
отсортированные снимки. Тип (`effect`, `long-effect`, `passive`) и раунд создания
не меняют приоритет: старые длительные эффекты после `refresh()` тоже следуют stages.
Одинаковые action/rank сохраняют порядок добавления. Все действия без стадии имеют
общий последний ранг и стабильный insertion order; новые стадии для пассивок
автоматически не добавляются (это запустило бы их `onCast` и изменило gameplay).

Все dispatch-хуки используют общий приватный генератор `iterateAffects` с новым
локальным `Set<Affect>` для каждого dispatch. Перед выдачей экземпляра генератор
пропускает уже обработанные и отсутствующие в живой исходной коллекции (`has(affect)`).
Экземпляр отмечается до вызова хука, даже если соответствующего колбэка у него нет.
Колбэки вызываются как методы аффекта, с `this = affect`.

`add*` только добавляет в исходное хранилище. Добавление или удаление во время хука
не перестраивает текущий снимок: новые эффекты видны лишь следующему снимку
(в том числе при возврате к цели внутри receive-dispatch), но удалённые до своей
очереди экземпляры текущего снимка уже не вызываются благодаря проверке `has`.
Только `onBeforeDamageRecieve` динамически выбирает коллекцию через
`() => ctx.target.affects`; остальные dispatch-хуки обходят фиксированную `this`.
`refresh()` по-прежнему удаляет однократные эффекты, уменьшает duration длительных
и сохраняет пассивки.

### Методы

Боевые dispatch-хуки передают контекст, аффект и (где нужно) дополнительные аргументы: `onBeforeDamageDeal(ctx)`/`onBeforeDamageRecieve(ctx)`/`onBeforeTakeDamage(ctx)`/`onAfterCast(ctx)` вызывают колбэк как `(ctx, affect)`; `onDamageDealt(ctx, direct)` — как `(ctx, affect, direct)`; `onAfterCastFailed(ctx, result)`/`onAfterCastPrevented(ctx, result)` — как `(ctx, affect, result: DeepReadonly<FailArgs>)`. Выполняемое действие доступно как `ctx.action`.

| Метод                              | Описание                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `addEffect(e)`                     | Добавить `{ ...e, type: 'effect' }`                                                            |
| `addLongEffect(e)`                 | Добавить `{ ...e, type: 'long-effect' }`                                                       |
| `addPassive(p)`                    | Добавить `{ ...p, type: 'passive' }`                                                           |
| `has(affect)`                      | Проверить наличие конкретного экземпляра в живом хранилище                                    |
| `getEffectsByAction(name)`         | Найти все аффекты по action (не фильтрует по type!)                                            |
| `removeEffectsByAction(name)`      | Удалить по action                                                                              |
| `iterateAffects(getAffects?)`      | Приватный генератор общего обхода: snapshot, live membership и Set за dispatch                 |
| `onBeforeTakeDamage(ctx)`          | Вызывает `affect.onBeforeTakeDamage?.(ctx, affect)` после резистов и до списания HP             |
| `onDamageDealt(ctx, direct)`       | Вызывает `affect.onDamageDealt?.(ctx, affect, direct)`: `true` из `damage()`, `false` из `rawDamage()` |
| `onAfterCast(ctx)`                 | Вызывает `affect.onAfterCast?.(ctx, affect)` для всех аффектов                                 |
| `onAfterCastFailed(ctx, result)`   | Вызывает `affect.onAfterCastFailed?.(ctx, affect, result)` с `DeepReadonly<FailArgs>`           |
| `onAfterCastPrevented(ctx, result)`| Вызывает `affect.onAfterCastPrevented?.(ctx, affect, result)` с `DeepReadonly<FailArgs>`        |
| `refresh()`                        | Конец раунда: удаляет 'effect', декрементит 'long-effect', оставляет 'passive'                 |

### Жизненный цикл

```
Раунд N:
  1. Каст магии → player.affects.addEffect(...)
  2. Действие → onBeforeDamageDeal / onBeforeDamageRecieve / ...
  3. Конец раунда → refresh()
     - 'effect'     → удаляется
     - 'long-effect' → duration--; если 0 → удаляется
     - 'passive'    → остаётся
```

## EffectService — пайплайн урона

Файл: `server/arena/EffectService.ts`

```typescript
damage(ctx):
  1. ctx.initiator.affects.withOnCastFail(() => ctx.initiator.affects.onBeforeDamageDeal(ctx), ctx)  // атакующий: подготовка урона / перехват промаха (miss)
  2. ctx.target.affects.onBeforeDamageRecieve(ctx)                                                  // цель: защита/уклонение; каждый хук внутри обёрнут initiator.affects.withOnCastFail(..., ctx, true)
  3. applyDamage(ctx):
       applyResists(ctx)
       ctx.target.affects.onBeforeTakeDamage(ctx)                                                   // цель: после резистов, до списания HP; может менять ctx.status
       ctx.status.effect = floatNumber(...); target HP -= effect; checkTargetIsDead
  4. ctx.target.affects.onDamageReceived(ctx)                                                       // цель: пост-фактум
  5. ctx.initiator.affects.onDamageDealt(ctx, true)                                                 // атакующий: пост-фактум, direct = true (DoT, кураж, вампиризм)

rawDamage(ctx):
  1. applyDamage(ctx)                                                                               // включая onBeforeTakeDamage
  2. ctx.target.affects.onDamageReceived(ctx)
  3. ctx.initiator.affects.onDamageDealt(ctx, false)                                                // прямой = false

rawHeal(ctx) -> number:
  1. ctx.status.effect = clamp(effect, 0, base.hp - hp) с floatNumber
  2. applyHeal(target, effect): HP += effect, checkTargetIsAlive
  3. никаких affect-хуков (ни onBeforeHealDeal, ни onCastFail/onAfterCast) и без failure-обработки
  4. возвращает фактически вылеченное значение (0 при отрицательном/нулевом эффекте или полном HP)
```

`rawDamage` не вызывает `onBeforeDamageDeal`/`onBeforeDamageRecieve`, но, в отличие от прежнего поведения, проходит через `onBeforeTakeDamage`, `onDamageReceived` и `onDamageDealt(ctx, false)`. Поэтому `onDamageDealt(ctx, affect, direct)` может различать прямой удар (`direct === true` из `EffectService.damage`) и вторичный/сырой урон (`direct === false` из `rawDamage`), например, вампиризм `bloodthirst` лечит только от прямых атак. `onBeforeTakeDamage(ctx, affect)` — общий хук цели для обеих цепочек (например, может изменить `ctx.status` до вычитания HP после резистов).

### Перенаправление цели и ограничения

`PlayerAffects.onBeforeDamageRecieve` итеративно обходит полный отсортированный
снимок аффектов фактической `ctx.target` через общий `iterateAffects`
([правила обхода](#порядок)). После каждого хука сравнивается ссылка на коллекцию
`ctx.target.affects` с коллекцией текущего снимка — не ID игрока и не сам `ctx.target`.
При смене коллекции старый снимок немедленно прекращается, полный снимок новой
коллекции обходится с первой стадии. Предполагается, что у каждого игрока своя
`PlayerAffects`: смена игрока с той же коллекцией не перезапустит обход.

Возврат к уже встречавшейся цели допустим: её ещё не обработанные и всё ещё
присутствующие защиты сработают, а обработанные экземпляры будут пропущены.
При возврате берётся новый снимок, включая добавленные за время предыдущих хуков
эффекты; текущий снимок без смены коллекции по-прежнему не перестраивается.
Обход заканчивается, когда снимок текущей коллекции завершён без её смены.
Следующий dispatch получает новый `Set`, даже внутри одного действия/раунда.

Гарантия завершения предполагает конечное число экземпляров эффектов за dispatch
и завершающиеся хуки: локальный `Set` ограничивает повторное выполнение экземпляров,
а не создание новых.

Смена цели через `ctx.overrideTarget(...)` (например, в `glitch` и `madness` в
`onBeforeDamageDeal`) не вызывает `damage` повторно. Если удар не отменён,
сопротивления, списание HP, проверка смерти и `onDamageReceived` используют
фактическую `ctx.target` и выполняются единожды штатным `EffectService`.
`ctx.params.target` при этом остаётся исходной целью.
Маркер прерывания лечения руками (`attack`) накладывается после `effectService.damage(ctx)`
на фактическую цель `ctx.target`; если атака отменена через `CastError`, маркер не накладывается.
`rawDamage` обходит подготовительные deal/receive-хуки и не участвует в этой цепочке перенаправления, но проходит `onBeforeTakeDamage`, `onDamageReceived` и `onDamageDealt(ctx, false)` (см. пайплайн выше).

### Результаты и лог

При стандартном вызове результаты успеха и ошибки используют фактическую цель
контекста. `getFailResult` копирует уже выполненные аффекты из
`rootCtx.status.affects` в отдельный массив `FailArgs.affects`, не смешивая с
`reason`: `formatError` выводит их в порядке выполнения **после** причины отмены.
`giveExp` при ошибке по-прежнему обрабатывает только `reason`, не повторяя опыт
накопленных аффектов.

**Успешный каст** (`BaseAction.next()`): запись в лог (если `!ctx.isAffect`) и затем `ctx.initiator.affects.onAfterCast(ctx)`.

**Отмена через `CastError`** (`BaseAction.handleCastError()`): создаётся `FailArgs`, начисляется опыт из `reason`, результат пишется в лог, затем вызываются:

1. `ctx.initiator.affects.onAfterCastFailed(ctx, result)` — у инициатора действия (всегда);
2. если `error.prevented === true` — `result.target.affects.onAfterCastPrevented(ctx, result)` — у фактической цели (`result.target`), чья receive-проверка отменила действие.

Оба хука получают один и тот же результат как `DeepReadonly<FailArgs>`. Порядок — сначала инициатор действия, затем фактический получатель. `CastError.prevented` — внутренний булевый маркер (по умолчанию `false`), в `FailArgs` не попадает: он выставляется только в `PlayerAffects.withOnCastFail(fn, ctx, receiverCheck)` при `receiverCheck = true`, когда необработанная ошибка из `onBeforeDamageRecieve` уходит наверх. Восстановление через `onCastFail` (возврат `true`) и другие обёртки флаг не выставляют, поэтому `onAfterCastPrevented` не срабатывает, если срыв был восстановлен или произошёл не на receive-проверке (например, `NO_WEAPON`). На `onAfterCastPrevented` и `actionType: 'parry'` построен контрудар `riposte`.

**Ключевой момент**: если `onBeforeDamageDeal` или `onBeforeDamageRecieve` бросает `CastError`, он может быть перехвачен через `withOnCastFail` (например, `aimedShot`, пассивками вроде `rangeWeapon` или защитой `fieldMedic`). Если ошибка не перехвачена → цепочка прерывается, урон не наносится. Так работают блокирующие эффекты (затмение, магическая стена, промах). `onBeforeDamageRecieve` теперь диспатчится без общего внешнего `withOnCastFail`: каждый хук цели оборачивается `ctx.initiator.affects.withOnCastFail(..., ctx, true)`, чтобы необработанный `CastError` (например, `parry`) получил маркер `prevented` и вызвал `onAfterCastPrevented` у цели.

### Инварианты проверок в действиях и эффектах

- **Проверки на `damage > 0` не нужны:** нулевой урон в боевой системе считается состоявшимся ударом. Все механики, которые блокируют или отменяют атаку (промах, уклонение, парирование, блок щитом, защита и т.д.), останавливают каст через `throw new CastError(...)` до перехода к дальнейшей логике.
- **Проверки на `hp > 0` не нужны по умолчанию:** действия и эффекты не должны повсеместно проверять, жива ли цель или инициатор (`hp > 0`), за исключением умений, которые явно и по дизайну завязаны на состояние здоровья/смерти.

## Паттерн: блокирующий эффект

```typescript
// В run() магии:
run(ctx: BaseActionContext) {
  const { initiator, game, proc } = ctx;

  game.players.alivePlayers.forEach((player) => {
    player.affects.addEffect({
      action: this.name,
      initiator,
      proc,
      onBeforeDamageDeal(ctx) {
        magic.onBeforeDamageDeal(ctx);
      },
    });
  });
}

// В методе класса (контекст создаётся явно):
onBeforeDamageDeal(ctx: BaseActionContext) {
  if (ctx.action.actionType !== 'phys') return;

  const { initiator, game } = ctx;
  const effects = initiator.affects.getEffectsByAction(this.name);

  throw new CastError(
    effects.map(({ initiator: caster }) => {
      const context = this.createContext(caster, ctx.initiator, game);
      return this.getSuccessResult(context);
    }),
  );
}
```

### Блокировка конкретных действий (`onBeforeAction`)
Используется для запрета каста определенных скиллов или магий (например, блокировка действий в `stun`/`asleep`, запрет магии в `silence`, запрет лечения в `attack`).

Чтобы в логе боя и отчётах отображалась точная причина срыва действия, выбрасывается `CastError` с `SuccessArgs` блокирующего действия/дебаффа:

```typescript
onBeforeAction(ctx: BaseActionContext, affect: Affect) {
  if (ctx.action.name === 'dodge') {
    const { initiator: target, game } = ctx;
    const initiator = affect.initiator;
    const context = this.createContext(initiator, target, game);

    throw new CastError(this.getSuccessResult(context));
  }
}
```

### Переприменение дебаффов характеристик в раундах (`onCast`)
В конце каждого раунда характеристики персонажей сбрасываются до базовых через `StatsService.refresh()`. Поэтому `long-effect`, снижающие характеристики, должны повторно применять дебафф в начале каждого последующего раунда через хук `onCast`. Например, «Проклятие» (`curse`) перекастовывает `curseEffect`, который заново понижает атаку и защиту цели:

```typescript
// В магии curse (Проклятие):
run(ctx: BaseActionContext) {
  const { initiator, target, proc } = ctx;

  target.affects.addLongEffect({
    action: this.name,
    duration: initiator.stats.val('spellLength'),
    initiator,
    proc,
    onCast(game) {
      curseEffect.cast(initiator, target, game, { duration: this.duration, proc: this.proc });
    },
  });
}

// curseEffect.run — применяется в текущем раунде и повторно в каждом следующем:
const effect = this.effectVal(ctx);
target.stats.down('phys.attack', effect);
target.stats.down('phys.defence', effect);
```

Физический пример — «Контузия» (`concussion`, `server/arena/effects/concussion.ts`):

- стадия `concussion` стоит **первой в `config.stages`**, чтобы сохранённые снижения характеристик переприменялись до всех действий раунда, включая ранние стадии `silence` и `magicDefense` (их шанс и сила читают `magic.attack`);
- `weightyArgument` вешает на цель `long-effect` с `duration: 2`, `value: 10..25` и `onCast`, который перекастовывает `concussion` с оставшейся длительностью, `proc` и `value`. Сразу после добавления `onCast` вызывается вручную — снижение действует уже в текущем раунде; в начале следующего раунда после `StatsService.refresh()` его повторно применяет стадия `concussion`; итого **2 раунда, включая текущий**;
- `concussion.cast` использует только явное значение `ctx.value ?? 0` (процент снижения) и `ctx.duration ?? 2`; оно уменьшает `phys.attack` и `magic.attack` через `stats.mul(..., 1 - value / 100)` на указанный процент и не зависит от ранга, шанса или стоимости. Отдельные экземпляры складываются мультипликативно; `weightyArgument` не добавляет новый `concussion`, пока на цели уже есть действующий;
- снятие очищением: `dispel`/`exorcism` удаляют `long-effect` через `filterAffects`, поэтому `concussion` получает `onRemove` и обратным множителем `1 / (1 - value / 100)` возвращает `phys.attack` и `magic.attack` к значениям до штрафа; так снятая в раунде Контузия не действует до конца раунда.

Движок боя (`EngineService`) вызывает `player.affects.onCast(game, stage)` при прохождении каждой стадии умения.

### Отмена последствий при снятии (`onRemove`)
Хук `onRemove()` (без аргументов, вызывается как метод аффекта — `this === affect`) нужен эффектам, которые меняют состояние цели вне `onCast` и не откатываются простым `refresh()`. `PlayerAffects` вызывает его для каждого аффекта, удалённого через `removeEffectsByAction` или `filterAffects` (очищение `dispel`/`exorcism`/`anathema`). `refresh()` хук **не** вызывает: к этому моменту `stats.refresh()` уже сбросил характеристики к базовым. Пример — `concussion`:

```typescript
target.affects.addLongEffect({
  action: concussion.name,
  initiator,
  value,
  duration: 2,
  onCast(game, affect) {
    concussion.cast(initiator, target, game, { duration: affect.duration, proc: affect.proc, value: affect.value });
  },
  onRemove() {
    concussion.restore(target, this.value ?? value);
  },
});
```

### Перекаст длительных эффектов (`onCast` + `cast(..., options)`)
Длительные эффекты, которые каждый раунд повторяют своё действие (`burning`, `poison`, `bleeding`, `concussion`, `blessing`, `curse`, `blight`, `frostTouch`, `dustShield`, `aura`, `asleep`), перекастовывают его обычным `cast(..., { proc, duration })` (при необходимости также `value`). Удалённого `castLongEffect` больше нет, инстанс действия не хранит длительность. Аффект запоминает долю силы каста (`proc: ctx.proc`) и `duration`, а в `onCast` передаёт их обратно в контекст:

```typescript
target.affects.addLongEffect({
  action: burning.name,
  duration: 2,
  proc: ctx.proc,
  initiator,
  onCast(game) {
    // колбэк вызывается как метод аффекта, поэтому this === affect
    burning.cast(initiator, target, game, { duration: this.duration, proc: this.proc });
  },
});
```

`WithLongEffect` подставляет `duration: initiator.stats.val('spellLength')` по умолчанию, если явная опция не передана. `getSuccessResult(ctx)` читает длительность из `ctx.duration`.

### Игнорирование защиты цели (`onCastFail`)
Хук `onCastFail` позволяет атакующему или защитнику отменить срыв действия. Например, «Прицельный выстрел» (`aimedShot`) игнорирует уклонение цели:

```typescript
onCastFail(ctx: BaseActionContext, reason: BreaksMessage | SuccessArgs | SuccessArgs[]): boolean {
  if (!ctx.action.isOfType('phys') || !this.checkWeapon(ctx.initiator)) {
    return false;
  }
  // hasReasonActionType проверяет наличие 'dodge' в строке ошибки или объекте SuccessArgs
  return hasReasonActionType(reason, 'dodge');
}
```
Если метод возвращает `true`, срыв по причине уклонения отменяется, и цепочка урона продолжается. При этом увёртка цели остаётся активной против других нападающих в раунде.

### Пост-обработка действий (`onAfterCast`)
Хук `onAfterCast(ctx)` вызывается в конце выполнения `BaseAction.next()` после фиксации результатов первого действия; вторым аргументом, как и в остальных хуках, приходит `affect`:
```typescript
context.initiator.affects.onAfterCast(context);
```
Используется для безопасного логирования вторичных действий без взаимного повреждения контекстов. Например, в «Залпе стрел» (`doubleShot`) вторая стрела кастуется как вторичный результат (`ctx.isAffect = true` через опции), `cast()` возвращает её контекст `subCtx`, а результат фиксируется в `roundResults` через `onAfterCast` сразу после записи основного выстрела:
```typescript
const subCtx = ctx.action.cast(ctx.initiator, randomTarget, ctx.game, {
  proc: ctx.proc * (value / 100),
  isAffect: true,
});
subCtx.addAffect(this);

ctx.initiator.affects.addEffect({
  action: this.name,
  initiator: ctx.initiator,
  onAfterCast() {
    ctx.game.recordOrderResult(ctx.action.getSuccessResult(subCtx));
    ctx.initiator.affects.removeEffectsByAction(this.action);
  },
});
```

## Правила

1. **Сигнатура боевых хуков — `(ctx, affect)`**: выполняемое действие доступно как `ctx.action`; отдельного аргумента `action` больше нет (glitch, madness, eclipse). Исключения: `onDamageDealt(ctx, affect, direct)`, `onAfterCastFailed`/`onAfterCastPrevented(ctx, affect, result: DeepReadonly<FailArgs>)`, `onCast(game, affect)`, `onCastFail(ctx, reason)`, `onRemove()`.
2. **Используй `affect.initiator`** для получения кастера (не глобальный флаг)
3. **Для пассивок с `actionTypes` используй `canTrigger(ctx)`** — фильтр типов действий берётся из `ctx.action` внутри конструктора. Передавать действие отдельным аргументом не нужно: `checkAction(undefined)` вернул бы `true` и молча отключил фильтр (такая регрессия была в `lacerate`, `healBonk`, `sweepingBlow`).
4. **Не храни контекст или статус на инстансе действия**: контекст создаётся в `cast()` через `createContext()` и передаётся явно (`run(ctx)`, `next(ctx)`, `handleCastError(ctx, e)`).
5. **Параметры конкретного каста — только в контексте**: `proc`/`isAffect`/`duration`/`value`/`tags` передавай через `cast(..., options)` или наследуй клоном. Не храни их на инстансе действия и не мутируй `player.proc` из хуков: `player.proc` — бюджет заказа, а не сила каста. `tags` — копируемая метка сценария (например, `riposte`), не глобальное состояние.
6. **Для агрегации инициаторов** — `getEffectsByAction()` + обход `alivePlayers`
7. **Не создавай глобальных флагов** без крайней необходимости
8. **Тип эффекта**: `'effect'` (1 раунд), `'long-effect'` (N раундов), `'passive'` (перманент)

## Глобальные флаги

Файл: `server/arena/GameService.ts`

```typescript
this.flags = {
  noDamageRound: 0,
  global: {}, // раньше было { isEclipsed: [...] }, убрано
};

refreshRoundFlags(); // очистка в конце раунда (пока пустая)
```

**Правило**: глобальные флаги — только если данные нужны вне контекста эффектов и не выводятся из состояния игроков. Эффекты — источник истины.
