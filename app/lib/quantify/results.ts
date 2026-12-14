/** Turn a spill's analysis and stored field data into method results for reconciliation. */
import type { AnalyzeResponse } from "@/lib/types";
import { toRange } from "./common";
import { estimateFlowlineLoss } from "./flowline";
import { estimateLandVolume } from "./land";
import type { MethodResult } from "./reconcile";
import { estimateSatelliteVolume } from "./satellite";
import type { SpillFieldData } from "./entries";
import { estimateWaterVolume } from "./water";

export interface ListedResult extends MethodResult {
  /** Measurement id, for removal; absent for the engine's meter result. */
  measurementId?: string;
  /** Queued on this device, not yet on the server. */
  pending?: boolean;
}

export function methodResults(analysis: AnalyzeResponse | null, field: SpillFieldData): ListedResult[] {
  const out: ListedResult[] = [];
  const q = analysis?.quantification;
  if (q) {
    out.push({
      id: "meter_mass_balance",
      range: toRange(q.volume_range_m3[0], q.volume_m3, q.volume_range_m3[1]),
      note: `±${q.uncertainty_pct}% · inlet/outlet meters`,
    });
  }
  for (const m of field.measurements) {
    if (m.kind === "water") {
      const e = estimateWaterVolume(m.areas);
      out.push({
        id: "field_water_bonn",
        range: e,
        measurementId: m.id, pending: m.pending,
        note: e.upper_uncertain ? "Upper bound uncertain (continuous true colour)" : undefined,
      });
    } else if (m.kind === "land") {
      const e = estimateLandVolume(m.input);
      if (e.volume) out.push({ id: "field_land_soil", range: e.volume, measurementId: m.id, pending: m.pending, note: `${e.retention_l_per_m3} L/m³ retention` });
    } else if (m.kind === "satellite") {
      const e = estimateSatelliteVolume(m.input);
      out.push({ id: "satellite_area", range: e, measurementId: m.id, pending: m.pending, note: "Screening estimate" });
    } else if (m.kind === "flowline") {
      const e = estimateFlowlineLoss(m.input);
      if (!("fallback" in e)) out.push({ id: "flowline_rate_drop", range: e, measurementId: m.id, pending: m.pending, note: e.multiphase_note });
    }
  }
  return out;
}
