import { useEffect, useState } from 'react';

/**
 * Delays transition activation by two animation frames after mount/open so the
 * browser can finish first-time layout, font shaping, and backdrop-filter
 * pipeline setup before starting entrance animations (preventing dropped first
 * frames on both desktop Electron and Android WebView).
 */
export function useMountedEnter(active: boolean): boolean {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (!active) {
      setEntered(false);
      return;
    }

    if (typeof window.requestAnimationFrame !== 'function') {
      setEntered(true);
      return;
    }

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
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
