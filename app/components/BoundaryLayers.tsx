"use client";

import { useEffect, useState } from "react";
import L from "leaflet";
import { useMap } from "react-leaflet";
import {
  BOUNDARY_ATTRIBUTION,
  LGAS_URL,
  STATES_URL,
  formatAdminArea,
  labelPoint,
  loadBoundaries,
  lookupAdminArea,
  type BoundaryCollection,
} from "@/lib/boundaries";

const LGA_LABEL_MIN_ZOOM = 10;
const HALO = "#0b1a12";

function useCollection(url: string, enabled: boolean) {
  const [fc, setFc] = useState<BoundaryCollection | null>(null);
  useEffect(() => {
    if (!enabled || fc) return;
    let cancelled = false;
    loadBoundaries(url).then((d) => !cancelled && setFc(d)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [url, enabled, fc]);
  return fc;
}

/** Dark casing under a lighter line so borders read on satellite imagery. */
function borderLayer(fc: BoundaryCollection, line: L.PathOptions, casing: L.PathOptions) {
  const opts = { interactive: false } as const;
  return L.layerGroup([
    L.geoJSON(fc as never, { ...opts, style: () => ({ fill: false, color: HALO, ...casing }) }),
    L.geoJSON(fc as never, { ...opts, style: () => ({ fill: false, color: "#ffffff", ...line }) }),
  ]);
}

const LABEL_BASE =
  "position:absolute;transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;color:#fff;" +
  `text-shadow:0 0 3px ${HALO},0 0 2px ${HALO},0 1px 2px rgba(0,0,0,.6);`;
const LABEL_STYLE: Record<string, string> = {
  "boundary-label-state": `${LABEL_BASE}font-size:11px;font-weight:600;letter-spacing:.12em;font-variant:small-caps;`,
  "boundary-label-lga": `${LABEL_BASE}font-size:10px;font-weight:500;opacity:.9;`,
};

function labelLayer(fc: BoundaryCollection, className: string, upper: boolean) {
  return L.layerGroup(
    fc.features.map((f) => {
      const [lon, lat] = labelPoint(f);
      const name = upper ? f.properties.name.toUpperCase() : f.properties.name;
      return L.marker([lat, lon], {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: `boundary-label ${className}`,
          html: `<span style="${LABEL_STYLE[className]}">${name}</span>`,
          iconSize: [0, 0],
        }),
      });
    }),
  );
}

export function BoundaryLayers({ states, lgas }: { states: boolean; lgas: boolean }) {
  const map = useMap();
  const stateFc = useCollection(STATES_URL, true); // also needed for click lookup
  const lgaFc = useCollection(LGAS_URL, lgas);
  const [zoom, setZoom] = useState(() => map.getZoom());

  useEffect(() => {
    const onZoom = () => setZoom(map.getZoom());
    map.on("zoomend", onZoom);
    map.attributionControl?.addAttribution(BOUNDARY_ATTRIBUTION);
    return () => {
      map.off("zoomend", onZoom);
      map.attributionControl?.removeAttribution(BOUNDARY_ATTRIBUTION);
    };
  }, [map]);

  useEffect(() => {
    if (!states || !stateFc) return;
    const g = L.layerGroup([
      borderLayer(stateFc, { weight: 2, opacity: 0.8 }, { weight: 4, opacity: 0.45 }),
      labelLayer(stateFc, "boundary-label-state", true),
    ]).addTo(map);
    return () => void g.remove();
  }, [map, states, stateFc]);

  useEffect(() => {
    if (!lgas || !lgaFc) return;
    const g = borderLayer(lgaFc, { weight: 1, opacity: 0.4, dashArray: "4 4" }, { weight: 2.5, opacity: 0.3 }).addTo(map);
    return () => void g.remove();
  }, [map, lgas, lgaFc]);

  const showLgaLabels = lgas && !!lgaFc && zoom >= LGA_LABEL_MIN_ZOOM;
  useEffect(() => {
    if (!showLgaLabels || !lgaFc) return;
    const g = labelLayer(lgaFc, "boundary-label-lga", false).addTo(map);
    return () => void g.remove();
  }, [map, showLgaLabels, lgaFc]);

  // Click anywhere: name the state and LGA at that point.
  useEffect(() => {
    const onClick = (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      void lookupAdminArea(lng, lat).then((area) => {
        L.popup({ closeButton: false, className: "boundary-popup" })
          .setLatLng(e.latlng)
          .setContent(formatAdminArea(area))
          .openOn(map);
      });
    };
    map.on("click", onClick);
    return () => void map.off("click", onClick);
  }, [map]);

  return null;
}
