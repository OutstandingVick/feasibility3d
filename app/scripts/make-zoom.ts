/**
 * Slide-ready close-up of one Akaso change region (#4: 0.215 km², 0.33 km @
 * 312° from the point). Re-fetches the before/after Sentinel-2 scenes over the
 * AOI, recomputes the change mask to get the region outline, then renders:
 *   akaso-zoom-before.png / akaso-zoom-after.png — 1.5 km crop, 4x nearest,
 *      each contrast-stretched to its own 2–98 percentile.
 *   akaso-zoom-overlay.png — after crop + region outline (red) + wellhead
 *      (yellow cross) + 250 m scale bar + north arrow.
 *   akaso-slide.png — side-by-side with labels.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { fetchOptical, detectOpticalChange } from "../lib/engine/satellite/optical";
import type { OpticalImage } from "../lib/engine/satellite/optical";

const ROOT = path.resolve(import.meta.dirname, "..");
const env = path.join(ROOT, ".env.local");
if (existsSync(env)) process.loadEnvFile(env);

const OUT = path.join(ROOT, "scripts/out/2021-12-01_2022-12-01-4.52797-6.95767-optical");
const summary = JSON.parse(readFileSync(path.join(OUT, "summary.json"), "utf8"));
const point = summary.point as { lat: number; lon: number };
const bbox = summary.before.bbox as [number, number, number, number];
const W = summary.before.width, H = summary.before.height, RES = summary.before.resolutionM;

// The region of interest: 0.215 km², 0.33 km @ ~312° (task calls it "#4").
const TARGET = { lat: 4.529936, lon: 6.955441 };
const CROP_M = 1500; // 1.5 km box
const SCALE = 4; // upscale factor

// ---- geometry --------------------------------------------------------------
function toPx(lat: number, lon: number) {
  const x = ((lon - bbox[0]) / (bbox[2] - bbox[0])) * W;
  const y = ((bbox[3] - lat) / (bbox[3] - bbox[1])) * H;
  return { x, y };
}
function quantile(vals: number[], p: number): number {
  const s = [...vals].sort((a, b) => a - b);
  if (!s.length) return 0;
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}
const cl = (v: number) => Math.round(Math.max(0, Math.min(255, v)));

// ---- rendering -------------------------------------------------------------
interface Canvas { width: number; height: number; data: Buffer; }
interface Crop extends Canvas { x0: number; y0: number; cw: number; ch: number; }

function renderCrop(img: OpticalImage, cx: number, cy: number): Crop {
  const half = CROP_M / 2 / RES;
  const x0 = Math.max(0, Math.round(cx - half));
  const y0 = Math.max(0, Math.round(cy - half));
  const cw = Math.min(W, x0 + Math.round(CROP_M / RES)) - x0;
  const ch = Math.min(H, y0 + Math.round(CROP_M / RES)) - y0;
  const { red, green, blue } = img;
  // 2–98 percentile of luminance, one transform shared by R/G/B (keeps colour).
  const L: number[] = [];
  for (let y = y0; y < y0 + ch; y++) for (let x = x0; x < x0 + cw; x++) {
    const i = y * W + x;
    const r = red[i], g = green[i], b = blue[i];
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) L.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const p2 = quantile(L, 0.02), p98 = quantile(L, 0.98), range = p98 - p2 || 1;
  const data = Buffer.alloc(cw * SCALE * ch * SCALE * 4);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = (y0 + y) * W + (x0 + x);
    const r = red[i], g = green[i], b = blue[i];
    let R: number, G: number, B: number;
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) R = G = B = 80;
    else { R = cl((255 * (r - p2)) / range); G = cl((255 * (g - p2)) / range); B = cl((255 * (b - p2)) / range); }
    for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) {
      const o = ((y * SCALE + dy) * cw * SCALE + (x * SCALE + dx)) * 4;
      data[o] = R; data[o + 1] = G; data[o + 2] = B; data[o + 3] = 255;
    }
  }
  return { width: cw * SCALE, height: ch * SCALE, data, x0, y0, cw, ch };
}

function fill(iv: Canvas, x: number, y: number, c: [number, number, number]) {
  for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) {
    const o = ((y * SCALE + dy) * iv.width + (x * SCALE + dx)) * 4;
    iv.data[o] = c[0]; iv.data[o + 1] = c[1]; iv.data[o + 2] = c[2]; iv.data[o + 3] = 255;
  }
}

// ---- 5x7 bitmap font (uppercase + digits + needed symbols) -----------------
const FU = 5, FH = 7;
const GLYPH: Record<string, string[]> = {
  "0": ["01110","10001","10011","10101","11001","10001","01110"],
  "1": ["00100","01100","00100","00100","00100","00100","01110"],
  "2": ["01110","10001","00001","00010","00100","01000","11111"],
  "3": ["11111","00010","00100","00010","00001","10001","01110"],
  "4": ["00010","00110","01010","10010","11111","00010","00010"],
  "5": ["11111","10000","11110","00001","00001","10001","01110"],
  "6": ["00110","01000","10000","11110","10001","10001","01110"],
  "7": ["11111","00001","00010","00100","01000","01000","01000"],
  "8": ["01110","10001","10001","01110","10001","10001","01110"],
  "9": ["01110","10001","10001","01111","00001","00010","01100"],
  "A": ["01110","10001","10001","11111","10001","10001","10001"],
  "B": ["11110","10001","10001","11110","10001","10001","11110"],
  "C": ["01110","10001","10000","10000","10000","10001","01110"],
  "D": ["11100","10010","10001","10001","10001","10010","11100"],
  "E": ["11111","10000","10000","11110","10000","10000","11111"],
  "F": ["11111","10000","10000","11110","10000","10000","10000"],
  "G": ["01110","10001","10000","10111","10001","10001","01111"],
  "I": ["01110","00100","00100","00100","00100","00100","01110"],
  "L": ["10000","10000","10000","10000","10000","10000","11111"],
  "M": ["10001","11011","10101","10101","10001","10001","10001"],
  "N": ["10001","11001","10101","10011","10001","10001","10001"],
  "O": ["01110","10001","10001","10001","10001","10001","01110"],
  "R": ["11110","10001","10001","11110","10100","10010","10001"],
  "S": ["01111","10000","10000","01110","00001","00001","11110"],
  "T": ["11111","00100","00100","00100","00100","00100","00100"],
  "U": ["10001","10001","10001","10001","10001","10001","01110"],
  "V": ["10001","10001","10001","10001","10001","01010","00100"],
  "W": ["10001","10001","10001","10101","10101","10101","01010"],
  "Y": ["10001","10001","01010","00100","00100","00100","00100"],
  " ": ["00000","00000","00000","00000","00000","00000","00000"],
  "-": ["00000","00000","00000","11111","00000","00000","00000"],
  ".": ["00000","00000","00000","00000","00000","00110","00110"],
  ":": ["00000","00110","00110","00000","00110","00110","00000"],
  "(": ["00010","00100","01000","01000","01000","00100","00010"],
  ")": ["01000","00100","00010","00010","00010","00100","01000"],
  "|": ["00100","00100","00100","00100","00100","00100","00100"],
};

function textWidth(text: string, s: number) {
  return text.length * (FU + 1) * s - s;
}
function drawText(iv: Canvas, text: string, x: number, y: number, s: number, c: [number, number, number]) {
  let cx = x;
  for (const ch of text.toUpperCase()) {
    const rows = GLYPH[ch] ?? GLYPH[" "];
    for (let r = 0; r < FH; r++) for (let gx = 0; gx < FU; gx++) {
      if (rows[r][gx] === "1") {
        for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
          const o = ((y + r * s + dy) * iv.width + (cx + gx * s + dx)) * 4;
          iv.data[o] = c[0]; iv.data[o + 1] = c[1]; iv.data[o + 2] = c[2]; iv.data[o + 3] = 255;
        }
      }
    }
    cx += (FU + 1) * s;
  }
}

// ---- drawing ---------------------------------------------------------------
const RED: [number, number, number] = [235, 45, 50];
const YELLOW: [number, number, number] = [255, 210, 0];

async function main() {
  const beforeScene = { id: summary.before.id, datetime: summary.before.datetime, date: summary.before.date, cloudCover: summary.before.cloudCover };
  const afterScene = { id: summary.after.id, datetime: summary.after.datetime, date: summary.after.date, cloudCover: summary.after.cloudCover };

  process.stdout.write("fetching before … ");
  const before = await fetchOptical(beforeScene, bbox);
  console.log("done");
  process.stdout.write("fetching after  … ");
  const after = await fetchOptical(afterScene, bbox);
  console.log("done");

  const res = detectOpticalChange(before, after, { point, minAreaKm2: 0.05 });
  // find region closest to the target centroid
  let regionId = 0, best = Infinity, region = res.regions[0];
  for (const r of res.regions) {
    const d = Math.hypot(r.centroid.lat - TARGET.lat, r.centroid.lon - TARGET.lon);
    if (d < best) { best = d; regionId = r.id; region = r; }
  }
  console.log(`region #4 → id ${regionId}, ${region.areaKm2} km² @ ${region.bearingDeg}° (${region.centroid.lat}, ${region.centroid.lon})`);

  const { x: cx, y: cy } = toPx(region.centroid.lat, region.centroid.lon);
  const { x: px, y: py } = toPx(point.lat, point.lon);

  const beforeCrop = renderCrop(before, cx, cy);
  const afterCrop = renderCrop(after, cx, cy);

  const writePng = (name: string, w: number, h: number, data: Buffer) => {
    const img = new PNG({ width: w, height: h });
    data.copy(img.data);
    writeFileSync(path.join(OUT, name), PNG.sync.write(img));
  };

  writePng("akaso-zoom-before.png", beforeCrop.width, beforeCrop.height, beforeCrop.data);
  writePng("akaso-zoom-after.png", afterCrop.width, afterCrop.height, afterCrop.data);

  // overlay: after crop + region outline + wellhead + scale + north
  const overlay = { width: afterCrop.width, height: afterCrop.height, data: Buffer.from(afterCrop.data) };

  for (let y = 0; y < afterCrop.ch; y++) for (let x = 0; x < afterCrop.cw; x++) {
    const fx = afterCrop.x0 + x, fy = afterCrop.y0 + y;
    if (res.labels[fy * W + fx] !== regionId) continue;
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = fx + dx, ny = fy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || res.labels[ny * W + nx] !== regionId) { edge = true; break; }
    }
    if (edge) fill(overlay, x, y, RED);
  }

  // wellhead cross (yellow)
  const wx = Math.round((px - afterCrop.x0) * SCALE + SCALE / 2);
  const wy = Math.round((py - afterCrop.y0) * SCALE + SCALE / 2);
  const arm = Math.round(0.02 * afterCrop.width), thick = Math.max(2, arm / 4);
  for (let k = -arm; k <= arm; k++) {
    for (let t = -thick; t <= thick; t++) {
      const set = (X: number, Y: number) => { if (X >= 0 && Y >= 0 && X < overlay.width && Y < overlay.height) { const o = (Y * overlay.width + X) * 4; overlay.data[o] = YELLOW[0]; overlay.data[o + 1] = YELLOW[1]; overlay.data[o + 2] = YELLOW[2]; overlay.data[o + 3] = 255; } };
      set(wx + k, wy + t); set(wx + t, wy + k);
    }
  }

  drawScaleBar(overlay);
  drawNorthArrow(overlay);
  writePng("akaso-zoom-overlay.png", overlay.width, overlay.height, overlay.data);

  // slide: side-by-side with labels
  const margin = 20, gutter = 24, labelH = 56, pad = 18;
  const slideW = margin + beforeCrop.width + gutter + afterCrop.width + margin;
  const slideH = labelH + beforeCrop.height + pad;
  const slide = { width: slideW, height: slideH, data: Buffer.alloc(slideW * slideH * 4, 255) };
  const blit = (src: Crop, ox: number, oy: number) => {
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
      const s = (y * src.width + x) * 4, d = ((oy + y) * slideW + (ox + x)) * 4;
      slide.data[d] = src.data[s]; slide.data[d + 1] = src.data[s + 1]; slide.data[d + 2] = src.data[s + 2]; slide.data[d + 3] = 255;
    }
  };
  const bx = margin, ax = margin + beforeCrop.width + gutter;
  blit(beforeCrop, bx, labelH);
  blit(afterCrop, ax, labelH);

  const label = (txt: string, cxLabel: number) => {
    const s = 2, wpx = textWidth(txt, s);
    drawText(slide, txt, cxLabel - Math.round(wpx / 2), Math.round((labelH - FH * s) / 2), s, [20, 20, 20]);
  };
  const title = (txt: string, cxLabel: number) => {
    const s = 2, wpx = textWidth(txt, s);
    drawText(slide, txt, cxLabel - Math.round(wpx / 2), Math.round((labelH - FH * s) / 2) - FH * 2, s, [20, 20, 20]);
  };
  title("BEFORE", bx + beforeCrop.width / 2);
  label(`(${summary.before.date})`, bx + beforeCrop.width / 2);
  title("AFTER", ax + afterCrop.width / 2);
  label(`(${summary.after.date})`, ax + afterCrop.width / 2);
  writePng("akaso-slide.png", slideW, slideH, slide.data);

  console.log(`\nwrote akaso-zoom-before.png, akaso-zoom-after.png, akaso-zoom-overlay.png, akaso-slide.png`);
  console.log(path.relative(ROOT, OUT));
}

function drawScaleBar(iv: Canvas) {
  const barPx = Math.round((250 / RES) * SCALE); // 250 m
  const h = 40, bx = 20, by = iv.height - h - 20;
  for (let y = by - 6; y < iv.height - 10; y++) for (let x = bx - 6; x < bx + barPx + 70; x++) {
    if (x < 0 || y < 0 || x >= iv.width || y >= iv.height) continue;
    const o = (y * iv.width + x) * 4;
    iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 255; iv.data[o + 3] = 255;
  }
  const yb = by + 8;
  for (let x = bx; x < bx + barPx; x++) { const o = (yb * iv.width + x) * 4; iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 0; }
  for (let x = bx; x < bx + 6; x++) { const o = ((yb - 8) * iv.width + x) * 4; iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 0; }
  for (let x = bx + barPx - 6; x < bx + barPx; x++) { const o = ((yb - 8) * iv.width + x) * 4; iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 0; }
  drawText(iv, "250 m", bx, yb + 8, 2, [0, 0, 0]);
}

function drawNorthArrow(iv: Canvas) {
  const cx = iv.width - 50, cy = 50, r = 22;
  for (let y = cy - r - 14; y <= cy + r + 6; y++) for (let x = cx - r - 18; x <= cx + r + 18; x++) {
    if (x < 0 || y < 0 || x >= iv.width || y >= iv.height) continue;
    const o = (y * iv.width + x) * 4;
    iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 255; iv.data[o + 3] = 255;
  }
  // filled arrowhead pointing up + stem
  for (let dy = 0; dy <= r; dy++) for (let dx = -Math.round(dy * 0.5); dx <= Math.round(dy * 0.5); dx++) {
    const X = cx + dx, Y = cy - r + dy;
    const o = (Y * iv.width + X) * 4; iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 0; iv.data[o + 3] = 255;
  }
  for (let dy = 0; dy <= r; dy++) for (let dx = -3; dx <= 3; dx++) {
    const X = cx + dx, Y = cy + dy;
    const o = (Y * iv.width + X) * 4; iv.data[o] = iv.data[o + 1] = iv.data[o + 2] = 0; iv.data[o + 3] = 255;
  }
  drawText(iv, "N", cx - 5, cy - r - 24, 2, [0, 0, 0]);
}

main().catch((e) => { console.error(e); process.exit(1); });
