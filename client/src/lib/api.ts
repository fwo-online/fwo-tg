import type { Server } from '@fwo/server';
import type { ClientToServerMessage, ServerToClientMessage } from '@fwo/shared';
import { initData } from '@tma.js/sdk-svelte';
import { hc, type InferRequestType, type InferResponseType } from 'hono/client';
import { io, type Socket } from 'socket.io-client';
import { goto } from '$app/navigation';
import { getRuntimeEnv, getSocketUrl } from '$lib/config';
import { attachReconnectListeners, handleSocketDisconnect } from '$lib/utils/socket-lifecycle';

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

socket.on('disconnect', (reason) => {
  handleSocketDisconnect(reason, {
    onServerDisconnect: () => {
      // `io server disconnect` is sent only when the server explicitly disconnects the namespace
      // (eviction by a newer connection; graceful shutdown closes the transport instead).
      console.warn('Socket disconnected by server: session replaced by another connection');
      void goto('#/connection-error', { replaceState: true }).catch((error) =>
        console.warn('Failed to open connection error page:', error),
      );
    },
    onOtherDisconnect: (reason) => {
      console.log(`Socket disconnected: ${reason}`);
    },
  });
});

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  attachReconnectListeners(socket, document, window);
}

const WS_CONNECT_TIMEOUT_MS = 15000;

export const createWebSocket = async (timeoutMs = WS_CONNECT_TIMEOUT_MS) => {
  return new Promise<Socket<ServerToClientMessage, ClientToServerMessage>>((resolve, reject) => {
    if (socket.connected) {
      resolve(socket);
      return;
    }

    let lastError: Error | undefined;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
    };

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };

    const onConnectError = (err: Error) => {
      lastError = err;
      // Transient transport errors keep socket.active === true while Socket.IO retries;
      // keep waiting up to timeoutMs so game pages do not mount with an unconnected socket.
      if (socket.active) {
        return;
      }

      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => {
      cleanup();
      socket.disconnect();
      reject(lastError ?? new Error('Не удалось подключиться к серверу'));
    }, timeoutMs);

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

export class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

export const createRequest =
  <T extends (args: any) => any>(method: T) =>
  async (args: InferRequestType<T>): Promise<InferResponseType<T>> => {
    const res = await method(args);
    if (res.ok) {
      return await res.json();
    }

    throw new RequestError(res.status, await res.text());
  };
