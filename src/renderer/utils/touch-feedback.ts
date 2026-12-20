const INTERACTIVE_SELECTOR = [
  'button',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="radio"]',
  '[role="option"]',
  '.file-item',
  '.outline-item',
  '.settings-checkbox',
  '.settings-toggle',
].join(',');

const DRAG_CANCEL_THRESHOLD_PX = 10;
const MIN_FLASH_DURATION_MS = 90;

let installed = false;

function findInteractiveTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const el = target.closest<HTMLElement>(INTERACTIVE_SELECTOR);
  if (!el) {
    return null;
  }
  if (
    (el as HTMLButtonElement).disabled ||
    el.getAttribute('aria-disabled') === 'true' ||
    el.classList.contains('is-disabled')
  ) {
    return null;
  }
  return el;
}

/**
 * Installs an instant 0ms touch-press feedback controller on touch/pen devices.
 * Android WebView delays CSS `:active` by ~100-180ms inside scrollable regions
 * while disambiguating taps from scrolls; setting `data-touch-pressed="true"`
 * immediately on `pointerdown` (and cancelling it if the finger drags > 10px)
 * makes button highlights feel native and instantaneous.
 */
export function installTouchFeedback(): void {
  if (installed || typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }
  installed = true;

  let activeEl: HTMLElement | null = null;
  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let pressTimestamp = 0;
  let releaseTimer: number | null = null;

  const clearTimer = () => {
    if (releaseTimer !== null) {
      window.clearTimeout(releaseTimer);
      releaseTimer = null;
    }
  };

  const clearImmediate = () => {
    clearTimer();
    if (activeEl) {
      delete activeEl.dataset.touchPressed;
      activeEl = null;
    }
    activePointerId = null;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') {
      return;
    }
    clearImmediate();
    const target = findInteractiveTarget(event.target);
    if (!target) {
      return;
    }
    activeEl = target;
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    pressTimestamp = performance.now();
    target.dataset.touchPressed = 'true';
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!activeEl || event.pointerId !== activePointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (dx * dx + dy * dy > DRAG_CANCEL_THRESHOLD_PX * DRAG_CANCEL_THRESHOLD_PX) {
      clearImmediate();
    }
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!activeEl || event.pointerId !== activePointerId) {
      return;
    }
    const el = activeEl;
    activePointerId = null;
    const elapsed = performance.now() - pressTimestamp;
    const remaining = Math.max(0, MIN_FLASH_DURATION_MS - elapsed);
    if (remaining <= 4) {
      delete el.dataset.touchPressed;
      if (activeEl === el) {
        activeEl = null;
      }
      return;
    }
    clearTimer();
    releaseTimer = window.setTimeout(() => {
      releaseTimer = null;
      delete el.dataset.touchPressed;
      if (activeEl === el) {
        activeEl = null;
      }
    }, remaining);
  };

  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === activePointerId) {
      clearImmediate();
    }
  };

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
  document.addEventListener('pointerup', onPointerUp, { capture: true, passive: true });
  document.addEventListener('pointercancel', onPointerCancel, { capture: true, passive: true });
  document.addEventListener('scroll', clearImmediate, { capture: true, passive: true });
  window.addEventListener('blur', clearImmediate);
}
