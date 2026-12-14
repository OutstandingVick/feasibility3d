/**
 * NOSDRA spill records (2026) used for the demo, and how each is quantified.
 * Source values are copied from the records; anything marked "assumed" is
 * ours, stated so the estimate can be checked.
 */
import { canonicalHash } from "../engine/hash";
import { hashInput, type AnalyzeResponse } from "../engine/report";

export type SpillSource = "simulated" | "reconstruction" | "nosdra";

export const SOURCE_LABELS: Record<SpillSource, string> = {
  simulated: "Simulated test",
  reconstruction: "Reconstruction (modelled from NOSDRA data)",
  nosdra: "NOSDRA record",
};

export interface NosdraRecord {
  nosdra_id: string;
  operator: string;
  facility: string;
  lga: string;
  state: string;
  lat: number;
  lon: number;
  incident_date: string;
  jiv_date: string | null;
  volume_bbl: number;
  recovered_bbl: number | null;
  cleanup_completed: string | null;
  terrain: string;
  cause: string;
}

export const NOSDRA_480322: NosdraRecord = {
  nosdra_id: "480322", operator: "SEPLAT", facility: "4'' Well 27L & 28T flowline ROW", lga: "Sapele", state: "Delta",
  lat: 5.9202222, lon: 5.5694278, incident_date: "2026-10-30", jiv_date: "2026-10-31", volume_bbl: 150,
  recovered_bbl: null, cleanup_completed: null, terrain: "land", cause: "Sabotage",
};
export const NOSDRA_475249: NosdraRecord = {
  nosdra_id: "475249", operator: "SPDC", facility: "10'' Diebu Creek–Nun River Delivery Line ROW", lga: "Southern Ijaw", state: "Bayelsa",
  lat: 4.7523, lon: 6.10277, incident_date: "2026-08-23", jiv_date: null, volume_bbl: 88,
  recovered_bbl: 30, cleanup_completed: null, terrain: "swamp", cause: "Sabotage",
};
export const NOSDRA_478027: NosdraRecord = {
  nosdra_id: "478027", operator: "NDWEST", facility: "W14T wellhead Okpare-Olomu", lga: "Ughelli-South", state: "Delta",
  lat: 5.4230556, lon: 5.9025, incident_date: "2026-08-26", jiv_date: "2026-08-27", volume_bbl: 704.5,
  recovered_bbl: 440.25, cleanup_completed: null, terrain: "land", cause: "Operational / maintenance error",
};
export const NOSDRA_466367: NosdraRecord = {
  nosdra_id: "466367", operator: "Renaissance", facility: "24'' Trans Ramos pipeline at Odimodi", lga: "Burutu", state: "Delta",
  lat: 5.2999944, lon: 5.3683667, incident_date: "2026-04-21", jiv_date: "2026-04-23", volume_bbl: 2466,
  recovered_bbl: 1660, cleanup_completed: "2026-07-10", terrain: "swamp", cause: "Sabotage",
};

/**
 * A spill with no meter data: the record itself, in the analysis shape the app
 * stores, hashed the same way (so Verify checks it was not edited). Volume
 * comes from the field method entries, not from here.
 */
export function recordAnalysis(
  rec: NosdraRecord,
  o: { pipelineId: string; pipelineType: string; leakStart: string; leakStop: string | null },
): AnalyzeResponse {
  const hours = o.leakStop ? Math.round(((Date.parse(o.leakStop) - Date.parse(o.leakStart)) / 3.6e6) * 100) / 100 : 0;
  const response: AnalyzeResponse = {
    detected: true,
    pipeline_id: o.pipelineId,
    baseline: { q_in_m3s: 0, q_out_m3s: 0, p_in_bar: 0, p_out_bar: 0, window_start: o.leakStart, window_end: o.leakStart },
    leak: {
      detected_at: o.leakStart,
      estimated_start: o.leakStart,
      shut_in_at: o.leakStop,
      duration_hours: hours,
      location_m: 0,
      location_lonlat: [rec.lon, rec.lat],
      location_uncertainty_m: 0,
      pipeline_type: o.pipelineType,
      terrain: rec.terrain === "swamp" ? "water" : rec.terrain,
    },
    quantification: null,
    impact: null,
    report: {
      method_version: "NOSDRA record · field methods",
      generated_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      input_hash: canonicalHash(rec),
      report_hash: "",
    },
  };
  response.report.report_hash = canonicalHash(hashInput(response));
  return response;
}
