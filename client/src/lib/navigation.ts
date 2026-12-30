/**
 * Maps the Telegram launch param (`tgWebAppStartParam`) to the initial hash route.
 * Only `help` is treated as a deep-link; everything else (including `debug`) opens the hub.
 */
export function resolveStartHash(startParam: string | undefined): '#/help' | '#/' {
  return startParam === 'help' ? '#/help' : '#/';
}

/** Extracts the route path from a hash, dropping its query string. */
export function getHashPath(hash: string): string {
  return hash.split('?')[0];
}

/** Routes that must render even when character/socket loading fails. */
export function isLayoutBypassRoute(hashPath: string): boolean {
  return hashPath === '#/error' || hashPath === '#/connection-error';
}

export type LayoutFailureAction = 'guest' | '#/create' | '#/error';

/**
 * Decides what to do when loading the character/socket in the root layout fails:
 * - `#/help` is always available without a session;
 * - a missing character (`404`) goes to `#/create` (and `#/create` itself stays accessible);
 * - any other failure goes to `#/error`.
 */
export function resolveLayoutFailure(hashPath: string, status?: number): LayoutFailureAction {
  if (hashPath === '#/help') {
    return 'guest';
  }

  if (status === 404) {
    return hashPath === '#/create' ? 'guest' : '#/create';
  }

  return '#/error';
}
