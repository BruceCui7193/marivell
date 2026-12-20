import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { CODE_LANGUAGE_OPTIONS } from '../code-languages';
import { registerVirtualNodeView } from '../virtualization/activation-controller';
import { setCachedNodeHeight } from '../virtualization/height-cache';
import { getNodeHeightKey } from '../virtualization/height-measurer';
import { isTouchInteraction } from '../../platform';
import { translate, useAppLanguage } from '../../i18n';
import { useAnimatedPresence, useMountedEnter } from '../../utils/use-mounted-enter';

const SHEET_EXIT_MS = 200;

let codeBlockNodeViewId = 0;
function nextCodeBlockNodeViewId(): string {
  codeBlockNodeViewId += 1;
  return `code-block-${codeBlockNodeViewId}`;
}

export default function CodeBlockView({ editor, getPos, node, selected, updateAttributes }: NodeViewProps) {
  const useMobileSheetPicker = isTouchInteraction();
  const appLanguage = useAppLanguage();
  const [isActive, setIsActive] = useState(
    () => typeof IntersectionObserver === 'undefined' || selected,
  );
  const [languageDraft, setLanguageDraft] = useState(String(node.attrs.language ?? ''));
  const [sheetFilter, setSheetFilter] = useState('');
  const [isLanguageMenuOpen, setLanguageMenuOpen] = useState(false);
  const [isSheetClosing, setSheetClosing] = useState(false);
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [languageMenuPlacement, setLanguageMenuPlacement] = useState<'down' | 'up'>('down');
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const languagePickerRef = useRef<HTMLDivElement | null>(null);
  const languageMenuRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const sheetBackdropRef = useRef<HTMLDivElement | null>(null);
  const sheetListRef = useRef<HTMLDivElement | null>(null);
  const sheetCloseTimerRef = useRef<number | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const sheetEntered = useMountedEnter(useMobileSheetPicker && isLanguageMenuOpen);
  const desktopMenuPresence = useAnimatedPresence(!useMobileSheetPicker && isLanguageMenuOpen, 140);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const isLanguageMenuOpenRef = useRef(isLanguageMenuOpen);
  isLanguageMenuOpenRef.current = isLanguageMenuOpen;
  const nodeViewId = useMemo(() => nextCodeBlockNodeViewId(), []);
  const contentHashRef = useRef(node.textContent);
  contentHashRef.current = node.textContent;
  const getPosRef = useRef(getPos);
  getPosRef.current = getPos;

  const languageOptions = useMemo(() => {
    const seenLabels = new Set<string>();

    return CODE_LANGUAGE_OPTIONS.filter((option) => {
      const normalizedLabel = option.label.trim().toLowerCase();
      if (!normalizedLabel || seenLabels.has(normalizedLabel)) {
        return false;
      }

      seenLabels.add(normalizedLabel);
      return true;
    });
  }, []);

  const currentLanguage = String(node.attrs.language ?? '').trim();

  const currentLanguageLabel = useMemo(() => {
    if (!currentLanguage) {
      return appLanguage === 'en' ? 'Plain text' : '纯文本';
    }
    const matched = languageOptions.find(
      (option) => option.value.toLowerCase() === currentLanguage.toLowerCase(),
    );
    return matched ? matched.label : currentLanguage;
  }, [appLanguage, currentLanguage, languageOptions]);

  const filteredLanguageOptions = useMemo(() => {
    const keyword = (useMobileSheetPicker ? sheetFilter : languageDraft).trim().toLowerCase();
    if (!keyword) {
      return languageOptions;
    }

    return languageOptions.filter((option) => {
      return (
        option.label.toLowerCase().includes(keyword) || option.value.toLowerCase().includes(keyword)
      );
    });
  }, [languageDraft, languageOptions, sheetFilter, useMobileSheetPicker]);

  useEffect(() => {
    setLanguageDraft(String(node.attrs.language ?? ''));
  }, [node.attrs.language]);

  useEffect(() => {
    if (selected) {
      setIsActive(true);
    }
  }, [selected]);

  useEffect(() => {
    return () => {
      if (sheetCloseTimerRef.current !== null) {
        window.clearTimeout(sheetCloseTimerRef.current);
      }
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = useCallback(async () => {
    const text = contentHashRef.current ?? '';
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      try {
        copied = Boolean(await window.markdownEditor?.writeClipboard?.({ text }));
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      return;
    }
    setCopiedCode(true);
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      setCopiedCode(false);
      copyFeedbackTimerRef.current = null;
    }, 1500);
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !isActive) {
      return;
    }

    try {
      const height = wrapper.getBoundingClientRect().height;
      if (height > 0) {
        setCachedNodeHeight(
          getNodeHeightKey('codeBlock', node.textContent, wrapper),
          height,
        );
      }
    } catch {
      // jsdom has no real layout; the mounted contentDOM remains the fallback.
    }
  }, [isActive, node.textContent]);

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
          if (selectedRef.current || isLanguageMenuOpenRef.current) {
            return false;
          }
          if (editor.view.composing) {
            return false;
          }
          return !wrapper.contains(document.activeElement);
        },
      },
      {
        nodeType: 'codeBlock',
        contentHash: () => contentHashRef.current ?? '',
        getPosition: () => {
          try {
            return getPosRef.current?.() ?? null;
          } catch {
            return null;
          }
        },
      },
    );
  }, [nodeViewId]);

  const applyLanguage = useCallback(
    (nextLanguage: string) => {
      if (!editor.isEditable) {
        return;
      }
      const normalizedLanguage = nextLanguage.trim();
      setLanguageDraft(normalizedLanguage);
      updateAttributes({
        language: normalizedLanguage || null,
      });
    },
    [editor, updateAttributes],
  );

  const commitLanguageDraft = () => {
    if (!editor.isEditable) {
      return;
    }
    applyLanguage(languageDraft);
  };

  const openMobileSheet = useCallback(() => {
    if (!editor.isEditable) {
      return;
    }
    // Blur editor/active input so opening the language picker does NOT pop up IME.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (sheetCloseTimerRef.current !== null) {
      window.clearTimeout(sheetCloseTimerRef.current);
      sheetCloseTimerRef.current = null;
    }
    setSheetFilter('');
    setSheetDragging(false);
    setSheetDragY(0);
    setSheetClosing(false);
    setLanguageMenuOpen(true);
  }, []);

  const closeMobileSheet = useCallback(() => {
    if (!isLanguageMenuOpenRef.current) {
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setLanguageMenuOpen(false);
    setSheetClosing(true);
    setSheetDragging(false);
    setSheetDragY(0);
    if (sheetCloseTimerRef.current !== null) {
      window.clearTimeout(sheetCloseTimerRef.current);
    }
    sheetCloseTimerRef.current = window.setTimeout(() => {
      setSheetClosing(false);
      sheetCloseTimerRef.current = null;
    }, SHEET_EXIT_MS);
  }, []);

  // Desktop inline dropdown placement (ignore internal menu scroll events).
  useEffect(() => {
    if (!isLanguageMenuOpen || useMobileSheetPicker) {
      return;
    }

    const updateLanguageMenuPlacement = (event?: Event) => {
      if (
        event?.type === 'scroll' &&
        event.target instanceof Node &&
        languageMenuRef.current?.contains(event.target)
      ) {
        return;
      }

      const pickerElement = languagePickerRef.current;
      if (!pickerElement) {
        return;
      }

      const pickerRect = pickerElement.getBoundingClientRect();
      const menuHeight = Math.min(languageMenuRef.current?.offsetHeight ?? 240, 240);
      const safeOffset = 12;
      const spaceAbove = pickerRect.top - safeOffset;
      const spaceBelow = window.innerHeight - pickerRect.bottom - safeOffset;
      const needOpenUpward = spaceBelow < Math.min(menuHeight, 180) && spaceAbove > spaceBelow;

      setLanguageMenuPlacement(needOpenUpward ? 'up' : 'down');
    };

    updateLanguageMenuPlacement();
    window.addEventListener('resize', updateLanguageMenuPlacement);
    window.addEventListener('scroll', updateLanguageMenuPlacement, true);

    return () => {
      window.removeEventListener('resize', updateLanguageMenuPlacement);
      window.removeEventListener('scroll', updateLanguageMenuPlacement, true);
    };
  }, [isLanguageMenuOpen, filteredLanguageOptions.length, useMobileSheetPicker]);

  // Mobile sheet swipe-down-to-dismiss + Android Back button + Escape support.
  useEffect(() => {
    if (!useMobileSheetPicker || !isLanguageMenuOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMobileSheet();
      }
    };
    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      closeMobileSheet();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('marivell:android-back', handleAndroidBack, true);

    const sheet = sheetRef.current;
    if (!sheet) {
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('marivell:android-back', handleAndroidBack, true);
      };
    }

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let forcedFromHeader = false;
    let started = false;
    let cancelled = false;
    let currentDragY = 0;

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      const target = event.target;
      forcedFromHeader =
        target instanceof Element &&
        Boolean(
          target.closest('.mobile-more-sheet__handle, .mobile-more-sheet__header'),
        );
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
      started = false;
      cancelled = false;
      currentDragY = 0;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (cancelled || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;

      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);

      if (!started) {
        if (absX > 6 && absX >= absY) {
          cancelled = true;
          return;
        }
        if (absY <= 6) {
          return;
        }
        const listScrollTop = sheetListRef.current?.scrollTop ?? 0;
        if (deltaY <= 0 || (!forcedFromHeader && listScrollTop > 0)) {
          cancelled = true;
          return;
        }
        if (absY <= absX) {
          return;
        }
        started = true;
        setSheetDragging(true);
      }

      event.preventDefault();
      currentDragY = Math.max(0, deltaY);
      setSheetDragY(currentDragY);
      if (sheetBackdropRef.current) {
        sheetBackdropRef.current.style.opacity = String(
          1 - Math.min(currentDragY / 320, 0.7),
        );
      }
    };

    const handleTouchEnd = () => {
      if (!started) {
        return;
      }
      const elapsed = Math.max(performance.now() - startTime, 1);
      const velocity = currentDragY / elapsed;
      const shouldDismiss = currentDragY >= 72 || velocity >= 0.45;
      started = false;
      sheetBackdropRef.current?.style.removeProperty('opacity');
      setSheetDragging(false);
      setSheetDragY(0);
      if (shouldDismiss) {
        closeMobileSheet();
      }
    };

    sheet.addEventListener('touchstart', handleTouchStart, { passive: true });
    sheet.addEventListener('touchmove', handleTouchMove, { passive: false });
    sheet.addEventListener('touchend', handleTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('marivell:android-back', handleAndroidBack, true);
      sheet.removeEventListener('touchstart', handleTouchStart);
      sheet.removeEventListener('touchmove', handleTouchMove);
      sheet.removeEventListener('touchend', handleTouchEnd);
      sheet.removeEventListener('touchcancel', handleTouchEnd);
      sheetBackdropRef.current?.style.removeProperty('opacity');
    };
  }, [closeMobileSheet, isLanguageMenuOpen, useMobileSheetPicker]);

  const placeholderClassName = isActive ? '' : ' code-block-node--placeholder';
  const sheetTitle = appLanguage === 'en' ? 'Code Language' : '代码语言';
  const searchPlaceholder =
    appLanguage === 'en' ? 'Search or enter custom language...' : '搜索或输入自定义语言...';
  const customApplyLabel = appLanguage === 'en' ? 'Use' : '使用';

  const mobileLanguageSheet =
    useMobileSheetPicker && (isLanguageMenuOpen || isSheetClosing)
      ? createPortal(
          <>
            <div
              ref={sheetBackdropRef}
              className={clsx(
                'mobile-sheet-backdrop',
                !sheetEntered && isLanguageMenuOpen && 'is-entering',
                isSheetClosing && 'is-closing',
                sheetDragging && 'is-dragging',
              )}
              onClick={closeMobileSheet}
              role="presentation"
            />
            <section
              aria-label={sheetTitle}
              aria-modal="true"
              ref={sheetRef}
              className={clsx(
                'mobile-language-sheet',
                !sheetEntered && isLanguageMenuOpen && 'is-entering',
                isSheetClosing && 'is-closing',
                sheetDragging && 'is-dragging',
              )}
              role="dialog"
              style={
                sheetDragging || sheetDragY > 0
                  ? { transform: `translateY(${sheetDragY}px)` }
                  : undefined
              }
            >
              <div className="mobile-more-sheet__handle" aria-hidden="true" />
              <div className="mobile-more-sheet__header">
                <span className="mobile-more-sheet__title">{sheetTitle}</span>
              </div>
              <div className="mobile-language-sheet__search-row">
                <input
                  className="mobile-language-sheet__search"
                  onChange={(event) => setSheetFilter(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && sheetFilter.trim()) {
                      event.preventDefault();
                      applyLanguage(sheetFilter);
                      closeMobileSheet();
                    }
                  }}
                  placeholder={searchPlaceholder}
                  spellCheck={false}
                  type="text"
                  value={sheetFilter}
                />
                {sheetFilter.trim() ? (
                  <button
                    className="mobile-language-sheet__apply"
                    onClick={() => {
                      applyLanguage(sheetFilter);
                      closeMobileSheet();
                    }}
                    type="button"
                  >
                    {customApplyLabel}
                  </button>
                ) : null}
              </div>
              <div className="mobile-language-sheet__list" ref={sheetListRef} role="listbox">
                {filteredLanguageOptions.map((option) => {
                  const isCurrent = option.value === currentLanguage;
                  return (
                    <button
                      aria-selected={isCurrent}
                      className={clsx(
                        'mobile-language-sheet__option',
                        isCurrent && 'is-active',
                      )}
                      key={option.value || 'plain'}
                      onClick={() => {
                        applyLanguage(option.value);
                        closeMobileSheet();
                      }}
                      role="option"
                      type="button"
                    >
                      <span className="mobile-language-sheet__option-label">
                        {option.label}
                      </span>
                      <span className="mobile-language-sheet__option-value">
                        {option.value || 'plain'}
                      </span>
                    </button>
                  );
                })}
                {filteredLanguageOptions.length === 0 ? (
                  <div className="code-block-node__language-empty">
                    {appLanguage === 'en'
                      ? 'No preset match. Tap Use to apply custom language.'
                      : '无预设匹配，可点击“使用”应用自定义语言。'}
                  </div>
                ) : null}
              </div>
            </section>
          </>,
          document.body,
        )
      : null;

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={`code-block-node ${node.attrs.language ? 'has-language' : ''}${placeholderClassName}`}
      data-language={String(node.attrs.language ?? '').trim() || undefined}
      onClick={() => {
        if (!isActive) {
          setIsActive(true);
        }
      }}
      onFocusCapture={() => {
        if (!isActive) {
          setIsActive(true);
        }
      }}
    >
      <NodeViewContent
        as="pre"
        className={`node-code-surface code-block-node__pre${placeholderClassName}`}
        spellCheck={false}
      />
      <div className="code-block-node__toolbar" contentEditable={false}>
        <button
          aria-label={copiedCode ? translate('copied') : translate('copyCode')}
          className={clsx('code-block-node__copy', copiedCode && 'is-copied')}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void handleCopyCode();
          }}
          onMouseDown={(event) => event.preventDefault()}
          title={copiedCode ? translate('copied') : translate('copyCode')}
          type="button"
        >
          {copiedCode ? (
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
              <path
                d="M3.2 8.4L6.4 11.6L12.8 4.8"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.8"
              />
            </svg>
          ) : (
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
              <rect
                height="9.5"
                rx="1.8"
                stroke="currentColor"
                strokeWidth="1.4"
                width="8.5"
                x="5.5"
                y="4.5"
              />
              <path
                d="M3.5 11.5H3A1.5 1.5 0 0 1 1.5 10V3A1.5 1.5 0 0 1 3 1.5H9.5A1.5 1.5 0 0 1 11 3V3.5"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.4"
              />
            </svg>
          )}
        </button>
        <span className="code-block-node__toolbar-label">Lang</span>
        <div
          className="code-block-node__language-picker"
          ref={languagePickerRef}
          onBlur={
            useMobileSheetPicker
              ? undefined
              : (event) => {
                  const nextFocusTarget = event.relatedTarget as Node | null;
                  if (nextFocusTarget && event.currentTarget.contains(nextFocusTarget)) {
                    return;
                  }

                  commitLanguageDraft();
                  setLanguageMenuOpen(false);
                }
          }
        >
          {useMobileSheetPicker ? (
            <button
              aria-expanded={isLanguageMenuOpen}
              aria-haspopup="listbox"
              className="code-block-node__language-trigger"
              disabled={!editor.isEditable}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!editor.isEditable) {
                  return;
                }
                openMobileSheet();
              }}
              onMouseDown={(event) => event.preventDefault()}
              type="button"
            >
              <span className="code-block-node__language-trigger-text">
                {currentLanguageLabel}
              </span>
              <svg
                aria-hidden="true"
                className="code-block-node__language-trigger-chevron"
                fill="none"
                height="14"
                viewBox="0 0 16 16"
                width="14"
              >
                <path
                  d="M4 6L8 10L12 6"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.6"
                />
              </svg>
            </button>
          ) : (
            <>
              <input
                className="code-block-node__language-input"
                readOnly={!editor.isEditable}
                onChange={(event) => {
                  if (!editor.isEditable) {
                    return;
                  }
                  setLanguageDraft(event.target.value);
                  setLanguageMenuOpen(true);
                }}
                onFocus={() => {
                  if (editor.isEditable) {
                    setLanguageMenuOpen(true);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitLanguageDraft();
                    setLanguageMenuOpen(false);
                    (event.target as HTMLInputElement).blur();
                    return;
                  }

                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setLanguageMenuOpen(false);
                    (event.target as HTMLInputElement).blur();
                  }
                }}
                placeholder="e.g. ts / python / mermaid"
                spellCheck={false}
                type="text"
                value={languageDraft}
              />
              {desktopMenuPresence.mounted ? (
                <div
                  aria-hidden={desktopMenuPresence.closing || undefined}
                  className={clsx(
                    'code-block-node__language-menu',
                    languageMenuPlacement === 'up' ? 'is-up' : 'is-down',
                    desktopMenuPresence.entering && 'is-entering',
                    desktopMenuPresence.closing && 'is-closing',
                  )}
                  ref={languageMenuRef}
                  role="listbox"
                >
                  {filteredLanguageOptions.length > 0 ? (
                    filteredLanguageOptions.map((option) => (
                      <button
                        className={
                          option.value === languageDraft.trim()
                            ? 'code-block-node__language-option is-active'
                            : 'code-block-node__language-option'
                        }
                        key={option.value || 'plain'}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          applyLanguage(option.value);
                          setLanguageMenuOpen(false);
                        }}
                        type="button"
                      >
                        <span className="code-block-node__language-option-label">{option.label}</span>
                        <span className="code-block-node__language-option-value">{option.value || 'plain'}</span>
                      </button>
                    ))
                  ) : (
                    <div className="code-block-node__language-empty">No match. Press Enter to use a custom language.</div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
      {mobileLanguageSheet}
    </NodeViewWrapper>
  );
}
