import { Server as Engine } from '@socket.io/bun-engine';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { initAchievementSubscriber } from '@/arena/AchievementService';
import { bot, initBot } from '@/bot';
import { initGameChannel } from '@/helpers/channelHelper';
import { scheduleResetContracts } from '@/helpers/contractsHelper';
import { scheduleCleanupGameTopics } from '@/helpers/topicCleanupHelper';
import { scheduleResetTower } from '@/helpers/towerHelper';
import { connect } from '@/models';
import { ItemModel } from '@/models/item';
import { ItemSetModel } from '@/models/item-set';
import { app } from '@/server';
import { middleware, onConnection, onCreate } from '@/server/ws';
import { announceStartupChangelog } from '@/services/changelog/startupChangelog';
import { initMaintenance, maintenanceService } from '@/services/maintenance';
import { registerGlobals } from '@/utils/registerGlobals';

console.log(`Starting Bun v${Bun.version} with ${process.env.NODE_ENV} mode`);
// DB connection
void connect(async () => {
  console.log('db online');
  await ItemModel.load();
  await ItemSetModel.load();

  initGameChannel();
  initMaintenance();
  scheduleResetTower();
  scheduleResetContracts();
  scheduleCleanupGameTopics();
  initAchievementSubscriber();

  await initBot(() => {
    void announceStartupChangelog();
  });
});

registerGlobals();

const io = new Server({
  connectionStateRecovery: {},
});

const engine = new Engine({
  path: '/socket.io/',
  pingInterval: 10000,
});

io.bind(engine);

engine.on('connection_error', (err) => {
  console.warn(`socket.io connection_error: ${err.message} (${err.code})`, err.context);
});

onCreate(io);
io.use(middleware(io));

io.on('connection', (socket) => {
  onConnection(io, socket);
});

app.all('/socket.io/', (c) => {
  return engine.handleRequest(c.req.raw, c.env as Parameters<Engine['handleRequest']>[1]);
});

const httpServer = Bun.serve({
  port: 3000,
  ...engine.handler(),
  fetch: app.fetch,
});

const SHUTDOWN_TIMEOUT_MS = 8_000;
const PENDING_WORK_SHUTDOWN_TIMEOUT_MS = 5_000;
let isShuttingDown = false;

async function gracefulProcessExit(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}, starting graceful shutdown...`);
  maintenanceService.startDrain();

  const forceExitTimer = setTimeout(() => {
    console.error(`Graceful shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms, forcing exit`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  try {
    await bot.stop();
  } catch (error) {
    console.error('Error stopping Telegram bot during shutdown:', error);
  }

  try {
    await io.close();
  } catch (error) {
    console.error('Error closing Socket.IO server during shutdown:', error);
  }

  try {
    await httpServer.stop();
  } catch (error) {
    console.error('Error stopping HTTP server during shutdown:', error);
  }

  try {
    const flushed = await maintenanceService.waitForPendingWork(PENDING_WORK_SHUTDOWN_TIMEOUT_MS);
    if (!flushed) {
      console.warn(
        `Timed out waiting for pending DB writes after ${PENDING_WORK_SHUTDOWN_TIMEOUT_MS}ms`,
      );
    }
  } catch (error) {
    console.error('Error waiting for pending DB writes during shutdown:', error);
  }

  try {
    await mongoose.disconnect();
  } catch (error) {
    console.error('Error disconnecting MongoDB during shutdown:', error);
  }

  clearTimeout(forceExitTimer);
  console.log('Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => {
  void gracefulProcessExit('SIGTERM');
});

process.on('SIGINT', () => {
  void gracefulProcessExit('SIGINT');
});
