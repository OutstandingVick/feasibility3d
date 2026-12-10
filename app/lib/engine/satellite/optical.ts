/**
 * Sentinel-2 L2A optical change detection (before / after the reported date).
 *
 * Mirrors the Sentinel-1 module: a least-cloudy scene is selected from a
 * BEFORE and an AFTER window, both are fetched as surface reflectance over the
 * same grid, NDVI and NBR are computed for each, and their difference
 * (dNDVI, dNBR) flags burn / vegetation-loss pixels.
 *
 *   npm run sat:optical -- --lat 4.528 --lon 6.958 --date 2022-10-03 --radius-km 3
 *
 * Needs SH_CLIENT_ID / SH_CLIENT_SECRET in app/.env.local.
 */
import { fromArrayBuffer } from "geotiff";
import { SatelliteApiError, getToken } from "./auth";
import { CATALOG_URL } from "./catalog";
import { bearingDeg, haversineKm, kmPerDegLon, type BBox } from "./geo";
import { compass, label } from "./detect";
import { gridFor, PROCESS_URL } from "./fetch";

// ---- Tunable thresholds -----------------------------------------------------
/** Sentinel-2 L2A catalogue collection id. */
export const S2_COLLECTION = "sentinel-2-l2a";
/** A candidate scene is rejected unless at least this share of AOI pixels is valid (not cloud). */
export const MIN_VALID_FRACTION = 0.8;
/** dNBR above this flags a pixel as burn / vegetation loss. */
export const DNBR_THRESHOLD = 0.27;
/** dNDVI above this flags a pixel as burn / vegetation loss. */
export const DNDVI_THRESHOLD = 0.2;
/** True-colour gain: reflectance is multiplied by this before 0..255 clamp. */
export const TRUE_COLOR_SCALE = 2.5;
/** SCL classes treated as unusable (no-data, saturated, shadow, cloud, cirrus). */
export const SCL_CLOUD = new Set([0, 1, 3, 8, 9, 10]);
// -----------------------------------------------------------------------------

export interface OpticalScene {
  id: string;
  datetime: string;
  date: string;
  /** Tile cloud-cover metadata (0–100); NOT used for selection. */
  cloudCover: number;
  /** Share of AOI pixels that are usable (non-cloud), set during selection. */
  aoiValidFraction?: number;
}

/** One Sentinel-2 L2A scene: surface reflectance (0..1) bands + classification. */
export interface OpticalImage {
  width: number;
  height: number;
  bbox: BBox;
  resolutionM: number;
  blue: Float32Array; // B02
  green: Float32Array; // B03
  red: Float32Array; // B04
  nir: Float32Array; // B08
  swir: Float32Array; // B12
  scl: Uint8Array; // scene classification
}

export async function searchOpticalScenes(
  bbox: BBox, from: string, to: string, fetchImpl: typeof fetch = fetch,
): Promise<OpticalScene[]> {
  const token = await getToken(fetchImpl);
  const scenes: OpticalScene[] = [];
  let next: number | undefined;
  do {
    const res = await fetchImpl(CATALOG_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        collections: [S2_COLLECTION],
        bbox,
        datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
        limit: 100,
        ...(next !== undefined ? { next } : {}),
      }),
    });
    if (!res.ok) {
      throw new SatelliteApiError(`Catalog search failed (${res.status}): ${(await res.text()).slice(0, 200)}`, res.status);
    }
    const body = (await res.json()) as {
      features: { id: string; properties: Record<string, unknown> }[];
      context?: { next?: number };
    };
    const seen = new Set<string>();
    for (const f of body.features) {
      const dt = String(f.properties.datetime);
      const date = dt.slice(0, 10);
      // One record per date: adjacent tiles share a date but the fetch
      // (timeRange + mosaic) already combines them.
      if (seen.has(date)) continue;
      seen.add(date);
      scenes.push({
        id: f.id,
        datetime: dt,
        date,
        cloudCover: Number(f.properties["eo:cloud_cover"] ?? 100),
      });
    }
    next = body.context?.next;
  } while (next !== undefined);
  return scenes.sort((a, b) => a.datetime.localeCompare(b.datetime));
}

/**
 * Share of pixels whose SCL class is usable (not cloud, shadow, cirrus,
 * no-data or saturated). Computed inside the AOI, unlike the tile metadata.
 */
export function sclValidFraction(scl: Uint8Array): number {
  if (!scl.length) return 0;
  let valid = 0;
  for (let i = 0; i < scl.length; i++) if (!SCL_CLOUD.has(scl[i])) valid++;
  return valid / scl.length;
}

/** Sentinel-2 L2A surface reflectance is stored as DN with scale 1e-4 (×10000). */
export const REFLECTANCE_SCALE = 10000;

const SCL_EVALSCRIPT = `//VERSION=3
function setup() {
  return { input: [{ bands: ["SCL"], units: "DN" }], output: { bands: 1, sampleType: "FLOAT32" } };
}
function evaluatePixel(s) {
  return [s.SCL];
}`;

/** Fetch just the SCL band (scene classification) to compute the AOI cloud fraction. */
export async function fetchScl(
  scene: OpticalScene, bbox: BBox, fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const token = await getToken(fetchImpl);
  const { width, height } = gridFor(bbox);
  const body = {
    input: {
      bounds: { bbox, properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [
        {
          type: S2_COLLECTION,
          dataFilter: {
            timeRange: { from: `${scene.date}T00:00:00Z`, to: `${scene.date}T23:59:59Z` },
            maxCloudCoverage: 100,
          },
        },
      ],
    },
    output: { width, height, responses: [{ identifier: "default", format: { type: "image/tiff" } }] },
    evalscript: SCL_EVALSCRIPT,
  };
  const res = await fetchImpl(PROCESS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "image/tiff" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new SatelliteApiError(`Process API failed for ${scene.date} (${res.status}): ${(await res.text()).slice(0, 300)}`, res.status);
  }
  const tiff = await fromArrayBuffer(await res.arrayBuffer());
  const image = await tiff.getImage();
  const [band] = (await image.readRasters()) as unknown as Float32Array[];
  return Uint8Array.from(band, (v) => Math.round(v));
}

/** L2A aerosol-optical-thickness band is stored as DN × 1000. */
export const AOT_SCALE = 1000;

const SCL_AOT_EVALSCRIPT = `//VERSION=3
function setup() {
  return { input: [{ bands: ["SCL", "AOT"], units: "DN" }], output: { bands: 2, sampleType: "FLOAT32" } };
}
function evaluatePixel(s) {
  return [s.SCL, s.AOT];
}`;

/** Fetch SCL and AOT (aerosol optical thickness) over the AOI, for haze ranking. */
export async function fetchSclAot(
  scene: OpticalScene, bbox: BBox, fetchImpl: typeof fetch = fetch,
): Promise<{ scl: Uint8Array; aot: Float32Array }> {
  const token = await getToken(fetchImpl);
  const { width, height } = gridFor(bbox);
  const body = {
    input: {
      bounds: { bbox, properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [
        {
          type: S2_COLLECTION,
          dataFilter: {
            timeRange: { from: `${scene.date}T00:00:00Z`, to: `${scene.date}T23:59:59Z` },
            maxCloudCoverage: 100,
          },
        },
      ],
    },
    output: { width, height, responses: [{ identifier: "default", format: { type: "image/tiff" } }] },
    evalscript: SCL_AOT_EVALSCRIPT,
  };
  const res = await fetchImpl(PROCESS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "image/tiff" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new SatelliteApiError(`Process API failed for ${scene.date} (${res.status}): ${(await res.text()).slice(0, 300)}`, res.status);
  }
  const tiff = await fromArrayBuffer(await res.arrayBuffer());
  const image = await tiff.getImage();
  const [sclBand, aotBand] = (await image.readRasters()) as unknown as Float32Array[];
  const aot = Float32Array.from(aotBand, (v) => v / AOT_SCALE);
  return { scl: Uint8Array.from(sclBand, (v) => Math.round(v)), aot };
}

/** Mean AOT over non-cloud pixels (NaN when none). */
export function meanAotValid(scl: Uint8Array, aot: Float32Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < scl.length; i++) {
    if (SCL_CLOUD.has(scl[i])) continue;
    sum += aot[i];
    n++;
  }
  return n ? sum / n : NaN;
}

const EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ["B02", "B03", "B04", "B08", "B12", "SCL"], units: "DN" }],
    output: { bands: 6, sampleType: "FLOAT32" }
  };
}
function evaluatePixel(s) {
  return [s.B02, s.B03, s.B04, s.B08, s.B12, s.SCL];
}`;

export async function fetchOptical(
  scene: OpticalScene, bbox: BBox, fetchImpl: typeof fetch = fetch,
): Promise<OpticalImage> {
  const token = await getToken(fetchImpl);
  const { width, height, resolutionM } = gridFor(bbox);
  const body = {
    input: {
      bounds: { bbox, properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [
        {
          type: S2_COLLECTION,
          dataFilter: {
            timeRange: { from: `${scene.date}T00:00:00Z`, to: `${scene.date}T23:59:59Z` },
            maxCloudCoverage: 100,
          },
          processing: { upsampling: "BICUBIC", downsampling: "BICUBIC" },
        },
      ],
    },
    output: { width, height, responses: [{ identifier: "default", format: { type: "image/tiff" } }] },
    evalscript: EVALSCRIPT,
  };
  const res = await fetchImpl(PROCESS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "image/tiff" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new SatelliteApiError(`Process API failed for ${scene.date} (${res.status}): ${(await res.text()).slice(0, 300)}`, res.status);
  }
  return parseOptical(await res.arrayBuffer(), bbox, resolutionM);
}

export async function parseOptical(buf: ArrayBuffer, bbox: BBox, resolutionM: number): Promise<OpticalImage> {
  const tiff = await fromArrayBuffer(buf);
  const image = await tiff.getImage();
  const bands = (await image.readRasters()) as unknown as Float32Array[];
  const [blue, green, red, nir, swir, scl] = bands.map((b) => Float32Array.from(b));
  const reflect = (b: Float32Array) => {
    const out = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b[i] / REFLECTANCE_SCALE;
    return out;
  };
  return {
    width: image.getWidth(), height: image.getHeight(), bbox, resolutionM,
    blue: reflect(blue), green: reflect(green), red: reflect(red), nir: reflect(nir), swir: reflect(swir),
    scl: Uint8Array.from(scl, (v) => Math.round(v)),
  };
}

// ---- Pure index / change helpers (exported for tests) ----------------------

/** NDVI = (NIR − RED) / (NIR + RED); NaN where the denominator is ~0. */
export function ndvi(red: Float32Array, nir: Float32Array): Float32Array {
  const out = new Float32Array(red.length);
  for (let i = 0; i < red.length; i++) {
    const d = nir[i] + red[i];
    out[i] = d > 1e-6 ? (nir[i] - red[i]) / d : NaN;
  }
  return out;
}

/** NBR = (NIR − SWIR) / (NIR + SWIR); NaN where the denominator is ~0. */
export function nbr(nir: Float32Array, swir: Float32Array): Float32Array {
  const out = new Float32Array(nir.length);
  for (let i = 0; i < nir.length; i++) {
    const d = nir[i] + swir[i];
    out[i] = d > 1e-6 ? (nir[i] - swir[i]) / d : NaN;
  }
  return out;
}

/** 1 where the SCL band is a usable pixel (not cloud/shadow/no-data). */
export function sclValid(scl: Uint8Array): Uint8Array {
  const out = new Uint8Array(scl.length);
  for (let i = 0; i < scl.length; i++) out[i] = SCL_CLOUD.has(scl[i]) ? 0 : 1;
  return out;
}

export interface ChangeRegion {
  id: number;
  areaKm2: number;
  pixels: number;
  centroid: { lat: number; lon: number };
  distanceKm: number;
  bearingDeg: number;
  direction: string;
  /** Mean dNBR (NBR_before − NBR_after) and dNDVI over the region's pixels. */
  meanDnbr: number;
  meanDndvi: number;
}

export interface ChangeResult {
  dNbr: Float32Array;
  dNdvi: Float32Array;
  /** 1 where the pixel is flagged as burn / vegetation loss. */
  mask: Uint8Array;
  /** Region label per pixel (0 = none). */
  labels: Int32Array;
  regions: ChangeRegion[];
}

export interface ChangeOptions {
  dnbrThreshold?: number;
  dndviThreshold?: number;
  minAreaKm2?: number;
  point: { lat: number; lon: number };
}

/**
 * Compare BEFORE and AFTER images: flag pixels whose NBR or NDVI dropped
 * (dNBR = NBR_before − NBR_after > dnbrThreshold, dNDVI likewise). Both scenes
 * must be cloud-free at a pixel for it to be considered.
 */
export function detectOpticalChange(before: OpticalImage, after: OpticalImage, opts: ChangeOptions): ChangeResult {
  const T = {
    dnbrThreshold: DNBR_THRESHOLD,
    dndviThreshold: DNDVI_THRESHOLD,
    minAreaKm2: 0.05,
    ...opts,
  };
  const { width: w, height: h, bbox } = before;
  const n = w * h;
  const degX = (bbox[2] - bbox[0]) / w, degY = (bbox[3] - bbox[1]) / h;
  const midLat = (bbox[1] + bbox[3]) / 2;
  const pxM = { x: degX * kmPerDegLon(midLat) * 1000, y: degY * 110574 };
  const pixelKm2 = (pxM.x * pxM.y) / 1e6;

  const nb = nbr(before.nir, before.swir), na = nbr(after.nir, after.swir);
  const vb = ndvi(before.red, before.nir), va = ndvi(after.red, after.nir);
  const validB = sclValid(before.scl), validA = sclValid(after.scl);

  const dNbr = new Float32Array(n).fill(NaN), dNdvi = new Float32Array(n).fill(NaN);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!validB[i] || !validA[i]) continue;
    if (Number.isNaN(nb[i]) || Number.isNaN(na[i]) || Number.isNaN(vb[i]) || Number.isNaN(va[i])) continue;
    dNbr[i] = nb[i] - na[i];
    dNdvi[i] = vb[i] - va[i];
    if (dNbr[i] > T.dnbrThreshold || dNdvi[i] > T.dndviThreshold) mask[i] = 1;
  }

  const { labels, count } = label(mask, w, h);
  const xs: number[][] = Array.from({ length: count + 1 }, () => []);
  const ys: number[][] = Array.from({ length: count + 1 }, () => []);
  const sumDNbr = new Float64Array(count + 1);
  const sumDNdvi = new Float64Array(count + 1);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l) { xs[l].push(i % w); ys[l].push((i / w) | 0); sumDNbr[l] += dNbr[i]; sumDNdvi[l] += dNdvi[i]; }
  }

  const regions: ChangeRegion[] = [];
  const keep = new Int32Array(count + 1);
  for (let l = 1; l <= count; l++) {
    const px = xs[l].length;
    if (!px) continue;
    const areaKm2 = px * pixelKm2;
    if (areaKm2 < T.minAreaKm2) continue;
    let cx = 0, cy = 0;
    for (let k = 0; k < px; k++) { cx += xs[l][k]; cy += ys[l][k]; }
    cx /= px; cy /= px;
    const centroid = { lat: bbox[3] - (cy + 0.5) * degY, lon: bbox[0] + (cx + 0.5) * degX };
    const b = bearingDeg(opts.point.lat, opts.point.lon, centroid.lat, centroid.lon);
    const id = regions.length + 1;
    keep[l] = id;
    regions.push({
      id,
      areaKm2: round(areaKm2, 4),
      pixels: px,
      centroid: { lat: round(centroid.lat, 6), lon: round(centroid.lon, 6) },
      distanceKm: round(haversineKm(opts.point.lat, opts.point.lon, centroid.lat, centroid.lon), 3),
      bearingDeg: round(b, 1),
      direction: compass(b),
      meanDnbr: round(sumDNbr[l] / px, 3),
      meanDndvi: round(sumDNdvi[l] / px, 3),
    });
  }
  // Remap pixel labels so labels[i] equals the region id (labels of dropped
  // tiny components are cleared).
  for (let i = 0; i < n; i++) if (labels[i]) labels[i] = keep[labels[i]];

  return { dNbr, dNdvi, mask, labels, regions };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
