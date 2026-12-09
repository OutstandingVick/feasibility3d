/** Small geodesy helpers (WGS84, spherical approximations; fine at km scale). */
export type BBox = [minLon: number, minLat: number, maxLon: number, maxLat: number];

const KM_PER_DEG_LAT = 110.574;
export const kmPerDegLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);

export function bboxAround(lat: number, lon: number, radiusKm: number): BBox {
  const dLat = radiusKm / KM_PER_DEG_LAT;
  const dLon = radiusKm / kmPerDegLon(lat);
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(r(lat2 - lat1) / 2) ** 2 +
    Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

/** Pixel size in metres (x, y) of a WGS84 grid at its centre latitude. */
export function pixelSizeM(bbox: BBox, width: number, height: number): { x: number; y: number } {
  const lat = (bbox[1] + bbox[3]) / 2;
  return {
    x: (((bbox[2] - bbox[0]) / width) * kmPerDegLon(lat)) * 1000,
    y: (((bbox[3] - bbox[1]) / height) * KM_PER_DEG_LAT) * 1000,
  };
}

/** Initial bearing from point 1 to point 2, degrees clockwise from north (0–360). */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(r(lon2 - lon1)) * Math.cos(r(lat2));
  const x = Math.cos(r(lat1)) * Math.sin(r(lat2)) - Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(r(lon2 - lon1));
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}
