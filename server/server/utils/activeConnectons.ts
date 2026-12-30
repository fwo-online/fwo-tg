import type { Socket } from '@/server/ws';

export const activeConnections = new Map<string, Socket>();

export const registerActiveConnection = (socket: Socket, userID: string) => {
  const previousSocket = activeConnections.get(userID);

  activeConnections.set(userID, socket);

  if (previousSocket && previousSocket !== socket) {
    previousSocket.disconnect(true);
  }
};

export const releaseActiveConnection = (socket: Socket) => {
  const owner = socket.data.character?.owner;
  if (!owner) {
    return;
  }

  if (activeConnections.get(owner) === socket) {
    activeConnections.delete(owner);
  }
};
