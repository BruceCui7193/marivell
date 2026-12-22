import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { translate, useAppLanguage } from '../i18n';
import { useAnimatedPresence } from '../utils/use-mounted-enter';

export type MediaLightboxContent =
  | {
      kind: 'svg';
      svgMarkup: string;
      title?: string;
    }
  | {
      kind: 'image';
      src: string;
      alt?: string;
      title?: string;
    };

interface MediaLightboxProps {
  open: boolean;
  content: MediaLightboxContent | null;
  onClose: () => void;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;

function clampScale(value: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(value * 1000) / 1000));
}

export function extractSvgIntrinsicSize(svgMarkup: string): { width: number; height: number } | null {
  const viewBoxMatch = svgMarkup.match(/viewBox\s*=\s*["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*["']/i);
  if (viewBoxMatch) {
    const width = Number.parseFloat(viewBoxMatch[3]);
    const height = Number.parseFloat(viewBoxMatch[4]);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return { width, height };
    }
  }
  const maxWidthMatch = svgMarkup.match(/max-width\s*:\s*([\d.]+)px/i);
  const heightMatch = svgMarkup.match(/\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i);
  if (maxWidthMatch) {
    const width = Number.parseFloat(maxWidthMatch[1]);
    const height = heightMatch ? Number.parseFloat(heightMatch[1]) : width * 0.5;
    if (Number.isFinite(width) && width > 0) {
      return { width, height: Number.isFinite(height) && height > 0 ? height : width * 0.5 };
    }
  }
  return null;
}

export default function MediaLightbox({ open, content, onClose }: MediaLightboxProps) {
  const appLanguage = useAppLanguage();
  const snapshotRef = useRef<MediaLightboxContent | null>(null);
  if (open && content) {
    snapshotRef.current = content;
  }

  const { mounted, entering, closing } = useAnimatedPresence(open, 190);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const fitScaleRef = useRef(fitScale);
  fitScaleRef.current = fitScale;

  // Active pointer map for drag & two-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    distance: number;
    scale: number;
    midX: number;
    midY: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  const current = snapshotRef.current;

  const computeAndApplyFit = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !current) {
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    const availW = Math.max(120, stageRect.width - 32);
    const availH = Math.max(120, stageRect.height - 96);

    let naturalW = 0;
    let naturalH = 0;
    if (current.kind === 'svg') {
      const size = extractSvgIntrinsicSize(current.svgMarkup);
      if (size) {
        naturalW = size.width;
        naturalH = size.height;
      } else {
        const svgEl = contentRef.current?.querySelector('svg');
        if (svgEl) {
          const r = svgEl.getBoundingClientRect();
          naturalW = r.width || 600;
          naturalH = r.height || 400;
        }
      }
    } else {
      const img = contentRef.current?.querySelector('img');
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        naturalW = img.naturalWidth;
        naturalH = img.naturalHeight;
      }
    }

    if (naturalW > 0 && naturalH > 0) {
      const nextFit = clampScale(Math.min(1, availW / naturalW, availH / naturalH));
      setFitScale(nextFit);
      // For ultra-wide diagrams where fitting the whole width would shrink text to unreadable
      // ant-sized glyphs, start at a readable scale (at least 0.75 or fitScale) so users can
      // read text immediately and pan smoothly, while still offering one-tap "Fit".
      const initialScale =
        current.kind === 'svg' && nextFit < 0.65
          ? clampScale(Math.min(1, Math.max(nextFit, availH / naturalH, 0.8)))
          : nextFit;
      setScale(initialScale);
      setOffset({ x: 0, y: 0 });
    } else {
      setFitScale(1);
      setScale(1);
      setOffset({ x: 0, y: 0 });
    }
  }, [current]);

  useLayoutEffect(() => {
    if (!open || !current) {
      return;
    }
    pointersRef.current.clear();
    pinchStartRef.current = null;
    dragStartRef.current = null;
    setDragging(false);
    computeAndApplyFit();
  }, [computeAndApplyFit, current, open]);

  // Configure intrinsic SVG dimensions inside lightbox so scaling is razor-sharp vector
  useLayoutEffect(() => {
    if (!mounted || !current || current.kind !== 'svg') {
      return;
    }
    const svgEl = contentRef.current?.querySelector('svg');
    if (!svgEl) {
      return;
    }
    const size = extractSvgIntrinsicSize(current.svgMarkup);
    if (size) {
      svgEl.style.width = `${size.width}px`;
      svgEl.style.height = `${size.height}px`;
      svgEl.style.maxWidth = 'none';
      svgEl.style.maxHeight = 'none';
    }
  }, [current, mounted]);

  const zoomAtPoint = useCallback((nextScaleRaw: number, clientX?: number, clientY?: number) => {
    const prevScale = scaleRef.current;
    const nextScale = clampScale(nextScaleRaw);
    if (nextScale === prevScale) {
      return;
    }
    const stage = stageRef.current;
    if (stage && clientX !== undefined && clientY !== undefined) {
      const rect = stage.getBoundingClientRect();
      const cx = clientX - (rect.left + rect.width / 2);
      const cy = clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / prevScale;
      setOffset((prev) => ({
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      }));
    }
    setScale(nextScale);
  }, []);

  const handleResetFit = useCallback(() => {
    setScale(fitScaleRef.current);
    setOffset({ x: 0, y: 0 });
  }, []);

  const handleActualSize = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const handleToggleDoubleTap = useCallback(
    (clientX: number, clientY: number) => {
      const targetFit = fitScaleRef.current;
      if (Math.abs(scaleRef.current - targetFit) < 0.08) {
        const targetZoom = targetFit < 0.85 ? 1.25 : 2;
        zoomAtPoint(targetZoom, clientX, clientY);
      } else {
        handleResetFit();
      }
    },
    [handleResetFit, zoomAtPoint],
  );

  // Keyboard shortcuts & Android hardware back button
  useEffect(() => {
    if (!open) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomAtPoint(scaleRef.current * 1.25);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomAtPoint(scaleRef.current / 1.25);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        handleResetFit();
      }
    };

    const onAndroidBack = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('marivell:android-back', onAndroidBack, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('marivell:android-back', onAndroidBack, true);
    };
  }, [handleResetFit, onClose, open, zoomAtPoint]);

  // Wheel zoom (desktop)
  useEffect(() => {
    const stage = stageRef.current;
    if (!open || !stage) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomAtPoint(scaleRef.current * factor, event.clientX, event.clientY);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [open, zoomAtPoint]);

  if (!mounted || !current) {
    return null;
  }

  const fitLabel = appLanguage === 'en' ? 'Fit' : '适应';
  const zoomPercent = `${Math.round(scale * 100)}%`;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (closing) {
      return;
    }
    if ((event.target as HTMLElement).closest('.media-lightbox__toolbar')) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      pinchStartRef.current = {
        distance: dist,
        scale: scaleRef.current,
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        offsetX: offsetRef.current.x,
        offsetY: offsetRef.current.y,
      };
      dragStartRef.current = null;
      setDragging(true);
    } else if (pointersRef.current.size === 1) {
      pinchStartRef.current = null;
      dragStartRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        offsetX: offsetRef.current.x,
        offsetY: offsetRef.current.y,
        moved: false,
      };
      setDragging(true);
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const start = pinchStartRef.current;
      const nextScale = clampScale(start.scale * (dist / start.distance));
      const stage = stageRef.current;
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const originX = start.midX - (rect.left + rect.width / 2);
        const originY = start.midY - (rect.top + rect.height / 2);
        const ratio = nextScale / start.scale;
        setScale(nextScale);
        setOffset({
          x: originX - (originX - start.offsetX) * ratio + (midX - start.midX),
          y: originY - (originY - start.offsetY) * ratio + (midY - start.midY),
        });
      } else {
        setScale(nextScale);
      }
      return;
    }

    if (dragStartRef.current && dragStartRef.current.pointerId === event.pointerId) {
      const dx = event.clientX - dragStartRef.current.x;
      const dy = event.clientY - dragStartRef.current.y;
      if (dx * dx + dy * dy > 16) {
        dragStartRef.current.moved = true;
      }
      setOffset({
        x: dragStartRef.current.offsetX + dx,
        y: dragStartRef.current.offsetY + dy,
      });
    }
  };

  const handlePointerUpOrCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    const wasSingleTap =
      dragStartRef.current &&
      dragStartRef.current.pointerId === event.pointerId &&
      !dragStartRef.current.moved &&
      pointersRef.current.size === 1;

    pointersRef.current.delete(event.pointerId);

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointersRef.current.size === 1) {
      const [[remainingId, pt]] = Array.from(pointersRef.current.entries());
      dragStartRef.current = {
        pointerId: remainingId,
        x: pt.x,
        y: pt.y,
        offsetX: offsetRef.current.x,
        offsetY: offsetRef.current.y,
        moved: true,
      };
    } else {
      dragStartRef.current = null;
      setDragging(false);
    }

    if (wasSingleTap && event.type === 'pointerup') {
      const now = performance.now();
      const prevTap = lastTapRef.current;
      const dx = event.clientX - prevTap.x;
      const dy = event.clientY - prevTap.y;
      if (now - prevTap.time < 300 && dx * dx + dy * dy < 900) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        handleToggleDoubleTap(event.clientX, event.clientY);
        return;
      }
      lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };

      // Tapping empty backdrop closes the lightbox
      if (event.target === stageRef.current) {
        onClose();
      }
    }
  };

  return createPortal(
    <div
      aria-hidden={closing || undefined}
      aria-label={current.title || (appLanguage === 'en' ? 'Diagram preview' : '图表放大预览')}
      aria-modal="true"
      className={clsx('media-lightbox', entering && 'is-entering', closing && 'is-closing')}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      role="dialog"
    >
      <div className="media-lightbox__toolbar">
        {current.title ? <span className="media-lightbox__title">{current.title}</span> : null}
        <div className="media-lightbox__controls">
          <button
            aria-label={translate('zoomOut')}
            className="media-lightbox__btn"
            onClick={() => zoomAtPoint(scaleRef.current / 1.25)}
            title={translate('zoomOut')}
            type="button"
          >
            −
          </button>
          <button
            aria-label={translate('zoomReset')}
            className="media-lightbox__btn media-lightbox__percent"
            onClick={handleResetFit}
            title={translate('zoomReset')}
            type="button"
          >
            {zoomPercent}
          </button>
          <button
            aria-label={translate('zoomIn')}
            className="media-lightbox__btn"
            onClick={() => zoomAtPoint(scaleRef.current * 1.25)}
            title={translate('zoomIn')}
            type="button"
          >
            +
          </button>
          <button
            className="media-lightbox__btn media-lightbox__text-btn"
            onClick={handleActualSize}
            type="button"
          >
            1:1
          </button>
          <button
            className="media-lightbox__btn media-lightbox__text-btn"
            onClick={handleResetFit}
            type="button"
          >
            {fitLabel}
          </button>
          <button
            aria-label={translate('close')}
            className="media-lightbox__btn media-lightbox__close"
            onClick={() => {
              if (!closing) {
                onClose();
              }
            }}
            title={translate('close')}
            type="button"
          >
            ×
          </button>
        </div>
      </div>

      <div
        className={clsx('media-lightbox__stage', dragging && 'is-dragging')}
        onPointerCancel={handlePointerUpOrCancel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        ref={stageRef}
      >
        <div
          className={clsx(
            'media-lightbox__content',
            current.kind === 'svg' && 'media-lightbox__content--svg',
          )}
          ref={contentRef}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
          }}
        >
          {current.kind === 'svg' ? (
            <div
              className="media-lightbox__svg-canvas"
              dangerouslySetInnerHTML={{ __html: current.svgMarkup }}
            />
          ) : (
            <img
              alt={current.alt ?? ''}
              className="media-lightbox__image"
              draggable={false}
              onLoad={computeAndApplyFit}
              src={current.src}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
