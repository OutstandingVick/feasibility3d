/**
 * The two hashes a spill carries: the engine's analysis hash, and — when live
 * field entries exist — the report hash over analysis + field entries (the
 * value the PDF prints). Also used by Verify to recompute and check both.
 */
import type { PoolClient } from "pg";
import { analyze, verify as verifyAnalysis, type AnalyzeResponse } from "../engine/report";
import { readingsCsv, scenario } from "../engine/load";
import { reportHash } from "../quantify/reportSection";
import { fieldEntryHash, getSpill, listFieldEntries } from "./db";

export { ANALYSIS_HASH_LABEL, REPORT_HASH_LABEL } from "../types";

export interface SpillHashes {
  analysis_hash: string;
  /** Null when the spill has no live field entries (then only the analysis hash applies). */
  report_hash: string | null;
  field_entries: number;
}

export async function spillHashes(client: PoolClient, spillId: string): Promise<SpillHashes | null> {
  const spill = await getSpill(client, spillId);
  const analysis = spill?.analysis as AnalyzeResponse | undefined;
  if (!analysis?.report) return null;
  const entries = await listFieldEntries(client, spillId);
  const analysisHash = analysis.report.report_hash;
  return {
    analysis_hash: analysisHash,
    report_hash: entries.length ? reportHash(analysisHash, entries) : null,
    field_entries: entries.length,
  };
}

export interface SpillVerification {
  analysis: { hash: string; ok: boolean };
  report: { hash: string; ok: boolean; field_entries: number; tampered_entries: string[] } | null;
}

/**
 * Analysis: the stored analysis still hashes to its report hash, and re-running
 * the method on the same input reproduces it. Report: every live entry still
 * matches its entry hash, and the report hash is recomputed from them.
 */
export async function verifySpill(client: PoolClient, spillId: string): Promise<SpillVerification | null> {
  const spill = await getSpill(client, spillId);
  const stored = spill?.analysis as AnalyzeResponse | undefined;
  if (!stored?.report) return null;
  const rerun = analyze(readingsCsv, scenario);
  const analysisOk = verifyAnalysis(stored) && rerun.report.report_hash === stored.report.report_hash;
  const entries = await listFieldEntries(client, spillId);
  if (!entries.length) return { analysis: { hash: stored.report.report_hash, ok: analysisOk }, report: null };
  const tampered = entries.filter((e) => fieldEntryHash(e) !== e.entry_hash).map((e) => e.id);
  return {
    analysis: { hash: stored.report.report_hash, ok: analysisOk },
    report: {
      hash: reportHash(stored.report.report_hash, entries),
      ok: analysisOk && tampered.length === 0,
      field_entries: entries.length,
      tampered_entries: tampered,
    },
  };
}
