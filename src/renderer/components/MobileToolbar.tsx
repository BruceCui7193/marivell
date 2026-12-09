import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import type { JSONContent } from '@tiptap/core';
import type { Editor } from '@tiptap/react';
import type { ThemeMode } from '@shared/contracts';
import Icon from './icons';
import { translate, useAppLanguage } from '../i18n';
import {
  THEME_PALETTE_OPTIONS,
  type GlassEffect,
  type ThemePalette,
} from '../theme';

export interface MobileToolbarProps {
  editor: Editor | null;
  documentTitle: string;
  dirty: boolean;
  theme: ThemeMode;
  sourceMode: boolean;
  sidebarVisible: boolean;
  searchVisible: boolean;
  onToggleSidebar: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onOpen: () => void;
  onOpenFolder: () => void;
  onOpenSearch: (showReplace?: boolean) => void;
  onCloseSearch: () => void;
  onToggleSourceMode: () => void;
  onInsertImage: () => void;
  onExportPdf: () => void;
  onExportImage: () => void;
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
  icon: IconName;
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
  { prefix: '$', suffix: '$', labelKey: 'math', icon: 'math' },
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
      title={label}
      type="button"
    >
      <Icon name={icon} />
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

        if (deltaY <= 0 || (!gesture.forcedFromDragControl && sheet.scrollTop > 0)) {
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
  theme,
  sourceMode,
  sidebarVisible,
  searchVisible,
  onToggleSidebar,
  onSave,
  onSaveAs,
  onOpen,
  onOpenFolder,
  onOpenSearch,
  onCloseSearch,
  onToggleSourceMode,
  onInsertImage,
  onExportPdf,
  onExportImage,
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
  const [keyboardOpen, setKeyboardOpen] = useState(
    () => document.documentElement.dataset.keyboardOpen === 'true',
  );
  const [savePulse, setSavePulse] = useState(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const moreCloseTimerRef = useRef<number | null>(null);
  const linkCloseTimerRef = useRef<number | null>(null);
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

  const moreDrag = useSheetDrag(moreOpen, closeMore);
  const linkDrag = useSheetDrag(linkOpen, closeLink);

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
      if (savePulseTimerRef.current !== null) {
        window.clearTimeout(savePulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!moreOpen && !linkOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      closeLink();
      closeMore();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeLink, closeMore, linkOpen, moreOpen]);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (linkOpen) {
        event.preventDefault();
        closeLink();
        return;
      }

      if (moreOpen) {
        event.preventDefault();
        closeMore();
      }
    };

    // Capture the Android back event before the host app can minimize.
    window.addEventListener('marivell:android-back', handleAndroidBack, true);
    return () => {
      window.removeEventListener('marivell:android-back', handleAndroidBack, true);
    };
  }, [closeLink, closeMore, linkOpen, moreOpen]);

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
      editor.chain().focus().toggleCodeBlock().run();
      return;
    }

    const selectedText = getSelectedPlainText(editor);
    editor
      .chain()
      .focus()
      .command(({ dispatch, state, tr }) => {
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
      editor.chain().focus().toggleCode().run();
      return;
    }

    if (editor.isActive('codeBlock')) {
      editor.chain().focus().toggleCodeBlock().run();
      return;
    }

    if (editor.state.selection.empty) {
      insertCodeBlock();
      return;
    }

    editor.chain().focus().toggleCode().run();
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

    editor
      .chain()
      .focus()
      .command(({ dispatch, state, tr }) => {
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
      editor
        .chain()
        .focus()
        .insertContent({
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
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }

    closeLink();
  };

  const removeLink = () => {
    if (!editor) {
      return;
    }

    editor.chain().focus().extendMarkRange('link').unsetLink().run();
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

    sourceTextarea.focus();
    sourceTextarea.setSelectionRange(start, end);

    const insertedViaExecCommand =
      typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, insertion) &&
      sourceTextarea.value === expectedValue;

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

  const moreSheet = moreOpen || moreClosing
    ? createPortal(
        <>
          <div
            ref={moreDrag.backdropRef}
            className={clsx(
              'mobile-sheet-backdrop',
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
            </div>

            <div className="mobile-more-sheet__actions">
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
              <button
                aria-label={`${labels.theme}: ${themeLabel}`}
                className="mobile-sheet-row mobile-sheet-row--theme"
                onClick={cycleTheme}
                type="button"
              >
                <Icon name="appearance" />
                <span>{labels.theme}</span>
                <span className="mobile-sheet-row__value">{themeLabel}</span>
              </button>
              <button
                className="mobile-sheet-row"
                onClick={() => runSheetAction(onOpenSettings)}
                type="button"
              >
                <Icon name="menu" />
                <span>{labels.settings}</span>
              </button>
            </div>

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
                role="group"
              >
                {THEME_PALETTE_OPTIONS.map((option) => (
                  <button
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
                    <span>{appLanguage === 'en' ? option.labelEn : option.label}</span>
                  </button>
                ))}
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

  const canUndo = editor?.can().undo() ?? false;
  const canRedo = editor?.can().redo() ?? false;

  const visualActions = (
    <>
      <MobileHistoryButton
        direction="undo"
        disabled={!canUndo}
        label={labels.undo}
        onClick={() => editor?.chain().focus().undo().run()}
      />
      <MobileHistoryButton
        direction="redo"
        disabled={!canRedo}
        label={labels.redo}
        onClick={() => editor?.chain().focus().redo().run()}
      />
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      <MobileActionButton
        active={editor?.isActive('heading', { level: 1 }) ?? false}
        icon="heading1"
        label={labels.heading1}
        onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('heading', { level: 2 }) ?? false}
        icon="heading2"
        label={labels.heading2}
        onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('bold') ?? false}
        icon="bold"
        label={labels.bold}
        onClick={() => editor?.chain().focus().toggleBold().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('italic') ?? false}
        icon="italic"
        label={labels.italic}
        onClick={() => editor?.chain().focus().toggleItalic().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('underline') ?? false}
        icon="underline"
        label={labels.underline}
        onClick={() => editor?.chain().focus().toggleUnderline().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('strike') ?? false}
        icon="strike"
        label={labels.strike}
        onClick={() => editor?.chain().focus().toggleStrike().run()}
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
        label={labels.math}
        onClick={() => editor?.chain().focus().insertInlineMath().run()}
        disabled={!editor}
      />
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      <MobileActionButton
        active={editor?.isActive('bulletList') ?? false}
        icon="bullet"
        label={labels.bullet}
        onClick={() => editor?.chain().focus().toggleBulletList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('orderedList') ?? false}
        icon="ordered"
        label={labels.ordered}
        onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('taskList') ?? false}
        icon="task"
        label={labels.task}
        onClick={() => editor?.chain().focus().toggleTaskList().run()}
        disabled={!editor}
      />
      <MobileActionButton
        active={editor?.isActive('blockquote') ?? false}
        icon="quote"
        label={labels.quote}
        onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        disabled={!editor}
      />
      <MobileActionButton
        icon="table"
        label={labels.table}
        onClick={() =>
          editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
        disabled={!editor}
      />
      <MobileActionButton
        icon="diagram"
        label={labels.mermaid}
        onClick={() => editor?.chain().focus().insertMermaidBlock('').run()}
        disabled={!editor}
      />
      <MobileActionButton
        icon="image"
        label={labels.image}
        onClick={onInsertImage}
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
      <span className="mobile-format-bar__separator" aria-hidden="true" />
      {SOURCE_MARKDOWN_INSERTS.map((insert) => (
        <MobileActionButton
          icon={insert.icon}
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
            aria-label={sourceMode ? labels.visual : labels.source}
            aria-pressed={sourceMode}
            className={clsx('mobile-header__button', sourceMode && 'is-active')}
            onClick={onToggleSourceMode}
            title={sourceMode ? labels.visual : labels.source}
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

      <div className="mobile-format-bar" role="toolbar" aria-label={translate('textStyle')}>
        <div className="mobile-format-bar__scroller">
          {sourceMode ? sourceActions : visualActions}
        </div>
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

      {moreSheet}
      {linkSheet}
    </>
  );
}

export default memo(MobileToolbar);
