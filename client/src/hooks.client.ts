import type { ClientInit } from '@sveltejs/kit';
import { retrieveLaunchParams } from '@tma.js/sdk-svelte';
import { initTMA } from '$lib/init';

export const init: ClientInit = async () => {
  const { startParam } = retrieveLaunchParams();
  await initTMA(startParam === 'debug' || import.meta.env.DEV);
  window.location.replace(startParam === 'help' ? '/#/help' : '/#');
};
