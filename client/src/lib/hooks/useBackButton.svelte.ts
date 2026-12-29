import { backButton } from '@tma.js/sdk-svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const rootPaths = ['#/', '#/character', '#/lobby', '#/agora'];

export type UseBackButtonOptions = {
  // Called before the default back logic; return true to consume the back click.
  onBack?: () => boolean;
  // Reactive getter: while true the BackButton must stay visible (e.g. an open drawer).
  isForcedVisible?: () => boolean;
};

export const useBackButton = (fallbackPath = '#/character', options: UseBackButtonOptions = {}) => {
  function handleBack() {
    if (options.onBack?.()) {
      return;
    }

    if (history.length > 1) {
      history.back();
    } else {
      const parts = page.url.pathname.split('/').filter(Boolean);
      if (parts.length > 1) {
        goto(`#/${parts[0]}`);
      } else {
        goto(fallbackPath);
      }
    }
  }

  $effect(() => {
    if (!backButton.isSupported()) {
      return;
    }

    if (!backButton.isMounted()) {
      backButton.mount();
    }

    const isRoot = rootPaths.includes(page.url.hash);
    const forcedVisible = options.isForcedVisible?.() ?? false;

    if (isRoot && !forcedVisible) {
      backButton.hide();
    } else {
      backButton.show();
    }

    backButton.onClick(handleBack);

    return () => {
      backButton.offClick(handleBack);
    };
  });
};
