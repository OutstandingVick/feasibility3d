/** Recovered vs remaining oil, against the spill's best volume estimate. */

export type RecoveryMethod =
  | "skimming"
  | "vacuum_truck"
  | "sorbents"
  | "manual_excavation"
  | "in_situ_burning"
  | "other";

export const RECOVERY_METHOD_LABELS: Record<RecoveryMethod, string> = {
  skimming: "Skimming",
  vacuum_truck: "Vacuum truck",
  sorbents: "Sorbents",
  manual_excavation: "Manual excavation",
  in_situ_burning: "In-situ burning",
  other: "Other",
};

export interface RecoveryEntry {
  recovered_bbl: number;
  /** ISO date (YYYY-MM-DD). */
  start_date: string;
  end_date?: string | null;
  method: RecoveryMethod;
}

export interface RecoverySummary {
  spilled_bbl: number;
  recovered_bbl: number;
  remaining_bbl: number;
  /** 0–100. */
  recovered_pct: number;
  /** More recovered than the best estimate of what was spilled. */
  over_recovered: boolean;
}

export function summariseRecovery(spilledBestBbl: number, entries: RecoveryEntry[]): RecoverySummary {
  const recovered = entries.reduce((s, e) => s + (e.recovered_bbl > 0 ? e.recovered_bbl : 0), 0);
  const spilled = Math.max(0, spilledBestBbl);
  return {
    spilled_bbl: spilled,
    recovered_bbl: recovered,
    remaining_bbl: Math.max(0, spilled - recovered),
    recovered_pct: spilled > 0 ? Math.min(100, (recovered / spilled) * 100) : 0,
    over_recovered: recovered > spilled,
  };
}
