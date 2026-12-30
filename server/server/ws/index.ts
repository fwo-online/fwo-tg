import type { ClientToServerMessage, ServerToClientMessage } from '@fwo/shared';
import type { DefaultEventsMap, Server as IOServer, Socket as IOSocket } from 'socket.io';
import type { CharacterService } from '@/arena/CharacterService';
import { registerActiveConnection, releaseActiveConnection } from '@/server/utils/activeConnectons';
import * as character from './character';
import * as forest from './forest';
import * as game from './game';
import * as lobby from './lobby';
import * as tower from './tower';

export type Server = IOServer<
  ClientToServerMessage,
  ServerToClientMessage,
  DefaultEventsMap,
  { character: CharacterService }
>;
export type Socket = IOSocket<
  ClientToServerMessage,
  ServerToClientMessage,
  DefaultEventsMap,
  { character: CharacterService }
>;

export const middleware = (io: Server) => (socket: Socket, next: (error?: Error) => void) => {
  character.middleware(io, socket, next);
};

export const onCreate = (io: Server) => {
  game.onCreate(io);
  lobby.onCreate(io);
  tower.onCreate(io);
  forest.onCreate(io);
};

export const onConnection = (io: Server, socket: Socket) => {
  registerActiveConnection(socket, socket.data.character.owner);

  socket.on('disconnect', (reason) => {
    console.log(`ws disconnect: owner=${socket.data.character?.owner} reason=${reason}`);
    releaseActiveConnection(socket);
  });

  character.onConnection(io, socket);
  lobby.onConnection(io, socket);
  game.onConnection(io, socket);
  tower.onConnection(io, socket);
  forest.onConnection(io, socket);
};
