/**
 * Sentinel-1 oil-slick candidates around a reported spill point.
 *
 *   npm run sat:detect -- --lat 4.528 --lon 6.958 --date 2022-10-03 --days 60 --radius-km 5 [--min-area 0.05]
 *
 * Searches from date-1 to date+days, fetches each pass (VV sigma0), runs the
 * detector and writes scripts/out/<date>-<lat>-<lon>[-orbit]/.
 * Needs SH_CLIENT_ID / SH_CLIENT_SECRET in app/.env.local.
 */
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { SatelliteApiError, SatelliteConfigError } from "../lib/engine/satellite/auth";
import { groupPasses, searchScenes } from "../lib/engine/satellite/catalog";
import { MIN_AREA_KM2, detectSlicks } from "../lib/engine/satellite/detect";
import { fetchVV, gridFor } from "../lib/engine/satellite/fetch";
import { bboxAround } from "../lib/engine/satellite/geo";
import { seenInScenes } from "../lib/engine/satellite/persist";
import { type SceneSummary, outDir, writeSceneReport } from "../lib/engine/satellite/report";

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
    days: { type: "string", default: "7" }, "radius-km": { type: "string", default: "10" },
    "min-area": { type: "string", default: String(MIN_AREA_KM2) },
    out: { type: "string" },
  },
});
const lat = Number(values.lat), lon = Number(values.lon);
const days = Number(values.days), radiusKm = Number(values["radius-km"]);
if (!Number.isFinite(lat) || lat < -90 || lat > 90) fail("--lat is required (degrees)", 2);
if (!Number.isFinite(lon) || lon < -180 || lon > 180) fail("--lon is required (degrees)", 2);
if (!values.date || !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) fail("--date is required (YYYY-MM-DD)", 2);
if (!(days >= 0)) fail("--days must be a number >= 0", 2);
if (!(radiusKm > 0)) fail("--radius-km must be > 0", 2);
const minAreaKm2 = Number(values["min-area"]);
if (!(minAreaKm2 > 0)) fail("--min-area must be > 0 (km²)", 2);

const day = (offset: number) => {
  const d = new Date(`${values.date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const from = day(-1), to = day(days);
const bbox = bboxAround(lat, lon, radiusKm);
const baseOut = values.out ? path.resolve(values.out) : path.join(ROOT, "scripts", "out");
const point = { lat, lon };

async function main() {
  const grid = gridFor(bbox);
  console.log(`Point ${lat}, ${lon}  radius ${radiusKm} km  min-area ${minAreaKm2} km²  ${from} → ${to}  grid ${grid.width}x${grid.height} @ ${grid.resolutionM.toFixed(1)} m`);
  const scenes = await searchScenes(bbox, from, to);
  if (!scenes.length) fail(`no Sentinel-1 GRD scenes found for this area between ${from} and ${to}`, 3);
  const passes = groupPasses(scenes);
  console.log(`${scenes.length} scene(s), ${passes.length} pass(es)\n`);

  const rows: string[][] = [];
  type Ranked = SceneSummary["slicks"][number] & { scene: string };
  const all: Ranked[] = [];
  const written: { dir: string; summary: SceneSummary }[] = [];
  const dirs: string[] = [];
  for (const scene of passes) {
    process.stdout.write(`  ${scene.date} ${scene.orbitDirection.toLowerCase()} … `);
    try {
      const raster = await fetchVV(scene, bbox);
      const det = detectSlicks(raster, { minAreaKm2 });
      const dir = outDir(baseOut, scene.date, point, scene.orbitDirection) +
        (minAreaKm2 !== MIN_AREA_KM2 ? `-min${minAreaKm2}` : "");
      const summary = writeSceneReport(dir, scene, raster, det, point);
      dirs.push(dir);
      written.push({ dir, summary });
      const s = summary.slicks;
      for (const x of s) all.push(Object.assign(x, { scene: `${scene.date} ${scene.orbitDirection.slice(0, 4).toLowerCase()}` }));
      const largest = s.reduce((m, x) => Math.max(m, x.areaKm2), 0);
      const nearest = s.length ? s.reduce((m, x) => (x.distanceKm < m.distanceKm ? x : m)) : null;
      const best = s.reduce((m, x) => Math.max(m, x.confidence), 0);
      rows.push([
        `${scene.date} ${scene.datetime.slice(11, 16)}Z`, scene.orbitDirection.slice(0, 4).toLowerCase(),
        String(s.length), s.length ? largest.toFixed(3) : "-", nearest ? nearest.distanceKm.toFixed(2) : "-",
        s.length ? best.toFixed(2) : "-", summary.darkFraction.toFixed(3), summary.flags.join("; ") || "-",
      ]);
      console.log("done");
    } catch (e) {
      if (e instanceof SatelliteConfigError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      rows.push([scene.date, scene.orbitDirection.slice(0, 4).toLowerCase(), "-", "-", "-", "-", "-", `ERROR: ${msg.slice(0, 80)}`]);
      console.log("failed");
    }
  }

  const table = (head: string[], body: string[][]) => {
    const widths = head.map((h, c) => Math.max(h.length, ...body.map((r) => r[c].length)));
    const line = (r: string[]) => r.map((v, c) => v.padEnd(widths[c])).join("  ");
    console.log("\n" + line(head) + "\n" + widths.map((n) => "-".repeat(n)).join("  "));
    body.forEach((r) => console.log(line(r)));
  };
  table(["scene (UTC)", "orbit", "slicks", "largest km²", "nearest km", "max conf", "dark frac", "flags"], rows);

  // Persistence: slicks within PERSIST_KM across scenes. Written back to each summary.json.
  const seen = seenInScenes(all);
  all.forEach((x, k) => { x.seenInScenes = seen[k]; });
  for (const { dir, summary } of written) {
    const clean = { ...summary, slicks: summary.slicks.map((x) => { const { scene: _s, ...rest } = x as Ranked; return rest; }) };
    writeFileSync(path.join(dir, "summary.json"), JSON.stringify(clean, null, 2));
  }

  // Top 5 across all scenes: confidence × contrast × sqrt(area) × min(elongation, 4)/4.
  const top = [...all].sort((a, b) => b.score - a.score).slice(0, 5);
  if (top.length) {
    console.log("\nTop 5 slicks (confidence × contrast dB × sqrt(area km²) × min(elong,4)/4). Distance/bearing from the reported point.");
    table(
      ["#", "scene", "score", "conf", "contrast dB", "area km²", "elong", "length km", "width km", "dist km", "bearing", "seen", "flags"],
      top.map((x, k) => [
        String(k + 1), x.scene, x.score.toFixed(3), x.confidence.toFixed(2), x.contrastDb.toFixed(2),
        x.areaKm2.toFixed(3), x.elongation.toFixed(2), x.lengthKm.toFixed(2), x.widthKm.toFixed(2),
        x.distanceKm.toFixed(2), `${x.bearingDeg.toFixed(0)}° ${x.direction}`,
        `seen in ${x.seenInScenes} scene${x.seenInScenes === 1 ? "" : "s"}`, x.flags.join("; ") || "-",
      ]),
    );
  }
  console.log("\nOutput:");
  dirs.forEach((d) => console.log("  " + path.relative(process.cwd(), d)));
  if (rows.every((r) => r[7].startsWith("ERROR"))) process.exit(4);
}

main().catch((e) => {
  if (e instanceof SatelliteConfigError) fail(e.message, 2);
  if (e instanceof SatelliteApiError) fail(e.message, 4);
  fail(e instanceof Error ? e.message : String(e));
});
