import { redirect } from '@sveltejs/kit';
import { client, createRequest, createWebSocket, RequestError } from '$lib/api';

export const load = async ({ depends, url }) => {
  depends('app:character');

  const hashPath = url.hash.split('?')[0];

  if (hashPath === '#/error') {
    return {
      character: undefined,
      socket: undefined,
    };
  }

  try {
    const character = await createRequest(client.character.$get)({});
    const socket = await createWebSocket();

    return {
      character,
      socket,
    };
  } catch (e) {
    if (hashPath === '#/help') {
      return {
        character: undefined,
        socket: undefined,
      };
    }

    if (e instanceof RequestError && e.status === 404) {
      if (hashPath === '#/create' || hashPath === '#/help') {
        return {
          character: undefined,
          socket: undefined,
        };
      }

      redirect(307, '#/create');
    }

    redirect(307, '#/error');
  }
};
