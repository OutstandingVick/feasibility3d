/** Persistence: link slicks from different scenes whose centroids are close. */
import { haversineKm } from "./geo";

/** Slicks in different scenes within this distance (km) are linked. */
export const PERSIST_KM = 3;

export interface Located { scene: string; centroid: { lat: number; lon: number } }

/**
 * For each slick, the number of distinct scenes in its linked group (itself
 * included). Links are transitive (union-find) and only join different scenes.
 */
export function seenInScenes(slicks: Located[], maxKm = PERSIST_KM): number[] {
  const parent = slicks.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < slicks.length; i++) {
    for (let j = i + 1; j < slicks.length; j++) {
      if (slicks[i].scene === slicks[j].scene) continue;
      const a = slicks[i].centroid, b = slicks[j].centroid;
      if (haversineKm(a.lat, a.lon, b.lat, b.lon) <= maxKm) parent[find(i)] = find(j);
    }
  }
  const scenes = new Map<number, Set<string>>();
  slicks.forEach((s, i) => {
    const root = find(i);
    if (!scenes.has(root)) scenes.set(root, new Set());
    scenes.get(root)!.add(s.scene);
  });
  return slicks.map((_, i) => scenes.get(find(i))!.size);
}
