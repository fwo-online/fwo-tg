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

  return {
    character,
    socket,
  };
};
