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

  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  return coarsePointer || navigator.maxTouchPoints > 0;
}

export function useIsMobileLayout(breakpointPx = 768): boolean {
  const getMatches = (): boolean => {
    if (!isBrowser()) {
      return false;
    }

    const mediaMatches =
      typeof window.matchMedia === 'function' &&
      window.matchMedia(`(max-width: ${breakpointPx}px)`).matches;
    const androidCompact =
      isAndroidRuntime() && window.innerWidth <= 900;

    return mediaMatches || androidCompact;
  };

  const [isMobileLayout, setIsMobileLayout] = useState(getMatches);

  useEffect(() => {
    if (!isBrowser()) {
      return;
    }

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(max-width: ${breakpointPx}px)`)
        : null;
    const update = (): void => {
      setIsMobileLayout(
        Boolean(mediaQuery?.matches) ||
          (isAndroidRuntime() && window.innerWidth <= 900),
      );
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
