import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import katex from 'katex';
import type { JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';
import type { ThemeMode } from '@shared/contracts';
import Icon from './icons';
import { translate, useAppLanguage } from '../i18n';
import {
  DEFAULT_EDITOR_ZOOM,
  EDITOR_ZOOM_STEP,
  MAX_EDITOR_ZOOM,
  MIN_EDITOR_ZOOM,
  clampEditorZoom,
} from '../settings';
import {
  THEME_PALETTE_OPTIONS,
  type GlassEffect,
  type ThemePalette,
} from '../theme';
import { useMountedEnter } from '../utils/use-mounted-enter';
import { isTouchInteraction } from '../platform';

function handleHorizontalWheel(event: ReactWheelEvent<HTMLDivElement>): void {
  const el = event.currentTarget;
  if (el.scrollWidth <= el.clientWidth + 1) {
    return;
  }
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  if (delta === 0) {
    return;
  }
  const prev = el.scrollLeft;
  el.scrollLeft += delta;
  if (el.scrollLeft !== prev) {
    event.preventDefault();
  }
}

export interface MobileToolbarProps {
  editor: Editor | null;
  documentTitle: string;
  dirty: boolean;
  stats?: { words: number; characters: number; lines: number };
  lastSavedAt?: number | null;
  sourceCursor?: { line: number; column: number } | null;
  readOnly?: boolean;
  sourceWordWrap?: boolean;
  editorZoom?: number;
  theme: ThemeMode;
  sourceMode: boolean;
  sidebarVisible: boolean;
  searchVisible: boolean;
  onToggleSidebar: () => void;
  onToggleReadOnly?: () => void;
  onToggleSourceWordWrap?: () => void;
  onSetEditorZoom?: (zoom: number) => void;
  onNewDocument?: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onOpen: () => void;
  onOpenFolder: () => void;
  onOpenSearch: (showReplace?: boolean) => void;
  onCloseSearch: () => void;
  onGoToLine?: () => void;
  onToggleSourceMode: () => void;
  onInsertImage: () => void;
  onExportPdf: () => void;
  onExportImage: () => void;
  onShareMarkdown?: () => void;
  onShareHtml?: () => void;
  onShareImage?: () => void;
  onOpenSettings: () => void;
  onSetTheme: (theme: ThemeMode) => void;
  themePalette?: ThemePalette;
  onSetThemePalette?: (palette: ThemePalette) => void;
  glassEffect?: GlassEffect;
  onSetGlassEffect?: (effect: GlassEffect) => void;
}

type IconName = ComponentProps<typeof Icon>['name'];
type ToolbarPressEvent =
  | ReactMouseEvent<HTMLButtonElement>
  | ReactPointerEvent<HTMLButtonElement>;

interface MobileActionButtonProps {
  icon?: IconName;
  customIcon?: ReactNode;
  badgeText?: string;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}

interface MobileHistoryButtonProps {
  direction: 'undo' | 'redo';
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

interface MobileSourceInsert {
  prefix: string;
  suffix?: string;
  labelKey: string;
  icon: IconName;
}

interface LatexQuickSymbol {
  id: string;
  label: string;
  previewTex: string;
  prefix: string;
  suffix?: string;
  cursorOffset?: number;
  separatorAfter?: boolean;
}

const LATEX_QUICK_SYMBOLS: LatexQuickSymbol[] = [
  { id: 'frac', label: '\\frac', previewTex: '\\frac{\\scriptstyle\\square}{\\scriptstyle\\square}', prefix: '\\frac{', suffix: '}{}', cursorOffset: 6 },
  { id: 'sup', label: 'x²', previewTex: 'x^{\\scriptstyle\\square}', prefix: '^{', suffix: '}', cursorOffset: 2 },
  { id: 'sub', label: 'xₙ', previewTex: 'x_{\\scriptstyle\\square}', prefix: '_{', suffix: '}', cursorOffset: 2 },
  { id: 'sqrt', label: '√', previewTex: '\\sqrt{\\scriptstyle\\square}', prefix: '\\sqrt{', suffix: '}', cursorOffset: 6 },
  { id: 'sum', label: '∑', previewTex: '\\sum', prefix: '\\sum_{', suffix: '}^{}', cursorOffset: 6 },
  { id: 'int', label: '∫', previewTex: '\\int', prefix: '\\int_{', suffix: '}^{}', cursorOffset: 6, separatorAfter: true },
  { id: 'alpha', label: 'α', previewTex: '\\alpha', prefix: '\\alpha' },
  { id: 'beta', label: 'β', previewTex: '\\beta', prefix: '\\beta' },
  { id: 'pi', label: 'π', previewTex: '\\pi', prefix: '\\pi' },
  { id: 'infty', label: '∞', previewTex: '\\infty', prefix: '\\infty', separatorAfter: true },
  { id: 'le', label: '≤', previewTex: '\\le', prefix: '\\le ' },
  { id: 'ge', label: '≥', previewTex: '\\ge', prefix: '\\ge ' },
  { id: 'neq', label: '≠', previewTex: '\\neq', prefix: '\\neq ' },
  { id: 'times', label: '×', previewTex: '\\times', prefix: '\\times ' },
  { id: 'cdot', label: '·', previewTex: '\\cdot', prefix: '\\cdot ' },
  { id: 'pm', label: '±', previewTex: '\\pm', prefix: '\\pm ' },
  { id: 'to', label: '→', previewTex: '\\to', prefix: '\\to ', separatorAfter: true },
  { id: 'parens', label: '( )', previewTex: '(\\,)', prefix: '\\left(', suffix: '\\right)', cursorOffset: 6 },
  { id: 'braces', label: '{ }', previewTex: '\\{\\,\\}', prefix: '{', suffix: '}', cursorOffset: 1 },
  { id: 'backslash', label: '\\', previewTex: '\\backslash', prefix: '\\' },
];

const LATEX_SYMBOL_HTML: Record<string, string> = Object.fromEntries(
  LATEX_QUICK_SYMBOLS.map((item) => {
    try {
      return [
        item.id,
        katex.renderToString(item.previewTex, {
          displayMode: false,
          throwOnError: false,
          output: 'html',
          strict: 'ignore',
        }),
      ];
    } catch {
      return [item.id, item.label];
    }
  }),
);

function BlockMathIcon() {
  return (
    <span className="mobile-block-math-icon" aria-hidden="true">
      <Icon name="math" />
    </span>
  );
}

function WordWrapIcon() {
  return (
    <svg
      aria-hidden="true"
      className="mobile-custom-icon"
      fill="none"
      height="18"
      viewBox="0 0 20 20"
      width="18"
    >
      <path
        d="M3 5.2H17M3 10H13.6C15.3 10 16.6 11.15 16.6 12.7C16.6 14.25 15.3 15.4 13.6 15.4H10.6M3 15.4H7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.35"
      />
      <path
        d="M12.4 13.5L10.3 15.4L12.4 17.3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.35"
      />
    </svg>
  );
}

function renderLatexSymbolGlyph(item: LatexQuickSymbol): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'mobile-latex-katex',
        item.id === 'frac' && 'is-frac',
        (item.id === 'sum' || item.id === 'int') && 'is-tall',
      )}
      dangerouslySetInnerHTML={{ __html: LATEX_SYMBOL_HTML[item.id] ?? item.label }}
    />
  );
}

function isSourceCursorInMath(textarea: HTMLTextAreaElement | null): boolean {
  if (!textarea) {
    return false;
  }
  const value = textarea.value;
  const pos = textarea.selectionStart ?? 0;
  const lineStart = value.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const nextNl = value.indexOf('\n', pos);
  const lineEnd = nextNl === -1 ? value.length : nextNl;
  const beforeOnLine = value.slice(lineStart, pos);
  const afterOnLine = value.slice(pos, lineEnd);

  // Check inline $...$ on the current line (ignoring escaped \$ and $$).
  const countSingleDollars = (segment: string): number => {
    let count = 0;
    for (let i = 0; i < segment.length; i += 1) {
      if (segment[i] === '\\') {
        i += 1;
        continue;
      }
      if (segment[i] === '$') {
        if (segment[i + 1] === '$') {
          i += 1;
          continue;
        }
        count += 1;
      }
    }
    return count;
  };
  if (countSingleDollars(beforeOnLine) % 2 === 1 && countSingleDollars(afterOnLine) >= 1) {
    return true;
  }

  // Check $$ block math in a bounded window around cursor (fast even on huge docs).
  const windowStart = Math.max(0, pos - 4000);
  const beforeWindow = value.slice(windowStart, pos);
  const fenceMatches = beforeWindow.match(/(^|\n)\s*\$\$\s*(?=\n|$)/g);
  return Boolean(fenceMatches && fenceMatches.length % 2 === 1);
}

interface TouchDragGesture {
  startX: number;
  startY: number;
  startTime: number;
  forcedFromDragControl: boolean;
  started: boolean;
  cancelled: boolean;
}

interface MobileSheetDrag {
  sheetRef: RefObject<HTMLDivElement>;
  backdropRef: RefObject<HTMLDivElement>;
  dragging: boolean;
  dragY: number;
  backdropOpacity: number | undefined;
}

const THEME_ORDER: ThemeMode[] = ['system', 'light', 'dark'];
const MOBILE_SHEET_EXIT_MS = 200;

const SOURCE_MARKDOWN_INSERTS: MobileSourceInsert[] = [
  { prefix: '**', suffix: '**', labelKey: 'bold', icon: 'bold' },
  { prefix: '*', suffix: '*', labelKey: 'italic', icon: 'italic' },
  { prefix: '# ', labelKey: 'heading1', icon: 'heading1' },
  { prefix: '## ', labelKey: 'heading2', icon: 'heading2' },
  { prefix: '`', suffix: '`', labelKey: 'code', icon: 'code' },
  { prefix: '$', suffix: '$', labelKey: 'inlineMath', icon: 'math' },
  { prefix: '\n$$\n', suffix: '\n$$\n', labelKey: 'blockMath', icon: 'math' },
  { prefix: '> ', labelKey: 'quote', icon: 'quote' },
  { prefix: '- ', labelKey: 'bullet', icon: 'bullet' },
  { prefix: '1. ', labelKey: 'ordered', icon: 'ordered' },
  { prefix: '- [ ] ', labelKey: 'task', icon: 'task' },
  {
    prefix: '\n| Column | Column |\n| --- | --- |\n|  |  |\n',
    labelKey: 'table',
    icon: 'table',
  },
  {
    prefix: '\n```mermaid\ngraph TD\n  A[Start] --> B[End]\n```\n',
    labelKey: 'mermaid',
    icon: 'diagram',
  },
  {
    prefix: '[^1]\n\n[^1]: Footnote',
    labelKey: 'footnote',
    icon: 'footnote',
  },
];

function preventEditorBlur(event: ToolbarPressEvent): void {
  event.preventDefault();
}

function getNextFootnoteLabel(editor: Editor): string {
  let highestNumericLabel = 0;
  let fallbackCount = 0;

  editor.state.doc.descendants((node) => {
    if (node.type.name !== 'footnoteReference' && node.type.name !== 'footnoteDefinition') {
      return true;
    }

    fallbackCount += 1;
    const rawLabel = String(node.attrs.label ?? '').trim();
    if (/^\d+$/.test(rawLabel)) {
      highestNumericLabel = Math.max(highestNumericLabel, Number(rawLabel));
    }

    return true;
  });

  return String(highestNumericLabel > 0 ? highestNumericLabel + 1 : fallbackCount + 1);
}

function getSelectedPlainText(editor: Editor): string {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, '\n', '\n');
}

function isInlineJsonNode(node: JSONContent): boolean {
  return ['text', 'hardBreak', 'mathInline', 'footnoteReference'].includes(String(node.type ?? ''));
}

function normalizeFootnoteContent(content: JSONContent[]): JSONContent[] {
  if (!content.length) {
    return [{ type: 'paragraph' }];
  }

  const normalized: JSONContent[] = [];
  let pendingInlineContent: JSONContent[] = [];

  const flushInlineContent = () => {
    if (!pendingInlineContent.length) {
      return;
    }

    normalized.push({
      type: 'paragraph',
      content: pendingInlineContent,
    });
    pendingInlineContent = [];
  };

  content.forEach((node) => {
    if (isInlineJsonNode(node)) {
      pendingInlineContent.push(node);
      return;
    }

    flushInlineContent();
    normalized.push(node);
  });

  flushInlineContent();

  return normalized.length ? normalized : [{ type: 'paragraph' }];
}

function useEditorRevision(editor: Editor | null): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!editor) {
      return;
    }

    const rerender = () => setRevision((current) => current + 1);
    editor.on('transaction', rerender);
    editor.on('selectionUpdate', rerender);
    editor.on('focus', rerender);
    editor.on('blur', rerender);

    return () => {
      editor.off('transaction', rerender);
      editor.off('selectionUpdate', rerender);
      editor.off('focus', rerender);
      editor.off('blur', rerender);
    };
  }, [editor]);

  return revision;
}

function MobileActionButton({
  icon,
  customIcon,
  badgeText,
  label,
  onClick,
  active,
  disabled = false,
}: MobileActionButtonProps) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={clsx('mobile-toolbar-button', active && 'is-active')}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={preventEditorBlur}
      onPointerDown={preventEditorBlur}
      title={label}
      type="button"
    >
      {customIcon ? (
        customIcon
      ) : badgeText ? (
        <span className="mobile-toolbar-button__badge" aria-hidden="true">
          {badgeText}
        </span>
      ) : icon ? (
        <Icon name={icon} />
      ) : null}
    </button>
  );
}

function MobileHistoryButton({
  direction,
  label,
  onClick,
  disabled = false,
}: MobileHistoryButtonProps) {
  return (
    <button
      aria-label={label}
      className="mobile-toolbar-button"
      disabled={disabled}
      onClick={onClick}
      onMouseDown={preventEditorBlur}
      onPointerDown={preventEditorBlur}
      title={label}
      type="button"
    >
      <svg
        aria-hidden="true"
        className="mobile-history-icon"
        fill="none"
        height="18"
        viewBox="0 0 24 24"
        width="18"
      >
        {direction === 'undo' ? (
          <>
            <path
              d="M9 5.5L4.5 9.5L9 13.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
            <path
              d="M5 9.5H14.5A4.5 4.5 0 0 1 14.5 18.5H10.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
          </>
        ) : (
          <>
            <path
              d="M15 5.5L19.5 9.5L15 13.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
            <path
              d="M19 9.5H9.5A4.5 4.5 0 0 0 9.5 18.5H13.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
          </>
        )}
      </svg>
    </button>
  );
}

function useSheetDrag(enabled: boolean, onDismiss: () => void): MobileSheetDrag {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dismissRef = useRef(onDismiss);
  const dragYRef = useRef(0);
  const gestureRef = useRef<TouchDragGesture | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragY, setDragY] = useState(0);

  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const sheet = sheetRef.current;
    if (!sheet) {
      return;
    }

    const updateDragOffset = (nextDragY: number) => {
      const safeDragY = Math.max(0, nextDragY);
      dragYRef.current = safeDragY;
      setDragY(safeDragY);
      if (backdropRef.current) {
        backdropRef.current.style.opacity = String(
          1 - Math.min(safeDragY / 320, 0.7),
        );
      }
    };

    const resetDrag = (dismiss: boolean) => {
      gestureRef.current = null;
      dragYRef.current = 0;
      setDragging(false);
      setDragY(0);
      backdropRef.current?.style.removeProperty('opacity');
      if (dismiss) {
        dismissRef.current();
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        return;
      }

      const touch = event.touches[0];
      if (!touch) {
        return;
      }

      const target = event.target;
      const forcedFromDragControl =
        target instanceof Element &&
        Boolean(
          target.closest(
            '.mobile-more-sheet__handle, .mobile-more-sheet__header',
          ),
        );

      gestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        forcedFromDragControl,
        started: false,
        cancelled: false,
      };
    };

    const handleTouchMove = (event: TouchEvent) => {
      const gesture = gestureRef.current;
      const touch = event.touches[0];
      if (!gesture || !touch || event.touches.length !== 1 || gesture.cancelled) {
        return;
      }

      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      const absDeltaX = Math.abs(deltaX);
      const absDeltaY = Math.abs(deltaY);

      if (!gesture.started) {
        if (absDeltaX > 6 && absDeltaX >= absDeltaY) {
          gesture.cancelled = true;
          return;
        }

        if (absDeltaY <= 6) {
          return;
        }

        const scrollEl =
          sheet.querySelector<HTMLElement>('.mobile-more-sheet__body') ?? sheet;
        if (deltaY <= 0 || (!gesture.forcedFromDragControl && scrollEl.scrollTop > 0)) {
          gesture.cancelled = true;
          return;
        }

        if (absDeltaY <= absDeltaX) {
          return;
        }

        gesture.started = true;
        setDragging(true);
      }

      event.preventDefault();
      updateDragOffset(deltaY);
    };

    const handleTouchEnd = () => {
      const gesture = gestureRef.current;
      if (!gesture) {
        return;
      }

      if (!gesture.started) {
        gestureRef.current = null;
        return;
      }

      const elapsedMs = Math.max(performance.now() - gesture.startTime, 1);
      const distance = dragYRef.current;
      const downwardVelocity = distance / elapsedMs;
      resetDrag(distance >= 72 || downwardVelocity >= 0.45);
    };

    sheet.addEventListener('touchstart', handleTouchStart, { passive: true });
    sheet.addEventListener('touchmove', handleTouchMove, { passive: false });
    sheet.addEventListener('touchend', handleTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      sheet.removeEventListener('touchstart', handleTouchStart);
      sheet.removeEventListener('touchmove', handleTouchMove);
      sheet.removeEventListener('touchend', handleTouchEnd);
      sheet.removeEventListener('touchcancel', handleTouchEnd);
      gestureRef.current = null;
      backdropRef.current?.style.removeProperty('opacity');
    };
  }, [enabled]);

  return {
    sheetRef,
    backdropRef,
    dragging,
    dragY,
    backdropOpacity: dragging ? 1 - Math.min(dragY / 320, 0.7) : undefined,
  };
}

function MobileToolbar({
  editor,
  documentTitle,
  dirty,
  stats,
  lastSavedAt,
  sourceCursor,
  readOnly = false,
  sourceWordWrap = false,
  editorZoom = DEFAULT_EDITOR_ZOOM,
  theme,
  sourceMode,
  sidebarVisible,
  searchVisible,
  onToggleSidebar,
  onToggleReadOnly,
  onToggleSourceWordWrap,
  onSetEditorZoom,
  onNewDocument,
  onSave,
  onSaveAs,
  onOpen,
  onOpenFolder,
  onOpenSearch,
  onCloseSearch,
  onGoToLine,
  onToggleSourceMode,
  onInsertImage,
  onExportPdf,
  onExportImage,
  onShareMarkdown,
  onShareHtml,
  onShareImage,
  onOpenSettings,
  onSetTheme,
  themePalette,
  onSetThemePalette,
}: MobileToolbarProps) {
  useEditorRevision(editor);

  const appLanguage = useAppLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreClosing, setMoreClosing] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkClosing, setLinkClosing] = useState(false);
  const [linkDraft, setLinkDraft] = useState('https://');
  const [linkActionHref, setLinkActionHref] = useState<string | null>(null);
  const [linkActionClosing, setLinkActionClosing] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [tableClosing, setTableClosing] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(
    () => document.documentElement.dataset.keyboardOpen === 'true',
  );
  const [savePulse, setSavePulse] = useState(false);
  const showDesktopBarScrollButtons = !isTouchInteraction();
  const formatScrollerRef = useRef<HTMLDivElement | null>(null);
  const [formatScrollState, setFormatScrollState] = useState({ left: false, right: false });
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const moreCloseTimerRef = useRef<number | null>(null);
  const linkCloseTimerRef = useRef<number | null>(null);
  const linkActionCloseTimerRef = useRef<number | null>(null);
  const tableCloseTimerRef = useRef<number | null>(null);
  const savePulseTimerRef = useRef<number | null>(null);

  const labels = {
    sidebar: sidebarVisible ? translate('hideSidebar') : translate('showSidebar'),
    save: translate('save'),
    visual: translate('visual'),
    source: translate('source'),
    more: translate('viewMenu'),
    openFile: translate('openFile'),
    openFolder: translate('openFolder'),
    saveAs: translate('saveAs'),
    findReplace: translate('findReplace'),
    exportPdf: translate('exportPdf'),
    exportImage: translate('exportImage'),
    theme: translate('theme'),
    settings: translate('settings'),
    undo: translate('undo'),
    redo: translate('redo'),
    heading1: translate('heading1'),
    heading2: translate('heading2'),
    bold: translate('bold'),
    italic: translate('italic'),
    underline: translate('underline'),
    strike: translate('strike'),
    code: translate('code'),
    math: translate('math'),
    bullet: translate('bullet'),
    ordered: translate('ordered'),
    task: translate('task'),
    quote: translate('quote'),
    table: translate('table'),
    mermaid: translate('mermaid'),
    image: translate('image'),
    link: translate('link'),
    footnote: translate('footnote'),
    close: translate('close'),
    auto: translate('auto'),
    light: translate('light'),
    dark: translate('dark'),
  };

  const hideKeyboardLabel = appLanguage === 'en' ? 'Done' : '收起';
  const title = documentTitle.trim() || translate('untitled');
  const themeLabel =
    theme === 'system' ? labels.auto : theme === 'light' ? labels.light : labels.dark;
  const paletteSectionLabel =
    appLanguage === 'en' ? 'Color Palette' : '主题颜色';

  const openMore = useCallback(() => {
    if (moreCloseTimerRef.current !== null) {
      window.clearTimeout(moreCloseTimerRef.current);
      moreCloseTimerRef.current = null;
    }
    setMoreClosing(false);
    setMoreOpen(true);
  }, []);

  const closeMore = useCallback(() => {
    if (!moreOpen) {
      return;
    }

    setMoreOpen(false);
    setMoreClosing(true);
    if (moreCloseTimerRef.current !== null) {
      window.clearTimeout(moreCloseTimerRef.current);
    }
    moreCloseTimerRef.current = window.setTimeout(() => {
      setMoreClosing(false);
      moreCloseTimerRef.current = null;
    }, MOBILE_SHEET_EXIT_MS);
  }, [moreOpen]);

  const closeLink = useCallback(() => {
    if (!linkOpen) {
      return;
    }

    setLinkOpen(false);
    setLinkClosing(true);
    if (linkCloseTimerRef.current !== null) {
      window.clearTimeout(linkCloseTimerRef.current);
    }
    linkCloseTimerRef.current = window.setTimeout(() => {
      setLinkClosing(false);
      linkCloseTimerRef.current = null;
    }, MOBILE_SHEET_EXIT_MS);
  }, [linkOpen]);

  const openLinkAction = useCallback((href: string) => {
    if (linkActionCloseTimerRef.current !== null) {
      window.clearTimeout(linkActionCloseTimerRef.current);
      linkActionCloseTimerRef.current = null;
    }
    setLinkActionClosing(false);
    setLinkActionHref(href);
  }, []);

  const closeLinkAction = useCallback(() => {
    if (!linkActionHref) {
      return;
    }
    setLinkActionHref(null);
    setLinkActionClosing(true);
    if (linkActionCloseTimerRef.current !== null) {
      window.clearTimeout(linkActionCloseTimerRef.current);
    }
    linkActionCloseTimerRef.current = window.setTimeout(() => {
      setLinkActionClosing(false);
      linkActionCloseTimerRef.current = null;
    }, MOBILE_SHEET_EXIT_MS);
  }, [linkActionHref]);

  const openTableSheet = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (tableCloseTimerRef.current !== null) {
      window.clearTimeout(tableCloseTimerRef.current);
      tableCloseTimerRef.current = null;
    }
    setTableClosing(false);
    setTableOpen(true);
  }, []);

  const closeTableSheet = useCallback(() => {
    if (!tableOpen) {
      return;
    }
    setTableOpen(false);
    setTableClosing(true);
    if (tableCloseTimerRef.current !== null) {
      window.clearTimeout(tableCloseTimerRef.current);
    }
    tableCloseTimerRef.current = window.setTimeout(() => {
      setTableClosing(false);
      tableCloseTimerRef.current = null;
    }, MOBILE_SHEET_EXIT_MS);
  }, [tableOpen]);

  const moreDrag = useSheetDrag(moreOpen, closeMore);
  const linkDrag = useSheetDrag(linkOpen, closeLink);
  const linkActionDrag = useSheetDrag(Boolean(linkActionHref), closeLinkAction);
  const tableDrag = useSheetDrag(tableOpen, closeTableSheet);
  const moreEntered = useMountedEnter(moreOpen);
  const linkEntered = useMountedEnter(linkOpen);
  const linkActionEntered = useMountedEnter(Boolean(linkActionHref));
  const tableEntered = useMountedEnter(tableOpen);

  // On Android WebView, dismissing the keyboard or dragging native selection
  // handles while the editor is blurred updates window.getSelection() without
  // ProseMirror's DOMObserver syncing editor.state.selection. Reconcile the
  // live DOM range back into ProseMirror before running a formatting command,
  // and keep the keyboard closed whenever a non-empty selection exists.
  const visualChain = (requireFocus = false) => {
    if (!editor) {
      return null;
    }

    let hasSelection = !editor.state.selection.empty;
    let syncedRange: { from: number; to: number } | null = null;
    const domSelection = window.getSelection();
    if (domSelection && domSelection.rangeCount > 0 && !domSelection.isCollapsed) {
      const range = domSelection.getRangeAt(0);
      const editorDom = editor.view.dom;
      if (
        editorDom.contains(range.startContainer) &&
        editorDom.contains(range.endContainer)
      ) {
        try {
          const from = editor.view.posAtDOM(range.startContainer, range.startOffset);
          const to = editor.view.posAtDOM(range.endContainer, range.endOffset);
          const start = Math.min(from, to);
          const end = Math.max(from, to);
          if (end > start) {
            hasSelection = true;
            if (
              editor.state.selection.from !== start ||
              editor.state.selection.to !== end
            ) {
              syncedRange = { from: start, to: end };
            }
          }
        } catch {
          // Ignore invalid DOM range mappings.
        }
      }
    }

    const preserveClosedKeyboard = !requireFocus && !keyboardOpen && hasSelection;
    const chain = preserveClosedKeyboard ? editor.chain() : editor.chain().focus();
    return syncedRange ? chain.setTextSelection(syncedRange) : chain;
  };

  useEffect(() => {
    const syncKeyboardState = () => {
      setKeyboardOpen(document.documentElement.dataset.keyboardOpen === 'true');
    };
    const viewport = window.visualViewport;

    window.addEventListener('marivell:keyboard-change', syncKeyboardState);
    viewport?.addEventListener('resize', syncKeyboardState);
    syncKeyboardState();

    return () => {
      window.removeEventListener('marivell:keyboard-change', syncKeyboardState);
      viewport?.removeEventListener('resize', syncKeyboardState);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (moreCloseTimerRef.current !== null) {
        window.clearTimeout(moreCloseTimerRef.current);
      }
      if (linkCloseTimerRef.current !== null) {
        window.clearTimeout(linkCloseTimerRef.current);
      }
      if (linkActionCloseTimerRef.current !== null) {
        window.clearTimeout(linkActionCloseTimerRef.current);
      }
      if (tableCloseTimerRef.current !== null) {
        window.clearTimeout(tableCloseTimerRef.current);
      }
      if (savePulseTimerRef.current !== null) {
        window.clearTimeout(savePulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleMobileLinkTap = (event: Event) => {
      const detail = (event as CustomEvent<{ href?: string }>).detail;
      const href = detail?.href?.trim();
      if (!href) {
        return;
      }
      openLinkAction(href);
    };
    window.addEventListener('marivell:mobile-link-tap', handleMobileLinkTap);
    return () => {
      window.removeEventListener('marivell:mobile-link-tap', handleMobileLinkTap);
    };
  }, [openLinkAction]);

  useEffect(() => {
    if (!moreOpen && !linkOpen && !linkActionHref && !tableOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      closeLink();
      closeLinkAction();
      closeTableSheet();
      closeMore();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeLink, closeLinkAction, closeMore, closeTableSheet, linkActionHref, linkOpen, moreOpen, tableOpen]);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (linkOpen) {
        event.preventDefault();
        closeLink();
        return;
      }

      if (linkActionHref) {
        event.preventDefault();
        closeLinkAction();
        return;
      }

      if (tableOpen) {
        event.preventDefault();
        closeTableSheet();
        return;
      }

      if (moreOpen) {
        event.preventDefault();
        closeMore();
      }
    };

    // Capture the Android back event before EditorShell's bubble-phase exit handler.
    window.addEventListener('marivell:android-back', handleAndroidBack, true);
    return () => {
      window.removeEventListener('marivell:android-back', handleAndroidBack, true);
    };
  }, [closeLink, closeLinkAction, closeMore, closeTableSheet, linkActionHref, linkOpen, moreOpen, tableOpen]);

  useEffect(() => {
    if (!linkOpen) {
      return;
    }

    requestAnimationFrame(() => {
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
    });
  }, [linkOpen]);

  const runSheetAction = (action: () => void) => {
    closeMore();
    action();
  };

  const cycleTheme = () => {
    const currentIndex = THEME_ORDER.indexOf(theme);
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % THEME_ORDER.length;
    onSetTheme(THEME_ORDER[nextIndex]!);
  };

  const hideKeyboard = () => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    setKeyboardOpen(false);
  };

  const handleSaveTap = () => {
    setSavePulse(false);
    window.requestAnimationFrame(() => setSavePulse(true));
    if (savePulseTimerRef.current !== null) {
      window.clearTimeout(savePulseTimerRef.current);
    }
    savePulseTimerRef.current = window.setTimeout(() => {
      setSavePulse(false);
      savePulseTimerRef.current = null;
    }, 420);
    onSave();
  };

  const runSearchAction = () => {
    if (searchVisible) {
      onCloseSearch();
      return;
    }

    onOpenSearch(true);
  };

  const insertCodeBlock = () => {
    if (!editor) {
      return;
    }

    if (editor.state.selection.empty) {
      visualChain()?.toggleCodeBlock().run();
      return;
    }

    const selectedText = getSelectedPlainText(editor);
    visualChain()
      ?.command(({ state, tr }) => {
        const codeBlockNode = state.schema.nodes.codeBlock?.create(
          { language: null },
          selectedText ? [state.schema.text(selectedText)] : undefined,
        );

        if (!codeBlockNode) {
          return false;
        }

        tr.replaceSelectionWith(codeBlockNode, false);
        tr.scrollIntoView();

        return true;
      })
      .run();
  };

  const toggleCodeOrCodeBlock = () => {
    if (!editor) {
      return;
    }

    if (editor.isActive('code')) {
      visualChain()?.toggleCode().run();
      return;
    }

    if (editor.isActive('codeBlock')) {
      visualChain()?.toggleCodeBlock().run();
      return;
    }

    if (editor.state.selection.empty) {
      insertCodeBlock();
      return;
    }

    visualChain()?.toggleCode().run();
  };

  const insertFootnote = () => {
    if (!editor) {
      return;
    }

    const label = getNextFootnoteLabel(editor);
    const selectionEmpty = editor.state.selection.empty;
    const selectedContent = selectionEmpty
      ? [{ type: 'paragraph' }]
      : normalizeFootnoteContent(
          editor.state.selection.content().content.toJSON() as JSONContent[],
        );

    visualChain()
      ?.command(({ state, tr }) => {
        const referenceNode = state.schema.nodes.footnoteReference?.create({ label });
        const definitionNode = state.schema.nodes.footnoteDefinition?.create(
          { label },
          selectedContent.length
            ? selectedContent.map((node) => state.schema.nodeFromJSON(node))
            : undefined,
        );

        if (!referenceNode || !definitionNode) {
          return false;
        }

        tr.replaceSelectionWith(referenceNode, false);

        if (selectionEmpty) {
          tr.insert(tr.doc.content.size, definitionNode);
        } else {
          const paragraphNode = state.schema.nodes.paragraph?.create();

          if (!paragraphNode) {
            return false;
          }

          const insertAfter = state.selection.$to.after(1);
          tr.insert(tr.mapping.map(insertAfter), [paragraphNode, definitionNode]);
        }

        tr.scrollIntoView();

        return true;
      })
      .run();
  };

  const openLinkEditor = () => {
    if (!editor) {
      return;
    }

    const currentHref = String(editor.getAttributes('link').href ?? '').trim();
    setLinkDraft(currentHref || 'https://');
    closeMore();
    if (linkCloseTimerRef.current !== null) {
      window.clearTimeout(linkCloseTimerRef.current);
      linkCloseTimerRef.current = null;
    }
    setLinkClosing(false);
    setLinkOpen(true);
  };

  const applyLink = () => {
    if (!editor) {
      return;
    }

    const href = linkDraft.trim();
    if (!href) {
      return;
    }

    if (editor.state.selection.empty) {
      visualChain(true)
        ?.insertContent({
          type: 'text',
          text: translate('linkText'),
          marks: [
            {
              type: 'link',
              attrs: { href },
            },
          ],
        })
        .run();
    } else {
      visualChain()?.extendMarkRange('link').setLink({ href }).run();
    }

    closeLink();
  };

  const removeLink = () => {
    if (!editor) {
      return;
    }

    visualChain()?.extendMarkRange('link').unsetLink().run();
    closeLink();
  };

  const getSourceTextarea = () =>
    document.querySelector<HTMLTextAreaElement>('.source-editor__input');

  const runSourceHistoryCommand = (command: 'undo' | 'redo' | 'selectAll') => {
    const sourceTextarea = getSourceTextarea();
    if (!sourceTextarea) {
      return;
    }

    sourceTextarea.focus();
    document.execCommand(command);
  };

  const insertSourceMarkdown = ({ prefix, suffix = '' }: MobileSourceInsert) => {
    const sourceTextarea = getSourceTextarea();
    if (!sourceTextarea) {
      return;
    }

    const start = sourceTextarea.selectionStart;
    const end = sourceTextarea.selectionEnd;
    const value = sourceTextarea.value;
    const selected = value.slice(start, end);
    const insertion = `${prefix}${selected}${suffix}`;
    const expectedValue = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
    const preserveClosedKeyboard =
      !keyboardOpen &&
      selected.length > 0 &&
      document.activeElement !== sourceTextarea;

    let insertedViaExecCommand = false;
    if (!preserveClosedKeyboard) {
      sourceTextarea.focus();
      sourceTextarea.setSelectionRange(start, end);
      insertedViaExecCommand =
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, insertion) &&
        sourceTextarea.value === expectedValue;
    }

    if (!insertedViaExecCommand) {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )?.set;

      valueSetter?.call(sourceTextarea, expectedValue);
      sourceTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    if (selected) {
      sourceTextarea.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    } else {
      const cursor = start + prefix.length;
      sourceTextarea.setSelectionRange(cursor, cursor);
    }
  };

  const insertLatexSymbol = (item: LatexQuickSymbol) => {
    if (readOnly) {
      return;
    }
    const prefix = item.prefix;
    const suffix = item.suffix ?? '';

    if (sourceMode) {
      const sourceTextarea = getSourceTextarea();
      if (!sourceTextarea) {
        return;
      }
      const start = sourceTextarea.selectionStart ?? 0;
      const end = sourceTextarea.selectionEnd ?? start;
      const value = sourceTextarea.value;
      const selected = value.slice(start, end);
      const insertion = `${prefix}${selected}${suffix}`;
      const expectedValue = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
      sourceTextarea.focus();
      sourceTextarea.setSelectionRange(start, end);
      const inserted =
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, insertion) &&
        sourceTextarea.value === expectedValue;
      if (!inserted) {
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value',
        )?.set;
        valueSetter?.call(sourceTextarea, expectedValue);
        sourceTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const nextCursor = selected
        ? start + prefix.length + selected.length
        : start + (item.cursorOffset ?? prefix.length);
      sourceTextarea.setSelectionRange(nextCursor, nextCursor);
      return;
    }

    if (!editor || editor.isDestroyed) {
      return;
    }
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, '');
    const text = `${prefix}${selected}${suffix}`;
    const tr = editor.state.tr.insertText(text, from, to);
    const nextPos = selected
      ? from + prefix.length + selected.length
      : from + (item.cursorOffset ?? prefix.length);
    tr.setSelection(TextSelection.create(tr.doc, Math.min(nextPos, tr.doc.content.size)));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  };

  const readMinutes = Math.max(1, Math.ceil((stats?.words ?? 0) / 300));
  const saveStatusText = dirty
    ? translate('unsaved')
    : lastSavedAt
      ? translate('saved')
      : translate('notSaved');

  const moreSheet = moreOpen || moreClosing
    ? createPortal(
        <>
          <div
            ref={moreDrag.backdropRef}
            className={clsx(
              'mobile-sheet-backdrop',
              !moreEntered && moreOpen && 'is-entering',
              moreClosing && 'is-closing',
              moreDrag.dragging && 'is-dragging',
            )}
            onClick={closeMore}
            role="presentation"
            style={
              moreDrag.backdropOpacity !== undefined
                ? { opacity: moreDrag.backdropOpacity }
                : undefined
            }
          />
          <section
            aria-label={labels.more}
            aria-modal="true"
            ref={moreDrag.sheetRef}
            className={clsx(
              'mobile-more-sheet',
              !moreEntered && moreOpen && 'is-entering',
              moreClosing && 'is-closing',
              moreDrag.dragging && 'is-dragging',
            )}
            role="dialog"
            style={
              moreDrag.dragging || moreDrag.dragY > 0
                ? { transform: `translateY(${moreDrag.dragY}px)` }
                : undefined
            }
          >
            <div className="mobile-more-sheet__handle" aria-hidden="true" />
            <div className="mobile-more-sheet__header">
              <span className="mobile-more-sheet__title">{title}</span>
              <span
                className={clsx(
                  'mobile-more-sheet__status',
                  dirty && 'is-dirty',
                )}
              >
                {saveStatusText}
              </span>
            </div>

            <div className="mobile-more-sheet__body">
            {stats ? (
              <div className="mobile-stats-strip" aria-label={translate('document')}>
                <span>{stats.lines} {translate('lines')}</span>
                <span>·</span>
                <span>{stats.words} {translate('words')}</span>
                <span>·</span>
                <span>{stats.characters} {translate('characters')}</span>
                <span>·</span>
                <span>{translate('aboutMinutes', { count: readMinutes })}</span>
                {sourceCursor ? (
                  <>
                    <span>·</span>
                    <span>
                      {translate('lineColumn', {
                        line: sourceCursor.line,
                        column: sourceCursor.column,
                      })}
                    </span>
                  </>
                ) : null}
              </div>
            ) : null}

            <div className="mobile-more-sheet__actions mobile-more-sheet__actions--grid">
              {onNewDocument ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => runSheetAction(onNewDocument)}
                  type="button"
                >
                  <Icon name="newWindow" />
                  <span>{translate('newDocument')}</span>
                </button>
              ) : null}
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onOpen)}
                type="button"
              >
                <Icon name="open" />
                <span>{labels.openFile}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onOpenFolder)}
                type="button"
              >
                <Icon name="folder" />
                <span>{labels.openFolder}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onSaveAs)}
                type="button"
              >
                <Icon name="saveAs" />
                <span>{labels.saveAs}</span>
              </button>
              <button
                className={clsx('mobile-sheet-row', searchVisible && 'is-active')}
                onClick={() => runSheetAction(() => onOpenSearch(true))}
                type="button"
              >
                <Icon name="search" />
                <span>{labels.findReplace}</span>
              </button>
              {sourceMode && onGoToLine ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => runSheetAction(onGoToLine)}
                  type="button"
                >
                  <Icon name="source" />
                  <span>{translate('goToLine')}</span>
                </button>
              ) : null}
              {sourceMode && onToggleSourceWordWrap ? (
                <button
                  aria-pressed={sourceWordWrap}
                  className={clsx('mobile-sheet-row', sourceWordWrap && 'is-active')}
                  onClick={() => runSheetAction(onToggleSourceWordWrap)}
                  type="button"
                >
                  <Icon name="source" />
                  <span>{translate('sourceWordWrap')}</span>
                </button>
              ) : null}
              {onToggleReadOnly ? (
                <button
                  aria-pressed={readOnly}
                  className={clsx('mobile-sheet-row', readOnly && 'is-active')}
                  onClick={() => runSheetAction(onToggleReadOnly)}
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    fill="none"
                    height="20"
                    viewBox="0 0 24 24"
                    width="20"
                  >
                    <path
                      d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.8"
                    />
                    <circle
                      cx="12"
                      cy="12"
                      r="3"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    />
                  </svg>
                  <span>{readOnly ? translate('readingModeOn') : translate('readingModeOff')}</span>
                </button>
              ) : null}
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onExportPdf)}
                type="button"
              >
                <Icon name="save" />
                <span>{labels.exportPdf}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onExportImage)}
                type="button"
              >
                <Icon name="image" />
                <span>{labels.exportImage}</span>
              </button>
              {onShareMarkdown ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => runSheetAction(onShareMarkdown)}
                  type="button"
                >
                  <Icon name="link" />
                  <span>{translate('shareMarkdown')}</span>
                </button>
              ) : null}
              {onShareHtml ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => runSheetAction(onShareHtml)}
                  type="button"
                >
                  <Icon name="source" />
                  <span>{translate('shareHtml')}</span>
                </button>
              ) : null}
              {onShareImage ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => runSheetAction(onShareImage)}
                  type="button"
                >
                  <Icon name="image" />
                  <span>{translate('shareImage')}</span>
                </button>
              ) : null}
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onOpenSettings)}
                type="button"
              >
                <Icon name="menu" />
                <span>{labels.settings}</span>
              </button>
            </div>

            {onSetEditorZoom ? (
              <div className="mobile-zoom-row" role="group" aria-label={translate('editorFontSize')}>
                <span className="mobile-zoom-row__label">{translate('editorFontSize')}</span>
                <div className="mobile-zoom-row__controls">
                  <button
                    aria-label={translate('zoomOut')}
                    className="mobile-zoom-row__button"
                    disabled={editorZoom <= MIN_EDITOR_ZOOM}
                    onClick={() => onSetEditorZoom(clampEditorZoom(editorZoom - EDITOR_ZOOM_STEP))}
                    type="button"
                  >
                    A-
                  </button>
                  <button
                    aria-label={translate('zoomReset')}
                    className="mobile-zoom-row__value"
                    onClick={() => onSetEditorZoom(DEFAULT_EDITOR_ZOOM)}
                    type="button"
                  >
                    {editorZoom}%
                  </button>
                  <button
                    aria-label={translate('zoomIn')}
                    className="mobile-zoom-row__button"
                    disabled={editorZoom >= MAX_EDITOR_ZOOM}
                    onClick={() => onSetEditorZoom(clampEditorZoom(editorZoom + EDITOR_ZOOM_STEP))}
                    type="button"
                  >
                    A+
                  </button>
                </div>
              </div>
            ) : null}

            <div className="mobile-theme-modes" role="group" aria-label={labels.theme}>
              <button
                aria-pressed={theme === 'system'}
                className={clsx('mobile-theme-mode', theme === 'system' && 'is-active')}
                onClick={() => onSetTheme('system')}
                type="button"
              >
                <Icon name="autoTheme" />
                <span>{labels.auto}</span>
              </button>
              <button
                aria-pressed={theme === 'light'}
                className={clsx('mobile-theme-mode', theme === 'light' && 'is-active')}
                onClick={() => onSetTheme('light')}
                type="button"
              >
                <Icon name="sun" />
                <span>{labels.light}</span>
              </button>
              <button
                aria-pressed={theme === 'dark'}
                className={clsx('mobile-theme-mode', theme === 'dark' && 'is-active')}
                onClick={() => onSetTheme('dark')}
                type="button"
              >
                <Icon name="moon" />
                <span>{labels.dark}</span>
              </button>
            </div>

            <div className="mobile-palette-section">
              <div className="mobile-palette-section__title">{paletteSectionLabel}</div>
              <div
                aria-label={paletteSectionLabel}
                className="mobile-palette-strip"
                onWheel={handleHorizontalWheel}
                role="group"
              >
                {THEME_PALETTE_OPTIONS.map((option) => {
                  const chipLabel = appLanguage === 'en' ? option.labelEn : option.label;
                  return (
                  <button
                    aria-label={`${paletteSectionLabel}: ${chipLabel}`}
                    aria-pressed={option.id === themePalette}
                    className={clsx(
                      'mobile-palette-chip',
                      option.id === themePalette && 'is-active',
                    )}
                    key={option.id}
                    onClick={() => onSetThemePalette?.(option.id)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="mobile-palette-chip__swatch"
                      style={{ background: option.swatch }}
                    />
                    <span>{chipLabel}</span>
                  </button>
                  );
                })}
              </div>
            </div>
            </div>
          </section>
        </>,
        document.body,
      )
    : null;

  const linkSheet = linkOpen || linkClosing
    ? createPortal(
        <>
          <div
            ref={linkDrag.backdropRef}
            className={clsx(
              'mobile-sheet-backdrop',
              !linkEntered && linkOpen && 'is-entering',
              linkClosing && 'is-closing',
              linkDrag.dragging && 'is-dragging',
            )}
            onClick={closeLink}
            role="presentation"
            style={
              linkDrag.backdropOpacity !== undefined
                ? { opacity: linkDrag.backdropOpacity }
                : undefined
            }
          />
          <section
            aria-label={labels.link}
            aria-modal="true"
            ref={linkDrag.sheetRef}
            className={clsx(
              'mobile-link-sheet',
              !linkEntered && linkOpen && 'is-entering',
              linkClosing && 'is-closing',
              linkDrag.dragging && 'is-dragging',
            )}
            role="dialog"
            style={
              linkDrag.dragging || linkDrag.dragY > 0
                ? { transform: `translateY(${linkDrag.dragY}px)` }
                : undefined
            }
          >
            <div className="mobile-more-sheet__handle" aria-hidden="true" />
            <div className="mobile-more-sheet__header">
              <span className="mobile-more-sheet__title">{labels.link}</span>
            </div>
            <input
              ref={linkInputRef}
              className="mobile-link-sheet__input"
              onChange={(event) => setLinkDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyLink();
                }
              }}
              placeholder={translate('linkPlaceholder')}
              spellCheck={false}
              type="url"
              value={linkDraft}
            />
            <div className="mobile-link-sheet__actions">
              <button
                className="mobile-sheet-button"
                disabled={!editor}
                onClick={removeLink}
                type="button"
              >
                {translate('linkRemove')}
              </button>
              {linkDraft.trim() && linkDraft.trim() !== 'https://' ? (
                <button
                  className="mobile-sheet-button"
                  onClick={() => {
                    const href = linkDraft.trim();
                    closeLink();
                    void window.markdownEditor.openExternal(href);
                  }}
                  type="button"
                >
                  {translate('linkOpen')}
                </button>
              ) : null}
              <button
                className="mobile-sheet-button is-primary"
                disabled={!editor || !linkDraft.trim()}
                onClick={applyLink}
                type="button"
              >
                {translate('linkApply')}
              </button>
            </div>
          </section>
        </>,
        document.body,
      )
    : null;

  const linkActionSheet = linkActionHref || linkActionClosing
    ? createPortal(
        <>
          <div
            ref={linkActionDrag.backdropRef}
            className={clsx(
              'mobile-sheet-backdrop',
              !linkActionEntered && Boolean(linkActionHref) && 'is-entering',
              linkActionClosing && 'is-closing',
              linkActionDrag.dragging && 'is-dragging',
            )}
            onClick={closeLinkAction}
            role="presentation"
            style={
              linkActionDrag.backdropOpacity !== undefined
                ? { opacity: linkActionDrag.backdropOpacity }
                : undefined
            }
          />
          <section
            aria-label={labels.link}
            aria-modal="true"
            ref={linkActionDrag.sheetRef}
            className={clsx(
              'mobile-more-sheet',
              'mobile-link-action-sheet',
              !linkActionEntered && Boolean(linkActionHref) && 'is-entering',
              linkActionClosing && 'is-closing',
              linkActionDrag.dragging && 'is-dragging',
            )}
            role="dialog"
            style={
              linkActionDrag.dragging || linkActionDrag.dragY > 0
                ? { transform: `translateY(${linkActionDrag.dragY}px)` }
                : undefined
            }
          >
            <div className="mobile-more-sheet__handle" aria-hidden="true" />
            <div className="mobile-more-sheet__header">
              <span className="mobile-more-sheet__title">{labels.link}</span>
            </div>
            <div className="mobile-more-sheet__body">
            {linkActionHref ? (
              <div className="mobile-link-action-sheet__url">{linkActionHref}</div>
            ) : null}
            <div className="mobile-more-sheet__actions">
              <button
                className="mobile-sheet-row"
                onClick={() => {
                  const href = linkActionHref;
                  closeLinkAction();
                  if (href) {
                    void window.markdownEditor.openExternal(href);
                  }
                }}
                type="button"
              >
                <Icon name="link" />
                <span>{translate('linkOpen')}</span>
              </button>
              {!readOnly ? (
                <button
                  className="mobile-sheet-row"
                  onClick={() => {
                    const href = linkActionHref ?? '';
                    closeLinkAction();
                    setLinkDraft(href || 'https://');
                    setLinkClosing(false);
                    setLinkOpen(true);
                  }}
                  type="button"
                >
                  <Icon name="source" />
                  <span>{translate('linkEdit')}</span>
                </button>
              ) : null}
              <button
                className="mobile-sheet-row"
                onClick={() => {
                  const href = linkActionHref;
                  closeLinkAction();
                  if (href) {
                    void navigator.clipboard
                      ?.writeText(href)
                      .catch(() => window.markdownEditor?.writeClipboard?.({ text: href }))
                      .catch(() => undefined);
                  }
                }}
                type="button"
              >
                <Icon name="copy" />
                <span>{translate('linkCopy')}</span>
              </button>
              {!readOnly ? (
                <button
                  className="mobile-sheet-row is-danger"
                  onClick={() => {
                    closeLinkAction();
                    visualChain()?.extendMarkRange('link').unsetLink().run();
                  }}
                  type="button"
                >
                  <Icon name="cut" />
                  <span>{translate('linkRemove')}</span>
                </button>
              ) : null}
            </div>
            </div>
          </section>
        </>,
        document.body,
      )
    : null;

  const runTableAction = (action: () => void) => {
    closeTableSheet();
    action();
  };

  const tableSheet = tableOpen || tableClosing
    ? createPortal(
        <>
          <div
            ref={tableDrag.backdropRef}
            className={clsx(
              'mobile-sheet-backdrop',
              !tableEntered && tableOpen && 'is-entering',
              tableClosing && 'is-closing',
              tableDrag.dragging && 'is-dragging',
            )}
            onClick={closeTableSheet}
            role="presentation"
            style={
              tableDrag.backdropOpacity !== undefined
                ? { opacity: tableDrag.backdropOpacity }
                : undefined
            }
          />
          <section
            aria-label={translate('tableEditing')}
            aria-modal="true"
            ref={tableDrag.sheetRef}
            className={clsx(
              'mobile-more-sheet',
              'mobile-table-sheet',
              !tableEntered && tableOpen && 'is-entering',
              tableClosing && 'is-closing',
              tableDrag.dragging && 'is-dragging',
            )}
            role="dialog"
            style={
              tableDrag.dragging || tableDrag.dragY > 0
                ? { transform: `translateY(${tableDrag.dragY}px)` }
                : undefined
            }
          >
            <div className="mobile-more-sheet__handle" aria-hidden="true" />
            <div className="mobile-more-sheet__header">
              <span className="mobile-more-sheet__title">{translate('tableEditing')}</span>
            </div>
            <div className="mobile-more-sheet__body">
            <div className="mobile-more-sheet__actions">
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().addRowBefore().run())}
                type="button"
              >
                <Icon name="rowAddBefore" />
                <span>{translate('insertRowAbove')}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().addRowAfter().run())}
                type="button"
              >
                <Icon name="rowAddAfter" />
                <span>{translate('insertRowBelow')}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().deleteRow().run())}
                type="button"
              >
                <Icon name="rowDelete" />
                <span>{translate('deleteRow')}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().addColumnBefore().run())}
                type="button"
              >
                <Icon name="columnAddBefore" />
                <span>{translate('insertColumnLeft')}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().addColumnAfter().run())}
                type="button"
              >
                <Icon name="columnAddAfter" />
                <span>{translate('insertColumnRight')}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runTableAction(() => editor?.chain().focus().deleteColumn().run())}
                type="button"
              >
                <Icon name="columnDelete" />
                <span>{translate('deleteColumn')}</span>
              </button>
              <button
                className="mobile-sheet-row is-danger"
                onClick={() => runTableAction(() => editor?.chain().focus().deleteTable().run())}
                type="button"
              >
                <Icon name="tableDelete" />
                <span>{translate('deleteTable')}</span>
              </button>
            </div>
            </div>
          </section>
        </>,
        document.body,
      )
    : null;

  const canUndo = editor?.can().undo() ?? false;
  const canRedo = editor?.can().redo() ?? false;
  const inTable = editor?.isActive('table') ?? false;
  const inMathContext =
    !readOnly &&
    (sourceMode
      ? isSourceCursorInMath(getSourceTextarea())
      : editor?.state.selection.$from.parent.type.name === 'inlineMath');

  useEffect(() => {
    const root = document.documentElement;
    if (inMathContext) {
      root.dataset.latexBarOpen = 'true';
      const rafId = window.requestAnimationFrame(() => {
        const latexBar = document.querySelector<HTMLElement>('.mobile-latex-bar');
        const frame = document.querySelector<HTMLElement>('.editor-frame');
        if (!latexBar || !frame) {
          return;
        }
        const barTop = latexBar.getBoundingClientRect().top;
        if (!sourceMode && editor && !editor.isDestroyed) {
          try {
            const coords = editor.view.coordsAtPos(editor.state.selection.from);
            if (coords.bottom > barTop - 12) {
              frame.scrollTop += coords.bottom - (barTop - 20);
            }
          } catch {
            // ignore transient selection coord errors
          }
        }
      });
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }
    delete root.dataset.latexBarOpen;
    return undefined;
  }, [editor, inMathContext, sourceMode]);

  const updateFormatScrollState = useCallback(() => {
    const el = formatScrollerRef.current;
    if (!el) {
      return;
    }
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setFormatScrollState((current) =>
      current.left === left && current.right === right ? current : { left, right },
    );
  }, []);

  useEffect(() => {
    if (!showDesktopBarScrollButtons || readOnly) {
      return;
    }
    const el = formatScrollerRef.current;
    if (!el) {
      return;
    }
    updateFormatScrollState();
    const ro = new ResizeObserver(updateFormatScrollState);
    ro.observe(el);
    window.addEventListener('resize', updateFormatScrollState);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateFormatScrollState);
    };
  }, [readOnly, showDesktopBarScrollButtons, sourceMode, updateFormatScrollState]);

  const scrollFormatBarBy = useCallback((delta: number) => {
    const el = formatScrollerRef.current;
    if (!el) {
      return;
    }
    el.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    return () => {
      delete document.documentElement.dataset.latexBarOpen;
    };
  }, []);

  const visualActions = (
    <>
      <MobileHistoryButton
        direction="undo"
        disabled={!canUndo}
        label={labels.undo}
        onClick={() => visualChain()?.undo().run()}
      />
      <MobileHistoryButton
        direction="redo"
        disabled={!canRedo}
        label={labels.redo}
        onClick={() => visualChain()?.redo().run()}
      />
      {inTable ? (
        <button
          aria-expanded={tableOpen}
          aria-label={translate('tableEditing')}
          className={clsx('mobile-toolbar-pill', tableOpen && 'is-active')}
          onClick={openTableSheet}
          onMouseDown={preventEditorBlur}
          onPointerDown={preventEditorBlur}
          title={translate('tableEditing')}
          type="button"
        >
          <Icon name="table" />
          <span>{translate('tableEditing')}</span>
        </button>
      ) : null}
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      <MobileActionButton
        active={editor?.isActive('heading', { level: 1 }) ?? false}
        icon="heading1"
        label={labels.heading1}
        onClick={() => visualChain()?.toggleHeading({ level: 1 }).run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('heading', { level: 2 }) ?? false}
        icon="heading2"
        label={labels.heading2}
        onClick={() => visualChain()?.toggleHeading({ level: 2 }).run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('bold') ?? false}
        icon="bold"
        label={labels.bold}
        onClick={() => visualChain()?.toggleBold().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('italic') ?? false}
        icon="italic"
        label={labels.italic}
        onClick={() => visualChain()?.toggleItalic().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('underline') ?? false}
        icon="underline"
        label={labels.underline}
        onClick={() => visualChain()?.toggleUnderline().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('strike') ?? false}
        icon="strike"
        label={labels.strike}
        onClick={() => visualChain()?.toggleStrike().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={(editor?.isActive('link') ?? false) || linkOpen}
        icon="link"
        label={labels.link}
        onClick={openLinkEditor}
        disabled={!editor}
      />
      <MobileActionButton
        active={(editor?.isActive('codeBlock') ?? false) || (editor?.isActive('code') ?? false)}
        icon="code"
        label={labels.code}
        onClick={toggleCodeOrCodeBlock}
        disabled={!editor}
      />
      <MobileActionButton
        icon="math"
        label={translate('inlineMath')}
        onClick={() => visualChain(true)?.insertInlineMath().run()}
        disabled={!editor}
      />
      <MobileActionButton
        customIcon={<BlockMathIcon />}
        label={translate('blockMath')}
        onClick={() => visualChain(true)?.insertMathBlock().run()}
        disabled={!editor}
      />
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      <MobileActionButton
        active={editor?.isActive('bulletList') ?? false}
        icon="bullet"
        label={labels.bullet}
        onClick={() => visualChain()?.toggleBulletList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('orderedList') ?? false}
        icon="ordered"
        label={labels.ordered}
        onClick={() => visualChain()?.toggleOrderedList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('taskList') ?? false}
        icon="task"
        label={labels.task}
        onClick={() => visualChain()?.toggleTaskList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('blockquote') ?? false}
        icon="quote"
        label={labels.quote}
        onClick={() => visualChain()?.toggleBlockquote().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={inTable}
        icon="table"
        label={inTable ? translate('tableEditing') : labels.table}
        onClick={() => {
          if (inTable) {
            openTableSheet();
            return;
          }
          visualChain(true)?.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
        }}
        disabled={!editor}
      />
      <MobileActionButton
        icon="diagram"
        label={labels.mermaid}
        onClick={() => visualChain(true)?.insertMermaidBlock('').run()}
        disabled={!editor}
      />
      <MobileActionButton
        icon="image"
        label={labels.image}
        onClick={onInsertImage}
        disabled={!editor}
      />
      <MobileActionButton
        icon="footnote"
        label={labels.footnote}
        onClick={insertFootnote}
        disabled={!editor}
      />
    </>
  );

  const sourceActions = (
    <>
      <MobileHistoryButton
        direction="undo"
        label={labels.undo}
        onClick={() => runSourceHistoryCommand('undo')}
      />
      <MobileHistoryButton
        direction="redo"
        label={labels.redo}
        onClick={() => runSourceHistoryCommand('redo')}
      />
      <MobileActionButton
        active={searchVisible}
        icon="search"
        label={labels.findReplace}
        onClick={runSearchAction}
      />
      {onGoToLine ? (
        <MobileActionButton
          badgeText={sourceCursor ? `L${sourceCursor.line}` : ':L'}
          label={translate('goToLine')}
          onClick={onGoToLine}
        />
      ) : null}
      {onToggleSourceWordWrap ? (
        <MobileActionButton
          active={sourceWordWrap}
          customIcon={<WordWrapIcon />}
          label={translate('sourceWordWrap')}
          onClick={onToggleSourceWordWrap}
        />
      ) : null}
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      {SOURCE_MARKDOWN_INSERTS.map((insert) => (
        <MobileActionButton
          customIcon={insert.labelKey === 'blockMath' ? <BlockMathIcon /> : undefined}
          icon={insert.labelKey === 'blockMath' ? undefined : insert.icon}
          key={insert.labelKey}
          label={translate(insert.labelKey)}
          onClick={() => insertSourceMarkdown(insert)}
        />
      ))}
      <MobileActionButton
        icon="image"
        label={labels.image}
        onClick={onInsertImage}
      />
    </>
  );

  return (
    <>
      <header className="mobile-header">
        <button
          aria-label={labels.sidebar}
          aria-pressed={sidebarVisible}
          className={clsx('mobile-header__button', sidebarVisible && 'is-active')}
          onClick={onToggleSidebar}
          type="button"
        >
          <Icon name="sidebar" />
        </button>

        <div className="mobile-header__title" title={title}>
          <span>{title}</span>
          {dirty ? (
            <span
              aria-label={translate('unsaved')}
              className="mobile-header__dirty"
              title={translate('unsaved')}
            />
          ) : null}
        </div>

        <div className="mobile-header__actions">
          {readOnly && onToggleReadOnly ? (
            <button
              aria-label={translate('readingModeOn')}
              aria-pressed={true}
              className="mobile-header__reading-pill"
              onClick={onToggleReadOnly}
              title={translate('readingModeOn')}
              type="button"
            >
              {translate('readingMode')}
            </button>
          ) : null}
          <button
            aria-label={labels.save}
            className={clsx('mobile-header__button', savePulse && 'is-saved-pulse')}
            onClick={handleSaveTap}
            onMouseDown={preventEditorBlur}
            title={labels.save}
            type="button"
          >
            <Icon name="save" />
          </button>
          <button
            aria-label={sourceMode ? translate('switchVisual') : translate('switchSource')}
            aria-pressed={sourceMode}
            className={clsx('mobile-header__button', sourceMode && 'is-active')}
            onClick={onToggleSourceMode}
            title={sourceMode ? translate('switchVisual') : translate('switchSource')}
            type="button"
          >
            <Icon name="source" />
          </button>
          <button
            aria-expanded={moreOpen}
            aria-label={labels.more}
            className={clsx('mobile-header__button', moreOpen && 'is-active')}
            onClick={openMore}
            title={labels.more}
            type="button"
          >
            <Icon name="menu" />
          </button>
        </div>

      </header>

      {!readOnly && inMathContext ? (
        <div
          className="mobile-latex-bar"
          role="toolbar"
          aria-label={translate('latexSymbols')}
        >
          <div className="mobile-latex-bar__scroller" onWheel={handleHorizontalWheel}>
            {LATEX_QUICK_SYMBOLS.map((item) => (
              <span className="mobile-latex-bar__item" key={item.id}>
                <button
                  aria-label={item.label}
                  className="mobile-latex-chip"
                  onClick={() => insertLatexSymbol(item)}
                  onMouseDown={preventEditorBlur}
                  onPointerDown={preventEditorBlur}
                  title={item.label}
                  type="button"
                >
                  {renderLatexSymbolGlyph(item)}
                </button>
                {item.separatorAfter ? (
                  <span className="mobile-latex-bar__separator" aria-hidden="true" />
                ) : null}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {!readOnly ? (
        <div className="mobile-format-bar" role="toolbar" aria-label={translate('textStyle')}>
          {showDesktopBarScrollButtons && formatScrollState.left ? (
            <button
              aria-label={appLanguage === 'en' ? 'Scroll toolbar left' : '向左滚动工具栏'}
              className="mobile-format-bar__nav mobile-format-bar__nav--left"
              onClick={() => scrollFormatBarBy(-220)}
              onMouseDown={preventEditorBlur}
              type="button"
            >
              <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
                <path
                  d="M10 3.5L5.5 8L10 12.5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.8"
                />
              </svg>
            </button>
          ) : null}
          <div
            ref={formatScrollerRef}
            className="mobile-format-bar__scroller"
            onScroll={showDesktopBarScrollButtons ? updateFormatScrollState : undefined}
            onWheel={handleHorizontalWheel}
          >
            {sourceMode ? sourceActions : visualActions}
          </div>
          {showDesktopBarScrollButtons && formatScrollState.right ? (
            <button
              aria-label={appLanguage === 'en' ? 'Scroll toolbar right' : '向右滚动工具栏'}
              className="mobile-format-bar__nav mobile-format-bar__nav--right"
              onClick={() => scrollFormatBarBy(220)}
              onMouseDown={preventEditorBlur}
              type="button"
            >
              <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
                <path
                  d="M6 3.5L10.5 8L6 12.5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.8"
                />
              </svg>
            </button>
          ) : null}
          <div
            className={clsx(
              'mobile-format-bar__dismiss-wrap',
              keyboardOpen && 'is-visible',
            )}
          >
            <button
              aria-label={hideKeyboardLabel}
              className="mobile-format-bar__keyboard"
              onClick={hideKeyboard}
              onMouseDown={preventEditorBlur}
              tabIndex={keyboardOpen ? 0 : -1}
              title={hideKeyboardLabel}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                height="20"
                viewBox="0 0 20 20"
                width="20"
              >
                <path
                  d="M5 7.5L10 12.5L15 7.5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                />
              </svg>
            </button>
          </div>
        </div>
      ) : null}

      {moreSheet}
      {linkSheet}
      {linkActionSheet}
      {tableSheet}
    </>
  );
}

export default memo(MobileToolbar);
