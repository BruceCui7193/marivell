export interface CustomColorSettings {
  accent: string;
  background: string;
  editorBackground: string;
  border: string;
  text: string;
}

export interface FrostedGlassSettings {
  blur: number;
  saturation: number;
  brightness: number;
  fillOpacity: number;
}

export interface LiquidGlassSettings {
  blurAmount: number;
  glassThickness: number;
  refractiveIndex: number;
  specularOpacity: number;
}

export interface GlassCustomizationSettings {
  frostedEnabled: boolean;
  liquidEnabled: boolean;
}

export interface GradientSettings {
  enabled: boolean;
  strength: number;
}

export const DEFAULT_CUSTOM_COLORS: CustomColorSettings = {
  accent: '#4d7592',
  background: '#f4f7fb',
  editorBackground: '#fdfefe',
  border: '#d7e1ea',
  text: '#1d2b38',
};

export const DEFAULT_FROSTED_GLASS: FrostedGlassSettings = {
  blur: 22,
  saturation: 145,
  brightness: 103,
  fillOpacity: 0.78,
};

export const DEFAULT_LIQUID_GLASS: LiquidGlassSettings = {
  blurAmount: 1.1,
  glassThickness: 96,
  refractiveIndex: 1.62,
  specularOpacity: 0.48,
};

export const DEFAULT_GLASS_CUSTOMIZATION: GlassCustomizationSettings = {
  frostedEnabled: false,
  liquidEnabled: false,
};

export const DEFAULT_GRADIENT: GradientSettings = {
  enabled: true,
  strength: 0.55,
};

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export function loadCustomColors(): CustomColorSettings {
  return parseJson(
    localStorage.getItem('markdown-editor-custom-colors'),
    DEFAULT_CUSTOM_COLORS,
  );
}

export function saveCustomColors(colors: CustomColorSettings): void {
  localStorage.setItem('markdown-editor-custom-colors', JSON.stringify(colors));
}

export function loadFrostedGlass(): FrostedGlassSettings {
  return parseJson(
    localStorage.getItem('markdown-editor-frosted-glass'),
    DEFAULT_FROSTED_GLASS,
  );
}

export function saveFrostedGlass(settings: FrostedGlassSettings): void {
  localStorage.setItem('markdown-editor-frosted-glass', JSON.stringify(settings));
}

export function loadLiquidGlass(): LiquidGlassSettings {
  return parseJson(
    localStorage.getItem('markdown-editor-liquid-glass'),
    DEFAULT_LIQUID_GLASS,
  );
}

export function saveLiquidGlass(settings: LiquidGlassSettings): void {
  localStorage.setItem('markdown-editor-liquid-glass', JSON.stringify(settings));
}

export function loadGradient(): GradientSettings {
  return parseJson(
    localStorage.getItem('markdown-editor-gradient'),
    DEFAULT_GRADIENT,
  );
}

export function saveGradient(settings: GradientSettings): void {
  localStorage.setItem('markdown-editor-gradient', JSON.stringify(settings));
}

export function loadGlassCustomization(): GlassCustomizationSettings {
  return parseJson(
    localStorage.getItem('markdown-editor-glass-customization'),
    DEFAULT_GLASS_CUSTOMIZATION,
  );
}

export function saveGlassCustomization(settings: GlassCustomizationSettings): void {
  localStorage.setItem('markdown-editor-glass-customization', JSON.stringify(settings));
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

export function hexToRgb(value: string): { r: number; g: number; b: number } | null {
  if (!isHexColor(value)) {
    return null;
  }
  return {
    r: Number.parseInt(value.slice(1, 3), 16),
    g: Number.parseInt(value.slice(3, 5), 16),
    b: Number.parseInt(value.slice(5, 7), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  const toHex = (value: number) => clamp(value).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function loadCustomColorsEnabled(): boolean {
  return resolveCustomColorsEnabled(localStorage.getItem('markdown-editor-custom-colors-enabled'));
}

export function resolveCustomColorsEnabled(persistedEnabled: string | null): boolean {
  return persistedEnabled === '1';
}

export function saveCustomColorsEnabled(enabled: boolean): void {
  localStorage.setItem('markdown-editor-custom-colors-enabled', enabled ? '1' : '0');
}

export const MIN_EDITOR_ZOOM = 75;
export const MAX_EDITOR_ZOOM = 150;
export const DEFAULT_EDITOR_ZOOM = 100;
export const EDITOR_ZOOM_STEP = 10;

export const EDITOR_ZOOM_STORAGE_KEY = 'markdown-editor-zoom';
export const SOURCE_WORD_WRAP_STORAGE_KEY = 'markdown-editor-source-word-wrap';

export function clampEditorZoom(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_EDITOR_ZOOM;
  }
  return Math.max(MIN_EDITOR_ZOOM, Math.min(MAX_EDITOR_ZOOM, Math.round(value)));
}

export function loadEditorZoom(): number {
  try {
    const raw = localStorage.getItem(EDITOR_ZOOM_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_EDITOR_ZOOM;
    }
    return clampEditorZoom(Number.parseInt(raw, 10));
  } catch {
    return DEFAULT_EDITOR_ZOOM;
  }
}

export function saveEditorZoom(zoom: number): number {
  const clamped = clampEditorZoom(zoom);
  try {
    localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, String(clamped));
  } catch {
    // ignore storage errors
  }
  return clamped;
}

export function loadSourceWordWrap(): boolean {
  try {
    return localStorage.getItem(SOURCE_WORD_WRAP_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveSourceWordWrap(enabled: boolean): void {
  try {
    localStorage.setItem(SOURCE_WORD_WRAP_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}
