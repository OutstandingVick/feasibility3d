/**
 * Field method — water: Bonn Agreement Oil Appearance Code (BAOAC).
 *
 * Volume = Σ area × layer thickness for each appearance class, giving a low
 * and high bound; the best estimate is their geometric mean.
 */
import { KM2_TO_M2, UM_TO_M, toRange, type VolumeRange } from "./common";

export type AppearanceClass =
  | "sheen"
  | "rainbow"
  | "metallic"
  | "discontinuous_true_colour"
  | "continuous_true_colour";

export interface ThicknessBand {
  label: string;
  low_um: number;
  high_um: number;
  /** The upper bound is poorly constrained (continuous true colour). */
  upperUncertain?: boolean;
}

/** BAOAC layer thickness per class, in micrometres. */
export const BONN_THICKNESS: Record<AppearanceClass, ThicknessBand> = {
  sheen: { label: "Sheen (silvery/grey)", low_um: 0.04, high_um: 0.3 },
  rainbow: { label: "Rainbow", low_um: 0.3, high_um: 5 },
  metallic: { label: "Metallic", low_um: 5, high_um: 50 },
  discontinuous_true_colour: { label: "Discontinuous true colour", low_um: 50, high_um: 200 },
  continuous_true_colour: {
    label: "Continuous true colour",
    low_um: 200,
    high_um: 2000,
    upperUncertain: true,
  },
};

export const APPEARANCE_CLASSES = Object.keys(BONN_THICKNESS) as AppearanceClass[];

export type AreaUnit = "m2" | "km2";

export interface AppearanceArea {
  appearance: AppearanceClass;
  area: number;
  unit: AreaUnit;
}

export interface WaterEstimate extends VolumeRange {
  method: "field_water_bonn";
  total_area_m2: number;
  /** True when a class with a poorly constrained upper bound contributes. */
  upper_uncertain: boolean;
}

export function areaM2({ area, unit }: { area: number; unit: AreaUnit }): number {
  return unit === "km2" ? area * KM2_TO_M2 : area;
}

export function estimateWaterVolume(areas: AppearanceArea[]): WaterEstimate {
  let low = 0;
  let high = 0;
  let total = 0;
  let upperUncertain = false;
  for (const a of areas) {
    if (!(a.area > 0)) continue;
    const m2 = areaM2(a);
    const band = BONN_THICKNESS[a.appearance];
    low += m2 * band.low_um * UM_TO_M;
    high += m2 * band.high_um * UM_TO_M;
    total += m2;
    if (band.upperUncertain) upperUncertain = true;
  }
  const best = Math.sqrt(low * high);
  return {
    method: "field_water_bonn",
    total_area_m2: total,
    upper_uncertain: upperUncertain,
    ...toRange(low, best, high),
  };
}
