import type { Server } from '@fwo/server';
import type { ClientToServerMessage, ServerToClientMessage } from '@fwo/shared';
import { initData } from '@tma.js/sdk-svelte';
import { hc, type InferRequestType, type InferResponseType } from 'hono/client';
import { io, type Socket } from 'socket.io-client';
import { getRuntimeEnv } from '$lib/config';

const apiUrl = getRuntimeEnv('VITE_API_URL');

const getToken = () => {
  return `tma ${initData.raw()}`;
};

const socket = io(apiUrl, {
  autoConnect: false,
  auth: (cb) => cb({ authorization: getToken() }),
});

export const createWebSocket = async () => {
  return new Promise<Socket<ServerToClientMessage, ClientToServerMessage>>((resolve) => {
    if (socket.connected) {
      resolve(socket);
    } else {
      socket.connect();
      socket.io.on('open', () => {
        resolve(socket);
      });
    }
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
