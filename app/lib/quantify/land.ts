/**
 * Field method — land: oil held in the impacted soil.
 *
 * Volume = area × penetration depth × oil retention capacity, with ±30 % on
 * retention for the low / high bounds. Without a measured depth, the reported
 * volume is turned round into the penetration depth it would imply, as a
 * plausibility check.
 */
import { toRange, type VolumeRange } from "./common";

export type SoilType =
  | "coarse_gravel"
  | "gravel"
  | "coarse_sand"
  | "medium_sand"
  | "fine_sand_silt"
  | "clay_swamp_mud";

/** Oil retention capacity, litres of oil per m³ of soil. */
export const RETENTION_L_PER_M3: Record<SoilType, number> = {
  coarse_gravel: 8,
  gravel: 12,
  coarse_sand: 15,
  medium_sand: 25,
  fine_sand_silt: 40,
  clay_swamp_mud: 60,
};

export const SOIL_LABELS: Record<SoilType, string> = {
  coarse_gravel: "Coarse gravel",
  gravel: "Gravel",
  coarse_sand: "Coarse sand",
  medium_sand: "Medium sand",
  fine_sand_silt: "Fine sand / silt",
  clay_swamp_mud: "Clay / swamp mud",
};

export const RETENTION_SOURCE_NOTE = "approx., CONCAWE-type defaults";
export const RETENTION_UNCERTAINTY = 0.3;

export const SOIL_TYPES = Object.keys(RETENTION_L_PER_M3) as SoilType[];

export interface LandInput {
  area_m2: number;
  soil: SoilType;
  /** Measured penetration depth, metres. */
  depth_m?: number | null;
  /** Override the default retention (L/m³), e.g. from a site sample. */
  retention_l_per_m3?: number | null;
  /** Volume reported by another method (m³), for the depth check. */
  reported_volume_m3?: number | null;
}

export interface LandEstimate {
  method: "field_land_soil";
  retention_l_per_m3: number;
  /** Present when a depth was measured. */
  volume: VolumeRange | null;
  /** Depth the reported volume would need, metres (low/best/high retention). */
  implied_depth_m: { low: number; best: number; high: number } | null;
}

export function estimateLandVolume(input: LandInput): LandEstimate {
  const retention = input.retention_l_per_m3 ?? RETENTION_L_PER_M3[input.soil];
  const r = retention / 1000; // m³ oil per m³ soil
  const rLow = r * (1 - RETENTION_UNCERTAINTY);
  const rHigh = r * (1 + RETENTION_UNCERTAINTY);

  let volume: VolumeRange | null = null;
  if (input.depth_m != null && input.depth_m > 0 && input.area_m2 > 0) {
    const soil = input.area_m2 * input.depth_m;
    volume = toRange(soil * rLow, soil * r, soil * rHigh);
  }

  let implied: LandEstimate["implied_depth_m"] = null;
  const v = input.reported_volume_m3;
  if (v != null && v > 0 && input.area_m2 > 0) {
    // Less retention → oil must have gone deeper, so low retention gives the high depth.
    implied = {
      low: v / (input.area_m2 * rHigh),
      best: v / (input.area_m2 * r),
      high: v / (input.area_m2 * rLow),
    };
  }

  return { method: "field_land_soil", retention_l_per_m3: retention, volume, implied_depth_m: implied };
}
