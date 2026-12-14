/**
 * Reconciled estimate: line up every quantification method used on a spill,
 * take the highest-confidence one as the combined best estimate, and flag when
 * methods disagree by more than 50 %.
 */
import type { Confidence, VolumeRange } from "./common";

export type MethodId =
  | "meter_mass_balance"
  | "flowline_rate_drop"
  | "field_water_bonn"
  | "field_land_soil"
  | "satellite_area";

export const METHOD_LABELS: Record<MethodId, string> = {
  meter_mass_balance: "Meter mass balance",
  flowline_rate_drop: "Flowline rate drop",
  field_water_bonn: "Field — water (Bonn code)",
  field_land_soil: "Field — land (soil retention)",
  satellite_area: "Satellite area (screening)",
};

/** Default confidence per method: meters high, field medium, satellite low. */
export const METHOD_CONFIDENCE: Record<MethodId, Confidence> = {
  meter_mass_balance: "high",
  flowline_rate_drop: "medium",
  field_water_bonn: "medium",
  field_land_soil: "medium",
  satellite_area: "low",
};

const RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

export const DISAGREEMENT_THRESHOLD = 0.5;

export interface MethodResult {
  id: MethodId;
  range: VolumeRange;
  confidence?: Confidence;
  note?: string;
}

export interface Reconciled {
  methods: (MethodResult & { confidence: Confidence; deviation: number | null })[];
  combined: (MethodResult & { confidence: Confidence }) | null;
  /** Largest |best − combined best| / combined best across the other methods. */
  max_deviation: number;
  disagree: boolean;
}

export function reconcile(results: MethodResult[]): Reconciled {
  const withConf = results
    .filter((r) => Number.isFinite(r.range.best_m3) && r.range.best_m3 > 0)
    .map((r) => ({ ...r, confidence: r.confidence ?? METHOD_CONFIDENCE[r.id] }));
  // Highest confidence wins; ties keep the order given (first listed).
  const combined = withConf.reduce<(typeof withConf)[number] | null>(
    (best, r) => (!best || RANK[r.confidence] > RANK[best.confidence] ? r : best),
    null,
  );
  let maxDev = 0;
  const methods = withConf.map((r) => {
    if (!combined || r === combined) return { ...r, deviation: null };
    const dev = Math.abs(r.range.best_m3 - combined.range.best_m3) / combined.range.best_m3;
    maxDev = Math.max(maxDev, dev);
    return { ...r, deviation: dev };
  });
  return { methods, combined, max_deviation: maxDev, disagree: maxDev > DISAGREEMENT_THRESHOLD };
}
