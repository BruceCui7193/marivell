import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';

export type PlatformKind = 'electron' | 'android' | 'ios' | 'web';

type PolyfillMarkedApi = {
  __isPolyfill?: boolean;
};

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

export function getPlatformKind(): PlatformKind {
  if (isBrowser()) {
    const electronWindow = window as Window & {
      __marivellElectronPreload?: boolean;
    };
    const existingApi = window.markdownEditor as PolyfillMarkedApi | undefined;

    if (
      electronWindow.__marivellElectronPreload ||
      (!Capacitor.isNativePlatform() &&
        typeof window.markdownEditor !== 'undefined' &&
        !existingApi?.__isPolyfill)
    ) {
      return 'electron';
    }
  }

  if (Capacitor.isNativePlatform()) {
    return Capacitor.getPlatform() === 'android' ? 'android' : 'ios';
  }

  return 'web';
}

export function isAndroidRuntime(): boolean {
  return getPlatformKind() === 'android';
}

export function isCapacitorNative(): boolean {
  return Capacitor.isNativePlatform();
}

export function isElectronRuntime(): boolean {
  return getPlatformKind() === 'electron';
}

export function isTouchDevice(): boolean {
  if (!isBrowser() || typeof navigator === 'undefined') {
    return false;
  }

  if (isCapacitorNative()) {
    return true;
  }

  const hasMatchMedia = typeof window.matchMedia === 'function';
  const coarsePointer = hasMatchMedia && window.matchMedia('(pointer: coarse)').matches;
  const finePointer = hasMatchMedia && window.matchMedia('(any-pointer: fine)').matches;

  // Desktop Electron and laptops with touchscreens + mouse/trackpad have a fine pointer;
  // do not classify them as touch-only devices just because maxTouchPoints > 0.
  if (isElectronRuntime() || finePointer) {
    return false;
  }

  return coarsePointer || navigator.maxTouchPoints > 0;
}

/**
 * True only when touch is the primary interaction model (native mobile apps or
 * touch-only browsers). False on desktop Electron even when resized narrow or
 * running on a touchscreen laptop, so desktop mouse/keyboard/context-menu
 * behavior stays intact in narrow windows.
 */
export function isTouchInteraction(): boolean {
  return isCapacitorNative() || isTouchDevice();
}

export function isMobileLayoutViewport(breakpointPx = 768): boolean {
  if (!isBrowser()) {
    return false;
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const mediaMatches =
    typeof window.matchMedia === 'function' &&
    window.matchMedia(`(max-width: ${breakpointPx}px)`).matches;
  const shortSide = Math.min(width, height);
  const androidCompact =
    isAndroidRuntime() && (width <= 900 || height <= 520 || shortSide <= 600);
  const touchShortViewport = isTouchInteraction() && height <= 520;

  return mediaMatches || androidCompact || touchShortViewport;
}

export function syncMobileLayoutAttributes(breakpointPx = 768): boolean {
  const isMobile = isMobileLayoutViewport(breakpointPx);
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    root.dataset.mobileLayout = isMobile ? 'true' : 'false';
    root.dataset.touchInteraction = isTouchInteraction() ? 'true' : 'false';
    const isLandscape =
      isMobile &&
      window.innerWidth > window.innerHeight &&
      window.innerHeight <= 600;
    root.dataset.landscape = isLandscape ? 'true' : 'false';
  }
  return isMobile;
}

export function useIsMobileLayout(breakpointPx = 768): boolean {
  const [isMobileLayout, setIsMobileLayout] = useState(() =>
    syncMobileLayoutAttributes(breakpointPx),
  );

  useEffect(() => {
    if (!isBrowser()) {
      return;
    }

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(max-width: ${breakpointPx}px)`)
        : null;
    const update = (): void => {
      setIsMobileLayout(syncMobileLayoutAttributes(breakpointPx));
    };

    update();
    mediaQuery?.addEventListener('change', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);

    return () => {
      mediaQuery?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, [breakpointPx]);

  return isMobileLayout;
}
