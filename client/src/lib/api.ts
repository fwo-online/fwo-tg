import type { Server } from '@fwo/server';
import type { ClientToServerMessage, ServerToClientMessage } from '@fwo/shared';
import { initData } from '@tma.js/sdk-svelte';
import { hc, type InferRequestType, type InferResponseType } from 'hono/client';
import { io, type Socket } from 'socket.io-client';
import { getRuntimeEnv, getSocketUrl } from '$lib/config';

const apiUrl = getRuntimeEnv('VITE_API_URL');
const socketUrl = getSocketUrl(apiUrl);

const getToken = () => {
  return `tma ${initData.raw()}`;
};

export const socket: Socket<ServerToClientMessage, ClientToServerMessage> = io(socketUrl, {
  autoConnect: false,
  auth: (cb) => cb({ authorization: getToken() }),
});

socket.on('connect_error', (err) => {
  console.error('Socket connect_error:', err.message);
});

export const createWebSocket = async () => {
  return new Promise<Socket<ServerToClientMessage, ClientToServerMessage>>((resolve, reject) => {
    if (socket.connected) {
      resolve(socket);
      return;
    }

    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
    };

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };

    const onConnectError = (err: Error) => {
      // Transient transport errors keep socket.active === true while Socket.IO retries;
      // keep waiting so game pages do not mount with an unconnected socket.
      if (socket.active) {
        return;
      }

      cleanup();
      reject(err);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    socket.connect();
  });
};

export const client = hc<Server>(apiUrl ?? '/api', {
  headers: () => ({
    Authorization: getToken(),
  }),
});

export const createRequest =
  <T extends (args: any) => any>(method: T) =>
  async (args: InferRequestType<T>): Promise<InferResponseType<T>> => {
    const res = await method(args);
    if (res.ok) {
      return await res.json();
    }

    throw new Error(await res.text());
  };
