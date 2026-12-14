"use client";

import { useEffect, useState } from "react";
import { getSpillHashes } from "./api";
import { useSpillFieldData } from "./quantify/store";
import type { SpillHashes } from "./types";

/**
 * The spill's analysis hash and, when it has live field entries, the report
 * hash (analysis + field entries). Refetched whenever the entries change.
 */
export function useSpillHashes(spillId: string, analysisHash: string): SpillHashes {
  const field = useSpillFieldData(spillId);
  const key = [...field.measurements, ...field.recovery]
    .filter((e) => !e.pending)
    .map((e) => e.id)
    .sort()
    .join(",");
  const [h, setH] = useState<SpillHashes | null>(null);
  useEffect(() => {
    let alive = true;
    getSpillHashes(spillId)
      .then((v) => alive && setH(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [spillId, key]);
  return h && h.analysis_hash === analysisHash ? h : { analysis_hash: analysisHash, report_hash: null, field_entries: 0 };
}
