/**
 * Sentinel-2 L2A before/after change detection around a reported point.
 *
 *   npm run sat:optical -- --lat 4.528 --lon 6.958 --date 2022-10-03 --radius-km 3
 *
 * Selects the least-cloudy scene (cloud cover <30%) in a window before and
 * after --date, computes NDVI/NBR for both, and flags vegetation loss (dNDVI)
 * or burn (dNBR). Writes before/after/change PNGs + summary.json to
 * scripts/out/<date>-<lat>-<lon>-optical/. Needs SH_CLIENT_ID / SH_CLIENT_SECRET.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { SatelliteApiError, SatelliteConfigError } from "../lib/engine/satellite/auth";
import { searchOpticalScenes, leastCloudy, fetchOptical, detectOpticalChange, MAX_CLOUD_COVER } from "../lib/engine/satellite/optical";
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
    "min-cloud": { type: "string", default: String(MAX_CLOUD_COVER) },
    "min-area": { type: "string", default: "0.05" },
    out: { type: "string" },
  },
});
const lat = Number(values.lat), lon = Number(values.lon);
if (!Number.isFinite(lat) || lat < -90 || lat > 90) fail("--lat is required (degrees)", 2);
if (!Number.isFinite(lon) || lon < -180 || lon > 180) fail("--lon is required (degrees)", 2);
if (!values.date || !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) fail("--date is required (YYYY-MM-DD)", 2);
const beforeDays = Number(values["before-days"]), afterDays = Number(values["after-days"]);
if (!(beforeDays >= 0)) fail("--before-days must be >= 0", 2);
if (!(afterDays >= 0)) fail("--after-days must be >= 0", 2);
const radiusKm = Number(values["radius-km"]);
if (!(radiusKm > 0)) fail("--radius-km must be > 0", 2);
const maxCloud = Number(values["min-cloud"]);
const minAreaKm2 = Number(values["min-area"]);
if (!(minAreaKm2 > 0)) fail("--min-area must be > 0 (km²)", 2);

const day = (offset: number) => {
  const d = new Date(`${values.date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const bbox = bboxAround(lat, lon, radiusKm);
const point = { lat, lon };
const baseOut = values.out ? path.resolve(values.out) : path.join(ROOT, "scripts", "out");

async function main() {
  const beforeFrom = day(-beforeDays), beforeTo = day(-1);
  const afterFrom = day(0), afterTo = day(afterDays);
  console.log(`Point ${lat}, ${lon}  radius ${radiusKm} km  cloud < ${maxCloud}%  before ${beforeFrom} → ${beforeTo}  after ${afterFrom} → ${afterTo}`);

  const [beforeScenes, afterScenes] = await Promise.all([
    searchOpticalScenes(bbox, beforeFrom, beforeTo),
    searchOpticalScenes(bbox, afterFrom, afterTo),
  ]);
  if (!beforeScenes.length) fail(`no Sentinel-2 L2A scenes in the before window (${beforeFrom} → ${beforeTo})`, 3);
  if (!afterScenes.length) fail(`no Sentinel-2 L2A scenes in the after window (${afterFrom} → ${afterTo})`, 3);
  const beforeScene = leastCloudy(beforeScenes, maxCloud);
  const afterScene = leastCloudy(afterScenes, maxCloud);
  if (!beforeScene) fail(`no before scene under ${maxCloud}% cloud (best: ${Math.min(...beforeScenes.map((s) => s.cloudCover))}%)`, 3);
  if (!afterScene) fail(`no after scene under ${maxCloud}% cloud (best: ${Math.min(...afterScenes.map((s) => s.cloudCover))}%)`, 3);
  console.log(`before: ${beforeScene.date} (${beforeScene.cloudCover}% cloud)\nafter:  ${afterScene.date} (${afterScene.cloudCover}% cloud)\n`);

  process.stdout.write("  fetching before … ");
  const beforeImg = await fetchOptical(beforeScene, bbox);
  console.log("done");
  process.stdout.write("  fetching after  … ");
  const afterImg = await fetchOptical(afterScene, bbox);
  console.log("done");

  const result = detectOpticalChange(beforeImg, afterImg, { minAreaKm2, point });

  const dir = path.join(baseOut, `${values.date}-${lat}-${lon}-optical`);
  writeOpticalReport(dir, point, beforeScene, beforeImg, afterScene, afterImg, result);

  const regions = result.regions.sort((a, b) => b.areaKm2 - a.areaKm2);
  const head = ["#", "area km²", "dist km", "bearing", "dir", "centroid"];
  const body = regions.map((r, k) => [
    String(k + 1), r.areaKm2.toFixed(3), r.distanceKm.toFixed(2),
    `${r.bearingDeg.toFixed(0)}°`, r.direction, `${r.centroid.lat}, ${r.centroid.lon}`,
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
