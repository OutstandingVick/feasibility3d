/** Shared types and helpers for the field / satellite quantification methods. */

/** Same factor as the engine's mass balance (lib/engine/quantify.ts). */
export const BBL_PER_M3 = 6.28981;

export type Confidence = "high" | "medium" | "low";

/** A volume estimate with a low / best / high band, in m³ and bbl. */
export interface VolumeRange {
  low_m3: number;
  best_m3: number;
  high_m3: number;
  low_bbl: number;
  best_bbl: number;
  high_bbl: number;
}

export function toRange(low_m3: number, best_m3: number, high_m3: number): VolumeRange {
  return {
    low_m3,
    best_m3,
    high_m3,
    low_bbl: low_m3 * BBL_PER_M3,
    best_bbl: best_m3 * BBL_PER_M3,
    high_bbl: high_m3 * BBL_PER_M3,
  };
}

export const KM2_TO_M2 = 1e6;
export const UM_TO_M = 1e-6;
