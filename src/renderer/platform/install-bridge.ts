import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  createAndroidMarkdownEditorApi,
} from './android-bridge';
import {
  createWebFallbackMarkdownEditorApi,
} from './web-fallback-bridge';
import type { PlatformKind } from './runtime';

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
  const initialViewport = window.visualViewport;
  let baselineHeight = Math.round(
    initialViewport?.height ?? window.innerHeight,
  );
  let lastWidth = Math.round(
    initialViewport?.width ?? window.innerWidth,
  );
  let prevOpen = false;

  const update = (): void => {
    const viewport = window.visualViewport;
    const currentWidth = Math.round(
      viewport?.width ?? window.innerWidth,
    );
    const currentHeight = Math.round(
      viewport?.height ?? window.innerHeight,
    );
    const viewportOffsetTop = Math.round(viewport?.offsetTop ?? 0);

    if (Math.abs(currentWidth - lastWidth) > 40) {
      lastWidth = currentWidth;
      baselineHeight = currentHeight;
    } else if (currentHeight > baselineHeight) {
      baselineHeight = currentHeight;
    }

    const overlayInset = Math.max(
      0,
      window.innerHeight - currentHeight - viewportOffsetTop,
    );
    const resizeShrink = Math.max(
      0,
      baselineHeight - currentHeight,
    );
    const keyboardHeight = Math.max(overlayInset, resizeShrink);
    const isKeyboardOpen = keyboardHeight > 120;

    root.style.setProperty(
      '--visual-viewport-height',
      `${currentHeight}px`,
    );
    root.style.setProperty(
      '--keyboard-inset-bottom',
      `${Math.round(overlayInset)}px`,
    );
    root.dataset.keyboardOpen = isKeyboardOpen ? 'true' : 'false';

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

function installAndroidBackButtonHandler(): void {
  if (backButtonInstalled) {
    return;
  }
  backButtonInstalled = true;

  void App.addListener('backButton', ({ canGoBack }) => {
    const event = new CustomEvent('marivell:android-back', {
      cancelable: true,
    });
    const notPrevented = window.dispatchEvent(event);

    if (notPrevented && !canGoBack) {
      void App.minimizeApp().catch(() => undefined);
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
    installVisualViewportVariables();
    installAndroidBackButtonHandler();
    return 'android';
  }

  window.markdownEditor = createWebFallbackMarkdownEditorApi();
  document.documentElement.dataset.platform = 'web';
  installVisualViewportVariables();
  return 'web';
}
