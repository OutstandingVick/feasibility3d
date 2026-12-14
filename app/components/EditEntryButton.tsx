"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { correctEntry, getServerEntry } from "@/lib/quantify/store";
import { validateEntry } from "@/lib/quantify/entries";

type Leaf = { path: (string | number)[]; value: string | number | boolean | null };

/** Every editable value in a payload, with its path (nested areas included). */
function leaves(v: unknown, path: (string | number)[] = []): Leaf[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, [...path, i]));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => leaves(x, [...path, k]));
  return [{ path, value: v as Leaf["value"] }];
}

function setAt(root: unknown, path: (string | number)[], value: unknown): unknown {
  if (!path.length) return value;
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const arr = [...root];
    arr[head as number] = setAt(arr[head as number], rest, value);
    return arr;
  }
  const obj = { ...(root as Record<string, unknown>) };
  obj[head] = setAt(obj[head], rest, value);
  return obj;
}

const label = (p: Leaf["path"]) =>
  p.map((s) => (typeof s === "number" ? `#${s + 1}` : s.replace(/_/g, " "))).join(" · ");

/**
 * Correct a synced entry: edit its values, give a reason, and the original is
 * removed (kept on record) while the corrected copy is recorded, in one step.
 */
export function EditEntryButton({ spillId, entryId, label: aria }: { spillId: string; entryId: string; label: string }) {
  const [draft, setDraft] = useState<unknown>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const entry = getServerEntry(spillId, entryId);
  if (!entry) return null; // pending entries are edited by removing and re-adding

  if (draft === null) {
    return (
      <button type="button" aria-label={aria} onClick={() => setDraft(entry.payload)} className="icon-btn h-7 w-7">
        <Pencil className="h-3.5 w-3.5" />
      </button>
    );
  }
  const fields = leaves(draft);
  return (
    <form
      className="w-72 space-y-2 rounded-[12px] border border-border bg-surface p-3 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = validateEntry(entry.kind, draft);
        if (problem) return setError(problem);
        if (reason.trim().length < 3) return setError("Give a reason (at least 3 characters).");
        void correctEntry(spillId, entryId, reason.trim(), entry.kind, draft);
        setDraft(null);
        setReason("");
        setError(null);
      }}
    >
      {fields.map((f) => {
        const key = f.path.join(".");
        const numeric = typeof f.value === "number";
        return (
          <label key={key} className="block text-xs text-muted">
            {label(f.path)}
            <input
              aria-label={label(f.path)}
              type={numeric ? "number" : "text"}
              step="any"
              value={f.value === null ? "" : String(f.value)}
              onChange={(e) => {
                const raw = e.target.value;
                const next = numeric ? (raw === "" ? null : Number(raw)) : f.value === null && raw === "" ? null : raw;
                setDraft(setAt(draft, f.path, next));
              }}
              className="mt-0.5 h-8 w-full rounded-[8px] border border-border bg-surface px-2 text-xs text-text outline-none focus:border-text"
            />
          </label>
        );
      })}
      <input
        aria-label="Reason for correcting"
        placeholder="Reason for the correction (kept on record)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="h-8 w-full rounded-[8px] border border-border bg-surface px-2 text-xs text-text outline-none focus:border-text"
      />
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => { setDraft(null); setError(null); }} className="h-8 px-1.5 text-xs text-muted hover:text-text">
          Cancel
        </button>
        <button type="submit" className="btn-primary h-8 rounded-[8px] px-2.5 text-xs font-medium">
          Save correction
        </button>
      </div>
    </form>
  );
}
