import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import type { AppInfo, ThemeMode, UpdateCheckResult } from '@shared/contracts';
import { GLASS_EFFECT_OPTIONS, THEME_PALETTE_OPTIONS, type GlassEffect, type ThemePalette } from '../theme';
import {
  DEFAULT_CUSTOM_COLORS,
  DEFAULT_EDITOR_ZOOM,
  DEFAULT_FROSTED_GLASS,
  DEFAULT_GLASS_CUSTOMIZATION,
  DEFAULT_GRADIENT,
  DEFAULT_LIQUID_GLASS,
  MAX_EDITOR_ZOOM,
  MIN_EDITOR_ZOOM,
  hexToRgb,
  isHexColor,
  rgbToHex,
  type CustomColorSettings,
  type FrostedGlassSettings,
  type GlassCustomizationSettings,
  type GradientSettings,
  type LiquidGlassSettings,
} from '../settings';
import { setAppLanguage, translate, useAppLanguage, type AppLanguage } from '../i18n';
import { useAnimatedPresence } from '../utils/use-mounted-enter';

type SettingsTab = 'general' | 'appearance' | 'about';

interface SettingsDialogProps {
  open?: boolean;
  onClose: () => void;
  theme: ThemeMode;
  themePalette: ThemePalette;
  glassEffect: GlassEffect;
  customColors: CustomColorSettings;
  customColorsEnabled: boolean;
  frostedGlass: FrostedGlassSettings;
  liquidGlass: LiquidGlassSettings;
  glassCustomization: GlassCustomizationSettings;
  gradient: GradientSettings;
  editorZoom?: number;
  sourceWordWrap?: boolean;
  onSetTheme: (theme: ThemeMode) => void;
  onSetThemePalette: (palette: ThemePalette) => void;
  onSetGlassEffect: (effect: GlassEffect) => void;
  onSetCustomColors: (colors: CustomColorSettings) => void;
  onSetCustomColorsEnabled: (enabled: boolean) => void;
  onSetFrostedGlass: (settings: FrostedGlassSettings) => void;
  onSetLiquidGlass: (settings: LiquidGlassSettings) => void;
  onSetGlassCustomization: (settings: GlassCustomizationSettings) => void;
  onSetGradient: (settings: GradientSettings) => void;
  onSetEditorZoom?: (zoom: number) => void;
  onSetSourceWordWrap?: (enabled: boolean) => void;
}

interface ColorFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function ColorField({ label, value, onChange }: ColorFieldProps) {
  const parsed = useMemo(() => hexToRgb(value), [value]);
  const [rgb, setRgb] = useState(parsed ?? { r: 0, g: 0, b: 0 });

  useEffect(() => {
    if (parsed) {
      setRgb(parsed);
    }
  }, [parsed]);

  const updateRgb = (channel: 'r' | 'g' | 'b', next: number) => {
    const safe = Number.isFinite(next) ? next : 0;
    const updated = { ...rgb, [channel]: safe };
    setRgb(updated);
    onChange(rgbToHex(updated.r, updated.g, updated.b));
  };

  return (
    <label className="settings-color-field">
      <span className="settings-color-field__label">{label}</span>
      <input
        className="settings-color-field__picker"
        onChange={(event) => onChange(event.target.value)}
        type="color"
        value={isHexColor(value) ? value : '#000000'}
      />
      <input
        className="settings-color-field__hex"
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        type="text"
        value={value}
      />
      <input
        aria-label={`${label} R`}
        className="settings-color-field__rgb"
        max={255}
        min={0}
        onChange={(event) => updateRgb('r', Number(event.target.value))}
        type="number"
        value={rgb.r}
      />
      <input
        aria-label={`${label} G`}
        className="settings-color-field__rgb"
        max={255}
        min={0}
        onChange={(event) => updateRgb('g', Number(event.target.value))}
        type="number"
        value={rgb.g}
      />
      <input
        aria-label={`${label} B`}
        className="settings-color-field__rgb"
        max={255}
        min={0}
        onChange={(event) => updateRgb('b', Number(event.target.value))}
        type="number"
        value={rgb.b}
      />
    </label>
  );
}

function NumberSlider({
  label,
  min,
  max,
  step = 1,
  value,
  suffix = '',
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  const progress = max === min ? 0 : ((value - min) / (max - min)) * 100;

  return (
    <label
      className="settings-slider"
      style={{ '--settings-slider-progress': `${Math.max(0, Math.min(100, progress))}%` } as CSSProperties}
    >
      <span className="settings-slider__label">{label}</span>
      <input
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        step={step}
        type="range"
        value={value}
      />
      <span className="settings-slider__value">{value}{suffix}</span>
    </label>
  );
}

const LANGUAGE_OPTIONS: Array<{ id: AppLanguage; badge: string; label: string; sublabel: string }> = [
  { id: 'zh-CN', badge: '中', label: '简体中文', sublabel: 'Simplified Chinese' },
  { id: 'en', badge: 'EN', label: 'English', sublabel: '英文界面' },
];

function CheckMark() {
  return (
    <svg
      aria-hidden="true"
      className="settings-check-icon"
      fill="none"
      height="15"
      viewBox="0 0 16 16"
      width="15"
    >
      <path
        d="M3.5 8.2L6.6 11.3L12.7 4.8"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

export default function SettingsDialog({
  open = true,
  onClose,
  theme,
  themePalette,
  glassEffect,
  customColors,
  customColorsEnabled,
  frostedGlass,
  liquidGlass,
  glassCustomization,
  gradient,
  editorZoom = DEFAULT_EDITOR_ZOOM,
  sourceWordWrap = false,
  onSetTheme,
  onSetThemePalette,
  onSetGlassEffect,
  onSetCustomColors,
  onSetCustomColorsEnabled,
  onSetFrostedGlass,
  onSetLiquidGlass,
  onSetGlassCustomization,
  onSetGradient,
  onSetEditorZoom,
  onSetSourceWordWrap,
}: SettingsDialogProps) {
  const appLanguage = useAppLanguage();
  const { mounted, entering, closing } = useAnimatedPresence(open, 190);
  const [tab, setTab] = useState<SettingsTab>('general');
  const [tabAnimKey, setTabAnimKey] = useState(0);
  const [tabPanelEntered, setTabPanelEntered] = useState(true);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [includePrerelease, setIncludePrerelease] = useState(
    () => localStorage.getItem('markdown-editor-check-prerelease') === '1',
  );

  const selectTab = (nextTab: SettingsTab) => {
    if (nextTab === tab) {
      return;
    }
    setTab(nextTab);
    setTabPanelEntered(false);
    setTabAnimKey((prev) => prev + 1);
  };

  useEffect(() => {
    if (tabAnimKey === 0) {
      return;
    }
    if (typeof window.requestAnimationFrame !== 'function') {
      setTabPanelEntered(true);
      return;
    }
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      void document.documentElement?.offsetHeight;
      raf2 = window.requestAnimationFrame(() => {
        setTabPanelEntered(true);
      });
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [tabAnimKey]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  useEffect(() => {
    if (!open || appInfo) {
      return;
    }
    void window.markdownEditor.getAppInfo().then(setAppInfo).catch(() => {});
  }, [appInfo, open]);

  if (!mounted) {
    return null;
  }

  const checkUpdates = async () => {
    localStorage.setItem('markdown-editor-check-prerelease', includePrerelease ? '1' : '0');
    setCheckingUpdates(true);
    try {
      setUpdateResult(await window.markdownEditor.checkForUpdates(includePrerelease));
    } catch (error) {
      setUpdateResult({
        currentVersion: appInfo?.version ?? '',
        latestVersion: appInfo?.version ?? '',
        releaseUrl: null,
        hasUpdate: false,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setCheckingUpdates(false);
    }
  };

  const resetAppearance = () => {
    onSetCustomColors(DEFAULT_CUSTOM_COLORS);
    onSetCustomColorsEnabled(false);
    onSetFrostedGlass(DEFAULT_FROSTED_GLASS);
    onSetLiquidGlass(DEFAULT_LIQUID_GLASS);
    onSetGlassCustomization(DEFAULT_GLASS_CUSTOMIZATION);
    onSetGradient(DEFAULT_GRADIENT);
  };

  return createPortal(
    <div
      aria-hidden={closing || undefined}
      className={clsx('settings-dialog-overlay', entering && 'is-entering', closing && 'is-closing')}
      onMouseDown={(event) => {
        if (!closing && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        aria-label={translate('settings')}
        aria-modal="true"
        className={clsx('settings-dialog', entering && 'is-entering', closing && 'is-closing')}
        role="dialog"
      >
        <header className="settings-dialog__header">
          <h2 className="settings-dialog__title">{translate('settings')}</h2>
          <button
            aria-label={translate('closeSettings')}
            className="settings-dialog__close"
            onClick={() => {
              if (!closing) {
                onClose();
              }
            }}
            type="button"
          >
            ×
          </button>
        </header>

        <div className="settings-dialog__body">
          <nav className="settings-dialog__tabs">
            <button
              className={clsx('settings-dialog__tab', tab === 'general' && 'is-active')}
              onClick={() => selectTab('general')}
              type="button"
            >
              {translate('general')}
            </button>
            <button
              className={clsx('settings-dialog__tab', tab === 'appearance' && 'is-active')}
              onClick={() => selectTab('appearance')}
              type="button"
            >
              {translate('appearance')}
            </button>
            <button
              className={clsx('settings-dialog__tab', tab === 'about' && 'is-active')}
              onClick={() => selectTab('about')}
              type="button"
            >
              {translate('about')}
            </button>
          </nav>

          <div className="settings-dialog__content">
            <div
              className={clsx('settings-tab-panel', !tabPanelEntered && tabAnimKey > 0 && 'is-entering')}
              key={tab}
            >
            {tab === 'general' ? (
              <>
                <section className="settings-section">
                  <h3 className="settings-section__title">{translate('language')}</h3>
                  <div className="settings-language-grid" role="radiogroup" aria-label={translate('language')}>
                    {LANGUAGE_OPTIONS.map((option) => {
                      const active = appLanguage === option.id;
                      return (
                        <button
                          aria-checked={active}
                          className={clsx('settings-language-card', active && 'is-active')}
                          key={option.id}
                          onClick={() => setAppLanguage(option.id)}
                          role="radio"
                          type="button"
                        >
                          <span className="settings-language-card__badge" aria-hidden="true">
                            {option.badge}
                          </span>
                          <span className="settings-language-card__meta">
                            <span className="settings-language-card__title">{option.label}</span>
                            <span className="settings-language-card__sub">{option.sublabel}</span>
                          </span>
                          <span className="settings-language-card__check">
                            {active ? <CheckMark /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {onSetEditorZoom ? (
                  <section className="settings-section">
                    <div className="settings-section__header">
                      <h3 className="settings-section__title">{translate('editorFontSize')}</h3>
                      {editorZoom !== DEFAULT_EDITOR_ZOOM ? (
                        <button
                          className="settings-button settings-button--compact"
                          onClick={() => onSetEditorZoom(DEFAULT_EDITOR_ZOOM)}
                          type="button"
                        >
                          {translate('zoomReset')}
                        </button>
                      ) : null}
                    </div>
                    <NumberSlider
                      label={translate('editorFontSize')}
                      max={MAX_EDITOR_ZOOM}
                      min={MIN_EDITOR_ZOOM}
                      onChange={onSetEditorZoom}
                      step={5}
                      suffix="%"
                      value={editorZoom}
                    />
                  </section>
                ) : null}

                {onSetSourceWordWrap ? (
                  <section className="settings-section">
                    <h3 className="settings-section__title">{translate('source')}</h3>
                    <label className="settings-toggle">
                      <input
                        checked={sourceWordWrap}
                        onChange={(event) => onSetSourceWordWrap(event.target.checked)}
                        type="checkbox"
                      />
                      <span>{translate('sourceWordWrap')}</span>
                    </label>
                  </section>
                ) : null}
              </>
            ) : null}

            {tab === 'appearance' ? (
              <>
                <section className="settings-section">
                  <h3 className="settings-section__title">{translate('themePalette')}</h3>
                  <div className="settings-subsection">
                    <div className="settings-subsection__label">{translate('appearanceMode')}</div>
                    <div className="settings-segmented" role="radiogroup" aria-label={translate('appearanceMode')}>
                      {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => {
                        const active = theme === mode;
                        return (
                          <button
                            aria-checked={active}
                            className={clsx('settings-segmented__item', active && 'is-active')}
                            key={mode}
                            onClick={() => onSetTheme(mode)}
                            role="radio"
                            type="button"
                          >
                            {mode === 'system'
                              ? translate('auto')
                              : mode === 'light'
                                ? translate('light')
                                : translate('dark')}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="settings-subsection">
                    <div className="settings-subsection__label">{translate('paletteScheme')}</div>
                    <div className="settings-palette-grid" role="radiogroup" aria-label={translate('paletteScheme')}>
                      {THEME_PALETTE_OPTIONS.map((option) => {
                        const active = themePalette === option.id;
                        return (
                          <button
                            aria-checked={active}
                            className={clsx('settings-palette-card', active && 'is-active')}
                            key={option.id}
                            onClick={() => onSetThemePalette(option.id)}
                            role="radio"
                            title={appLanguage === 'en' ? option.descriptionEn : option.description}
                            type="button"
                          >
                            <span
                              aria-hidden="true"
                              className="settings-palette-card__swatch"
                              style={{ background: option.swatch }}
                            />
                            <span className="settings-palette-card__meta">
                              <span className="settings-palette-card__title">
                                {appLanguage === 'en' ? option.labelEn : option.label}
                              </span>
                              <span className="settings-palette-card__desc">
                                {appLanguage === 'en' ? option.descriptionEn : option.description}
                              </span>
                            </span>
                            <span className="settings-palette-card__check">
                              {active ? <CheckMark /> : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="settings-subsection">
                    <div className="settings-subsection__label">{translate('glassEffect')}</div>
                    <div className="settings-segmented" role="radiogroup" aria-label={translate('glassEffect')}>
                      {GLASS_EFFECT_OPTIONS.map((option) => {
                        const active = glassEffect === option.id;
                        return (
                          <button
                            aria-checked={active}
                            className={clsx('settings-segmented__item', active && 'is-active')}
                            key={option.id}
                            onClick={() => onSetGlassEffect(option.id)}
                            role="radio"
                            title={appLanguage === 'en' ? option.descriptionEn : option.description}
                            type="button"
                          >
                            {appLanguage === 'en' ? option.labelEn : option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <h3 className="settings-section__title">{translate('backgroundGradient')}</h3>
                  <label className="settings-checkbox">
                    <input
                      checked={gradient.enabled}
                      onChange={(event) => onSetGradient({ ...gradient, enabled: event.target.checked })}
                      type="checkbox"
                    />
                    <span>{translate('enableBackgroundGradient')}</span>
                  </label>
                  {gradient.enabled ? (
                    <div className="settings-sliders">
                      <NumberSlider
                        label={translate('gradientStrength')}
                        max={100}
                        min={0}
                        onChange={(strength) => onSetGradient({ ...gradient, strength: strength / 100 })}
                        suffix="%"
                        value={Math.round(gradient.strength * 100)}
                      />
                    </div>
                  ) : null}
                </section>

                <section className="settings-section">
                  <h3 className="settings-section__title">{translate('customColors')}</h3>
                  <label className="settings-checkbox">
                    <input
                      checked={customColorsEnabled}
                      onChange={(event) => onSetCustomColorsEnabled(event.target.checked)}
                      type="checkbox"
                    />
                    <span>{translate('useCustomColors')}</span>
                  </label>

                  <div className="settings-colors">
                    <ColorField
                      label={translate('accent')}
                      onChange={(accent) => onSetCustomColors({ ...customColors, accent })}
                      value={customColors.accent}
                    />
                    <ColorField
                      label={translate('background')}
                      onChange={(background) => onSetCustomColors({ ...customColors, background })}
                      value={customColors.background}
                    />
                    <ColorField
                      label={translate('editorBackground')}
                      onChange={(editorBackground) =>
                        onSetCustomColors({ ...customColors, editorBackground })
                      }
                      value={customColors.editorBackground}
                    />
                    <ColorField
                      label={translate('border')}
                      onChange={(border) => onSetCustomColors({ ...customColors, border })}
                      value={customColors.border}
                    />
                    <ColorField
                      label={translate('text')}
                      onChange={(text) => onSetCustomColors({ ...customColors, text })}
                      value={customColors.text}
                    />
                  </div>
                </section>

                <section className="settings-section">
                  <h3 className="settings-section__title">{translate('glassParams')}</h3>
                  <label className="settings-checkbox">
                    <input
                      checked={glassCustomization.frostedEnabled}
                      onChange={(event) =>
                        onSetGlassCustomization({
                          ...glassCustomization,
                          frostedEnabled: event.target.checked,
                        })
                      }
                      type="checkbox"
                    />
                    <span>{translate('customizeFrosted')}</span>
                  </label>
                  {glassCustomization.frostedEnabled ? (
                    <div className="settings-sliders">
                      <NumberSlider
                        label={translate('blur')}
                        max={36}
                        min={2}
                        onChange={(blur) => onSetFrostedGlass({ ...frostedGlass, blur })}
                        suffix="px"
                        value={frostedGlass.blur}
                      />
                      <NumberSlider
                        label={translate('saturation')}
                        max={200}
                        min={100}
                        onChange={(saturation) => onSetFrostedGlass({ ...frostedGlass, saturation })}
                        suffix="%"
                        value={frostedGlass.saturation}
                      />
                      <NumberSlider
                        label={translate('brightness')}
                        max={120}
                        min={90}
                        onChange={(brightness) => onSetFrostedGlass({ ...frostedGlass, brightness })}
                        suffix="%"
                        value={frostedGlass.brightness}
                      />
                      <NumberSlider
                        label={translate('fillOpacity')}
                        max={92}
                        min={15}
                        onChange={(fillOpacity) =>
                          onSetFrostedGlass({ ...frostedGlass, fillOpacity: fillOpacity / 100 })
                        }
                        suffix="%"
                        value={Math.round(frostedGlass.fillOpacity * 100)}
                      />
                    </div>
                  ) : null}

                  <label className="settings-checkbox">
                    <input
                      checked={glassCustomization.liquidEnabled}
                      onChange={(event) =>
                        onSetGlassCustomization({
                          ...glassCustomization,
                          liquidEnabled: event.target.checked,
                        })
                      }
                      type="checkbox"
                    />
                    <span>{translate('customizeLiquid')}</span>
                  </label>
                  {glassCustomization.liquidEnabled ? (
                    <div className="settings-sliders">
                      <NumberSlider
                        label={translate('blur')}
                        max={12}
                        min={0.2}
                        onChange={(blurAmount) => onSetLiquidGlass({ ...liquidGlass, blurAmount })}
                        step={0.2}
                        suffix="px"
                        value={liquidGlass.blurAmount}
                      />
                      <NumberSlider
                        label={translate('thickness')}
                        max={180}
                        min={20}
                        onChange={(glassThickness) =>
                          onSetLiquidGlass({ ...liquidGlass, glassThickness })
                        }
                        suffix="px"
                        value={liquidGlass.glassThickness}
                      />
                      <NumberSlider
                        label={translate('refraction')}
                        max={2.2}
                        min={1.05}
                        step={0.05}
                        onChange={(refractiveIndex) =>
                          onSetLiquidGlass({ ...liquidGlass, refractiveIndex })
                        }
                        value={liquidGlass.refractiveIndex}
                      />
                      <NumberSlider
                        label={translate('specular')}
                        max={1}
                        min={0}
                        step={0.05}
                        onChange={(specularOpacity) =>
                          onSetLiquidGlass({ ...liquidGlass, specularOpacity })
                        }
                        value={liquidGlass.specularOpacity}
                      />
                    </div>
                  ) : null}

                  <button className="settings-button" onClick={resetAppearance} type="button">
                    {translate('resetDefaults')}
                  </button>
                </section>
              </>
            ) : null}

            {tab === 'about' ? (
              <section className="settings-section">
                <h3 className="settings-section__title">{translate('about')}</h3>
                <div className="settings-about">
                  <div>
                    <strong>{appInfo?.name ?? 'Marivell'}</strong>
                  </div>
                  <div>{translate('version')} {appInfo?.version ?? '…'}</div>
                  <div>{translate('platform')} {appInfo?.platform ?? '…'}</div>
                </div>

                <label className="settings-checkbox">
                  <input
                    checked={includePrerelease}
                    onChange={(event) => setIncludePrerelease(event.target.checked)}
                    type="checkbox"
                  />
                  <span>{translate('checkPrerelease')}</span>
                </label>
                <button
                  className="settings-button is-primary"
                  disabled={checkingUpdates}
                  onClick={() => void checkUpdates()}
                  type="button"
                >
                  {checkingUpdates ? translate('checking') : translate('checkUpdates')}
                </button>

                {updateResult ? (
                  <div className="settings-update">
                    {updateResult.error ? (
                      <div className="settings-message">
                        {translate('updateFailed', { error: updateResult.error ?? '' })}
                      </div>
                    ) : updateResult.hasUpdate ? (
                      <>
                        <div className="settings-status">
                          {translate('updateFound', {
                            latest: updateResult.latestVersion,
                            current: updateResult.currentVersion,
                          })}
                        </div>
                        {updateResult.releaseUrl ? (
                          <button
                            className="settings-button"
                            onClick={() => void window.markdownEditor.openExternal(updateResult.releaseUrl!)}
                            type="button"
                          >
                            {translate('openReleasePage')}
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <div className="settings-status">{translate('upToDate')}</div>
                    )}
                  </div>
                ) : null}
              </section>
            ) : null}
            </div>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}
