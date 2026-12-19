import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import type { FolderEntry } from '@shared/contracts';
import type { OutlineItem } from '../utils/document';
import { formatFolderDate } from '../utils/document';
import type { RecentFileEntry } from '../utils/recent-files';
import { translate, useAppLanguage } from '../i18n';

type SidebarTab = 'files' | 'outline';

const OUTLINE_VIRTUAL_THRESHOLD = 80;
const OUTLINE_ITEM_HEIGHT_PX = 42;
const OUTLINE_OVERSCAN = 14;

function formatDisplayPath(rawPath: string): string {
  if (!rawPath.startsWith('content://')) {
    return rawPath;
  }

  try {
    const decoded = decodeURIComponent(rawPath);
    const documentIdx = decoded.lastIndexOf('/document/');
    const treeIdx = decoded.lastIndexOf('/tree/');
    let segment = '';
    if (documentIdx >= 0) {
      segment = decoded.slice(documentIdx + '/document/'.length);
    } else if (treeIdx >= 0) {
      segment = decoded.slice(treeIdx + '/tree/'.length);
    } else {
      segment = decoded;
    }

    const colonIdx = segment.indexOf(':');
    if (colonIdx >= 0) {
      const volume = segment.slice(0, colonIdx);
      const rest = segment.slice(colonIdx + 1).replace(/^\/+/, '');
      if (volume === 'primary') {
        return rest || 'Internal Storage';
      }
      return rest ? `${volume}/${rest}` : volume;
    }
    return segment;
  } catch {
    return rawPath;
  }
}

interface SidebarProps {
  visible: boolean;
  tab: SidebarTab;
  currentFilePath: string | null;
  folderPath: string | null;
  folderEntries: FolderEntry[];
  recentFiles?: RecentFileEntry[];
  outline: OutlineItem[];
  onSelectTab: (tab: SidebarTab) => void;
  onOpenFolder: () => void;
  onOpenFile: (filePath: string) => void;
  onClearRecentFiles?: () => void;
  onRemoveRecentFile?: (filePath: string) => void;
  onNavigateOutline: (index: number) => void;
  onCloseMobileDrawer?: () => void;
}

export default function Sidebar({
  visible,
  tab,
  currentFilePath,
  folderPath,
  folderEntries,
  recentFiles = [],
  outline,
  onSelectTab,
  onOpenFolder,
  onOpenFile,
  onClearRecentFiles,
  onRemoveRecentFile,
  onNavigateOutline,
  onCloseMobileDrawer,
}: SidebarProps) {
  const appLanguage = useAppLanguage();
  const asideRef = useRef<HTMLElement | null>(null);
  const outlineListRef = useRef<HTMLDivElement | null>(null);
  const [outlineScrollTop, setOutlineScrollTop] = useState(0);
  const [outlineViewportHeight, setOutlineViewportHeight] = useState(640);
  const [drawerDragX, setDrawerDragX] = useState(0);
  const [drawerDragging, setDrawerDragging] = useState(false);

  const shouldVirtualizeOutline = outline.length > OUTLINE_VIRTUAL_THRESHOLD;

  useEffect(() => {
    if (!visible || tab !== 'outline' || !shouldVirtualizeOutline) {
      return;
    }
    const list = outlineListRef.current;
    if (!list) {
      return;
    }
    const measure = () => {
      setOutlineViewportHeight(list.clientHeight || 640);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [shouldVirtualizeOutline, tab, visible]);

  // Swipe left to close mobile drawer cleanly.
  useEffect(() => {
    if (!visible || !onCloseMobileDrawer) {
      return;
    }
    const aside = asideRef.current;
    if (!aside) {
      return;
    }

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let started = false;
    let cancelled = false;
    let dragX = 0;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
      started = false;
      cancelled = false;
      dragX = 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (cancelled || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!started) {
        if (absY > 8 && absY >= absX) {
          cancelled = true;
          return;
        }
        if (dx >= -8 || absX <= absY) {
          return;
        }
        started = true;
        setDrawerDragging(true);
      }

      event.preventDefault();
      dragX = Math.min(0, dx);
      setDrawerDragX(dragX);
    };

    const onTouchEnd = () => {
      if (!started) return;
      const elapsed = Math.max(performance.now() - startTime, 1);
      const velocity = Math.abs(dragX) / elapsed;
      const shouldClose = Math.abs(dragX) >= 72 || velocity >= 0.45;
      started = false;
      setDrawerDragging(false);
      setDrawerDragX(0);
      if (shouldClose) {
        onCloseMobileDrawer();
      }
    };

    aside.addEventListener('touchstart', onTouchStart, { passive: true });
    aside.addEventListener('touchmove', onTouchMove, { passive: false });
    aside.addEventListener('touchend', onTouchEnd, { passive: true });
    aside.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      aside.removeEventListener('touchstart', onTouchStart);
      aside.removeEventListener('touchmove', onTouchMove);
      aside.removeEventListener('touchend', onTouchEnd);
      aside.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [onCloseMobileDrawer, visible]);

  const handleOutlineScroll = useCallback(() => {
    const list = outlineListRef.current;
    if (list) {
      setOutlineScrollTop(list.scrollTop);
    }
  }, []);

  const virtualOutlineSlice = useMemo(() => {
    if (!shouldVirtualizeOutline) {
      return null;
    }
    const startIndex = Math.max(
      0,
      Math.floor(outlineScrollTop / OUTLINE_ITEM_HEIGHT_PX) - OUTLINE_OVERSCAN,
    );
    const visibleCount = Math.ceil(outlineViewportHeight / OUTLINE_ITEM_HEIGHT_PX);
    const endIndex = Math.min(
      outline.length,
      startIndex + visibleCount + OUTLINE_OVERSCAN * 2,
    );
    return {
      startIndex,
      endIndex,
      totalHeight: outline.length * OUTLINE_ITEM_HEIGHT_PX,
      items: outline.slice(startIndex, endIndex),
    };
  }, [outline, outlineScrollTop, outlineViewportHeight, shouldVirtualizeOutline]);

  const formattedFolderPath = useMemo(
    () => (folderPath ? formatDisplayPath(folderPath) : null),
    [folderPath],
  );

  return (
    <aside
      ref={asideRef}
      className={clsx(
        'sidebar',
        !visible && 'is-hidden',
        drawerDragging && 'is-dragging',
      )}
      style={
        drawerDragging && drawerDragX < 0
          ? { transform: `translateX(${drawerDragX}px)` }
          : undefined
      }
    >
      <div className="sidebar__tabs">
        <button
          className={clsx('sidebar__tab', tab === 'files' && 'is-active')}
          onClick={() => onSelectTab('files')}
          type="button"
        >
          {translate('sidebarFiles')}
        </button>
        <button
          className={clsx('sidebar__tab', tab === 'outline' && 'is-active')}
          onClick={() => onSelectTab('outline')}
          type="button"
        >
          {translate('sidebarOutline')}
        </button>
      </div>

      {tab === 'files' ? (
        <div className="sidebar__panel">
          <div className="sidebar__panel-header">
            <div className="sidebar__panel-title">{translate('sidebarFolder')}</div>
            <button className="sidebar__action" onClick={onOpenFolder} type="button">
              {translate('sidebarOpen')}
            </button>
          </div>

          {formattedFolderPath ? (
            <div className="sidebar__path" title={formattedFolderPath}>
              {formattedFolderPath}
            </div>
          ) : null}

          <div className="sidebar__list">
            {recentFiles.length > 0 ? (
              <div className="sidebar__section">
                <div className="sidebar__section-header">
                  <span className="sidebar__section-title">{translate('recentFiles')}</span>
                  {onClearRecentFiles ? (
                    <button
                      className="sidebar__section-action"
                      onClick={onClearRecentFiles}
                      type="button"
                    >
                      {translate('clearRecent')}
                    </button>
                  ) : null}
                </div>
                <div className="sidebar__recent-list">
                  {recentFiles.map((entry) => {
                    const displayPath = formatDisplayPath(entry.path);
                    return (
                      <div
                        className={clsx(
                          'recent-file-row',
                          currentFilePath === entry.path && 'is-active',
                        )}
                        key={entry.path}
                      >
                        <button
                          className={clsx(
                            'file-item',
                            'file-item--recent',
                            currentFilePath === entry.path && 'is-active',
                          )}
                          onClick={() => onOpenFile(entry.path)}
                          type="button"
                        >
                          <div className="file-item__meta">
                            <span className="file-item__kind">{translate('recentFiles')}</span>
                            <span className="file-item__date">
                              {formatFolderDate(entry.openedAt, appLanguage)}
                            </span>
                          </div>
                          <div className="file-item__title">{entry.title}</div>
                          <div className="file-item__path">{displayPath}</div>
                        </button>
                        {onRemoveRecentFile ? (
                          <button
                            aria-label={`${translate('close')} ${entry.title}`}
                            className="recent-file-row__remove"
                            onClick={(event) => {
                              event.stopPropagation();
                              onRemoveRecentFile(entry.path);
                            }}
                            type="button"
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {folderEntries.length > 0 ? (
              folderEntries.map((entry) => {
                const displayPath = formatDisplayPath(entry.path);
                return (
                  <button
                    key={entry.path}
                    className={clsx('file-item', currentFilePath === entry.path && 'is-active')}
                    onClick={() => onOpenFile(entry.path)}
                    type="button"
                  >
                    <div className="file-item__meta">
                      <span className="file-item__kind">Markdown</span>
                      <span className="file-item__date">{formatFolderDate(entry.modifiedAt, appLanguage)}</span>
                    </div>
                    <div className="file-item__title">{entry.title}</div>
                    <div className="file-item__path">{displayPath}</div>
                  </button>
                );
              })
            ) : recentFiles.length === 0 ? (
              <div className="sidebar__empty">
                {translate('sidebarFolderEmpty')}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="sidebar__panel">
          <div className="sidebar__panel-header">
            <div className="sidebar__panel-title">{translate('sidebarOutline')}</div>
          </div>

          <div
            className="sidebar__list"
            onScroll={shouldVirtualizeOutline ? handleOutlineScroll : undefined}
            ref={outlineListRef}
          >
            {outline.length > 0 ? (
              virtualOutlineSlice ? (
                <div
                  className="sidebar__virtual-spacer"
                  style={{
                    height: `${virtualOutlineSlice.totalHeight}px`,
                    position: 'relative',
                  }}
                >
                  {virtualOutlineSlice.items.map((item, offset) => {
                    const index = virtualOutlineSlice.startIndex + offset;
                    return (
                      <button
                        key={item.id}
                        className={`outline-item level-${item.level} is-virtual`}
                        onClick={() => onNavigateOutline(index)}
                        style={{
                          position: 'absolute',
                          top: `${index * OUTLINE_ITEM_HEIGHT_PX}px`,
                          left: 0,
                          right: 0,
                          height: `${OUTLINE_ITEM_HEIGHT_PX - 4}px`,
                        }}
                        type="button"
                      >
                        {item.text}
                      </button>
                    );
                  })}
                </div>
              ) : (
                outline.map((item, index) => (
                  <button
                    key={item.id}
                    className={`outline-item level-${item.level}`}
                    onClick={() => onNavigateOutline(index)}
                    type="button"
                  >
                    {item.text}
                  </button>
                ))
              )
            ) : (
              <div className="sidebar__empty">
                {translate('sidebarOutlineEmpty')}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
