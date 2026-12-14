/**
 * Test answer key for a simulated spill (SPL-0001). Read from the stored
 * scenario on the server, only after the analysis is stored, and only for
 * simulated tests. The analyser never sees it (see blindScenario), and it is
 * not part of any hash.
 */
import type { PoolClient } from "pg";

export const ANSWER_KEY_LABEL = "Simulated test — the answer key was hidden from the analysis engine.";

export interface AnswerKey {
  label: string;
  location: { true_m: number; estimated_m: number; difference_m: number; uncertainty_m: number };
  volume: { true_m3: number; estimated_m3: number; difference_pct: number };
  hole: { true_mm: number; estimated_mm: number; difference_mm: number };
  timing: { true_start: string; estimated_start: string; detected_at: string; detection_delay_min: number; start_error_min: number };
}

const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const minutes = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

export async function answerKey(client: PoolClient, spillId: string): Promise<AnswerKey | null> {
  const r = await client.query("SELECT source, analysis_json, scenario_json FROM spills WHERE id = $1", [spillId]);
  const row = r.rows[0];
  if (!row || row.source !== "simulated" || !row.analysis_json || !row.scenario_json) return null;
  const a = JSON.parse(row.analysis_json);
  const sc = JSON.parse(row.scenario_json);
  const truth = sc.ground_truth;
  if (!truth || !sc.leak || !a.leak || !a.quantification) return null;
  const trueMm = sc.leak.hole_diameter_m * 1000;
  return {
    label: ANSWER_KEY_LABEL,
    location: {
      true_m: sc.leak.location_m,
      estimated_m: a.leak.location_m,
      difference_m: Math.round(Math.abs(a.leak.location_m - sc.leak.location_m)),
      uncertainty_m: a.leak.location_uncertainty_m,
    },
    volume: {
      true_m3: truth.volume_released_m3,
      estimated_m3: a.quantification.volume_m3,
      difference_pct: round(((a.quantification.volume_m3 - truth.volume_released_m3) / truth.volume_released_m3) * 100, 2),
    },
    hole: { true_mm: round(trueMm), estimated_mm: a.quantification.equivalent_hole_mm, difference_mm: round(a.quantification.equivalent_hole_mm - trueMm) },
    timing: {
      true_start: sc.timeline.leak_start,
      estimated_start: a.leak.estimated_start,
      detected_at: a.leak.detected_at,
      detection_delay_min: minutes(sc.timeline.leak_start, a.leak.detected_at),
      start_error_min: minutes(sc.timeline.leak_start, a.leak.estimated_start),
    },
  };
}
