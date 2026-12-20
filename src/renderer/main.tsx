import ReactDOM from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/global.css';
import './styles/editor.css';
import './styles/mobile.css';
import { installPlatformBridge } from './platform';
import { isGlassEffect, isThemePalette } from './theme';
import { installTouchFeedback } from './utils/touch-feedback';
import App from './App';

function bootstrapInitialAppearance(): void {
  try {
    const persistedTheme = window.localStorage.getItem('markdown-editor-theme');
    const resolvedTheme =
      persistedTheme === 'light' || persistedTheme === 'dark'
        ? persistedTheme
        : window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.dataset.theme = resolvedTheme;

    const persistedPalette = window.localStorage.getItem('markdown-editor-theme-palette');
    document.documentElement.dataset.colorScheme = isThemePalette(persistedPalette)
      ? persistedPalette
      : 'natural';

    const persistedGlass = window.localStorage.getItem('markdown-editor-glass-effect');
    document.documentElement.dataset.glassEffect = isGlassEffect(persistedGlass)
      ? persistedGlass
      : 'frosted';
  } catch {
    // Ignore storage access errors during bootstrap.
  }
}

bootstrapInitialAppearance();
installPlatformBridge();
installTouchFeedback();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <App />,
);
