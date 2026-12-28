import type { ClientInit } from '@sveltejs/kit';
import { retrieveLaunchParams } from '@tma.js/sdk-svelte';
import { initTMA } from '$lib/init';
import { resolveStartHash } from '$lib/navigation';

export const init: ClientInit = async () => {
  // @tma.js этой версии не камелкейсит ключи launch-параметров.
  const { tgWebAppStartParam: startParam, tgWebAppPlatform: platform } = retrieveLaunchParams();
  await initTMA(startParam === 'debug' || import.meta.env.DEV, platform);

  const url = new URL(window.location.href);
  url.hash = resolveStartHash(startParam);
  window.history.replaceState(window.history.state, '', url);
};
