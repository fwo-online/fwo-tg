const MOBILE_PLATFORMS = new Set(['ios', 'android', 'android_x']);

export const FULLSCREEN_SETTING_KEY = 'fwo:fullscreen';

export type FullscreenStorage = Pick<Storage, 'getItem' | 'setItem'>;
export type FullscreenAction = 'fullscreen' | 'expand';

/**
 * Request fullscreen only on mobile Telegram clients. Telegram Desktop (tdesktop/macos)
 * and web builds open the Mini App expanded already and may crash their WebView on
 * `requestFullscreen`.
 */
export function shouldRequestFullscreen(platform: string | undefined): boolean {
  return platform !== undefined && MOBILE_PLATFORMS.has(platform);
}

function getDefaultStorage(): FullscreenStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the «Полноэкранный режим» preference. Default is enabled (`true`);
 * only an explicit `'0'` disables fullscreen. Storage failures fall back to default.
 */
export function isFullscreenEnabled(storage?: FullscreenStorage): boolean {
  const store = storage ?? getDefaultStorage();
  if (!store) {
    return true;
  }

  try {
    return store.getItem(FULLSCREEN_SETTING_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setFullscreenEnabled(enabled: boolean, storage?: FullscreenStorage): void {
  const store = storage ?? getDefaultStorage();
  if (!store) {
    return;
  }

  try {
    store.setItem(FULLSCREEN_SETTING_KEY, enabled ? '1' : '0');
  } catch {
    // Preference persistence is best-effort (private mode / disabled storage).
  }
}

export function resolveFullscreenAction(
  platform: string | undefined,
  enabled: boolean,
): FullscreenAction {
  return enabled && shouldRequestFullscreen(platform) ? 'fullscreen' : 'expand';
}
