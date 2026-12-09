/**
 * Temporal baseline for change detection.
 *
 * For one orbit direction, the baseline is the per-pixel median dB of up to
 * `BASELINE_MAX_SCENES` Sentinel-1 scenes from the `BASELINE_DAYS` days before
 * the reported `--date`, fetched over the same bounding box so every scene
 * shares one grid. Fetched rasters are cached under `scripts/cache/` so
 * re-runs reuse them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BBox } from "./geo";
import type { Scene } from "./catalog";
import { fetchVV, gridFor, type Raster } from "./fetch";
import { toDb } from "./detect";

export interface Baseline {
  width: number;
  height: number;
  resolutionM: number;
  bbox: BBox;
  /** Per-pixel median dB (NaN where no scene had data). */
  db: Float32Array;
  /** Number of scenes the median is over. */
  count: number;
}

export function defaultCacheDir(root: string): string {
  return path.join(root, "scripts", "cache");
}

/** Per-pixel median of the finite values (returns NaN when none). */
export function medianDb(rasters: Float32Array[]): Float32Array {
  const n = rasters[0]?.length ?? 0;
  const out = new Float32Array(n).fill(NaN);
  const vals: number[] = [];
  for (let i = 0; i < n; i++) {
    vals.length = 0;
    for (const r of rasters) {
      const v = r[i];
      if (!Number.isNaN(v)) vals.push(v);
    }
    if (vals.length) {
      vals.sort((a, b) => a - b);
      const m = vals.length >> 1;
      out[i] = vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
    }
  }
  return out;
}

function sceneCachePath(cacheDir: string, sceneId: string): string {
  return path.join(cacheDir, `${sceneId}.bin`);
}

async function fetchCachedVV(
  scene: Scene, bbox: BBox, cacheDir: string, fetchImpl: typeof fetch,
): Promise<Raster> {
  const { width, height, resolutionM } = gridFor(bbox);
  const file = sceneCachePath(cacheDir, scene.id);
  if (existsSync(file)) {
    const buf = readFileSync(file);
    // Dimensions are derived from the bbox, so a length match means the cache
    // is for this grid.
    if (buf.length === width * height * 4) {
      return { width, height, data: new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4), bbox, resolutionM };
    }
  }
  const raster = await fetchVV(scene, bbox, fetchImpl);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(file, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
  return raster;
}

export async function buildBaseline(
  bbox: BBox, scenes: Scene[], cacheDir: string, fetchImpl: typeof fetch = fetch,
): Promise<Baseline | null> {
  if (!scenes.length) return null;
  const { width, height, resolutionM } = gridFor(bbox);
  const dBs: Float32Array[] = [];
  for (const scene of scenes) {
    const raster = await fetchCachedVV(scene, bbox, cacheDir, fetchImpl);
    dBs.push(toDb(raster.data));
  }
  return { width, height, resolutionM, bbox, db: medianDb(dBs), count: scenes.length };
}
