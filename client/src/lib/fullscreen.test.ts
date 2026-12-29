import { describe, expect, it } from 'bun:test';
import {
  FULLSCREEN_SETTING_KEY,
  type FullscreenStorage,
  isFullscreenEnabled,
  resolveFullscreenAction,
  setFullscreenEnabled,
  shouldRequestFullscreen,
} from './fullscreen';

function createFakeStorage(initial: Record<string, string> = {}): {
  storage: FullscreenStorage;
  values: Record<string, string>;
} {
  const values = { ...initial };
  const storage: FullscreenStorage = {
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
      values[key] = value;
    },
  };
  return { storage, values };
}

describe('shouldRequestFullscreen', () => {
  it('requests fullscreen on mobile Telegram clients', () => {
    expect(shouldRequestFullscreen('ios')).toBe(true);
    expect(shouldRequestFullscreen('android')).toBe(true);
    expect(shouldRequestFullscreen('android_x')).toBe(true);
  });

  it('does not request fullscreen on desktop, web and unknown platforms', () => {
    const platforms = ['tdesktop', 'macos', 'web', 'weba', 'unigram', 'unknown', undefined];
    for (const platform of platforms) {
      expect(shouldRequestFullscreen(platform)).toBe(false);
    }
  });
});

describe('isFullscreenEnabled', () => {
  it('defaults to enabled when the setting is absent', () => {
    const { storage } = createFakeStorage();
    expect(isFullscreenEnabled(storage)).toBe(true);
  });

  it('reads enabled for "1" and disabled for "0"', () => {
    expect(isFullscreenEnabled(createFakeStorage({ [FULLSCREEN_SETTING_KEY]: '1' }).storage)).toBe(
      true,
    );
    expect(isFullscreenEnabled(createFakeStorage({ [FULLSCREEN_SETTING_KEY]: '0' }).storage)).toBe(
      false,
    );
  });

  it('treats malformed values as enabled', () => {
    expect(
      isFullscreenEnabled(createFakeStorage({ [FULLSCREEN_SETTING_KEY]: 'yes' }).storage),
    ).toBe(true);
  });

  it('falls back to enabled when storage throws', () => {
    const storage: FullscreenStorage = {
      getItem: () => {
        throw new Error('storage unavailable');
      },
      setItem: () => {},
    };
    expect(isFullscreenEnabled(storage)).toBe(true);
  });
});

describe('setFullscreenEnabled', () => {
  it('persists "1" and "0" under the setting key', () => {
    const { storage, values } = createFakeStorage();

    setFullscreenEnabled(false, storage);
    expect(values[FULLSCREEN_SETTING_KEY]).toBe('0');
    expect(isFullscreenEnabled(storage)).toBe(false);

    setFullscreenEnabled(true, storage);
    expect(values[FULLSCREEN_SETTING_KEY]).toBe('1');
    expect(isFullscreenEnabled(storage)).toBe(true);
  });

  it('does not throw when storage throws', () => {
    const storage: FullscreenStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    expect(() => setFullscreenEnabled(false, storage)).not.toThrow();
  });
});

describe('resolveFullscreenAction', () => {
  it('requests fullscreen on mobile when the setting is enabled', () => {
    expect(resolveFullscreenAction('ios', true)).toBe('fullscreen');
    expect(resolveFullscreenAction('android', true)).toBe('fullscreen');
    expect(resolveFullscreenAction('android_x', true)).toBe('fullscreen');
  });

  it('falls back to expand when the setting is disabled', () => {
    expect(resolveFullscreenAction('ios', false)).toBe('expand');
    expect(resolveFullscreenAction('android', false)).toBe('expand');
  });

  it('falls back to expand on non-mobile platforms even when enabled', () => {
    for (const platform of ['tdesktop', 'macos', 'web', 'weba', 'unigram', 'unknown', undefined]) {
      expect(resolveFullscreenAction(platform, true)).toBe('expand');
    }
  });
});
