# Спецификация: Сокращение веток Воина и Лучника (2 активных умения + 1 пассивка)

- **Статус:** Draft (на ревью)
- **Затрагиваемые слои:** `shared`, `server`, `client`, `docs`
- **Связанные документы:** [`docs/agents/warrior-archer-skills.md`](../agents/warrior-archer-skills.md)

---

## 1. Проблема и цели

Сейчас каждая физическая ветка содержит **3 активных умения и 2 пассивных таланта**, а гибридные способности (одно умение в нескольких ветках) ломают этот счёт ещё сильнее:

| Ветка | Активных | Пассивок |
|---|---|---|
| 🛡️ Оплот (`guardian`) | `shieldBlock`, `help`, `shieldBash` | `weightyArgument`, `unyielding` |
| 🪓 Ярость (`berserker`) | `berserk`, `bloodthirst`, `shakeUp` | `sweepingBlow`, `desperateFury` |
| 🗡️ Дуэлянт (`duelist`) | `parry`, `disarm`, `vitalStrike` | `lacerate`, `riposte` |
| 🎯 Снайпер (`marksman`) | `aimedShot`, `piercingShot`, `cripplingShot` | `eagleEye`, `huntersMark`, **`ricochet`** |
| 🏹 Шквал (`barrage`) | `doubleShot`, `fireArrow`, `poisonArrow` | `ricochet`, `momentum` |
| 🏃 Следопыт (`scout`) | `dodge`, `step`, **`help`**, **`disarm`** | `survivalInstinct`, `fieldMedic`, **`huntersMark`** |

Много механик дублируют друг друга:

- `fireArrow` / `poisonArrow` — полные клоны (разный только элемент);
- `cripplingShot` дублирует «игнор увёртки» от `aimedShot` и «снос защиты» от `piercingShot`;
- `shakeUp` и `weightyArgument` оба накладывают «Контузию»;
- `ricochet` дублирует мультиудар `doubleShot`;
- `unyielding`, `desperateFury`, `survivalInstinct` — три однотипных low-HP-триггера.

**Цели:**

1. Свести каждую ветку к **2 активным умениям + 1 пассивке**.
2. Удалить гибридные способности (ветка = одна принадлежность у способности).
3. Удалить перечисленные в разделе 4 способности с повторяющимися/скучными механиками.
4. Сохранить `lacerate` и `eagleEye` как **оружейные пассивки** без привязки к ветке (вместо скучного mastery).
5. Сохранить эффект `poison` в движке боя (несмотря на удаление `poisonArrow`).

---

## 2. Текущее состояние и объём

`character.skills` и `character.passiveSkills` — свободные `Record<string, number>`, поэтому удаление способности безопасно на уровне схемы (осиротевшие ключи инертны, см. раздел 8.5).

**Статус на `main` (HEAD) среди целевых способностей:**

- Реализованы: `shieldBlock`, `berserk`, `parry`, `disarm`, `aimedShot`, `piercingShot`, `doubleShot`, `fireArrow`, `dodge`, `step`, `sweepingBlow`, `huntersMark`, `momentum`, `fieldMedic`, `lacerate`, `eagleEye`.
- Отсутствуют на `main`: `shieldBash`, `riposte` (есть в ветке `origin/feat-subclasses`), `bloodthirst`, `weightyArgument` (только в документации/планах).
- Сейчас ветками в коде отмечены: `help [guardian, scout]`, `disarm [duelist, scout]`, `ricochet [barrage, marksman]`, `huntersMark [marksman, scout]`; `sweepingBlow` и `lacerate` без ветки.

**Объём этой спеки:** удаление/переносы существующих в коде способностей, чистка гибридов, обновление метаданных веток, тестов и документации. Реализация/перенос запланированных `shieldBash`, `bloodthirst`, `weightyArgument`, `riposte` в этот PR **не входит** — спека фиксирует целевой состав веток, а эти способности придут своими PR и должны соответствовать таблицам раздела 3. Полная переработка оружейного мастерства (автопрогресс вместо покупки — см. TODO в `docs/agents/warrior-archer-skills.md`) также вне рамок.

---

## 3. Целевой каталог веток

### 3.1. Воин (`w`)

| Ветка | Активные (2) | Пассивка (1) |
|---|---|---|
| 🛡️ Оплот (`guardian`) | `shieldBlock`, `shieldBash` | `weightyArgument` |
| 🪓 Ярость (`berserker`) | `berserk`, `bloodthirst` | `sweepingBlow` |
| 🗡️ Дуэлянт (`duelist`) | `parry`, `disarm` | `riposte` |

### 3.2. Лучник (`l`)

| Ветка | Активные (2) | Пассивка (1) |
|---|---|---|
| 🎯 Снайпер (`marksman`) | `aimedShot`, `piercingShot` | `huntersMark` |
| 🏹 Шквал (`barrage`) | `doubleShot`, `fireArrow` | `momentum` |
| 🏃 Следопыт (`scout`) | `dodge`, `step` | `fieldMedic` |

### 3.3. Оружейные пассивки (без ветки)

| Способность | Оружие | Назначение |
|---|---|---|
| 🎯 Орлиный глаз (`eagleEye`) | `range` | Снижает шанс промаха (`miss`) при стрельбе из лука/арбалета. Замена скучному `rangeWeapon` mastery. |
| 🩸 Рассечение (`lacerate`) | `cut`, `thrust` | Шанс наложить `bleeding` при физической атаке режущим/колющим оружием. |

Обе способности не принадлежат ни одной ветке (`branches` не задан/пуст), физически размещаются в `server/arena/weaponMastery/` и скрыты из каталога покупки (`hiddenFromCatalog`, см. раздел 6).

---

## 4. Удаляемые способности

Итого удаляется **9 способностей: 5 активных и 4 пассивных**. `eagleEye` и `lacerate` в список удаления не входят (переводятся в оружейные пассивки, раздел 6).

| Id | Тип | Статус на `main` | Причина удаления |
|---|---|---|---|
| `help` (Спасение) | Активное | В коде | Перегруженная механика перенаправления (цепочки/циклы, снимки `affects`, `rawDamage`-исключения), гибрид `guardian`+`scout`; Следопыту (низкий HP) перенаправлять удары на себя нелогично. |
| `shakeUp` (Встряска) | Активное | Только док/план | Второй источник той же «Контузии», что и `weightyArgument`; сама не наносит урона. |
| `vitalStrike` (Точный выпад) | Активное | Только `feat-subclasses`/док | Узкое условие (только против активной защиты), шанс 10–25%, сложная логика `onCastFail`/`withOnCastFail` — низкая отдача. |
| `cripplingShot` (Выстрел в колено) | Активное | В коде | Дублирует «игнор увёртки» (`aimedShot`) и «снос защиты» (`piercingShot`); тяжёлое переприменение long-effect. |
| `poisonArrow` (Отравленная стрела) | Активное | В коде | Почти полный клон `fireArrow`; сам эффект `poison` сохраняется (раздел 7). |
| `unyielding` (Несокрушимость) | Пассивка | Только `feat-subclasses`/док | Однотипный low-HP-триггер (−% урона ниже 30% HP). |
| `desperateFury` (Отчаянная ярость) | Пассивка | Только док/план | Однотипный low-HP-триггер (+% урона ниже 30% HP), дублирует идею `berserk`. |
| `survivalInstinct` (Инстинкт выживания) | Пассивка | В коде | Дублирует активную `dodge` + тот же low-HP-триггер. |
| `ricochet` (Рикошет) | Пассивка | В коде | Дублирует мультиудар `doubleShot`; гибрид `barrage`+`marksman`. |

**Не удаляются:**

- `eagleEye` — переводится в оружейные пассивки (раздел 6).
- `lacerate` — переводится в оружейные пассивки (раздел 6).
- `huntersMark` — остаётся единственной пассивкой `marksman` (убрать привязку `scout`).
- Эффекты `poison` и `burning` — остаются в движке.

---

## 5. Отказ от гибридных способностей

| Способность | Было `branches` | Стало |
|---|---|---|
| `help` | `['guardian', 'scout']` | удалена |
| `disarm` | `['duelist', 'scout']` | `['duelist']` |
| `huntersMark` | `['marksman', 'scout']` | `['marksman']` |
| `ricochet` | `['barrage', 'marksman']` | удалена |

Правила:

- У каждой способности — не более одной ветки. Единственный источник привязки — массив `branches`: для ветвевой способности это ровно один элемент (`branches: ['guardian']`), для оружейной пассивки массив не задан/пуст.
- **Единое поле `branch` удаляется везде без обратной совместимости.** Не оставляем алиас и не делаем фолбэк `branches ?? (branch ? [branch] : [])`:
  - убрать `branch?: BranchKey` и нормализацию из `server/arena/Constuructors/SkillConstructor.ts` и `PassiveSkillConstructor.ts`;
  - убрать `branch` из shared-типов (`shared/actions/index.ts`, `shared/actions/branches.ts`);
  - убрать `branch` из сериализации (`SkillService.toObject`, `PassiveSkillService.toObject`);
  - во всех определениях навыков/пассивок убрать строку `branch: ...`, оставив только `branches: ['...']`;
  - хелперы `isInBranch`, `getAbilityBranches`, `hasSelectedBranchForProf` читают только `branches`.
- Клиент переводится на `branches` синхронно с сервером (контракт меняется сразу, без периода совместимости).
- У способности не более одной ветки: `branches` либо пуст (способность без ветки), либо содержит ровно одну ветку. Гибриды (несколько веток) не допускаются.
- Понятие «гибридных способностей» убирается из документации (секция 5.3 `warrior-archer-skills.md`) и из `shared/actions/branches.ts` (описания веток).
- `MAX_BRANCHES = 2` (выбор до двух веток персонажем) **не меняется** — это отдельная механика.
- В клиенте удалить отображение гибрида в `AbilityCard.svelte` (рендер бейджа для способности с несколькими ветками) — оно больше не нужно.

---

## 6. Оружейные пассивки: `eagleEye` и `lacerate`

Обе способности переносятся в `server/arena/weaponMastery/` и добавляются в `hiddenFromCatalog` (`server/arena/PassiveSkillService.ts`), т.е. скрываются из списков каталога (`GET /passiveSkill`), а также из `getPassiveSkillListByClass`/дерева способностей (`AbilityTreeService`), но остаются доступны по прямому id — как существующие weapon mastery сейчас. Выдача и отображение описаны в разделе 6.3.

### 6.1. `eagleEye`

- **Механика не меняется:** `CounterEvasionSkill`, `weaponTypes: ['range']`, `affectedActionTypes: ['miss']`, `chance: [60, 75, 90]`, снижает вероятность промаха.
- Убрать привязку к ветке полностью: `branches` не задаётся (`branch` уже удалён, см. раздел 5).
- `profList: { l: 1 }` и `bonusCost: [10, 20, 30]` сохраняются: прямой `POST /passiveSkill/eagleEye` продолжает работать до внедрения автопрогресса оружейного мастерства.
- Скрывается из каталога покупки (`hiddenFromCatalog`).
- Концептуально заменяет `rangeWeapon` mastery; сами legacy-записи `*Weapon` в этом PR не удаляются (их переработка — по существующему TODO).
- Дальнейшее «оживление» механики (криты/фокус и т.п.) — отдельная задача, сейчас оставляем простое снижение шанса промаха.

### 6.2. `lacerate`

- **Механика сохраняется:** `weaponTypes` по доке приводятся к `['cut', 'thrust']` (сейчас в коде только `['cut']`), `actionTypes: ['phys']`, `chance: [15, 20, 30]`, `effect: [100, 100, 100]`, `bonusCost: []`, накладывает `bleeding` (эффект сохраняется).
- Ветки нет (`branches` не задаётся; в документации убрать привязку `duelist`).
- Не покупается за бонусы (`bonusCost: []`); выдаётся монстрам как раньше. В перспективе встраивается в автопрогресс оружейных пассивок.

### 6.3. Выдача и отображение (неизучаемые оружейные пассивки)

`eagleEye` и `lacerate` не изучаются в UI как ветвевые умения и не должны попадать в дерево способностей:

| Аспект | `eagleEye` | `lacerate` |
|---|---|---|
| Каталог `GET /passiveSkill` | Скрыт (`hiddenFromCatalog`) | Скрыт (`hiddenFromCatalog`) |
| Дерево (`AbilityTreeService`) | Не попадает: `getPassiveSkillList()` отсекает по `hiddenFromCatalog`, а `getPassiveSkillListByClass` требует `bonusCost.length > 0 && classList[prof] > 0` | Не попадает по тем же причинам (плюс `bonusCost: []`) |
| Выдача | Прямой `POST /passiveSkill/eagleEye` сохраняет прежнее поведение (`profList: { l: 1 }`, `bonusCost: [10, 20, 30]`, без требования ветки); будущий автопрогресс за использование оружия — существующий TODO | `bonusCost: []` — покупка недоступна; ранги выдаются монстрам (`MonsterService/monsters/alpha.ts` — 3, `wolf.ts` — 1); игрокам — в будущем по автопрогрессу оружия (TODO) |
| Сохранённые уровни в `character.passiveSkills` | Продолжают работать в бою | Продолжают работать в бою |
| Отображение в UI | В каталоге/дереве не показывается; информационный раздел «постоянные эффекты» — существующий TODO вне рамок PR | Аналогично |

Инвариант: `eagleEye`/`lacerate` не возвращаются `getPassiveSkillListByClass` (иначе появятся в дереве без цены/ранга); при этом прямой доступ по id и боевые эффекты для сохранённых уровней не ломаются.

---

## 7. Эффекты `poison` и `burning`

- `server/arena/effects/poison.ts` и `server/arena/effects/burning.ts` **не удаляются**.
- В `server/arena/config.ts` остаются стадии `'burning'` (у `fireArrow`) и `'poison'`.
- После удаления `poisonArrow` у эффекта `poison` не остаётся активного навыка-потребителя, но он сохраняется осознанно: под будущие подклассы/пассивки (например, `virulence` из `magic-passives-proposal.md`) и магические источники яда (`poisonBreath` и др.).
- `fireArrow` продолжает использовать `burning`.

---

## 8. Изменения по слоям

### 8.1. Server

**Удалить:**

- `server/arena/skills/help.ts` + `help.test.ts` + `__snapshots__`
- `server/arena/skills/cripplingShot.ts` + `cripplingShot.test.ts` + `__snapshots__`
- `server/arena/skills/poisonArrow.ts` + `poisonArrow.test.ts` + `__snapshots__`
- `server/arena/passiveSkills/survivalInstinct.ts` + `survivalInstinct.test.ts` + `__snapshots__`
- `server/arena/passiveSkills/ricochet.ts` + `ricochet.test.ts` + `__snapshots__`

**Перенести (не удалять):**

- `server/arena/passiveSkills/eagleEye.ts` (+тест/снапшот) → `server/arena/weaponMastery/`
- `server/arena/passiveSkills/lacerate.ts` (+тест/снапшот) → `server/arena/weaponMastery/`

**Экспорты:**

- `server/arena/skills/index.ts` — убрать `help`, `cripplingShot`, `poisonArrow`.
- `server/arena/passiveSkills/index.ts` — убрать `survivalInstinct`, `ricochet`; убрать `eagleEye`, `lacerate` (переезжают в `weaponMastery/index.ts`).
- `server/arena/weaponMastery/index.ts` — добавить `eagleEye`, `lacerate`.

**Боевой конфиг (`server/arena/config.ts`):**

- Убрать из `stages`: `'help'` (с комментарием), `'cripplingShot'`, `'poisonArrow'`.
- Оставить `'burning'`, `'poison'`.

**Сервисы/метаданные:**

- `server/arena/PassiveSkillService.ts` — добавить `'eagleEye'`, `'lacerate'` в `hiddenFromCatalog`.
- `server/arena/skills/disarm.ts` — `branches: ['duelist']` (убрать `branch`).
- `server/arena/passiveSkills/huntersMark.ts` — `branches: ['marksman']` (убрать `branch`).
- `server/arena/passiveSkills/sweepingBlow.ts` — сделать полноценной изучаемой ветвевой пассивкой: добавить `branches: ['berserker']`, `profList: { w: 1 }` (Воин с 1 уровня), `bonusCost: [10, 20, 30]` (3 ранга, как у остальных ветвевых пассивок). `chance`/`effect` и `weaponTypes: ['cut']` не меняются. Без `profList` и непустого `bonusCost` `getPassiveSkillListByClass` (`bonusCost.length > 0 && classList[prof] > 0`) не вернёт способность, и ветка `berserker` останется без пассивки в дереве.
- `eagleEye` и `lacerate` — ветки убрать полностью (`branches` не задаётся).
- Запланированные `shieldBash`, `bloodthirst`, `weightyArgument`, `riposte` (при их появлении) должны иметь `branches: ['guardian']`, `['berserker']`, `['guardian']`, `['duelist']` соответственно.

**Удаление `branch` (без обратной совместимости):**

- `server/arena/Constuructors/SkillConstructor.ts` — убрать `branch` из `SkillArgs`/класса и нормализацию `params.branches ?? (params.branch ? [params.branch] : [])`; оставить `this.branches = params.branches ?? []`.
- `server/arena/Constuructors/PassiveSkillConstructor.ts` — то же самое.
- `server/arena/SkillService.ts` — убрать `branch: skill.branch` из `toObject`.
- `server/arena/PassiveSkillService.ts` — убрать `branch: passiveSkill.branch` из `toObject`.
- Все определения в `server/arena/skills/*`, `server/arena/passiveSkills/*`, `server/arena/weaponMastery/*` — убрать `branch: ...`, оставить `branches: [...]` там, где ветка есть.
- `shared/actions/index.ts` — убрать `branch?: BranchKey` из типа способности; оставить только `branches`.
- `shared/actions/branches.ts` — убрать `branch` из `isInBranch`, `getAbilityBranches`, `hasSelectedBranchForProf` и их фолбэков; читать только `branches`.

**Тесты обновить:**

- `server/arena/PassiveSkillService.test.ts` — заменить `ricochet` в тестах гейтинга/каталога на выжившую ветвевую пассивку (`momentum`/`huntersMark`); проверить, что `eagleEye`/`lacerate` скрыты из каталога.
- `server/arena/actions/handsHeal.test.ts` — тест перехвата через `help` удалить/переписать (перехват `help` больше не существует).
- `server/arena/TowerService/TowerService.test.ts` — набор «help targeting» убрать/переписать.
- `server/arena/SkillService.test.ts` — удалить тест «hybrid through its first-class branch».
- `server/arena/AbilityTreeService.test.ts` — убрать/обновить тест про гибридные пассивки в нескольких ветках; убедиться, что дерево отдаёт по 2 актива + 1 пассивку на ветку (в частности, `sweepingBlow` есть в дереве `berserker`, а `eagleEye`/`lacerate` — нет).
- `server/arena/PassiveSkillService.test.ts` — дополнительно проверить: `getPassiveSkillListByClass(CharacterClass.Warrior)` содержит `sweepingBlow`; `eagleEye`/`lacerate` отсутствуют в каталоге; прямой `learnPassiveSkill` для `eagleEye` без выбранной ветки работает.
- Снапшоты списков/дерева — перегенерировать.

### 8.2. Shared (`shared/actions/*`)

Обновить описания веток в `shared/actions/branches.ts` (убрать удалённые механики/гибриды):

- `marksman`: «Прицельные выстрелы, пробитие брони и щитов и метка охотника»
- `barrage`: «Залпы стрел, стихийный огонь и боевой кураж»
- `scout`: «Ловкость, уклонение, подножка и полевая медицина»
- `duelist`: «Мастерское фехтование, парирование, обезоруживание и контрудар»
- `berserker`: «Сокрушительный урон, ярость, кливы и вампиризм»
- `guardian`: «Щиты, оглушение и контузия врага»

- `shared/actions/index.ts` — убрать поле `branch?: BranchKey`; единственное поле привязки — `branches?: BranchKey[]`.
- `shared/actions/branches.ts` — `isInBranch`, `getAbilityBranches`, `hasSelectedBranchForProf` работают только с `branches` (без ветки `branch` и без обратной совместимости).
- `MAX_BRANCHES = 2` и `getBranchesByProf` — без изменений.

### 8.3. Client

- Хардкода имён удалённых скиллов в `client/src` нет — списки приходят с сервера, ничего не ломается.
- Удалить в `AbilityCard.svelte` рендер бейджа гибрида для способностей с несколькими ветками — он больше не используется.
- `BranchPicker.svelte` и счётчик «Ветки (N/2)» не меняются (`MAX_BRANCHES = 2`).

### 8.4. Документация

В PR реализации обновить:

- `docs/agents/warrior-archer-skills.md` — удалить описания удалённых способностей, перевести `eagleEye`/`lacerate` в оружейные пассивки, обновить счёт «2 актива + 1 пассивка», убрать гибриды (секция 5.3), обновить таблицы веток/каталога, синхронизировать статусы (что уже в коде); все упоминания поля `branch` и массивов `branches` из >1 элемента привести к единому `branches`.
- `docs/agents/effects-system.md` — упоминания `eagleEye` (~214) и пример переприменения long-effect на `cripplingShot` (~274–292) заменить на `fireArrow`.
- `docs/specs/action-context-options-spec.md` — примеры с `poisonArrow` (~282, 330–343) заменить на `fireArrow`/`huntersMark`.
- `docs/agents/subclasses.md` — при необходимости поправить исторические упоминания (~80, 105).

### 8.5. Данные (миграция)

`character.skills`/`passiveSkills` — свободные словари, осиротевшие ключи инертны и безопасны. Для аккуратности рекомендуется добавить идемпотентную миграцию `server/migrations/<YYYYMMDD>_<NNN>_prune_removed_skills.ts` (запуск `bun run migrate`):

- для каждого персонажа удалить из `skills`/`passiveSkills` ключи удалённых id и при наличии изученного уровня вернуть потраченные бонусы в `resources.bonus` (сумма `bonusCost[0..level-1]`):

| Id | `bonusCost` для возврата |
|---|---|
| `help` | `[10, 20, 30, 40, 60, 80]` |
| `cripplingShot` | `[10, 20, 30]` |
| `poisonArrow` | `[10, 20, 30]` |
| `survivalInstinct` | `[10, 20, 30]` |
| `ricochet` | `[10, 20, 30, 40, 60, 80]` |
| `shakeUp`, `vitalStrike`, `unyielding`, `desperateFury` | `[10, 20, 30]` (если успели появиться в БД) |

- повторный запуск миграции безопасен (ключей уже нет).

---

## 9. План реализации и проверки

1. Удалить файлы способностей и их тесты/снапшоты; обновить `skills/index.ts`, `passiveSkills/index.ts`.
2. Убрать стадии `help`, `cripplingShot`, `poisonArrow` из `server/arena/config.ts`.
3. Перенести `eagleEye` и `lacerate` в `weaponMastery/`, добавить в `weaponMastery/index.ts` и `hiddenFromCatalog`; убрать ветки у `eagleEye`.
4. Удалить поле `branch` из конструкторов, shared-типов, сериализаторов и всех определений способностей; перевести хелперы и клиент только на `branches`. Обновить `branches` у `disarm`, `huntersMark`; `sweepingBlow` сделать изучаемой пассивкой `berserker` (`branches: ['berserker']`, `profList: { w: 1 }`, `bonusCost: [10, 20, 30]`); описания в `shared/actions/branches.ts`.
5. Обновить затронутые тесты (`PassiveSkillService.test.ts`, `SkillService.test.ts`, `AbilityTreeService.test.ts`, `handsHeal.test.ts`, `TowerService.test.ts`, снапшоты).
6. Добавить идемпотентную миграцию возврата бонусов/чистки удалённых id.
7. Обновить документацию (`docs/agents/*`, `docs/specs/*`).
8. В PR реализации добавить changelog-фрагмент `changelog.d/<YYYY-MM-DD>-warrior-archer-pruning.md` (разделы `### Баланс` / `### Интерфейс`).
9. Прогнать `bun test`, typecheck и `biome` по затронутым пакетам.

**Ключевые проверки:**

- `GET /skill`, `/skill/available`, `/branches/tree`, `GET /passiveSkill` не содержат удалённых id и гибридов; у каждой ветки ровно 2 активных + 1 пассивка (с учётом ещё не реализованных способностей — по мере их появления).
- `eagleEye` и `lacerate` отсутствуют в каталоге `GET /passiveSkill`, но доступны по прямому id.
- Бой идёт без удалённых стадий; `fireArrow` накладывает `burning`, `poison`-эффект и стадия `'poison'` в движке сохранены.
- Миграция идемпотентна: удаляет ключи и корректно возвращает бонусы.

---

## 10. Принятые решения и вне рамок

**Принятые решения:**

- `lacerate` и `eagleEye` — оружейные пассивки без ветки (в `weaponMastery/`), скрыты из каталога; механики на этом этапе не усложняются (`eagleEye` — снижение промаха; `lacerate` — `bleeding` по `cut`/`thrust`).
- `huntersMark` остаётся пассивкой `marksman`.
- `poison`/`burning` сохраняются, `poisonArrow` удаляется.
- Гибриды убираются полностью. Поле `branch` удаляется без обратной совместимости; единственный контракт привязки — `branches` (не более одного элемента; пустой/отсутствующий = без ветки).

**Вне рамок этого PR:**

- Реализация/перенос запланированных `shieldBash`, `bloodthirst`, `weightyArgument`, `riposte` (идут отдельными PR).
- Переработка системы оружейного мастерства (автопрогресс за использование оружия вместо покупки за бонусы) и удаление legacy `*Weapon` mastery.
- Редизайн `eagleEye` в более «весёлую» механику (криты/фокус и т.п.).
- Полный респек умений/веток.

---

## 11. Критерии приёмки

- [ ] Каждая ветка Воина и Лучника содержит ровно 2 активных умения и 1 пассивку.
- [ ] Удалены ровно 9 способностей из раздела 4 (5 активных + 4 пассивных: `help`, `shakeUp`, `vitalStrike`, `cripplingShot`, `poisonArrow`, `unyielding`, `desperateFury`, `survivalInstinct`, `ricochet`); `eagleEye` и `lacerate` не удалены, а сохранены как оружейные пассивки без ветки; их выдача/отображение соответствует разделу 6.3 (скрыты из каталога и дерева, прямой id/сохранённые уровни работают).
- [ ] `sweepingBlow` — изучаемая пассивка ветки `berserker` (`profList: { w: 1 }`, `bonusCost: [10, 20, 30]`, `branches: ['berserker']`), видна в `AbilityTreeService` у Воина.
- [ ] Гибридных способностей и множественных привязок к веткам не осталось: у каждой способности не более одной ветки.
- [ ] Поле `branch` удалено из конструкторов, shared-типов, сериализации, определений способностей и хелперов; везде используется только `branches`, без фолбэков совместимости.
- [ ] `poison`/`burning` и их стадии работают; `fireArrow` накладывает `burning`.
- [ ] Тесты, typecheck и линтер зелёные; снапшоты обновлены.
- [ ] Документация (агенты, спеки, `branches.ts`) синхронизирована с новым составом.
- [ ] Миграция возврата бонусов за удалённые умения идемпотентна.
