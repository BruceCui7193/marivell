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
  id?: number;
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

interface ClosingContextMenu {
  key: string;
  menu: ContextMenuState;
  pos: { x: number; y: number };
  origin: string;
}

const CONTEXT_MENU_EXIT_MS = 160;

function isItem(entry: ContextMenuEntry): entry is ContextMenuItem {
  return !('separator' in entry && entry.separator);
}

function getMenuKey(menu: ContextMenuState, fallbackId: number): string {
  return menu.id !== undefined ? `cm-${menu.id}` : `cm-fallback-${fallbackId}`;
}

interface ActiveContextMenuProps {
  menu: ContextMenuState;
  onClose: () => void;
  onLayoutReport: (pos: { x: number; y: number }, origin: string) => void;
}

function ActiveContextMenu({ menu, onClose, onLayoutReport }: ActiveContextMenuProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const openedAtRef = useRef(0);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  const [origin, setOrigin] = useState('top left');
  const entered = useMountedEnter(true);

  const clampMenuPosition = useCallback(() => {
    if (!rootRef.current) {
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
    const nextOrigin = `${nextY + rect.height > viewportHeight - pad ? 'bottom' : 'top'} ${
      nextX + rect.width > viewportWidth - pad ? 'right' : 'left'
    }`;
    setPos({ x: nextX, y: nextY });
    setOrigin(nextOrigin);
    onLayoutReport({ x: nextX, y: nextY }, nextOrigin);
  }, [menu, onLayoutReport]);

  useLayoutEffect(() => {
    openedAtRef.current = performance.now();
    clampMenuPosition();
  }, [clampMenuPosition]);

  useEffect(() => {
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
  }, [clampMenuPosition, onClose]);

  return (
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
    </div>
  );
}

export default function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const fallbackIdRef = useRef(0);
  const lastLayoutRef = useRef<{ key: string; pos: { x: number; y: number }; origin: string } | null>(null);
  const previousRef = useRef<{
    key: string;
    menu: ContextMenuState;
    pos: { x: number; y: number };
    origin: string;
  } | null>(null);
  const [closingMenus, setClosingMenus] = useState<ClosingContextMenu[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const activeKey = menu
    ? getMenuKey(menu, previousRef.current?.menu === menu ? fallbackIdRef.current : (fallbackIdRef.current += 1))
    : null;

  const handleLayoutReport = useCallback(
    (pos: { x: number; y: number }, origin: string) => {
      if (!activeKey) {
        return;
      }
      lastLayoutRef.current = { key: activeKey, pos, origin };
      if (previousRef.current && previousRef.current.key === activeKey) {
        previousRef.current.pos = pos;
        previousRef.current.origin = origin;
      }
    },
    [activeKey],
  );

  useEffect(() => {
    const prev = previousRef.current;
    if (prev && prev.key !== activeKey) {
      const closingEntry: ClosingContextMenu = {
        key: `${prev.key}-closing-${Date.now()}`,
        menu: prev.menu,
        pos: prev.pos,
        origin: prev.origin,
      };
      setClosingMenus((current) => [...current.slice(-2), closingEntry]);
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(closingEntry.key);
        setClosingMenus((current) => current.filter((item) => item.key !== closingEntry.key));
      }, CONTEXT_MENU_EXIT_MS);
      timersRef.current.set(closingEntry.key, timerId);
    }

    if (menu && activeKey) {
      const measured = lastLayoutRef.current?.key === activeKey ? lastLayoutRef.current : null;
      previousRef.current = {
        key: activeKey,
        menu,
        pos: measured?.pos ?? { x: menu.x, y: menu.y },
        origin: measured?.origin ?? 'top left',
      };
    } else {
      previousRef.current = null;
    }
  }, [activeKey, menu]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  if (!menu && closingMenus.length === 0) {
    return null;
  }

  return createPortal(
    <>
      {closingMenus.map((closing) => (
        <div
          key={closing.key}
          aria-hidden="true"
          className="context-menu is-closing"
          role="presentation"
          style={{ left: closing.pos.x, top: closing.pos.y, transformOrigin: closing.origin }}
        >
          {closing.menu.items.map((entry) => {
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
                disabled={Boolean(entry.disabled)}
                tabIndex={-1}
                type="button"
              >
                <span className="context-menu__icon">
                  {entry.icon ? <Icon name={entry.icon} /> : null}
                </span>
                <span className="context-menu__label">{entry.label}</span>
                {entry.shortcut ? <span className="context-menu__shortcut">{entry.shortcut}</span> : null}
              </button>
            );
          })}
        </div>
      ))}
      {menu && activeKey ? (
        <ActiveContextMenu
          key={activeKey}
          menu={menu}
          onClose={onClose}
          onLayoutReport={handleLayoutReport}
        />
      ) : null}
    </>,
    document.body,
  );
}

export function sep(id: string): ContextMenuSeparator {
  return { id, separator: true };
}
