# Database Migrations

Файлы миграций именуются строго в формате `<YYYYMMDD>_<NNN>_<slug>.ts` (например, `20260401_001_migrate_active.ts`) и выполняются в лексикографическом порядке командой `bun run migrate`.

Каждый файл должен экспортировать `id` (совпадающий с именем файла без `.ts`) и `async function up(): Promise<void>`:

```ts
export const id = '20260401_001_example';

export async function up(): Promise<void> {
  // идемпотентные изменения БД
}
```
