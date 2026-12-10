/**
 * Slide-ready Akaso change-region close-up (region #4: 0.215 km², 0.33 km @
 * 312° from the wellhead). Region #4's outline is a fixed feature derived from
 * the original before/after detection (2022-02-21 → 2022-12-23); the before
 * PANEL instead uses the least-hazy scene in 2021-11-15..2022-01-31 (≥95%
 * valid AOI preferred, lowest mean AOT). Both panels share one 2–98% stretch
 * and carry the wellhead cross, region outline, scale bar and north arrow.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import sharp from "sharp";
import {
  fetchOptical, fetchSclAot, detectOpticalChange, searchOpticalScenes, sclValidFraction, meanAotValid,
  type OpticalImage, type OpticalScene,
} from "../lib/engine/satellite/optical";

const ROOT = path.resolve(import.meta.dirname, "..");
const env = path.join(ROOT, ".env.local");
if (existsSync(env)) process.loadEnvFile(env);

const OUT = path.join(ROOT, "scripts/out/2021-12-01_2022-12-01-4.52797-6.95767-optical");
const summary = JSON.parse(readFileSync(path.join(OUT, "summary.json"), "utf8"));
const point = summary.point as { lat: number; lon: number };
const bbox = summary.before.bbox as [number, number, number, number];
const W = summary.before.width, H = summary.before.height, RES = summary.before.resolutionM;

const TARGET = { lat: 4.529936, lon: 6.955441 }; // fixed region #4 centroid
const CROP_M = 1500, SCALE = 4;
const BEFORE_FROM = "2021-11-15", BEFORE_TO = "2022-01-31";
const MIN_VALID = 0.95;

function toPx(lat: number, lon: number) {
  return { x: ((lon - bbox[0]) / (bbox[2] - bbox[0])) * W, y: ((bbox[3] - lat) / (bbox[3] - bbox[1])) * H };
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function quantile(vals: number[], p: number): number {
  const s = [...vals].sort((a, b) => a - b);
  if (!s.length) return 0;
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

async function selectBeforeScene(): Promise<{ scene: OpticalScene; aot: number; valid: number }> {
  const scenes = await searchOpticalScenes(bbox, BEFORE_FROM, BEFORE_TO);
  const cands: { scene: OpticalScene; aot: number; valid: number }[] = [];
  for (const s of scenes) {
    const { scl, aot } = await fetchSclAot(s, bbox);
    const valid = sclValidFraction(scl);
    cands.push({ scene: s, valid, aot: meanAotValid(scl, aot) });
  }
  cands.sort((a, b) => (a.scene.date < b.scene.date ? -1 : 1));
  for (const c of cands) {
    process.stdout.write(`     ${c.scene.date}  ${(c.valid * 100).toFixed(1)}%  AOT ${Number.isNaN(c.aot) ? "—" : c.aot.toFixed(3)}${c.valid >= MIN_VALID ? "  ✓" : ""}\n`);
  }
  const full = cands.filter((c) => c.valid >= MIN_VALID);
  if (full.length) return full.sort((a, b) => a.aot - b.aot)[0];
  console.warn(`   warning: no scene reached ${MIN_VALID * 100}% valid AOI — using best-available`);
  const usable = cands.filter((c) => !Number.isNaN(c.aot));
  return (usable.length ? usable : cands).sort((a, b) => b.valid - a.valid || a.aot - b.aot)[0];
}

function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function cropLums(img: OpticalImage, x0: number, y0: number, cw: number, ch: number): number[] {
  const lums: number[] = [];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = (y0 + y) * W + (x0 + x);
    const r = img.red[i], g = img.green[i], b = img.blue[i];
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  return lums;
}

function renderPanel(img: OpticalImage, x0: number, y0: number, cw: number, ch: number, p2: number, p98: number): Buffer {
  const range = p98 - p2 || 1;
  const png = new PNG({ width: cw * SCALE, height: ch * SCALE });
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = (y0 + y) * W + (x0 + x);
    const r = img.red[i], g = img.green[i], b = img.blue[i];
    let R: number, G: number, B: number;
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) R = G = B = 80;
    else { R = clamp(Math.round((255 * (r - p2)) / range), 0, 255); G = clamp(Math.round((255 * (g - p2)) / range), 0, 255); B = clamp(Math.round((255 * (b - p2)) / range), 0, 255); }
    for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) {
      const o = ((y * SCALE + dy) * cw * SCALE + (x * SCALE + dx)) * 4;
      png.data[o] = R; png.data[o + 1] = G; png.data[o + 2] = B; png.data[o + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function xml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function overlaySvg(hullPts: [number, number][], wx: number, wy: number): Promise<Buffer> {
  const S = 600;
  const poly = hullPts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const arm = 16, w = 3;
  const svg = `<svg width="${S}" height="${S}" xmlns="http://www.w3.org/2000/svg">
  <polygon points="${poly}" fill="none" stroke="#e12c2f" stroke-width="2" stroke-linejoin="round" stroke-opacity="0.95"/>
  <line x1="${wx - arm}" y1="${wy}" x2="${wx + arm}" y2="${wy}" stroke="#ffcf00" stroke-width="${w}"/>
  <line x1="${wx}" y1="${wy - arm}" x2="${wx}" y2="${wy + arm}" stroke="#ffcf00" stroke-width="${w}"/>
  <rect x="20" y="${S - 74}" width="132" height="52" rx="3" fill="#ffffff" fill-opacity="0.9"/>
  <line x1="32" y1="${S - 46}" x2="132" y2="${S - 46}" stroke="#111111" stroke-width="3"/>
  <line x1="32" y1="${S - 54}" x2="32" y2="${S - 38}" stroke="#111111" stroke-width="3"/>
  <line x1="132" y1="${S - 54}" x2="132" y2="${S - 38}" stroke="#111111" stroke-width="3"/>
  <text x="82" y="${S - 18}" text-anchor="middle" font-family="Arial, 'Helvetica Neue', sans-serif" font-size="16" fill="#111111">250 m</text>
  <rect x="${S - 84}" y="16" width="68" height="76" rx="3" fill="#ffffff" fill-opacity="0.9"/>
  <polygon points="${S - 50},30 ${S - 66},58 ${S - 34},58" fill="#111111"/>
  <rect x="${S - 54}" y="52" width="8" height="26" fill="#111111"/>
  <text x="${S - 50}" y="86" text-anchor="middle" font-family="Arial, 'Helvetica Neue', sans-serif" font-size="16" fill="#111111">N</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function textSvg(text: string, width: number, height: number, fontSize: number, weight = 500): Promise<Buffer> {
  const y = Math.round(height / 2 + fontSize * 0.35);
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <text x="${width / 2}" y="${y}" text-anchor="middle" font-family="'Helvetica Neue', Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}" fill="#141414">${xml(text)}</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function main() {
  // Region #4 (fixed): outline from the original before/after detection.
  const origScene = (s: { id: string; datetime: string; date: string; cloudCover: number }) => ({ id: s.id, datetime: s.datetime, date: s.date, cloudCover: s.cloudCover });
  const origBefore = await fetchOptical(origScene(summary.before), bbox);
  const after = await fetchOptical(origScene(summary.after), bbox);
  const det = detectOpticalChange(origBefore, after, { point, minAreaKm2: 0.05 });
  let regionId = 0, dist = Infinity, region = det.regions[0];
  for (const r of det.regions) {
    const d = Math.hypot(r.centroid.lat - TARGET.lat, r.centroid.lon - TARGET.lon);
    if (d < dist) { dist = d; regionId = r.id; region = r; }
  }
  console.log(`region #4 → id ${regionId}: ${region.areaKm2} km² @ ${region.bearingDeg}° (${region.centroid.lat}, ${region.centroid.lon})`);

  // Before panel: least-hazy scene.
  const beforeSel = await selectBeforeScene();
  const newBefore = await fetchOptical(beforeSel.scene, bbox);

  // crop box centred on region #4
  const pc = toPx(region.centroid.lat, region.centroid.lon);
  const half = CROP_M / 2 / RES;
  const x0 = Math.round(pc.x - half), y0 = Math.round(pc.y - half);
  const cw = Math.round(CROP_M / RES), ch = Math.round(CROP_M / RES);

  // shared 2–98 percentile over both panels
  const lums = cropLums(newBefore, x0, y0, cw, ch).concat(cropLums(after, x0, y0, cw, ch));
  const p2 = quantile(lums, 0.02), p98 = quantile(lums, 0.98);

  const beforeRaw = renderPanel(newBefore, x0, y0, cw, ch, p2, p98);
  const afterRaw = renderPanel(after, x0, y0, cw, ch, p2, p98);

  // region #4 hull + wellhead in panel coordinates
  const corners: [number, number][] = [];
  for (let i = 0; i < det.labels.length; i++) if (det.labels[i] === regionId) {
    const fx = i % W, fy = (i / W) | 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) corners.push([(fx + dx - x0) * SCALE, (fy + dy - y0) * SCALE]);
  }
  const hull = convexHull(corners);
  const wp = toPx(point.lat, point.lon);
  const wx = (wp.x - x0) * SCALE, wy = (wp.y - y0) * SCALE;

  const overlayBuf = await overlaySvg(hull, wx, wy);
  const panelBefore = await sharp(beforeRaw).composite([{ input: overlayBuf, left: 0, top: 0 }]).png().toBuffer();
  const panelAfter = await sharp(afterRaw).composite([{ input: overlayBuf, left: 0, top: 0 }]).png().toBuffer();
  writeFileSync(path.join(OUT, "akaso-zoom-before.png"), panelBefore);
  writeFileSync(path.join(OUT, "akaso-zoom-after.png"), panelAfter);

  const PANEL = 600, PAD = 40, GUTTER = 40, TITLE_H = 66, CAPTION_H = 58;
  const slideW = PAD + PANEL + GUTTER + PANEL + PAD;
  const IMG_TOP = TITLE_H + 8;
  const CAPTION_TOP = IMG_TOP + PANEL + 16;
  const slideH = CAPTION_TOP + CAPTION_H;

  const titleBefore = await textSvg(`BEFORE — ${beforeSel.scene.date}`, PANEL, TITLE_H, 22, 600);
  const titleAfter = await textSvg(`AFTER — ${summary.after.date} (spill active)`, PANEL, TITLE_H, 22, 600);
  const caption = await textSvg("Akaso Well 4 · NOSDRA-confirmed spill, Oct–Dec 2022 · Sentinel-2", slideW - 60, CAPTION_H, 18, 500);

  const slide = await sharp({ create: { width: slideW, height: slideH, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } })
    .composite([
      { input: titleBefore, left: PAD, top: 0 },
      { input: titleAfter, left: PAD + PANEL + GUTTER, top: 0 },
      { input: panelBefore, left: PAD, top: IMG_TOP },
      { input: panelAfter, left: PAD + PANEL + GUTTER, top: IMG_TOP },
      { input: caption, left: 30, top: CAPTION_TOP },
    ])
    .png().toBuffer();
  writeFileSync(path.join(OUT, "akaso-slide.png"), slide);

  const demoDir = path.join(ROOT, "public", "demo");
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, "akaso-slide.png"), slide);

  console.log(`\n  before ${beforeSel.scene.date} (AOT ${beforeSel.aot.toFixed(3)}, ${(beforeSel.valid * 100).toFixed(1)}% valid) → after ${summary.after.date}`);
  console.log(`  slide ${slideW}x${slideH} → ${path.relative(ROOT, path.join(demoDir, "akaso-slide.png"))}`);
}

main().catch((e) => { console.error(e); process.exit(1); });