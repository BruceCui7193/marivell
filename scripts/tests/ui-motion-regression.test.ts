import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost',
});

const g = globalThis as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(g, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true,
});
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
const raf = (cb: FrameRequestCallback) =>
  setTimeout(() => cb(performance.now()), 8) as unknown as number;
const caf = (id: number) => clearTimeout(id);
g.requestAnimationFrame = raf;
g.cancelAnimationFrame = caf;
(dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
(dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLButtonElement = dom.window.HTMLButtonElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.SVGElement = dom.window.SVGElement;
g.SVGFilterElement = dom.window.SVGElement;
g.MutationObserver = dom.window.MutationObserver;
g.localStorage = dom.window.localStorage;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.KeyboardEvent = dom.window.KeyboardEvent;
g.ResizeObserver = class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Polyfill PointerEvent for jsdom
class MockPointerEvent extends dom.window.MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  constructor(
    type: string,
    init: MouseEventInit & { pointerId?: number; pointerType?: string } = {},
  ) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}
g.PointerEvent = MockPointerEvent;
(dom.window as unknown as Record<string, unknown>).PointerEvent = MockPointerEvent;

// Provide minimal canvas 2D context for liquid-glass map generation in jsdom
const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
dom.window.document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
  const el = origCreateElement(tagName, options);
  if (tagName.toLowerCase() === 'canvas') {
    const canvas = el as HTMLCanvasElement;
    (canvas as unknown as Record<string, unknown>).getContext = () => ({
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: () => {},
    });
    canvas.toDataURL = () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  }
  return el;
}) as typeof dom.window.document.createElement;

// Mock window.markdownEditor for SettingsDialog
(dom.window as unknown as Record<string, unknown>).markdownEditor = {
  getAppInfo: async () => ({ name: 'Marivell', version: '2.0.0-beta.1', platform: 'linux' }),
  checkForUpdates: async () => ({
    currentVersion: '2.0.0-beta.1',
    latestVersion: '2.0.0-beta.1',
    releaseUrl: null,
    hasUpdate: false,
    error: null,
  }),
  openExternal: async () => {},
};

let passed = 0;
let failed = 0;
const failures: string[] = [];

function section(title: string): void {
  console.log(`\n## ${title}`);
}

function assert(name: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    const msg = `  ✗ ${name}${detail ? ` — ${detail}` : ''}`;
    failures.push(msg);
    console.error(msg);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setMockUserAgent(ua: string): void {
  Object.defineProperty(dom.window.navigator, 'userAgent', {
    value: ua,
    configurable: true,
  });
}

function setReducedMotion(reduced: boolean): void {
  (dom.window as unknown as Record<string, unknown>).matchMedia = (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}

async function main(): Promise<void> {
  const React = await import('react');
  const ReactDOMClient = await import('react-dom/client');
  const { act } = await import('react');
  const { installTouchFeedback } = await import('../../src/renderer/utils/touch-feedback');
  const { useAnimatedPresence } = await import('../../src/renderer/utils/use-mounted-enter');
  const { default: AppDialog } = await import('../../src/renderer/components/AppDialog');
  const { default: SettingsDialog } = await import('../../src/renderer/components/SettingsDialog');
  const { default: GoToLineDialog } = await import('../../src/renderer/components/GoToLineDialog');
  const { default: ImageActionMenu } = await import('../../src/renderer/components/ImageActionMenu');
  const { setLiquidGlassEnabled } = await import('../../src/renderer/effects/liquid-glass');
  const {
    DEFAULT_CUSTOM_COLORS,
    DEFAULT_FROSTED_GLASS,
    DEFAULT_GLASS_CUSTOMIZATION,
    DEFAULT_GRADIENT,
    DEFAULT_LIQUID_GLASS,
  } = await import('../../src/renderer/settings');

  // -------------------------------------------------------------------------
  // 1. 0ms touch press feedback controller
  // -------------------------------------------------------------------------
  section('touch press feedback controller');
  {
    installTouchFeedback();

    const btn = document.createElement('button');
    btn.textContent = 'Action';
    const disabledBtn = document.createElement('button');
    disabledBtn.disabled = true;
    const ariaDisabled = document.createElement('div');
    ariaDisabled.setAttribute('role', 'button');
    ariaDisabled.setAttribute('aria-disabled', 'true');
    const fileItem = document.createElement('div');
    fileItem.className = 'file-item';
    const checkboxLabel = document.createElement('label');
    checkboxLabel.className = 'settings-checkbox';
    document.body.append(btn, disabledBtn, ariaDisabled, fileItem, checkboxLabel);

    // Touch pointerdown highlights synchronously at 0ms
    btn.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 11,
        pointerType: 'touch',
        clientX: 40,
        clientY: 40,
      }),
    );
    assert('touch pointerdown sets data-touch-pressed at 0ms', btn.dataset.touchPressed === 'true');

    // Dragging > 10px cancels highlight immediately (prevents accidental flash while scrolling)
    btn.dispatchEvent(
      new MockPointerEvent('pointermove', {
        bubbles: true,
        pointerId: 11,
        pointerType: 'touch',
        clientX: 55,
        clientY: 40,
      }),
    );
    assert('dragging >10px cancels data-touch-pressed immediately', btn.dataset.touchPressed === undefined);

    // Quick tap keeps flash visible for minimum flash duration then clears cleanly
    btn.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 12,
        pointerType: 'touch',
        clientX: 40,
        clientY: 40,
      }),
    );
    await wait(12);
    btn.dispatchEvent(
      new MockPointerEvent('pointerup', {
        bubbles: true,
        pointerId: 12,
        pointerType: 'touch',
        clientX: 40,
        clientY: 40,
      }),
    );
    assert('quick tap keeps highlight during minimum flash window', btn.dataset.touchPressed === 'true');
    await wait(115);
    assert('quick tap clears highlight after release window', btn.dataset.touchPressed === undefined);

    // Scroll event cancels active touch press immediately
    fileItem.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 13,
        pointerType: 'touch',
        clientX: 20,
        clientY: 20,
      }),
    );
    assert('file-item responds to touch pointerdown', fileItem.dataset.touchPressed === 'true');
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    assert('scroll cancels active data-touch-pressed immediately', fileItem.dataset.touchPressed === undefined);

    // Mouse pointerdown does not trigger touch press attribute
    btn.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 14,
        pointerType: 'mouse',
        clientX: 40,
        clientY: 40,
      }),
    );
    assert('mouse pointerdown does not set data-touch-pressed', btn.dataset.touchPressed === undefined);

    // Disabled controls do not highlight
    disabledBtn.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 15,
        pointerType: 'touch',
      }),
    );
    ariaDisabled.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 16,
        pointerType: 'touch',
      }),
    );
    assert('disabled button ignores touch press', disabledBtn.dataset.touchPressed === undefined);
    assert('aria-disabled control ignores touch press', ariaDisabled.dataset.touchPressed === undefined);

    checkboxLabel.dispatchEvent(
      new MockPointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 17,
        pointerType: 'touch',
      }),
    );
    assert('settings-checkbox label responds to touch press at 0ms', checkboxLabel.dataset.touchPressed === 'true');
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));

    btn.remove();
    disabledBtn.remove();
    ariaDisabled.remove();
    fileItem.remove();
    checkboxLabel.remove();
  }

  // -------------------------------------------------------------------------
  // 2. useAnimatedPresence enter / exit / reopen-interrupt / reduced-motion
  // -------------------------------------------------------------------------
  section('useAnimatedPresence lifecycle');
  const origUA = dom.window.navigator.userAgent;
  try {
    setMockUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36');
    setReducedMotion(false);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);

    let latestState = { mounted: false, entering: false, closing: false };
    function Harness({ open }: { open: boolean }) {
      const state = useAnimatedPresence(open, 100);
      latestState = state;
      if (!state.mounted) return null;
      return React.createElement('div', {
        className: [
          'harness',
          state.entering ? 'is-entering' : '',
          state.closing ? 'is-closing' : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }

    await act(async () => {
      root.render(React.createElement(Harness, { open: false }));
    });
    assert('closed presence stays unmounted initially', !latestState.mounted);

    await act(async () => {
      root.render(React.createElement(Harness, { open: true }));
    });
    assert('opening mounts immediately in entering phase', latestState.mounted && latestState.entering && !latestState.closing);

    await act(async () => {
      await wait(45);
    });
    assert('entering clears after double rAF style flush', latestState.mounted && !latestState.entering && !latestState.closing);

    // Close triggers exit animation before unmounting
    await act(async () => {
      root.render(React.createElement(Harness, { open: false }));
    });
    assert('closing keeps element mounted in is-closing phase', latestState.mounted && latestState.closing && !latestState.entering);

    // Reopen mid-exit cancels unmount cleanly
    await act(async () => {
      await wait(35);
      root.render(React.createElement(Harness, { open: true }));
    });
    assert('reopening mid-exit cancels closing state', latestState.mounted && !latestState.closing);
    await act(async () => {
      await wait(45);
    });
    assert('reopened presence settles cleanly', latestState.mounted && !latestState.entering && !latestState.closing);

    // Full exit unmounts after exitDurationMs
    await act(async () => {
      root.render(React.createElement(Harness, { open: false }));
    });
    assert('full close starts is-closing', latestState.mounted && latestState.closing);
    await act(async () => {
      await wait(135);
    });
    assert('full close unmounts after exit duration', !latestState.mounted && !latestState.closing);

    // Reduced motion unmounts immediately without exit delay
    setReducedMotion(true);
    await act(async () => {
      root.render(React.createElement(Harness, { open: true }));
    });
    assert('reduced-motion opens without entering delay', latestState.mounted && !latestState.entering);
    await act(async () => {
      root.render(React.createElement(Harness, { open: false }));
    });
    assert('reduced-motion unmounts immediately on close', !latestState.mounted && !latestState.closing);

    setReducedMotion(false);
    await act(async () => {
      root.unmount();
    });
    container.remove();

    // -----------------------------------------------------------------------
    // 3. Dialog & menu exit animations and double-click guards
    // -----------------------------------------------------------------------
    section('dialog and menu exit animations');
    {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const r = ReactDOMClient.createRoot(host);

      let resolveCalls = 0;
      const buttons = [
        { value: 'cancel', label: 'Cancel', variant: 'ghost' as const },
        { value: 'save', label: 'Save', variant: 'primary' as const },
      ];
      await act(async () => {
        r.render(
          React.createElement(AppDialog, {
            open: true,
            title: 'Unsaved Changes',
            message: 'Save before leaving?',
            buttons,
            cancelValue: 'cancel',
            onResolve: () => {
              resolveCalls += 1;
            },
          }),
        );
      });
      await act(async () => {
        await wait(45);
      });
      assert('AppDialog mounts open', Boolean(document.body.querySelector('.app-dialog:not(.is-entering)')));

      // Transition to closed: keeps snapshot content during exit animation and ignores clicks
      await act(async () => {
        r.render(
          React.createElement(AppDialog, {
            open: false,
            onResolve: () => {
              resolveCalls += 1;
            },
          }),
        );
      });
      const closingDialog = document.body.querySelector<HTMLElement>('.app-dialog.is-closing');
      assert('AppDialog enters .is-closing on close', Boolean(closingDialog));
      assert(
        'AppDialog preserves title snapshot while closing',
        closingDialog?.querySelector('.app-dialog__title')?.textContent === 'Unsaved Changes',
      );
      closingDialog?.querySelector<HTMLButtonElement>('.app-dialog__button.is-primary')?.click();
      assert('AppDialog ignores button clicks during exit animation', resolveCalls === 0);
      await act(async () => {
        await wait(220);
      });
      assert('AppDialog unmounts cleanly after exit animation', !document.body.querySelector('.app-dialog'));

      // SettingsDialog open -> switch tab -> close animation -> unmount
      let settingsCloseCalls = 0;
      const settingsProps = {
        open: true,
        onClose: () => {
          settingsCloseCalls += 1;
        },
        theme: 'light' as const,
        themePalette: 'natural' as const,
        glassEffect: 'frosted' as const,
        customColors: DEFAULT_CUSTOM_COLORS,
        customColorsEnabled: false,
        frostedGlass: DEFAULT_FROSTED_GLASS,
        liquidGlass: DEFAULT_LIQUID_GLASS,
        glassCustomization: DEFAULT_GLASS_CUSTOMIZATION,
        gradient: DEFAULT_GRADIENT,
        onSetTheme: () => {},
        onSetThemePalette: () => {},
        onSetGlassEffect: () => {},
        onSetCustomColors: () => {},
        onSetCustomColorsEnabled: () => {},
        onSetFrostedGlass: () => {},
        onSetLiquidGlass: () => {},
        onSetGlassCustomization: () => {},
        onSetGradient: () => {},
      };
      await act(async () => {
        r.render(React.createElement(SettingsDialog, settingsProps));
      });
      await act(async () => {
        await wait(45);
      });
      const tabs = document.body.querySelectorAll<HTMLButtonElement>('.settings-dialog__tab');
      assert('SettingsDialog renders 3 tabs', tabs.length === 3);
      await act(async () => {
        tabs[1]?.click();
      });
      const enteringTabPanel = document.body.querySelector('.settings-tab-panel.is-entering');
      assert('SettingsDialog tab switch starts from .settings-tab-panel.is-entering', Boolean(enteringTabPanel));
      await act(async () => {
        await wait(45);
      });
      assert('SettingsDialog tab switch settles cleanly', Boolean(document.body.querySelector('.settings-tab-panel:not(.is-entering)')));

      await act(async () => {
        r.render(React.createElement(SettingsDialog, { ...settingsProps, open: false }));
      });
      const closingSettings = document.body.querySelector<HTMLElement>('.settings-dialog.is-closing');
      assert('SettingsDialog plays .is-closing exit animation', Boolean(closingSettings));
      closingSettings?.querySelector<HTMLButtonElement>('.settings-dialog__close')?.click();
      assert('SettingsDialog ignores close click while closing', settingsCloseCalls === 0);
      await act(async () => {
        await wait(230);
      });
      assert('SettingsDialog unmounts cleanly after exit animation', !document.body.querySelector('.settings-dialog'));

      // GoToLineDialog + ImageActionMenu exit animations
      await act(async () => {
        r.render(
          React.createElement(GoToLineDialog, {
            open: true,
            defaultValue: '12',
            onCancel: () => {},
            onSubmit: () => {},
          }),
        );
      });
      await act(async () => {
        await wait(45);
      });
      await act(async () => {
        r.render(
          React.createElement(GoToLineDialog, {
            open: false,
            defaultValue: '12',
            onCancel: () => {},
            onSubmit: () => {},
          }),
        );
      });
      assert('GoToLineDialog plays .is-closing exit animation', Boolean(document.body.querySelector('.app-dialog.is-closing')));
      await act(async () => {
        await wait(220);
      });
      assert('GoToLineDialog unmounts after exit animation', !document.body.querySelector('.app-dialog'));

      await act(async () => {
        r.render(
          React.createElement(ImageActionMenu, {
            open: true,
            x: 100,
            y: 100,
            currentPathAvailable: true,
            originalPathAvailable: true,
            onCopyToCurrent: () => {},
            onKeepOriginal: () => {},
            onCopyToOther: () => {},
            onClose: () => {},
          }),
        );
      });
      await act(async () => {
        await wait(45);
      });
      await act(async () => {
        r.render(
          React.createElement(ImageActionMenu, {
            open: false,
            x: 100,
            y: 100,
            currentPathAvailable: true,
            originalPathAvailable: true,
            onCopyToCurrent: () => {},
            onKeepOriginal: () => {},
            onCopyToOther: () => {},
            onClose: () => {},
          }),
        );
      });
      assert('ImageActionMenu plays .is-closing exit animation', Boolean(document.body.querySelector('.image-action-menu.is-closing')));
      await act(async () => {
        await wait(190);
      });
      assert('ImageActionMenu unmounts after exit animation', !document.body.querySelector('.image-action-menu'));

      await act(async () => {
        r.unmount();
      });
      host.remove();
    }

    // -----------------------------------------------------------------------
    // 4. Liquid glass incremental defs & deferred mounting during motion
    // -----------------------------------------------------------------------
    section('liquid glass incremental defs and animation deferral');
    {
      const mockBox = (el: HTMLElement, width: number, height: number) => {
        Object.defineProperty(el, 'offsetWidth', { value: width, configurable: true });
        Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
        el.getBoundingClientRect = () =>
          ({
            left: 16,
            top: 16,
            right: 16 + width,
            bottom: 16 + height,
            width,
            height,
            x: 16,
            y: 16,
            toJSON: () => ({}),
          }) as DOMRect;
      };

      const shell = document.createElement('div');
      const toolbar = document.createElement('header');
      toolbar.className = 'toolbar';
      toolbar.style.borderRadius = '16px';
      mockBox(toolbar, 600, 48);
      shell.appendChild(toolbar);
      document.body.appendChild(shell);

      setLiquidGlassEnabled(true);
      await wait(40);
      const defs = document.querySelector('svg > defs');
      const initialToolbarFilter = defs?.firstElementChild;
      assert('liquid glass creates toolbar filter node', Boolean(initialToolbarFilter));

      // Mount a settings-dialog that reports an active entrance transition
      const overlay = document.createElement('div');
      overlay.className = 'settings-dialog-overlay';
      const dialog = document.createElement('section');
      dialog.className = 'settings-dialog';
      dialog.style.borderRadius = '18px';
      mockBox(dialog, 380, 520);
      let resolveAnim!: () => void;
      const finishedPromise = new Promise<void>((resolve) => {
        resolveAnim = resolve;
      });
      let animRunning = true;
      (dialog as unknown as Record<string, unknown>).getAnimations = () =>
        animRunning
          ? [{ playState: 'running', pending: false, transitionProperty: 'transform', finished: finishedPromise }]
          : [];
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);

      await wait(40);
      assert(
        'liquid glass defers layer mount while animated surface is transitioning',
        !overlay.querySelector('.liquid-glass-layer'),
      );

      // Complete entrance transition -> layer mounts and toolbar filter node is untouched (incremental defs)
      animRunning = false;
      resolveAnim();
      await wait(50);
      assert(
        'liquid glass mounts layer once entrance animation finishes',
        Boolean(overlay.querySelector('.liquid-glass-layer')),
      );
      assert(
        'incremental renderDefs preserves existing toolbar filter DOM node identity',
        defs?.firstElementChild === initialToolbarFilter,
      );

      // Marking dialog .is-closing removes its layer and filter immediately without touching toolbar
      dialog.classList.add('is-closing');
      await wait(40);
      assert(
        'liquid glass removes dialog layer immediately on .is-closing',
        !overlay.querySelector('.liquid-glass-layer'),
      );
      assert(
        'toolbar filter node remains intact after closing dialog',
        defs?.firstElementChild === initialToolbarFilter && defs?.childElementCount === 1,
      );

      setLiquidGlassEnabled(false);
      overlay.remove();
      shell.remove();
    }
  } finally {
    setMockUserAgent(origUA);
  }

  // -------------------------------------------------------------------------
  // 5. CSS architectural & recent bugfix guardrails
  // -------------------------------------------------------------------------
  section('css architectural and recent bugfix guardrails');
  {
    const stylesDir = path.resolve(process.cwd(), 'src/renderer/styles');
    const cssFiles = readdirSync(stylesDir).filter((file) => file.endsWith('.css'));
    const hasMatches: string[] = [];
    for (const file of cssFiles) {
      const content = readFileSync(path.join(stylesDir, file), 'utf8');
      if (/:has\(/.test(content)) {
        hasMatches.push(file);
      }
    }
    assert('zero :has() selectors across all renderer CSS files', hasMatches.length === 0, hasMatches.join(', '));

    const editorCss = readFileSync(path.join(stylesDir, 'editor.css'), 'utf8');
    const mobileCss = readFileSync(path.join(stylesDir, 'mobile.css'), 'utf8');

    assert(
      'desktop scrollbar top spacer uses bare pseudo-element selector',
      /(?:^|\n)\.editor-frame::-webkit-scrollbar-button:vertical:start:decrement\s*\{/.test(editorCss),
    );
    assert(
      'desktop scrollbar bottom spacer uses bare pseudo-element selector',
      /(?:^|\n)\.editor-frame::-webkit-scrollbar-button:vertical:end:increment\s*\{/.test(editorCss),
    );
    assert(
      'editor images stay square (border-radius: 0) to avoid clipping corner details',
      /\.editor-surface img\s*\{[^}]*border-radius:\s*0;/.test(editorCss),
    );
    assert(
      'editor surface wraps long unbreakable tokens/URLs cleanly',
      /\.editor-surface\s*\{[^}]*overflow-wrap:\s*break-word;/.test(editorCss),
    );
    assert(
      'source editor composing rule does not hide highlight when not composing',
      /\.source-editor\[data-composing='true'\]\s+\.source-editor__highlight\s*\{/.test(editorCss),
    );
    assert(
      'mobile search panel row sets min-width: 0 to avoid narrow viewport overflow',
      /:root\[data-mobile-layout='true'\] \.search-panel__row\s*\{[^}]*min-width:\s*0;/.test(mobileCss),
    );
  }

  console.log(`\n${'='.repeat(48)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.error('\nFailures:');
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log('All ui-motion-regression tests passed.');
}

void main();
