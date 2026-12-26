import mongoose, { type ConnectOptions } from 'mongoose';
import {
  createMongooseMigrationStore,
  loadMigrationsFromDir,
  runMigrations,
} from '@/services/migrations/runner';

const SERVER_SELECTION_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  const uri = process.env.MONGO;
  if (!uri) {
    throw new Error('MONGO environment variable is not defined');
  }

  const options: ConnectOptions = {
    retryWrites: true,
    w: 'majority',
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
  };

  if (process.env.NODE_ENV === 'production') {
    options.authSource = 'admin';
  }

  await mongoose.connect(uri, options);

  try {
    const migrations = await loadMigrationsFromDir();
    await runMigrations({
      migrations,
      store: createMongooseMigrationStore(),
    });
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error('Migration failed:', error);
  process.exit(1);
});
