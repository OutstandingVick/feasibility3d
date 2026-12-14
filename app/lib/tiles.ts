/**
 * Basemap tile URLs. When NEXT_PUBLIC_OFFLINE=1 the app serves tiles bundled
 * under /public/tiles (downloaded by scripts/download-tiles.mjs) instead of
 * fetching Esri over the network.
 */

export type TileLayerId = "satellite" | "street";

const REMOTE: Record<TileLayerId, string> = {
  satellite:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  street:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
};

export const ATTRIBUTION: Record<TileLayerId, string> = {
  satellite: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
  street: "Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors",
};

/** Leaflet TileLayer URL template ({z}/{x}/{y}) for a layer. */
export function tileUrl(layer: TileLayerId): string {
  return process.env.NEXT_PUBLIC_OFFLINE === "1"
    ? `/tiles/${layer}/{z}/{x}/{y}.jpg`
    : REMOTE[layer];
}

/** Concrete tile path for a single tile (e.g. the spill-snapshot thumbnail). */
export function tilePath(layer: TileLayerId, z: number, x: number, y: number): string {
  return process.env.NEXT_PUBLIC_OFFLINE === "1"
    ? `/tiles/${layer}/${z}/${x}/${y}.jpg`
    : `https://server.arcgisonline.com/ArcGIS/rest/services/${
        layer === "satellite" ? "World_Imagery" : "World_Street_Map"
      }/MapServer/tile/${z}/${y}/${x}`;
}

/** Highest zoom bundled for offline use; Leaflet scales these up beyond it instead of requesting missing tiles. */
export const MAX_NATIVE_ZOOM = process.env.NEXT_PUBLIC_OFFLINE === "1" ? 15 : 19;
