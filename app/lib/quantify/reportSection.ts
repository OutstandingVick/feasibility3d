/**
 * The PDF report's Quantification section and the report hash over field
 * entries. Pure functions, shared by the report route and the tests.
 */
import type { AnalyzeResponse } from "@/lib/types";
import { canonicalDumps, sha256Hex } from "../engine/hash";
import { toFieldData, type FieldEntry, type Measurement } from "./entries";
import { SOIL_LABELS } from "./land";
import { METHOD_LABELS, reconcile, type Reconciled } from "./reconcile";
import { RECOVERY_METHOD_LABELS, summariseRecovery, type RecoverySummary } from "./recovery";
import { methodResults, type ListedResult } from "./results";
import { assumedBand } from "./satellite";
import { BONN_THICKNESS } from "./water";

export interface QuantRow {
  method: string;
  inputs: string;
  low_m3: number;
  best_m3: number;
  high_m3: number;
  best_bbl: number;
  confidence: string;
}

export interface QuantSection {
  rows: QuantRow[];
  combined: { method: string; best_m3: number; best_bbl: number; low_m3: number; high_m3: number } | null;
  disagree: boolean;
  max_deviation_pct: number;
  recovery: (RecoverySummary & { entries: string[] }) | null;
}

const n = (v: number, d = 2) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 });

export function describeInputs(m: Measurement): string {
  switch (m.kind) {
    case "water":
      return m.areas.map((a) => `${BONN_THICKNESS[a.appearance].label} ${n(a.area)} ${a.unit === "km2" ? "km²" : "m²"}`).join("; ");
    case "land": {
      const i = m.input;
      return [
        `${n(i.area_m2)} m² ${SOIL_LABELS[i.soil]}`,
        i.depth_m != null ? `depth ${n(i.depth_m, 3)} m` : null,
        i.retention_l_per_m3 != null ? `retention ${n(i.retention_l_per_m3)} L/m³` : null,
      ].filter(Boolean).join(", ");
    }
    case "satellite":
      return `${n(m.input.area_km2, 3)} km² · assumed ${assumedBand(m.input.appearance ?? "rainbow_metallic").label}${m.input.source ? ` · ${m.input.source}` : ""}`;
    case "flowline": {
      const i = m.input;
      return [
        `gross ${n(i.gross_rate_bbl_d)} bbl/d at ${n(i.water_cut_pct)}% water cut`,
        i.gross_rate_after_bbl_d != null ? `after ${n(i.gross_rate_after_bbl_d)} bbl/d` : null,
        i.gor_scf_bbl != null ? `GOR ${n(i.gor_scf_bbl)} scf/bbl` : null,
        `${i.leak_start} to ${i.leak_stop}`,
      ].filter(Boolean).join(", ");
    }
  }
}

/** Live (not deleted) entries only. */
export function quantificationSection(analysis: AnalyzeResponse, entries: FieldEntry[]): QuantSection {
  const field = toFieldData(entries.filter((e) => !e.deleted_at));
  const byId = new Map(field.measurements.map((m) => [m.id, m]));
  const listed = methodResults(analysis, field);
  const rec: Reconciled = reconcile(listed);
  const rows: QuantRow[] = rec.methods.map((m) => {
    // reconcile() keeps extra fields, so the measurement id survives.
    const id = (m as ListedResult).measurementId;
    const meas = id ? byId.get(id) : undefined;
    const q = analysis.quantification;
    return {
      method: METHOD_LABELS[m.id],
      inputs: meas
        ? describeInputs(meas)
        : q
          ? `Inlet/outlet meters, ±${q.uncertainty_pct}%`
          : "",
      low_m3: m.range.low_m3,
      best_m3: m.range.best_m3,
      high_m3: m.range.high_m3,
      best_bbl: m.range.best_bbl,
      confidence: m.confidence,
    };
  });
  const combined = rec.combined
    ? {
        method: METHOD_LABELS[rec.combined.id],
        best_m3: rec.combined.range.best_m3,
        best_bbl: rec.combined.range.best_bbl,
        low_m3: rec.combined.range.low_m3,
        high_m3: rec.combined.range.high_m3,
      }
    : null;
  const recovery =
    field.recovery.length && combined
      ? {
          ...summariseRecovery(combined.best_bbl, field.recovery),
          entries: field.recovery.map(
            (r) => `${n(r.recovered_bbl, 0)} bbl · ${RECOVERY_METHOD_LABELS[r.method]} · ${r.start_date}${r.end_date ? ` to ${r.end_date}` : ""}`,
          ),
        }
      : null;
  return { rows, combined, disagree: rec.disagree, max_deviation_pct: Math.round(rec.max_deviation * 100), recovery };
}

/**
 * The report hash. With no field entries it is the engine's analysis hash,
 * unchanged. With entries it is sha256 over the analysis hash and each live
 * entry's content and entry hash, so editing any entry changes the report hash.
 */
export function reportHash(analysisHash: string, entries: FieldEntry[]): string {
  const live = entries.filter((e) => !e.deleted_at);
  if (live.length === 0) return analysisHash;
  const body = {
    analysis_report_hash: analysisHash,
    field_entries: live
      .map((e) => ({ id: e.id, kind: e.kind, payload: e.payload, created_by: e.created_by, created_at: e.created_at, entry_hash: e.entry_hash }))
      .sort((a, b) => (a.created_at + a.id).localeCompare(b.created_at + b.id)),
  };
  return "sha256:" + sha256Hex(canonicalDumps(body));
}
