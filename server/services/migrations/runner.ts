import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

export const MIGRATION_FILE_PATTERN = /^\d{8}_\d{3}_[a-z0-9_]+\.ts$/;
export const MIGRATIONS_COLLECTION = '_migrations';
export const DEFAULT_MIGRATIONS_DIR = path.resolve(import.meta.dir, '../../migrations');

export interface MigrationModule {
  id: string;
  up: () => Promise<void>;
}

export interface MigrationRecord {
  _id: string;
  appliedAt: Date;
}

export interface MigrationStore {
  getAppliedIds: () => Promise<Set<string>>;
  markApplied: (id: string, appliedAt: Date) => Promise<void>;
}

export interface MigrationLogger {
  log: (message: string) => void;
}

export interface RunMigrationsResult {
  applied: string[];
  skipped: number;
}

export function listMigrationFiles(dir: string = DEFAULT_MIGRATIONS_DIR): string[] {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && MIGRATION_FILE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export async function loadMigrationsFromDir(
  dir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationModule[]> {
  const files = listMigrationFiles(dir);
  const migrations: MigrationModule[] = [];

  for (const file of files) {
    const expectedId = file.replace(/\.ts$/, '');
    const fullPath = path.join(dir, file);
    const mod = (await import(pathToFileURL(fullPath).href)) as Partial<MigrationModule>;

    if (typeof mod.id !== 'string' || mod.id !== expectedId) {
      throw new Error(
        `Invalid migration "${file}": exported "id" must equal "${expectedId}", got "${String(mod.id)}"`,
      );
    }

    if (typeof mod.up !== 'function') {
      throw new Error(`Invalid migration "${file}": must export an async "up()" function`);
    }

    migrations.push({
      id: mod.id,
      up: mod.up,
    });
  }

  return migrations;
}

export function createMongooseMigrationStore(): MigrationStore {
  return {
    async getAppliedIds() {
      const db = mongoose.connection.db;
      if (!db) {
        throw new Error('MongoDB connection is not initialized');
      }
      const docs = await db
        .collection<MigrationRecord>(MIGRATIONS_COLLECTION)
        .find({}, { projection: { _id: 1 } })
        .toArray();
      return new Set(docs.map((doc) => doc._id));
    },
    async markApplied(id: string, appliedAt: Date) {
      const db = mongoose.connection.db;
      if (!db) {
        throw new Error('MongoDB connection is not initialized');
      }
      await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).insertOne({
        _id: id,
        appliedAt,
      });
    },
  };
}

export async function runMigrations(options: {
  migrations: MigrationModule[];
  store: MigrationStore;
  logger?: MigrationLogger;
  now?: () => Date;
}): Promise<RunMigrationsResult> {
  const logger = options.logger ?? console;
  const now = options.now ?? (() => new Date());

  const appliedIds = await options.store.getAppliedIds();
  const pending = options.migrations.filter((migration) => !appliedIds.has(migration.id));
  const skipped = options.migrations.length - pending.length;

  if (pending.length === 0) {
    logger.log('No pending migrations');
    return { applied: [], skipped };
  }

  const applied: string[] = [];

  for (const migration of pending) {
    logger.log(`Applying migration: ${migration.id}`);
    await migration.up();
    await options.store.markApplied(migration.id, now());
    applied.push(migration.id);
    logger.log(`Applied migration: ${migration.id}`);
  }

  return { applied, skipped };
}
