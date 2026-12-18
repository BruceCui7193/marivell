import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import Icon from './icons';
import type { ComponentProps } from 'react';
import { useMountedEnter } from '../utils/use-mounted-enter';

export type ContextMenuIconName = ComponentProps<typeof Icon>['name'];

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ContextMenuIconName;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  separator?: false;
  onSelect: () => void;
}

export interface ContextMenuSeparator {
  id: string;
  separator: true;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

function isItem(entry: ContextMenuEntry): entry is ContextMenuItem {
  return !('separator' in entry && entry.separator);
}

export default function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const openedAtRef = useRef(0);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [origin, setOrigin] = useState('top left');
  const entered = useMountedEnter(Boolean(menu));

  const clampMenuPosition = useCallback(() => {
    if (!menu || !rootRef.current) {
      return;
    }

    const el = rootRef.current;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const maxH = Math.min(420, viewportHeight - pad * 2);
    // Prefer opening upward when near the bottom so the menu stays on-screen.
    let y = menu.y;
    if (menu.y + Math.min(rect.height, maxH) > viewportHeight - pad) {
      y = Math.max(pad, menu.y - Math.min(rect.height, maxH));
    }
    const x = Math.min(menu.x, viewportWidth - rect.width - pad);
    const nextX = Math.max(pad, x);
    const nextY = Math.max(pad, Math.min(y, viewportHeight - Math.min(rect.height, maxH) - pad));
    setPos({ x: nextX, y: nextY });
    setOrigin(
      `${nextY + rect.height > viewportHeight - pad ? 'bottom' : 'top'} ${
        nextX + rect.width > viewportWidth - pad ? 'right' : 'left'
      }`,
    );
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu) {
      return;
    }
    openedAtRef.current = performance.now();
    clampMenuPosition();
  }, [clampMenuPosition, menu]);

  useEffect(() => {
    if (!menu) {
      return;
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const onPointer = (event: Event) => {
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
    const onBlur = () => onClose();
    const onResize = () => {
      if (performance.now() - openedAtRef.current < 450) {
        clampMenuPosition();
        return;
      }
      onClose();
    };

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('mousedown', onPointer, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('mousedown', onPointer, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
    };
  }, [clampMenuPosition, menu, onClose]);

  if (!menu) {
    return null;
  }

  return createPortal(
    <div
      ref={rootRef}
      className={clsx('context-menu', !entered && 'is-entering')}
      role="menu"
      style={{ left: pos.x, top: pos.y, transformOrigin: origin }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.items.map((entry) => {
        if (!isItem(entry)) {
          return <div className="context-menu__separator" key={entry.id} role="separator" />;
        }

        return (
          <button
            key={entry.id}
            className={clsx(
              'context-menu__item',
              entry.disabled && 'is-disabled',
              entry.danger && 'is-danger',
            )}
            disabled={entry.disabled}
            role="menuitem"
            type="button"
            onClick={() => {
              if (entry.disabled) return;
              entry.onSelect();
              onClose();
            }}
            onMouseDown={(event) => {
              // Keep focus from stealing before click on editor/source.
              event.preventDefault();
            }}
          >
            <span className="context-menu__icon">
              {entry.icon ? <Icon name={entry.icon} /> : null}
            </span>
            <span className="context-menu__label">{entry.label}</span>
            {entry.shortcut ? <span className="context-menu__shortcut">{entry.shortcut}</span> : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

export function sep(id: string): ContextMenuSeparator {
  return { id, separator: true };
}
