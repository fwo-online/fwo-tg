import { popup } from '$lib/components/Popup/popup.svelte';

export const makeRequest = async <T>(fn: () => T): Promise<Awaited<T | undefined>> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error) {
      popup.info({ message: e.message || 'Что-то пошло не так' });
    }
  }
};
