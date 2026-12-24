# Спецификация: Автоматическая публикация changelog в Telegram при обновлении сервера

- **Статус:** Реализовано
- **Затрагиваемые слои:** `server`, `scripts`, `changelog.d/`, `CHANGELOG.md`, `AGENTS.md`, `.github/pull_request_template.md`, `.dockerignore`, `containers/Dockerfile.backend`, `.github/workflows/main.yml`

---

## 1. Проблема и цель

После выката новой версии сервера игроки не получают уведомление о том, что в игре обновилось: какие появились фичи, исправления, правки баланса или технические улучшения. При этом в репозитории уже есть инфраструктура рассылки в Telegram через `grammy` (`server/helpers/channelHelper.ts`), а при локальной разработке участники используют LLM, которая может формулировать короткий changelog прямо во время подготовки PR (без необходимости держать LLM-ключи в GitHub Actions).

**Цели:**
1. Автоматизировать наполнение `CHANGELOG.md` без LLM в CI и без merge-конфликтов между параллельными PR (через файлы-фрагменты `changelog.d/*.md` и автосклейку при мёрже в `master`).
2. При запуске новой версии сервера в `production` автоматически публиковать короткий и понятный игрокам changelog в Telegram-чат (или выделенный топик), без ручного нажатия кнопок при деплое.
3. Группировать все новые секции `CHANGELOG.md`, накопившиеся с прошлого анонса, в одно компактное сообщение.
4. При чисто технических обновлениях (рефакторинг, тесты, инфраструктура, фиксы без фрагментов в `changelog.d/`) публиковать краткое уведомление со строкой **«Улучшена серверная часть и стабильность»**.
5. Гарантировать идемпотентность: обычные перезапуски контейнера того же образа не должны приводить к повторной отправке сообщения.

---

## 2. Текущее состояние

- **Запуск сервера (`server/fwo.ts`):** после подключения к MongoDB (`connect()`) загружаются `ItemModel` и `ItemSetModel`, инициализируются `initGameChannel()`, планировщики и `await initBot()`.
  - Важно: `bot.start()` в `grammy` запускает long-polling цикл и не резолвит промис до остановки бота. Поэтому код, написанный *после* `await initBot()`, никогда не выполнится.
- **Telegram-рассылка (`server/helpers/channelHelper.ts`):**
  - Используется `BOT_CHAT_ID = process.env.BOT_CHATID || -1001483444452`.
  - `broadcast(data, chat, message_thread_id)` поддерживает отправку в топики форума, но использует legacy `parse_mode: 'Markdown'`, который чувствителен к неэкранированным `_`, `*`, `` ` ``, `[` в произвольном тексте.
- **Деплой, Docker и CI:**
  - Прод не собирает образ на сервере, а выкачивает готовый образ из GHCR и запускает один инстанс `server` через `docker compose up` с параметрами из `.env`.
  - После оптимизации Docker-образов (#603):
    - `.dockerignore` исключает `*.md` и `.git`, поэтому без `!CHANGELOG.md` файл changelog не попадёт в контекст сборки;
    - `containers/Dockerfile.backend` использует multi-stage сборку (`deps` → `runner`) с явным копированием (`package.json`, `shared/`, `server/`) и пока не копирует `CHANGELOG.md` и не прокидывает `BUILD_SHA`.
  - В `.github/workflows/main.yml` сборка Docker-образов (`docker/build-push-action@v6`) запускается без `actions/checkout` и без `build-args: BUILD_SHA=...`.
- **Changelog:**
  - Файла `CHANGELOG.md` и механизма автосборки фрагментов в репозитории пока нет.

---

## 3. Архитектура решения

### 3.1. Автоматизация заполнения: `changelog.d/*.md` → `CHANGELOG.md`

Чтобы локальные LLM могли автоматически писать понятный игрокам changelog внутри PR, но параллельные PR никогда не конфликтовали друг с другом, используется схема с файлами-фрагментами (аналог Changesets / Towncrier).

#### Шаг 1: Создание фрагмента в PR (локальная LLM / разработчик)

- В `AGENTS.md` (раздел «Чеклист перед созданием PR») и `.github/pull_request_template.md` закрепляется правило:
  - Если PR содержит изменения, заметные игрокам (новые фичи, баланс, интерфейс, исправления багов) — создать отдельный файл `changelog.d/<slug>.md` (например, `changelog.d/605-startup-changelog.md`) с 1–3 короткими пунктами на понятном игрокам русском языке.
  - Если PR чисто технический (`docs`, `refactor`, `test`, `chore`, `ci` без видимых изменений для игроков) — файл в `changelog.d/` **не создавать**.
- Формат файла-фрагмента:

```markdown
### Новое
- Добавлен внутриигровой справочник `/help`

### Исправления
- Дебафф блокировки лечения больше не накладывается при промахе
```

- **Преимущества:**
  - Ревьюер видит и проверяет текст для игроков прямо в диффе PR.
  - Параллельные PR создают разные файлы → **0 merge-конфликтов**.
  - Не требуется API-ключ LLM в GitHub Actions.

#### Шаг 2: Автосклейка при мёрже в `master` (GitHub Actions, без LLM)

Добавляется скрипт `scripts/merge-changelog.ts` (npm-скрипт `bun run changelog:merge`):
1. Сканирует `changelog.d/*.md` в алфавитном порядке (игнорируя `README.md` и скрытые файлы вроде `.gitkeep`).
2. Если непустых фрагментов нет — завершается без изменений (exit 0).
3. Склеивает содержимое фрагментов в одну новую секцию и вставляет её в начало `CHANGELOG.md` (сразу под `# Changelog`) с заголовком:
   - `## [<version>] - <YYYY-MM-DD>` — если передан `--version <v>`;
   - `## [<YYYY-MM-DD> (<short-sha>)]` — по умолчанию в CI (короткий SHA гарантирует уникальность идентификатора секции даже при нескольких мёржах за один день).
4. Удаляет обработанные файлы из `changelog.d/`. Группировку и дедупликацию категорий при отправке в Telegram выполняет серверный парсер (`parser.ts`).

#### Формат `CHANGELOG.md`

Секции располагаются сверху вниз (от новых к старым):
- Именованные секции обновлений: `## [0.8.1] - 2026-12-13` или `## [2026-12-19 (a1b2c3d)]` (квадратные скобки и дата опциональны).
- Если в файле присутствует черновая секция `## [Unreleased]`, парсер сервера её игнорирует.
- Внутри секции — подзаголовки категорий `### <Категория>` и маркированные списки (`- ...` или `* ...`).

Пример `CHANGELOG.md`:

```markdown
# Changelog

## [2026-12-19 (a1b2c3d)]

### Новое
- Добавлен внутриигровой справочник `/help`

### Исправления
- Дебафф блокировки лечения больше не накладывается при промахе

## [0.8.0] - 2026-12-10

### Новое
- Отображение найденного лута во время похода в лес
```

#### Категории

Используется строгий фиксированный набор заголовков (закрепляется в `AGENTS.md` для локальных LLM и авторов PR) в заданном порядке отображения:

| Подзаголовок в `CHANGELOG.md` / `changelog.d/` | Заголовок в Telegram |
|---|---|
| `### Новое` | `✨ Новое` |
| `### Баланс` | `⚖️ Баланс` |
| `### Интерфейс` | `🎨 Интерфейс` |
| `### Исправления` | `🐛 Исправления` |
| `### Серверная часть` | `⚙️ Серверная часть` |

Секции в `CHANGELOG.md` оформляются строго заголовком `## [<id>]` (например `## [2026-12-19 (a1b2c3d)]` или `## [0.8.1] - 2026-12-13`), пункты — маркированным списком `- ...`. Пункты без заголовка категории попадают в `Новое`.

---

### 3.2. Идентификатор билда (`buildId`)

Чтобы сервер различал **выкат нового образа из GHCR** и **обычный рестарт того же контейнера**, используется `resolveBuildId()`:

1. `process.env.BUILD_SHA?.trim()` — основной источник. Запекается в Docker-образ при сборке в CI через `ARG BUILD_SHA` / `ENV BUILD_SHA=$BUILD_SHA` (обрезается до первых 12 символов).
2. Файл `.build-id` в корне образа — генерируется в `Dockerfile.backend` на этапе сборки (из `BUILD_SHA`, либо из sha256-хеша исходников `server/`, `shared/`, `CHANGELOG.md`, `package.json`, если `BUILD_SHA` не передан). Это позволяет отличать новую пересборку от рестарта даже без `BUILD_SHA` и без изменений в `CHANGELOG.md`.
3. Fallback (локальный запуск без Docker и `BUILD_SHA`): детерминированный `Bun.hash` от содержимого `CHANGELOG.md`.

---

### 3.3. Хранение состояния в MongoDB и идемпотентность

Добавляется Mongoose-модель `ServerMetaModel` (`server/models/server-meta.ts`, коллекция `server_meta`).

Состояние публикаций хранится в одном документе с фиксированным `_id: 'startup_changelog'`:

```ts
export interface StartupChangelogMeta {
  _id: 'startup_changelog';
  lastBuildId: string | null;          // последний успешно анонсированный buildId
  lastAnnouncedVersion: string | null; // ID последней анонсированной секции CHANGELOG.md (напр. "2026-12-19 (a1b2c3d)" или "0.8.1")
  lastAnnouncedAt: Date | null;        // время последней публикации
}
```

#### Алгоритм при старте сервера

1. **Проверка флага:** если `CHANGELOG_ENABLED` выключен (по умолчанию выключен вне `NODE_ENV === 'production'`), выходим.
2. **Проверка `buildId`:** вычисляем `currentBuildId = resolveBuildId()`, читаем документ `_id: 'startup_changelog'` из MongoDB.
   - Если `meta?.lastBuildId === currentBuildId` — это рестарт того же образа, выходим без отправки.
3. **Сбор изменений из `CHANGELOG.md`:**
   - **Первый запуск (документа в БД нет):** чтобы не вывалить в чат всю историю файла, берём **только самую верхнюю секцию** из `CHANGELOG.md`. Если файл пуст или отсутствует — используем fallback «Улучшена серверная часть и стабильность».
   - **Последующие деплои (`meta.lastBuildId !== currentBuildId`):** собираем все секции сверху до `meta.lastAnnouncedVersion` (не включая её) и объединяем их пункты по каноническим категориям.
     - *Защита от спама:* если `meta.lastAnnouncedVersion` была задана, но больше не найдена в файле (например, старые записи архивировали/переименовали), берём только самую верхнюю секцию.
   - **Техническое обновление без новых секций в `CHANGELOG.md`:** если новых секций нет (в `master` влились только технические PR без фрагментов в `changelog.d/`), формируем короткое сообщение `🛠 Обновление сервера` → `• Улучшена серверная часть и стабильность`.
4. **Отправка и сохранение состояния (внутри `try / catch`):**
   - Отправляем сообщение в Telegram.
   - **Успех:** обновляем (`upsert`) документ `_id: 'startup_changelog'`:
     - `lastBuildId = currentBuildId`
     - `lastAnnouncedVersion = latestSectionId ?? meta?.lastAnnouncedVersion ?? null`
     - `lastAnnouncedAt = new Date()`
   - **Ошибка Telegram API:** логируем `console.error`, состояние в БД **не обновляем** (при следующем рестарте повторит попытку), исключение наружу не пробрасываем — запуск сервера и работа бота не блокируются.

> **Примечание про конкурентность:** на проде запускается один инстанс `server` через `docker compose up`, поэтому распределённый TTL-lock в MongoDB на текущем этапе не требуется. Если в будущем появятся несколько одновременных реплик backend, атомарный lock можно будет добавить отдельно.

---

### 3.4. Формат сообщения в Telegram

Отправка выполняется через **Telegram Rich Messages** (Bot API 10.1+): метод `bot.api.sendRichMessage(chatId, { markdown }, { message_thread_id })`.

**Почему `sendRichMessage({ markdown })`, а не legacy `sendMessage` с HTML/Markdown:** Rich Messages нативно поддерживают GitHub Flavored Markdown (заголовки `##` / `###`, списки `- ...`, `` `inline code` ``, `**жирный**`, `_курсив_` и т.д., лимит до 32 768 символов) — не требуется ручная конвертация Markdown → HTML и хрупкое экранирование символов как в `MarkdownV2`.

#### Вариант 1: обновление с пользовательскими изменениями

- Заголовок:
  - если ID самой верхней из новых секций — semver-версия (например `0.8.1` или `v0.8.1`): `## 🚀 Вышло обновление 0.8.1`;
  - если ID секции — автосгенерированная дата/SHA (`2026-12-19 (a1b2c3d)`): `## 🚀 Вышло обновление` (не показываем игрокам технический git SHA).
- Тело: непустые категории под заголовками `### ...` со списками `- ...`.

Пример:

```markdown
## 🚀 Вышло обновление

### ✨ Новое
- Добавлен внутриигровой справочник `/help`

### 🐛 Исправления
- Дебафф блокировки лечения больше не накладывается при промахе

### ⚙️ Серверная часть
- Улучшена серверная часть и стабильность
```

#### Вариант 2: чисто техническое обновление

Если новых секций в `CHANGELOG.md` нет (или в новой секции только категория `Серверная часть` без пользовательских пунктов):

```markdown
## 🛠 Обновление сервера

- Улучшена серверная часть и стабильность
```

#### Ограничение размера («короткий changelog»)

- `MAX_BULLETS = 12` — максимум пунктов в одном сообщении, каждый пункт ограничен 250 символами.
- При превышении лимита оставшиеся пункты обрезаются, в конец добавляется строка `…и ещё N изменений`.

---

### 3.5. Конфигурация (ENV-переменные)

| Переменная | По умолчанию | Описание |
|---|---|---|
| `CHANGELOG_ENABLED` | `true` при `NODE_ENV === 'production'`, иначе `false` | Явное включение/отключение анонсов (`true` / `false`) |
| `CHANGELOG_CHAT_ID` | `BOT_CHAT_ID` (`process.env.BOT_CHATID \|\| -1001483444452`) | ID чата/канала Telegram для публикации обновлений |
| `CHANGELOG_THREAD_ID` | `undefined` | Опциональный `message_thread_id` топика форума; при невалидном значении (не положительное целое число) пишется warning и отправка идёт без `message_thread_id` |
| `CHANGELOG_PATH` | `<repo-root>/CHANGELOG.md` (через `import.meta.dir`, fallback на `<cwd>/CHANGELOG.md`) | Путь к файлу changelog |
| `BUILD_SHA` | *(запекается в образ через Docker `ARG` / fallback)* | Идентификатор текущего билда |

Все новые переменные документируются в `server/.env.example`.

---

### 3.6. Интеграция в жизненный цикл сервера, Docker и CI/CD

1. **`server/bot/index.ts`:**
   - Обновить `initBot(onStart?: () => void)` так, чтобы передать колбэк `onStart` в `bot.start({ onStart })` (вызывается `grammy` после успешного `getMe` и старта polling, не блокируя инициализацию).
2. **`server/fwo.ts`:**
   - Передать `() => { void announceStartupChangelog(); }` в `initBot(...)` после успешного подключения к БД и загрузки моделей.
3. **`server/helpers/channelHelper.ts`:**
   - Добавить helper `broadcastRichMessage(richMessage: InputRichMessage, chat?: number | string, message_thread_id?: number)` поверх `bot.api.sendRichMessage` с пробросом ошибки наружу (в отличие от `broadcast`, который глотает ошибки), чтобы `StartupChangelogService` обновлял БД только после успешной доставки.
4. **`.dockerignore`, `containers/Dockerfile.backend` и `docker-compose.yml`:**
   - В `.dockerignore` добавить исключение `!CHANGELOG.md` после правила `*.md`, чтобы `CHANGELOG.md` попадал в build-контекст (при этом `changelog.d/` в образ не копируется).
   - В `containers/Dockerfile.backend` (в stage `runner`) добавить `ARG BUILD_SHA=""`, `ENV BUILD_SHA=$BUILD_SHA`, `COPY CHANGELOG.md ./` и генерацию `.build-id` (из `BUILD_SHA` или sha256 исходников).
   - В `docker-compose.yml` пробросить `build.args.BUILD_SHA: ${BUILD_SHA:-}`.
5. **`.github/workflows/main.yml`:**
   - Добавить job `mergeChangelog` (`needs: buildAndLint`, `if: github.event_name == 'push' && github.ref == 'refs/heads/master'`, `permissions: contents: write`):
     - `actions/checkout@v4` с `ref: ${{ github.sha }}` (строго проверенный `buildAndLint` коммит, чтобы не подхватить непроверенный коммит с вершины `master`);
     - `oven-sh/setup-bun@v2`;
     - `bun run changelog:merge --sha=${GITHUB_SHA::7}`;
     - если `CHANGELOG.md` изменился — закоммитить и запушить fast-forward (`git push origin HEAD:refs/heads/master`) от `github-actions[bot]` (`docs(changelog): update CHANGELOG.md`);
     - экспортировать `outputs.build_sha` (SHA нового коммита, если был коммит, иначе `github.sha`).
   - Добавить prod-джобы `prodContainerFrontend` и `prodContainerBackend` (`environment: prod`, `needs: [buildAndLint, mergeChangelog]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/master'`):
     - `actions/checkout@v4` с `ref: ${{ needs.mergeChangelog.outputs.build_sha }}`, чтобы в образы (`ghcr.io/cathd/fwo-ui:latest`, `ghcr.io/cathd/fwo-backend:latest`) гарантированно попал коммит со свежим `CHANGELOG.md`;
     - в `prodContainerBackend` передать `context: .` и `build-args: BUILD_SHA=${{ needs.mergeChangelog.outputs.build_sha }}`.
   - В `testContainerBackend` (на PR / ветках != `master`) также передавать `context: .` и `BUILD_SHA=${{ github.sha }}`.
6. **`AGENTS.md`, `.github/pull_request_template.md`, `changelog.d/.gitkeep` и `CHANGELOG.md`:**
   - Создать `changelog.d/.gitkeep` и базовый `CHANGELOG.md` в корне репозитория.
   - В `AGENTS.md` и `.github/pull_request_template.md` добавить правило: для PR с пользовательскими изменениями создавать фрагмент `changelog.d/<slug>.md`.

---

## 4. Структура модулей (план реализации для PR #2)

- `scripts/merge-changelog.ts` + `scripts/merge-changelog.test.ts` — скрипт склейки `changelog.d/*.md` → `CHANGELOG.md` и его тесты.
- `changelog.d/.gitkeep`, `CHANGELOG.md` — базовая структура changelog в репозитории.
- `server/models/server-meta.ts` — Mongoose-модель `ServerMetaModel` (`server_meta`).
- `server/services/changelog/parser.ts` — чистые функции парсинга `CHANGELOG.md`, выбора неопубликованных секций и форматирования в Markdown для Telegram Rich Messages.
- `server/services/changelog/startupChangelog.ts` — сервис `announceStartupChangelog()`, чтение env-конфига, `resolveBuildId()`, чтение/сохранение `ServerMetaModel` и отправка через `broadcastRichMessage`.
- `server/services/changelog/parser.test.ts` — unit-тесты парсера и Markdown-форматтера.
- `server/services/changelog/startupChangelog.test.ts` — тесты жизненного цикла, первого запуска, повторного рестарта, технического апдейта и ошибок Telegram API.

---

## 5. Тест-план (обязательные сценарии в PR #2)

1. **Скрипт склейки (`scripts/merge-changelog.test.ts`):**
   - Отсутствие файлов в `changelog.d/` (кроме `.gitkeep` / `README.md`) — `CHANGELOG.md` не изменяется.
   - Склейка нескольких фрагментов `changelog.d/*.md` в одну новую секцию сверху `CHANGELOG.md` с группировкой по категориям и дедупликацией повторов.
   - Удаление обработанных фрагментов после успешной записи `CHANGELOG.md` и сохранение существующей истории ниже.
   - Создание `CHANGELOG.md` с заголовком `# Changelog`, если файла ещё не было.
2. **Парсер и форматтер (`parser.test.ts`):**
   - Парсинг нескольких именованных секций (`0.8.1`, `2026-12-19 (a1b2c3d)`) и игнорирование `## [Unreleased]`.
   - Форматирование заголовка: semver показывается игрокам (`Вышло обновление 0.8.1`), дата/SHA скрывается (`Вышло обновление`).
   - Группировка нескольких неопубликованных секций с момента `lastAnnouncedVersion` в единый список по категориям.
   - Защита от спама историей при отсутствии `lastAnnouncedVersion` в файле (берётся только верхняя секция).
   - Fallback «Улучшена серверная часть и стабильность» при пустом/отсутствующем `CHANGELOG.md` или отсутствии новых секций.
   - Сохранение GFM-разметки (`` `code` ``, `**bold**`, списки `-` / `*`) для Telegram Rich Messages и обрезка по `MAX_BULLETS` / лимиту длины пункта.
3. **Сервис публикации (`startupChangelog.test.ts`):**
   - Пропуск при `CHANGELOG_ENABLED=false` и по умолчанию в `NODE_ENV=test` / `development`.
   - Первый запуск при пустой БД: отправляется только верхняя секция, в БД сохраняется `lastBuildId` + `lastAnnouncedVersion`.
   - Повторный запуск с тем же `buildId`: сообщение не отправляется.
   - Новый `buildId` без новых секций в `CHANGELOG.md`: отправляется короткое сообщение «Улучшена серверная часть и стабильность».
   - Выбор `CHANGELOG_CHAT_ID` + валидного `CHANGELOG_THREAD_ID` и fallback на `BOT_CHAT_ID` / без `thread_id` при невалидном значении.
   - Ошибка Telegram API: состояние в БД не обновляется, исключение не роняет процесс.

---

## 6. Что НЕ входит в задачу

- LLM-генерация changelog внутри GitHub Actions (фрагменты `changelog.d/*.md` пишутся локальной LLM или вручную в PR).
- Веб-админка или команды бота для ручного редактирования/переотправки changelog.
- Отображение модалки «Что нового» внутри Mini App клиента (при желании может быть вынесено в отдельную фичу поверх того же `CHANGELOG.md`).
- Распределённый lock для multi-replica деплоев (на проде запускается один инстанс `server`).
