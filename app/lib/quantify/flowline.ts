/**
 * Flowlines (well → manifold): oil lost from the drop in well production.
 *
 * Oil lost = (pre-leak net oil rate − post-leak net oil rate) × duration, with
 * net oil = gross rate × (1 − water cut). Flow here is multiphase (oil, water,
 * gas), so the band is wider than a trunk-line mass balance: ±25 % by default.
 * With no post-leak rate there is nothing to difference, so the caller should
 * fall back to the meter-based method when the line has meters, else the
 * field method.
 */
import { toRange, type VolumeRange } from "./common";

/** Facility types the quantification methods know about (matches the scenario's pipeline type). */
export type FacilityType = "trunk_line" | "flow_line";

export const FLOWLINE_UNCERTAINTY = 0.25;
const M3_PER_BBL = 1 / 6.28981;
const HOURS_PER_DAY = 24;

export interface FlowlineInput {
  /** Well test gross liquid rate before the leak, bbl/d. */
  gross_rate_bbl_d: number;
  /** Water cut, 0–100 %. */
  water_cut_pct: number;
  /** Gas–oil ratio, scf/bbl (recorded for the report; not used in the oil volume). */
  gor_scf_bbl?: number | null;
  /** ISO timestamps. */
  leak_start: string;
  leak_stop: string;
  /** Gross rate measured downstream during the leak, bbl/d, if known. */
  gross_rate_after_bbl_d?: number | null;
  /** Water cut during the leak; defaults to the pre-leak water cut. */
  water_cut_after_pct?: number | null;
  /** Whether the line has inlet/outlet meters for a mass balance. */
  has_meters?: boolean;
  uncertainty?: number;
}

export type FlowlineEstimate =
  | (VolumeRange & {
      method: "flowline_rate_drop";
      duration_h: number;
      pre_net_bbl_d: number;
      post_net_bbl_d: number;
      uncertainty_pct: number;
      multiphase_note: string;
    })
  | {
      method: "flowline_rate_drop";
      fallback: "meter_mass_balance" | "field";
      reason: string;
    };

export const MULTIPHASE_NOTE = "Multiphase flow: wider uncertainty (±25 % default).";

export function netOilRate(gross_bbl_d: number, waterCutPct: number): number {
  const wc = Math.min(100, Math.max(0, waterCutPct)) / 100;
  return Math.max(0, gross_bbl_d) * (1 - wc);
}

export function durationHours(start: string, stop: string): number {
  const ms = Date.parse(stop) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("leak stop must be after leak start");
  return ms / 3_600_000;
}

export function estimateFlowlineLoss(input: FlowlineInput): FlowlineEstimate {
  if (input.gross_rate_after_bbl_d == null) {
    return input.has_meters
      ? { method: "flowline_rate_drop", fallback: "meter_mass_balance", reason: "No post-leak rate; the line has meters." }
      : { method: "flowline_rate_drop", fallback: "field", reason: "No post-leak rate and no meters." };
  }
  const hours = durationHours(input.leak_start, input.leak_stop);
  const pre = netOilRate(input.gross_rate_bbl_d, input.water_cut_pct);
  const post = netOilRate(input.gross_rate_after_bbl_d, input.water_cut_after_pct ?? input.water_cut_pct);
  const bestBbl = Math.max(0, pre - post) * (hours / HOURS_PER_DAY);
  const u = input.uncertainty ?? FLOWLINE_UNCERTAINTY;
  const best = bestBbl * M3_PER_BBL;
  return {
    method: "flowline_rate_drop",
    duration_h: hours,
    pre_net_bbl_d: pre,
    post_net_bbl_d: post,
    uncertainty_pct: u * 100,
    multiphase_note: MULTIPHASE_NOTE,
    ...toRange(best * (1 - u), best, best * (1 + u)),
  };
}
