# Спецификация: Список найденного в лесу и влияние на скорость поиска (#577)

- **Issue:** https://github.com/fwo-online/fwo-tg/issues/577
- **Статус:** Реализовано
- **Затрагиваемые слои:** `shared`, `server`, `client`

---

## 1. Проблема и цель

Во время похода в лес игрок собирает компоненты и золото в событиях и боях, но на экране леса (`client/src/routes/forest/[forestID]/+page.svelte`) нет отображения уже накопленного лута. Игрок не видит, сколько «хабара» он уже собрал и стоит ли продолжать поход или пора выходить.

Кроме того, сейчас скорость нахождения новых событий зависит только от фазы леса (`Edge` / `Wilds` / `Deep`) и никак не зависит от объёма собранной добычи.

**Цели:**
1. Показывать игроку актуальный список найденного за текущий поход в лес (компоненты, золото, опыт).
2. Ввести зависимость скорости нахождения событий от количества собранного лута (чем больше хабара несёт персонаж, тем медленнее он продвигается по лесу).

---

## 2. Текущее состояние

- **Хранение лута на сервере:** `ForestService` уже накапливает добычу похода в `this.player.stats.collect` (`gold`, `components`, `exp`) через `applyRewards()`, а при успешном выходе начисляет её персонажу в `endForest()`.
- **Передача статуса на клиент:** `ForestService.getStatus()` возвращает `ForestStatus` (`id`, `playerId`, `state`, `currentEvent`, `status`, `phase`, `escaping`), но **не включает** накопленный лут.
- **Расчёт интервала событий:** в `ForestService.scheduleNextEvent()` используется только `FOREST_EVENT_INTERVALS[phase]`:
  - `Edge`: 12–22 сек
  - `Wilds`: 10–18 сек
  - `Deep`: 8–15 сек
- **Клиент:** в `client/src/routes/forest/[forestID]/+page.svelte` отображаются только HP игрока, результат последнего события (`lastResult`), текущее событие и кнопка выхода. В `lastResult.reward.components` компоненты выводятся сырыми ключами (`+1 wood`).

---

## 3. Предлагаемые изменения

### 3.1. Shared (`shared/forest/index.ts`)

1. Добавить интерфейс накопленного лута и включить его в `ForestStatus`:
   ```ts
   export interface ForestLoot {
     gold: number;
     exp: number;
     components: Partial<Record<ItemComponent, number>>;
     junk: Record<string, number>;
   }

   export interface ForestStatus {
     id: string;
     playerId: string;
     state: ForestState;
     currentEvent?: ForestEvent;
     status: GameStatus;
     phase: ForestPhase;
     escaping: boolean;
     loot: ForestLoot;
     searchSpeedModifier: number; // Множитель интервала (1.0 = базовый, 1.3 = +30% к времени ожидания)
   }
   ```
2. Добавить константы замедления от количества найденного:
   ```ts
   export const FOREST_LOOT_SLOWDOWN_PER_ITEM = 5;  // +5% к интервалу за каждый собранный компонент
   export const FOREST_LOOT_MAX_SLOWDOWN = 50;      // Максимальное замедление +50% (множитель 1.5x)
   ```

### 3.2. Server (`server/arena/ForestService/ForestService.ts`)

1. **Подсчёт лута и модификатора скорости:**
   - Добавить метод `getLoot(): ForestLoot`, возвращающий копию `{ gold, exp, components }` из `this.player.stats.collect`.
   - Добавить метод `getLootCount(): number` — сумма всех собранных компонентов (`Object.values(components).reduce(...)`).
   - Добавить метод `getSearchSpeedModifier(): number`:
     ```ts
     const slowdown = Math.min(
       this.getLootCount() * FOREST_LOOT_SLOWDOWN_PER_ITEM,
       FOREST_LOOT_MAX_SLOWDOWN,
     );
     return Number((1 + slowdown / 100).toFixed(2));
     ```
2. **Влияние на интервал событий в `scheduleNextEvent()`:**
   - Умножать базовый случайный интервал фазы на `getSearchSpeedModifier()`:
     ```ts
     const baseTime = MiscService.randInt(interval.min, interval.max);
     this.nextEventTime = Math.round(baseTime * this.getSearchSpeedModifier());
     ```
   - При этом `FOREST_EVENT_TIMEOUT` (30 сек на реакцию игрока) **не меняется**.
3. **Обновление `getStatus()`:**
   - Включить `loot: this.getLoot()` и `searchSpeedModifier: this.getSearchSpeedModifier()`.
   - Так как `emitStatus()` уже вызывается после каждого события, боя и тика ожидания, клиент будет получать актуальный список автоматически.

### 3.3. Client (`client/src/routes/forest/[forestID]/+page.svelte`)

1. **Блок «Добыча» (список найденного):**
   - Разместить компактный блок под карточкой HP (или в отдельном сворачиваемом/компактном контейнере в стиле `nes-container` / `border-dashed`).
   - Отображать:
     - Золото (`💰 {gold}`), если `gold > 0`
     - Опыт (`✨ {exp}`), если `exp > 0`
     - Каждый найденный компонент: иконка из `componentsImageMap[component]` + количество (`×{amount}`).
   - Если пока ничего не найдено — показывать нейтральный текст (например, `Рюкзак пуст`).
2. **Индикатор замедления:**
   - Если `status.searchSpeedModifier > 1`, показывать компактный бейдж/подпись рядом с добычей или статусом ожидания, например: `⏳ Перегруз: +25% к поиску` (чтобы игрок понимал, почему события приходят реже).
3. **Улучшение отображения наград в `lastResult`:**
   - Использовать `componentsImageMap` для иконок компонентов вместо сырого ключа enum.

### 3.4. Ребаланс шансов событий по фазам (`server/arena/ForestService/events/getRandomEvent.ts`)

Чтобы исключить абуз быстрого входа/выхода на Опушке и сделать погружение в Чащу и Глушь оправданным риском, перераспределены веса событий (сумма весов в каждой фазе = 100):

| Событие | Опушка (`Edge`) | Чаща (`Wilds`) | Глушь (`Deep`) |
| --- | :---: | :---: | :---: |
| Костёр (отдых) | 50% | 20% | 10% |
| Упавшее дерево (дерево) | 20% | 6% | — |
| Заброшенный лагерь (ткань) | 20% | 6% | — |
| Волк (бой) | — | 35% | 40% |
| Старый капкан (железо) | 7% | 12% | 15% |
| Сундук (золото) | 3% | 12% | 15% |
| Заброшенный меч (сталь) | — | 9% | 20% |

### 3.5. Бесполезные находки (хлам)

При обыске заброшенного лагеря, сундука или старого капкана с шансом, зависящим от фазы (`FOREST_JUNK_CHANCE`: Опушка `35%`, Чаща `15%`, Глушь `5%`), вместо реальной добычи может выпасть «пустой» предмет из `FOREST_JUNK_ITEMS` (`Рваный ботинок`, `Пустой рюкзак`, `Ржавая банка`, `Дырявый мешок`):
- отображается в списке добычи текущего похода (`loot.junk`) с приглушённым стилем;
- **не влияет** на `searchSpeedModifier` (вес/замедление);
- **не начисляется** в инвентарь персонажа при выходе из леса.

### 3.6. Снижение наград для 5+ уровня и PvP-матчинг

Для предотвращения фарма леса высокоуровневыми персонажами введены константы в `shared/forest/index.ts` (`FOREST_HIGH_LVL_THRESHOLD = 5`, `FOREST_HIGH_LVL_BASE_MULTIPLIER = 0.6`, `FOREST_HIGH_LVL_STEP = 0.1`, `FOREST_HIGH_LVL_MIN_MULTIPLIER = 0.2`, `FOREST_PVP_MAX_LVL_DIFF = 2`) и функция `getForestRewardMultiplier(lvl)`:

| Уровень | Множитель наград и опыта |
|---|---|
| 1–4 | 100% (`1.0`) |
| 5 | 60% (`0.6`) |
| 6 | 50% (`0.5`) |
| 7 | 40% (`0.4`) |
| 8 | 30% (`0.3`) |
| 9+ | 20% (`0.2`) |

- **Золото и опыт:** масштабируются на `getForestRewardMultiplier(lvl)` (`Math.floor`). Сохранение боевого опыта и наград отложено в `ForestService.endForest()` (`ForestRewardService.saveRewards()` не дублирует начисление после каждого боя).
- **Компоненты:** при `multiplier < 1` каждая единица компонента выпадает с вероятностью `multiplier * 100%` (`MiscService.chance`). В `result.reward` клиенту возвращаются фактически выданные значения.
- **PvP-встречи (`otherPlayer.ts`):** игроки сводятся только внутри своего тира (`< 5` не встречаются с `5+`) и при разнице уровней `<= FOREST_PVP_MAX_LVL_DIFF` (2).
- **Контракт `forest:lobby` и UI:** ответ `forest:lobby` включает поле `rewardMultiplier: number`; на клиенте в лобби леса при `rewardMultiplier < 1` выводится предупреждение о снижении наград и опыта.

---

## 4. Принятые решения

1. **Формула замедления:** принято линейное замедление `+5%` (`FOREST_LOOT_SLOWDOWN_PER_ITEM = 5`) к интервалу за каждый собранный компонент с потолком `+50%` (`FOREST_LOOT_MAX_SLOWDOWN = 50`, т.е. 10 компонентов = максимум замедления).
2. **Что считается в «перегруз»:** учитываются **только компоненты** (`getLootCount()`). Золото, опыт и хлам (`junk`) на замедление не влияют.
3. **Влияние на побег (`escaping`):** замедление от собранных компонентов действует и при попытке выйти из леса (`escaping === true`), так как расчёт интервала идёт через единый метод `scheduleNextEvent()`.

---

## 5. План реализации и проверки

1. Обновить типы и константы в `shared/forest/index.ts`.
2. Реализовать `getLoot()`, `getSearchSpeedModifier()` и обновлённый `scheduleNextEvent()` в `server/arena/ForestService/ForestService.ts`.
3. Добавить unit-тесты в `server/arena/ForestService/ForestService.test.ts`:
   - `getStatus()` возвращает накопленный `loot` после наград и боёв;
   - `searchSpeedModifier` корректно растёт с количеством компонентов и ограничен `FOREST_LOOT_MAX_SLOWDOWN`;
   - `scheduleNextEvent()` учитывает модификатор.
4. Обновить UI в `client/src/routes/forest/[forestID]/+page.svelte`.
5. Прогнать тесты (`bun test`) и проверку типов/линтера.
