"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { removeEntry } from "@/lib/quantify/store";

/** Remove a field entry: asks for a reason, then soft-deletes it (kept on record). */
export function RemoveEntryButton({ spillId, entryId, label }: { spillId: string; entryId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const ok = reason.trim().length >= 3;

  if (!open) {
    return (
      <button type="button" aria-label={label} onClick={() => setOpen(true)} className="icon-btn h-7 w-7">
        <X className="h-3.5 w-3.5" />
      </button>
    );
  }
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        void removeEntry(spillId, entryId, reason.trim());
        setOpen(false);
        setReason("");
      }}
    >
      <input
        autoFocus
        aria-label="Reason for removing"
        placeholder="Reason (kept on record)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="h-8 w-48 rounded-[8px] border border-border bg-surface px-2 text-xs text-text outline-none focus:border-text"
      />
      <button type="submit" disabled={!ok} className="btn-primary h-8 rounded-[8px] px-2.5 text-xs font-medium disabled:opacity-40">
        Remove
      </button>
      <button type="button" aria-label="Cancel" onClick={() => setOpen(false)} className="h-8 px-1.5 text-xs text-muted hover:text-text">
        Cancel
      </button>
    </form>
  );
}
