/**
 * Nigerian administrative boundaries (geoBoundaries NGA ADM1/ADM2, CC BY 4.0),
 * clipped to the Niger Delta and served from /public/geo so they work offline.
 */

export type Ring = [number, number][]; // [lon, lat]
export type PolygonCoords = Ring[];

export interface BoundaryFeature {
  type: "Feature";
  properties: { name: string };
  geometry:
    | { type: "Polygon"; coordinates: PolygonCoords }
    | { type: "MultiPolygon"; coordinates: PolygonCoords[] };
}

export interface BoundaryCollection {
  type: "FeatureCollection";
  features: BoundaryFeature[];
}

export const STATES_URL = "/geo/nga-states.geojson";
export const LGAS_URL = "/geo/nga-lgas.geojson";
export const BOUNDARY_ATTRIBUTION = "Boundaries: geoBoundaries (CC BY 4.0)";

const cache = new Map<string, Promise<BoundaryCollection>>();

export function loadBoundaries(url: string): Promise<BoundaryCollection> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`boundaries ${r.status}`);
      return r.json() as Promise<BoundaryCollection>;
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

function polygons(f: BoundaryFeature): PolygonCoords[] {
  return f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
}

function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Ray-casting point-in-polygon; holes (inner rings) are excluded. */
export function containsPoint(f: BoundaryFeature, lon: number, lat: number): boolean {
  return polygons(f).some(
    ([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h)),
  );
}

export function findFeature(fc: BoundaryCollection, lon: number, lat: number): BoundaryFeature | null {
  return fc.features.find((f) => containsPoint(f, lon, lat)) ?? null;
}

/** Area-weighted centroid of the largest polygon, for label placement. */
export function labelPoint(f: BoundaryFeature): [number, number] {
  let best: { a: number; c: [number, number] } | null = null;
  for (const [outer] of polygons(f)) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
      const [x0, y0] = outer[j];
      const [x1, y1] = outer[i];
      const k = x0 * y1 - x1 * y0;
      a += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k;
    }
    if (a === 0) continue;
    const c: [number, number] = [cx / (3 * a), cy / (3 * a)];
    if (!best || Math.abs(a) > best.a) best = { a: Math.abs(a), c };
  }
  return best?.c ?? polygons(f)[0][0][0];
}

export interface AdminArea {
  state: string | null;
  lga: string | null;
}

export async function lookupAdminArea(lon: number, lat: number): Promise<AdminArea> {
  const [states, lgas] = await Promise.all([loadBoundaries(STATES_URL), loadBoundaries(LGAS_URL)]);
  return {
    state: findFeature(states, lon, lat)?.properties.name ?? null,
    lga: findFeature(lgas, lon, lat)?.properties.name ?? null,
  };
}

/** "Bayelsa · Yenagoa LGA" (or whichever part is known). */
export function formatAdminArea({ state, lga }: AdminArea): string {
  return [state, lga && `${lga} LGA`].filter(Boolean).join(" · ") || "Outside mapped area";
}
