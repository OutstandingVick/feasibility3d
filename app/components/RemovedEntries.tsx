"use client";

import { useState } from "react";
import { useRemovedEntries } from "@/lib/quantify/store";
import { METHOD_LABELS } from "@/lib/quantify/reconcile";
import type { FieldEntry } from "@/lib/quantify/entries";

const KIND_LABEL = (k: FieldEntry["kind"]) =>
  k === "recovery" ? "Recovery" : (METHOD_LABELS as Record<string, string>)[k] ?? k;

function summary(e: FieldEntry): string {
  const p = e.payload as Record<string, unknown>;
  if (e.kind === "recovery") return `${p.recovered_bbl} bbl, ${p.start_date}`;
  if (e.kind === "water") return `${(p.areas as unknown[] | undefined)?.length ?? 0} area(s)`;
  return Object.entries(p)
    .filter(([, v]) => typeof v === "number")
    .slice(0, 3)
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`)
    .join(", ");
}

/** "Show removed": entries taken out, with who removed them, when and why. */
export function RemovedEntries({ spillId }: { spillId: string }) {
  const removed = useRemovedEntries(spillId);
  const [open, setOpen] = useState(false);
  if (!removed.length) return null;
  return (
    <div className="card">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm font-medium text-text hover:underline">
        {open ? "Hide removed" : "Show removed"} ({removed.length})
      </button>
      {open && (
        <ul className="mt-3 space-y-2 text-sm">
          {removed.map((e) => (
            <li key={e.id} className="rounded-[8px] bg-surface2 px-3 py-2">
              <div className="text-text">
                <span className="line-through decoration-muted">{KIND_LABEL(e.kind)}: {summary(e)}</span>
              </div>
              <div className="text-xs text-muted">
                Recorded by {e.created_by} · removed by {e.deleted_by} on {e.deleted_at?.replace("T", " ").replace("Z", " UTC")}
              </div>
              <div className="text-xs text-text">Reason: {e.delete_reason}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
