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
import { shouldRequestFullscreen } from './fullscreen';

/**
 * Initializes the application and configures its dependencies.
 */
export async function initTMA(debug: boolean, platform?: string) {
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

    // Фаза 0 (прототип): на мобильных пробуем fullscreen, на десктопе — только expand().
    if (!shouldRequestFullscreen(platform)) {
      console.info('[fullscreen] skipped for platform', platform ?? 'unknown');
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
