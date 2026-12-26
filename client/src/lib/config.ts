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
