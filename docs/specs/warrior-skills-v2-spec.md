# Спецификация: Новые умения Воина v2 (shieldBash, bloodthirst, weightyArgument, riposte, concussion)

- **Статус:** Draft (на ревью; реализация в ПР #646 не мержится до апрува этой спецификации)
- **Затрагиваемые слои:** `shared`, `server`, `docs`
- **Связанные документы:**
  - [`warrior-archer-skills-pruning-spec.md`](warrior-archer-skills-pruning-spec.md) — целевой состав веток Воина и Лучника (2 активных умения + 1 пассивка), метаданные запланированных умений Воина
  - [`action-context-options-spec.md`](action-context-options-spec.md) — контракт `BaseActionContextOptions` (`proc`, `isAffect`, `duration`, `value`, `tags`)
  - [`docs/agents/warrior-archer-skills.md`](../agents/warrior-archer-skills.md) — механика активных умений и пассивок
  - [`docs/agents/effects-system.md`](../agents/effects-system.md) — система аффектов, хуков и пайплайн урона

---

## 1. Назначение и контекст

Спецификация [`warrior-archer-skills-pruning-spec.md`](warrior-archer-skills-pruning-spec.md) зафиксировала целевой состав веток Воина (`guardian`: `shieldBlock` + `shieldBash` + `weightyArgument`; `berserker`: `berserk` + `bloodthirst` + `sweepingBlow`; `duelist`: `parry` + `disarm` + `riposte`) и прямо вынесла реализацию/перенос запланированных `shieldBash`, `bloodthirst`, `weightyArgument`, `riposte` в отдельные PR.

Этот документ — согласуемая до мержа ПР #646 спецификация механик этих умений, общего эффекта «Контузия» (`concussion`) и минимально необходимого расширения инфраструктуры боя (контекст каста `value`/`tags`, хуки аффектов, пайплайн `rawHeal`/`rawDamage`, маркер прерывания `parry`).

**В рамках спецификации:**

- активные умения Воина: `shieldBash` (ветка `guardian`), `bloodthirst` (ветка `berserker`);
- пассивные таланты Воина: `weightyArgument` (ветка `guardian`), `riposte` (ветка `duelist`);
- боевой эффект `concussion` и его стадия в `config.stages`;
- расширение контракта опций каста `BaseActionContextOptions` полями `value` и `tags`;
- новые хуки аффектов `onBeforeTakeDamage`, `onDamageDealt(ctx, affect, direct)`, `onAfterCastFailed`, `onAfterCastPrevented` и признак `actionType: 'parry'`;
- «Контузия» как обычный отрицательный длительный магический эффект (`LongMagic`, `magType: 'bad'`) в `server/arena/effects/`, такой же, как `asleep` и `stun`; очищается `dispel`/`exorcism` как остальные длительные магии;
- `EffectService.rawHeal`, прохождение `rawDamage` через `onBeforeTakeDamage`/`onDamageReceived`/`onDamageDealt(ctx, false)`;
- учёт физического вторичного урона `sweepingBlow` в статистике боя (`effectType: 'physical'`);
- правки лога для результатов `heal` без опыта и `parry` как действия-умения.

**Вне рамок:**

- другие классы, магические ветки и новые магии;
- изменения UI/клиента (метаданные способностей приходят с сервера автоматически);
- миграции БД и перебалансировка существующих умений/пассивок;
- переработка оружейного мастерства (автопрогресс) — остаётся по TODO из `warrior-archer-skills-pruning-spec.md`.

---

## 2. Расширение контракта опций каста: `value` и `tags`

Полный контракт `BaseActionContextOptions` остаётся в [`action-context-options-spec.md`](action-context-options-spec.md); здесь фиксируется только расширение.

### 2.1. Тип и дефолты

Файл: `server/arena/Constuructors/BaseActionContext.ts`

```typescript
export type BaseActionContextOptions = {
  proc?: number;
  isAffect?: boolean;
  duration?: number;
  value?: number;
  tags?: string[];
};
```

| Поле   | Тип             | Дефолт        | Смысл |
| ------ | --------------- | ------------- | ----- |
| `value` | `number \| undefined` | `undefined` | Явное числовое значение эффекта для действий, которые не выводят его из таблицы рангов (например, `concussion` — процент снижения `phys.attack`/`magic.attack`) |
| `tags`  | `string[]`      | `[]`          | Метки контекста одного каста для сценарной обработки (например, `'riposte'`); в лог не выводятся |

- В `BaseActionContext` поля объявлены `readonly value?: number` и `readonly tags: readonly string[]`.
- Дефолты применяются через `this.value = options?.value; this.tags = options?.tags ?? [];`. Для `value` сохраняется любое переданное значение, включая `0`/`undefined`, без подстановки; `tags: undefined` даёт `[]`.
- `clone()`/`cloneWith()` наследуют `value` и копию массива `tags` (`[...this.tags]`) родителя; переданные `options` перекрывают их как обычно, а явный `undefined` сбрасывает к дефолту (как у существующих полей).
- `tags` не мутируются: клон получает новый массив, действия читают метки только из `ctx.tags` и не хранят их на инстансе действия или игрока.

### 2.2. Где используются

- `concussion.cast(..., { duration, proc, value })` — `ctx.value ?? 0` задаёт процент снижения атаки.
- `riposte` вызывает `attack.cast(defender, attacker, game, { proc: effect / 100, tags: ['riposte'] })`; `attack`/`riposte` по `ctx.tags.includes('riposte')` отличают контратаку от обычной атаки.

---

## 3. Инфраструктура эффектов и боя

### 3.1. Новые хуки аффектов

Файл: `server/arena/Constuructors/interfaces/Affect.ts`

| Хук | Сигнатура | Когда вызывается |
| --- | --------- | ---------------- |
| `onBeforeTakeDamage` | `(ctx, affect) => void` | В `EffectService.applyDamage` после резистов и до вычитания HP (обе цепочки: `damage` и `rawDamage`) |
| `onDamageDealt` | `(ctx, affect, direct: boolean) => void` | После нанесения урона инициатору: `direct = true` из `damage()`, `direct = false` из `rawDamage()` |
| `onAfterCastFailed` | `(ctx, affect, result: DeepReadonly<FailArgs>) => void` | При отмене каста через `CastError` у инициатора действия (всегда) |
| `onAfterCastPrevented` | `(ctx, affect, result: DeepReadonly<FailArgs>) => void` | При отмене каста через `CastError` у фактической цели (`result.target`), если срыв произошёл в receive-проверке и не был восстановлен (`CastError.prevented === true`) |

Тип `DeepReadonly<T>` добавляется в глобальные типы `shared/shared/index.ts`.

### 3.2. Маркер прерывания `CastError.prevented`

Файл: `server/arena/errors/CastError.ts`

- `prevented = false` и `preventedBy?: BaseActionContext` — внутренние поля, не попадают в `FailArgs`.
- `PlayerAffects.withOnCastFail(fn, ctx, receiverCheck = false)`: при необработанном `CastError` (когда `onCastFail` вернул falsy) и `receiverCheck === true` выставляет `e.prevented = true` и `e.preventedBy = ctx`, после чего пробрасывает ошибку дальше.
- `PlayerAffects.onBeforeDamageRecieve` вызывает каждый `onBeforeDamageRecieve` аффекта цели, обёрнутым в `ctx.initiator.affects.withOnCastFail(..., ctx, true)` (вместо одного внешнего `withOnCastFail`). Благодаря этому необработанный срыв, например `parry`, помечается как `prevented` и вызывает `onAfterCastPrevented` у цели; ошибки, восстановленные через `onCastFail` (например, `aimedShot`), маркер не получают.

### 3.3. Порядок хуков в `BaseAction.handleCastError`

При ошибке каста через `CastError`:

1. начисляется опыт из `result.reason` и результат пишется в лог (`ctx.game.recordOrderResult(result)`);
2. `ctx.initiator.affects.onAfterCastFailed(ctx, result)`;
3. если `error.prevented && error.preventedBy === ctx`, то `result.target.affects.onAfterCastPrevented(ctx, result)`.

Оба хука получают один и тот же `DeepReadonly<FailArgs>`.

### 3.4. Пайплайн `EffectService`

Файл: `server/arena/EffectService.ts`

| Метод | Изменения относительно master |
| ----- | ----------------------------- |
| `damage(ctx)` | `onDamageDealt(ctx, true)`; перед вычитанием HP в `applyDamage` вызывается `ctx.target.affects.onBeforeTakeDamage(ctx)` |
| `rawDamage(ctx)` | проходит `onBeforeTakeDamage`, `onDamageReceived` и `onDamageDealt(ctx, false)`; по-прежнему не вызывает `onBeforeDamageDeal`/`onBeforeDamageRecieve` |
| `rawHeal(ctx)` (новый) | `ctx.status.effect = floatNumber(max(min(effect, base.hp - hp), 0))`, затем `applyHeal(target, effect)` с обычным обновлением HP/alive; **не** вызывает affect-хуки (`onBeforeHealDeal`, `onCastFail`, `onAfterCast`) и failure-обработку; возвращает фактически вылеченное значение |

### 3.5. `actionType: 'parry'` и лог

- В `ActionType` (`shared/actions/index.ts`, `server/arena/Constuructors/types.ts`) добавляется `'parry'`.
- `parry.onBeforeDamageRecieve` при успешном парировании выставляет `result.actionType = 'parry'` в успешном результате, который бросается через `CastError`.
- `hasReasonActionType`/`getFailReasons` принимают `DeepReadonly<FailArgs['reason']>` и корректно работают как с одиночным результатом, так и с массивом/строкой.
- `formatCause` форматирует `parry` как действие-умение (как `dodge`/`skill`); `heal` без начисленного опыта выводится без блока опыта (`formatExp` возвращает пустую строку, если `exp` пуст/0).

### 3.6. Порядок стадий в `config.stages`

Файл: `server/arena/config.ts`

- `'concussion'` добавляется **после** `'dispel'` и `'exorcism'` (сразу после `'exorcism'`, перед `'anathema'`). Пока стадия `concussion` идёт после очищения, штраф к `magic.attack` не влияет на расчёт шанса/силы `dispel` и `exorcism` (а также ранних `silence`/`magicDefense` — их стадии тоже раньше). Если `dispel`/`exorcism` сняли `long-effect` контузии, стадия `concussion` его уже не перекастывает, и штраф в этом раунде не применяется; если не сняли — стадия перекастывает штраф после сброса характеристик в начале раунда (см. п. 4.3).
- `'shieldBash'` добавляется перед `'lightShield'` в блоке боевых умений.
- `'bloodthirst'` добавляется перед `'attack'` (селф-бафф должен действовать на атаки того же раунда).

### 3.7. Статистика `sweepingBlow`

`server/arena/passiveSkills/sweepingBlow.ts` выставляет `this.effectType = EffectType.Physical`, чтобы вторичный урон от пассивки учитывался как физический в статистике боя и рейтинге (лог/снапшоты обновляются).

---

## 4. Эффект «Контузия» (`concussion`)

Файл: `server/arena/effects/concussion.ts` (`class Concussion extends LongMagic`).

### 4.1. Метаданные

- `name: 'concussion'`, `displayName: 'Контузия'`.
- `desc`: снижает физическую и магическую атаку цели на 2 раунда, включая текущий.
- `cost: 0`, `costType: 'mp'`, `baseExp: 0`, `lvl: 0`, `orderType: OrderType.Enemy`, `aoeType: 'target'`, `magType: 'bad'`, `chance: [100]`, `effect: []`, `profList: []`.
- Это не изучаемая способность: у `cast` нет проверок маны, шанса, ранга и `proc`.

### 4.2. Механика

- `cast(initiator, target, game, options)` создаёт контекст с `duration: options?.duration ?? 2`, выставляет `ctx.status.effect = ctx.value ?? 0`, вызывает `run(ctx)` и пишет результат каста в лог (`game.recordOrderResult(this.getSuccessResult(ctx))`).
- `run(ctx)` накладывает на цель `stats.mul('phys.attack', 1 - value / 100)` и `stats.mul('magic.attack', 1 - value / 100)`.
- Эффект хранится как `long-effect` с `duration: 2`:
  - при наложении `weightyArgument` сразу вызывает `onCast` нового аффекта, чтобы штраф действовал в текущем раунде;
  - в начале следующего раунда после сброса характеристик стадия `concussion` (в `config.stages` она идёт после `dispel`/`exorcism`) через `PlayerAffects.onCast(game, 'concussion')` перекастовывает эффект с оставшейся длительностью, `proc` и `value`. Если очищение сняло `long-effect` контузии, стадия его уже не перекастывает, и штраф в этом раунде не применяется; если не сняло — стадия перекастывает штраф;
  - `refresh()` уменьшает `duration` и по истечении удаляет `long-effect` (характеристики уже сброшены к базовым).
- Несколько экземпляров `concussion` складываются мультипликативно (например, два по 10% дают `0.9 × 0.9 = 0.81` от базы); при этом `weightyArgument` не накладывает новый `concussion`, пока на цели уже есть действующий.
- В лог каждое применение пишется отдельным результатом действия `concussion` с сообщением «Контузия: <цель>».

### 4.3. Снятие очищением

`dispel` снимает все `long-effect` магии (`action instanceof Magic`), `exorcism` — все `long-effect` с `magType === 'bad'`; `concussion` подпадает под оба условия как обычная магическая длительность (`LongMagic`, `magType: 'bad'`). `anathema` снимает только положительные (`magType === 'good'`) `long-effect` и контузию не трогает. Флаг `isCleansable` не нужен: стадия `concussion` в `config.stages` идёт после `dispel`/`exorcism`, поэтому при снятии очищением `long-effect` не перекастывается и штраф в этом раунде не применяется (см. §9 п.1).

---

## 5. Активное умение «Удар щитом» (`shieldBash`)

Файл: `server/arena/skills/shieldBash.ts` (`class ShieldBash extends Skill`).

### 5.1. Метаданные

| Поле | Значение |
| ---- | -------- |
| `name` / `displayName` | `shieldBash` / «Удар щитом» |
| `branches` | `['guardian']` |
| `profList` | `{ w: 1 }` |
| `bonusCost` | `[10, 20, 30]` |
| `orderType` / `aoeType` | `OrderType.Enemy` / `'target'` |
| `cost` / `costType` | `[10, 12, 14]` / `'en'` |
| `proc` | `25` |
| `chance` | `[50, 65, 75]` |
| `effect` | `[1, 1, 1]` (признак активности оглушения; урона нет) |
| `baseExp` | `0` |

### 5.2. Требование и механика

- `fitsCheck` после базовых проверок требует экипированный щит в слоте `offHand` (`ctx.initiator.offHand.isOfType(['shield'])`), иначе бросает `CastError('NO_SHIELD')` до списания энергии и броска шанса.
- При успешном касте `run` накладывает на цель `effect` с `action: stun.name` (`'stun'` — ключ действия, по которому `stun.onBeforeAction` находит эффекты через `getEffectsByAction(this.name)`); `onBeforeAction` проксирует `stun.onBeforeAction`.
- Пока `stun` активен, любые последующие действия цели в этом раунде срываются через `CastError` (стандартная механика `stun`); эффект `'effect'` снимается `refresh()` в конце раунда.
- Урон отсутствует; при провале шанса энергия уже списана, оглушение не накладывается (результат `SKILL_FAIL`).

---

## 6. Активное умение «Кровожадность» (`bloodthirst`)

Файл: `server/arena/skills/bloodthirst.ts` (`class Bloodthirst extends Skill`).

### 6.1. Метаданные

| Поле | Значение |
| ---- | -------- |
| `name` / `displayName` | `bloodthirst` / «Кровожадность» |
| `branches` | `['berserker']` |
| `profList` | `{ w: 1 }` |
| `bonusCost` | `[10, 20, 30]` |
| `orderType` / `aoeType` | `OrderType.Self` / `'target'` (цель — сам инициатор) |
| `cost` / `costType` | `[10, 12, 14]` / `'en'` |
| `proc` | `25` |
| `chance` | `[75, 85, 95]` |
| `effect` | `[10, 20, 25]` — процент вампиризма |
| `baseExp` | `0` |

### 6.2. Механика

- `run(ctx)` удаляет прежний эффект `bloodthirst` с персонажа (`removeEffectsByAction`) и добавляет новый `'effect'` на текущий раунд с `value = this.getEffect(initiator)` (10/20/25%) и обработчиком `onDamageDealt`.
- `onDamageDealt(ctx, affect, direct)` срабатывает только при:
  - `direct === true` (прямой удар через `EffectService.damage`, но не `rawDamage`);
  - `ctx.action.actionType === 'phys'`;
  - `ctx.target !== ctx.initiator` (самоудар не лечит).
- База лечения — только фактически снятое положительное HP цели: `base = max(0, max(0, hpBefore) − max(0, hpAfter))`, где `hpBefore = hpAfter + ctx.status.effect`. Урон, ушедший ниже 0 HP, лечения не увеличивает.
- Лечение = `base * (value / 100)`, применяется через `EffectService.rawHeal` (без хуков и с ограничением до `base.hp`); если фактически вылечено `<= 0`, запись не добавляется.
- Фактическое лечение добавляется в результаты действия отдельной записью (`actionType: 'heal'`, `initiator === target` — инициатор, `expArr: []`, без опыта); `heal`-запись учитывается в статистике/логе восстановления.
- `bloodthirstHeal` — вспомогательный `BaseAction` только для формирования/логирования успешного результата лечения; напрямую не кастуется.

---

## 7. Пассивный талант «Веский аргумент» (`weightyArgument`)

Файл: `server/arena/passiveSkills/weightyArgument.ts` (`class WeightyArgument extends PassiveSkillConstructor`).

### 7.1. Метаданные

| Поле | Значение |
| ---- | -------- |
| `name` / `displayName` | `weightyArgument` / «Веский аргумент» |
| `branches` | `['guardian']` |
| `profList` | `{ w: 1 }` |
| `bonusCost` | `[10, 20, 30]` |
| `chance` | `[10, 15, 20]` |
| `effect` | `[10, 20, 25]` — процент снижения атаки от Контузии |
| `weaponTypes` | `['stun']` |
| `actionTypes` | `['phys']` |

### 7.2. Механика

- `run(ctx)` вешает на инициатора пассивку с хуком `onDamageDealt`.
- В `onDamageDealt(ctx, affect, direct)`:
  1. если на цели уже есть действующий `concussion` (`getEffectsByAction(concussion.name).length > 0`) — выход (повторное наложение запрещено);
  2. `canTrigger(ctx)` проверяет тип действия (`phys`), тип оружия (`stun`), шанс и прочие общие условия пассивки;
  3. `value = this.getEffect(ctx)` (10/20/25% по рангу);
  4. на цель добавляется `long-effect` `concussion` с `duration: 2`, `value`, `initiator` и `onCast` (перекаст `concussion` с сохранёнными длительностью, `proc` и `value`);
  5. сразу вызывается `onCast` нового эффекта, чтобы снижение действовало уже в текущем раунде; результат пассивки добавляется в контекст через `ctx.addAffect`.
- Триггер срабатывает и на прямой удар (`damage`), и на сырой физический урон (`rawDamage`), а также на успешное попадание с нулевым уроном; важно лишь, чтобы действие было физическим и оружие было дробящим (`stun`).

---

## 8. Пассивный талант «Контрудар» (`riposte`)

Файл: `server/arena/passiveSkills/riposte.ts` (`class Riposte extends PassiveSkillConstructor`).

### 8.1. Метаданные

| Поле | Значение |
| ---- | -------- |
| `name` / `displayName` | `riposte` / `🛡️ Контрудар` |
| `branches` | `['duelist']` |
| `profList` | `{ w: 1 }` |
| `bonusCost` | `[10, 20, 30]` |
| `chance` | `[100, 100, 100]` |
| `effect` | `[20, 40, 60]` — сила контратаки в `proc`% |

### 8.2. Механика

- `run(ctx)` вешает на инициатора пассивку с хуками `onBeforeAction` и `onAfterCastPrevented`.
- `onAfterCastPrevented(ctx, affect, result)`:
  1. срабатывает только если причина срыва — парирование: `hasReasonActionType(result.reason, 'parry')`; для `dodge`, `shieldBlock` и других причин — выход;
  2. `defender = affect.initiator` (владелец пассивки), `attacker = ctx.initiator`; при совпадении — выход;
  3. ранг `defender.getPassiveSkillLevel('riposte')` определяет `effect = [20, 40, 60][rank - 1]`; при отсутствующем ранге — выход;
  4. немедленно совершается полноценный каст `attack.cast(defender, attacker, game, { proc: effect / 100, tags: ['riposte'] })`.
- Контратака не расходует `player.proc` и другие заказы, не требует отдельных ресурсов и не меняет контекст внешней атаки (используется новый контекст каста).
- `onBeforeAction(ctx, affect)` только добавляет в лог запись об контратаке для контекста с тегом `'riposte'` (`ctx.tags.includes('riposte')`), однократно (проверка по уже имеющемуся в `ctx.status.affects` результату с `action === displayName`); на обычных атаках ничего не делает.
- Не срабатывает, если парирование было отменено/восстановлено через `onCastFail` (маркер `prevented` не выставляется или ошибка обработана) и при срыве, не связанном с `parry`.

---

## 9. Открытые вопросы

1. **Снятие «Контузии» очищением — решено (по ревью):** «Контузия» — обычный отрицательный длительный магический эффект (`LongMagic`, `magType: 'bad'`), очищается `dispel`/`exorcism` как остальные длительные магии; `isCleansable` удалён. Стадия `concussion` в `config.stages` идёт после `dispel`/`exorcism`, поэтому штраф к `magic.attack` не влияет на их шанс/силу, а снятая очищением контузия в этом раунде не переприменяется.
2. **Лог контратаки:** достаточно ли добавления отдельной записи через тег `'riposte'` в `onBeforeAction` или нужен иной формат (например, запись только в логе инициатора атаки)? Текущее поведение соответствует тестам/снапшотам #646.

---

## 10. Изменения по слоям

### 10.1. Server

- Новые файлы: `server/arena/skills/shieldBash.ts`, `server/arena/skills/bloodthirst.ts`, `server/arena/passiveSkills/weightyArgument.ts`, `server/arena/passiveSkills/riposte.ts`, `server/arena/effects/concussion.ts` и экспорты в `skills/index.ts`, `passiveSkills/index.ts`, `effects/index.ts`.
- Контекст и инфраструктура: `Constuructors/BaseActionContext.ts` (`value`/`tags`), `Constuructors/interfaces/Affect.ts` (новые хуки), `Constuructors/BaseAction.ts` (`onAfterCastFailed`/`onAfterCastPrevented`), `PlayersService/PlayerAffects.ts` (`receiverCheck`, `prevented`), `errors/CastError.ts`.
- `server/arena/EffectService.ts`: `rawDamage`/`damage` (`direct`), `onBeforeTakeDamage`, `rawHeal`.
- `server/arena/config.ts`: стадии `concussion` (после `exorcism`, перед `anathema`), `shieldBash` (перед `lightShield`), `bloodthirst` (перед `attack`).
- `server/arena/skills/parry.ts`: `actionType: 'parry'` в результате успешного парирования.
- `server/arena/passiveSkills/sweepingBlow.ts`: `effectType: EffectType.Physical`.
- `server/arena/Constuructors/utils/index.ts`: `getFailReasons`/`hasReasonActionType` для `DeepReadonly<FailArgs['reason']>`.
- `server/arena/LogService/utils/format-cause.ts`, `format-exp.ts`: форматирование `parry` и `heal` без опыта.
- Тесты: `skills/shieldBash.test.ts`, `skills/bloodthirst.test.ts`, `passiveSkills/weightyArgument.test.ts`, `passiveSkills/riposte.test.ts`, `effects/concussion.test.ts`, `EffectService.test.ts`, обновления `AbilityTreeService.test.ts` и снапшотов `sweepingBlow`.

### 10.2. Shared

- `shared/actions/index.ts` и `server/arena/Constuructors/types.ts`: `ActionType` дополняется `'parry'`.
- `shared/shared/index.ts`: глобальный тип `DeepReadonly<T>`.

### 10.3. Документация

- В PR реализации #646: `docs/agents/warrior-archer-skills.md`, `docs/agents/effects-system.md`, `docs/specs/action-context-options-spec.md`.
- Этот docs-PR: новая спецификация `docs/specs/warrior-skills-v2-spec.md` и ссылка в `AGENTS.md`; производится до апрува и мержа #646.

### 10.4. Changelog

В PR реализации #646 добавлены фрагменты `changelog.d/2026-12-27-warrior-new-skills-v2.md` и `changelog.d/2026-12-28-sweeping-blow-damage.md` (разделы `### Новое`, `### Баланс` / `### Серверная часть`). Этот docs-PR changelog-фрагмент не требует.

---

## 11. Критерии приёмки

- [ ] `BaseActionContextOptions` содержит `value` и `tags`; они наследуются клоном, явный `undefined` сбрасывает к дефолту, `tags` копируются массивом и не логируются.
- [ ] `shieldBash`: требует щит в `offHand` (`NO_SHIELD` до расхода энергии и броска), не наносит урона, оглушает цель до конца раунда, энергия тратится и при подходящем шансе, и при провале шанса; стадия идёт до `lightShield`.
- [ ] `bloodthirst`: селф-бафф на раунд; лечит только от прямого физического урона (`direct === true`), не от `rawDamage`, не от самоудара и не от урона ниже 0 HP; лечение ограничено `base.hp`; запись лечения без опыта.
- [ ] `weightyArgument`: пассивка `guardian` (`stun`/`phys`) с шансом 10/15/20% накладывает `concussion` на 2 раунда со снижением 10/20/25%; не накладывает повторно, пока на цели есть действующий `concussion`; срабатывает на прямой удар, `rawDamage` и нулевой урон.
- [ ] `concussion`: обычный отрицательный длительный магический эффект (`effects/concussion.ts`, `LongMagic`, `magType: 'bad'`); стадия после `dispel`/`exorcism` (перед `anathema`), штраф к `phys.attack` и `magic.attack` действует текущий и следующий раунд, складывается мультипликативно; очищение `dispel`/`exorcism` снимает `long-effect` и снятый штраф в этом раунде не переприменяется; `isCleansable` отсутствует.
- [ ] `riposte`: срабатывает только на `parry`, кастует `attack` на 20/40/60% `proc` с тегом `'riposte'`, не меняет `player.proc`, не срабатывает на `dodge`/другую защиту и при отменённом парировании; в логе есть отдельная запись контратаки.
- [ ] Вторичный урон `sweepingBlow` учитывается как физический в статистике боя и рейтинге.
- [ ] Тесты, `bun run types`/typecheck и `biome` зелёные; снапшоты обновлены; документация (`docs/agents/*`, `docs/specs/action-context-options-spec.md`) синхронизирована с механиками.
