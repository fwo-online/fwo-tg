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
- **[Умения Воина и Лучника](docs/agents/warrior-archer-skills.md)** — активные умения, 6 видов мастерства оружия, боевые пассивки, сравнение с классикой
- **[Подклассы и улучшение класса](docs/agents/subclasses.md)** — 16 комбинаций классов, 8-й круг магии, активные и пассивные умения
- **[Multiple Characters](docs/agents/multiple-characters.md)** — добавленная фича: несколько персонажей, `active`, кеш, клиентский UX
- **[Настройка CI/CD деплоя (Runbook)](docs/agents/deploy-setup.md)** — первичная настройка VPS (`/opt/fwo-test`, `/opt/fwo-prod`), GitHub Environments, fine-grained PAT и bootstrap prod-кнопки

### Спецификации и предложения (`docs/specs/`)

- **[Ветки магий и изучение](docs/specs/magic-branches-plan.md)** — система специализаций (1–2 ветки), целенаправленное изучение без рандома, гибридные школы (реализовано)
- **[BaseActionContextOptions / Контекст действия](docs/specs/action-context-options-spec.md)** — контракт опций каста: дефолты, клонирование, ctx.proc vs player.proc
- **[Proposal: Пассивки магов и жрецов](docs/specs/magic-passives-proposal.md)** — концепт 12 пассивных талантов для 6 магических веток (Стихии, Тьма, Аркана, Свет, Опека, Инквизиция)
- **[Proposal: Матрица подклассов из веток](docs/specs/subclasses-branch-matrix-proposal.md)** — полная матрица 66 комбинаций 12 веток с сохранением всех 16 исторических классов FWO
- **[Proposal: Кросс-архетипные гибриды и свитки](docs/specs/hybrid-cross-class-mechanics-proposal.md)** — механика свитков магии и боевых уловок при выборе чужого архетипа, разделение Мана vs Энергия
- **[Внутриигровой справочник](docs/specs/in-game-help-spec.md)** — пользовательская документация в `docs/guide/*.md`, экран `#/help`, deep-link `/help` и правила возврата
- **[Автопубликация changelog в Telegram](docs/specs/startup-changelog-announcement-spec.md)** — публикация короткого changelog при обновлении сервера, дедупликация в MongoDB и fallback для серверных изменений
- **[Test & Prod окружения и CI/CD деплой](docs/specs/deploy-environments-spec.md)** — схема сборки образов (Build Once), упрощённые workflow (`ci.yml` + `deploy-prod.yml`), автодеплой в `test`, промоушен в `prod` кнопкой в Telegram, runtime-конфиг UI и автоматические миграции БД
- **[Graceful Shutdown и режим обслуживания](docs/specs/graceful-shutdown-spec.md)** — админ-команда `/maintenance` в Telegram, drain-режим с ожиданием завершения боёв/леса/башни, безопасная эвакуация из леса с лутом и корректная обработка `SIGTERM`/`SIGINT`
- **[Очистка старых игровых топиков Telegram](docs/specs/game-topic-cleanup-spec.md)** — сохранение `threadId` в `GameModel` и ежедневное удаление игровых топиков старше 5 дней через `deleteForumTopic` без затрагивания основного канала
- **[Proposal: Расширение PvE, UX и удержания](docs/specs/pve-retention-ux-proposal.md)** — верхнеуровневый обзор идей для развития вылазок, Solo/Server PvE, ежедневного цикла и дорожная карта внедрения (Draft)
- **[Стартовые базовые заклинания Мага и Жреца](docs/specs/starter-cantrips-spec.md)** — отдельные стартовые кантрипы (`magicSpark`, `holySpark`) вне веток, раздел `baseAbilities`, обновление `resetMagics` и миграция БД (Draft)
- **[Модель User, лимит слотов персонажей и покупка слотов за Stars](docs/specs/character-slots-limit-spec.md)** — модель `User` (слоты и общие настройки уведомлений на аккаунт), базовый лимит 3 персонажей, покупка доп. слотов за Telegram Stars (до 6), soft-cap, защита от гонок и рефанды (Draft)
- **[Сокращение веток Воина и Лучника](docs/specs/warrior-archer-skills-pruning-spec.md)** — 2 активных умения + 1 пассивка на ветку, удаление гибридов и дублирующих механик, `lacerate`/`eagleEye` как оружейные пассивки (Draft)
- **[Новые умения Воина v2](docs/specs/warrior-skills-v2-spec.md)** — `shieldBash`, `bloodthirst`, `weightyArgument`, `riposte`, эффект `concussion` и расширение контекста каста (`value`/`tags`) (Draft)
- **[Полноэкранный режим, боевой лог и чаты в UI](docs/specs/fullscreen-in-app-chat-spec.md)** — fullscreen, боевой лог `BattleLog` и чаты в Mini App, отказ от Telegram-лога/чата (Proposal)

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

## Процесс разработки фич (Spec-First)

Любая новая фича добавляется строго в два последовательных этапа через отдельные PR:

1. **Спецификация (PR #1):** оформить спецификацию в `docs/specs/` (и добавить ссылку в `AGENTS.md`), открыть PR со спецификацией, пройти ревью и получить апрув.
2. **Реализация кода (PR #2):** приступать к написанию кода только после ревью и апрува PR со спецификацией. Реализация оформляется отдельным PR, который также проходит ревью и апрув.

Запрещено начинать реализацию кода новой фичи до согласования спецификации через PR или объединять новую спецификацию и реализацию кода в одном PR.

## Чеклист перед созданием PR

1. **Спецификация (для новых фич):** спека в `docs/specs/` уже прошла ревью и апрув в отдельном PR до реализации кода.
2. **Проверки:** прогнать тесты, typecheck и линтер/форматтер (`biome`) по затронутым пакетам.
3. **Контракты и потребители:** при изменении shared-типов, WS-событий или базовых сервисов проверить всех потребителей (сервер, клиент, лог).
4. **Асинхронность и состояние (если меняешь жизненный цикл/сохранение):** проверить, что ошибка в `await` или параллельный вызов не оставляют сущность в сломанном состоянии.
5. **Тесты:** покрыть новую логику и ключевые граничные случаи (без лишних синтетических моков).
6. **Changelog (`changelog.d/`):** если PR содержит изменения для игроков (фичи, баланс, интерфейс, исправления багов), создать фрагмент `changelog.d/<YYYY-MM-DD>-<slug>.md` (1–3 коротких пункта списком `- ...` строго под заголовками `### Новое`, `### Баланс`, `### Интерфейс`, `### Исправления` или `### Серверная часть`). Для чисто технических PR (`docs`, `refactor`, `test`, `chore`, `ci`) файл не создавать.
7. **Документация:** при изменении механик, контрактов или UI обновить соответствующие файлы в `docs/specs/` и `docs/agents/`. При изменении режимов, классов, веток или основных правил игры для игроков — обновить пользовательский гайд в `docs/guide/`.
