/** Writes per-scene outputs: radar.png, overlay.png, slicks.geojson, summary.json. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import type { Scene } from "./catalog";
import type { Detection } from "./detect";
import type { Raster } from "./fetch";
import { compass, rankScore } from "./detect";
import { bearingDeg, haversineKm } from "./geo";

/** dB range mapped to black..white in radar.png. */
export const DISPLAY_MIN_DB = -30;
export const DISPLAY_MAX_DB = 0;
/** Anomaly (scene − baseline dB) that maps to full blue in anomaly.png. */
export const ANOMALY_MIN_DB = 6;

export interface Point { lat: number; lon: number }

export interface SceneSummary {
  scene: Scene & { resolutionM: number; width: number; height: number; bbox: Raster["bbox"] };
  reportedPoint: Point;
  flags: string[];
  waterFraction: number;
  lowWindFraction: number;
  /** Share of water pixels at least GROW_CONTRAST_DB below background (confidence × (1 - this)). */
  darkFraction: number;
  /** Number of baseline scenes (same orbit) used for change detection; set when baseline is on. */
  baselineScenes?: number;
  /** distance, bearing and compass direction are from the reported point to the slick centroid. */
  slicks: (Omit<Detection["slicks"][number], "polygon"> & {
    distanceKm: number; bearingDeg: number; direction: string; score: number;
    /** Number of scenes with a slick centroid within PERSIST_KM (set by the CLI). */
    seenInScenes?: number;
  })[];
}

export function outDir(baseDir: string, date: string, p: Point, orbit?: string) {
  const suffix = orbit && orbit !== "UNKNOWN" ? `-${orbit.toLowerCase()}` : "";
  return path.join(baseDir, `${date}-${p.lat}-${p.lon}${suffix}`);
}

function grey(db: number) {
  if (Number.isNaN(db)) return 0;
  const t = (db - DISPLAY_MIN_DB) / (DISPLAY_MAX_DB - DISPLAY_MIN_DB);
  return Math.round(255 * Math.min(1, Math.max(0, t)));
}

function png(w: number, h: number, paint: (i: number, px: Buffer, o: number) => void): Buffer {
  const img = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) paint(i, img.data, i * 4);
  return PNG.sync.write(img);
}

export function writeSceneReport(
  dir: string, scene: Scene, raster: Raster, det: Detection, point: Point, baselineScenes?: number,
): SceneSummary {
  mkdirSync(dir, { recursive: true });
  const { width: w, height: h, bbox } = raster;

  writeFileSync(path.join(dir, "radar.png"), png(w, h, (i, d, o) => {
    const g = grey(det.db[i]);
    d[o] = d[o + 1] = d[o + 2] = g; d[o + 3] = 255;
  }));

  // Reported point in pixel space, cross arm ~1.5% of the image.
  const px = Math.round(((point.lon - bbox[0]) / (bbox[2] - bbox[0])) * w);
  const py = Math.round(((bbox[3] - point.lat) / (bbox[3] - bbox[1])) * h);
  const arm = Math.max(6, Math.round(Math.min(w, h) * 0.015));
  const thick = Math.max(1, Math.round(arm / 6));
  writeFileSync(path.join(dir, "overlay.png"), png(w, h, (i, d, o) => {
    const x = i % w, y = (i / w) | 0;
    const onCross = (Math.abs(x - px) <= thick && Math.abs(y - py) <= arm) || (Math.abs(y - py) <= thick && Math.abs(x - px) <= arm);
    if (onCross) { d[o] = 255; d[o + 1] = 230; d[o + 2] = 0; }
    else if (det.labels[i]) { d[o] = 230; d[o + 1] = 20; d[o + 2] = 20; }
    else { const g = grey(det.db[i]); d[o] = d[o + 1] = d[o + 2] = g; }
    d[o + 3] = 255;
  }));

  // Change detection: blue where the scene is darker than the temporal
  // baseline (anomaly < 0). White = normal, deep blue = ≥ ANOMALY_MIN_DB darker.
  if (det.anomaly) {
    writeFileSync(path.join(dir, "anomaly.png"), png(w, h, (i, d, o) => {
      const a = det.anomaly![i];
      if (Number.isNaN(a)) { d[o] = d[o + 1] = d[o + 2] = 168; }
      else {
        const t = Math.max(0, Math.min(1, -a / ANOMALY_MIN_DB));
        d[o] = Math.round(255 - 210 * t);
        d[o + 1] = Math.round(255 - 145 * t);
        d[o + 2] = Math.round(255 - 25 * t);
      }
      d[o + 3] = 255;
    }));
  }

  const slicks = det.slicks.map(({ polygon: _p, ...s }) => {
    const b = bearingDeg(point.lat, point.lon, s.centroid.lat, s.centroid.lon);
    return {
      ...s,
      distanceKm: Math.round(haversineKm(point.lat, point.lon, s.centroid.lat, s.centroid.lon) * 1000) / 1000,
      bearingDeg: Math.round(b * 10) / 10,
      direction: compass(b),
      score: Math.round(rankScore(s) * 1000) / 1000,
    };
  });

  const geojson = {
    type: "FeatureCollection",
    features: det.slicks.map((s, k) => ({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [s.polygon] },
      properties: { ...slicks[k], date: scene.date, orbitDirection: scene.orbitDirection, outline: "convex hull" },
    })),
  };
  writeFileSync(path.join(dir, "slicks.geojson"), JSON.stringify(geojson, null, 2));

  const summary: SceneSummary = {
    scene: { ...scene, resolutionM: Math.round(raster.resolutionM * 10) / 10, width: w, height: h, bbox },
    reportedPoint: point,
    ...(baselineScenes !== undefined ? { baselineScenes } : {}),
    flags: det.flags,
    waterFraction: Math.round(det.waterFraction * 1000) / 1000,
    lowWindFraction: Math.round(det.lowWindFraction * 1000) / 1000,
    darkFraction: Math.round(det.darkFraction * 1000) / 1000,
    slicks,
  };
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  return summary;
}
