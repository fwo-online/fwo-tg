import {
  backButton,
  closingBehavior,
  initData,
  init as initSDK,
  miniApp,
  setDebug,
  swipeBehavior,
  themeParams,
  viewport,
} from '@tma.js/sdk-svelte';
import { isFullscreenEnabled, resolveFullscreenAction, setFullscreenEnabled } from './fullscreen';

let currentPlatform: string | undefined;

export function getCurrentPlatform(): string | undefined {
  return currentPlatform;
}

/**
 * Initializes the application and configures its dependencies.
 */
export async function initTMA(debug: boolean, platform?: string) {
  currentPlatform = platform;

  // Set @telegram-apps/sdk-react debug mode.
  setDebug(debug);

  // Initialize special event handlers for Telegram Desktop, Android, iOS, etc.
  // Also, configure the package.
  initSDK();

  // Check if all required components are supported.
  if (!backButton.isSupported() || !miniApp.isSupported()) {
    throw new Error('ERR_NOT_SUPPORTED');
  }

  // Mount all components used in the project.

  miniApp.mount();

  miniApp.bindCssVars();
  themeParams.mount();
  themeParams.bindCssVars();

  backButton.mount();
  initData.restore();

  if (closingBehavior.mount.isAvailable()) {
    closingBehavior.mount();
  }

  // Отключаем вертикальные свайпы (схлопывание BottomSheet) внутри приложения.
  if (swipeBehavior.mount.isAvailable()) {
    swipeBehavior.mount();
    swipeBehavior.disableVertical();
  }

  viewport.mount().then(async () => {
    viewport.bindCssVars();

    // Фаза 1: fullscreen на мобильных (если включено в настройках), иначе — expand().
    const fullscreenEnabled = isFullscreenEnabled();
    const action = resolveFullscreenAction(platform, fullscreenEnabled);

    if (action !== 'fullscreen') {
      const reason = fullscreenEnabled ? 'platform' : 'disabled in settings';
      console.info('[fullscreen] skipped, using expand:', reason, platform ?? 'unknown');
      viewport.expand();
    } else if (viewport.requestFullscreen.isAvailable()) {
      try {
        await viewport.requestFullscreen();
        console.info('[fullscreen] requested, isFullscreen =', viewport.isFullscreen());
      } catch (e) {
        console.warn('[fullscreen] request rejected, falling back to expand', e);
        viewport.expand();
      }
    } else {
      console.info('[fullscreen] not available, using expand');
      viewport.expand();
    }

    // Нативные ✕/⚙ в fullscreen не покрываются клиентскими инсетами — компенсируем.
    const applyFullscreenInsets = (isFullscreen: boolean) => {
      console.info('[fullscreen] changed, isFullscreen =', isFullscreen);
      document.documentElement.style.setProperty(
        '--fullscreen-extra-top',
        isFullscreen ? 'var(--native-controls-height)' : '0px',
      );
    };

    applyFullscreenInsets(viewport.isFullscreen());
    viewport.isFullscreen.sub(applyFullscreenInsets);
  });
}

/**
 * Сохраняет настройку «Полноэкранный режим» и сразу применяет её к текущему viewport.
 */
export async function setFullscreenPreference(enabled: boolean): Promise<void> {
  setFullscreenEnabled(enabled);

  if (enabled) {
    const action = resolveFullscreenAction(currentPlatform, true);

    if (action === 'fullscreen' && viewport.requestFullscreen.isAvailable()) {
      try {
        await viewport.requestFullscreen();
      } catch (e) {
        console.warn('[fullscreen] request rejected, falling back to expand', e);
        viewport.expand();
      }
    } else {
      viewport.expand();
    }
    return;
  }

  if (viewport.isFullscreen() && viewport.exitFullscreen.isAvailable()) {
    try {
      await viewport.exitFullscreen();
    } catch (e) {
      console.warn('[fullscreen] exit rejected', e);
    }
  }

  viewport.expand();
}
