import { error } from '@sveltejs/kit';
import { client, createRequest, createWebSocket } from '$lib/api';

export const load = async ({ depends }) => {
  depends('app:character');
  const character = await createRequest(client.character.$get)({}).catch(() => {});

  if (!character) {
    return {
      character: undefined,
      socket: undefined,
    };
  }

  const socket = await createWebSocket().catch(() => undefined);

  if (!character) {
    return {
      character,
      socket,
    };
  }

  try {
    const connectedSocket = await createWebSocket();

    return {
      character,
      socket: connectedSocket,
    };
  } catch (e) {
    error(503, e instanceof Error ? e.message : 'Ошибка подключения к серверу');
  }
};
