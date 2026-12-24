# Спецификация: Автоматическая публикация changelog в Telegram при обновлении сервера

- **Статус:** Реализовано
- **Затрагиваемые слои:** `server`, `changelog.d/`, `AGENTS.md`, `.github/pull_request_template.md`, `.dockerignore`, `containers/Dockerfile.backend`, `docker-compose.yml`, `.github/workflows/main.yml`

---

## 1. Проблема и цель

После выката новой версии сервера игроки не получают уведомление о том, что в игре обновилось: какие появились фичи, исправления, правки баланса или технические улучшения. При этом в репозитории уже есть инфраструктура рассылки в Telegram через `grammy` (`server/helpers/channelHelper.ts`), а при локальной разработке участники используют LLM, которая может формулировать короткий changelog прямо во время подготовки PR (без необходимости держать LLM-ключи в GitHub Actions и без автокоммитов из CI в защищённый `master`).

**Цели:**
1. Наполнять changelog без LLM в CI, без push в защищённый `master` и без merge-конфликтов между параллельными PR (через файлы-фрагменты `changelog.d/<YYYY-MM-DD>-<slug>.md`, читаемые сервером напрямую).
2. При запуске новой версии сервера в `production` автоматически публиковать короткий и понятный игрокам changelog в Telegram-чат (или выделенный топик), без ручного нажатия кнопок при деплое.
3. Объединять все новые фрагменты `changelog.d/*.md`, накопившиеся с прошлого анонса, в одно компактное сообщение.
4. При чисто технических обновлениях (рефакторинг, тесты, инфраструктура, фиксы без фрагментов в `changelog.d/`) публиковать краткое уведомление со строкой **«Улучшена серверная часть и стабильность»**.
5. Гарантировать идемпотентность: обычные перезапуски контейнера того же образа не должны приводить к повторной отправке сообщения.

---

## 2. Архитектура решения

### 2.1. Фрагменты `changelog.d/*.md` (без автокоммита в `master`)

Чтобы локальные LLM и авторы PR могли писать понятный игрокам changelog прямо в PR, параллельные PR никогда не конфликтовали, а CI не требовал обхода Branch Protection на `master`, используется прямое чтение `changelog.d/`:

- В `AGENTS.md` и `.github/pull_request_template.md` закреплено правило:
  - Если PR содержит изменения для игроков (фичи, баланс, интерфейс, исправления багов) — создать отдельный файл `changelog.d/<YYYY-MM-DD>-<slug>.md` (1–3 коротких пункта списком `- ...`).
  - Если PR чисто технический (`docs`, `refactor`, `test`, `chore`, `ci` без видимых изменений для игроков) — файл в `changelog.d/` **не создавать**.
- Формат файла-фрагмента:

```markdown
### Новое
- Добавлен внутриигровой справочник `/help`

### Исправления
- Дебафф блокировки лечения больше не накладывается при промахе
```

- Категории в фиксированном порядке отображения:

| Подзаголовок в `changelog.d/*.md` | Заголовок в Telegram |
|---|---|
| `### Новое` | `✨ Новое` |
| `### Баланс` | `⚖️ Баланс` |
| `### Интерфейс` | `🎨 Интерфейс` |
| `### Исправления` | `🐛 Исправления` |
| `### Серверная часть` | `⚙️ Серверная часть` |

Пункты без заголовка категории попадают в `Новое`.

---

### 2.2. Идентификатор билда (`buildId`)

Чтобы сервер различал **выкат нового образа** и **обычный рестарт того же контейнера**, используется `resolveBuildId()`:

1. `process.env.BUILD_SHA?.trim()` — основной источник. Запекается в Docker-образ при сборке в CI через `ARG BUILD_SHA` / `ENV BUILD_SHA=$BUILD_SHA` (обрезается до первых 12 символов).
2. Файл `.build-id` в корне образа — генерируется в `Dockerfile.backend` на этапе сборки (из `BUILD_SHA`, либо из sha256-хеша исходников `server/`, `shared/`, `changelog.d/`, `package.json`, если `BUILD_SHA` не передан). Это позволяет отличать новую пересборку от рестарта даже без `BUILD_SHA` и без новых фрагментов.
3. Fallback (локальный запуск без Docker и `BUILD_SHA`): детерминированный `Bun.hash` от содержимого `changelog.d/*.md`.

---

### 2.3. Хранение состояния в MongoDB и идемпотентность

Используется Mongoose-модель `ServerMetaModel` (`server/models/server-meta.ts`, коллекция `server_meta`), документ с `_id: 'startup_changelog'`:

```ts
export interface StartupChangelogMeta {
  _id: 'startup_changelog';
  lastBuildId: string | null;   // последний успешно анонсированный buildId
  announcedFiles?: string[];    // имена уже анонсированных файлов из changelog.d/
  lastAnnouncedAt: Date | null; // время последней публикации
}
```

#### Алгоритм при старте сервера

1. **Проверка флага:** если `CHANGELOG_ENABLED` выключен (по умолчанию выключен вне `NODE_ENV === 'production'`), выходим.
2. **Чтение фрагментов и `buildId`:** читаем отсортированный список `*.md` файлов из `CHANGELOG_DIR` (игнорируя скрытые файлы, `README.md` и поддиректории), вычисляем `currentBuildId = resolveBuildId(fragments, env)`.
3. **Проверка рестарта:** читаем документ `_id: 'startup_changelog'` из MongoDB. Если `meta?.lastBuildId === currentBuildId` — это рестарт того же образа, выходим без отправки.
4. **Выбор неопубликованных фрагментов (`selectUnannouncedFragments`):**
   - **Первый запуск (`meta === null`):** чтобы не вывалить в чат всю историю, берём только самый свежий (последний по алфавиту) фрагмент из `changelog.d/`, но в `announcedFiles` записываем все присутствующие файлы.
   - **Обновление со старой схемы (`meta !== null`, но `meta.announcedFiles` отсутствует):** не переотправляем старые файлы, отправляем техническое обновление и фиксируем текущие файлы как baseline `announcedFiles`.
   - **Обычный деплой (`meta.lastBuildId !== currentBuildId`):** выбираем все файлы из `changelog.d/`, которых ещё нет в `meta.announcedFiles`, и объединяем их пункты по категориям с дедупликацией.
   - **Техническое обновление без новых фрагментов:** если новых файлов нет (или в них только категория `Серверная часть`), формируем короткое сообщение `## 🛠 Обновление сервера`.
5. **Отправка и сохранение состояния (внутри `try / catch`):**
   - Отправляем сообщение через `broadcastRichMessage({ markdown })`.
   - **Успех:** сохраняем (`upsert`) `lastBuildId`, `announcedFiles` (объединение старых и текущих имён файлов) и `lastAnnouncedAt`.
   - **Ошибка Telegram API:** логируем `console.error`, состояние в БД **не обновляем** (при следующем рестарте повторит попытку), исключение не блокирует запуск сервера.

---

### 2.4. Формат сообщения в Telegram

Отправка выполняется через **Telegram Rich Messages** (Bot API 10.1+): метод `bot.api.sendRichMessage(chatId, { markdown }, { message_thread_id })`.

**Почему `sendRichMessage({ markdown })`:** Rich Messages нативно поддерживают GitHub Flavored Markdown (заголовки `##` / `###`, списки `- ...`, `` `inline code` ``, `**жирный**`, `_курсив_` и т.д., лимит до 32 768 символов) — не требуется ручная конвертация Markdown → HTML и экранирование символов как в `MarkdownV2`.

#### Вариант 1: обновление с пользовательскими изменениями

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

```markdown
## 🛠 Обновление сервера

- Улучшена серверная часть и стабильность
```

#### Ограничение размера («короткий changelog»)

- `MAX_BULLETS = 12` — максимум пунктов в одном сообщении, каждый пункт ограничен 250 символами.
- При превышении лимита оставшиеся пункты обрезаются, в конец добавляется строка `…и ещё N изменений`.

---

### 2.5. Конфигурация (ENV-переменные)

| Переменная | По умолчанию | Описание |
|---|---|---|
| `CHANGELOG_ENABLED` | `true` при `NODE_ENV === 'production'`, иначе `false` | Явное включение/отключение анонсов (`true` / `false`) |
| `CHANGELOG_CHAT_ID` | `BOT_CHAT_ID` (`process.env.BOT_CHATID \|\| -1001483444452`) | ID чата/канала Telegram для публикации обновлений |
| `CHANGELOG_THREAD_ID` | `undefined` | Опциональный `message_thread_id` топика форума; при невалидном значении пишется warning и отправка идёт без `message_thread_id` |
| `CHANGELOG_DIR` | `<repo-root>/changelog.d` (через `import.meta.dir`, fallback на `<cwd>/changelog.d`) | Путь к директории с фрагментами changelog |
| `BUILD_SHA` | *(запекается в образ через Docker `ARG` / `.build-id`)* | Идентификатор текущего билда |

Все переменные документируются в `server/.env.example`.

---

### 2.6. Интеграция в жизненный цикл сервера, Docker и CI/CD

1. **`server/bot/index.ts` и `server/fwo.ts`:**
   - `initBot(onStart?: () => void)` передаёт `onStart` в `bot.start({ onStart })`; `server/fwo.ts` запускает `() => { void announceStartupChangelog(); }`.
2. **`server/helpers/channelHelper.ts`:**
   - Helper `broadcastRichMessage(richMessage: InputRichMessage, chat?: number | string, message_thread_id?: number)` поверх `bot.api.sendRichMessage` с пробросом ошибки наружу.
3. **`.dockerignore`, `containers/Dockerfile.backend` и `docker-compose.yml`:**
   - В `.dockerignore` добавлены `!changelog.d` и `!changelog.d/**` после `*.md`, чтобы фрагменты попадали в build-контекст.
   - В `containers/Dockerfile.backend` (stage `runner`) копируется `changelog.d/`, пробрасывается `ARG BUILD_SHA=""` / `ENV BUILD_SHA=$BUILD_SHA` и генерируется `.build-id`.
   - В `docker-compose.yml` пробрасывается `build.args.BUILD_SHA: ${BUILD_SHA:-}`.
4. **`.github/workflows/main.yml`:**
   - Никаких автокоммитов и `git push` в защищённый `master` не выполняется.
   - `prodContainerFrontend` (`ghcr.io/cathd/fwo-ui:latest`) и `prodContainerBackend` (`ghcr.io/cathd/fwo-backend:latest`) запускаются на `push` в `master` после `buildAndLint`, чекаутят строго проверенный `${{ github.sha }}` и передают `BUILD_SHA=${{ github.sha }}` в backend-образ.
   - `testContainerBackend` (на PR / ветках != `master`) аналогично передаёт `context: .` и `BUILD_SHA=${{ github.sha }}`.

---

## 3. Структура модулей

- `changelog.d/.gitkeep` — директория с фрагментами пользовательских изменений.
- `server/models/server-meta.ts` — Mongoose-модель `ServerMetaModel` (`server_meta`).
- `server/services/changelog/parser.ts` — выбор неопубликованных фрагментов и форматирование в GFM Markdown для Telegram Rich Messages.
- `server/services/changelog/startupChangelog.ts` — чтение `changelog.d/*.md`, `resolveBuildId()`, чтение/сохранение `ServerMetaModel` и отправка через `broadcastRichMessage`.
- `server/services/changelog/parser.test.ts` — unit-тесты отбора фрагментов и Markdown-форматтера.
- `server/services/changelog/startupChangelog.test.ts` — тесты чтения директории, первого запуска, миграции со старой схемы, повторного рестарта, технического апдейта и ошибок Telegram API.
