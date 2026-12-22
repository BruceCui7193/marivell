import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  MarivellNative,
  createAndroidMarkdownEditorApi,
} from './android-bridge';
import {
  createWebFallbackMarkdownEditorApi,
} from './web-fallback-bridge';
import {
  syncMobileLayoutAttributes,
  type PlatformKind,
} from './runtime';

let visualViewportInstalled = false;
let backButtonInstalled = false;

function installVisualViewportVariables(): void {
  if (
    visualViewportInstalled ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return;
  }
  visualViewportInstalled = true;

  const root = document.documentElement;
  let baselineHeight = Math.round(window.innerHeight);
  let lastWidth = Math.round(window.innerWidth);
  let prevOpen = false;

  const update = (): void => {
    const viewport = window.visualViewport;
    const layoutWidth = Math.round(window.innerWidth);
    const layoutHeight = Math.round(window.innerHeight);
    const vvHeight = Math.round(viewport?.height ?? layoutHeight);
    const viewportOffsetTop = Math.round(viewport?.offsetTop ?? 0);

    if (Math.abs(layoutWidth - lastWidth) > 40) {
      lastWidth = layoutWidth;
      baselineHeight = layoutHeight;
    } else if (layoutHeight > baselineHeight) {
      baselineHeight = layoutHeight;
    }

    // On Android WebView with adjustResize + interactive-widget=resizes-content,
    // window.innerHeight shrinks cleanly for the IME while visualViewport.height
    // can transiently double-subtract the IME height during transition frames.
    // Once layoutHeight shrinks relative to baselineHeight, trust layoutHeight
    // and keep overlayInset at 0 so fixed/bottom bars never jump toward the top.
    const layoutShrink = Math.max(0, baselineHeight - layoutHeight);
    const layoutResized = layoutShrink > 12;

    const effectiveHeight = layoutResized
      ? layoutHeight
      : Math.min(layoutHeight, vvHeight);
    const overlayInset = layoutResized
      ? 0
      : Math.max(0, layoutHeight - vvHeight - viewportOffsetTop);
    const keyboardHeight = layoutResized
      ? layoutShrink
      : Math.max(overlayInset, Math.max(0, baselineHeight - vvHeight));
    const isKeyboardOpen = keyboardHeight > 120;

    if (window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }

    root.style.setProperty(
      '--visual-viewport-height',
      `${effectiveHeight}px`,
    );
    root.style.setProperty(
      '--keyboard-inset-bottom',
      `${Math.round(overlayInset)}px`,
    );
    root.dataset.keyboardOpen = isKeyboardOpen ? 'true' : 'false';
    syncMobileLayoutAttributes();

    if (isKeyboardOpen !== prevOpen) {
      prevOpen = isKeyboardOpen;
      window.dispatchEvent(
        new CustomEvent('marivell:keyboard-change', {
          detail: { open: isKeyboardOpen, height: keyboardHeight },
        }),
      );
    }
  };

  const scheduleDelayedUpdate = (): void => {
    window.setTimeout(update, 120);
  };

  update();
  window.visualViewport?.addEventListener('resize', update);
  window.visualViewport?.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  document.addEventListener('focusin', scheduleDelayedUpdate);
  document.addEventListener('focusout', scheduleDelayedUpdate);
}

export async function minimizeAndroidApp(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    await MarivellNative.minimizeApp();
  } catch {
    await App.minimizeApp().catch(() => undefined);
  }
}

export async function exitAndroidApp(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    await MarivellNative.exitApp();
  } catch {
    await App.exitApp().catch(() => undefined);
  }
}

function installAndroidBackButtonHandler(): void {
  if (backButtonInstalled) {
    return;
  }
  backButtonInstalled = true;

  void App.addListener('backButton', ({ canGoBack }) => {
    // Dispatch on document with bubbles=true so window capture-phase overlay
    // listeners ALWAYS run before window bubble-phase root exit listeners,
    // regardless of React effect re-registration order.
    const event = new CustomEvent('marivell:android-back', {
      bubbles: true,
      cancelable: true,
    });
    const notPrevented = document.dispatchEvent(event);

    if (notPrevented && !canGoBack) {
      void minimizeAndroidApp();
    }
  }).catch(() => undefined);
}

export function installPlatformBridge(): PlatformKind {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android'
      ? 'android'
      : Capacitor.isNativePlatform()
        ? 'ios'
        : 'web';
  }

  const existingApi = window.markdownEditor as
    | { __isPolyfill?: boolean }
    | undefined;
  if (
    typeof window.markdownEditor !== 'undefined' &&
    !existingApi?.__isPolyfill
  ) {
    document.documentElement.dataset.platform = 'electron';
    return 'electron';
  }

  if (Capacitor.isNativePlatform()) {
    window.markdownEditor = createAndroidMarkdownEditorApi();
    document.documentElement.dataset.platform = 'android';
    syncMobileLayoutAttributes();
    installVisualViewportVariables();
    installAndroidBackButtonHandler();
    return 'android';
  }

  window.markdownEditor = createWebFallbackMarkdownEditorApi();
  document.documentElement.dataset.platform = 'web';
  syncMobileLayoutAttributes();
  installVisualViewportVariables();
  return 'web';
}
