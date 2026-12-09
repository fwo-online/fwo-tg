# AGENTS.md — fwo-tg

Fight World Online — Telegram Mini App RPG. Игроки выбирают класс, участвуют в PvP-боях на арене, башне и в лесу, прокачивают магии/умения, вступают в кланы.

## Быстрый старт для AI-агента

```bash
bun install
cd server && bun run migrate-active  # миграция для multiple characters
bun run dev                          # запуск из корня
```

## Структура

```
fwo-tg/
├── server/           # Бекенд: Hono HTTP + Socket.IO + Mongoose + Telegram Bot (grammy)
├── client/           # Фронтенд: SvelteKit (Svelte 5, runes) + tma.js (Telegram Mini App)
├── shared/           # Общие типы и схемы (Character, Item, Clan, Magic, etc.)
├── AGENTS.md         # ← этот файл
└── docs/agents/      # Детальная документация по подсистемам
```

## Ключевые технологии

| Слой | Технологии |
|---|---|
| Server HTTP | Hono (роутинг), Valibot (валидация), hono/client (типизированный RPC) |
| Server WS | Socket.IO (игровые события, лобби, бои) |
| Server DB | Mongoose 8, MongoDB |
| Server Bot | grammy (Telegram Bot API) |
| Client | SvelteKit, Svelte 5 (runes, `$state`), tma.js SDK |
| Сборка | Bun, Biome (линтер/форматтер) |
| Монорепо | Bun workspaces |

## Документация по подсистемам

- **[Архитектура](docs/agents/architecture.md)** — монорепо, алиасы путей, пайплайн данных, конфигурация
- **[Сервер](docs/agents/server-patterns.md)** — CharacterService, API layer, `arena.characters` кеш, middleware
- **[Клиент](docs/agents/client-patterns.md)** — ⚠️ устарел (описывает прежний React-стек); фактически: SvelteKit hash-роутинг, рун-сторы `*.svelte.ts`, ApiClient (`createRequest`), guard-хуки
- **[Система эффектов](docs/agents/effects-system.md)** — Affect/Effect/LongEffect/Passive, PlayerAffects, EffectService, глобальные флаги
- **[Система магий](docs/agents/magic-system.md)** — каталог заклинаний кругов 1–7, статус реализации, механика изучения
- **[Ветки магий и изучение](docs/specs/magic-branches-plan.md)** — система специализаций (1–2 ветки), целенаправленное изучение без рандома, гибридные школы (реализовано)
- **[Proposal: Пассивки магов и жрецов](docs/specs/magic-passives-proposal.md)** — концепт 12 пассивных талантов для 6 магических веток (Стихии, Тьма, Аркана, Свет, Опека, Инквизиция)
- **[BaseActionContextOptions / Контекст действия](docs/specs/action-context-options-spec.md)** — контракт опций каста: дефолты, клонирование, ctx.proc vs player.proc
- **[Умения Воина и Лучника](docs/agents/warrior-archer-skills.md)** — активные умения, 6 видов мастерства оружия, боевые пассивки, сравнение с классикой
- **[Подклассы и улучшение класса](docs/agents/subclasses.md)** — 16 комбинаций классов, 8-й круг магии, активные и пассивные умения
- **[Proposal: Матрица подклассов из веток](docs/specs/subclasses-branch-matrix-proposal.md)** — полная матрица 66 комбинаций 12 веток с сохранением всех 16 исторических классов FWO
- **[Proposal: Кросс-архетипные гибриды и свитки](docs/specs/hybrid-cross-class-mechanics-proposal.md)** — механика свитков магии и боевых уловок при выборе чужого архетипа, разделение Мана vs Энергия
- **[Multiple Characters](docs/agents/multiple-characters.md)** — добавленная фича: несколько персонажей, `active`, кеш, клиентский UX

## Конвенции

- Все DB-операции над персонажами — только через `server/api/character.ts`
- `CharacterService` — in-memory обёртка над `Char` документом, с бизнес-логикой
- `arena.characters[id]` — глобальный кеш CharacterService по `_id`
- `owner` = Telegram user ID (строка), **не уникальный** идентификатор
- HTTP хендлеры используют `withValidation()` для единообразной обработки ошибок
- Клиент использует `createRequest()` поверх типизированного Hono RPC клиента
- Текущий персонаж — Svelte-контекст `getCharacterContext`/`setCharactertContext` (`client/src/lib/constext/character.ts`), единственный источник на клиенте
- Данные экранов грузятся в `+layout.ts`/`+page.ts` (loaders); авто-переходы в бой/башню/лес — guard-хуки `useGameGuard`/`useTowerGuard`/`useForestGuard` по WS-событиям
- **Актуализация спецификаций**: при любых изменениях механик, контрактов, типов или UI всегда обновляй соответствующие спецификации в `docs/specs/` (и при наличии соответствующего руководства — документацию в `docs/agents/`), фиксируя принятые решения и закрывая открытые вопросы

## Чеклист перед созданием PR

1. **Контракты внутренних утилит (Read before call):** перед вызовом любого хелпера (`MiscService`, сервисы БД, мапперы) проверь его реализацию — единицы измерения (`0..1` vs `0..100`, мс vs сек), границы диапазонов (`[min, max)` vs `[min, max]`) и побочные эффекты.
2. **Сквозной путь данных и наследование:** если правишь подкласс или обработчик — проверь базовый класс (что он делает по умолчанию, напр. `RewardService.saveRewards`) и всех потребителей возвращаемого объекта (клиент, WS-события, лог).
3. **Аудит каждого нового `await`:**
   - *Конкурентность / re-entrancy:* не удерживаются ли флаги/счётчики (например, батчинга или блокировок) через границу `await` так, что параллельный запрос потеряет изменения; сбрасывай/фиксируй состояние **до** `await` или повторяй запись, пока есть новые изменения.
   - *Failure path:* если `await` выбросит исключение посередине перехода состояния, объект не должен остаться в невосстановимом состоянии (например, статус уже `Finished`, а идентификатор сессии не очищен). Откатывай состояние в `catch` или делай завершение безопасно повторяемым.
4. **Тесты на граничные и негативные сценарии:**
   - Для вероятностей и выборок — проверяй реальное срабатывание и достижимость крайних элементов диапазона.
   - Для сохранения состояния и жизненных циклов — добавляй тесты на параллельный вызов во время `await` и на ошибку записи в БД (`mockRejectedValueOnce`).
5. **Документация:** при изменении механик, контрактов, типов или UI обновляй соответствующие спецификации в `docs/specs/` и (при наличии соответствующего руководства) документацию в `docs/agents/`.
