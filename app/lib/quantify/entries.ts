/**
 * Field quantification entries as stored on the server: one row per water,
 * land, satellite or flowline measurement, or recovery record. Shared by the
 * API (validation), the client store and the PDF report.
 */
import { APPEARANCE_CLASSES, type AppearanceArea } from "./water";
import { SOIL_TYPES, type LandInput } from "./land";
import type { SatelliteInput } from "./satellite";
import type { FlowlineInput } from "./flowline";
import { RECOVERY_METHOD_LABELS, type RecoveryEntry } from "./recovery";

export type EntryKind = "water" | "land" | "satellite" | "flowline" | "recovery";
export const ENTRY_KINDS: EntryKind[] = ["water", "land", "satellite", "flowline", "recovery"];

export type EntryPayload =
  | { kind: "water"; payload: { areas: AppearanceArea[] } }
  | { kind: "land"; payload: LandInput }
  | { kind: "satellite"; payload: SatelliteInput }
  | { kind: "flowline"; payload: FlowlineInput }
  | { kind: "recovery"; payload: RecoveryEntry };

export type FieldEntry = EntryPayload & {
  id: string;
  spill_id: string;
  created_by: string;
  created_at: string;
  entry_hash: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  delete_reason?: string | null;
  /** Server-assigned insertion order (created_at is only to the second). */
  seq?: number;
  /** Set when this entry was recorded as the corrected copy of another. */
  replaces?: string | null;
};

const num = (v: unknown, min = 0) => typeof v === "number" && Number.isFinite(v) && v >= min;
const optNum = (v: unknown, min = 0) => v === undefined || v === null || num(v, min);
const isDate = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const optStr = (v: unknown, max = 200) => v === undefined || v === null || (typeof v === "string" && v.length <= max);

/** Returns an error message, or null when the payload is valid for its kind. */
export function validateEntry(kind: unknown, p: unknown): string | null {
  if (!ENTRY_KINDS.includes(kind as EntryKind)) return "unknown kind";
  if (!p || typeof p !== "object") return "payload must be an object";
  const o = p as Record<string, unknown>;
  switch (kind as EntryKind) {
    case "water": {
      const areas = o.areas;
      if (!Array.isArray(areas) || areas.length === 0 || areas.length > 10) return "areas: 1–10 items";
      for (const a of areas as Record<string, unknown>[]) {
        if (!APPEARANCE_CLASSES.includes(a?.appearance as never)) return "unknown appearance class";
        if (!num(a.area) || (a.unit !== "m2" && a.unit !== "km2")) return "area must be ≥ 0 in m2 or km2";
      }
      return null;
    }
    case "land":
      if (!num(o.area_m2) || !(o.area_m2 as number)) return "area_m2 must be > 0";
      if (!SOIL_TYPES.includes(o.soil as never)) return "unknown soil type";
      if (!optNum(o.depth_m) || !optNum(o.retention_l_per_m3) || !optNum(o.reported_volume_m3)) return "bad number";
      return null;
    case "satellite":
      if (!num(o.area_km2) || !(o.area_km2 as number)) return "area_km2 must be > 0";
      if (o.appearance !== undefined && o.appearance !== "rainbow_metallic" && !APPEARANCE_CLASSES.includes(o.appearance as never))
        return "unknown appearance";
      if (!optStr(o.source)) return "source too long";
      return null;
    case "flowline":
      if (!num(o.gross_rate_bbl_d) || !num(o.water_cut_pct) || (o.water_cut_pct as number) > 100) return "bad rate or water cut";
      if (!isDate(o.leak_start) || !isDate(o.leak_stop) || Date.parse(o.leak_stop as string) <= Date.parse(o.leak_start as string))
        return "leak_stop must be after leak_start";
      if (!optNum(o.gor_scf_bbl) || !optNum(o.gross_rate_after_bbl_d) || !optNum(o.water_cut_after_pct)) return "bad number";
      return null;
    case "recovery":
      if (!num(o.recovered_bbl)) return "recovered_bbl must be ≥ 0";
      if (!isDate(o.start_date) || (o.end_date != null && !isDate(o.end_date))) return "bad date";
      if (!(String(o.method) in RECOVERY_METHOD_LABELS)) return "unknown method";
      return null;
  }
}

// --- Shape used by the UI and reconciliation ------------------------------

export type Measurement =
  | { id: string; kind: "water"; recorded_at: string; areas: AppearanceArea[]; pending?: boolean }
  | { id: string; kind: "land"; recorded_at: string; input: LandInput; pending?: boolean }
  | { id: string; kind: "satellite"; recorded_at: string; input: SatelliteInput; pending?: boolean }
  | { id: string; kind: "flowline"; recorded_at: string; input: FlowlineInput; pending?: boolean };

export type RecoveryRecord = RecoveryEntry & { id: string; pending?: boolean };

export interface SpillFieldData {
  measurements: Measurement[];
  recovery: RecoveryRecord[];
}

type Live = Pick<FieldEntry, "id" | "kind" | "payload" | "created_at"> & { pending?: boolean };

/** Live (not deleted) entries → measurements + recovery, in recorded order. */
export function toFieldData(entries: Live[]): SpillFieldData {
  const measurements: Measurement[] = [];
  const recovery: RecoveryRecord[] = [];
  for (const e of entries) {
    const meta = { id: e.id, recorded_at: e.created_at, ...(e.pending ? { pending: true } : {}) };
    if (e.kind === "water") measurements.push({ ...meta, kind: "water", areas: (e.payload as { areas: AppearanceArea[] }).areas });
    else if (e.kind === "recovery") recovery.push({ ...(e.payload as RecoveryEntry), ...meta });
    else measurements.push({ ...meta, kind: e.kind, input: e.payload } as Measurement);
  }
  return { measurements, recovery };
}
