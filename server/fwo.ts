import { Server as Engine } from '@socket.io/bun-engine';
import { Server } from 'socket.io';
import { initAchievementSubscriber } from '@/arena/AchievementService';
import { initBot } from '@/bot';
import { initGameChannel } from '@/helpers/channelHelper';
import { scheduleResetContracts } from '@/helpers/contractsHelper';
import { scheduleResetTower } from '@/helpers/towerHelper';
import { connect } from '@/models';
import { ItemModel } from '@/models/item';
import { ItemSetModel } from '@/models/item-set';
import { app } from '@/server';
import { middleware, onConnection, onCreate } from '@/server/ws';
import { announceStartupChangelog } from '@/services/changelog/startupChangelog';
import { registerGlobals } from '@/utils/registerGlobals';

console.log(`Starting Bun v${Bun.version} with ${process.env.NODE_ENV} mode`);
// DB connection
void connect(async () => {
  console.log('db online');
  await ItemModel.load();
  await ItemSetModel.load();

  initGameChannel();
  scheduleResetTower();
  scheduleResetContracts();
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

Bun.serve({
  port: 3000,
  ...engine.handler(),
  fetch: app.fetch,
});
