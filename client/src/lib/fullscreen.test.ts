import { describe, expect, it } from 'bun:test';
import { shouldRequestFullscreen } from './fullscreen';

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
