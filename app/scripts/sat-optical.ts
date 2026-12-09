/**
 * Sentinel-2 L2A before/after change detection around a reported point.
 *
 *   npm run sat:optical -- --lat 4.528 --lon 6.958 --date 2022-10-03 --radius-km 3
 *   npm run sat:optical -- --lat 4.528 --lon 6.958 --date 2022-10-03 --radius-km 3 \
 *     --before-from 2021-12-01 --before-to 2022-03-15 \
 *     --after-from  2022-12-01 --after-to  2023-03-15
 *
 * Selects, per window, the scene with the most valid (non-cloud) AOI pixels —
 * cloud fraction is measured from the SCL band inside the AOI, not the tile
 * metadata — requiring at least 80% valid pixels. Computes NDVI/NBR for the
 * chosen before/after pair and flags vegetation loss (dNDVI) or burn (dNBR).
 * Writes before/after/change PNGs + summary.json to
 * scripts/out/<date>-<lat>-<lon>-optical/. Needs SH_CLIENT_ID / SH_CLIENT_SECRET.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { SatelliteApiError, SatelliteConfigError } from "../lib/engine/satellite/auth";
import {
  searchOpticalScenes, fetchOptical, fetchScl, detectOpticalChange, sclValidFraction,
  MIN_VALID_FRACTION, type OpticalScene,
} from "../lib/engine/satellite/optical";
import { writeOpticalReport } from "../lib/engine/satellite/optical-report";
import { bboxAround } from "../lib/engine/satellite/geo";

const ROOT = path.resolve(import.meta.dirname, "..");
const envFile = path.join(ROOT, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function fail(msg: string, code = 1): never {
  console.error(`error: ${msg}`);
  process.exit(code);
}

const { values } = parseArgs({
  options: {
    lat: { type: "string" }, lon: { type: "string" }, date: { type: "string" },
    "radius-km": { type: "string", default: "5" },
    "before-days": { type: "string", default: "60" },
    "after-days": { type: "string", default: "60" },
    "before-from": { type: "string" }, "before-to": { type: "string" },
    "after-from": { type: "string" }, "after-to": { type: "string" },
    "min-valid": { type: "string", default: String(MIN_VALID_FRACTION) },
    "min-area": { type: "string", default: "0.05" },
    out: { type: "string" },
  },
});
const lat = Number(values.lat), lon = Number(values.lon);
if (!Number.isFinite(lat) || lat < -90 || lat > 90) fail("--lat is required (degrees)", 2);
if (!Number.isFinite(lon) || lon < -180 || lon > 180) fail("--lon is required (degrees)", 2);
if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) fail("--date must be YYYY-MM-DD", 2);
const beforeDays = Number(values["before-days"]), afterDays = Number(values["after-days"]);
if (!(beforeDays >= 0)) fail("--before-days must be >= 0", 2);
if (!(afterDays >= 0)) fail("--after-days must be >= 0", 2);
const radiusKm = Number(values["radius-km"]);
if (!(radiusKm > 0)) fail("--radius-km must be > 0", 2);
const minAreaKm2 = Number(values["min-area"]);
if (!(minAreaKm2 > 0)) fail("--min-area must be > 0 (km²)", 2);
const minValid = Number(values["min-valid"]);
if (!(minValid > 0 && minValid <= 1)) fail("--min-valid must be in (0, 1]", 2);

const ISODATE = /^\d{4}-\d{2}-\d{2}$/;
const requirePair = (names: [string, string], a?: string, b?: string) => {
  const has = (v?: string) => v !== undefined;
  if (has(a) !== has(b)) fail(`--${names[0]} and --${names[1]} must be given together`, 2);
  if (has(a) && (!ISODATE.test(a!) || !ISODATE.test(b!))) fail(`--${names[0]} / --${names[1]} must be YYYY-MM-DD`, 2);
};
requirePair(["before-from", "before-to"], values["before-from"], values["before-to"]);
requirePair(["after-from", "after-to"], values["after-from"], values["after-to"]);

const day = (d: string, offset: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + offset);
  return x.toISOString().slice(0, 10);
};
const beforeFrom = values["before-from"] ?? (values.date ? day(values.date, -beforeDays) : undefined);
const beforeTo = values["before-to"] ?? (values.date ? day(values.date, -1) : undefined);
const afterFrom = values["after-from"] ?? (values.date ? day(values.date, 0) : undefined);
const afterTo = values["after-to"] ?? (values.date ? day(values.date, afterDays) : undefined);
if (!beforeFrom || !beforeTo || !afterFrom || !afterTo) {
  fail("provide --date (uses --before-days/--after-days) or explicit --before-from/--before-to/--after-from/--after-to", 2);
}

const bbox = bboxAround(lat, lon, radiusKm);
const point = { lat, lon };
const baseOut = values.out ? path.resolve(values.out) : path.join(ROOT, "scripts", "out");

/** Screen a window's scenes by AOI valid fraction; print each and return the best. */
async function selectScene(label: string, scenes: OpticalScene[]): Promise<OpticalScene> {
  console.log(`\n${label} candidates (${scenes.length}):`);
  let best: OpticalScene | undefined;
  for (const s of scenes) {
    process.stdout.write(`  ${s.date} … `);
    const scl = await fetchScl(s, bbox);
    const valid = sclValidFraction(scl);
    s.aoiValidFraction = valid;
    const pct = (valid * 100).toFixed(1);
    const ok = valid >= minValid;
    console.log(`${pct}% valid${ok ? "" : `  (rejected < ${(minValid * 100).toFixed(0)}%)`}`);
    if (ok && (!best || valid > (best.aoiValidFraction ?? -1))) best = s;
  }
  if (!best) {
    const top = scenes.reduce((m, s) => ((s.aoiValidFraction ?? 0) > (m.aoiValidFraction ?? 0) ? s : m), scenes[0]);
    fail(`no ${label} scene with >= ${(minValid * 100).toFixed(0)}% valid AOI pixels (best: ${top.date} at ${((top.aoiValidFraction ?? 0) * 100).toFixed(1)}%)`, 3);
  }
  return best;
}

async function main() {
  console.log(`Point ${lat}, ${lon}  radius ${radiusKm} km  min valid ${(minValid * 100).toFixed(0)}%  before ${beforeFrom} → ${beforeTo}  after ${afterFrom} → ${afterTo}`);

  const [beforeScenes, afterScenes] = await Promise.all([
    searchOpticalScenes(bbox, beforeFrom!, beforeTo!),
    searchOpticalScenes(bbox, afterFrom!, afterTo!),
  ]);
  if (!beforeScenes.length) fail(`no Sentinel-2 L2A scenes in the before window (${beforeFrom} → ${beforeTo})`, 3);
  if (!afterScenes.length) fail(`no Sentinel-2 L2A scenes in the after window (${afterFrom} → ${afterTo})`, 3);

  const beforeScene = await selectScene("before", beforeScenes);
  const afterScene = await selectScene("after", afterScenes);
  console.log(`\nselected before: ${beforeScene.date} (${((beforeScene.aoiValidFraction ?? 0) * 100).toFixed(1)}% valid)`);
  console.log(`selected after:  ${afterScene.date} (${((afterScene.aoiValidFraction ?? 0) * 100).toFixed(1)}% valid)\n`);

  process.stdout.write("  fetching before … ");
  const beforeImg = await fetchOptical(beforeScene, bbox);
  console.log("done");
  process.stdout.write("  fetching after  … ");
  const afterImg = await fetchOptical(afterScene, bbox);
  console.log("done");

  const result = detectOpticalChange(beforeImg, afterImg, { minAreaKm2, point });

  const tag = values.date ?? `${beforeFrom!}_${afterFrom!}`;
  const dir = path.join(baseOut, `${tag}-${lat}-${lon}-optical`);
  writeOpticalReport(dir, point, beforeScene, beforeImg, afterScene, afterImg, result);

  const regions = result.regions.sort((a, b) => b.areaKm2 - a.areaKm2);
  const head = ["#", "area km²", "dist km", "bearing", "dir", "mean dNBR", "mean dNDVI", "centroid"];
  const body = regions.map((r, k) => [
    String(k + 1), r.areaKm2.toFixed(3), r.distanceKm.toFixed(2),
    `${r.bearingDeg.toFixed(0)}°`, r.direction, r.meanDnbr.toFixed(3), r.meanDndvi.toFixed(3),
    `${r.centroid.lat}, ${r.centroid.lon}`,
  ]);
  const widths = head.map((h, c) => Math.max(h.length, ...body.map((r) => String(r[c]).length)));
  const line = (r: string[]) => r.map((v, c) => String(v).padEnd(widths[c])).join("  ");
  console.log(`\n${regions.length} change region(s):`);
  console.log(line(head) + "\n" + widths.map((n) => "-".repeat(n)).join("  "));
  body.forEach((r) => console.log(line(r)));
  console.log(`\nOutput: ${path.relative(process.cwd(), dir)}`);
}

main().catch((e) => {
  if (e instanceof SatelliteConfigError) fail(e.message, 2);
  if (e instanceof SatelliteApiError) fail(e.message, 4);
  fail(e instanceof Error ? e.message : String(e));
});
