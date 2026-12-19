import type { ClientInit } from '@sveltejs/kit';
import { retrieveLaunchParams } from '@tma.js/sdk-svelte';
import { initTMA } from '$lib/init';

export const init: ClientInit = async () => {
  // @tma.js этой версии не камелкейсит ключи launch-параметров.
  const { tgWebAppStartParam: startParam } = retrieveLaunchParams();
  await initTMA(startParam === 'debug' || import.meta.env.DEV);

  window.location.hash = startParam === 'help' ? '/help' : '/';
};
