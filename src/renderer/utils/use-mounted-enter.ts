import { useEffect, useState } from 'react';

function shouldSkipTransitions(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  if (typeof window.requestAnimationFrame !== 'function') {
    return true;
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return true;
  }
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true;
  }
  return false;
}

function flushInitialStyle(): void {
  if (typeof document === 'undefined') {
    return;
  }
  // Force style/layout commitment of the initial `.is-entering` state before
  // removing the class on the next frame, preventing cold-start browsers/WebViews
  // from coalescing both states and skipping the CSS transition entirely.
  void document.documentElement?.offsetHeight;
}

/**
 * Delays transition activation by two animation frames after mount/open (with an
 * explicit style flush between frames) so the browser commits the `.is-entering`
 * initial state before starting entrance transitions on both desktop Electron
 * and Android WebView.
 */
export function useMountedEnter(active: boolean): boolean {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (!active) {
      setEntered(false);
      return;
    }

    if (shouldSkipTransitions()) {
      setEntered(true);
      return;
    }

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      flushInitialStyle();
      raf2 = window.requestAnimationFrame(() => {
        setEntered(true);
      });
    });

    return () => {
      if (raf1 && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(raf1);
      }
      if (raf2 && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(raf2);
      }
    };
  }, [active]);

  return entered;
}

export interface AnimatedPresenceState {
  mounted: boolean;
  entering: boolean;
  closing: boolean;
}

/**
 * Manages mount, enter (`.is-entering`), and exit (`.is-closing`) animation
 * phases for dialogs, popovers, and menus so closing animates cleanly instead
 * of unmounting abruptly. Respects `prefers-reduced-motion` and degrades to
 * immediate unmount in non-visual test environments (jsdom).
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs = 180,
): AnimatedPresenceState {
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);

      if (shouldSkipTransitions()) {
        setEntered(true);
        return;
      }

      setEntered(false);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = window.requestAnimationFrame(() => {
        flushInitialStyle();
        raf2 = window.requestAnimationFrame(() => {
          setEntered(true);
        });
      });

      return () => {
        if (raf1 && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(raf1);
        }
        if (raf2 && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(raf2);
        }
      };
    }

    if (!mounted) {
      setEntered(false);
      setClosing(false);
      return;
    }

    if (shouldSkipTransitions() || exitDurationMs <= 0) {
      setMounted(false);
      setEntered(false);
      setClosing(false);
      return;
    }

    setClosing(true);
    setEntered(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, exitDurationMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [exitDurationMs, mounted, open]);

  return {
    mounted: open || mounted,
    entering: open && !entered,
    closing: !open && closing,
  };
}
