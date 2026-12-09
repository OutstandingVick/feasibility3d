/** Persistence: link slicks from different scenes whose centroids are close. */
import { haversineKm } from "./geo";

/** Slicks in different scenes within this distance (km) are linked. */
export const PERSIST_KM = 3;
/** Only slicks with rankScore at least this are linked (weak candidates stay at 1 scene). */
export const PERSIST_MIN_SCORE = 1.0;

export interface Located { scene: string; centroid: { lat: number; lon: number }; score?: number }

/**
 * For each slick, the number of distinct scenes in its linked group (itself
 * included). Links are transitive (union-find), only join different scenes,
 * and only involve slicks with score >= minScore (a missing score counts as eligible).
 */
export function seenInScenes(slicks: Located[], maxKm = PERSIST_KM, minScore = PERSIST_MIN_SCORE): number[] {
  const eligible = (s: Located) => s.score === undefined || s.score >= minScore;
  const parent = slicks.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < slicks.length; i++) {
    for (let j = i + 1; j < slicks.length; j++) {
      if (slicks[i].scene === slicks[j].scene || !eligible(slicks[i]) || !eligible(slicks[j])) continue;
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
