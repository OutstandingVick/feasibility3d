/** Sentinel-1 VV sigma0 (linear) as FLOAT32 GeoTIFF via the Process API. */
import { fromArrayBuffer } from "geotiff";
import { SatelliteApiError, getToken } from "./auth";
import type { Scene } from "./catalog";
import { type BBox, kmPerDegLon } from "./geo";

export const PROCESS_URL = "https://sh.dataspace.copernicus.eu/api/v1/process";
export const TARGET_RES_M = 10;
/** Process API limit per side; larger areas are fetched at a coarser resolution. */
export const MAX_PIXELS_PER_SIDE = 2500;

export interface Raster {
  width: number;
  height: number;
  /** sigma0 VV, linear. NaN = no data. Row 0 is the north edge. */
  data: Float32Array;
  bbox: BBox;
  resolutionM: number;
}

const EVALSCRIPT = `//VERSION=3
function setup() {
  return { input: [{ bands: ["VV", "dataMask"] }], output: { bands: 1, sampleType: "FLOAT32" } };
}
function evaluatePixel(s) {
  return [s.dataMask ? s.VV : NaN];
}`;

export function gridFor(bbox: BBox): { width: number; height: number; resolutionM: number } {
  const lat = (bbox[1] + bbox[3]) / 2;
  const wM = (bbox[2] - bbox[0]) * kmPerDegLon(lat) * 1000;
  const hM = (bbox[3] - bbox[1]) * 110574;
  const res = Math.max(TARGET_RES_M, wM / MAX_PIXELS_PER_SIDE, hM / MAX_PIXELS_PER_SIDE);
  return { width: Math.round(wM / res), height: Math.round(hM / res), resolutionM: res };
}

export async function fetchVV(scene: Scene, bbox: BBox, fetchImpl: typeof fetch = fetch): Promise<Raster> {
  const token = await getToken(fetchImpl);
  const { width, height, resolutionM } = gridFor(bbox);
  const body = {
    input: {
      bounds: { bbox, properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [
        {
          type: "sentinel-1-grd",
          dataFilter: {
            timeRange: { from: `${scene.date}T00:00:00Z`, to: `${scene.date}T23:59:59Z` },
            acquisitionMode: "IW",
            polarization: "DV",
            resolution: "HIGH",
            ...(scene.orbitDirection !== "UNKNOWN" ? { orbitDirection: scene.orbitDirection } : {}),
          },
          processing: { backCoeff: "SIGMA0_ELLIPSOID", orthorectify: true, demInstance: "COPERNICUS_30" },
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
    throw new SatelliteApiError(
      `Process API failed for ${scene.date} (${res.status}): ${(await res.text()).slice(0, 300)}`,
      res.status,
    );
  }
  return parseTiff(await res.arrayBuffer(), bbox, resolutionM);
}

export async function parseTiff(buf: ArrayBuffer, bbox: BBox, resolutionM: number): Promise<Raster> {
  const tiff = await fromArrayBuffer(buf);
  const image = await tiff.getImage();
  const [band] = (await image.readRasters()) as unknown as Float32Array[];
  return { width: image.getWidth(), height: image.getHeight(), data: Float32Array.from(band), bbox, resolutionM };
}
