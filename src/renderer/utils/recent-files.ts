export interface RecentFileEntry {
  path: string;
  title: string;
  openedAt: number;
}

const RECENT_FILES_STORAGE_KEY = 'marivell-recent-files';
const MAX_RECENT_FILES = 12;

export function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_FILES_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (entry): entry is RecentFileEntry =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof (entry as RecentFileEntry).path === 'string' &&
          (entry as RecentFileEntry).path.length > 0 &&
          typeof (entry as RecentFileEntry).title === 'string' &&
          typeof (entry as RecentFileEntry).openedAt === 'number',
      )
      .slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

export function saveRecentFiles(entries: RecentFileEntry[]): void {
  try {
    window.localStorage.setItem(
      RECENT_FILES_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_RECENT_FILES)),
    );
  } catch {
    // Ignore storage quota or restricted WebView errors.
  }
}

export function recordRecentFile(
  current: RecentFileEntry[],
  file: { path: string; title: string },
): RecentFileEntry[] {
  const path = file.path.trim();
  if (!path) {
    return current;
  }
  const title = file.title.trim() || path.split(/[\\/]/).pop() || 'Untitled.md';
  const next: RecentFileEntry[] = [
    { path, title, openedAt: Date.now() },
    ...current.filter((entry) => entry.path !== path),
  ].slice(0, MAX_RECENT_FILES);
  saveRecentFiles(next);
  return next;
}

export function removeRecentFile(
  current: RecentFileEntry[],
  path: string,
): RecentFileEntry[] {
  const next = current.filter((entry) => entry.path !== path);
  saveRecentFiles(next);
  return next;
}

export function clearRecentFiles(): RecentFileEntry[] {
  saveRecentFiles([]);
  return [];
}
