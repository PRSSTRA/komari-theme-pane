// Shared Micro Slats material tokens and Canvas 2D primitives
// (single source of truth for Network & Traffic, Detail charts, and Global LoadingState).

export function sgSmoothstep(e0, e1, x) {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
}

export function drawSlatRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// Multi-stop smoothstep-eased vignette band (zero Mach-band seam).
export function fillEasedVignette(ctx, x0, y0, x1, y1, rgbStr, maxAlpha, rx, ry, rw, rh) {
  if (maxAlpha <= 0 || rw <= 0 || rh <= 0) return;
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0.0, `rgba(${rgbStr}, ${maxAlpha.toFixed(3)})`);
  grad.addColorStop(0.22, `rgba(${rgbStr}, ${(maxAlpha * 0.78).toFixed(3)})`);
  grad.addColorStop(0.48, `rgba(${rgbStr}, ${(maxAlpha * 0.44).toFixed(3)})`);
  grad.addColorStop(0.72, `rgba(${rgbStr}, ${(maxAlpha * 0.16).toFixed(3)})`);
  grad.addColorStop(0.88, `rgba(${rgbStr}, ${(maxAlpha * 0.035).toFixed(3)})`);
  grad.addColorStop(1.0, `rgba(${rgbStr}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(rx, ry, rw, rh);
}

// React Bits Micro Slats specular/wave lighting field
// (direction=271, scale=2.5, contrast=0.7, glint=0.8).
export function computeSlatWave(cx, cy, rectW, rectH) {
  const direction = (271 * Math.PI) / 180;
  const scale = 2.5;
  const contrast = 0.7;
  const glintStrength = 0.8;
  const TURN = [0, 0.34, -0.42, 0.78];
  const LENGTH = [1.8, 1.15, 0.76, 0.48];
  const HEIGHT = [1.0, 0.58, 0.34, 0.18];
  const SHIFT = [0.6, 2.1, 4.3, 1.4];

  const v = Math.max(0, Math.min(1, cy / rectH));
  const horizon = 8.0;
  const depth = (1.0 + horizon) / (v + horizon);
  const wx = (((cx - rectW * 0.5) / rectH) * depth) / scale;
  const wy = ((depth - 1.0) * horizon * 2.2) / scale;

  const meander =
    0.55 * Math.sin((wx * 0.23 + wy * 0.41) * 0.9) +
    0.3 * Math.sin((wx * -0.37 + wy * 0.19) * 1.4);

  let waveHeight = 0;
  let total = 0;
  for (let i = 0; i < 4; i++) {
    const angle = direction + TURN[i];
    const k = (Math.PI * 2) / LENGTH[i];
    const theta = k * (wx * Math.cos(angle) + wy * Math.sin(angle)) + SHIFT[i] + meander * (0.6 + 0.3 * i);
    waveHeight += HEIGHT[i] * Math.cos(theta);
    total += HEIGHT[i];
  }

  const level = Math.max(0, Math.min(1, 0.5 + (0.5 * waveHeight) / (total * 0.85)));
  const crest = sgSmoothstep(0.6, 1.0, level);
  const glint = crest * crest * glintStrength;
  const light = Math.max(0.35, Math.min(1, Math.pow(level, contrast) + glint * 0.8));
  const tint = Math.max(0, Math.min(1, glint * 1.4));
  return { light, tint };
}

// Unified Zinc-calibrated neutral ink for all micro-slat surfaces (network, load, ping, and global loader).
export const SLAT_GRID = {
  dark: {
    rgb: [134, 134, 144],
    glint: [166, 166, 178],
    alpha: 0.068,
    guide: 'rgba(255, 255, 255, 0.085)',
    vignette: '20, 20, 23',
  },
  light: {
    rgb: [98, 98, 112],
    glint: [68, 68, 82],
    alpha: 0.062,
    guide: 'rgba(68, 68, 86, 0.09)',
    vignette: '234, 234, 240',
  },
};
