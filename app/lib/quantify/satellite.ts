/**
 * Satellite area → volume: a screening estimate.
 *
 * Radar and optical imagery give a slick's area but not its thickness, so an
 * appearance class is assumed and the Bonn thickness table applied. The default
 * "rainbow–metallic" mix spans both classes (0.3–50 µm).
 */
import { KM2_TO_M2, UM_TO_M, toRange, type VolumeRange } from "./common";
import { BONN_THICKNESS, type AppearanceClass } from "./water";

export type AssumedAppearance = AppearanceClass | "rainbow_metallic";

export const DEFAULT_SATELLITE_APPEARANCE: AssumedAppearance = "rainbow_metallic";

export function assumedBand(a: AssumedAppearance): { label: string; low_um: number; high_um: number } {
  if (a === "rainbow_metallic") {
    return {
      label: "Rainbow–metallic mix",
      low_um: BONN_THICKNESS.rainbow.low_um,
      high_um: BONN_THICKNESS.metallic.high_um,
    };
  }
  return BONN_THICKNESS[a];
}

export interface SatelliteInput {
  area_km2: number;
  appearance?: AssumedAppearance;
  /** Where the area came from, e.g. "Sentinel-1 2023-11-20" or "typed in". */
  source?: string;
}

export interface SatelliteEstimate extends VolumeRange {
  method: "satellite_area";
  screening: true;
  appearance: AssumedAppearance;
  area_m2: number;
}

export function estimateSatelliteVolume(input: SatelliteInput): SatelliteEstimate {
  const appearance = input.appearance ?? DEFAULT_SATELLITE_APPEARANCE;
  const band = assumedBand(appearance);
  const m2 = Math.max(0, input.area_km2) * KM2_TO_M2;
  const low = m2 * band.low_um * UM_TO_M;
  const high = m2 * band.high_um * UM_TO_M;
  return {
    method: "satellite_area",
    screening: true,
    appearance,
    area_m2: m2,
    ...toRange(low, Math.sqrt(low * high), high),
  };
}
