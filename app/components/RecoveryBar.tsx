import { formatNumber } from "@/lib/format";
import type { RecoverySummary } from "@/lib/quantify/recovery";

/** Simple recovered vs remaining bar. */
export function RecoveryBar({ summary }: { summary: RecoverySummary }) {
  const pct = summary.recovered_pct;
  return (
    <div>
      <div
        role="meter"
        aria-label="Oil recovered"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        className="flex h-3 w-full overflow-hidden rounded-full bg-danger/20"
      >
        <div className="h-full rounded-full bg-primary-dark" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-xs tabular-nums">
        <span className="text-text">
          Recovered {formatNumber(summary.recovered_bbl, 0)} bbl ({formatNumber(pct, 1)}%)
        </span>
        <span className="text-muted">Remaining {formatNumber(summary.remaining_bbl, 0)} bbl</span>
      </div>
      {summary.over_recovered && (
        <p className="mt-1 text-xs text-danger">
          Recovered exceeds the spilled estimate; check the volume or the recovery records.
        </p>
      )}
    </div>
  );
}
