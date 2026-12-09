/** Sentinel-1 GRD scene search (Sentinel Hub Catalog API, STAC). */
import { SatelliteApiError, getToken } from "./auth";
import type { BBox } from "./geo";

export const CATALOG_URL = "https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search";

export interface Scene {
  id: string;
  datetime: string; // ISO acquisition time (UTC)
  date: string; // YYYY-MM-DD
  orbitDirection: "ASCENDING" | "DESCENDING" | "UNKNOWN";
}

export async function searchScenes(
  bbox: BBox,
  from: string,
  to: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Scene[]> {
  const token = await getToken(fetchImpl);
  const scenes: Scene[] = [];
  let next: number | undefined;
  do {
    const res = await fetchImpl(CATALOG_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        collections: ["sentinel-1-grd"],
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
    for (const f of body.features) {
      const dt = String(f.properties.datetime);
      const orbit = String(f.properties["sat:orbit_state"] ?? "").toUpperCase();
      scenes.push({
        id: f.id,
        datetime: dt,
        date: dt.slice(0, 10),
        orbitDirection: orbit === "ASCENDING" || orbit === "DESCENDING" ? orbit : "UNKNOWN",
      });
    }
    next = body.context?.next;
  } while (next !== undefined);
  return scenes.sort((a, b) => a.datetime.localeCompare(b.datetime));
}

/** One pass per day and orbit direction (adjacent slices of one pass are mosaicked). */
export function groupPasses(scenes: Scene[]): Scene[] {
  const seen = new Map<string, Scene>();
  for (const s of scenes) {
    const key = `${s.date}|${s.orbitDirection}`;
    if (!seen.has(key)) seen.set(key, s);
  }
  return [...seen.values()];
}
