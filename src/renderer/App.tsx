import { Suspense, lazy, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ExportStatus,
  OpenedFolder,
  MenuAction,
  OpenedDocument,
  SavedDocument,
  ThemeMode,
} from '@shared/contracts';
import {
  buildThemeGradientStyles,
  getThemePaletteColors,
  type GlassEffect,
  type ThemePalette,
  isGlassEffect,
  isThemePalette,
} from './theme';
import AppDialog, { type AppDialogOptions } from './components/AppDialog';
import SettingsDialog from './components/SettingsDialog';
import { translate, useAppLanguage } from './i18n';
import { applyLiquidGlassConfig, setLiquidGlassEnabled } from './effects/liquid-glass';
import { isAndroidRuntime } from './platform';
import {
  DEFAULT_EDITOR_ZOOM,
  DEFAULT_FROSTED_GLASS,
  DEFAULT_GLASS_CUSTOMIZATION,
  DEFAULT_LIQUID_GLASS,
  loadCustomColors,
  loadCustomColorsEnabled,
  loadEditorZoom,
  loadGradient,
  loadSourceWordWrap,
  saveEditorZoom,
  saveGradient,
  loadFrostedGlass,
  loadGlassCustomization,
  loadLiquidGlass,
  saveCustomColors,
  saveCustomColorsEnabled,
  saveFrostedGlass,
  saveGlassCustomization,
  saveLiquidGlass,
  saveSourceWordWrap,
  type CustomColorSettings,
  type FrostedGlassSettings,
  type GlassCustomizationSettings,
  type GradientSettings,
  type LiquidGlassSettings,
} from './settings';
import {
  clearRecentFiles,
  loadRecentFiles,
  recordRecentFile,
  removeRecentFile,
  type RecentFileEntry,
} from './utils/recent-files';

const EditorShell = lazy(() => import('./components/EditorShell'));

export interface DocumentStats {
  words: number;
  characters: number;
  lines: number;
}

export interface EditorDocumentState {
  path: string | null;
  title: string;
  markdown: string;
  savedMarkdown: string;
  dirty: boolean;
  lastSavedAt: number | null;
  stats: DocumentStats;
}

const EMPTY_STATS: DocumentStats = {
  words: 0,
  characters: 0,
  lines: 1,
};

function areStatsEqual(left: DocumentStats, right: DocumentStats): boolean {
  return (
    left.words === right.words &&
    left.characters === right.characters &&
    left.lines === right.lines
  );
}

function createUntitledDocument(): EditorDocumentState {
  return {
    path: null,
    title: translate('untitled'),
    markdown: '',
    savedMarkdown: '',
    dirty: false,
    lastSavedAt: null,
    stats: EMPTY_STATS,
  };
}

const ANDROID_RECOVERY_DRAFT_KEY = 'marivell-android-recovery-draft';

interface AndroidRecoveryDraft {
  path: string | null;
  title: string;
  markdown: string;
  savedMarkdown: string;
  timestamp: number;
}

function clearAndroidRecoveryDraft(): void {
  try {
    window.localStorage.removeItem(ANDROID_RECOVERY_DRAFT_KEY);
  } catch {
    // ignore storage errors
  }
}

function resolveTheme(theme: ThemeMode, systemDark: boolean): 'light' | 'dark' {
  if (theme === 'system') {
    return systemDark ? 'dark' : 'light';
  }

  return theme;
}

function cycleTheme(theme: ThemeMode): ThemeMode {
  if (theme === 'system') {
    return 'light';
  }

  if (theme === 'light') {
    return 'dark';
  }

  return 'system';
}

export default function App() {
  const [editorShellEnabled, setEditorShellEnabled] = useState(false);
  const [exportStatus, setExportStatus] = useState<ExportStatus | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const persisted = window.localStorage.getItem('markdown-editor-theme');
    if (persisted === 'light' || persisted === 'dark' || persisted === 'system') {
      return persisted;
    }

    return 'system';
  });
  const [editorDocument, setEditorDocument] = useState<EditorDocumentState>(createUntitledDocument);
  const [currentFolder, setCurrentFolder] = useState<OpenedFolder | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState<AppDialogOptions | null>(null);
  const discardConfirmRef = useRef<AppDialogOptions | null>(null);
  const [, setMessage] = useState(translate('ready'));
  const [themePalette, setThemePalette] = useState<ThemePalette>(() => {
    const persisted = window.localStorage.getItem('markdown-editor-theme-palette');
    return isThemePalette(persisted) ? persisted : 'natural';
  });
  const [glassEffect, setGlassEffect] = useState<GlassEffect>(() => {
    const persisted = window.localStorage.getItem('markdown-editor-glass-effect');
    if (isGlassEffect(persisted)) {
      return persisted;
    }
    return 'frosted';
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customColors, setCustomColors] = useState<CustomColorSettings>(loadCustomColors);
  const [customColorsEnabled, setCustomColorsEnabled] = useState(loadCustomColorsEnabled);
  const [frostedGlass, setFrostedGlass] = useState<FrostedGlassSettings>(loadFrostedGlass);
  const [liquidGlass, setLiquidGlass] = useState<LiquidGlassSettings>(loadLiquidGlass);
  const [glassCustomization, setGlassCustomization] = useState<GlassCustomizationSettings>(
    loadGlassCustomization,
  );
  const [gradient, setGradient] = useState<GradientSettings>(loadGradient);
  const [editorZoom, setEditorZoom] = useState<number>(loadEditorZoom);
  const [sourceWordWrap, setSourceWordWrap] = useState<boolean>(loadSourceWordWrap);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(loadRecentFiles);
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const documentRef = useRef(editorDocument);
  useAppLanguage();

  const resolvedTheme = useMemo(() => resolveTheme(theme, systemDark), [systemDark, theme]);

  useEffect(() => {
    documentRef.current = editorDocument;
  }, [editorDocument]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setEditorShellEnabled(true);
    });

    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };

    setSystemDark(mediaQuery.matches);
    mediaQuery.addEventListener('change', listener);
    return () => mediaQuery.removeEventListener('change', listener);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    window.localStorage.setItem('markdown-editor-theme', theme);
    void window.markdownEditor.setTheme(isAndroidRuntime() ? resolvedTheme : theme);
  }, [resolvedTheme, theme]);

  useEffect(() => {
    document.documentElement.dataset.colorScheme = themePalette;
    window.localStorage.setItem('markdown-editor-theme-palette', themePalette);
  }, [themePalette]);

  useEffect(() => {
    document.documentElement.dataset.glassEffect = glassEffect;
    window.localStorage.setItem('markdown-editor-glass-effect', glassEffect);
  }, [glassEffect]);

  useEffect(() => {
    saveCustomColors(customColors);
    const style = document.documentElement.style;
    if (!customColorsEnabled) {
      style.removeProperty('--ui-accent');
      style.removeProperty('--ui-bg');
      style.removeProperty('--ui-bg-strong');
      style.removeProperty('--ui-border');
      style.removeProperty('--ui-text');
      style.removeProperty('--ui-editor-bg');
      style.removeProperty('--ui-accent-soft');
      return;
    }
    style.setProperty('--ui-accent', customColors.accent);
    style.setProperty('--ui-bg', customColors.background);
    style.setProperty('--ui-bg-strong', customColors.editorBackground);
    style.setProperty('--ui-border', customColors.border);
    style.setProperty('--ui-text', customColors.text);
    style.setProperty('--ui-editor-bg', customColors.editorBackground);
    style.setProperty(
      '--ui-accent-soft',
      `color-mix(in srgb, ${customColors.accent} 14%, transparent)`,
    );
  }, [customColors, customColorsEnabled]);

  useEffect(() => {
    saveFrostedGlass(frostedGlass);
    const style = document.documentElement.style;
    if (glassCustomization.frostedEnabled) {
      style.setProperty(
        '--glass-backdrop',
        `blur(${frostedGlass.blur}px) saturate(${frostedGlass.saturation}%) brightness(${frostedGlass.brightness}%)`,
      );
      style.setProperty(
        '--glass-fill',
        `color-mix(in srgb, var(--ui-bg-strong) ${Math.round(frostedGlass.fillOpacity * 100)}%, transparent)`,
      );
    } else {
      style.removeProperty('--glass-backdrop');
      style.removeProperty('--glass-fill');
    }
  }, [frostedGlass, glassCustomization.frostedEnabled]);

  useEffect(() => {
    saveLiquidGlass(liquidGlass);
    applyLiquidGlassConfig(
      glassCustomization.liquidEnabled ? liquidGlass : DEFAULT_LIQUID_GLASS,
    );
  }, [glassCustomization.liquidEnabled, liquidGlass]);

  useEffect(() => {
    saveGlassCustomization(glassCustomization);
  }, [glassCustomization]);

  useEffect(() => {
    saveGradient(gradient);
    const style = document.documentElement.style;
    const nextGradients = buildThemeGradientStyles(gradient, resolvedTheme, themePalette);
    if (!nextGradients) {
      style.removeProperty('--ui-surface-gradient');
      style.removeProperty('--ui-paper-gradient');
      return;
    }
    style.setProperty('--ui-surface-gradient', nextGradients.surface);
    style.setProperty('--ui-paper-gradient', nextGradients.paper);
  }, [gradient, resolvedTheme, themePalette]);

  useEffect(() => {
    setLiquidGlassEnabled(glassEffect === 'liquid');
    return () => setLiquidGlassEnabled(false);
  }, [glassEffect]);

  useEffect(() => {
    const clamped = saveEditorZoom(editorZoom);
    const style = document.documentElement.style;
    if (clamped === DEFAULT_EDITOR_ZOOM) {
      style.removeProperty('--editor-font-scale');
    } else {
      style.setProperty('--editor-font-scale', (clamped / 100).toFixed(2));
    }
    const rafId = window.requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent('marivell:editor-font-scale-applied', { detail: clamped }),
      );
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [editorZoom]);

  useEffect(() => {
    const onZoomChange = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === 'number' && Number.isFinite(detail)) {
        setEditorZoom(detail);
      }
    };
    window.addEventListener('marivell:editor-zoom-change', onZoomChange);
    return () => window.removeEventListener('marivell:editor-zoom-change', onZoomChange);
  }, []);

  useEffect(() => {
    saveSourceWordWrap(sourceWordWrap);
  }, [sourceWordWrap]);

  useEffect(() => {
    void window.markdownEditor.setWindowDirty(editorDocument.dirty);
  }, [editorDocument.dirty]);

  useEffect(() => {
    void window.markdownEditor.setWindowDocumentState({
      path: editorDocument.path,
      markdown: editorDocument.markdown,
      dirty: editorDocument.dirty,
    });
  }, [editorDocument.dirty, editorDocument.markdown, editorDocument.path]);

  const refreshFolderForDocument = useCallback(async (filePath: string | null): Promise<void> => {
    if (filePath?.startsWith('content://')) {
      return;
    }
    const folderPath = getDirectoryPath(filePath);
    if (!folderPath) {
      setCurrentFolder(null);
      return;
    }

    try {
      const folder = await window.markdownEditor.readFolder(folderPath);
      setCurrentFolder(folder);
    } catch {
      setCurrentFolder(null);
      setMessage(translate('readingFolderFailed'));
    }
  }, []);

  const applyOpenedDocument = useCallback((
    openedDocument: OpenedDocument,
    options?: { urgent?: boolean },
  ): void => {
    clearAndroidRecoveryDraft();
    const apply = () => {
      setEditorDocument((current) => ({
        ...current,
        path: openedDocument.path,
        title: openedDocument.title,
        markdown: openedDocument.markdown,
        savedMarkdown: openedDocument.markdown,
        dirty: false,
        lastSavedAt: Date.now(),
      }));
      setMessage(translate('openedDocument', { title: openedDocument.title }));
    };

    // External reloads must not sit in a transition — delayed paint makes it
    // easy for the editor to stay non-editable / unfocused after confirm.
    if (options?.urgent) {
      apply();
    } else {
      startTransition(apply);
    }
    if (openedDocument.path) {
      setRecentFiles((current) =>
        recordRecentFile(current, {
          path: openedDocument.path,
          title: openedDocument.title,
        }),
      );
    }
    void refreshFolderForDocument(openedDocument.path);
  }, [refreshFolderForDocument]);

  const applySavedDocument = useCallback((savedDocument: SavedDocument): void => {
    clearAndroidRecoveryDraft();
    startTransition(() => {
      setEditorDocument((current) => ({
        ...current,
        path: savedDocument.path,
        title: savedDocument.title,
        markdown: savedDocument.markdown,
        savedMarkdown: savedDocument.markdown,
        dirty: false,
        lastSavedAt: Date.now(),
      }));
      setMessage(translate('savedTo', { title: savedDocument.title }));
    });
    if (savedDocument.path) {
      setRecentFiles((current) =>
        recordRecentFile(current, {
          path: savedDocument.path,
          title: savedDocument.title,
        }),
      );
    }
    void refreshFolderForDocument(savedDocument.path);
  }, [refreshFolderForDocument]);

  const confirmDiscardChanges = useCallback((): Promise<boolean> => {
    if (!documentRef.current.dirty) {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      const dialog: AppDialogOptions = {
        title: translate('unsavedChanges'),
        message: translate('unsavedMessage'),
        detail: translate('discardPrompt'),
        buttons: [
          { value: 'discard', label: translate('discardChanges'), variant: 'danger' },
          { value: 'cancel', label: translate('cancel') },
        ],
        cancelValue: 'cancel',
        onResolve: (value) => resolve(value === 'discard'),
      };
      discardConfirmRef.current = dialog;
      setDiscardConfirm(dialog);
    });
  }, []);

  const resolveDiscardConfirm = useCallback((value: string) => {
    const dialog = discardConfirmRef.current;
    discardConfirmRef.current = null;
    setDiscardConfirm(null);
    dialog?.onResolve(value);
  }, []);

  const openDocument = useCallback(async (): Promise<void> => {
    const opened = await window.markdownEditor.openDocumentDialogInNewWindow();
    if (opened) {
      setMessage(translate('openedNewWindowFile'));
    }
  }, []);

  const openDocumentPath = useCallback(async (filePath: string): Promise<void> => {
    if (!(await confirmDiscardChanges())) {
      return;
    }

    try {
      const document = await window.markdownEditor.openDocumentPath(filePath);
      applyOpenedDocument(document);
    } catch {
      setRecentFiles((current) => removeRecentFile(current, filePath));
      setMessage(translate('recentFileUnavailable'));
    }
  }, [applyOpenedDocument, confirmDiscardChanges]);

  const handleClearRecentFiles = useCallback(() => {
    setRecentFiles(clearRecentFiles());
  }, []);

  const handleRemoveRecentFile = useCallback((filePath: string) => {
    setRecentFiles((current) => removeRecentFile(current, filePath));
  }, []);

  /** Force-reload from disk without a second discard confirm (caller already asked). */
  const reloadDocumentPath = useCallback(async (filePath: string): Promise<void> => {
    const document = await window.markdownEditor.openDocumentPath(filePath);
    applyOpenedDocument(document, { urgent: true });
  }, [applyOpenedDocument]);

  const openFolder = useCallback(async (): Promise<void> => {
    try {
      const opened = await window.markdownEditor.openFolderDialogInNewWindow();
      if (opened) {
        setMessage(translate('openedNewWindowFolder'));
      }
    } catch {
      setMessage(translate('openFolderFailed'));
    }
  }, []);

  const saveDocument = useCallback(async (
    saveAs = false,
    overrideMarkdown?: string,
    overrideStats?: DocumentStats,
  ): Promise<boolean> => {
    const currentDocument = documentRef.current;
    const markdown = overrideMarkdown ?? currentDocument.markdown;

    if (overrideMarkdown !== undefined && overrideStats) {
      setEditorDocument((current) => ({
        ...current,
        markdown: overrideMarkdown,
        dirty: overrideMarkdown !== current.savedMarkdown,
        stats: overrideStats,
      }));
    }

    const payload = {
      markdown,
      currentPath: currentDocument.path,
    };

    const result = saveAs
      ? await window.markdownEditor.saveDocumentAs(payload)
      : await window.markdownEditor.saveDocument(payload);

    if (!result) {
      setMessage(translate('saveCancelled'));
      return false;
    }

    applySavedDocument(result);
    return true;
  }, [applySavedDocument]);

  const createNewDocument = useCallback(async (): Promise<void> => {
    if (isAndroidRuntime()) {
      if (!(await confirmDiscardChanges())) {
        return;
      }
      clearAndroidRecoveryDraft();
      setEditorDocument(createUntitledDocument());
      setMessage(translate('ready'));
      return;
    }

    await window.markdownEditor.newWindow();
    setMessage(translate('newWindowOpened'));
  }, [confirmDiscardChanges]);

  const handleSetThemePalette = useCallback((palette: ThemePalette) => {
    setThemePalette(palette);
    setCustomColorsEnabled(false);
    saveCustomColorsEnabled(false);
    setCustomColors(getThemePaletteColors(palette));
  }, []);

  const handleMenuAction = useCallback(async (action: MenuAction): Promise<void> => {
    if (action === 'new-document') {
      await createNewDocument();
      return;
    }

    if (action === 'open-document') {
      await openDocument();
      return;
    }

    if (action === 'open-folder') {
      await openFolder();
      return;
    }

    if (
      action === 'save-document' ||
      action === 'save-document-as' ||
      action === 'toggle-source-mode' ||
      action === 'toggle-toolbar' ||
      action === 'toggle-sidebar' ||
      action === 'export-pdf' ||
      action === 'export-image' ||
      action === 'export-pandoc'
    ) {
      window.dispatchEvent(
        new CustomEvent<MenuAction>('markdown-editor:menu-action', {
          detail: action,
        }),
      );
      return;
    }

    setTheme((current) => cycleTheme(current));
  }, [createNewDocument, openDocument, openFolder, saveDocument]);

  const handleDocumentChange = useCallback((markdown: string, stats: DocumentStats) => {
    setEditorDocument((current) => {
      const nextDirty = markdown !== current.savedMarkdown;
      if (
        current.markdown === markdown &&
        current.dirty === nextDirty &&
        areStatsEqual(current.stats, stats)
      ) {
        return current;
      }

      return {
        ...current,
        markdown,
        dirty: nextDirty,
        stats,
      };
    });
  }, []);

  const handleDocumentMetaChange = useCallback((dirty: boolean) => {
    setEditorDocument((current) => {
      if (current.dirty === dirty) {
        return current;
      }

      return {
        ...current,
        dirty,
      };
    });
  }, []);

  const handleSaveDocument = useCallback(
    (markdown?: string, stats?: DocumentStats) => saveDocument(false, markdown, stats),
    [saveDocument],
  );

  const saveDocumentAs = useCallback(async (
    overrideMarkdown?: string,
    overrideStats?: DocumentStats,
  ): Promise<SavedDocument | null> => {
    const currentDocument = documentRef.current;
    const markdown = overrideMarkdown ?? currentDocument.markdown;

    if (overrideMarkdown !== undefined && overrideStats) {
      setEditorDocument((current) => ({
        ...current,
        markdown: overrideMarkdown,
        dirty: overrideMarkdown !== current.savedMarkdown,
        stats: overrideStats,
      }));
    }

    const result = await window.markdownEditor.saveDocumentAs({
      markdown,
      currentPath: currentDocument.path,
    });

    if (!result) {
      setMessage(translate('saveCancelled'));
      return null;
    }

    documentRef.current = {
      ...currentDocument,
      path: result.path,
      title: result.title,
      markdown: result.markdown,
      savedMarkdown: result.markdown,
      dirty: false,
      lastSavedAt: Date.now(),
    };
    applySavedDocument(result);
    return result;
  }, [applySavedDocument]);

  const handleSaveDocumentAs = useCallback(
    (markdown?: string, stats?: DocumentStats) => saveDocumentAs(markdown, stats),
    [saveDocumentAs],
  );

  useEffect(() => {
    if (!isAndroidRuntime()) {
      return;
    }
    const lastFolder = window.localStorage.getItem('marivell-android-last-folder');
    if (!lastFolder) {
      return;
    }
    void window.markdownEditor
      .readFolder(lastFolder)
      .then((folder) => setCurrentFolder(folder))
      .catch(() => {
        window.localStorage.removeItem('marivell-android-last-folder');
      });
  }, []);

  useEffect(() => {
    if (!isAndroidRuntime()) {
      return;
    }
    const persistDraft = () => {
      const current = documentRef.current;
      if (!current.dirty || !current.markdown.trim()) {
        clearAndroidRecoveryDraft();
        return;
      }
      try {
        const draft: AndroidRecoveryDraft = {
          path: current.path,
          title: current.title,
          markdown: current.markdown,
          savedMarkdown: current.savedMarkdown,
          timestamp: Date.now(),
        };
        window.localStorage.setItem(ANDROID_RECOVERY_DRAFT_KEY, JSON.stringify(draft));
      } catch {
        // ignore quota errors
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistDraft();
      }
    };
    const handleClearDraft = () => {
      clearAndroidRecoveryDraft();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', persistDraft);
    window.addEventListener('marivell:clear-recovery-draft', handleClearDraft);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', persistDraft);
      window.removeEventListener('marivell:clear-recovery-draft', handleClearDraft);
    };
  }, []);

  useEffect(() => {
    if (!isAndroidRuntime()) {
      return;
    }
    const raw = window.localStorage.getItem(ANDROID_RECOVERY_DRAFT_KEY);
    if (!raw) {
      return;
    }
    try {
      const draft = JSON.parse(raw) as Partial<AndroidRecoveryDraft>;
      if (typeof draft.markdown !== 'string' || !draft.markdown.trim()) {
        clearAndroidRecoveryDraft();
        return;
      }
      const timer = window.setTimeout(() => {
        if (documentRef.current.path || documentRef.current.markdown.trim() || discardConfirmRef.current) {
          return;
        }
        const dialog: AppDialogOptions = {
          title: translate('recoverDraftTitle'),
          message: translate('recoverDraftMessage'),
          detail: translate('recoverDraftDetail'),
          buttons: [
            { value: 'recover', label: translate('recoverDraftAction'), variant: 'primary' },
            { value: 'discard', label: translate('discardChanges'), variant: 'danger' },
          ],
          cancelValue: 'discard',
          onResolve: (choice) => {
            clearAndroidRecoveryDraft();
            if (choice === 'recover') {
              setEditorDocument((current) => ({
                ...current,
                path: draft.path ?? null,
                title: draft.title || translate('untitled'),
                markdown: draft.markdown ?? '',
                savedMarkdown: draft.savedMarkdown ?? '',
                dirty: true,
              }));
            }
          },
        };
        discardConfirmRef.current = dialog;
        setDiscardConfirm(dialog);
      }, 320);
      return () => window.clearTimeout(timer);
    } catch {
      clearAndroidRecoveryDraft();
    }
  }, []);

  useEffect(() => {
    const onAndroidBack = (event: Event) => {
      if (discardConfirmRef.current) {
        event.preventDefault();
        resolveDiscardConfirm(discardConfirmRef.current.cancelValue ?? 'cancel');
        return;
      }
      if (settingsOpen) {
        event.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('marivell:android-back', onAndroidBack, true);
    return () => window.removeEventListener('marivell:android-back', onAndroidBack, true);
  }, [resolveDiscardConfirm, settingsOpen]);

  useEffect(() => {
    const offDocumentOpened = window.markdownEditor.onDocumentOpened((openedDocument) => {
      void (async () => {
        if (!(await confirmDiscardChanges())) {
          return;
        }

        applyOpenedDocument(openedDocument);
      })();
    });
    const offFolderOpened = window.markdownEditor.onFolderOpened((openedFolder) => {
      setCurrentFolder(openedFolder);
      setMessage(translate('folderOpened', { path: openedFolder.path }));
    });
    const offExportStatus = window.markdownEditor.onExportStatus((status) => {
      setExportStatus(status.active ? status : null);
    });
    const offMenuAction = window.markdownEditor.onMenuAction((action) => {
      void handleMenuAction(action);
    });

    return () => {
      offDocumentOpened();
      offFolderOpened();
      offExportStatus();
      offMenuAction();
    };
  }, [applyOpenedDocument, confirmDiscardChanges, handleMenuAction]);

  if (!editorShellEnabled) {
    return <div className="app-booting">{translate('loadingEditor')}</div>;
  }

  return (
    <>
      <Suspense fallback={<div className="app-booting">{translate('loadingEditor')}</div>}>
        <EditorShell
          document={editorDocument}
          editorZoom={editorZoom}
          folder={currentFolder}
          recentFiles={recentFiles}
          sourceWordWrap={sourceWordWrap}
          onClearRecentFiles={handleClearRecentFiles}
          onRemoveRecentFile={handleRemoveRecentFile}
          onSetEditorZoom={setEditorZoom}
          onSetSourceWordWrap={setSourceWordWrap}
          onCreateDocument={createNewDocument}
          onDocumentChange={handleDocumentChange}
          onDocumentMetaChange={handleDocumentMetaChange}
          onOpenDocumentPath={openDocumentPath}
          onReloadDocumentPath={reloadDocumentPath}
          onOpenFolder={openFolder}
          onOpenDocument={openDocument}
          onSaveDocument={handleSaveDocument}
          onSaveDocumentAs={handleSaveDocumentAs}
          resolvedTheme={resolvedTheme}
          theme={theme}
          glassEffect={glassEffect}
          onSetTheme={setTheme}
          onSetThemePalette={handleSetThemePalette}
          onSetGlassEffect={setGlassEffect}
          onOpenSettings={() => setSettingsOpen(true)}
          themePalette={themePalette}
        />
      </Suspense>
      {settingsOpen ? (
        <SettingsDialog
          customColors={customColors}
          customColorsEnabled={customColorsEnabled}
          editorZoom={editorZoom}
          frostedGlass={frostedGlass}
          glassCustomization={glassCustomization}
          glassEffect={glassEffect}
          gradient={gradient}
          liquidGlass={liquidGlass}
          sourceWordWrap={sourceWordWrap}
          onClose={() => setSettingsOpen(false)}
          onSetEditorZoom={setEditorZoom}
          onSetSourceWordWrap={setSourceWordWrap}
          onSetCustomColors={(colors) => {
            setCustomColorsEnabled(true);
            saveCustomColorsEnabled(true);
            setCustomColors(colors);
          }}
          onSetCustomColorsEnabled={(enabled) => {
            setCustomColorsEnabled(enabled);
            saveCustomColorsEnabled(enabled);
          }}
          onSetFrostedGlass={setFrostedGlass}
          onSetGlassCustomization={setGlassCustomization}
          onSetGlassEffect={setGlassEffect}
          onSetGradient={setGradient}
          onSetLiquidGlass={setLiquidGlass}
          onSetTheme={setTheme}
          onSetThemePalette={handleSetThemePalette}
          theme={theme}
          themePalette={themePalette}
        />
      ) : null}
      {discardConfirm ? (
        <AppDialog
          buttons={discardConfirm.buttons}
          cancelValue={discardConfirm.cancelValue}
          detail={discardConfirm.detail}
          message={discardConfirm.message}
          onResolve={resolveDiscardConfirm}
          title={discardConfirm.title}
        />
      ) : null}
      {exportStatus ? <div className="app-exporting">{exportStatus.message}</div> : null}
    </>
  );
}

function getDirectoryPath(filePath: string | null): string | null {
  if (!filePath) {
    return null;
  }

  const normalized = filePath.replace(/\\/g, '/');
  const separatorIndex = normalized.lastIndexOf('/');
  if (separatorIndex === -1) {
    return null;
  }

  return filePath.slice(0, separatorIndex);
}
