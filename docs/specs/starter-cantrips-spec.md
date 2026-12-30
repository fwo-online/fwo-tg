# Спецификация: Стартовые базовые заклинания для Мага и Жреца

> Статус: **Реализовано**  
> Связанные документы: [`docs/agents/magic-system.md`](../agents/magic-system.md), [`docs/specs/magic-branches-plan.md`](magic-branches-plan.md)

---

## 1. Проблема и цель

После внедрения веток специализаций (`#565`) из `server/data/profs.ts` были удалены стартовые заклинания `mag` для Мага (`m`) и Жреца (`p`). При этом новый персонаж создаётся с `bonus: 0`, `branches: []`, `str: 3` (базовый физический урон `(str - 3) / 10 = 0`) и посохом `staff`. В результате Маг и Жрец 1-го уровня заходят в Тренировку (и первые походы в Лес) без единого заклинания и не имеют рабочего способа наносить урон.

Выносить существующие заклинания 1-го круга (`magicArrow` из «Стихий» и `rockfall` из «Инквизиции») в базовые нежелательно:
- ветка **Стихии (`elements`)** и так содержит лишь 5 реализованных заклинаний (причём на 2-м и 4-м кругах заклинаний нет); без `magicArrow` на 1-м круге остаётся только гибридное DoT-заклинание `frostTouch`;
- ветка **Инквизиция (`inquisition`)** без `rockfall` теряет единственное заклинание прямого урона на кругах 1–3.

**Цель:** добавить два отдельных стартовых базовых заклинания (кантрипа) вне веток — по одному для Мага и Жреца, которые:
1. выдаются автоматически на **1-м ранге** при создании персонажа (и одноразовой миграцией для существующих персонажей);
2. не привязаны к веткам (`branches: []`), поэтому доступны для использования с 1-го боя и могут улучшаться до 3-го ранга в любой специализации класса (и до выбора первой ветки);
3. оставляют `magicArrow` в ветке `elements` и `rockfall` в ветке `inquisition` без потерь наполнения веток;
4. заметно уступают профильным атакующим заклинаниям веток на 2–3 рангах, чтобы не обесценивать специализацию.

---

## 2. Новые стартовые заклинания

Оба заклинания наследуются от `DmgMagic` (`server/arena/Constuructors/DmgMagicConstructor.ts`), относятся к 1-му кругу (`lvl: 1`, стоимость улучшения `10💡` за ранг, макс. ранг `3`), не привязаны к веткам (`branches: []`) и не требуют выбора специализации.

### 2.1. Параметры заклинаний

| Параметр | Маг (`m`) | Жрец (`p`) | Для сравнения: `magicArrow` / `rockfall` |
| --- | --- | --- | --- |
| `name` | `magicSpark` | `holySpark` | `magicArrow` / `rockfall` |
| `displayName` | `Магическая искра` | `Святая искра` | `Магическая стрела` / `Камнепад` |
| `desc` | `Выпускает базовый сгусток магии, наносящий небольшой урон цели.` | `Направляет базовый луч света, наносящий небольшой урон цели.` | — |
| `profList` | `['m']` | `['p']` | `['m']` / `['p']` |
| `branches` | `[]` | `[]` | `['elements']` / `['inquisition']` |
| `lvl` | `1` | `1` | `1` |
| `cost` / `costType` | `2` / `'mp'` | `2` / `'mp'` | `3` / `'mp'` |
| `orderType` / `aoeType` | `OrderType.Enemy` / `'target'` | `OrderType.Enemy` / `'target'` | `OrderType.Enemy` / `'target'` |
| `magType` | `'bad'` | `'bad'` | `'bad'` |
| `dmgType` | `EffectType.Clear` | `EffectType.Clear` | `EffectType.Clear` / `EffectType.Physical` |
| `chance` | `[90, 92, 94]` | `[90, 92, 94]` | `[92, 94, 95]` |
| `effect` | `['1d2', '1d3', '1d4']` | `['1d2', '1d3', '1d4']` | `['1d2', '1d2+1', '1d2+2']` |
| `baseExp` | `6` | `6` | `8` / `16` |

### 2.2. Обоснование баланса

- **1-й уровень (Тренировка vs Скелет 1 ур.):**
  - Статы: у Скелета ~`6.33 HP` (`con: 1`), `magic.defence: 2.4` (`wis: 2, int: 3`), `phys.attack: 2.2` (в бою атакует на `50%` силы). У Мага `8 HP`, `15 MP` (`regen.mp: 8.8`), `magic.attack: 9.2`; у Жреца `8 HP`, `12 MP` (`regen.mp: 9.2`), `magic.attack: 8.8`.
  - Фактический шанс попадания: `Magic.getChance` для `magType: 'bad'` умножает базовый шанс `90%` на `1 - exp(-magic.attack / magic.defence)` (`~0.978` у Мага и `~0.974` у Жреца) → **~88%** на первом касте (и `~98.5%` после одного промаха за счёт `pseudoRandomChance` / `failStreak`).
  - Урон при попадании на 1-м ранге (`1d2` с модификатором `1 + 0.004 * magic.attack`, без срезки физ. резистами): `~1.04–2.07` (в среднем `~1.55` за попадание).
  - Длительность боя и ресурсы: для снятия `6.33 HP` нужно **4–5 успешных попаданий**, то есть с учётом промахов в среднем **5–6 кастов** (за 5 кастов бой завершается в ~53–55% случаев, за 6 кастов — в ~89%, за 7 кастов — в ~98%). Мана не восстанавливается автоматически — для пополнения используется базовое действие `REGEN` (`regen.mp * proc`), а для защиты и отхила — базовые `DEF` / `HEAL` (пассивный `staticProtect` в текущей версии отключён). При цене `2 MP` стартового запаса без `REGEN` хватает на **7 кастов** Магу (`15 MP`) и **6 кастов** Жрецу (`12 MP`); если Жрецу потребуется 7-й каст (~11% случаев), достаточно частично вложить ход в `REGEN` (например, `25%` восстанавливает `2.3 MP`).
  - Урон 1-го ранга **намеренно не повышается выше `1d2`**: повышение урона сделало бы бесплатный кантрип вне веток сильнее профильных заклинаний 1-го круга (`magicArrow` и `rockfall` на 1-м ранге также имеют `1d2` при цене `3 MP`).
- **Прогрессия (ранги 2–3) vs заклинания веток:**
  - `magicSpark` / `holySpark`: среднее значение куба `1.5 → 2.0 → 2.5` (минимум остаётся `1`), шанс `90 → 92 → 94%`, `baseExp: 6`.
  - `magicArrow` (`elements`): `1.5 → 2.5 → 3.5` (минимум растёт `1 → 2 → 3`), шанс `92 → 94 → 95%`, `baseExp: 8`.
  - `rockfall` (`inquisition`): `1.5 → 2.5 → 3.5`, шанс `92 → 94 → 95%`, `baseExp: 16`.
  - `poisonBreath` (`darkness`): `2–4 → 3–5 → 4–6`, шанс `92 → 94 → 95%`, `baseExp: 12`.
  - Таким образом, стартовые искры дают рабочий инструмент урона на старте и базовую опцию для саппорт/контроль-билдов («Свет», «Опека», «Искажение»), но не конкурируют с профильными атакующими заклинаниями веток по урону, стабильности, шансу и опыту.

### 2.3. Лог боя и порядок стадий

- Сообщения в боевом логе (`customMessage`):
  - `magicSpark`: `**{initiator}** выпускает *Магическую искру* в **{target}**`
  - `holySpark`: `**{initiator}** направляет *Святую искру* на **{target}**`
- Файлы реализации: `server/arena/magics/magicSpark.ts`, `server/arena/magics/holySpark.ts`, реэкспорт в `server/arena/magics/index.ts`.
- Стадии раунда (`server/arena/config.ts`): оба ключа (`'magicSpark'`, `'holySpark'`) добавляются в общую стадию заклинаний прямого урона рядом с `'magicArrow'` и `'rockfall'`.

---

## 3. Стартовая выдача, улучшение и сброс магий

### 3.1. Создание персонажа (`server/data/profs.ts`, `server/server/character.ts`, `server/utils/testUtils.ts`)

- В `profsData` возвращается поле `mag` для магических классов:
  - `profsData.m.mag = { magicSpark: 1 }`
  - `profsData.p.mag = { holySpark: 1 }`
  - для Воина (`w`) и Лучника (`l`) `mag` не задаётся.
- При создании персонажа в `server/server/character.ts` и `TestUtils.createCharacter` объект `magics` передаётся через поверхностное клонирование `{ ...(profsData[prof].mag ?? {}) }`, чтобы исключить мутацию общего объекта-константы.

### 3.2. Изучение заклинаний вне веток (`server/arena/MagicService.ts`)

- В `MagicService.learnSpecificMagic` текущая проверка, запрещающая заклинания с пустым массивом `branches`, заменяется на единый вызов `BranchService.hasSelectedBranch(character, magic)` — аналогично `SkillService.learnSkill`, `PassiveSkillService.learnPassiveSkill` и `getAbilityState` в `@fwo/shared`.
- Проверка класса (`magic.profList.includes(character.prof)`), круга магии (`canLearnMagic`), лимита рангов (`MAX_MAGIC_LVL = 3`) и бонусов (`getLearnMagicCost`) сохраняется без изменений.
- Итог:
  - Маг может улучшать `magicSpark` (1 → 2 → 3) до выбора ветки и при любой выбранной ветке (`elements`, `darkness`, `arcana`), но не может изучать `holySpark`.
  - Жрец может улучшать `holySpark` (1 → 2 → 3) до выбора ветки и при любой выбранной ветке (`holy`, `protection`, `inquisition`), но не может изучать `magicSpark`.
  - Заклинания с непустым `branches` по-прежнему требуют наличия хотя бы одной своей ветки.

### 3.3. Сброс магий (`CharacterService.resetMagics`, `MagicService.resetMagics`)

- `CharacterService.resetMagics()` сбрасывает `this.charObj.magics` к стартовому набору класса `{ ...(profsData[this.prof].mag ?? {}) }` (вместо `{}`), чтобы персонаж после респека не оставался без стартового заклинания.
- `MagicService.resetMagics(character)` рассчитывает возврат бонусов только за ранги, изученные **сверх стартового ранга**:
  - `starterLvl = profsData[character.prof].mag?.[magicName] ?? 0`
  - `refundableLvls = Math.max(0, lvl - starterLvl)`
  - `totalRefundBonus += getLearnMagicCost(magic.lvl) * refundableLvls`
- Повторный вызов `resetMagics` возвращает `0` бонусов и сохраняет стартовый 1-й ранг (исключает фарм бесплатных бонусов).
- Массовый сброс способностей (`bun run reset-abilities`, `server/cli/resetAbilities.ts`) также сбрасывает `magics` к стартовому набору класса на основе `profsData[prof].mag` (`$switch` по `$prof`: Маг → `{ magicSpark: 1 }`, Жрец → `{ holySpark: 1 }`, остальные → `{}`) вместо `{}`, поэтому стартовый кантрип и инвариант бесплатного 1-го ранга сохраняются после массового сброса.

---

## 4. Дерево способностей и клиентский UI

### 4.1. Серверный контракт (`AbilityTreeService.getTree`)

В каждом элементе класса ответа `GET /branches/tree` (`Record<CharacterClass, ...>`) добавляется поле `baseAbilities: TreeAbility[]`:

```ts
{
  class: characterClass,
  baseAbilities: abilities
    .filter((ability) => getAbilityBranches(ability).length === 0)
    .map(decorate)
    .sort((a, b) => a.requiredLevel - b.requiredLevel),
  branches: getBranchesByProf(characterClass).map((branch) => ({
    ...branch,
    abilities: abilities
      .filter((ability) => isInBranch(ability, branch.id))
      .map(decorate)
      .sort((a, b) => a.requiredLevel - b.requiredLevel),
  })),
}
```

- В `baseAbilities` попадают классовые способности без привязки к ветке (в частности `magicSpark` для Мага, `holySpark` для Жреца, а также уже существующая вне веток пассивка `criticalStrike` для Лучника).
- Ветки `branches` сохраняют все свои заклинания без изменений (`magicArrow` остаётся в `elements`, `rockfall` — в `inquisition`).

### 4.2. Экран способностей (`client/src/routes/(app)/character/abilities/+page.svelte`)

- Если у выбранного класса `baseAbilities.length > 0`, рядом с тремя ветками отображается вкладка **«✨ Базовые»** (сетка `grid-cols-2` для 4 вкладок, чтобы названия веток не обрезались на мобильных экранах; для классов без `baseAbilities` остаётся `grid-cols-3`).
- Если у персонажа ещё не выбрана ни одна ветка, вкладка «✨ Базовые» открывается по умолчанию (если есть базовые способности); после выбора ветки по умолчанию открывается первая выбранная ветка.
- На вкладке «✨ Базовые» отображаются:
  - заголовок `✨ Базовые` и пояснение, что способности доступны для улучшения независимо от выбранной ветки;
  - для своего класса — статус `✓ Доступны без выбора ветки`, для чужого — `🔒 Недоступно для вашего класса`;
  - список карточек `<AbilityCard />` с возможностью улучшения за бонусы через `learnAbility`.

### 4.3. Экран магий (`client/src/routes/(app)/character/magics/+page.ts`, `+page.svelte`)

- В `+page.ts` дополнительно вычисляется `baseMagics = magics.filter((magic) => !magic.branches?.length)`.
- В `+page.svelte` вкладка «✨ Базовые» доступна в режиме «Изучение» даже при `0` выбранных веток (с компактным переходом к выбору ветки), чтобы базовое заклинание можно было улучшить и со старого маршрута `/character/magics`.

---

## 5. Миграция БД для существующих персонажей

Создаётся идемпотентная миграция `server/migrations/<YYYYMMDD>_001_grant_starter_magics.ts` (формат `runner.ts`, запускается через `bun run migrate`).

### Поведение миграции

Для каждого класса из `profsData`, у которого задан непустой `mag` (`m` → `magicSpark: 1`, `p` → `holySpark: 1`):
- Всем неудалённым персонажам этого класса (`prof`, `deleted: { $ne: true }`), у которых отсутствует стартовое заклинание (`magics.<spell>` не задано или `magics` равно `null` / отсутствует), добавляется `<spell>: 1` без удаления уже изученных заклинаний.
- Реализация безопасна при `magics: null` / отсутствии поля `magics` (через предварительную нормализацию `null`/отсутствующего `magics` в `{}` или через aggregation-pipeline обновление с `$mergeObjects: [{ $ifNull: ['$magics', {}] }, starterMagics]` только при отсутствии ключа, чтобы не перезаписывать существующие ранги).
- Персонажи, у которых уже есть `magicSpark` / `holySpark` (например, 1–3 ранг), не затрагиваются; повторный запуск миграции ничего не меняет.

> **Зачем выдавать всем Магам/Жрецам без кантрипа, а не только персонажам с пустым `magics`:**
> `MagicService.resetMagics` считает стартовый 1-й ранг принадлежащим классу по умолчанию. Выдача стартового кантрипа всем существующим Магам и Жрецам (с сохранением всех уже выученных заклинаний) выравнивает инвариант между старыми и новыми персонажами и помогает игрокам в саппорт-ветках (например, Жрецу с одним `lightHeal`).

---

## 6. План реализации и тестирования (PR #2)

1. **Новые заклинания:**
   - `server/arena/magics/magicSpark.ts`, `server/arena/magics/holySpark.ts`, экспорт в `server/arena/magics/index.ts`, добавление в `stages` в `server/arena/config.ts`.
   - Unit-тесты каста `magicSpark` и `holySpark`: урон `EffectType.Clear`, расход `2 MP`, боевой лог, а также проверка `getChance` с учётом `magic.defence` цели (`magType: 'bad'`).
2. **Серверная логика:**
   - `server/data/profs.ts`, `server/server/character.ts`, `server/utils/testUtils.ts`.
   - `server/arena/MagicService.ts`, `server/arena/CharacterService/CharacterService.ts`, `server/arena/AbilityTreeService.ts`.
   - Тесты `MagicService.test.ts` (стартовая выдача, улучшение вне веток и в чужой ветке класса, запрет кросс-классового изучения, `resetMagics` с сохранением старта и корректным возвратом бонусов), `AbilityTreeService.test.ts` (`baseAbilities`, отсутствие дублирования, сохранность `magicArrow` в `elements` и `rockfall` в `inquisition`).
3. **Клиентский UI:**
   - `client/src/routes/(app)/character/abilities/+page.svelte`
   - `client/src/routes/(app)/character/magics/+page.ts`, `+page.svelte`
4. **Миграция:**
   - `server/migrations/<YYYYMMDD>_001_grant_starter_magics.ts` + unit-тест.
5. **Документация и changelog:**
   - Обновить `docs/agents/magic-system.md` (добавить `magicSpark` и `holySpark`, описать `baseAbilities` и `resetMagics`), `docs/specs/magic-branches-plan.md`, `docs/guide/03-progression.md`.
   - Добавить фрагмент в `changelog.d/`.
