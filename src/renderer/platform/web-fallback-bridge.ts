import type {
  AppInfo,
  ExportCapabilities,
  ExportDocumentPayload,
  ExportStatus,
  ExternalFileChangeAck,
  ExternalFileChangeEvent,
  FolderEntry,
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

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
}

const WEB_APP_VERSION = '2.0.0-beta.2';

function titleFromName(name: string): string {
  return name.replace(/\.(?:md|markdown|txt)$/i, '') || 'Untitled';
}

function suggestedFileName(markdown: string): string {
  const heading = markdown.match(/^\s*#\s+(.+?)\s*$/m)?.[1]?.trim();
  const base = (heading || 'Untitled')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);

  return `${base || 'Untitled'}.md`;
}

function downloadBlob(blob: Blob, filename: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function downloadDataUrl(dataUrl: string, filename: string): void {
  if (typeof document === 'undefined') {
    return;
  }

  const anchor = document.createElement('a');
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

function toDataUrl(base64: string | undefined): string {
  const value = base64?.trim() ?? '';
  if (!value) {
    return 'data:image/png;base64,';
  }
  return value.startsWith('data:')
    ? value
    : `data:image/png;base64,${value}`;
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () =>
      reject(reader.error ?? new Error('Unable to read file'));
    reader.readAsText(file);
  });
}

function pickMarkdownFile(): Promise<File | null> {
  if (typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.txt';
    input.hidden = true;
    input.style.display = 'none';
    document.body.append(input);

    let settled = false;
    const finish = (file: File | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(file);
    };

    input.addEventListener(
      'change',
      () => finish(input.files?.[0] ?? null),
      { once: true },
    );
    input.addEventListener('cancel', () => finish(null), { once: true });
    window.addEventListener(
      'focus',
      () => {
        window.setTimeout(() => {
          if (!input.files?.length) {
            finish(null);
          }
        }, 300);
      },
      { once: true },
    );

    input.click();
  });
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
    if (/^\d+$/.test(aPart) && /^\d+$/.test(bPart)) {
      return Number(aPart) - Number(bPart);
    }
    if (/^\d+$/.test(aPart)) {
      return -1;
    }
    if (/^\d+$/.test(bPart)) {
      return 1;
    }
    return aPart.localeCompare(bPart);
  }

  return 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyCapabilities(): ExportCapabilities {
  return {
    pandocAvailable: false,
    pandocVersion: null,
    formats: [],
    templates: {},
  };
}

export function createWebFallbackMarkdownEditorApi(): MarkdownEditorApi {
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

  const emitDocumentOpened = (doc: OpenedDocument): void => {
    documentOpenedListeners.forEach((listener) => listener(doc));
  };
  const emitExportStatus = (status: ExportStatus): void => {
    exportStatusListeners.forEach((listener) => listener(status));
  };

  const api: MarkdownEditorApi = {
    newWindow: () => Promise.resolve(),

    getUltimateU2Enabled: () => false,

    openDocumentDialog: async () => {
      const file = await pickMarkdownFile();
      if (!file) {
        return null;
      }

      return {
        path: file.name,
        title: titleFromName(file.name),
        markdown: await readFileText(file),
      };
    },

    openDocumentDialogInNewWindow: async () => {
      const document = await api.openDocumentDialog();
      if (!document) {
        return false;
      }
      emitDocumentOpened(document);
      return true;
    },

    openDocumentPath: async (filePath: string) => ({
      path: filePath,
      title: titleFromName(filePath.split(/[\\/]/).pop() ?? filePath),
      markdown: '',
    }),

    openFolderDialog: async (): Promise<OpenedFolder | null> => null,

    openFolderDialogInNewWindow: async () => false,

    readFolder: async (folderPath: string): Promise<OpenedFolder> => ({
      path: folderPath,
      entries: [],
    }),

    saveDocument: async (payload: SaveDocumentPayload) =>
      api.saveDocumentAs(payload),

    saveDocumentAs: async (
      payload: SaveDocumentPayload,
    ): Promise<SavedDocument> => {
      const filename =
        payload.currentPath?.split(/[\\/]/).pop() ??
        suggestedFileName(payload.markdown);
      downloadBlob(
        new Blob([payload.markdown], {
          type: 'text/markdown;charset=utf-8',
        }),
        filename,
      );

      return {
        path: payload.currentPath ?? filename,
        title: titleFromName(filename),
        markdown: payload.markdown,
      };
    },

    saveImage: async (payload: SaveImagePayload): Promise<SavedImage> => {
      const dataUrl = toDataUrl(payload.base64);
      downloadDataUrl(dataUrl, payload.suggestedName);
      return {
        markdownPath: dataUrl,
        absolutePath: dataUrl,
        kind: 'data-url',
      };
    },

    chooseImageDirectory: () => Promise.resolve(null),

    getPathForFile: undefined,

    resolveImageSource: (source: string) => source,

    openExternal: async (url: string) => {
      if (typeof window !== 'undefined') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    },

    exportClipboardDebug: () => Promise.resolve(null),

    exportAsPdf: async (_payload: ExportDocumentPayload) => {
      emitExportStatus({ active: true, message: 'PDF is only available in the desktop app.' });
      emitExportStatus({ active: false, message: '' });
      return false;
    },

    exportAsImage: async (_payload: ExportDocumentPayload) => {
      emitExportStatus({ active: true, message: 'Image export is not available in web preview.' });
      emitExportStatus({ active: false, message: '' });
      return false;
    },

    exportWithPandoc: async (
      _payload: ExportDocumentPayload,
      _format: PandocExportFormat,
      _options?: PandocExportOptions,
    ) => false,

    getExportCapabilities: async () => emptyCapabilities(),

    getPandocTemplates: async (): Promise<PandocTemplateMap> => ({}),

    setPandocTemplate: async (
      _format: PandocExportFormat,
      _templatePath: string | null,
    ): Promise<PandocTemplateMap> => ({}),

    choosePandocTemplate: async (
      _format: PandocExportFormat,
    ): Promise<string | null> => null,

    getAppInfo: async (): Promise<AppInfo> => ({
      name: 'Marivell',
      version: WEB_APP_VERSION,
      platform: 'web',
    }),

    checkForUpdates: async (
      includePrerelease: boolean,
    ): Promise<UpdateCheckResult> => {
      const currentVersion = WEB_APP_VERSION;

      try {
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

    setTheme: async (_theme: ThemeMode) => undefined,

    zoomIn: () => Promise.resolve(),

    zoomOut: () => Promise.resolve(),

    zoomReset: () => Promise.resolve(),

    setWindowDirty: (_dirty: boolean) => Promise.resolve(),

    setWindowDocumentState: (_state: WindowDocumentState) =>
      Promise.resolve(),

    respondSaveBeforeClose: (_saved: boolean): void => undefined,

    acknowledgeExternalFileChange: (_payload: ExternalFileChangeAck) =>
      Promise.resolve(),

    onDocumentOpened: (callback: (document: OpenedDocument) => void) => {
      documentOpenedListeners.add(callback);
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
