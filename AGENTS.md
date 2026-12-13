# AGENTS.md — fwo-tg

Fight World Online — Telegram Mini App RPG. Игроки выбирают класс, участвуют в PvP-боях на арене, башне и в лесу, прокачивают магии/умения, вступают в кланы.

## Быстрый старт для AI-агента

```bash
bun install
bun run dev                          # запуск из корня
```

## Структура

```
fwo-tg/
├── server/           # Бекенд: Hono HTTP + Socket.IO + Mongoose + Telegram Bot (grammy)
├── client/           # Фронтенд: React + React Router + Zustand + tma.js (Telegram Mini App)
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
| Client | React 19, React Router 7, Zustand, tma.js SDK |
| Сборка | Bun, Biome (линтер/форматтер) |
| Монорепо | Bun workspaces |

## Документация по подсистемам

- **[Архитектура](docs/agents/architecture.md)** — монорепо, алиасы путей, пайплайн данных, конфигурация
- **[Сервер](docs/agents/server-patterns.md)** — CharacterService, API layer, `arena.characters` кеш, middleware
- **[Клиент](docs/agents/client-patterns.md)** — роутинг, Zustand-сторы, ApiClient, хуки
- **[Система эффектов](docs/agents/effects-system.md)** — Affect/Effect/LongEffect/Passive, PlayerAffects, EffectService, глобальные флаги
- **[Система магий](docs/agents/magic-system.md)** — каталог заклинаний кругов 1–7, статус реализации, механика изучения
- **[Умения Воина и Лучника](docs/agents/warrior-archer-skills.md)** — активные умения, 6 видов мастерства оружия, боевые пассивки, сравнение с классикой
- **[Подклассы и улучшение класса](docs/agents/subclasses.md)** — 16 комбинаций классов, 8-й круг магии, активные и пассивные умения
- **[Multiple Characters](docs/agents/multiple-characters.md)** — добавленная фича: несколько персонажей, `active`, кеш, клиентский UX

### Спецификации и предложения (`docs/specs/`)

- **[Ветки магий и изучение](docs/specs/magic-branches-plan.md)** — система специализаций (1–2 ветки), целенаправленное изучение без рандома, гибридные школы (реализовано)
- **[BaseActionContextOptions / Контекст действия](docs/specs/action-context-options-spec.md)** — контракт опций каста: дефолты, клонирование, ctx.proc vs player.proc
- **[Proposal: Пассивки магов и жрецов](docs/specs/magic-passives-proposal.md)** — концепт 12 пассивных талантов для 6 магических веток (Стихии, Тьма, Аркана, Свет, Опека, Инквизиция)
- **[Proposal: Матрица подклассов из веток](docs/specs/subclasses-branch-matrix-proposal.md)** — полная матрица 66 комбинаций 12 веток с сохранением всех 16 исторических классов FWO
- **[Proposal: Кросс-архетипные гибриды и свитки](docs/specs/hybrid-cross-class-mechanics-proposal.md)** — механика свитков магии и боевых уловок при выборе чужого архетипа, разделение Мана vs Энергия
- **[Внутриигровой справочник](docs/specs/in-game-help-spec.md)** — пользовательская документация в `docs/guide/*.md`, экран `#/help`, deep-link `/help` и правила возврата

## Конвенции

- Все DB-операции над персонажами — только через `server/api/character.ts`
- `CharacterService` — in-memory обёртка над `Char` документом, с бизнес-логикой
- `arena.characters[id]` — глобальный кеш CharacterService по `_id`
- `owner` = Telegram user ID (строка), **не уникальный** идентификатор
- HTTP хендлеры используют `withValidation()` для единообразной обработки ошибок
- Клиент использует `createRequest()` поверх типизированного Hono RPC клиента
- Zustand store: `useCharacterStore` — единственный источник текущего персонажа на клиенте
- ProtectedRoute: гидратация стора через `useEffect` (не в теле компонента)

## Чеклист перед созданием PR

1. **Проверки:** прогнать тесты, typecheck и линтер/форматтер (`biome`) по затронутым пакетам.
2. **Контракты и потребители:** при изменении shared-типов, WS-событий или базовых сервисов проверить всех потребителей (сервер, клиент, лог).
3. **Асинхронность и состояние (если меняешь жизненный цикл/сохранение):** проверить, что ошибка в `await` или параллельный вызов не оставляют сущность в сломанном состоянии.
4. **Тесты:** покрыть новую логику и ключевые граничные случаи (без лишних синтетических моков).
5. **Документация:** при изменении механик, контрактов или UI обновить соответствующие файлы в `docs/specs/` и `docs/agents/`. При изменении режимов, классов, веток или основных правил игры для игроков — обновить пользовательский гайд в `docs/guide/`.
