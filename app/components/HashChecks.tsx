"use client";

import { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { verify } from "@/lib/api";
import { useSpillHashes } from "@/lib/useSpillHashes";
import { ANALYSIS_HASH_LABEL, REPORT_HASH_LABEL, type VerifyResponse } from "@/lib/types";
import { CopyField } from "@/components/CopyField";

export type HashResult =
  | { analysis: boolean; report: boolean | null; rerun: boolean | null; issued: VerifyResponse["issued"] }
  | "error";

/** Run Verify for one spill: analysis hash and (with field entries) report hash. */
export async function verifySpillHashes(spillId: string): Promise<HashResult> {
  try {
    const v: VerifyResponse = await verify(spillId);
    return {
      analysis: !!v.analysis?.ok,
      report: v.report ? v.report.ok : null,
      rerun: v.analysis?.rerun ?? null,
      issued: v.issued ?? null,
    };
  } catch {
    return "error";
  }
}

export function Mark({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="inline-flex items-center gap-1 text-success"><Check className="h-3.5 w-3.5" aria-hidden />Verified</span>
  ) : (
    <span className="inline-flex items-center gap-1 text-danger"><X className="h-3.5 w-3.5" aria-hidden />Mismatch</span>
  );
}

/** Integrity tab: both hashes (report hash only when field entries exist), each with its Verify result. */
export function HashChecks({ spillId, analysisHash }: { spillId: string; analysisHash: string }) {
  const hashes = useSpillHashes(spillId, analysisHash);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<HashResult | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    setResult(await verifySpillHashes(spillId));
    setBusy(false);
  }

  const r = result && result !== "error" ? result : null;
  return (
    <div className="space-y-3">
      <div>
        <CopyField label={ANALYSIS_HASH_LABEL} value={hashes.analysis_hash} />
        {r && (
          <div className="mt-1 text-xs" data-testid="analysis-check">
            <Mark ok={r.analysis} />
            <span className="ml-2 text-muted">
              {r.rerun === null ? "stored hash checked (no stored inputs to re-run)" : "re-run on this spill's own readings"}
            </span>
          </div>
        )}
      </div>
      {hashes.report_hash && (
        <div>
          <CopyField label={REPORT_HASH_LABEL} value={hashes.report_hash} />
          <div className="mt-1 text-xs text-muted">
            Covers the analysis and {hashes.field_entries} field entr{hashes.field_entries === 1 ? "y" : "ies"}; the PDF report prints this value.
          </div>
          {r && r.report !== null && <div className="mt-1 text-xs" data-testid="report-check"><Mark ok={r.report} /></div>}
        </div>
      )}
      {r?.issued && (
        <div className="text-xs" data-testid="issued-check">
          <span className="text-muted">Last issued PDF ({r.issued.at.replace("T", " ").replace("Z", " UTC")}): </span>
          {r.issued.matches ? (
            <span className="text-success">same hash as now ✓</span>
          ) : (
            <span className="text-warn">
              hash has changed since it was issued ({r.issued.field_entries} field entr{r.issued.field_entries === 1 ? "y" : "ies"} then,{" "}
              {hashes.field_entries} now). Issue a new PDF if the change is expected.
            </span>
          )}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="flex items-center gap-2 rounded-lg btn-primary px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Verify now
        </button>
        {result === "error" && <span className="text-sm text-danger">Could not verify</span>}
      </div>
    </div>
  );
}
