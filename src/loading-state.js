import escapeHtml from 'escape-html';
import {
  SLAT_GRID,
  sgSmoothstep,
  drawSlatRoundRect,
  fillEasedVignette,
  computeSlatWave,
} from './slats.js';

/* ─────────────────────────────────────────────────────────
 * Solid Glass × Micro Slats LoadingState
 *
 * Unified Micro Slats engine shared across:
 *   1. Global full-screen loading overlay (`createGlobalLoader`)
 *   2. Embedded in-component loaders (`syncEmbeddedLoader`)
 *   3. Theme drawer interactive preview strips (`mountLoadingEffectPreviews`)
 *
 * Effects:
 *   drive     — 5-slat chevron wavefront sweeping left → right (cubic-bezier)
 *   blade     — angled Solid Glass light-blade refraction sweep (cubic-bezier)
 *   radar     — ping-pong telemetry scanner sweep (cubic-bezier S-curve)
 *   ripple    — radial heartbeat rings expanding outward (cubic-bezier)
 *   chart     — Network & Traffic inspired monochrome rising slat bars
 *   telemetry — Load History inspired dual-hue (CPU/RAM) rolling slat hills
 * ───────────────────────────────────────────────────────── */

const SWEEP_WIDTH_COLS = 5;
const SLAT_ROUNDNESS = 0.25;
const GLOBAL_SHOW_DELAY_MS = 120;
const GLOBAL_MIN_DWELL_MS = 420;
const STAGE_LABEL_QUIET_MS = 160;

// Exact cubic-bezier(x1, y1, x2, y2) timing function solver (Newton-Raphson + bisection fallback).
function createCubicBezier(x1, y1, x2, y2) {
  const sampleX = (u) => ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleY = (u) => ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
  const slopeX = (u) => (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;

  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 6; i++) {
      const dx = sampleX(u) - t;
      if (Math.abs(dx) < 1e-6) return sampleY(u);
      const d = slopeX(u);
      if (Math.abs(d) < 1e-6) break;
      u -= dx / d;
    }
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 12; i++) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
    return sampleY(u);
  };
}

function invertEasing(easeFn, targetY) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) * 0.5;
    if (easeFn(mid) < targetY) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

const EASE_DRIVE = createCubicBezier(0.38, 0.0, 0.22, 1.0);
const EASE_BLADE = createCubicBezier(0.34, 0.0, 0.20, 1.0);
const EASE_RADAR = createCubicBezier(0.45, 0.0, 0.55, 1.0);
const EASE_RIPPLE = createCubicBezier(0.36, 0.0, 0.22, 1.0);

// Semantic CPU / RAM Micro Slats palette synced 1:1 with detail Load History chart.
const TELEMETRY_PALETTE = {
  dark: {
    cpu: { base: [150, 196, 236], glint: [176, 218, 252], rim: 'rgba(218, 240, 255, 0.52)' },
    ram: { base: [99, 186, 137], glint: [126, 210, 162], rim: 'rgba(186, 242, 210, 0.52)' },
  },
  light: {
    cpu: { base: [68, 118, 164], glint: [44, 90, 134], rim: 'rgba(255, 255, 255, 0.52)' },
    ram: { base: [86, 168, 121], glint: [64, 146, 100], rim: 'rgba(255, 255, 255, 0.52)' },
  },
};

export const SWEEP_EFFECTS = ['drive', 'blade', 'radar', 'ripple', 'chart', 'telemetry'];

export const EFFECT_META = {
  drive: { periodMs: 1650, midPhase: invertEasing(EASE_DRIVE, 0.48), isChart: false, zh: '人字波前扫光', en: 'Chevron Drive Sweep' },
  blade: { periodMs: 1550, midPhase: invertEasing(EASE_BLADE, 0.48), isChart: false, zh: '斜切光刃扫光', en: 'Diagonal Glass Blade' },
  radar: { periodMs: 2250, midPhase: 0.25, isChart: false, zh: '往返探测扫光', en: 'Ping-Pong Scanner' },
  ripple: { periodMs: 1850, midPhase: invertEasing(EASE_RIPPLE, 0.24), isChart: false, zh: '节点涟漪扫光', en: 'Radial Node Ripple' },
  chart: { periodMs: 1900, midSec: 1.45, isChart: true, zh: '流量柱状波', en: 'Traffic Bar Stream' },
  telemetry: { periodMs: 1900, midSec: 1.45, isChart: true, zh: '双轨负载波', en: 'Dual Load Waveform' },
};

// Track live effect metadata only (native in-component loaders animate directly on their own canvases/DOM).
export function normalizeEffect(effect) {
  const key = String(effect || 'drive').toLowerCase();
  return SWEEP_EFFECTS.includes(key) ? key : 'drive';
}

export function formatElapsed(deciseconds) {
  const total = Math.max(0, deciseconds) / 10;
  if (total < 60) return `${total.toFixed(1)}s`;
  const mins = Math.floor(total / 60);
  const secs = (total % 60).toFixed(1);
  return `${mins}m ${secs}s`;
}

export function renderLoadingStateMarkup({
  effect = 'drive',
  label = 'Loading',
  elapsed = '0.0s',
  surface = 'popover',
  size = 'md',
  showElapsed = true,
} = {}) {
  const key = normalizeEffect(effect);
  const isEmbedded = surface === 'embedded';
  const surfaceClass = isEmbedded
    ? `sg-loading-embedded bg-popover ${size === 'sm' ? 'sg-loading-embedded-sm' : 'rounded-lg'}`
    : 'sg-loading-card bg-popover rounded-lg';
  const elapsedHtml = showElapsed
    ? `<span class="sg-loading-elapsed mono-num">${escapeHtml(elapsed)}</span>`
    : '';
  return `
    <div data-slot="loading-state" data-effect="${key}" data-size="${size}" role="status" aria-live="polite" aria-atomic="true" class="${surfaceClass}">
      <canvas class="sg-loading-canvas" aria-hidden="true"></canvas>
      <span class="sg-loading-label">${escapeHtml(label)}</span>
      ${elapsedHtml}
    </div>
  `.trim();
}

// Probe discrete `display` transition support (Firefox parses allow-discrete
// without transitioning `display`, bug 1882408).
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

// Exact 5-slat-wide asymmetric pulse: 1-slat sharp leading edge, 1-slat bright crest, 3-slat eased tail.
function fiveSlatPulse(distBehindHead, width = SWEEP_WIDTH_COLS) {
  if (distBehindHead <= 0 || distBehindHead >= width) return 0;
  const lead = Math.min(1.0, width * 0.22);
  const crestEnd = Math.min(2.0, width * 0.4);
  if (distBehindHead < lead) return sgSmoothstep(0, lead, distBehindHead);
  if (distBehindHead < crestEnd) return 1;
  return 1 - sgSmoothstep(crestEnd, width, distBehindHead);
}

// Symmetric pulse for bidirectional scanner.
function symmetricPulse(dist, halfWidth) {
  const ad = Math.abs(dist);
  if (ad >= halfWidth) return 0;
  return 1 - sgSmoothstep(0, halfWidth, ad);
}

function buildSlatLayout(W, H, { rippleOriginRatio = null, compact = false } = {}) {
  // Unified square finer Micro Slats synced 1:1 with Network & Traffic.
  const slatW = compact ? 4.8 : 5.5;
  const slatH = compact ? 4.8 : 5.5;
  const gapX = compact ? 2.2 : 2.5;
  const gapY = compact ? 1.6 : 1.8;
  const pitchX = slatW + gapX;
  const pitchY = slatH + gapY;

  const cols = Math.max(10, Math.ceil((W + gapX) / pitchX) + 1);
  const rows = Math.max(4, Math.ceil((H + gapY) / pitchY) + 1);
  const totalGridW = cols * pitchX - gapX;
  const totalGridH = rows * pitchY - gapY;
  const originX = (W - totalGridW) * 0.5;
  const originY = (H - totalGridH) * 0.5;

  const midR = (rows - 1) * 0.5;
  const rippleOriginX = rippleOriginRatio !== null
    ? W * rippleOriginRatio
    : Math.min(compact ? 19 : 25, W * 0.12);
  const rippleOriginY = H * 0.5;
  const cells = [];
  let maxChevron = 0;
  let minBlade = Infinity;
  let maxBlade = -Infinity;
  let maxRipple = 0;
  let minVisRow = rows - 1;
  let maxVisRow = 0;

  for (let c = 0; c < cols; c++) {
    const x = originX + c * pitchX;
    const cx = x + slatW * 0.5;
    for (let r = 0; r < rows; r++) {
      const y = originY + r * pitchY;
      const cy = y + slatH * 0.5;
      if (c === 0 && cy >= 2 && cy <= H - 2) {
        if (r < minVisRow) minVisRow = r;
        if (r > maxVisRow) maxVisRow = r;
      }
      const chevronX = c + Math.abs(r - midR) * 0.72;
      const bladeX = c - (r - midR) * 0.68;
      const rippleR = Math.hypot((cx - rippleOriginX) / pitchX, (cy - rippleOriginY) / pitchY);
      if (chevronX > maxChevron) maxChevron = chevronX;
      if (bladeX < minBlade) minBlade = bladeX;
      if (bladeX > maxBlade) maxBlade = bladeX;
      if (rippleR > maxRipple) maxRipple = rippleR;
      const { light, tint } = computeSlatWave(cx, cy, W, H);
      cells.push({ c, r, x, y, cx, cy, light, tint, chevronX, bladeX, rippleR });
    }
  }

  return {
    W,
    H,
    slatW,
    slatH,
    cols,
    rows,
    minVisRow,
    maxVisRow,
    maxChevron,
    minBlade,
    maxBlade,
    maxRipple,
    cells,
  };
}

// Measure the gradient ramp span: starts at the first character's left edge (`正`)
// and ends at the `K` of `Komari` (or ~56% of the label width for other labels).
function measureGradientSpan(card, labelEl, W) {
  const startX = labelEl ? Math.max(0, labelEl.offsetLeft) : Math.min(50, W * 0.22);
  if (!labelEl) {
    return { startX, endX: Math.min(W, startX + 56) };
  }

  const textNode = labelEl.firstChild;
  const text = labelEl.textContent || '';
  const kIdx = text.search(/komari/i);
  if (kIdx > 0 && textNode && textNode.nodeType === Node.TEXT_NODE) {
    try {
      const range = document.createRange();
      range.setStart(textNode, kIdx);
      range.setEnd(textNode, kIdx + 1);
      const cardRect = card.getBoundingClientRect();
      const charRect = range.getBoundingClientRect();
      if (charRect.width > 0) {
        const endX = Math.max(startX + 20, Math.min(W, charRect.left - cardRect.left));
        return { startX, endX };
      }
    } catch {
      // Fall back to proportional width below.
    }
  }

  const fallbackSpan = Math.max(24, Math.min(labelEl.offsetWidth * 0.56, 60));
  return { startX, endX: Math.min(W, startX + fallbackSpan) };
}

// Pure constant-velocity scrolling histogram heights for `chart` & `telemetry` modes.
function sampleChartBars(cols, visRows, simSec, isDual) {
  const heights = new Int16Array(cols);
  const series = isDual ? new Uint8Array(cols) : null;
  const scroll = simSec * 5.2;
  const seriesScroll = simSec * 3.4;

  for (let c = 0; c < cols; c++) {
    const u = c - scroll;
    const wave =
      0.46 +
      0.26 * Math.sin(u * 0.42) +
      0.16 * Math.sin(u * 0.91 + 1.4) +
      0.14 * Math.cos(u * 1.53 - 0.7);
    const burst = Math.pow(Math.max(0, Math.sin(u * 0.27 + 0.8)), 4) * 0.42;
    const norm = Math.max(0.14, Math.min(1, wave + burst));
    heights[c] = Math.max(1, Math.min(visRows, Math.round(norm * visRows)));
    if (series) {
      const blend = Math.sin((c - seriesScroll) * 0.32);
      series[c] = blend >= 0 ? 0 : 1; // 0 = CPU blue, 1 = RAM green
    }
  }
  return { heights, series };
}

// Unified Micro Slats renderer shared by the global loading card and drawer preview strips.
function renderSlatEffectFrame(ctx, layout, {
  effect,
  isDark,
  phase = 0,
  simSec = 0,
  staticReduced = false,
  textVignette = null,
}) {
  const {
    W,
    H,
    slatW,
    slatH,
    cols,
    minVisRow,
    maxVisRow,
    maxChevron,
    minBlade,
    maxBlade,
    maxRipple,
    cells,
  } = layout;

  const themeKey = isDark ? 'dark' : 'light';
  const grid = SLAT_GRID[themeKey];
  const baseRgb = grid.rgb;
  const glintRgb = grid.glint;
  const defaultRimColor = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.44)';

  const visRows = Math.max(3, maxVisRow - minVisRow + 1);
  const radius = Math.max(0.6, SLAT_ROUNDNESS * Math.min(slatW * 0.5, slatH * 0.5));

  // Sculpted cubic-bezier timing curves for the 4 cyclic sweep effects.
  const driveHeadX = EASE_DRIVE(phase) * (maxChevron + SWEEP_WIDTH_COLS + 2);
  const bladeHeadX = minBlade + EASE_BLADE(phase) * (maxBlade - minBlade + 5.5);
  const radarReturning = phase >= 0.5;
  const radarLeg = radarReturning ? (phase - 0.5) * 2 : phase * 2;
  const radarNorm = radarReturning ? 1 - EASE_RADAR(radarLeg) : EASE_RADAR(radarLeg);
  const radarPos = radarNorm * (cols - 1);
  const rippleHeadR = EASE_RIPPLE(phase) * (maxRipple + 5.5);

  const isChartMode = effect === 'chart' || effect === 'telemetry';
  const chartData = isChartMode
    ? sampleChartBars(cols, visRows, simSec, effect === 'telemetry')
    : null;
  const telePal = TELEMETRY_PALETTE[themeKey];

  const vigStartX = textVignette ? Math.max(0, textVignette.startX - 5) : 0;
  const vigEndX = textVignette ? textVignette.endX : 0;

  ctx.clearRect(0, 0, W, H);

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    drawSlatRoundRect(ctx, cell.x, cell.y, slatW, slatH, radius);

    const ramp = textVignette ? sgSmoothstep(vigStartX, vigEndX, cell.cx) : 0;
    const sweepVis = 1 - ramp * 0.72;
    const dormantAlpha = grid.alpha * (0.85 + 0.3 * cell.light) * (1 - ramp * 0.45);

    if (isChartMode && chartData) {
      const barH = chartData.heights[cell.c];
      const topLitRow = maxVisRow - barH + 1;
      const isLitBar = cell.r <= maxVisRow && cell.r >= topLitRow;

      if (isLitBar) {
        const isCrest = cell.r === topLitRow;
        const pal = effect === 'telemetry'
          ? (chartData.series[cell.c] === 0 ? telePal.cpu : telePal.ram)
          : { base: baseRgb, glint: glintRgb, rim: defaultRimColor };

        const cr = Math.round(pal.base[0] + (pal.glint[0] - pal.base[0]) * cell.tint);
        const cg = Math.round(pal.base[1] + (pal.glint[1] - pal.base[1]) * cell.tint);
        const cb = Math.round(pal.base[2] + (pal.glint[2] - pal.base[2]) * cell.tint);

        const baseLit = isCrest
          ? (isDark ? 0.72 : 0.68)
          : (isDark ? 0.42 + cell.light * 0.22 : 0.36 + cell.light * 0.22);
        const alpha = Math.min(0.88, baseLit * sweepVis);
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`;
        ctx.fill();

        if (isCrest && sweepVis > 0.3) {
          ctx.save();
          ctx.globalAlpha = Math.min(1, sweepVis);
          ctx.fillStyle = pal.rim;
          ctx.fillRect(cell.x + radius, cell.y, Math.max(1, slatW - radius * 2), 1);
          ctx.restore();
        }
      } else {
        ctx.fillStyle = `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, ${dormantAlpha.toFixed(4)})`;
        ctx.fill();
      }
      continue;
    }

    let energy = 0;
    if (staticReduced) {
      const anchor = textVignette ? vigStartX + 18 : W * 0.5;
      energy = (1 - sgSmoothstep(W * 0.06, anchor, cell.cx)) * 0.5 * cell.light;
    } else if (effect === 'blade') {
      energy = fiveSlatPulse(bladeHeadX - cell.bladeX, 4.5);
    } else if (effect === 'radar') {
      const core = symmetricPulse(cell.c - radarPos, 2.6);
      energy = radarReturning ? core * 0.72 : core;
    } else if (effect === 'ripple') {
      energy = fiveSlatPulse(rippleHeadR - cell.rippleR, 4.8);
    } else {
      energy = fiveSlatPulse(driveHeadX - cell.chevronX, SWEEP_WIDTH_COLS);
    }

    if (energy > 0.015) {
      const tMix = Math.min(1, cell.tint + energy * 0.35);
      const cr = Math.round(baseRgb[0] + (glintRgb[0] - baseRgb[0]) * tMix);
      const cg = Math.round(baseRgb[1] + (glintRgb[1] - baseRgb[1]) * tMix);
      const cb = Math.round(baseRgb[2] + (glintRgb[2] - baseRgb[2]) * tMix);
      const peakAlpha = (isDark ? 0.48 + cell.light * 0.28 : 0.42 + cell.light * 0.28) * sweepVis;
      const alpha = dormantAlpha + (peakAlpha - dormantAlpha) * energy;
      ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${Math.min(0.86, alpha).toFixed(3)})`;
      ctx.fill();

      if (energy > 0.25 && sweepVis > 0.32) {
        const rimStrength = Math.min(1, (energy - 0.25) / 0.45) * sweepVis;
        ctx.save();
        ctx.globalAlpha = rimStrength;
        ctx.fillStyle = defaultRimColor;
        ctx.fillRect(cell.x + radius, cell.y, Math.max(1, slatW - radius * 2), 1);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, ${dormantAlpha.toFixed(4)})`;
      ctx.fill();
    }
  }

  if (textVignette) {
    const vigRgb = grid.vignette;
    const shadowMaxAlpha = isDark ? 0.86 : 0.90;
    const rampW = Math.max(0, vigEndX - vigStartX);
    if (rampW > 0) {
      fillEasedVignette(
        ctx,
        vigEndX,
        0,
        vigStartX,
        0,
        vigRgb,
        shadowMaxAlpha,
        vigStartX,
        0,
        rampW,
        H
      );
    }
    if (vigEndX < W) {
      ctx.fillStyle = `rgba(${vigRgb}, ${shadowMaxAlpha.toFixed(3)})`;
      ctx.fillRect(vigEndX, 0, W - vigEndX, H);
    }
  }
}

export function createGlobalLoader(overlayEl, { effect = 'drive', label = '' } = {}) {
  let currentEffect = normalizeEffect(effect);
  let currentLabel = label;
  let startedAt = 0;
  let shownAt = 0;
  let animOriginAt = 0;
  let lastLabelChangedAt = 0;
  let timerId = null;
  let rafId = null;
  let visible = false;
  let cardVisible = false;
  let cardRevealTimer = null;
  let hideSeq = 0;
  let layout = null;
  let gradientSpan = null;
  let resizeObserver = null;
  let themeObserver = null;
  let labelSwapTimer = null;

  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  function setStageLoaderActive(active, revealMode = null) {
    const stage = document.getElementById('sg-stage');
    if (!stage) return;
    if (active) {
      stage.removeAttribute('data-reveal-mode');
      stage.setAttribute('data-loader-active', 'true');
    } else {
      if (revealMode) stage.setAttribute('data-reveal-mode', revealMode);
      else stage.removeAttribute('data-reveal-mode');
      stage.removeAttribute('data-loader-active');
    }
  }

  function ensureMarkup() {
    if (!overlayEl.querySelector('[data-slot="loading-state"]')) {
      overlayEl.innerHTML = renderLoadingStateMarkup({
        effect: currentEffect,
        label: currentLabel,
        elapsed: '0.0s',
      });
    }
    bindObservers();
  }

  function bindObservers() {
    const card = overlayEl.querySelector('.sg-loading-card');
    if (card && !resizeObserver && typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        layout = null;
        gradientSpan = null;
        if (visible && cardVisible) drawFrame(performance.now());
      });
      resizeObserver.observe(card);
    }
    if (!themeObserver && typeof MutationObserver === 'function') {
      themeObserver = new MutationObserver(() => {
        if (visible && cardVisible) drawFrame(performance.now());
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }
  }

  function drawFrame(now) {
    const card = overlayEl.querySelector('.sg-loading-card');
    const canvas = overlayEl.querySelector('.sg-loading-canvas');
    if (!card || !canvas) return;

    const rect = card.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;
    if (W < 10 || H < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(W * dpr);
    const targetH = Math.round(H * dpr);
    if (
      canvas.width !== targetW ||
      canvas.height !== targetH ||
      !layout ||
      Math.abs(layout.W - W) > 0.5 ||
      Math.abs(layout.H - H) > 0.5
    ) {
      canvas.width = targetW;
      canvas.height = targetH;
      layout = buildSlatLayout(W, H);
      gradientSpan = null;
    }

    if (!gradientSpan) {
      const labelEl = card.querySelector('.sg-loading-label');
      gradientSpan = measureGradientSpan(card, labelEl, W);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = document.documentElement.classList.contains('dark');
    const reducedMotion = Boolean(reducedMotionQuery?.matches);
    const elapsedMs = Math.max(0, now - animOriginAt);
    const meta = EFFECT_META[currentEffect] ?? EFFECT_META.drive;

    renderSlatEffectFrame(ctx, layout, {
      effect: currentEffect,
      isDark,
      phase: (elapsedMs % meta.periodMs) / meta.periodMs,
      simSec: reducedMotion ? (meta.midSec ?? 1.45) : elapsedMs / 1000,
      staticReduced: reducedMotion,
      textVignette: gradientSpan,
    });
  }

  function startCanvasLoop() {
    stopCanvasLoop();
    drawFrame(performance.now());
    if (reducedMotionQuery?.matches) return;

    const tick = (now) => {
      if (!visible || !cardVisible) {
        rafId = null;
        return;
      }
      if (!document.hidden) drawFrame(now);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopCanvasLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function updateElapsedText() {
    const elapsedEl = overlayEl.querySelector('.sg-loading-elapsed');
    if (!elapsedEl) return;
    const ds = Math.floor((performance.now() - startedAt) / 100);
    elapsedEl.textContent = formatElapsed(ds);
  }

  function startTimer(reset = false) {
    if (reset || !startedAt) startedAt = performance.now();
    updateElapsedText();
    if (timerId !== null) clearInterval(timerId);
    timerId = setInterval(updateElapsedText, 100);
  }

  function stopTimer() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function clearPendingCardReveal() {
    if (cardRevealTimer !== null) {
      clearTimeout(cardRevealTimer);
      cardRevealTimer = null;
    }
  }

  function revealCard(resetAnim = false) {
    clearPendingCardReveal();
    const now = performance.now();
    const wasCardVisible = cardVisible;
    overlayEl.removeAttribute('data-pending');
    cardVisible = true;
    if (!wasCardVisible) {
      shownAt = now;
      lastLabelChangedAt = now;
    }
    if (resetAnim || !animOriginAt || !wasCardVisible) {
      animOriginAt = now;
    }
    setLabel(currentLabel, { animate: false });
    startTimer(false);
    requestAnimationFrame(() => {
      if (visible && cardVisible) startCanvasLoop();
    });
  }

  function show({
    label: nextLabel,
    effect: nextEffect,
    resetTimer = true,
    delayMs = GLOBAL_SHOW_DELAY_MS,
  } = {}) {
    hideSeq += 1;
    clearPendingCardReveal();
    if (nextEffect !== undefined) currentEffect = normalizeEffect(nextEffect);
    if (nextLabel !== undefined) currentLabel = nextLabel;

    ensureMarkup();
    setEffect(currentEffect, { forceReset: false });
    setLabel(currentLabel, { animate: false });

    const wasVisible = visible && !overlayEl.hidden;
    const wasCardVisible = wasVisible && cardVisible;
    overlayEl.removeAttribute('data-closing');
    overlayEl.removeAttribute('data-fast-exit');
    overlayEl.hidden = false;
    overlayEl.setAttribute('aria-busy', 'true');
    setStageLoaderActive(true);
    visible = true;

    if (resetTimer || !startedAt) {
      startedAt = performance.now();
    }

    const effectiveDelay = reducedMotionQuery?.matches ? 0 : Math.max(0, Number(delayMs) || 0);
    if (wasCardVisible || effectiveDelay === 0) {
      revealCard(resetTimer);
    } else {
      cardVisible = false;
      shownAt = 0;
      stopTimer();
      stopCanvasLoop();
      overlayEl.setAttribute('data-pending', 'true');
      cardRevealTimer = setTimeout(() => {
        cardRevealTimer = null;
        if (!visible) return;
        revealCard(true);
      }, effectiveDelay);
    }
  }

  function setLabel(nextLabel, { animate = true } = {}) {
    const resolved = String(nextLabel ?? '');
    const labelEl = overlayEl.querySelector('.sg-loading-label');
    const changed = resolved !== currentLabel;
    currentLabel = resolved;
    if (!labelEl) return;

    const now = performance.now();
    const quietSwap =
      !animate ||
      !visible ||
      !cardVisible ||
      !changed ||
      reducedMotionQuery?.matches ||
      now - shownAt < STAGE_LABEL_QUIET_MS ||
      now - lastLabelChangedAt < STAGE_LABEL_QUIET_MS;

    if (quietSwap) {
      clearTimeout(labelSwapTimer);
      labelEl.removeAttribute('data-swapping');
      labelEl.textContent = resolved;
      if (changed) lastLabelChangedAt = now;
      layout = null;
      gradientSpan = null;
      if (visible && cardVisible) drawFrame(now);
      return;
    }

    // Subtle micro cross-fade when transitioning between settled boot stages.
    lastLabelChangedAt = now;
    clearTimeout(labelSwapTimer);
    labelEl.setAttribute('data-swapping', 'out');
    labelSwapTimer = setTimeout(() => {
      labelEl.textContent = currentLabel;
      layout = null;
      gradientSpan = null;
      if (visible && cardVisible) drawFrame(performance.now());
      labelEl.setAttribute('data-swapping', 'in');
      requestAnimationFrame(() => {
        labelEl.removeAttribute('data-swapping');
      });
    }, 110);
  }

  function setEffect(nextEffect, { forceReset = true } = {}) {
    const normalized = normalizeEffect(nextEffect);
    const changed = normalized !== currentEffect;
    currentEffect = normalized;
    const card = overlayEl.querySelector('[data-slot="loading-state"]');
    if (card) card.setAttribute('data-effect', normalized);
    if (changed || (forceReset && !animOriginAt)) {
      animOriginAt = performance.now();
    }
    if (visible && cardVisible) drawFrame(performance.now());
  }

  async function hide({ immediate = false, onExitStart } = {}) {
    clearPendingCardReveal();
    if (!visible && overlayEl.hidden) {
      onExitStart?.({ skippedCard: true });
      return;
    }
    const seq = ++hideSeq;
    const wasCardVisible = cardVisible;

    // Anti-flash minimum dwell once the card has actually appeared.
    if (!immediate && wasCardVisible && shownAt > 0 && !reducedMotionQuery?.matches) {
      const remaining = GLOBAL_MIN_DWELL_MS - (performance.now() - shownAt);
      if (remaining > 20) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
        if (seq !== hideSeq) return;
      }
    }

    const skippedCard = !wasCardVisible;
    visible = false;
    cardVisible = false;
    overlayEl.setAttribute('aria-busy', 'false');

    if (skippedCard) {
      overlayEl.setAttribute('data-fast-exit', 'true');
    } else {
      overlayEl.removeAttribute('data-fast-exit');
    }

    setStageLoaderActive(false, skippedCard ? 'fast' : 'standard');

    if (immediate) {
      overlayEl.removeAttribute('data-closing');
      overlayEl.removeAttribute('data-pending');
      overlayEl.removeAttribute('data-fast-exit');
      overlayEl.hidden = true;
      onExitStart?.({ skippedCard });
      stopTimer();
      stopCanvasLoop();
      return;
    }

    // Keep display: flex while fading via data-closing so curtain and card dissolve smoothly across all browsers.
    overlayEl.setAttribute('data-closing', '');
    onExitStart?.({ skippedCard });

    const card = overlayEl.querySelector('.sg-loading-card');
    const animations = [
      ...overlayEl.getAnimations(),
      ...(wasCardVisible && card ? card.getAnimations() : []),
    ].filter((anim) => anim.playState !== 'finished' && anim.effect?.getTiming?.().iterations !== Infinity);

    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((anim) => anim.finished)),
        new Promise((resolve) => setTimeout(resolve, skippedCard ? 520 : 720)),
      ]);
    }

    if (seq !== hideSeq) return;
    if (overlayEl.hasAttribute('data-closing')) {
      overlayEl.removeAttribute('data-closing');
      overlayEl.hidden = true;
    }
    overlayEl.removeAttribute('data-pending');
    overlayEl.removeAttribute('data-fast-exit');
    stopTimer();
    stopCanvasLoop();
  }

  reducedMotionQuery?.addEventListener?.('change', () => {
    if (visible && cardVisible) startCanvasLoop();
  });

  return {
    show,
    hide,
    setLabel,
    setEffect,
    getEffect: () => currentEffect,
    redraw: () => { if (visible && cardVisible) drawFrame(performance.now()); },
    isVisible: () => visible,
    isCardVisible: () => cardVisible,
  };
}

/* ─────────────────────────────────────────────────────────
 * Drawer Interactive Loading-Effect Preview Strips
 *
 * - Each tile rests statically at its signature mid-state.
 * - Hover/focus smoothly accelerates from that state.
 * - Cyclic sweeps (`drive`, `blade`, `radar`, `ripple`) continue
 *   forward on pointer leave and smoothly decelerate (`C¹` ease-out)
 *   to zero velocity right as they land back at their mid-state.
 * - Scrolling chart styles (`chart`, `telemetry`) smoothly
 *   decelerate to a gentle stop from the instant pointer leaves.
 * ───────────────────────────────────────────────────────── */

const RETURN_EASE_POWER = 2.4;

export function mountLoadingEffectPreviews(containerEl) {
  const buttons = [...containerEl.querySelectorAll('[data-loading-effect]')];
  if (!buttons.length) return { redrawAll: () => {}, destroy: () => {} };

  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  const items = buttons.map((btn) => {
    const effect = normalizeEffect(btn.getAttribute('data-loading-effect'));
    const meta = EFFECT_META[effect] ?? EFFECT_META.drive;
    const canvas = btn.querySelector('.sg-loader-option-canvas');
    return {
      btn,
      canvas,
      effect,
      meta,
      layout: null,
      mode: 'idle', // 'idle' | 'playing' | 'returning' | 'coasting'
      hovered: false,
      focused: false,
      phase: meta.midPhase ?? 0,
      simSec: meta.midSec ?? 1.45,
      velocity: 0,
      returnStartPhase: meta.midPhase ?? 0,
      returnDist: 0,
      returnElapsedMs: 0,
      returnDurMs: 0,
      rafId: null,
      lastTs: 0,
    };
  });

  function drawItem(item) {
    const { btn, canvas, effect } = item;
    if (!canvas) return;
    const rect = btn.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;
    if (W < 10 || H < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(W * dpr);
    const targetH = Math.round(H * dpr);
    if (
      canvas.width !== targetW ||
      canvas.height !== targetH ||
      !item.layout ||
      Math.abs(item.layout.W - W) > 0.5 ||
      Math.abs(item.layout.H - H) > 0.5
    ) {
      canvas.width = targetW;
      canvas.height = targetH;
      item.layout = buildSlatLayout(W, H, { rippleOriginRatio: 0.5 });
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = document.documentElement.classList.contains('dark');
    renderSlatEffectFrame(ctx, item.layout, {
      effect,
      isDark,
      phase: item.phase,
      simSec: item.simSec,
      staticReduced: false,
      textVignette: null,
    });
  }

  function stopItemLoop(item) {
    if (item.rafId !== null) {
      cancelAnimationFrame(item.rafId);
      item.rafId = null;
    }
  }

  function ensureLoop(item) {
    if (item.rafId !== null || reducedMotionQuery?.matches) return;
    item.lastTs = performance.now();

    const step = (now) => {
      const dtMs = Math.min(64, Math.max(0, now - item.lastTs));
      const dtSec = dtMs / 1000;
      item.lastTs = now;

      if (item.meta.isChart) {
        if (item.mode === 'playing') {
          item.velocity = Math.min(1, item.velocity + dtSec * 6.5);
          item.simSec += dtSec * item.velocity;
        } else if (item.mode === 'coasting') {
          item.velocity *= Math.exp(-dtSec * 3.8);
          item.simSec += dtSec * item.velocity;
          if (item.velocity <= 0.012) {
            item.velocity = 0;
            item.mode = 'idle';
            drawItem(item);
            item.rafId = null;
            return;
          }
        } else {
          item.rafId = null;
          return;
        }
      } else if (item.mode === 'playing') {
        item.velocity = Math.min(1, item.velocity + dtSec * 5.8);
        item.phase = (item.phase + (dtMs * item.velocity) / item.meta.periodMs) % 1;
      } else if (item.mode === 'returning') {
        item.returnElapsedMs += dtMs;
        const u = Math.min(1, item.returnElapsedMs / item.returnDurMs);
        const eased = 1 - Math.pow(1 - u, RETURN_EASE_POWER);
        item.phase = (item.returnStartPhase + item.returnDist * eased) % 1;
        const instRate = (RETURN_EASE_POWER * item.returnDist / item.returnDurMs) *
          Math.pow(1 - u, RETURN_EASE_POWER - 1);
        item.velocity = Math.max(0, Math.min(1, instRate * item.meta.periodMs));

        if (u >= 1) {
          item.phase = item.meta.midPhase;
          item.velocity = 0;
          item.mode = 'idle';
          drawItem(item);
          item.rafId = null;
          return;
        }
      } else {
        item.rafId = null;
        return;
      }

      drawItem(item);
      item.rafId = requestAnimationFrame(step);
    };

    item.rafId = requestAnimationFrame(step);
  }

  function updateItemInteraction(item) {
    const active = item.hovered || item.focused;
    if (reducedMotionQuery?.matches) {
      item.mode = 'idle';
      item.velocity = 0;
      stopItemLoop(item);
      drawItem(item);
      return;
    }

    if (active) {
      item.mode = 'playing';
      ensureLoop(item);
    } else if (item.mode === 'playing') {
      if (item.meta.isChart) {
        item.mode = item.velocity > 0.012 ? 'coasting' : 'idle';
        if (item.mode === 'coasting') ensureLoop(item);
      } else {
        const rem = (item.meta.midPhase - item.phase + 1) % 1;
        if (rem < 0.004 && item.velocity < 0.15) {
          item.phase = item.meta.midPhase;
          item.velocity = 0;
          item.mode = 'idle';
          stopItemLoop(item);
          drawItem(item);
          return;
        }
        const dist = rem < 0.08 ? rem + 1 : rem;
        const vNorm = Math.max(0.28, item.velocity);
        const naturalDurMs = (RETURN_EASE_POWER * dist * item.meta.periodMs) / vNorm;
        item.returnStartPhase = item.phase;
        item.returnDist = dist;
        item.returnElapsedMs = 0;
        item.returnDurMs = Math.max(420, Math.min(2400, naturalDurMs));
        item.mode = 'returning';
        ensureLoop(item);
      }
    }
  }

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          const item = items.find((it) => it.btn === entry.target);
          if (item) {
            item.layout = null;
            drawItem(item);
          }
        }
      })
    : null;

  for (const item of items) {
    resizeObserver?.observe(item.btn);

    item.btn.addEventListener('pointerenter', () => {
      item.hovered = true;
      updateItemInteraction(item);
    });
    item.btn.addEventListener('pointerleave', () => {
      item.hovered = false;
      updateItemInteraction(item);
    });
    item.btn.addEventListener('focus', () => {
      if (item.btn.matches(':focus-visible')) {
        item.focused = true;
        updateItemInteraction(item);
      }
    });
    item.btn.addEventListener('blur', () => {
      item.focused = false;
      updateItemInteraction(item);
    });
  }

  const redrawAll = () => {
    for (const item of items) drawItem(item);
  };

  const themeObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(redrawAll)
    : null;
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });

  redrawAll();

  return {
    redrawAll,
    destroy: () => {
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      for (const item of items) stopItemLoop(item);
    },
  };
}
