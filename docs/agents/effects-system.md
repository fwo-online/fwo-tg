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
  onBeforeAction?, onBeforeReceive?, onCast?,
  onBeforeDamageDeal?, onBeforeDamageRecieve?,
  onDamageDealt?, onDamageReceived?,
  onBeforeHealDeal?, onCastFail?, onAfterCast?
}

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

Тип опций — `BaseActionContextOptions = { proc?: number; isAffect?: boolean; duration?: number }`. Это 4-й аргумент конструктора контекста; `cast(initiator, target, game, options?)` есть у всех конструкторов действий (`Skill`, `Magic`, `PhysConstructor`, `ProtectConstructor`, `HealMagic`) и пробрасывает опции в `createContext`.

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
- Геттеры `ctx.initiator`, `ctx.target`, `ctx.game`. `ctx.target` учитывает `overrideTarget()` — так работают перенаправления урона в `help` и `glitch`.
- `ctx.rootCtx` поднимается по цепочке `parentCtx` до корневого контекста. `clone(options?)`/`cloneWith(target, options?)` создают дочерний контекст с тем же `action`, новым `BaseActionStatus` и `parentCtx = this`. Клон по умолчанию наследует `proc`/`isAffect`/`duration` родителя («тот же каст — другая цель/статус»); переданные `options` действуют как явные переопределения.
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

Все dispatch-методы боевых хуков принимают только контекст: `onBeforeDamageDeal(ctx)`, `onDamageDealt(ctx)`, `onAfterCast(ctx)` и т.д. Выполняемое действие доступно как `ctx.action`, а сам аффект передаётся вторым аргументом колбэка — `(ctx, affect)`.

| Метод                         | Описание                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `addEffect(e)`                | Добавить `{ ...e, type: 'effect' }`                                            |
| `addLongEffect(e)`            | Добавить `{ ...e, type: 'long-effect' }`                                       |
| `addPassive(p)`               | Добавить `{ ...p, type: 'passive' }`                                           |
| `has(affect)`                 | Проверить наличие конкретного экземпляра в живом хранилище                    |
| `getEffectsByAction(name)`    | Найти все аффекты по action (не фильтрует по type!)                            |
| `removeEffectsByAction(name)` | Удалить по action                                                              |
| `iterateAffects(getAffects?)` | Приватный генератор общего обхода: snapshot, live membership и Set за dispatch |
| `on*(ctx)`                    | Любой боевой dispatch-хук принимает только ctx; действие — в `ctx.action`      |
| `onAfterCast(ctx)`            | Вызывает `affect.onAfterCast?.(ctx, affect)` для всех аффектов                 |
| `refresh()`                   | Конец раунда: удаляет 'effect', декрементит 'long-effect', оставляет 'passive' |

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
  1. ctx.initiator.affects.withOnCastFail(() => ctx.initiator.affects.onBeforeDamageDeal(ctx), ctx)   // атакующий: подготовка урона / перехват промаха (miss)
  2. ctx.initiator.affects.withOnCastFail(() => ctx.target.affects.onBeforeDamageRecieve(ctx), ctx)    // цель: защита/уклонение / перехват (dodge/shieldBlock)
  3. this.applyDamage(ctx)                                                                            // применение урона
  4. ctx.target.affects.onDamageReceived(ctx)                                                         // цель: пост-фактум
  5. ctx.initiator.affects.onDamageDealt(ctx)                                                         // атакующий: пост-фактум (DoT, кураж)
```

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
Следующий dispatch получает новый Set, даже внутри одного действия/раунда:
на следующем попадании все оставшиеся «Спасения» снова доступны.

Гарантия завершения предполагает конечное число экземпляров эффектов за dispatch
и завершающиеся хуки: локальный Set ограничивает повторное выполнение экземпляров,
а не создание новых. Бесконечное создание новых эффектов, каждый из которых
снова перенаправляет удар, этим алгоритмом не предотвращается.

«Спасение» прикрывает союзника от всех физических атак (`actionType: 'phys'`)
до конца раунда (`refresh()`) или замены эффекта. Счётчика зарядов нет:
`affect.value = 1` проверяется как признак активности и не уменьшается,
эффект при перехвате не удаляется. Это не гарантирует блокирование урона:
атака перенаправляется на спасателя. Обработчик не проверяет, жив ли спасатель:
погибший персонаж тоже может перехватить удар.

Само перенаправление не вызывает `damage` повторно. Если удар не отменён,
сопротивления, списание HP, проверка смерти и `onDamageReceived` используют
фактическую `ctx.target` и выполняются единожды штатным `EffectService`.
`ctx.params.target` при этом остаётся исходной целью, как и при «Глюках».
Маркер прерывания лечения руками (`attack`) накладывается после `effectService.damage(ctx)` на фактическую цель `ctx.target` (при перехвате «Спасением» его получает спасатель, а не исходная цель). Если атака отменена через `CastError`, маркер не накладывается.
`rawDamage` обходит подготовительные deal/receive-хуки, поэтому «Спасение»
не перехватывает такой вторичный урон.

### Результаты и лог

При стандартном вызове результаты успеха и ошибки используют фактическую цель
контекста. `getFailResult` копирует уже выполненные аффекты из
`rootCtx.status.affects` в отдельный массив `FailArgs.affects`, не смешивая с
`reason`: `formatError` выводит их в порядке выполнения **после** причины отмены.
`giveExp` при ошибке по-прежнему обрабатывает только `reason`, не повторяя опыт
накопленных аффектов. Запись перехвата «Спасения» получает
`actionType: 'passive'` и собственный `msg`; для этого типа `formatCause` выводит
сообщение «перехватил атаку по…» без `📖0`. Поле `event?: 'intercept'`
объявлено в типе, но не выставляется и не участвует в форматировании.
Активация остаётся обычным skill-результатом (20 опыта), с сообщением о прикрытии
союзника; выполненный перехват — 0 опыта.

`help` расположен после `bodySpirit`, перед группой `smallAura`…`magicWall`,
а значит и перед `dodge`/`parry`/`shieldBlock`/`protect`. Он также теперь раньше
`paralysis`: паралич текущего раунда уже не отменяет выполненное «Спасение», но
блокирует последующие действия спасателя. `sleep` остаётся раньше `help`.

**Ключевой момент**: если `onBeforeDamageDeal` или `onBeforeDamageRecieve` бросает `CastError`, он может быть перехвачен через `withOnCastFail` (пассивками вроде `eagleEye`, `rangeWeapon` или защитой `fieldMedic`). Если ошибка не перехвачена → цепочка прерывается, урон не наносится. Так работают блокирующие эффекты (затмение, магическая стена, промах).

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
Используется для запрета каста определенных скиллов или магий (например, блокировка `dodge` в `cripplingShotDebuff`, блокировка действий в `stun`/`asleep`, запрет магии в `silence`).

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
В конце каждого раунда характеристики персонажей сбрасываются до базовых через `StatsService.refresh()`. Поэтому для `long-effect`, снижающих статы (например, срез ловкости на 2 раунда в `cripplingShot`), логика дебаффа должна повторно накладываться в начале каждого последующего раунда через хук `onCast`:

```typescript
// В скилле (cripplingShot):
onDamageDealt(ctx: BaseActionContext, value: number) {
  if (ctx.action.isOfType('phys') && this.checkWeapon(ctx.initiator)) {
    const { initiator, target } = ctx;
    this.onCast(target, value); // применение в текущем раунде

    target.affects.addLongEffect({
      action: cripplingShot.name,
      duration: 2,
      initiator,
      value,
      onCast() {
        cripplingShot.onCast(target, this.value); // раунд 2+
      },
      onBeforeAction(ctx, affect) {
        cripplingShot.onBeforeAction(ctx, affect);
      },
    });

    ctx.addAffect(this);
    ctx.initiator.affects.removeEffectsByAction(this.name);
  }
}

onCast(target: Player, value: number) {
  const dex = target.stats.val('attributes.dex');
  target.stats.down('attributes.dex', floatNumber(dex * (value / 100)));
}
```

Движок боя (`EngineService`) вызывает `player.affects.onCast(game, stage)` при прохождении каждой стадии умения.

### Перекаст длительных эффектов (`onCast` + `cast(..., options)`)
Длительные эффекты, которые каждый раунд повторяют своё действие (`burning`, `poison`, `bleeding`, `blessing`, `curse`, `blight`, `frostTouch`, `dustShield`, `aura`, `asleep`), перекастовывают его обычным `cast(..., { proc, duration })`. Удалённого `castLongEffect` больше нет, инстанс действия не хранит длительность. Аффект запоминает долю силы каста (`proc: ctx.proc`) и `duration`, а в `onCast` передаёт их обратно в контекст:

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

1. **Сигнатура боевых хуков — `(ctx, affect)`**: выполняемое действие доступно как `ctx.action`; отдельного аргумента `action` больше нет (glitch, madness, eclipse). Исключения: `onCast(game, affect)` и `onCastFail(ctx, reason)`.
2. **Используй `affect.initiator`** для получения кастера (не глобальный флаг)
3. **Для пассивок с `actionTypes` используй `canTrigger(ctx)`** — фильтр типов действий берётся из `ctx.action` внутри конструктора. Передавать действие отдельным аргументом не нужно: `checkAction(undefined)` вернул бы `true` и молча отключил фильтр (такая регрессия была в `lacerate`, `healBonk`, `sweepingBlow`).
4. **Не храни контекст или статус на инстансе действия**: контекст создаётся в `cast()` через `createContext()` и передаётся явно (`run(ctx)`, `next(ctx)`, `handleCastError(ctx, e)`).
5. **Параметры конкретного каста — только в контексте**: `proc`/`isAffect`/`duration` передавай через `cast(..., options)` или наследуй клоном. Не храни их на инстансе действия и не мутируй `player.proc` из хуков: `player.proc` — бюджет заказа, а не сила каста.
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
