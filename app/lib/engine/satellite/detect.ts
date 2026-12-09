/**
 * Sentinel-1 dark-spot (oil-slick candidate) detector. Pure functions, no I/O.
 *
 * Input: VV sigma0 in linear units on a regular grid (row 0 = north).
 * Steps: dB → 5x5 median → water mask → land buffer → local-contrast dark
 * spots → open/close → connected components → per-blob stats + confidence →
 * low-wind flag.
 *
 * Every threshold is a constant below so it can be tuned.
 */
import type { BBox } from "./geo";
import { kmPerDegLon } from "./geo";

// ---- Tunable thresholds -----------------------------------------------------
/** Floor for zero/negative backscatter (below the noise floor = very dark, still valid). */
export const MIN_DB = -40;
/** Median filter window (pixels, odd) to suppress speckle. */
export const MEDIAN_WINDOW = 5;
/** Water: filtered backscatter below this (dB). Land/structures are brighter. */
export const WATER_MAX_DB = -15;
/** Hysteresis: seed pixels at least this many dB below the background... */
export const DARK_CONTRAST_DB = 3;
/** ...and grow from seeds into connected pixels at least this many dB below. */
export const GROW_CONTRAST_DB = 2.0;
/** Background = median dB of water pixels in this window (pixels, odd). Large,
 * so a big slick doesn't drag its own background down. */
export const BG_WINDOW = 201;
/** The background is computed on an image downsampled by this factor, then
 * bilinearly upsampled (speed). */
export const BG_DOWNSAMPLE = 4;
/** Radius (pixels) of the closing applied after filling holes in each slick. */
export const SMOOTH_CLOSE_RADIUS = 2;
/** A seed region (8-connected seed pixels) needs at least this many pixels to grow. */
export const MIN_SEED_PIXELS = 30;
/** Hysteresis growth stops this far (metres) from the seed pixel it started from. */
export const MAX_GROW_M = 3000;
/** Ignore pixels this close to land (metres), e.g. mangrove edges. */
export const LAND_BUFFER_M = 100;
/** Structuring element (pixels, odd) for morphological open then close. */
export const MORPH_SIZE = 3;
/** Smallest blob kept (km²). */
export const MIN_AREA_KM2 = 0.05;
/** Low wind: more than this share of water pixels below LOW_WIND_DB. */
export const LOW_WIND_FRACTION = 0.6;
export const LOW_WIND_DB = -22;
/** Confidence weights (sum to 1) and the values that score full marks. */
export const CONF_W_CONTRAST = 0.5;
export const CONF_W_SIZE = 0.25;
export const CONF_W_ELONGATION = 0.25;
export const CONF_FULL_CONTRAST_DB = 8;
export const CONF_FULL_AREA_KM2 = 5;
export const CONF_FULL_ELONGATION = 5;
/** In low-wind scenes candidates are still reported, with confidence capped here. */
export const LOW_WIND_MAX_CONFIDENCE = 0.5;
/** Fragments separated by up to this gap (metres) count as one slick. The
 * candidate mask is dilated by ceil(gap / 2 / pixel size) px (2 px at 16 m)
 * for labelling only; areas and stats use the original pixels. 0 = off. */
export const MERGE_GAP_M = 50;
/** Change detection: a slick candidate must also be at least this many dB
 * darker than the temporal baseline (the per-pixel median of previous scenes
 * in the same orbit). Persistent dark features (creeks, calm patches) sit in
 * the baseline, so scene dB − baseline dB stays near 0 and they drop out. */
export const BASELINE_DROP_DB = 3;
/** How many days before --date the baseline is built from. */
export const BASELINE_DAYS = 60;
/** Maximum number of baseline scenes (same orbit direction) to median. */
export const BASELINE_MAX_SCENES = 6;
// -----------------------------------------------------------------------------

export interface Grid {
  width: number;
  height: number;
  /** Linear sigma0. NaN = no data; 0 = below noise floor (clamped to MIN_DB). */
  data: Float32Array;
  bbox: BBox;
  /** Optional temporal baseline: per-pixel median dB of previous scenes in
   * the same orbit (NaN = no baseline). Enables change detection. */
  baselineDb?: Float32Array;
}

export interface Slick {
  id: number;
  areaKm2: number;
  pixels: number;
  centroid: { lat: number; lon: number };
  meanDb: number;
  /** Background (water median) minus slick mean (dB, positive = darker). */
  contrastDb: number;
  /** Major/minor axis ratio from second moments (1 = round). */
  elongation: number;
  /** Major-axis orientation, degrees clockwise from north, 0–180. */
  orientationDeg: number;
  /** Extent along the major / minor axis (km). */
  lengthKm: number;
  widthKm: number;
  confidence: number;
  /** e.g. ["low wind"] when the scene is low wind. */
  flags: string[];
  /** Outline as [lon, lat] ring (convex hull of the blob's pixel corners). */
  polygon: [number, number][];
}

export interface Detection {
  slicks: Slick[];
  flags: string[];
  waterFraction: number;
  lowWindFraction: number;
  /** Share of water pixels at least GROW_CONTRAST_DB below background. Every
   * slick's confidence is multiplied by (1 - darkFraction). */
  darkFraction: number;
  /** Filtered dB image (for rendering). */
  db: Float32Array;
  /** Slick label per pixel (0 = none, else Slick.id). */
  labels: Int32Array;
  /** Change detection: scene dB minus baseline dB (negative = darker than
   * normal). Present only when a baseline was supplied. */
  anomaly?: Float32Array;
}

export interface DetectOptions {
  medianWindow?: number;
  waterMaxDb?: number;
  darkContrastDb?: number;
  growContrastDb?: number;
  bgWindow?: number;
  bgDownsample?: number;
  smoothCloseRadius?: number;
  minSeedPixels?: number;
  maxGrowM?: number;
  landBufferM?: number;
  morphSize?: number;
  minAreaKm2?: number;
  mergeGapM?: number;
  /** Change detection: keep a candidate only if it is this many dB darker
   * than the temporal baseline. Only applies when grid.baselineDb is set. */
  baselineDropDb?: number;
}

// ---- Building blocks (exported for tests) ----------------------------------

export function toDb(linear: Float32Array): Float32Array {
  const out = new Float32Array(linear.length);
  for (let i = 0; i < linear.length; i++) {
    const v = linear[i];
    out[i] = Number.isNaN(v) ? NaN : v > 0 ? Math.max(MIN_DB, 10 * Math.log10(v)) : MIN_DB;
  }
  return out;
}

/** Median of the finite values in a size×size window; NaN stays NaN. */
export function medianFilter(src: Float32Array, w: number, h: number, size: number): Float32Array {
  const r = size >> 1;
  const out = new Float32Array(src.length);
  const buf = new Float32Array(size * size);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (Number.isNaN(src[i])) {
        out[i] = NaN;
        continue;
      }
      let n = 0;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) {
        const row = yy * w;
        for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) {
          const v = src[row + xx];
          if (!Number.isNaN(v)) {
            // insertion sort into buf[0..n)
            let k = n++;
            while (k > 0 && buf[k - 1] > v) {
              buf[k] = buf[k - 1];
              k--;
            }
            buf[k] = v;
          }
        }
      }
      out[i] = n % 2 ? buf[n >> 1] : (buf[(n >> 1) - 1] + buf[n >> 1]) / 2;
    }
  }
  return out;
}

/** Summed-area table of (values masked by mask) with one row/col of padding. */
function integral(w: number, h: number, value: (i: number) => number): Float64Array {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += value(y * w + x);
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
    }
  }
  return s;
}

function boxSum(s: Float64Array, w: number, h: number, x: number, y: number, r: number): number {
  const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r);
  const x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
  const W = w + 1;
  return s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0];
}

/** Binary dilation with a square of side 2r+1. */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask.slice();
  const s = integral(w, h, (i) => mask[i]);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = boxSum(s, w, h, x, y, r) > 0 ? 1 : 0;
  return out;
}

/** Binary erosion with a square of side 2r+1 (pixels outside the image count as set). */
export function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask.slice();
  const s = integral(w, h, (i) => mask[i]);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = (Math.min(w, x + r + 1) - Math.max(0, x - r)) * (Math.min(h, y + r + 1) - Math.max(0, y - r));
      out[y * w + x] = boxSum(s, w, h, x, y, r) === inside ? 1 : 0;
    }
  }
  return out;
}

export const open = (m: Uint8Array, w: number, h: number, r: number) => dilate(erode(m, w, h, r), w, h, r);
export const close = (m: Uint8Array, w: number, h: number, r: number) => erode(dilate(m, w, h, r), w, h, r);

/** 8-connected component labelling. Returns labels (0 = background) and count. */
export function label(mask: Uint8Array, w: number, h: number): { labels: Int32Array; count: number } {
  const labels = new Int32Array(mask.length);
  const stack = new Int32Array(mask.length);
  let count = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    count++;
    let top = 0;
    stack[top++] = start;
    labels[start] = count;
    while (top) {
      const i = stack[--top];
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (mask[j] && !labels[j]) {
            labels[j] = count;
            stack[top++] = j;
          }
        }
      }
    }
  }
  return { labels, count };
}

/** Elongation from the blob's second central moments (sqrt of eigenvalue ratio). */
export function elongationOf(xs: number[], ys: number[], sx = 1, sy = 1): number {
  const n = xs.length;
  if (n < 2) return 1;
  let mx = 0, my = 0;
  for (let k = 0; k < n; k++) { mx += xs[k] * sx; my += ys[k] * sy; }
  mx /= n; my /= n;
  let cxx = 1 / 12, cyy = 1 / 12, cxy = 0; // + pixel's own extent
  for (let k = 0; k < n; k++) {
    const dx = xs[k] * sx - mx, dy = ys[k] * sy - my;
    cxx += (dx * dx) / n; cyy += (dy * dy) / n; cxy += (dx * dy) / n;
  }
  const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
  const d = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + d, l2 = Math.max(1e-12, tr / 2 - d);
  return Math.sqrt(l1 / l2);
}

export function confidenceOf(contrastDb: number, areaKm2: number, elongation: number, lowWind: boolean): number {
  const c = Math.min(1, Math.max(0, contrastDb / CONF_FULL_CONTRAST_DB));
  const s = Math.min(1, Math.max(0, Math.log(areaKm2 / MIN_AREA_KM2) / Math.log(CONF_FULL_AREA_KM2 / MIN_AREA_KM2)));
  const e = Math.min(1, Math.max(0, (elongation - 1) / (CONF_FULL_ELONGATION - 1)));
  const conf = CONF_W_CONTRAST * c + CONF_W_SIZE * s + CONF_W_ELONGATION * e;
  return Math.round((lowWind ? Math.min(conf, LOW_WIND_MAX_CONFIDENCE) : conf) * 100) / 100;
}

function convexHull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Background: median of water dB over a window (side `window` px), computed on
 * a grid downsampled by `factor` and bilinearly upsampled. NaN where no water.
 */
export function waterBackground(
  db: Float32Array, water: Uint8Array, w: number, h: number, window: number, factor: number,
): Float32Array {
  const f = Math.max(1, Math.round(factor));
  const cw = Math.ceil(w / f), ch = Math.ceil(h / f);
  // 1. block median of water pixels
  const coarse = new Float32Array(cw * ch).fill(NaN);
  const blk: number[] = [];
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    blk.length = 0;
    for (let y = cy * f; y < Math.min(h, cy * f + f); y++) for (let x = cx * f; x < Math.min(w, cx * f + f); x++) {
      const i = y * w + x;
      if (water[i]) blk.push(db[i]);
    }
    if (blk.length) { blk.sort((a, b) => a - b); coarse[cy * cw + cx] = blk[blk.length >> 1]; }
  }
  // 2. windowed median on the coarse grid (histogram, 0.1 dB bins)
  const cr = Math.max(1, Math.round(window / f / 2));
  const LO = MIN_DB, BIN = 0.1, NB = Math.ceil((0 - LO) / BIN) + 1;
  const bin = (v: number) => Math.min(NB - 1, Math.max(0, Math.round((v - LO) / BIN)));
  const bg = new Float32Array(cw * ch).fill(NaN);
  const hist = new Int32Array(NB);
  for (let cy = 0; cy < ch; cy++) {
    hist.fill(0);
    let total = 0;
    const y0 = Math.max(0, cy - cr), y1 = Math.min(ch - 1, cy + cr);
    const addCol = (cx: number, d: number) => {
      if (cx < 0 || cx >= cw) return;
      for (let y = y0; y <= y1; y++) { const v = coarse[y * cw + cx]; if (!Number.isNaN(v)) { hist[bin(v)] += d; total += d; } }
    };
    for (let cx = -cr; cx < cr; cx++) addCol(cx, 1);
    for (let cx = 0; cx < cw; cx++) {
      addCol(cx + cr, 1);
      if (total > 0) {
        let k = 0, acc = 0;
        const half = total / 2;
        while (k < NB && acc + hist[k] < half) acc += hist[k++];
        bg[cy * cw + cx] = LO + k * BIN;
      }
      addCol(cx - cr, -1);
    }
  }
  // 3. bilinear upsample (coarse cell centres at (c + 0.5) * f)
  const out = new Float32Array(w * h).fill(NaN);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(ch - 1, Math.max(0, (y + 0.5) / f - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(ch - 1, y0 + 1), ty = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(cw - 1, Math.max(0, (x + 0.5) / f - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(cw - 1, x0 + 1), tx = gx - x0;
      let sum = 0, wt = 0;
      for (const [cx, cy, k] of [[x0, y0, (1 - tx) * (1 - ty)], [x1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x1, y1, tx * ty]]) {
        const v = bg[cy * cw + cx];
        if (!Number.isNaN(v) && k > 0) { sum += v * k; wt += k; }
      }
      if (wt > 0) out[y * w + x] = sum / wt;
    }
  }
  return out;
}

/**
 * Grow `seed` into 8-connected `grow` pixels (hysteresis). Seeds must be in
 * grow. With `maxDist`, a grown pixel must lie within maxDist (metres, using
 * pixel sizes sx, sy) of the seed pixel its growth started from.
 */
export function hysteresis(
  seed: Uint8Array, grow: Uint8Array, w: number, h: number,
  maxDist = Infinity, sx = 1, sy = 1,
): Uint8Array {
  const out = new Uint8Array(seed.length);
  const origin = new Int32Array(seed.length);
  // breadth-first so each pixel is reached from its nearest seed front
  const queue = new Int32Array(seed.length);
  let head = 0, tail = 0;
  for (let i = 0; i < seed.length; i++) if (seed[i] && grow[i]) { out[i] = 1; origin[i] = i; queue[tail++] = i; }
  const max2 = maxDist * maxDist;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w, y = (i / w) | 0;
    const o = origin[i], ox = o % w, oy = (o / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const j = yy * w + xx;
        if (!grow[j] || out[j]) continue;
        const ex = (xx - ox) * sx, ey = (yy - oy) * sy;
        if (ex * ex + ey * ey > max2) continue;
        out[j] = 1; origin[j] = o; queue[tail++] = j;
      }
    }
  }
  return out;
}

/** Keep only 8-connected regions with at least `min` pixels. */
export function dropSmallRegions(mask: Uint8Array, w: number, h: number, min: number): Uint8Array {
  if (min <= 1) return mask.slice();
  const { labels, count } = label(mask, w, h);
  const size = new Int32Array(count + 1);
  for (const l of labels) if (l) size[l]++;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) if (labels[i] && size[labels[i]] >= min) out[i] = 1;
  return out;
}

/**
 * Fill holes: background regions (4-connected) that don't touch the image
 * edge and are enclosed by a single slick label are added to that slick.
 */
export function fillHoles(labels: Int32Array, w: number, h: number): Int32Array {
  const out = labels.slice();
  const seen = new Uint8Array(labels.length);
  const stack = new Int32Array(labels.length);
  const region: number[] = [];
  for (let s = 0; s < labels.length; s++) {
    if (labels[s] || seen[s]) continue;
    let top = 0, edge = false, owner = 0, mixed = false;
    region.length = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top];
      region.push(i);
      const x = i % w, y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0) continue;
        const l = labels[j];
        if (l) { if (!owner) owner = l; else if (owner !== l) mixed = true; }
        else if (!seen[j]) { seen[j] = 1; stack[top++] = j; }
      }
    }
    if (!edge && !mixed && owner) for (const i of region) out[i] = owner;
  }
  return out;
}

/** Orientation (deg from north, 0–180) and extents (m) along major/minor axes. */
export function axesOf(xs: number[], ys: number[], sx: number, sy: number) {
  const n = xs.length;
  let mx = 0, my = 0;
  for (let k = 0; k < n; k++) { mx += xs[k] * sx; my += -ys[k] * sy; } // y up = north
  mx /= n; my /= n;
  let cxx = 0, cyy = 0, cxy = 0;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] * sx - mx, dy = -ys[k] * sy - my;
    cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy); // major axis angle from east, CCW
  const ux = Math.cos(theta), uy = Math.sin(theta);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] * sx - mx, dy = -ys[k] * sy - my;
    const a = dx * ux + dy * uy, b = -dx * uy + dy * ux;
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  const pixel = Math.hypot(sx * ux, sy * uy); // one pixel's extent along the axis
  const pixelB = Math.hypot(sx * uy, sy * ux);
  let orientation = 90 - (theta * 180) / Math.PI; // clockwise from north
  orientation = ((orientation % 180) + 180) % 180;
  return { orientationDeg: orientation, lengthM: a1 - a0 + pixel, widthM: b1 - b0 + pixelB };
}

/** Ranking score: confidence × contrast (dB) × sqrt(area km²) × min(elongation, 4)/4. */
export const RANK_MAX_ELONGATION = 4;
export function rankScore(s: Pick<Slick, "confidence" | "contrastDb" | "areaKm2" | "elongation">): number {
  return s.confidence * Math.max(0, s.contrastDb) * Math.sqrt(s.areaKm2) * (Math.min(s.elongation, RANK_MAX_ELONGATION) / RANK_MAX_ELONGATION);
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** 8-point compass name for a bearing in degrees. */
export const compass = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// ---- Main ------------------------------------------------------------------

export function detectSlicks(grid: Grid, opts: DetectOptions = {}): Detection {
  const o = {
    medianWindow: MEDIAN_WINDOW, waterMaxDb: WATER_MAX_DB, darkContrastDb: DARK_CONTRAST_DB,
    growContrastDb: GROW_CONTRAST_DB, bgWindow: BG_WINDOW, bgDownsample: BG_DOWNSAMPLE,
    smoothCloseRadius: SMOOTH_CLOSE_RADIUS, minSeedPixels: MIN_SEED_PIXELS, maxGrowM: MAX_GROW_M, landBufferM: LAND_BUFFER_M, morphSize: MORPH_SIZE, minAreaKm2: MIN_AREA_KM2,
    mergeGapM: MERGE_GAP_M, baselineDropDb: BASELINE_DROP_DB,
    ...opts,
  };
  const { width: w, height: h, bbox } = grid;
  const n = w * h;
  const degX = (bbox[2] - bbox[0]) / w, degY = (bbox[3] - bbox[1]) / h;
  const midLat = (bbox[1] + bbox[3]) / 2;
  const pxM = { x: degX * kmPerDegLon(midLat) * 1000, y: degY * 110574 };
  const pixelKm2 = (pxM.x * pxM.y) / 1e6;

  // a. dB + median
  const db = medianFilter(toDb(grid.data), w, h, o.medianWindow);
  const baseline = grid.baselineDb && grid.baselineDb.length === n ? grid.baselineDb : undefined;
  let anomaly: Float32Array | undefined;
  if (baseline) {
    anomaly = new Float32Array(n);
    for (let i = 0; i < n; i++) anomaly[i] = !Number.isNaN(db[i]) && !Number.isNaN(baseline[i]) ? db[i] - baseline[i] : NaN;
  }
  const baselineDark = (i: number) => !baseline || Number.isNaN(baseline[i]) || baseline[i] - db[i] >= o.baselineDropDb;

  // b. water / land
  const water = new Uint8Array(n), land = new Uint8Array(n);
  let waterCount = 0, veryDark = 0;
  for (let i = 0; i < n; i++) {
    const v = db[i];
    if (Number.isNaN(v)) continue;
    if (v < o.waterMaxDb) {
      water[i] = 1; waterCount++;
      if (v < LOW_WIND_DB) veryDark++;
    } else land[i] = 1;
  }
  // Land is only "land" if it is more than speckle: open it first so a few
  // bright pixels (ships, waves) don't punch holes in the sea.
  const r = o.morphSize >> 1;
  const solidLand = open(land, w, h, r);

  // h. land buffer
  const bufPx = Math.ceil(o.landBufferM / Math.min(pxM.x, pxM.y));
  const nearLand = dilate(solidLand, w, h, bufPx);

  // g. low wind
  const lowWindFraction = waterCount ? veryDark / waterCount : 0;
  const lowWind = lowWindFraction > LOW_WIND_FRACTION;
  const flags: string[] = [];
  if (lowWind) flags.push("low wind, unreliable");
  if (!waterCount) flags.push("no water in scene");

  // c. background + hysteresis threshold
  const bg = waterBackground(db, water, w, h, o.bgWindow, o.bgDownsample);
  const seed = new Uint8Array(n), grow = new Uint8Array(n);
  let darkCount = 0;
  for (let i = 0; i < n; i++) {
    if (!water[i] || Number.isNaN(bg[i])) continue;
    const d = bg[i] - db[i];
    if (d >= o.growContrastDb) darkCount++;
    if (nearLand[i]) continue;
    // Change detection: a candidate must also be darker than the temporal
    // baseline (persistent dark features sit in the baseline, so they drop).
    if (d >= o.growContrastDb && baselineDark(i)) grow[i] = 1;
    if (d >= o.darkContrastDb && baselineDark(i)) seed[i] = 1;
  }
  const darkFraction = waterCount ? darkCount / waterCount : 0;
  const allowed = new Uint8Array(n);
  for (let i = 0; i < n; i++) allowed[i] = water[i] && !nearLand[i] ? 1 : 0;

  // d. clean-up: drop speckle seeds, grow, merge fragments, fill holes, smooth
  const mergeR = o.mergeGapM > 0 ? Math.ceil(o.mergeGapM / 2 / Math.min(pxM.x, pxM.y)) : 0;
  const mergeLabel = (m: Uint8Array) => {
    const { labels: lab, count: c } = label(mergeR ? dilate(m, w, h, mergeR) : m, w, h);
    for (let i = 0; i < n; i++) if (!m[i]) lab[i] = 0;
    return { lab, c };
  };
  // Only strong seed regions grow, and not further than maxGrowM from their seed.
  let mask = hysteresis(dropSmallRegions(seed, w, h, o.minSeedPixels), grow, w, h, o.maxGrowM, pxM.x, pxM.y);
  const filled = fillHoles(mergeLabel(mask).lab, w, h);
  for (let i = 0; i < n; i++) mask[i] = filled[i] ? 1 : 0;
  mask = close(mask, w, h, o.smoothCloseRadius);
  for (let i = 0; i < n; i++) if (!allowed[i] && !filled[i]) mask[i] = 0; // smoothing must not grow onto land
  const { lab: raw, c: count } = mergeLabel(mask);
  const localMean = bg;

  // e./f. blob stats
  const xs: number[][] = Array.from({ length: count + 1 }, () => []);
  const ys: number[][] = Array.from({ length: count + 1 }, () => []);
  const sumDb = new Float64Array(count + 1), sumLocal = new Float64Array(count + 1);
  const cntLocal = new Int32Array(count + 1);
  for (let i = 0; i < n; i++) {
    const l = raw[i];
    if (!l) continue;
    xs[l].push(i % w); ys[l].push((i / w) | 0);
    sumDb[l] += db[i];
    if (!Number.isNaN(localMean[i])) { sumLocal[l] += localMean[i]; cntLocal[l]++; }
  }
  const labels = new Int32Array(n);
  const keep = new Int32Array(count + 1);
  const slicks: Slick[] = [];
  for (let l = 1; l <= count; l++) {
    const px = xs[l].length;
    if (!px) continue;
    const areaKm2 = px * pixelKm2;
    if (areaKm2 < o.minAreaKm2) continue;
    let cx = 0, cy = 0;
    for (let k = 0; k < px; k++) { cx += xs[l][k]; cy += ys[l][k]; }
    cx /= px; cy /= px;
    const meanDb = sumDb[l] / px;
    const contrastDb = cntLocal[l] ? sumLocal[l] / cntLocal[l] - meanDb : 0;
    const elongation = elongationOf(xs[l], ys[l], pxM.x, pxM.y);
    const axes = axesOf(xs[l], ys[l], pxM.x, pxM.y);
    const corners: [number, number][] = [];
    for (let k = 0; k < px; k++) {
      const x = xs[l][k], y = ys[l][k];
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        corners.push([bbox[0] + (x + dx) * degX, bbox[3] - (y + dy) * degY]);
      }
    }
    const hull = convexHull(corners);
    const id = slicks.length + 1;
    keep[l] = id;
    slicks.push({
      id,
      areaKm2: round(areaKm2, 4),
      pixels: px,
      centroid: { lat: round(bbox[3] - (cy + 0.5) * degY, 6), lon: round(bbox[0] + (cx + 0.5) * degX, 6) },
      meanDb: round(meanDb, 2),
      contrastDb: round(contrastDb, 2),
      elongation: round(elongation, 2),
      orientationDeg: round(axes.orientationDeg, 1),
      lengthKm: round(axes.lengthM / 1000, 3),
      widthKm: round(axes.widthM / 1000, 3),
      confidence: round(confidenceOf(contrastDb, areaKm2, elongation, lowWind) * (1 - darkFraction), 2),
      flags: lowWind ? ["low wind"] : [],
      polygon: [...hull, hull[0]].map(([a, b]) => [round(a, 6), round(b, 6)]),
    });
  }
  for (let i = 0; i < n; i++) if (raw[i]) labels[i] = keep[raw[i]];

  const det: Detection = { slicks, flags, waterFraction: waterCount / n, lowWindFraction, darkFraction, db, labels };
  if (anomaly) det.anomaly = anomaly;
  return det;
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
