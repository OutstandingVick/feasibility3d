"use client";

import { formatNumber } from "@/lib/format";
import { BBL_PER_M3 } from "@/lib/quantify/common";
import { METHOD_LABELS, reconcile } from "@/lib/quantify/reconcile";
import { methodResults } from "@/lib/quantify/results";
import { useSpillFieldData } from "@/lib/quantify/store";
import { SourceBadge } from "@/components/SourceBadge";
import type { AnalyzeResponse, SpillDetail } from "@/lib/types";

/** The NOSDRA-reported volume next to this system's estimate, with the stated assumptions. */
export function NosdraComparison({ spill, analysis }: { spill: SpillDetail; analysis: AnalyzeResponse | null }) {
  const field = useSpillFieldData(spill.id);
  const rec = reconcile(methodResults(analysis, field));
  const n = spill.nosdra;
  if (!n) return null;
  const est = rec.combined;
  const estBbl = est ? est.range.best_m3 * BBL_PER_M3 : null;
  const diff = estBbl != null ? ((estBbl - n.volume_bbl) / n.volume_bbl) * 100 : null;
  return (
    <section aria-label="NOSDRA record and system estimate" className="card mb-5" data-nosdra-comparison>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="eyebrow">Source</div>
          <h2 className="card-title">NOSDRA {n.nosdra_id} · {n.operator}</h2>
          <p className="mt-1 text-sm text-muted">
            {n.facility} · {n.lga} LGA, {n.state} · cause: {n.cause}
          </p>
        </div>
        <SourceBadge source={spill.source} nosdraId={n.nosdra_id} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-[14px] bg-surface2 p-4">
          <div className="text-xs text-muted">NOSDRA reported</div>
          <div className="figure text-2xl" data-nosdra-volume>{formatNumber(n.volume_bbl, n.volume_bbl % 1 ? 2 : 0)} bbl</div>
          <div className="text-xs text-muted">
            {n.recovered_bbl != null ? `${formatNumber(n.recovered_bbl, n.recovered_bbl % 1 ? 2 : 0)} bbl recovered` : "Recovery not reported"}
            {n.cleanup_completed ? ` · clean-up completed ${n.cleanup_completed}` : ""}
          </div>
        </div>
        <div className="rounded-[14px] bg-surface2 p-4">
          <div className="text-xs text-muted">Feasibility3D estimate</div>
          <div className="figure text-2xl" data-system-volume>{estBbl != null ? `${formatNumber(estBbl, 0)} bbl` : "—"}</div>
          <div className="text-xs text-muted">
            {est ? `${formatNumber(est.range.best_m3, 1)} m³ · ${METHOD_LABELS[est.id]} · range ${formatNumber(est.range.low_m3 * BBL_PER_M3, 0)}–${formatNumber(est.range.high_m3 * BBL_PER_M3, 0)} bbl` : "No estimate yet"}
          </div>
        </div>
        <div className="rounded-[14px] bg-surface2 p-4">
          <div className="text-xs text-muted">Difference</div>
          <div className="figure text-2xl">{diff != null ? `${diff >= 0 ? "+" : ""}${formatNumber(diff, 1)} %` : "—"}</div>
          <div className="text-xs text-muted">
            Incident {n.incident_date}
            {n.jiv_date ? ` · JIV ${n.jiv_date}` : ""}
          </div>
        </div>
      </div>
      {n.assumptions?.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-text">How this was quantified (assumptions)</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            {n.assumptions.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
