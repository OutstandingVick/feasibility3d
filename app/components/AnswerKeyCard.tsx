"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { getAnswerKey, type AnswerKey } from "@/lib/api";
import { formatNumber, formatUtc } from "@/lib/format";

/** SPL-0001 only: reveal the simulated test's answer key next to the estimate. */
export function AnswerKeyCard({ spillId }: { spillId: string }) {
  const [key, setKey] = useState<AnswerKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      setKey(await getAnswerKey(spillId));
    } catch {
      setError("Could not load the answer key");
    } finally {
      setBusy(false);
    }
  }

  const sign = (x: number) => (x > 0 ? "+" : "");
  return (
    <section aria-label="Test answer key" className="card mb-5" data-answer-key>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="eyebrow">Test answer key</div>
          <p className="mt-1 text-sm text-muted">Simulated test — the answer key was hidden from the analysis engine.</p>
        </div>
        {!key && (
          <button type="button" onClick={reveal} disabled={busy} className="btn-primary flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Reveal test answer
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {key && (
        <table className="mt-4 w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-[0.08em] text-faint">
            <tr>
              <th className="py-2 font-medium">Quantity</th>
              <th className="py-2 font-medium">True (answer key)</th>
              <th className="py-2 font-medium">Estimated</th>
              <th className="py-2 font-medium">Difference</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-t border-border">
              <td className="py-2.5 text-text">Leak location</td>
              <td className="py-2.5">{formatNumber(key.location.true_m, 0)} m</td>
              <td className="py-2.5">{formatNumber(key.location.estimated_m, 0)} m <span className="text-muted">(±{formatNumber(key.location.uncertainty_m, 0)} m)</span></td>
              <td className="py-2.5" data-diff="location">{formatNumber(key.location.difference_m, 0)} m</td>
            </tr>
            <tr className="border-t border-border">
              <td className="py-2.5 text-text">Volume released</td>
              <td className="py-2.5">{formatNumber(key.volume.true_m3, 1)} m³</td>
              <td className="py-2.5">{formatNumber(key.volume.estimated_m3, 1)} m³</td>
              <td className="py-2.5" data-diff="volume">{sign(key.volume.difference_pct)}{formatNumber(key.volume.difference_pct, 2)} %</td>
            </tr>
            <tr className="border-t border-border">
              <td className="py-2.5 text-text">Hole size</td>
              <td className="py-2.5">{formatNumber(key.hole.true_mm, 1)} mm</td>
              <td className="py-2.5">{formatNumber(key.hole.estimated_mm, 1)} mm (equivalent)</td>
              <td className="py-2.5" data-diff="hole">{sign(key.hole.difference_mm)}{formatNumber(key.hole.difference_mm, 1)} mm</td>
            </tr>
            <tr className="border-t border-border">
              <td className="py-2.5 text-text">Leak start vs detection</td>
              <td className="py-2.5">{formatUtc(key.timing.true_start)}</td>
              <td className="py-2.5">detected {formatUtc(key.timing.detected_at)}<div className="text-xs text-muted">estimated start {formatUtc(key.timing.estimated_start)}</div></td>
              <td className="py-2.5" data-diff="timing">{key.timing.detection_delay_min} min to detect<div className="text-xs text-muted">start off by {key.timing.start_error_min} min</div></td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
