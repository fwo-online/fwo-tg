import { popup } from '$lib/components/Popup/popup.svelte';
import { getSocket } from '$lib/constext/socket';
import { createRequestRunner } from '$lib/utils/create-request.svelte';

export const leaveGame = createRequestRunner(async () => {
  const socket = getSocket();

  const res = await socket.emitWithAck('game:leave');
  if (res.error) {
    popup.info({ message: res.message });
  }
});
