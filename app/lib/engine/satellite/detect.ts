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
/** Dark spot: at least this many dB below the local water mean. */
export const DARK_CONTRAST_DB = 3;
/** Window (pixels, odd) for the local water mean. */
export const LOCAL_WINDOW = 51;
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
// -----------------------------------------------------------------------------

export interface Grid {
  width: number;
  height: number;
  /** Linear sigma0. NaN = no data; 0 = below noise floor (clamped to MIN_DB). */
  data: Float32Array;
  bbox: BBox;
}

export interface Slick {
  id: number;
  areaKm2: number;
  pixels: number;
  centroid: { lat: number; lon: number };
  meanDb: number;
  /** Surrounding local water mean minus slick mean (dB, positive = darker). */
  contrastDb: number;
  /** Major/minor axis ratio from second moments (1 = round). */
  elongation: number;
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
  /** Filtered dB image (for rendering). */
  db: Float32Array;
  /** Slick label per pixel (0 = none, else Slick.id). */
  labels: Int32Array;
}

export interface DetectOptions {
  medianWindow?: number;
  waterMaxDb?: number;
  darkContrastDb?: number;
  localWindow?: number;
  landBufferM?: number;
  morphSize?: number;
  minAreaKm2?: number;
  mergeGapM?: number;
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

// ---- Main ------------------------------------------------------------------

export function detectSlicks(grid: Grid, opts: DetectOptions = {}): Detection {
  const o = {
    medianWindow: MEDIAN_WINDOW, waterMaxDb: WATER_MAX_DB, darkContrastDb: DARK_CONTRAST_DB,
    localWindow: LOCAL_WINDOW, landBufferM: LAND_BUFFER_M, morphSize: MORPH_SIZE, minAreaKm2: MIN_AREA_KM2,
    mergeGapM: MERGE_GAP_M,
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

  // c. dark spots vs local water mean
  const lr = o.localWindow >> 1;
  const sumS = integral(w, h, (i) => (water[i] ? db[i] : 0));
  const cntS = integral(w, h, (i) => water[i]);
  const localMean = new Float32Array(n).fill(NaN);
  const candidate = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!water[i]) continue;
      const c = boxSum(cntS, w, h, x, y, lr);
      if (!c) continue;
      const m = boxSum(sumS, w, h, x, y, lr) / c;
      localMean[i] = m;
      if (!nearLand[i] && db[i] <= m - o.darkContrastDb) candidate[i] = 1;
    }
  }

  // d. clean-up + label
  let mask = close(open(candidate, w, h, r), w, h, r);
  for (let i = 0; i < n; i++) if (!water[i] || nearLand[i]) mask[i] = 0; // closing must not grow onto land
  // Merge nearby fragments: label a dilated copy, then keep labels only on
  // the original candidate pixels.
  const mergeR = o.mergeGapM > 0 ? Math.ceil(o.mergeGapM / 2 / Math.min(pxM.x, pxM.y)) : 0;
  const { labels: raw, count } = label(mergeR ? dilate(mask, w, h, mergeR) : mask, w, h);
  for (let i = 0; i < n; i++) if (!mask[i]) raw[i] = 0;
  mask = new Uint8Array(0);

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
      confidence: confidenceOf(contrastDb, areaKm2, elongation, lowWind),
      flags: lowWind ? ["low wind"] : [],
      polygon: [...hull, hull[0]].map(([a, b]) => [round(a, 6), round(b, 6)]),
    });
  }
  for (let i = 0; i < n; i++) if (raw[i]) labels[i] = keep[raw[i]];

  return { slicks, flags, waterFraction: waterCount / n, lowWindFraction, db, labels };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
