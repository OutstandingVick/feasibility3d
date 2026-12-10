/**
 * Download Esri basemap tiles for offline demo use.
 *
 *   node scripts/download-tiles.mjs
 *
 * Fetches World_Imagery (satellite) and World_Street_Map (street) for the
 * Bayelsa/Rivers box (lat 4.2–5.3, lon 5.8–7.3) at zoom 8–15 into
 * public/tiles/{layer}/{z}/{x}/{y}.jpg. Skips tiles already present so it can
 * be resumed.
 */
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "tiles");

const BBOX = { minLat: 4.2, maxLat: 5.3, minLon: 5.8, maxLon: 7.3 };
const MIN_ZOOM = 8;
const MAX_ZOOM = 15;
const LAYERS = { satellite: "World_Imagery", street: "World_Street_Map" };
const CONCURRENCY = 10;

const lonToX = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const latToY = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

function tasksForZoom(z) {
  const x0 = Math.floor(lonToX(BBOX.minLon, z));
  const x1 = Math.floor(lonToX(BBOX.maxLon, z));
  const y0 = Math.floor(latToY(BBOX.maxLat, z)); // north = smaller y
  const y1 = Math.floor(latToY(BBOX.minLat, z));
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  return out;
}

let fetched = 0, skipped = 0, errors = 0, done = 0;

async function fetchTile(url, outPath, attempts = 3) {
  if (existsSync(outPath)) return "skip";
  try {
    const res = await fetch(url, { headers: { "User-Agent": "feasibility3d-demo/1.0" } });
    if (res.status === 429 || res.status >= 500) {
      if (attempts > 1) { await sleep(500 * (4 - attempts)); return fetchTile(url, outPath, attempts - 1); }
      return `error:${res.status}`;
    }
    if (!res.ok) return `error:${res.status}`;
    const buf = Buffer.from(await res.arrayBuffer());
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    return "ok";
  } catch {
    if (attempts > 1) { await sleep(700 * (4 - attempts)); return fetchTile(url, outPath, attempts - 1); }
    return "error:network";
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tasks = [];
for (const [layer, svc] of Object.entries(LAYERS)) {
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    for (const [zz, x, y] of tasksForZoom(z)) {
      tasks.push({
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/${zz}/${y}/${x}`,
        out: path.join(OUT, layer, String(zz), String(x), `${y}.jpg`),
      });
    }
  }
}

console.log(`downloading ${tasks.length} tiles (${Object.entries(LAYERS).map(([k]) => k).join(" + ")}, zoom ${MIN_ZOOM}–${MAX_ZOOM})`);

const queue = tasks.slice();
async function worker() {
  for (;;) {
    const t = queue.pop();
    if (!t) return;
    const r = await fetchTile(t.url, t.out);
    if (r === "ok") fetched++;
    else if (r === "skip") skipped++;
    else { errors++; if (errors <= 15) console.error("  ", r, t.url); }
    done++;
    if (done % 1000 === 0 || done === tasks.length) {
      console.log(`  ${done}/${tasks.length}  fetched ${fetched}  skipped ${skipped}  errors ${errors}`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`done — fetched ${fetched}, skipped (existing) ${skipped}, errors ${errors}`);
