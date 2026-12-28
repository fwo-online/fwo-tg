const MOBILE_PLATFORMS = new Set(['ios', 'android', 'android_x']);

/**
 * Request fullscreen only on mobile Telegram clients. Telegram Desktop (tdesktop/macos)
 * and web builds open the Mini App expanded already and may crash their WebView on
 * `requestFullscreen`.
 */
export function shouldRequestFullscreen(platform: string | undefined): boolean {
  return platform !== undefined && MOBILE_PLATFORMS.has(platform);
}
