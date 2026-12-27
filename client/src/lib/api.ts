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

const socket: Socket<ServerToClientMessage, ClientToServerMessage> = io(socketUrl, {
  autoConnect: false,
  auth: (cb) => cb({ authorization: getToken() }),
});

socket.on('connect_error', (err) => {
  console.error('Socket connect_error:', err.message);
});

export const createWebSocket = async () => {
  return new Promise<Socket<ServerToClientMessage, ClientToServerMessage>>((resolve) => {
    if (socket.connected) {
      resolve(socket);
      return;
    }

    const onDone = () => {
      socket.off('connect', onDone);
      socket.off('connect_error', onDone);
      resolve(socket);
    };

    socket.once('connect', onDone);
    socket.once('connect_error', onDone);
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
