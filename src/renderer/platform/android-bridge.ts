import {
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';
import type {
  AppInfo,
  ExportCapabilities,
  ExportDocumentPayload,
  ExportStatus,
  ExternalFileChangeAck,
  ExternalFileChangeEvent,
  FolderEntry,
  ImageSaveDestination,
  MarkdownEditorApi,
  MenuAction,
  OpenedDocument,
  OpenedFolder,
  PandocExportFormat,
  PandocExportOptions,
  PandocTemplateMap,
  SaveDocumentPayload,
  SaveImagePayload,
  SavedDocument,
  SavedImage,
  ThemeMode,
  UpdateCheckResult,
  WindowDocumentState,
} from '@shared/contracts';

import {
  DEFAULT_EDITOR_ZOOM,
  EDITOR_ZOOM_STEP,
  loadEditorZoom,
  saveEditorZoom,
} from '../settings';

interface NativeDocumentResult {
  cancelled?: boolean;
  path?: string;
  title?: string;
  markdown?: string;
}

interface NativeFolderResult {
  cancelled?: boolean;
  path?: string;
  entries?: FolderEntry[];
}

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
}

export interface MarivellNativePlugin {
  openDocument(): Promise<NativeDocumentResult>;
  openDocumentPath(options: { path: string }): Promise<{
    path: string;
    title: string;
    markdown: string;
  }>;
  openFolder(): Promise<NativeFolderResult>;
  readFolder(options: { folderPath: string }): Promise<{
    path: string;
    entries: FolderEntry[];
  }>;
  saveDocument(options: {
    path?: string | null;
    markdown: string;
    suggestedName?: string;
  }): Promise<NativeDocumentResult>;
  saveDocumentAs(options: {
    suggestedName?: string;
    markdown: string;
  }): Promise<NativeDocumentResult>;
  saveImage(options: {
    base64?: string;
    suggestedName: string;
    currentPath?: string | null;
    destination?: string;
  }): Promise<SavedImage>;
  openExternal(options: { url: string }): Promise<void>;
  exportAsPdf(options: { title: string }): Promise<{ exported: boolean }>;
  exportAsImage(options: {
    base64?: string;
    html?: string;
    title: string;
  }): Promise<{ exported: boolean; path?: string }>;
  shareDocument(options: {
    title?: string;
    markdown?: string;
    html?: string;
    format?: 'markdown' | 'html';
  }): Promise<{ shared?: boolean; path?: string }>;
  shareImage(options: {
    base64?: string;
    html?: string;
    title?: string;
  }): Promise<{ shared?: boolean; path?: string }>;
  getAppInfo(): Promise<AppInfo>;
  setTheme(options: { theme: ThemeMode }): Promise<void>;
  getInitialDocument(): Promise<{ document: OpenedDocument | null }>;
  readClipboard(): Promise<{ text?: string; html?: string }>;
  writeClipboard(options: { text: string; html?: string }): Promise<{ written?: boolean }>;
  minimizeApp(): Promise<void>;
  exitApp(): Promise<void>;
  addListener(
    eventName: 'documentOpened',
    listenerFunc: (doc: OpenedDocument) => void,
  ): Promise<PluginListenerHandle>;
}

export const MarivellNative =
  registerPlugin<MarivellNativePlugin>('MarivellNative');

const LAST_FOLDER_STORAGE_KEY = 'marivell-android-last-folder';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildExportHtmlSnapshot(payload: ExportDocumentPayload): string {
  const root = document.documentElement;
  const theme = root.dataset.theme ?? 'light';
  const colorScheme = root.dataset.colorScheme ?? 'natural';
  const inlineRootStyle = root.getAttribute('style') ?? '';

  const headStyles = Array.from(
    document.head.querySelectorAll('link[rel="stylesheet"], style'),
  )
    .map((node) => node.outerHTML)
    .join('\n');

  const proseMirror = document.querySelector<HTMLElement>('.ProseMirror');
  let bodyMarkup = '';
  if (proseMirror) {
    const clone = proseMirror.cloneNode(true) as HTMLElement;
    clone.removeAttribute('contenteditable');
    for (const toolbar of clone.querySelectorAll('.code-block-node__toolbar')) {
      toolbar.remove();
    }
    bodyMarkup = `<div class="editor-surface tiptap ProseMirror">${clone.innerHTML}</div>`;
  } else {
    bodyMarkup = `<pre style="white-space:pre-wrap;word-break:break-word;font-family:monospace;font-size:14px;line-height:1.6;">${escapeHtml(payload.markdown)}</pre>`;
  }

  return [
    '<!doctype html>',
    `<html data-theme="${escapeHtml(theme)}" data-color-scheme="${escapeHtml(colorScheme)}" data-glass-effect="off" style="${escapeHtml(inlineRootStyle)}">`,
    '<head>',
    '<meta charset="UTF-8" />',
    '<base href="https://localhost/" />',
    headStyles,
    '<style>',
    'html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; background: var(--ui-editor-bg, #ffffff) !important; color: var(--ui-text, #1d2b38) !important; }',
    '.marivell-export-page { padding: 28px 24px 36px; background: var(--ui-editor-bg, #ffffff); color: var(--ui-text, #1d2b38); }',
    '.marivell-export-page .editor-surface { min-height: 0 !important; width: 100% !important; max-width: none !important; margin: 0 !important; }',
    '</style>',
    '</head>',
    `<body><main class="marivell-export-page">${bodyMarkup}</main></body>`,
    '</html>',
  ].join('\n');
}

function titleFromPath(path: string): string {
  const filename = path.split(/[\\/]/).pop() ?? path;
  return filename.replace(/\.(?:md|markdown|txt)$/i, '') || 'Untitled';
}

function deriveSuggestedName(markdown: string): string {
  const heading = markdown.match(/^\s*#\s+(.+?)\s*$/m)?.[1]?.trim();
  const base = (heading || 'Untitled')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);

  return `${base || 'Untitled'}.md`;
}

function toOpenedDocument(
  result: NativeDocumentResult,
): OpenedDocument | null {
  if (result.cancelled) {
    return null;
  }

  const path = result.path ?? '';
  return {
    path,
    title: result.title ?? titleFromPath(path),
    markdown: result.markdown ?? '',
  };
}

function toOpenedFolder(result: NativeFolderResult): OpenedFolder | null {
  if (result.cancelled) {
    return null;
  }

  return {
    path: result.path ?? '',
    entries: result.entries ?? [],
  };
}

function toSavedDocument(
  result: NativeDocumentResult,
  markdown: string,
  fallbackPath: string | null,
): SavedDocument | null {
  if (result.cancelled) {
    return null;
  }

  const path = result.path ?? fallbackPath ?? '';
  return {
    path,
    title: result.title ?? titleFromPath(path),
    markdown: result.markdown ?? markdown,
  };
}

function storeLastFolder(folderPath: string): void {
  try {
    localStorage.setItem(LAST_FOLDER_STORAGE_KEY, folderPath);
  } catch {
    // Storage can be unavailable in restricted WebView modes.
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseSemver(version: string): {
  core: number[];
  prerelease: string[];
} {
  const normalized = version.trim().replace(/^v/i, '');
  const [withoutBuild] = normalized.split('+');
  const [corePart, prereleasePart = ''] = withoutBuild.split('-', 2);
  const core = corePart.split('.').map((part) => {
    const value = Number.parseInt(part, 10);
    return Number.isFinite(value) ? value : 0;
  });

  while (core.length < 3) {
    core.push(0);
  }

  return {
    core,
    prerelease: prereleasePart ? prereleasePart.split('.') : [],
  };
}

function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);

  for (let index = 0; index < 3; index += 1) {
    const difference = a.core[index] - b.core[index];
    if (difference !== 0) {
      return difference;
    }
  }

  if (a.prerelease.length === 0 && b.prerelease.length === 0) {
    return 0;
  }
  if (a.prerelease.length === 0) {
    return 1;
  }
  if (b.prerelease.length === 0) {
    return -1;
  }

  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const aPart = a.prerelease[index];
    const bPart = b.prerelease[index];
    if (aPart === undefined) {
      return -1;
    }
    if (bPart === undefined) {
      return 1;
    }
    if (aPart === bPart) {
      continue;
    }

    const aNumber = /^\d+$/.test(aPart);
    const bNumber = /^\d+$/.test(bPart);
    if (aNumber && bNumber) {
      return Number(aPart) - Number(bPart);
    }
    if (aNumber) {
      return -1;
    }
    if (bNumber) {
      return 1;
    }
    return aPart.localeCompare(bPart);
  }

  return 0;
}

function emptyExportCapabilities(): ExportCapabilities {
  return {
    pandocAvailable: false,
    pandocVersion: null,
    formats: [],
    templates: {},
  };
}

export function createAndroidMarkdownEditorApi(): MarkdownEditorApi {
  const documentOpenedListeners = new Set<(doc: OpenedDocument) => void>();
  const folderOpenedListeners = new Set<(folder: OpenedFolder) => void>();
  const exportStatusListeners = new Set<(status: ExportStatus) => void>();
  const saveBeforeCloseListeners = new Set<() => void>();
  const menuActionListeners = new Set<(action: MenuAction) => void>();
  const externalFileChangeListeners = new Set<
    (event: ExternalFileChangeEvent) => void
  >();
  const exportPandocRequestListeners = new Set<
    (format: PandocExportFormat, options?: PandocExportOptions) => void
  >();

  let initialDocumentRequested = false;
  let lastInitialDocPath: string | null = null;
  let lastInitialDocTimestamp = 0;

  const emitDocumentOpened = (doc: OpenedDocument): void => {
    documentOpenedListeners.forEach((listener) => listener(doc));
  };

  const emitFolderOpened = (folder: OpenedFolder): void => {
    folderOpenedListeners.forEach((listener) => listener(folder));
  };

  const emitExportStatus = (status: ExportStatus): void => {
    exportStatusListeners.forEach((listener) => listener(status));
  };

  const initializeDocumentEvents = (): void => {
    if (initialDocumentRequested) {
      return;
    }
    initialDocumentRequested = true;

    void (async () => {
      try {
        const { document: initialDocument } =
          await MarivellNative.getInitialDocument();
        if (initialDocument) {
          lastInitialDocPath = initialDocument.path;
          lastInitialDocTimestamp = Date.now();
          emitDocumentOpened(initialDocument);
        }
      } catch {
        // A missing initial document is a valid native state.
      }

      try {
        await MarivellNative.addListener('documentOpened', (doc) => {
          if (
            lastInitialDocPath &&
            doc.path === lastInitialDocPath &&
            Date.now() - lastInitialDocTimestamp < 2000
          ) {
            lastInitialDocPath = null;
            return;
          }
          emitDocumentOpened(doc);
        });
      } catch {
        // Native event registration is optional for non-Android previews.
      }
    })();
  };

  const api: MarkdownEditorApi = {
    newWindow: () => Promise.resolve(),

    getUltimateU2Enabled: () => false,

    openDocumentDialog: async () =>
      toOpenedDocument(await MarivellNative.openDocument()),

    openDocumentDialogInNewWindow: async () => {
      const document = toOpenedDocument(
        await MarivellNative.openDocument(),
      );
      if (!document) {
        return false;
      }
      emitDocumentOpened(document);
      return true;
    },

    openDocumentPath: async (filePath: string) => {
      const document = await MarivellNative.openDocumentPath({
        path: filePath,
      });
      return {
        path: document.path,
        title: document.title,
        markdown: document.markdown,
      };
    },

    openFolderDialog: async () => {
      const folder = toOpenedFolder(await MarivellNative.openFolder());
      if (folder) {
        storeLastFolder(folder.path);
      }
      return folder;
    },

    openFolderDialogInNewWindow: async () => {
      const folder = await api.openFolderDialog();
      if (!folder) {
        return false;
      }
      emitFolderOpened(folder);
      return true;
    },

    readFolder: async (folderPath: string) => {
      const folder = await MarivellNative.readFolder({ folderPath });
      return {
        path: folder.path,
        entries: folder.entries,
      };
    },

    saveDocument: async (payload: SaveDocumentPayload) => {
      const result = await MarivellNative.saveDocument({
        path: payload.currentPath,
        markdown: payload.markdown,
        suggestedName: deriveSuggestedName(payload.markdown),
      });
      return toSavedDocument(
        result,
        payload.markdown,
        payload.currentPath,
      );
    },

    saveDocumentAs: async (payload: SaveDocumentPayload) => {
      const result = await MarivellNative.saveDocumentAs({
        suggestedName: deriveSuggestedName(payload.markdown),
        markdown: payload.markdown,
      });
      return toSavedDocument(result, payload.markdown, null);
    },

    saveImage: async (payload: SaveImagePayload) =>
      MarivellNative.saveImage({
        base64: payload.base64,
        suggestedName: payload.suggestedName,
        currentPath: payload.currentPath,
        destination: payload.destination,
      }),

    chooseImageDirectory: () => Promise.resolve(null),

    resolveImageSource: (
      source: string,
      documentPath: string | null,
    ): string => {
      const trimmed = source.trim();
      if (
        !trimmed ||
        /^(?:https?:|data:|blob:|content:|file:)/i.test(trimmed)
      ) {
        return trimmed;
      }

      return `https://localhost/__marivell_asset__?doc=${encodeURIComponent(
        documentPath ?? '',
      )}&src=${encodeURIComponent(trimmed)}`;
    },

    openExternal: async (url: string) =>
      MarivellNative.openExternal({ url }),

    readClipboard: async () => {
      try {
        const result = await MarivellNative.readClipboard();
        return {
          text: result.text ?? '',
          html: result.html ?? '',
        };
      } catch {
        return null;
      }
    },

    writeClipboard: async (payload: { text: string; html?: string }) => {
      try {
        const result = await MarivellNative.writeClipboard(payload);
        return Boolean(result.written ?? true);
      } catch {
        return false;
      }
    },

    exportClipboardDebug: () => Promise.resolve(null),

    exportAsPdf: async (payload: ExportDocumentPayload) => {
      emitExportStatus({ active: true, message: 'PDF...' });
      try {
        const result = await MarivellNative.exportAsPdf({
          title: payload.title,
        });
        return result.exported;
      } finally {
        emitExportStatus({ active: false, message: '' });
      }
    },

    exportAsImage: async (payload: ExportDocumentPayload) => {
      emitExportStatus({ active: true, message: 'Image...' });
      try {
        const html = buildExportHtmlSnapshot(payload);
        const result = await MarivellNative.exportAsImage({
          html,
          title: payload.title,
        });
        return result.exported;
      } catch {
        return false;
      } finally {
        emitExportStatus({ active: false, message: '' });
      }
    },

    shareDocument: async (
      payload: ExportDocumentPayload & { format?: 'markdown' | 'html' },
    ) => {
      const format = payload.format === 'html' ? 'html' : 'markdown';
      emitExportStatus({
        active: true,
        message: format === 'html' ? 'HTML...' : 'Markdown...',
      });
      try {
        const html = format === 'html' ? buildExportHtmlSnapshot(payload) : '';
        const result = await MarivellNative.shareDocument({
          title: payload.title,
          markdown: payload.markdown,
          html,
          format,
        });
        return Boolean(result.shared ?? true);
      } catch {
        return false;
      } finally {
        emitExportStatus({ active: false, message: '' });
      }
    },

    shareImage: async (payload: ExportDocumentPayload) => {
      emitExportStatus({ active: true, message: 'Image...' });
      try {
        const html = buildExportHtmlSnapshot(payload);
        const result = await MarivellNative.shareImage({
          html,
          title: payload.title,
        });
        return Boolean(result.shared ?? true);
      } catch {
        return false;
      } finally {
        emitExportStatus({ active: false, message: '' });
      }
    },

    exportWithPandoc: async (
      _payload: ExportDocumentPayload,
      _format: PandocExportFormat,
      _options?: PandocExportOptions,
    ) => false,

    getExportCapabilities: async () => emptyExportCapabilities(),

    getPandocTemplates: async () => ({}),

    setPandocTemplate: async (
      _format: PandocExportFormat,
      _templatePath: string | null,
    ): Promise<PandocTemplateMap> => ({}),

    choosePandocTemplate: async (
      _format: PandocExportFormat,
    ): Promise<string | null> => null,

    getAppInfo: async () => MarivellNative.getAppInfo(),

    checkForUpdates: async (
      includePrerelease: boolean,
    ): Promise<UpdateCheckResult> => {
      let currentVersion = '';

      try {
        const appInfo = await MarivellNative.getAppInfo();
        currentVersion = appInfo.version;

        const response = await fetch(
          'https://api.github.com/repos/BruceCui7193/marivell/releases?per_page=10',
          {
            headers: { Accept: 'application/vnd.github+json' },
          },
        );
        if (!response.ok) {
          throw new Error(`GitHub API returned ${response.status}`);
        }

        const releases = (await response.json()) as GitHubRelease[];
        const candidates = releases
          .filter(
            (release) =>
              !release.draft &&
              (includePrerelease || !release.prerelease) &&
              typeof release.tag_name === 'string',
          )
          .map((release) => ({
            version: (release.tag_name ?? '').replace(/^v/i, ''),
            releaseUrl: release.html_url ?? null,
          }))
          .filter((release) => release.version.length > 0)
          .sort((left, right) =>
            compareSemver(right.version, left.version),
          );

        const latest = candidates[0];
        const latestVersion = latest?.version ?? currentVersion;

        return {
          currentVersion,
          latestVersion,
          releaseUrl: latest?.releaseUrl ?? null,
          hasUpdate:
            compareSemver(latestVersion, currentVersion) > 0,
        };
      } catch (error) {
        return {
          currentVersion,
          latestVersion: currentVersion,
          releaseUrl: null,
          hasUpdate: false,
          error: errorMessage(error),
        };
      }
    },

    getAppMetrics: async () =>
      Promise.resolve({ rendererProcessId: null, metrics: [] }),

    reportBenchmarkMetric: (
      _name: string,
      _value: number,
    ): void => undefined,

    getBenchmarkTimeline: async () => [],

    getBenchmarkEnabled: () => false,

    setTheme: async (theme: ThemeMode) =>
      MarivellNative.setTheme({ theme }),

    zoomIn: async () => {
      const next = saveEditorZoom(loadEditorZoom() + EDITOR_ZOOM_STEP);
      window.dispatchEvent(
        new CustomEvent('marivell:editor-zoom-change', { detail: next }),
      );
    },

    zoomOut: async () => {
      const next = saveEditorZoom(loadEditorZoom() - EDITOR_ZOOM_STEP);
      window.dispatchEvent(
        new CustomEvent('marivell:editor-zoom-change', { detail: next }),
      );
    },

    zoomReset: async () => {
      const next = saveEditorZoom(DEFAULT_EDITOR_ZOOM);
      window.dispatchEvent(
        new CustomEvent('marivell:editor-zoom-change', { detail: next }),
      );
    },

    setWindowDirty: (_dirty: boolean) => Promise.resolve(),

    setWindowDocumentState: (_state: WindowDocumentState) =>
      Promise.resolve(),

    respondSaveBeforeClose: (_saved: boolean): void => undefined,

    acknowledgeExternalFileChange: (_payload: ExternalFileChangeAck) =>
      Promise.resolve(),

    onDocumentOpened: (callback: (document: OpenedDocument) => void) => {
      documentOpenedListeners.add(callback);
      initializeDocumentEvents();
      return () => {
        documentOpenedListeners.delete(callback);
      };
    },

    onFolderOpened: (callback: (folder: OpenedFolder) => void) => {
      folderOpenedListeners.add(callback);
      return () => {
        folderOpenedListeners.delete(callback);
      };
    },

    onExportStatus: (callback: (status: ExportStatus) => void) => {
      exportStatusListeners.add(callback);
      return () => {
        exportStatusListeners.delete(callback);
      };
    },

    onRequestSaveBeforeClose: (callback: () => void) => {
      saveBeforeCloseListeners.add(callback);
      return () => {
        saveBeforeCloseListeners.delete(callback);
      };
    },

    onMenuAction: (callback: (action: MenuAction) => void) => {
      menuActionListeners.add(callback);
      return () => {
        menuActionListeners.delete(callback);
      };
    },

    onExternalFileChange: (
      callback: (event: ExternalFileChangeEvent) => void,
    ) => {
      externalFileChangeListeners.add(callback);
      return () => {
        externalFileChangeListeners.delete(callback);
      };
    },

    onExportPandocRequest: (
      callback: (
        format: PandocExportFormat,
        options?: PandocExportOptions,
      ) => void,
    ) => {
      exportPandocRequestListeners.add(callback);
      return () => {
        exportPandocRequestListeners.delete(callback);
      };
    },
  };

  Object.defineProperty(api, '__isPolyfill', {
    value: true,
    enumerable: false,
    configurable: false,
  });

  return api;
}
