import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronBin = path.join(projectRoot, 'node_modules/.bin/electron');
const electronViteBin = path.join(projectRoot, 'node_modules/.bin/electron-vite');

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
    return;
  }
  failed += 1;
  failures.push(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function buildRenderer(outDir: string): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true });
  await execFileAsync(
    electronViteBin,
    ['build', '--outDir', outDir, '--logLevel', 'warn'],
    { cwd: projectRoot, env: { ...process.env } },
  );
  const nodeModules = path.join(outDir, 'node_modules');
  if (!fs.existsSync(nodeModules)) {
    fs.symlinkSync(path.join(projectRoot, 'node_modules'), nodeModules, 'dir');
  }
}

async function connectToElectron(port: number, timeoutMs = 30_000): Promise<Browser> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      lastError = error;
      await wait(250);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('failed to connect to Electron');
}

interface ElectronHandle {
  child: ReturnType<typeof spawn>;
  browser: Browser;
  page: Page;
}

async function launchElectron(
  outDir: string,
  filePath: string,
  port: number,
  profile: string,
): Promise<ElectronHandle> {
  const child = spawn(
    electronBin,
    [
      path.join(outDir, 'main', 'index.js'),
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      filePath,
    ],
    {
      cwd: projectRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    },
  );
  const browser = await connectToElectron(port);
  const page = browser.contexts()[0]?.pages()[0];
  if (!page) {
    throw new Error('Electron page was not created');
  }
  await page.waitForLoadState('domcontentloaded');
  return { child, browser, page };
}

async function closeElectron(handle: ElectronHandle | null): Promise<void> {
  if (!handle) {
    return;
  }
  if (process.platform !== 'win32' && handle.child.pid) {
    try {
      process.kill(-handle.child.pid, 'SIGKILL');
    } catch {
      // Process group may already be gone.
    }
  }
  handle.child.kill('SIGKILL');
  await handle.browser.close().catch(() => {});
}

async function waitForEditorReady(page: Page, expectedSnippet: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const ready = await page.evaluate((snippet) => {
        const frame = document.querySelector<HTMLElement>('.editor-frame');
        const surface = document.querySelector<HTMLElement>('.editor-surface');
        return Boolean(
          frame &&
            surface &&
            !document.querySelector('.editor-loading') &&
            surface.textContent?.includes(snippet),
        );
      }, expectedSnippet);
      if (ready) {
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))),
        );
        return;
      }
    } catch {
      // Context may be reloading.
    }
    await wait(60);
  }
  throw new Error(`Editor did not become ready with snippet: ${expectedSnippet}`);
}

async function enableLiquidGlass(page: Page, expectedSnippet: string): Promise<void> {
  await page.evaluate(() => {
    window.localStorage.setItem('markdown-editor-glass-effect', 'liquid');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForEditorReady(page, expectedSnippet);
  await wait(600);
}

interface ToolbarProbe {
  index: number;
  isPlaceholder: boolean;
  toolbarVisible: boolean;
  layerCount: number;
  layerPosition: string | null;
  dx: number | null;
  dy: number | null;
  dw: number | null;
  dh: number | null;
}

interface GlassProbe {
  glassEffect: string;
  scrollTop: number;
  orphanLayersInEditor: number;
  toolbars: ToolbarProbe[];
  chromeMisaligned: Array<{ sel: string; dx: number; dy: number }>;
}

async function probeGlass(page: Page): Promise<GlassProbe> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.editor-frame');
    const blocks = Array.from(document.querySelectorAll<HTMLElement>('.code-block-node'));
    const toolbars: ToolbarProbe[] = blocks.map((block, index) => {
      const tb = block.querySelector<HTMLElement>('.code-block-node__toolbar');
      const layers = Array.from(block.querySelectorAll<HTMLElement>('.liquid-glass-layer'));
      const layer = layers[0] ?? null;
      const tbRect = tb?.getBoundingClientRect() ?? null;
      const layerRect = layer?.getBoundingClientRect() ?? null;
      const toolbarVisible = Boolean(tbRect && tbRect.width >= 12 && tbRect.height >= 12);
      return {
        index,
        isPlaceholder: block.classList.contains('code-block-node--placeholder'),
        toolbarVisible,
        layerCount: layers.length,
        layerPosition: layer ? layer.style.position : null,
        dx: tbRect && layerRect ? +(layerRect.left - tbRect.left).toFixed(2) : null,
        dy: tbRect && layerRect ? +(layerRect.top - tbRect.top).toFixed(2) : null,
        dw: tbRect && layerRect ? +(layerRect.width - tbRect.width).toFixed(2) : null,
        dh: tbRect && layerRect ? +(layerRect.height - tbRect.height).toFixed(2) : null,
      };
    });

    const editorHost = document.querySelector<HTMLElement>('.editor-host');
    const hostLayers = editorHost ? Array.from(editorHost.querySelectorAll<HTMLElement>('.liquid-glass-layer')) : [];
    const orphanLayersInEditor = hostLayers.filter((layer) => {
      const next = layer.nextElementSibling;
      return !(next instanceof HTMLElement && next.matches('.code-block-node__toolbar'));
    }).length;

    const chromeMisaligned: Array<{ sel: string; dx: number; dy: number }> = [];
    for (const sel of ['.toolbar', '.status-bar']) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const prev = el.previousElementSibling;
      if (!(prev instanceof HTMLElement && prev.classList.contains('liquid-glass-layer'))) continue;
      const r = el.getBoundingClientRect();
      const lr = prev.getBoundingClientRect();
      const dx = +(lr.left - r.left).toFixed(2);
      const dy = +(lr.top - r.top).toFixed(2);
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        chromeMisaligned.push({ sel, dx, dy });
      }
    }

    return {
      glassEffect: document.documentElement.dataset.glassEffect ?? '',
      scrollTop: frame?.scrollTop ?? -1,
      orphanLayersInEditor,
      toolbars,
      chromeMisaligned,
    };
  });
}

function assertAligned(label: string, probe: GlassProbe): void {
  assert(`${label}: liquid glass is active`, probe.glassEffect === 'liquid', JSON.stringify(probe));
  assert(`${label}: no orphan glass layers in editor`, probe.orphanLayersInEditor === 0, JSON.stringify(probe));
  assert(`${label}: chrome glass layers stay aligned`, probe.chromeMisaligned.length === 0, JSON.stringify(probe.chromeMisaligned));

  for (const tb of probe.toolbars) {
    if (tb.isPlaceholder || !tb.toolbarVisible) {
      assert(
        `${label}: placeholder/hidden code block #${tb.index} has no glass layer`,
        tb.layerCount === 0,
        JSON.stringify(tb),
      );
    } else {
      const aligned =
        tb.layerCount === 1 &&
        tb.layerPosition === 'absolute' &&
        tb.dx !== null &&
        tb.dy !== null &&
        Math.abs(tb.dx) <= 2 &&
        Math.abs(tb.dy) <= 2 &&
        tb.dw !== null &&
        tb.dh !== null &&
        Math.abs(tb.dw) <= 2 &&
        Math.abs(tb.dh) <= 2;
      assert(
        `${label}: active code block #${tb.index} glass layer aligns with toolbar`,
        aligned,
        JSON.stringify(tb),
      );
    }
  }
}

async function main(): Promise<void> {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marivell-glass-out-'));
  const longMdPath = path.join(os.tmpdir(), `marivell-glass-long-${Date.now()}.md`);
  const filler = Array.from({ length: 65 }, (_, i) => `Paragraph ${i + 1}: filler text to push code blocks across pages.`).join('\n\n');
  fs.writeFileSync(
    longMdPath,
    `# Top Section\n\n\`\`\`ts\nconst topBlock = 1;\n\`\`\`\n\n${filler}\n\n# Bottom Section\n\n\`\`\`python\nbottom_block = 2\n\`\`\`\n`,
    'utf8',
  );

  try {
    console.log('\n## Building app for code-block liquid-glass E2E');
    await buildRenderer(outDir);

    // 1. code-blocks.md
    console.log('\n## code-blocks.md');
    {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'marivell-glass-p1-'));
      let handle: ElectronHandle | null = null;
      try {
        handle = await launchElectron(
          outDir,
          path.join(projectRoot, 'tests/fixtures/markdown/code-blocks.md'),
          9351,
          profile,
        );
        await waitForEditorReady(handle.page, 'Mermaid:');
        await enableLiquidGlass(handle.page, 'Mermaid:');

        assertAligned('code-blocks initial top', await probeGlass(handle.page));

        await handle.page.evaluate(() => {
          const frame = document.querySelector<HTMLElement>('.editor-frame');
          if (frame) frame.scrollTop = frame.scrollHeight;
        });
        await wait(500);
        assertAligned('code-blocks scrolled bottom', await probeGlass(handle.page));

        // Toggle sidebar closed (matching user screenshots) and verify alignment
        const sidebarBtn = handle.page.locator('.toolbar-button[aria-pressed="true"]').first();
        if (await sidebarBtn.count()) {
          await sidebarBtn.click();
          await wait(500);
          assertAligned('code-blocks sidebar toggled', await probeGlass(handle.page));
        }
      } finally {
        await closeElectron(handle);
        fs.rmSync(profile, { recursive: true, force: true });
      }
    }

    // 2. basic.md
    console.log('\n## basic.md');
    {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'marivell-glass-p2-'));
      let handle: ElectronHandle | null = null;
      try {
        handle = await launchElectron(
          outDir,
          path.join(projectRoot, 'tests/fixtures/markdown/basic.md'),
          9352,
          profile,
        );
        await waitForEditorReady(handle.page, 'const answer = 42;');
        await enableLiquidGlass(handle.page, 'const answer = 42;');

        assertAligned('basic initial top', await probeGlass(handle.page));

        await handle.page.evaluate(() => {
          const frame = document.querySelector<HTMLElement>('.editor-frame');
          if (frame) frame.scrollTop = frame.scrollHeight;
        });
        await wait(500);
        assertAligned('basic scrolled bottom', await probeGlass(handle.page));

        // Edit code block to grow its height and verify toolbar glass tracks it
        const pre = handle.page.locator('.code-block-node__pre').first();
        await pre.click();
        await handle.page.keyboard.press('End');
        await handle.page.keyboard.press('Enter');
        await handle.page.keyboard.press('Enter');
        await handle.page.keyboard.type('console.log(answer);');
        await wait(300);
        assertAligned('basic after growing code block height', await probeGlass(handle.page));
      } finally {
        await closeElectron(handle);
        fs.rmSync(profile, { recursive: true, force: true });
      }
    }

    // 3. Long document with virtualized placeholder <-> active code blocks
    console.log('\n## long document placeholder activation/deactivation');
    {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'marivell-glass-p3-'));
      let handle: ElectronHandle | null = null;
      try {
        handle = await launchElectron(outDir, longMdPath, 9353, profile);
        await waitForEditorReady(handle.page, 'Top Section');
        await enableLiquidGlass(handle.page, 'Top Section');

        const topProbe = await probeGlass(handle.page);
        assertAligned('long doc top', topProbe);
        assert(
          'long doc top: top code block is active',
          topProbe.toolbars.length === 2 && !topProbe.toolbars[0]!.isPlaceholder,
          JSON.stringify(topProbe.toolbars),
        );

        await handle.page.evaluate(() => {
          const frame = document.querySelector<HTMLElement>('.editor-frame');
          if (frame) frame.scrollTop = frame.scrollHeight;
        });
        await wait(800);
        const bottomProbe = await probeGlass(handle.page);
        assertAligned('long doc bottom', bottomProbe);
        assert(
          'long doc bottom: bottom code block activated with aligned glass',
          bottomProbe.toolbars.length === 2 &&
            !bottomProbe.toolbars[1]!.isPlaceholder &&
            bottomProbe.toolbars[1]!.layerCount === 1,
          JSON.stringify(bottomProbe.toolbars),
        );

        await handle.page.evaluate(() => {
          const frame = document.querySelector<HTMLElement>('.editor-frame');
          if (frame) frame.scrollTop = 0;
        });
        await wait(800);
        assertAligned('long doc back to top', await probeGlass(handle.page));
      } finally {
        await closeElectron(handle);
        fs.rmSync(profile, { recursive: true, force: true });
      }
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(longMdPath, { force: true });
  }

  console.log('\n================================================');
  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
