import { error } from '@sveltejs/kit';
import { client, createRequest, createWebSocket, socket } from '$lib/api';

export const load = async ({ depends }) => {
  depends('app:character');
  const character = await createRequest(client.character.$get)({}).catch(() => {});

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
