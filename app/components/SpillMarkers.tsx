"use client";

import { useEffect, useState } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import { useRouter } from "next/navigation";
import { getSpills } from "@/lib/api";
import { formatBbl } from "@/lib/format";
import type { SpillStatus, SpillSummary } from "@/lib/types";

export const STATUS_COLOR: Record<SpillStatus, string> = {
  detected: "#b94a3c",
  jiv: "#c28a2c",
  cleanup: "#5b7a99",
  closed: "#5f8550",
};
export const STATUS_NAME: Record<SpillStatus, string> = { detected: "Detected", jiv: "JIV", cleanup: "Clean-up", closed: "Closed" };

/** Every recorded spill as a marker coloured by status; click opens the spill. */
export function SpillMarkers({ onLoaded }: { onLoaded?: (s: SpillSummary[]) => void }) {
  const [spills, setSpills] = useState<SpillSummary[]>([]);
  const router = useRouter();
  useEffect(() => {
    getSpills()
      .then((s) => {
        setSpills(s);
        onLoaded?.(s);
      })
      .catch(() => {});
  }, [onLoaded]);
  return (
    <>
      {spills
        .filter((s) => s.location_lat != null && s.location_lon != null)
        .map((s) => (
          <CircleMarker
            key={s.id}
            center={[s.location_lat!, s.location_lon!]}
            radius={8}
            pathOptions={{ color: "#ffffff", weight: 2, fillColor: STATUS_COLOR[s.status], fillOpacity: 0.95 }}
            eventHandlers={{ click: () => router.push(`/spills/${s.id}`) }}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              <strong>{s.id}</strong> · {STATUS_NAME[s.status]}
              <br />
              {s.volume_bbl != null ? `${formatBbl(s.volume_bbl)} bbl` : ""}
              {s.nosdra ? ` · NOSDRA ${s.nosdra.nosdra_id}` : " · simulated test"}
            </Tooltip>
          </CircleMarker>
        ))}
    </>
  );
}

export function SpillLegend() {
  return (
    <div data-spill-legend className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] bg-white/85 px-2.5 py-1.5 text-[11px] text-text shadow-sm backdrop-blur">
      {(Object.keys(STATUS_COLOR) as SpillStatus[]).map((k) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[k] }} />
          {STATUS_NAME[k]}
        </span>
      ))}
    </div>
  );
}
