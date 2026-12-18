import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { translate, useAppLanguage } from '../i18n';
import { useMountedEnter } from '../utils/use-mounted-enter';

interface ImageActionMenuProps {
  x: number;
  y: number;
  currentPathAvailable: boolean;
  originalPathAvailable: boolean;
  onCopyToCurrent: () => void;
  onKeepOriginal: () => void;
  onCopyToOther: () => void;
  onClose: () => void;
}

export default function ImageActionMenu({
  x,
  y,
  currentPathAvailable,
  originalPathAvailable,
  onCopyToCurrent,
  onKeepOriginal,
  onCopyToOther,
  onClose,
}: ImageActionMenuProps) {
  useAppLanguage();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x, y });
  const [origin, setOrigin] = useState('top left');
  const entered = useMountedEnter(true);

  useLayoutEffect(() => {
    if (!rootRef.current) {
      return;
    }

    const el = rootRef.current;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const nextX = Math.max(pad, Math.min(x, viewportWidth - rect.width - pad));
    const nextY = Math.max(pad, Math.min(y, viewportHeight - rect.height - pad));
    setPos({ x: nextX, y: nextY });
    setOrigin(
      `${nextY + rect.height > viewportHeight - pad ? 'bottom' : 'top'} ${
        nextX + rect.width > viewportWidth - pad ? 'right' : 'left'
      }`,
    );
  }, [x, y]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const onPointerDown = (event: Event) => {
      if (rootRef.current?.contains(event.target as Node)) {
        return;
      }
      onClose();
    };

    const onScroll = (event: Event) => {
      if (rootRef.current?.contains(event.target as Node)) {
        return;
      }
      onClose();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={rootRef}
      className={clsx('image-action-menu', !entered && 'is-entering')}
      role="menu"
      style={{ left: pos.x, top: pos.y, transformOrigin: origin }}
    >
      <div className="image-action-menu__title">{translate('imageActions')}</div>
      <button
        className={`image-action-menu__item${currentPathAvailable ? '' : ' is-pending-save'}`}
        onClick={onCopyToCurrent}
        onMouseDown={(event) => event.preventDefault()}
        role="menuitem"
        type="button"
      >
        <span>{translate('copyToCurrent')}</span>
        {currentPathAvailable ? null : (
          <span className="image-action-menu__hint">{translate('needSaveFirst')}</span>
        )}
      </button>
      <button
        className="image-action-menu__item"
        disabled={!originalPathAvailable}
        onClick={onKeepOriginal}
        onMouseDown={(event) => event.preventDefault()}
        role="menuitem"
        type="button"
      >
        <span>{translate('keepOriginal')}</span>
        {originalPathAvailable ? null : (
          <span className="image-action-menu__hint">{translate('noClipboardPath')}</span>
        )}
      </button>
      <button
        className="image-action-menu__item"
        onClick={onCopyToOther}
        onMouseDown={(event) => event.preventDefault()}
        role="menuitem"
        type="button"
      >
        <span>{translate('copyToOther')}</span>
      </button>
    </div>,
    document.body,
  );
}
