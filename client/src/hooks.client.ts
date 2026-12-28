import type { ClientInit } from '@sveltejs/kit';
import { retrieveLaunchParams } from '@tma.js/sdk-svelte';
import { initTMA } from '$lib/init';

export const init: ClientInit = async () => {
  // @tma.js этой версии не камелкейсит ключи launch-параметров.
  const { tgWebAppStartParam: startParam } = retrieveLaunchParams();
  await initTMA(startParam === 'debug' || import.meta.env.DEV);

  const url = new URL(window.location.href);
  url.hash = startParam === 'help' ? '#/help' : '#/';
  window.history.replaceState(window.history.state, '', url);
};
