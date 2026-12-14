"use client";

import { AlertTriangle } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { BBL_PER_M3 } from "@/lib/quantify/common";
import { METHOD_LABELS, reconcile } from "@/lib/quantify/reconcile";
import type { Confidence } from "@/lib/quantify/common";
import { summariseRecovery } from "@/lib/quantify/recovery";
import { methodResults, type ListedResult } from "@/lib/quantify/results";
import { useSpillFieldData } from "@/lib/quantify/store";
import { RemoveEntryButton } from "@/components/RemoveEntryButton";
import { EditEntryButton } from "@/components/EditEntryButton";
import { RecoveryBar } from "@/components/RecoveryBar";
import type { AnalyzeResponse } from "@/lib/types";

const CONF_STYLE: Record<Confidence, string> = {
  high: "bg-primary text-text",
  medium: "bg-surface3 text-text",
  low: "bg-danger/15 text-danger",
};

/** Every quantification method used on a spill, with the combined best estimate. */
export function ReconciledEstimate({ spillId, analysis }: { spillId: string; analysis: AnalyzeResponse | null }) {
  const field = useSpillFieldData(spillId);
  const results = methodResults(analysis, field);
  const rec = reconcile(results);
  const combinedBbl = rec.combined ? rec.combined.range.best_m3 * BBL_PER_M3 : 0;
  const recovery = field.recovery.length ? summariseRecovery(combinedBbl, field.recovery) : null;

  return (
    <section aria-labelledby="reconciled-title" className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="reconciled-title" className="text-sm font-medium text-text">Reconciled estimate</h3>
        {rec.combined && (
          <div className="text-right">
            <div className="text-lg font-semibold tabular-nums text-text">
              {formatNumber(rec.combined.range.best_m3, 1)} m³
              <span className="ml-2 text-sm font-normal text-muted">{formatNumber(combinedBbl, 0)} bbl</span>
            </div>
            <div className="text-xs text-muted">Best estimate · {METHOD_LABELS[rec.combined.id]}</div>
          </div>
        )}
      </div>

      {rec.disagree && (
        <p role="status" className="mt-3 flex items-center gap-2 rounded-[10px] bg-danger/10 px-3 py-2 text-xs text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Methods disagree by more than 50 % ({formatNumber(rec.max_deviation * 100, 0)} % from the best estimate). Review the inputs.
        </p>
      )}

      {rec.methods.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No quantification yet. Add a field measurement below.</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-[0.08em] text-muted">
            <tr>
              <th className="py-2 font-medium">Method</th>
              <th className="py-2 font-medium">Range (m³)</th>
              <th className="py-2 font-medium">Best</th>
              <th className="py-2 font-medium">Confidence</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {rec.methods.map((m, i) => {
              const measurementId = (m as ListedResult).measurementId;
              return (
                <tr key={measurementId ?? `${m.id}-${i}`} className="border-t border-border align-top">
                  <td className="py-2.5 pr-3 text-text">
                    {METHOD_LABELS[m.id]}
                    {m.note && <div className="text-xs text-muted">{m.note}</div>}
                    {(m as ListedResult).pending && <div className="text-xs text-warn">Not synced yet: will send when online</div>}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-text">
                    {formatNumber(m.range.low_m3, 2)} – {formatNumber(m.range.high_m3, 2)}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-text">
                    {formatNumber(m.range.best_m3, 2)}
                    <div className="text-xs text-muted">{formatNumber(m.range.best_bbl, 0)} bbl</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={`pill text-xs font-medium ${CONF_STYLE[m.confidence]}`}>{m.confidence}</span>
                  </td>
                  <td className="py-2.5 text-right">
                    {measurementId && (
                      <div className="flex flex-wrap items-start justify-end gap-1">
                        <EditEntryButton spillId={spillId} entryId={measurementId} label={`Correct ${METHOD_LABELS[m.id]} measurement`} />
                        <RemoveEntryButton spillId={spillId} entryId={measurementId} label={`Remove ${METHOD_LABELS[m.id]} measurement`} />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {recovery && (
        <div className="mt-4 border-t border-border pt-4">
          <h4 className="mb-2 text-xs font-medium uppercase tracking-[0.08em] text-muted">Recovered vs remaining</h4>
          <RecoveryBar summary={recovery} />
        </div>
      )}
    </section>
  );
}
