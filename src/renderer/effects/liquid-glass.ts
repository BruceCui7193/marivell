/**
 * Shared liquid glass renderer adapted from archisvaze/liquid-glass's SVG
 * displacement approach. Each surface gets a real external backdrop-filter
 * layer inserted before the nearest enclosing liquid-glass surface, so the
 * filter still samples the page behind menus without covering their content.
 */

import { isTouchInteraction } from '../platform';

export interface LiquidGlassConfig {
  glassThickness: number;
  bezelWidth: number;
  refractiveIndex: number;
  scaleRatio: number;
  blurAmount: number;
  specularOpacity: number;
  specularSaturation: number;
  outerShadowBlur: number;
  maxMapSize: number;
}

export const LIQUID_GLASS_CONFIG: LiquidGlassConfig = {
  glassThickness: 96,
  bezelWidth: 34,
  refractiveIndex: 1.62,
  scaleRatio: 1,
  blurAmount: 1.1,
  specularOpacity: 0.48,
  specularSaturation: 1.38,
  outerShadowBlur: 24,
  maxMapSize: 512,
};

export const LIQUID_GLASS_SURFACE_SELECTOR = [
  '.toolbar',
  '.toolbar-menu',
  '.toolbar-submenu',
  '.toolbar-compact-panel',
  '.theme-panel',
  '.context-menu',
  '.image-action-menu',
  '.app-dialog',
  '.settings-dialog',
  '.sidebar',
  '.status-bar',
  '.search-panel',
  '.editor-loading',
  '.code-block-node__toolbar',
  '.math-completion',
  '.app-exporting',
  '.mobile-header',
  '.mobile-latex-bar',
  '.mobile-format-bar',
  '.mobile-more-sheet',
  '.mobile-link-sheet',
  '.mobile-language-sheet',
].join(',');

const LIQUID_GLASS_WIDE_CHROME_SELECTOR = [
  '.toolbar',
  '.status-bar',
  '.sidebar',
  '.mobile-header',
  '.mobile-format-bar',
  '.mobile-latex-bar',
].join(',');

const LIQUID_GLASS_ANIMATED_SURFACE_SELECTOR = [
  '.sidebar',
  '.toolbar-menu',
  '.toolbar-submenu',
  '.toolbar-compact-panel',
  '.theme-panel',
  '.context-menu',
  '.image-action-menu',
  '.app-dialog',
  '.settings-dialog',
  '.search-panel',
  '.math-completion',
  '.mobile-more-sheet',
  '.mobile-link-sheet',
  '.mobile-language-sheet',
].join(',');

const LIQUID_GLASS_READABLE_PANEL_SELECTOR = [
  '.sidebar',
  '.settings-dialog',
  '.app-dialog',
  '.mobile-more-sheet',
  '.mobile-link-sheet',
  '.mobile-language-sheet',
  '.context-menu',
  '.toolbar-menu',
  '.toolbar-submenu',
  '.toolbar-compact-panel',
  '.theme-panel',
  '.image-action-menu',
  '.math-completion',
].join(',');

const LIQUID_GLASS_CONTAINER_SELECTOR = [
  '.code-block-node',
  '.toolbar-submenu-anchor',
].join(',');

const SVG_NS = 'http://www.w3.org/2000/svg';

interface SurfaceRecord {
  element: HTMLElement;
  layer: HTMLDivElement | null;
  observedHost: HTMLElement | null;
  filterId: string;
  filterMarkup: string;
  renderedMarkup: string;
  settleTimer: number | null;
  motionWaitTimer: number | null;
  settled: boolean;
}

interface MapAssets {
  displacement: string;
  scale: number;
}

const state = {
  enabled: false,
  svg: null as SVGSVGElement | null,
  defs: null as SVGDefsElement | null,
  filterNodes: new Map<string, SVGFilterElement>(),
  entries: new Map<HTMLElement, SurfaceRecord>(),
  hostSurfaces: new Map<HTMLElement, Set<HTMLElement>>(),
  mutationObserver: null as MutationObserver | null,
  resizeObserver: null as ResizeObserver | null,
  pending: new Set<HTMLElement>(),
  rafId: 0,
  warmUpTimer: null as number | null,
  nextFilterId: 0,
  profileCache: new Map<string, { profile: Float64Array; maxDisp: number }>(),
  mapCache: new Map<string, MapAssets>(),
};

function surfaceHeight(t: number): number {
  // Smooth convex squircle wall (p = 3.0) produces authentic thick-glass edge lensing
  // that curves strongly near the rim and tapers cleanly to flat interior with zero seam.
  const s = 1 - t;
  return Math.pow(1 - Math.pow(s, 3), 1 / 3);
}

function calculateRefractionProfile(
  glassThickness: number,
  bezelWidth: number,
  ior: number,
  samples: number,
): Float64Array {
  const profile = new Float64Array(samples);
  if (bezelWidth <= 0 || glassThickness <= 0) {
    return profile;
  }

  const eta = 1 / ior;
  for (let i = 0; i < samples; i += 1) {
    const x = i / samples;
    const y = surfaceHeight(x);
    const dx = x < 1 ? 0.0001 : -0.0001;
    const y2 = surfaceHeight(x + dx);
    const deriv = (y2 - y) / dx;
    const mag = Math.sqrt(deriv * deriv + 1);
    const nx = -deriv / mag;
    const ny = -1 / mag;
    const dot = ny;
    const k = 1 - eta * eta * (1 - dot * dot);
    if (k < 0) {
      continue;
    }
    const sq = Math.sqrt(k);
    const refX = -(eta * dot + sq) * nx;
    const refY = eta - (eta * dot + sq) * ny;
    profile[i] = refX * ((y * bezelWidth + glassThickness) / refY);
  }

  return profile;
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function generateDisplacementMap(
  width: number,
  height: number,
  radius: number,
  bezelWidth: number,
  profile: Float64Array,
  maxDisp: number,
): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }

  const image = context.createImageData(width, height);
  const data = image.data;
  const hx = width / 2;
  const hy = height / 2;
  const safeRadius = Math.max(2, Math.min(radius, hx, hy));
  const safeBezel = Math.max(2, Math.min(bezelWidth, Math.min(hx, hy) * 0.92));
  const bx = Math.max(0, hx - safeRadius);
  const by = Math.max(0, hy - safeRadius);
  const profileLength = profile.length;
  const smoothK = Math.max(1.5, safeBezel * 0.22);
  const domeWeight = 0.06;

  for (let y1 = 0; y1 < height; y1 += 1) {
    const dy = y1 + 0.5 - hy;
    const ay = Math.abs(dy);
    const sy = dy >= 0 ? 1 : -1;
    const qy = ay - by;

    for (let x1 = 0; x1 < width; x1 += 1) {
      const dx = x1 + 0.5 - hx;
      const ax = Math.abs(dx);
      const sx = dx >= 0 ? 1 : -1;
      const qx = ax - bx;

      let distFromEdge: number;
      let nx = 0;
      let ny = 0;

      if (qx > 0 || qy > 0) {
        const ox = qx > 0 ? qx : 0;
        const oy = qy > 0 ? qy : 0;
        const outLen = Math.hypot(ox, oy);
        distFromEdge = safeRadius - outLen;
        if (outLen > 1e-4) {
          nx = (sx * ox) / outLen;
          ny = (sy * oy) / outLen;
        }
      } else {
        // Inside the inner rectangle: compute exact edge distance & C1-smooth normal
        // via soft-max weighting between horizontal and vertical edges (no diagonal crease).
        const maxQ = qx > qy ? qx : qy;
        distFromEdge = safeRadius - maxQ;
        const wx = Math.exp((qx - maxQ) / smoothK);
        const wy = Math.exp((qy - maxQ) / smoothK);
        const wLen = Math.hypot(wx, wy) || 1;
        nx = (sx * wx) / wLen;
        ny = (sy * wy) / wLen;
      }

      const index = (y1 * width + x1) * 4;
      if (distFromEdge <= -0.5) {
        data[index] = 128;
        data[index + 1] = 128;
        data[index + 2] = 0;
        data[index + 3] = 255;
        continue;
      }

      const edgeAlpha = distFromEdge < 0.5 ? Math.max(0, distFromEdge + 0.5) : 1;
      let bezelDisp = 0;
      if (distFromEdge < safeBezel) {
        const bezelRatio = Math.max(0, Math.min(1, distFromEdge / safeBezel));
        const bezelIndex = Math.min((bezelRatio * profileLength) | 0, profileLength - 1);
        bezelDisp = (profile[bezelIndex] || 0) / maxDisp;
      }

      // Combine strong peripheral Snell's-law refraction with subtle whole-surface convex dome.
      const domeX = -(dx / Math.max(1, hx)) * domeWeight;
      const domeY = -(dy / Math.max(1, hy)) * domeWeight;
      const dX = Math.max(-1, Math.min(1, (-nx * bezelDisp + domeX) * edgeAlpha));
      const dY = Math.max(-1, Math.min(1, (-ny * bezelDisp + domeY) * edgeAlpha));

      data[index] = clampByte(128 + dX * 127 + 0.5);
      data[index + 1] = clampByte(128 + dY * 127 + 0.5);
      data[index + 2] = 0;
      data[index + 3] = 255;
    }
  }

  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function getSurfaceRadius(element: HTMLElement): number {
  const style = getComputedStyle(element);
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ];
  let maxRadius = 0;
  for (const corner of corners) {
    const value = Number.parseFloat(corner);
    if (Number.isFinite(value)) {
      maxRadius = Math.max(maxRadius, value);
    }
  }
  return maxRadius;
}

function isSurfaceVisible(element: HTMLElement): boolean {
  if (!element.isConnected) {
    return false;
  }
  if (element.matches('.is-closed, .is-hidden, .is-source-hidden, .is-closing, .is-dragging, .is-entering')) {
    return false;
  }
  if (element.closest('.code-block-node--placeholder')) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width >= 12 && rect.height >= 12;
}

function isAnimatedSurface(element: HTMLElement): boolean {
  if (element.matches(LIQUID_GLASS_ANIMATED_SURFACE_SELECTOR)) {
    return true;
  }
  const style = getComputedStyle(element);
  return style.animationName !== 'none';
}

function getNumericZIndex(element: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(element).zIndex);
  return Number.isFinite(value) ? value : 0;
}

function getTopLiquidSurface(element: HTMLElement): HTMLElement {
  let current = element.parentElement;
  while (current && current !== document.body) {
    if (current.matches(LIQUID_GLASS_SURFACE_SELECTOR)) {
      return current;
    }
    current = current.parentElement;
  }
  return element;
}

interface LayerPlacement {
  host: HTMLElement;
  before: Node;
  zIndex: string;
}

function getLayerPlacement(element: HTMLElement): LayerPlacement | null {
  const surface = getTopLiquidSurface(element);
  const host = surface.parentElement;
  if (!host) {
    return null;
  }
  const surfaceZ = getNumericZIndex(surface);
  return {
    host,
    before: surface,
    zIndex: String(Math.max(0, surfaceZ - 1)),
  };
}

function ensureSvg(): void {
  if (state.svg && state.defs) {
    return;
  }

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.position = 'absolute';
  svg.style.overflow = 'hidden';
  const defs = document.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  state.svg = svg;
  state.defs = defs;
}

function removeSvg(): void {
  state.svg?.remove();
  state.svg = null;
  state.defs = null;
  state.filterNodes.clear();
}

function buildFilterMarkup(
  filterId: string,
  width: number,
  height: number,
  assets: MapAssets,
  isReadablePanel: boolean,
  isWideChrome: boolean,
  isSidebar: boolean,
): string {
  const config = LIQUID_GLASS_CONFIG;
  const baseBlur = Math.max(0.2, Math.min(config.blurAmount, 12));
  // Keep all liquid-glass panels optically unified with the crisp top/bottom chrome
  // (low blur so edge refraction stays glassy rather than frosted), relying on subtle
  // center tinting + boosted foreground contrast/halo for small-text legibility.
  const safeBlur = isReadablePanel
    ? Math.max(baseBlur, isSidebar ? 2.0 : 1.65)
    : baseBlur;
  const minSide = Math.min(width, height);
  const safeScale = Math.min(assets.scale, Math.max(14, minSide * 0.46), 54);
  const useChromaticDispersion = !isTouchInteraction() && !isWideChrome && safeScale >= 12;

  if (useChromaticDispersion) {
    const scaleR = (safeScale * 1.07).toFixed(2);
    const scaleG = safeScale.toFixed(2);
    const scaleB = (safeScale * 0.93).toFixed(2);
    return [
      `<filter id="${filterId}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">`,
      `<feGaussianBlur in="SourceGraphic" stdDeviation="${safeBlur}" edgeMode="duplicate" result="blurred_source" />`,
      `<feImage href="${assets.displacement}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" result="disp_map" />`,
      `<feDisplacementMap in="blurred_source" in2="disp_map" scale="${scaleR}" xChannelSelector="R" yChannelSelector="G" result="disp_r" />`,
      `<feColorMatrix in="disp_r" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="ch_r" />`,
      `<feDisplacementMap in="blurred_source" in2="disp_map" scale="${scaleG}" xChannelSelector="R" yChannelSelector="G" result="disp_g" />`,
      `<feColorMatrix in="disp_g" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="ch_g" />`,
      `<feDisplacementMap in="blurred_source" in2="disp_map" scale="${scaleB}" xChannelSelector="R" yChannelSelector="G" result="disp_b" />`,
      `<feColorMatrix in="disp_b" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="ch_b" />`,
      `<feBlend in="ch_r" in2="ch_g" mode="screen" result="ch_rg" />`,
      `<feBlend in="ch_rg" in2="ch_b" mode="screen" result="displaced" />`,
      `<feColorMatrix in="displaced" type="saturate" values="${config.specularSaturation}" />`,
      `</filter>`,
    ].join('');
  }

  return [
    `<filter id="${filterId}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">`,
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${safeBlur}" edgeMode="duplicate" result="blurred_source" />`,
    `<feImage href="${assets.displacement}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" result="disp_map" />`,
    `<feDisplacementMap in="blurred_source" in2="disp_map" scale="${safeScale.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="displaced" />`,
    `<feColorMatrix in="displaced" type="saturate" values="${config.specularSaturation}" />`,
    `</filter>`,
  ].join('');
}

function getCachedRefractionProfile(
  glassThickness: number,
  bezelWidth: number,
  ior: number,
): { profile: Float64Array; maxDisp: number } {
  const key = `${glassThickness}-${bezelWidth.toFixed(1)}-${ior.toFixed(3)}`;
  const cached = state.profileCache.get(key);
  if (cached) {
    return cached;
  }
  const profile = calculateRefractionProfile(glassThickness, bezelWidth, ior, 128);
  let maxDisp = 0;
  for (const value of profile) {
    maxDisp = Math.max(maxDisp, Math.abs(value));
  }
  maxDisp = Math.max(maxDisp, 1);
  if (state.profileCache.size >= 32) {
    const oldest = state.profileCache.keys().next().value as string | undefined;
    if (oldest) {
      state.profileCache.delete(oldest);
    }
  }
  const entry = { profile, maxDisp };
  state.profileCache.set(key, entry);
  return entry;
}

function getMapAssets(
  width: number,
  height: number,
  radius: number,
  bezelWidth: number,
  isWideChrome: boolean,
): MapAssets | null {
  const config = LIQUID_GLASS_CONFIG;
  const isCompactDevice = isTouchInteraction();
  // Displacement maps are smooth low-frequency gradients interpolated by SVG feImage;
  // 192px on touch devices cuts pixel generation + PNG encode work by ~44% with identical optics.
  const compactMaxMapSize = isCompactDevice ? Math.min(config.maxMapSize, 192) : config.maxMapSize;
  const effectiveMaxMapSize = isWideChrome ? Math.min(compactMaxMapSize, 384) : compactMaxMapSize;
  const scaleFactor = Math.min(1, effectiveMaxMapSize / Math.max(width, height));
  const mapWidth = Math.max(8, Math.round(width * scaleFactor));
  const mapHeight = Math.max(8, Math.round(height * scaleFactor));
  const mapRadius = Math.max(2, radius * scaleFactor);
  const mapBezel = Math.max(2, bezelWidth * scaleFactor);
  const cacheKey = `${mapWidth}x${mapHeight}-${mapRadius.toFixed(1)}-${mapBezel.toFixed(1)}-${config.glassThickness}-${config.refractiveIndex}-${config.blurAmount}`;
  const cached = state.mapCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const clampedIor = Math.max(1.05, Math.min(config.refractiveIndex, 2.2));
  const { profile, maxDisp } = getCachedRefractionProfile(config.glassThickness, bezelWidth, clampedIor);
  const displacement = generateDisplacementMap(mapWidth, mapHeight, mapRadius, mapBezel, profile, maxDisp);
  if (!displacement) {
    return null;
  }

  const assets: MapAssets = {
    displacement,
    scale: Math.min(maxDisp * config.scaleRatio, 54),
  };
  if (state.mapCache.size >= 24) {
    const oldestKey = state.mapCache.keys().next().value as string | undefined;
    if (oldestKey) {
      state.mapCache.delete(oldestKey);
    }
  }
  state.mapCache.set(cacheKey, assets);
  return assets;
}

function parseFilterElement(markup: string): SVGFilterElement | null {
  const parserSvg = document.createElementNS(SVG_NS, 'svg');
  parserSvg.innerHTML = markup;
  const filter = parserSvg.firstElementChild;
  return filter instanceof SVGFilterElement ? filter : null;
}

function renderDefs(): void {
  if (!state.defs) {
    return;
  }
  const activeIds = new Set<string>();
  for (const record of state.entries.values()) {
    const { filterId, filterMarkup } = record;
    if (!filterMarkup) {
      const existing = state.filterNodes.get(filterId);
      if (existing) {
        existing.remove();
        state.filterNodes.delete(filterId);
      }
      record.renderedMarkup = '';
      continue;
    }
    activeIds.add(filterId);
    if (record.renderedMarkup === filterMarkup && state.filterNodes.has(filterId)) {
      continue;
    }
    const nextNode = parseFilterElement(filterMarkup);
    if (!nextNode) {
      continue;
    }
    const existing = state.filterNodes.get(filterId);
    if (existing && existing.parentNode === state.defs) {
      state.defs.replaceChild(nextNode, existing);
    } else {
      state.defs.appendChild(nextNode);
    }
    state.filterNodes.set(filterId, nextNode);
    record.renderedMarkup = filterMarkup;
  }

  for (const [filterId, node] of state.filterNodes.entries()) {
    if (!activeIds.has(filterId)) {
      node.remove();
      state.filterNodes.delete(filterId);
    }
  }
}

function getLayoutPosition(element: HTMLElement): { left: number; top: number } {
  const offsetParent = element.offsetParent as HTMLElement | null;
  if (!offsetParent) {
    return { left: element.offsetLeft, top: element.offsetTop };
  }
  const parentRect = offsetParent.getBoundingClientRect();
  return {
    left: element.offsetLeft + parentRect.left,
    top: element.offsetTop + parentRect.top,
  };
}

function createsFixedContainingBlock(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  if (
    style.transform !== 'none' ||
    style.perspective !== 'none' ||
    style.filter !== 'none' ||
    style.backdropFilter !== 'none'
  ) {
    return true;
  }
  const willChange = style.willChange;
  if (
    willChange &&
    willChange !== 'auto' &&
    /\b(transform|perspective|filter|backdrop-filter)\b/.test(willChange)
  ) {
    return true;
  }
  const contain = style.contain;
  if (contain && contain !== 'none' && /\b(layout|paint|strict|content)\b/.test(contain)) {
    return true;
  }
  return false;
}

function getFixedContainingBlockOrigin(host: HTMLElement): { left: number; top: number } {
  let current: HTMLElement | null = host;
  while (current && current !== document.body && current !== document.documentElement) {
    if (createsFixedContainingBlock(current)) {
      const rect = current.getBoundingClientRect();
      return {
        left: rect.left + current.clientLeft,
        top: rect.top + current.clientTop,
      };
    }
    current = current.parentElement;
  }
  return { left: 0, top: 0 };
}

function setObservedHost(record: SurfaceRecord, host: HTMLElement | null): void {
  if (record.observedHost === host) {
    return;
  }
  if (record.observedHost) {
    const previousSet = state.hostSurfaces.get(record.observedHost);
    if (previousSet) {
      previousSet.delete(record.element);
      if (previousSet.size === 0) {
        state.hostSurfaces.delete(record.observedHost);
        if (!state.entries.has(record.observedHost)) {
          state.resizeObserver?.unobserve(record.observedHost);
        }
      }
    }
  }
  record.observedHost = host;
  if (host) {
    let nextSet = state.hostSurfaces.get(host);
    if (!nextSet) {
      nextSet = new Set<HTMLElement>();
      state.hostSurfaces.set(host, nextSet);
      state.resizeObserver?.observe(host);
    }
    nextSet.add(record.element);
  }
}

function syncSurfaceAnimation(element: HTMLElement, layer: HTMLElement): void {
  if (typeof element.getAnimations !== 'function') {
    return;
  }
  const animations = element.getAnimations({ subtree: false });
  for (const animation of animations) {
    if (animation.playState === 'idle' || animation.playState === 'finished') {
      continue;
    }
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect)) {
      continue;
    }

    const layerAnimation = layer.animate(effect.getKeyframes(), {
      delay: effect.getTiming().delay,
      duration: effect.getTiming().duration,
      easing: effect.getTiming().easing,
      endDelay: effect.getTiming().endDelay,
      iterationStart: effect.getTiming().iterationStart,
      iterations: effect.getTiming().iterations,
      direction: effect.getTiming().direction,
      fill: effect.getTiming().fill,
    });
    if (animation.startTime !== null) {
      layerAnimation.startTime = animation.startTime;
    }
  }
}

function getRunningMotionAnimations(element: HTMLElement): Animation[] {
  if (typeof element.getAnimations !== 'function') {
    return [];
  }
  return element.getAnimations({ subtree: false }).filter((animation) => {
    if (animation.playState !== 'running' && !animation.pending) {
      return false;
    }
    const transitionProp = (animation as CSSTransition).transitionProperty;
    if (transitionProp) {
      return transitionProp === 'transform' || transitionProp === 'opacity';
    }
    return true;
  });
}

function clearMotionWaitTimer(record: SurfaceRecord): void {
  if (record.motionWaitTimer !== null) {
    window.clearTimeout(record.motionWaitTimer);
    record.motionWaitTimer = null;
  }
}

function deferSurfaceUntilMotionSettled(record: SurfaceRecord, animations: Animation[]): void {
  if (record.motionWaitTimer !== null) {
    return;
  }
  let finished = false;
  const resume = () => {
    if (finished) {
      return;
    }
    finished = true;
    clearMotionWaitTimer(record);
    if (state.enabled && state.entries.has(record.element) && isSurfaceVisible(record.element)) {
      schedule(record.element);
    }
  };
  record.motionWaitTimer = window.setTimeout(resume, 280);
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(resume);
}

function updateSurface(element: HTMLElement): void {
  const record = state.entries.get(element);
  if (!record) {
    return;
  }
  if (!isSurfaceVisible(element)) {
    record.settled = false;
    record.filterMarkup = '';
    clearMotionWaitTimer(record);
    setObservedHost(record, null);
    record.layer?.remove();
    record.layer = null;
    return;
  }

  // Never block entrance/slide animations with synchronous displacement-map PNG
  // generation or first-time SVG filter shader compilation on the opening frame.
  // Once the entrance motion settles, mount and smoothly fade in the refraction layer.
  if ((!record.layer || !record.layer.isConnected) && isAnimatedSurface(element)) {
    const runningMotion = getRunningMotionAnimations(element);
    if (runningMotion.length > 0) {
      deferSurfaceUntilMotionSettled(record, runningMotion);
      return;
    }
  }
  clearMotionWaitTimer(record);

  const rect = element.getBoundingClientRect();
  const surfaceStyle = getComputedStyle(element);
  const width = element.offsetWidth || Math.round(rect.width);
  const height = element.offsetHeight || Math.round(rect.height);
  const radius = Math.max(4, getSurfaceRadius(element));
  const bezelWidth = Math.min(LIQUID_GLASS_CONFIG.bezelWidth, Math.min(width, height) * 0.45);
  if (width < 12 || height < 12 || bezelWidth <= 1) {
    return;
  }

  const isWideChrome = element.matches(LIQUID_GLASS_WIDE_CHROME_SELECTOR);
  const assets = getMapAssets(width, height, radius, bezelWidth, isWideChrome);
  if (!assets) {
    return;
  }

  const placement = getLayerPlacement(element);
  if (!placement) {
    return;
  }

  record.filterMarkup = buildFilterMarkup(
    record.filterId,
    width,
    height,
    assets,
    element.matches(LIQUID_GLASS_READABLE_PANEL_SELECTOR),
    isWideChrome,
    element.matches('.sidebar'),
  );
  let layer = record.layer;
  let newlyCreated = false;
  if (!layer || !layer.isConnected) {
    layer = document.createElement('div');
    layer.className = 'liquid-glass-layer';
    layer.style.pointerEvents = 'none';
    layer.style.transformOrigin = surfaceStyle.transformOrigin;
    record.layer = layer;
    newlyCreated = true;
    syncSurfaceAnimation(element, layer);
  }
  if (layer.parentElement !== placement.host) {
    placement.host.insertBefore(layer, placement.before);
  }
  const filter = `url("#${record.filterId}")`;
  const useAbsoluteInHost =
    surfaceStyle.position === 'absolute' && placement.host === element.offsetParent;
  if (useAbsoluteInHost) {
    setObservedHost(record, placement.host);
    layer.style.position = 'absolute';
    const useRightBottom =
      element.matches('.code-block-node__toolbar') &&
      surfaceStyle.right !== 'auto' &&
      surfaceStyle.bottom !== 'auto';
    const useBottomDocked =
      !useRightBottom &&
      surfaceStyle.bottom !== 'auto' &&
      surfaceStyle.top === 'auto';
    if (useRightBottom) {
      layer.style.left = 'auto';
      layer.style.top = 'auto';
      layer.style.right = surfaceStyle.right;
      layer.style.bottom = surfaceStyle.bottom;
    } else if (useBottomDocked) {
      layer.style.left = `${element.offsetLeft}px`;
      layer.style.top = 'auto';
      layer.style.right = 'auto';
      layer.style.bottom = surfaceStyle.bottom;
    } else {
      layer.style.left = `${element.offsetLeft}px`;
      layer.style.top = `${element.offsetTop}px`;
      layer.style.right = 'auto';
      layer.style.bottom = 'auto';
    }
  } else {
    setObservedHost(record, null);
    const layoutPosition = getLayoutPosition(element);
    const fixedOrigin = getFixedContainingBlockOrigin(placement.host);
    layer.style.position = 'fixed';
    layer.style.left = `${layoutPosition.left - fixedOrigin.left}px`;
    layer.style.top = `${layoutPosition.top - fixedOrigin.top}px`;
    layer.style.right = 'auto';
    layer.style.bottom = 'auto';
  }
  layer.style.width = `${width}px`;
  layer.style.height = `${height}px`;
  layer.style.borderRadius = surfaceStyle.borderRadius;
  layer.style.transformOrigin = surfaceStyle.transformOrigin;
  layer.style.zIndex = placement.zIndex;
  layer.style.backgroundImage = 'none';
  layer.style.backgroundColor = 'transparent';
  layer.style.mixBlendMode = 'normal';
  layer.style.backdropFilter = filter;
  layer.style.setProperty('-webkit-backdrop-filter', filter);
  if (newlyCreated && isAnimatedSurface(element)) {
    layer.style.transition = 'opacity 110ms ease';
    layer.style.opacity = '0';
    const targetLayer = layer;
    window.requestAnimationFrame(() => {
      if (targetLayer.isConnected) {
        targetLayer.style.opacity = '1';
      }
    });
  } else {
    layer.style.opacity = '1';
  }
}

function clearSettleTimer(record: SurfaceRecord): void {
  if (record.settleTimer !== null) {
    window.clearTimeout(record.settleTimer);
    record.settleTimer = null;
  }
}

function flushPending(): void {
  state.rafId = 0;
  const pending = Array.from(state.pending);
  state.pending.clear();
  for (const element of pending) {
    updateSurface(element);
  }
  renderDefs();
}

function schedule(element: HTMLElement): void {
  if (!state.enabled) {
    return;
  }
  state.pending.add(element);
  if (state.rafId === 0) {
    state.rafId = window.requestAnimationFrame(flushPending);
  }
}

function registerSurface(element: HTMLElement): void {
  if (state.entries.has(element)) {
    const existing = state.entries.get(element);
    if (existing) {
      clearSettleTimer(existing);
      if (!isSurfaceVisible(element)) {
        existing.settled = false;
        existing.filterMarkup = '';
        clearMotionWaitTimer(existing);
        setObservedHost(existing, null);
        existing.layer?.remove();
        existing.layer = null;
        state.pending.delete(element);
        return;
      }
      existing.settleTimer = window.setTimeout(() => {
        existing.settleTimer = null;
        existing.settled = true;
        schedule(existing.element);
      }, 420);
    }
    schedule(element);
    return;
  }
  if (!isSurfaceVisible(element)) {
    return;
  }

  const record: SurfaceRecord = {
    element,
    layer: null,
    observedHost: null,
    filterId: `liquid-glass-${state.nextFilterId += 1}`,
    filterMarkup: '',
    renderedMarkup: '',
    settleTimer: null,
    motionWaitTimer: null,
    settled: false,
  };
  state.entries.set(element, record);
  element.dataset.liquidGlass = 'true';
  state.resizeObserver?.observe(element);
  schedule(element);
  record.settleTimer = window.setTimeout(() => {
    record.settleTimer = null;
    record.settled = true;
    schedule(record.element);
  }, 420);
}

function unregisterSurface(element: HTMLElement): void {
  const record = state.entries.get(element);
  if (!record) {
    return;
  }
  clearSettleTimer(record);
  clearMotionWaitTimer(record);
  setObservedHost(record, null);
  record.layer?.remove();
  delete element.dataset.liquidGlass;
  state.entries.delete(element);
  state.pending.delete(element);
  const existingFilter = state.filterNodes.get(record.filterId);
  if (existingFilter) {
    existingFilter.remove();
    state.filterNodes.delete(record.filterId);
  }
  if (!state.hostSurfaces.has(element)) {
    state.resizeObserver?.unobserve(element);
  }
}

function reconcileSurfaces(): void {
  if (!state.enabled) {
    return;
  }

  const elements = Array.from(document.querySelectorAll<HTMLElement>(LIQUID_GLASS_SURFACE_SELECTOR));
  const connected = new Set(elements);
  for (const [element] of state.entries) {
    if (!connected.has(element) || !element.isConnected) {
      unregisterSurface(element);
    }
  }
  for (const element of elements) {
    registerSurface(element);
  }
  renderDefs();
}

function mutationNeedsReconcile(records: MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type === 'attributes' && record.target instanceof HTMLElement) {
      if (
        record.target.matches(LIQUID_GLASS_SURFACE_SELECTOR) ||
        record.target.matches(LIQUID_GLASS_CONTAINER_SELECTOR)
      ) {
        return true;
      }
      if (
        record.attributeName === 'class' &&
        record.target.matches('.math-inline-node, .math-block-node, .katex')
      ) {
        continue;
      }
      if (record.target.closest('.editor-surface, .ProseMirror')) {
        continue;
      }
    }
    if (record.type !== 'childList') {
      continue;
    }
    for (const node of [...record.addedNodes, ...record.removedNodes]) {
      if (!(node instanceof Element)) {
        continue;
      }
      if (
        node.matches(
          'span, math, path, line, .katex, .math-node-preview, .math-inline-node, .math-block-node',
        )
      ) {
        continue;
      }
      if (node.matches(LIQUID_GLASS_SURFACE_SELECTOR) || node.querySelector(LIQUID_GLASS_SURFACE_SELECTOR)) {
        return true;
      }
    }
  }
  return false;
}

function scheduleAllSurfaces(): void {
  for (const element of state.entries.keys()) {
    schedule(element);
  }
}

function startObservers(): void {
  if (state.mutationObserver || !document.body) {
    return;
  }

  window.addEventListener('resize', scheduleAllSurfaces);
  window.addEventListener('marivell:keyboard-change', scheduleAllSurfaces);
  window.visualViewport?.addEventListener('resize', scheduleAllSurfaces);

  state.mutationObserver = new MutationObserver((records) => {
    if (mutationNeedsReconcile(records)) {
      reconcileSurfaces();
    }
  });
  state.mutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'aria-hidden', 'style'],
  });

  state.resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLElement)) {
        continue;
      }
      if (state.entries.has(entry.target)) {
        schedule(entry.target);
      }
      const hosted = state.hostSurfaces.get(entry.target);
      if (hosted) {
        for (const surface of hosted) {
          schedule(surface);
        }
      }
    }
  });
  for (const element of state.entries.keys()) {
    state.resizeObserver.observe(element);
  }
  for (const host of state.hostSurfaces.keys()) {
    state.resizeObserver.observe(host);
  }
}

function stopObservers(): void {
  window.removeEventListener('resize', scheduleAllSurfaces);
  window.removeEventListener('marivell:keyboard-change', scheduleAllSurfaces);
  window.visualViewport?.removeEventListener('resize', scheduleAllSurfaces);
  state.mutationObserver?.disconnect();
  state.mutationObserver = null;
  state.resizeObserver?.disconnect();
  state.resizeObserver = null;
}

function syncLiquidGlassVariables(enabled: boolean): void {
  const style = document.documentElement.style;
  if (!enabled) {
    style.removeProperty('--liquid-glass-outer-blur');
    style.removeProperty('--liquid-glass-specular');
    return;
  }
  const config = LIQUID_GLASS_CONFIG;
  style.setProperty('--liquid-glass-outer-blur', `${config.outerShadowBlur}px`);
  style.setProperty(
    '--liquid-glass-specular',
    String(Math.max(0, Math.min(1, config.specularOpacity))),
  );
}

function clearWarmUpTimer(): void {
  if (state.warmUpTimer !== null) {
    window.clearTimeout(state.warmUpTimer);
    state.warmUpTimer = null;
  }
}

function scheduleWarmUp(): void {
  clearWarmUpTimer();
  if (!state.enabled || typeof window === 'undefined') {
    return;
  }
  state.warmUpTimer = window.setTimeout(() => {
    state.warmUpTimer = null;
    if (!state.enabled) {
      return;
    }
    const runWarmUp = () => {
      if (!state.enabled) {
        return;
      }
      const config = LIQUID_GLASS_CONFIG;
      const clampedIor = Math.max(1.05, Math.min(config.refractiveIndex, 2.2));
      getCachedRefractionProfile(config.glassThickness, config.bezelWidth, clampedIor);
      // Pre-warm common dialog/panel displacement map during post-boot idle time so
      // opening Settings or sheets for the first time never stalls the main thread.
      const vw = Math.max(320, Math.round(window.innerWidth));
      const vh = Math.max(480, Math.round(window.innerHeight));
      const dialogW = isTouchInteraction() ? Math.max(240, vw - 24) : Math.min(760, vw - 32);
      const dialogH = isTouchInteraction()
        ? Math.min(Math.round(vh * 0.84), vh - 24)
        : Math.min(620, vh - 48);
      const bezel = Math.min(config.bezelWidth, Math.min(dialogW, dialogH) * 0.45);
      getMapAssets(dialogW, dialogH, 18, bezel, false);
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof idle === 'function') {
      idle(runWarmUp, { timeout: 1200 });
    } else {
      runWarmUp();
    }
  }, 500);
}

export function applyLiquidGlassConfig(partial: Partial<LiquidGlassConfig>): void {
  Object.assign(LIQUID_GLASS_CONFIG, partial);
  state.profileCache.clear();
  state.mapCache.clear();
  syncLiquidGlassVariables(state.enabled);
  if (state.enabled) {
    for (const element of state.entries.keys()) {
      schedule(element);
    }
  }
}

export function setLiquidGlassEnabled(enabled: boolean): void {
  if (enabled === state.enabled) {
    return;
  }

  state.enabled = enabled;
  if (!enabled) {
    clearWarmUpTimer();
    stopObservers();
    if (state.rafId !== 0) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    for (const element of Array.from(state.entries.keys())) {
      unregisterSurface(element);
    }
    state.hostSurfaces.clear();
    state.pending.clear();
    state.profileCache.clear();
    state.mapCache.clear();
    syncLiquidGlassVariables(false);
    removeSvg();
    return;
  }

  syncLiquidGlassVariables(true);
  ensureSvg();
  reconcileSurfaces();
  startObservers();
  scheduleWarmUp();
}
