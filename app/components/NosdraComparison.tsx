"use client";

import { formatNumber } from "@/lib/format";
import { BBL_PER_M3 } from "@/lib/quantify/common";
import { METHOD_LABELS, reconcile } from "@/lib/quantify/reconcile";
import { methodResults } from "@/lib/quantify/results";
import { useSpillFieldData } from "@/lib/quantify/store";
import { SourceBadge } from "@/components/SourceBadge";
import type { AnalyzeResponse, SpillDetail } from "@/lib/types";

const bbl = (v: number) => formatNumber(v, v % 1 ? 2 : 0);

/**
 * A spill calibrated to NOSDRA's reported volume. The estimate was made to
 * reproduce that figure, so it is not an independent check of accuracy: show
 * the range and the assumptions that reproduce it, for the field team to confirm.
 */
export function NosdraComparison({ spill, analysis }: { spill: SpillDetail; analysis: AnalyzeResponse | null }) {
  const field = useSpillFieldData(spill.id);
  const rec = reconcile(methodResults(analysis, field));
  const n = spill.nosdra;
  if (!n) return null;
  const est = rec.combined;
  const pct = est ? Math.round(((est.range.high_m3 - est.range.best_m3) / est.range.best_m3) * 1000) / 10 : null;
  return (
    <section aria-label="Calibrated to NOSDRA's reported volume" className="card mb-5" data-nosdra-comparison>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="eyebrow">Calibrated to NOSDRA&apos;s reported volume</div>
          <h2 className="card-title">NOSDRA {n.nosdra_id} · {n.operator}</h2>
          <p className="mt-1 text-sm text-muted">
            {n.facility} · {n.lga} LGA, {n.state} · cause: {n.cause} · incident {n.incident_date}
            {n.jiv_date ? ` · JIV ${n.jiv_date}` : ""}
          </p>
        </div>
        <SourceBadge source={spill.source} nosdraId={n.nosdra_id} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-[14px] bg-surface2 p-4">
          <div className="text-xs text-muted">NOSDRA reported volume</div>
          <div className="figure text-2xl" data-nosdra-volume>{bbl(n.volume_bbl)} bbl</div>
          <div className="text-xs text-muted">
            {n.recovered_bbl != null ? `${bbl(n.recovered_bbl)} bbl recovered` : "Recovery not reported"}
            {n.cleanup_completed ? ` · clean-up completed ${n.cleanup_completed}` : ""}
          </div>
        </div>
        <div className="rounded-[14px] bg-surface2 p-4">
          <div className="text-xs text-muted">Range under these assumptions</div>
          <div className="figure text-2xl" data-system-volume>
            {est ? `${formatNumber(est.range.low_m3 * BBL_PER_M3, 0)}–${formatNumber(est.range.high_m3 * BBL_PER_M3, 0)} bbl` : "—"}
          </div>
          <div className="text-xs text-muted">
            {est ? `±${pct} % · ${METHOD_LABELS[est.id]}` : "No estimate yet"}
          </div>
        </div>
      </div>
      <div className="mt-4 rounded-[14px] border border-warn/40 bg-warn/5 p-4 text-sm" data-plausibility>
        <div className="text-xs font-medium uppercase tracking-[0.08em] text-warn">Plausibility check — field team to confirm</div>
        {n.calibration && <p className="mt-1 text-text">{n.calibration}</p>}
        {n.assumptions?.length > 0 && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            {n.assumptions.map((a) => <li key={a}>{a}</li>)}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">
          These inputs were chosen to reproduce the reported volume, so agreement with NOSDRA is by construction, not an independent check.
        </p>
      </div>
    </section>
  );
}
