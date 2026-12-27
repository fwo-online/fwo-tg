export type RuntimeEnvKey = 'VITE_API_URL' | 'VITE_CHANNEL_URL';

export type FwoRuntimeConfig = Partial<Record<RuntimeEnvKey, string>>;

declare global {
  interface Window {
    __FWO_CONFIG__?: FwoRuntimeConfig;
  }
}

export function getRuntimeEnv(key: RuntimeEnvKey): string | undefined {
  const runtimeValue = typeof window !== 'undefined' ? window.__FWO_CONFIG__?.[key] : undefined;
  if (typeof runtimeValue === 'string' && runtimeValue.trim().length > 0) {
    return runtimeValue;
  }

  const buildValue = import.meta.env[key];
  return typeof buildValue === 'string' && buildValue.trim().length > 0 ? buildValue : undefined;
}

/**
 * Extracts Socket.IO server origin from VITE_API_URL.
 * socket.io-client treats any URL path (e.g. "/api" or "https://host/api")
 * as a Socket.IO namespace rather than an HTTP path prefix, so only the origin
 * should be passed to io(...). Relative paths fall back to same-origin (undefined).
 */
export function getSocketUrl(apiUrl: string | undefined): string | undefined {
  const trimmed = apiUrl?.trim();
  if (!trimmed) {
    return undefined;
  }

  if (/^(https?|wss?):\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).origin;
    } catch {
      return undefined;
    }
  }

  return undefined;
}
