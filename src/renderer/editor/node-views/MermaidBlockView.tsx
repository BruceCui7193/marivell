import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { deleteBlockNodeAndFocus } from '../block-node-cursor';
import { handleBlockEditorBoundaryNavigation } from '../node-view-navigation';
import { highlightMermaid } from '../syntax-highlight';
import HighlightedTextarea from './HighlightedTextarea';
import {
  getCachedMermaidHeight,
  getMermaidCacheKey,
  setCachedMermaidHeight,
} from '../mermaid-cache';
import { registerVirtualNodeView } from '../virtualization/activation-controller';
import { getCachedNodeHeight, setCachedNodeHeight } from '../virtualization/height-cache';
import { getNodeHeightKey } from '../virtualization/height-measurer';
import MediaLightbox, { extractSvgIntrinsicSize } from '../../components/MediaLightbox';
import { useAppLanguage } from '../../i18n';

let renderIndex = 0;
let mermaidLoader: Promise<typeof import('mermaid')> | null = null;
const mermaidRenderCache = new Map<string, Promise<string>>();
const MERMAID_DEFAULT_PLACEHOLDER_HEIGHT = 180;
let mermaidBlockNodeViewId = 0;
function nextMermaidBlockNodeViewId(): string {
  mermaidBlockNodeViewId += 1;
  return `mermaid-block-${mermaidBlockNodeViewId}`;
}

function isDarkTheme(): boolean {
  return document.documentElement.dataset.theme === 'dark';
}

function loadMermaid() {
  mermaidLoader ??= import('mermaid');
  return mermaidLoader;
}

async function renderMermaid(source: string, theme: 'dark' | 'base'): Promise<string> {
  const key = getMermaidCacheKey(theme, source);
  const cached = mermaidRenderCache.get(key);
  if (cached) {
    return cached;
  }

  const renderPromise = (async () => {
    const mermaid = await loadMermaid();

    mermaid.default.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      theme,
      fontFamily: 'inherit',
    });
    const id = `mermaid-editor-${renderIndex++}`;
    const result = await mermaid.default.render(id, source);
    return result.svg;
  })();

  mermaidRenderCache.set(key, renderPromise);
  try {
    return await renderPromise;
  } catch (error) {
    mermaidRenderCache.delete(key);
    throw error;
  }
}

/**
 * Computes the readable inline width for a Mermaid SVG so ultra-wide diagrams
 * stay legible (with smooth horizontal scrolling inside `.mermaid-node__preview`)
 * instead of collapsing into unreadable ant-sized text.
 */
export function computeReadableMermaidWidth(
  intrinsicWidth: number,
  containerWidth: number,
  isNarrowViewport: boolean,
): { widthPx: number; scrollable: boolean } {
  if (!Number.isFinite(intrinsicWidth) || intrinsicWidth <= 0 || containerWidth <= 0) {
    return { widthPx: 0, scrollable: false };
  }
  if (intrinsicWidth <= containerWidth) {
    return { widthPx: Math.round(intrinsicWidth), scrollable: false };
  }
  const minScale = isNarrowViewport ? 0.62 : 0.72;
  const readableWidth = Math.round(intrinsicWidth * minScale);
  if (readableWidth <= containerWidth) {
    return { widthPx: Math.round(containerWidth), scrollable: false };
  }
  return { widthPx: readableWidth, scrollable: true };
}

function MermaidBlockView({ editor, getPos, node, selected, updateAttributes }: NodeViewProps) {
  const appLanguage = useAppLanguage();
  const [isEditable, setIsEditable] = useState(() => editor.isEditable);
  const [editing, setEditing] = useState(() => !node.attrs.code && editor.isEditable);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [isScrollableDiagram, setIsScrollableDiagram] = useState(false);
  const [isActive, setIsActive] = useState(() => typeof IntersectionObserver === 'undefined');
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const movedDuringPointerRef = useRef(false);
  const nodeViewId = useMemo(() => nextMermaidBlockNodeViewId(), []);
  const contentHashRef = useRef(String(node.attrs.code ?? ''));
  contentHashRef.current = String(node.attrs.code ?? '');
  const getPosRef = useRef(getPos);
  getPosRef.current = getPos;
  const [draft, setDraft] = useState(String(node.attrs.code ?? ''));
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'base'>(() => (isDarkTheme() ? 'dark' : 'base'));
  const previewRef = useRef<HTMLDivElement | null>(null);
  const highlightedDraft = highlightMermaid(draft);
  const source = String(editing ? draft : node.attrs.code ?? '');
  const cachedHeight = getCachedMermaidHeight(theme, source);
  const cachedNodeHeight = getCachedNodeHeight(
    getNodeHeightKey('mermaidBlock', source, wrapperRef.current),
  );
  const preferredCachedHeight = cachedNodeHeight ?? cachedHeight;
  const previewStyle = preferredCachedHeight !== null
    ? { minHeight: `${preferredCachedHeight}px` }
    : undefined;
  const placeholderStyle = {
    minHeight: `${preferredCachedHeight ?? MERMAID_DEFAULT_PLACEHOLDER_HEIGHT}px`,
  };

  // Track editor read-only / editable changes and immediately exit editing in reading mode
  useEffect(() => {
    const syncEditable = () => {
      const editableNow = editor.isEditable;
      setIsEditable(editableNow);
      if (!editableNow && editingRef.current) {
        setDraft(String(node.attrs.code ?? ''));
        setEditing(false);
      }
    };
    syncEditable();
    editor.on('transaction', syncEditable);
    editor.on('update', syncEditable);
    return () => {
      editor.off('transaction', syncEditable);
      editor.off('update', syncEditable);
    };
  }, [editor, node.attrs.code]);

  useEffect(() => {
    setDraft(String(node.attrs.code ?? ''));
  }, [node.attrs.code]);

  useEffect(() => {
    const updateTheme = () => setTheme(isDarkTheme() ? 'dark' : 'base');
    updateTheme();
    if (typeof MutationObserver === 'undefined') {
      return;
    }
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (selected || editing) {
      setIsActive(true);
    }
  }, [editing, selected]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }

    return registerVirtualNodeView(
      nodeViewId,
      wrapper,
      {
        activate: () => setIsActive(true),
        deactivate: () => setIsActive(false),
        shouldDeactivate: () => {
          if (editingRef.current || selectedRef.current) {
            return false;
          }
          if (editor.view.composing) {
            return false;
          }
          return !wrapper.contains(document.activeElement);
        },
      },
      {
        nodeType: 'mermaidBlock',
        contentHash: () => contentHashRef.current,
        getPosition: () => {
          try {
            return getPosRef.current?.() ?? null;
          } catch {
            return null;
          }
        },
      },
    );
  }, [editor.view, nodeViewId]);

  useEffect(() => {
    let cancelled = false;

    if (!isActive) {
      return () => {
        cancelled = true;
      };
    }

    if (!source.trim()) {
      setSvg('');
      setError(null);
      return () => {
        cancelled = true;
      };
    }

    const renderDiagram = async () => {
      try {
        const nextSvg = await renderMermaid(source, theme);
        if (!cancelled) {
          setSvg(nextSvg);
          setError(null);
        }
      } catch (nextError) {
        if (!cancelled) {
          setError(
            nextError instanceof Error
              ? nextError.message
              : '\u004d\u0065\u0072\u006d\u0061\u0069\u0064 \u6e32\u67d3\u5931\u8d25',
          );
        }
      }
    };

    void renderDiagram();

    return () => {
      cancelled = true;
    };
  }, [isActive, source, theme]);

  const applyReadableSvgSize = useCallback(() => {
    const preview = previewRef.current;
    if (!preview || !svg) {
      setIsScrollableDiagram(false);
      return;
    }
    const svgEl = preview.querySelector('svg');
    if (!svgEl) {
      setIsScrollableDiagram(false);
      return;
    }
    const intrinsic = extractSvgIntrinsicSize(svg);
    const style = getComputedStyle(preview);
    const padX =
      (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const containerWidth = Math.max(0, preview.clientWidth - padX);
    if (!intrinsic || containerWidth <= 0) {
      setIsScrollableDiagram(false);
      return;
    }
    const isNarrow = window.innerWidth <= 640 || document.documentElement.dataset.mobileLayout === 'true';
    const { widthPx, scrollable } = computeReadableMermaidWidth(
      intrinsic.width,
      containerWidth,
      isNarrow,
    );
    if (widthPx > 0) {
      svgEl.style.width = `${widthPx}px`;
      svgEl.style.maxWidth = 'none';
      svgEl.style.height = 'auto';
      svgEl.style.display = 'block';
      svgEl.style.margin = scrollable ? '0' : '0 auto';
    }
    setIsScrollableDiagram(scrollable);

    const height = preview.getBoundingClientRect().height;
    if (height > 0) {
      setCachedMermaidHeight(theme, source, height);
      setCachedNodeHeight(getNodeHeightKey('mermaidBlock', source, preview), height);
    }
  }, [source, svg, theme]);

  useLayoutEffect(() => {
    applyReadableSvgSize();
  }, [applyReadableSvgSize]);

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview || !svg || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(() => {
      applyReadableSvgSize();
    });
    ro.observe(preview);
    return () => ro.disconnect();
  }, [applyReadableSvgSize, svg]);

  const zoomLabel = appLanguage === 'en' ? 'Zoom diagram' : '放大查看';
  const lightboxContent = useMemo(
    () => (svg ? { kind: 'svg' as const, svgMarkup: svg, title: 'Mermaid' } : null),
    [svg],
  );

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={`mermaid-node ${selected ? 'is-selected' : ''} ${editing ? 'is-editing' : ''} ${!isEditable ? 'is-readonly' : ''} ${isScrollableDiagram ? 'is-scrollable' : ''}`}
      onPointerDown={(event: React.PointerEvent<HTMLDivElement>) => {
        pointerStartRef.current = { x: event.clientX, y: event.clientY };
        movedDuringPointerRef.current = false;
      }}
      onPointerMove={(event: React.PointerEvent<HTMLDivElement>) => {
        if (!pointerStartRef.current) {
          return;
        }
        const dx = event.clientX - pointerStartRef.current.x;
        const dy = event.clientY - pointerStartRef.current.y;
        if (dx * dx + dy * dy > 64) {
          movedDuringPointerRef.current = true;
        }
      }}
      onClick={(event: any) => {
        const target = event.target as HTMLElement;
        if (movedDuringPointerRef.current) {
          movedDuringPointerRef.current = false;
          return;
        }
        if (
          target.closest('.mermaid-node__editor') ||
          target.closest('.mermaid-node__actions') ||
          target.closest('.media-lightbox')
        ) {
          return;
        }
        if (!editor.isEditable) {
          if (svg) {
            event.preventDefault();
            event.stopPropagation();
            setLightboxOpen(true);
          }
          return;
        }
        if (!editing) {
          setIsActive(true);
          setEditing(true);
        }
      }}
    >
      {!isActive ? (
        <div className="mermaid-node__placeholder" style={placeholderStyle}>
          <span className="mermaid-node__placeholder-label">Mermaid</span>
        </div>
      ) : editing && isEditable ? (
        <div className="live-preview-block mermaid-node__editor">
          <HighlightedTextarea
            autoFocus
            className="mermaid-node__input-shell"
            highlightedHtml={highlightedDraft}
            inputClassName="live-preview-block__textarea mermaid-node__textarea"
            minHeight={180}
            onBlur={() => {
              if (editor.isEditable) {
                updateAttributes({ code: draft });
              }
              setEditing(false);
            }}
            onChange={setDraft}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                if (editor.isEditable) {
                  updateAttributes({ code: draft });
                }
                setEditing(false);
              }

              if (event.key === 'Escape') {
                setDraft(String(node.attrs.code ?? ''));
                setEditing(false);
                return;
              }

              if (event.key === 'Backspace' && !draft.trim() && editor.isEditable) {
                const position = typeof getPos === 'function' ? getPos() : null;
                if (typeof position === 'number') {
                  event.preventDefault();
                  deleteBlockNodeAndFocus(editor, position, node.nodeSize);
                }
                return;
              }

              handleBlockEditorBoundaryNavigation({
                editor,
                event,
                getPos,
                nodeSize: node.nodeSize,
                textLength: draft.length,
                commit: () => {
                  if (editor.isEditable) {
                    updateAttributes({ code: draft });
                  }
                  setEditing(false);
                },
              });
            }}
            spellCheck={false}
            value={draft}
          />
          {error ? (
            <div className="node-card__error">{error}</div>
          ) : svg ? (
            <div
              className="live-preview-block__preview mermaid-node__preview"
              dangerouslySetInnerHTML={{ __html: svg }}
              ref={previewRef}
              style={previewStyle}
            />
          ) : null}
        </div>
      ) : error ? (
        <div className="node-card__error">{error}</div>
      ) : svg ? (
        <>
          <div className="mermaid-node__actions" contentEditable={false}>
            <button
              aria-label={zoomLabel}
              className="mermaid-node__action-btn"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setLightboxOpen(true);
              }}
              onMouseDown={(event) => event.preventDefault()}
              title={zoomLabel}
              type="button"
            >
              <svg aria-hidden="true" fill="none" height="15" viewBox="0 0 16 16" width="15">
                <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
                <path
                  d="M10.5 10.5L14 14M7 5V9M5 7H9"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeWidth="1.5"
                />
              </svg>
            </button>
          </div>
          <div
            className="mermaid-node__preview"
            dangerouslySetInnerHTML={{ __html: svg }}
            ref={previewRef}
            style={previewStyle}
          />
        </>
      ) : (
        <div className="mermaid-node__empty">Mermaid</div>
      )}
      <MediaLightbox
        content={lightboxContent}
        onClose={() => setLightboxOpen(false)}
        open={lightboxOpen}
      />
    </NodeViewWrapper>
  );
}

export default memo(MermaidBlockView, (prevProps, nextProps) => {
  return (
    prevProps.selected === nextProps.selected &&
    prevProps.node.attrs.code === nextProps.node.attrs.code &&
    prevProps.editor.isEditable === nextProps.editor.isEditable
  );
});
