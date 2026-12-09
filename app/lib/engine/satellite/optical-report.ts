/** Writes Sentinel-2 optical change outputs: before.png, after.png, change.png, summary.json. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import type { OpticalImage, OpticalScene, ChangeResult } from "./optical";
import { TRUE_COLOR_SCALE, DNBR_THRESHOLD, DNDVI_THRESHOLD } from "./optical";

function clip255(v: number): number {
  return Math.round(255 * Math.min(1, Math.max(0, v)));
}

function trueColorPng(img: OpticalImage): Buffer {
  const { width: w, height: h, red, green, blue } = img;
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const r = red[i], g = green[i], b = blue[i];
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      png.data[o] = png.data[o + 1] = png.data[o + 2] = 60;
    } else {
      png.data[o] = clip255(r * TRUE_COLOR_SCALE);
      png.data[o + 1] = clip255(g * TRUE_COLOR_SCALE);
      png.data[o + 2] = clip255(b * TRUE_COLOR_SCALE);
    }
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

function changePng(img: OpticalImage, result: ChangeResult): Buffer {
  const { width: w, height: h } = img;
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (result.labels[i]) { png.data[o] = 220; png.data[o + 1] = 40; png.data[o + 2] = 40; }
    else { png.data[o] = 235; png.data[o + 1] = 235; png.data[o + 2] = 235; }
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

export interface OpticalSummary {
  point: { lat: number; lon: number };
  before: OpticalScene & { width: number; height: number; resolutionM: number; bbox: OpticalImage["bbox"] };
  after: OpticalScene & { width: number; height: number; resolutionM: number; bbox: OpticalImage["bbox"] };
  thresholds: { dnbr: number; dndvi: number };
  regions: ChangeResult["regions"];
}

export function writeOpticalReport(
  dir: string, point: { lat: number; lon: number },
  beforeScene: OpticalScene, beforeImg: OpticalImage,
  afterScene: OpticalScene, afterImg: OpticalImage,
  result: ChangeResult,
): OpticalSummary {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "before.png"), trueColorPng(beforeImg));
  writeFileSync(path.join(dir, "after.png"), trueColorPng(afterImg));
  writeFileSync(path.join(dir, "change.png"), changePng(afterImg, result));

  const scene = (s: OpticalScene, img: OpticalImage) => ({
    ...s,
    width: img.width, height: img.height,
    resolutionM: Math.round(img.resolutionM * 10) / 10, bbox: img.bbox,
  });
  const summary: OpticalSummary = {
    point,
    before: scene(beforeScene, beforeImg),
    after: scene(afterScene, afterImg),
    thresholds: { dnbr: DNBR_THRESHOLD, dndvi: DNDVI_THRESHOLD },
    regions: result.regions,
  };
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  return summary;
}
