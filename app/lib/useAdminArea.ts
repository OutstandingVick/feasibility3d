"use client";

import { useEffect, useState } from "react";
import { formatAdminArea, lookupAdminArea } from "@/lib/boundaries";

/** "Bayelsa · Yenagoa LGA" for a [lon, lat] point, or "—" while loading. */
export function useAdminArea(lonlat: [number, number] | null | undefined): string {
  const [label, setLabel] = useState("—");
  const lon = lonlat?.[0];
  const lat = lonlat?.[1];
  useEffect(() => {
    if (lon == null || lat == null) return;
    let cancelled = false;
    lookupAdminArea(lon, lat)
      .then((a) => !cancelled && setLabel(formatAdminArea(a)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lon, lat]);
  return label;
}
