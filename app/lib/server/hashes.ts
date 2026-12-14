/**
 * The two hashes a spill carries: the engine's analysis hash, and — when live
 * field entries exist — the report hash over analysis + field entries (the
 * value the PDF prints). Also used by Verify to recompute and check both.
 */
import type { PoolClient } from "pg";
import { analyze, verify as verifyAnalysis, type AnalyzeResponse } from "../engine/report";
import { reportHash } from "../quantify/reportSection";
import { fieldEntryHash, getSpill, lastIssuedReport, listFieldEntries, spillInputs } from "./db";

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
  /** rerun: true/false when the spill's own inputs were re-run, null when none were stored. */
  analysis: { hash: string; ok: boolean; rerun: boolean | null };
  report: { hash: string; ok: boolean; field_entries: number; tampered_entries: string[] } | null;
  /** The last spill PDF issued, and whether the hashes it printed still match. */
  issued: { at: string; report_hash: string; field_entries: number; matches: boolean } | null;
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
  // Re-run on this spill's own stored inputs; older spills without them get the stored-hash check only.
  const inputs = await spillInputs(client, spillId);
  const rerun = inputs ? analyze(inputs.readingsCsv, inputs.scenario).report.report_hash === stored.report.report_hash : null;
  const analysisOk = verifyAnalysis(stored) && rerun !== false;
  const analysis = { hash: stored.report.report_hash, ok: analysisOk, rerun };
  const entries = await listFieldEntries(client, spillId);
  const tampered = entries.filter((e) => fieldEntryHash(e) !== e.entry_hash).map((e) => e.id);
  const current = entries.length ? reportHash(stored.report.report_hash, entries) : stored.report.report_hash;
  const last = await lastIssuedReport(client, spillId);
  const issuedHash: string | undefined = last?.hashes ? last.hashes.report_hash ?? last.hashes.analysis_hash : undefined;
  const issued = last && issuedHash
    ? { at: last.at as string, report_hash: issuedHash, field_entries: last.hashes.field_entries ?? 0, matches: issuedHash === current }
    : null;
  if (!entries.length) return { analysis, report: null, issued };
  return {
    analysis,
    report: { hash: current, ok: analysisOk && tampered.length === 0, field_entries: entries.length, tampered_entries: tampered },
    issued,
  };
}
