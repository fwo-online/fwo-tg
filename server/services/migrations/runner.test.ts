import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  listMigrationFiles,
  loadMigrationsFromDir,
  type MigrationModule,
  type MigrationStore,
  runMigrations,
} from '@/services/migrations/runner';

const tempDirs: string[] = [];

function createTempDir(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fwo-migrations-test-'));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content, 'utf8');
  }
  return dir;
}

function createMemoryStore(initialIds: string[] = []) {
  const records = new Map<string, Date>(
    initialIds.map((id) => [id, new Date('2026-01-01T00:00:00Z')]),
  );

  const store: MigrationStore = {
    async getAppliedIds() {
      return new Set(records.keys());
    },
    async markApplied(id, appliedAt) {
      records.set(id, appliedAt);
    },
  };

  return { store, records };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe('listMigrationFiles & loadMigrationsFromDir', () => {
  it('returns empty list when directory does not exist', async () => {
    const missingDir = path.join(tmpdir(), `fwo-missing-${Date.now()}`);
    expect(listMigrationFiles(missingDir)).toEqual([]);
    expect(await loadMigrationsFromDir(missingDir)).toEqual([]);
  });

  it('discovers matching migration files sorted lexicographically and ignores others', async () => {
    const dir = createTempDir({
      '.gitkeep': '',
      'README.md': '# Migrations',
      'helper.ts': 'export const helper = true;',
      '20260402_001_second.ts':
        "export const id = '20260402_001_second'; export async function up() {}",
      '20260401_002_first_b.ts':
        "export const id = '20260401_002_first_b'; export async function up() {}",
      '20260401_001_first_a.ts':
        "export const id = '20260401_001_first_a'; export async function up() {}",
    });
    mkdirSync(path.join(dir, '20260403_001_dir.ts'));

    const migrations = await loadMigrationsFromDir(dir);
    expect(migrations.map((m) => m.id)).toEqual([
      '20260401_001_first_a',
      '20260401_002_first_b',
      '20260402_001_second',
    ]);
  });

  it('throws when exported id does not match filename', async () => {
    const dir = createTempDir({
      '20260401_001_mismatch.ts': "export const id = 'wrong_id'; export async function up() {}",
    });

    await expect(loadMigrationsFromDir(dir)).rejects.toThrow('exported "id" must equal');
  });

  it('throws when up() function is missing', async () => {
    const dir = createTempDir({
      '20260401_001_no_up.ts': "export const id = '20260401_001_no_up';",
    });

    await expect(loadMigrationsFromDir(dir)).rejects.toThrow(
      'must export an async "up()" function',
    );
  });
});

describe('runMigrations', () => {
  it('logs "No pending migrations" when all migrations are already applied', async () => {
    const logs: string[] = [];
    const executed: string[] = [];
    const { store } = createMemoryStore(['20260401_001_init']);
    const migrations: MigrationModule[] = [
      {
        id: '20260401_001_init',
        async up() {
          executed.push('20260401_001_init');
        },
      },
    ];

    const result = await runMigrations({
      migrations,
      store,
      logger: { log: (msg) => logs.push(msg) },
    });

    expect(result).toEqual({ applied: [], skipped: 1 });
    expect(executed).toEqual([]);
    expect(logs).toEqual(['No pending migrations']);
  });

  it('runs only pending migrations sequentially and records appliedAt', async () => {
    const executed: string[] = [];
    const { store, records } = createMemoryStore(['20260401_001_old']);
    const fixedDate = new Date('2026-12-26T10:00:00Z');
    const migrations: MigrationModule[] = [
      {
        id: '20260401_001_old',
        async up() {
          executed.push('old');
        },
      },
      {
        id: '20260401_002_first',
        async up() {
          executed.push('first');
        },
      },
      {
        id: '20260402_001_second',
        async up() {
          executed.push('second');
        },
      },
    ];

    const result = await runMigrations({
      migrations,
      store,
      logger: { log: () => {} },
      now: () => fixedDate,
    });

    expect(result).toEqual({
      applied: ['20260401_002_first', '20260402_001_second'],
      skipped: 1,
    });
    expect(executed).toEqual(['first', 'second']);
    expect(records.get('20260401_002_first')).toEqual(fixedDate);
    expect(records.get('20260402_001_second')).toEqual(fixedDate);
  });

  it('stops on error without recording the failed migration or running subsequent ones', async () => {
    const executed: string[] = [];
    const { store, records } = createMemoryStore();
    const migrations: MigrationModule[] = [
      {
        id: '20260401_001_ok',
        async up() {
          executed.push('ok');
        },
      },
      {
        id: '20260401_002_boom',
        async up() {
          executed.push('boom');
          throw new Error('DB write failed');
        },
      },
      {
        id: '20260401_003_never',
        async up() {
          executed.push('never');
        },
      },
    ];

    await expect(
      runMigrations({
        migrations,
        store,
        logger: { log: () => {} },
      }),
    ).rejects.toThrow('DB write failed');

    expect(executed).toEqual(['ok', 'boom']);
    expect(records.has('20260401_001_ok')).toBe(true);
    expect(records.has('20260401_002_boom')).toBe(false);
    expect(records.has('20260401_003_never')).toBe(false);
  });
});
