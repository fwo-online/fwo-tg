import { redirect } from '@sveltejs/kit';
import { client, createRequest, createWebSocket, RequestError } from '$lib/api';
import { getHashPath, isLayoutBypassRoute, resolveLayoutFailure } from '$lib/navigation';

export const load = async ({ depends, url }) => {
  depends('app:character');

  const hashPath = getHashPath(url.hash);

  if (isLayoutBypassRoute(hashPath)) {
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
    const status = e instanceof RequestError ? e.status : undefined;
    const action = resolveLayoutFailure(hashPath, status);

    if (action === 'guest') {
      return {
        character: undefined,
        socket: undefined,
      };
    }

    redirect(307, action);
  }
};
