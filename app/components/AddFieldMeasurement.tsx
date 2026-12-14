"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { estimateLandVolume, RETENTION_L_PER_M3, RETENTION_SOURCE_NOTE, SOIL_LABELS, SOIL_TYPES, type SoilType } from "@/lib/quantify/land";
import { APPEARANCE_CLASSES, BONN_THICKNESS, type AppearanceClass, type AreaUnit } from "@/lib/quantify/water";
import { assumedBand, DEFAULT_SATELLITE_APPEARANCE, type AssumedAppearance } from "@/lib/quantify/satellite";
import { MULTIPHASE_NOTE } from "@/lib/quantify/flowline";
import { RECOVERY_METHOD_LABELS, type RecoveryMethod } from "@/lib/quantify/recovery";
import { addMeasurement, addRecovery, useSpillFieldData } from "@/lib/quantify/store";
import { RemoveEntryButton } from "@/components/RemoveEntryButton";
import { EditEntryButton } from "@/components/EditEntryButton";

type Kind = "water" | "land" | "satellite" | "flowline";

const input = "h-9 w-full rounded-[10px] border border-border bg-surface px-3 text-sm text-text";
const btn = "inline-flex h-9 items-center gap-1.5 rounded-[10px] btn-primary px-3 text-sm font-medium disabled:opacity-50";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      {children}
      {hint && <span className="text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

const num = (s: string) => (s.trim() === "" ? null : Number(s));

/** Field measurements and recovery records for a spill; saved in the browser, so it works offline. */
export function AddFieldMeasurement({
  spillId,
  isFlowline,
  reportedVolumeM3,
}: {
  spillId: string;
  isFlowline: boolean;
  reportedVolumeM3: number | null;
}) {
  const kinds: Kind[] = isFlowline ? ["water", "land", "satellite", "flowline"] : ["water", "land", "satellite"];
  const [kind, setKind] = useState<Kind>("water");
  const [saved, setSaved] = useState<string | null>(null);
  const done = (msg: string) => {
    setSaved(msg);
    setTimeout(() => setSaved(null), 2500);
  };

  return (
    <section aria-labelledby="add-field-title" className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="add-field-title" className="text-sm font-medium text-text">Add field measurement</h3>
        <div role="tablist" className="flex gap-1">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => setKind(k)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${kind === k ? "bg-text text-white" : "bg-surface3 text-muted hover:text-text"}`}
            >
              {k === "water" ? "Water" : k === "land" ? "Land" : k === "satellite" ? "Satellite area" : "Flowline"}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4">
        {kind === "water" && <WaterForm spillId={spillId} onSaved={done} />}
        {kind === "land" && <LandForm spillId={spillId} reportedVolumeM3={reportedVolumeM3} onSaved={done} />}
        {kind === "satellite" && <SatelliteForm spillId={spillId} onSaved={done} />}
        {kind === "flowline" && <FlowlineForm spillId={spillId} onSaved={done} />}
      </div>
      {saved && <p role="status" className="mt-3 text-xs text-text">{saved}</p>}

      <RecoveryForm spillId={spillId} />
    </section>
  );
}

function WaterForm({ spillId, onSaved }: { spillId: string; onSaved: (m: string) => void }) {
  const [unit, setUnit] = useState<AreaUnit>("m2");
  const [areas, setAreas] = useState<Record<AppearanceClass, string>>(
    Object.fromEntries(APPEARANCE_CLASSES.map((c) => [c, ""])) as Record<AppearanceClass, string>,
  );
  const entries = APPEARANCE_CLASSES.map((c) => ({ appearance: c, area: Number(areas[c]) || 0, unit })).filter((a) => a.area > 0);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!entries.length) return;
    addMeasurement(spillId, { kind: "water", areas: entries });
    setAreas(Object.fromEntries(APPEARANCE_CLASSES.map((c) => [c, ""])) as Record<AppearanceClass, string>);
    onSaved("Water measurement saved.");
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-xs text-muted">Slick area per Bonn Agreement appearance class.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {APPEARANCE_CLASSES.map((c) => (
          <Field key={c} label={BONN_THICKNESS[c].label} hint={`${BONN_THICKNESS[c].low_um}–${BONN_THICKNESS[c].high_um} µm${BONN_THICKNESS[c].upperUncertain ? " (upper uncertain)" : ""}`}>
            <input type="number" min={0} step="any" inputMode="decimal" className={input} value={areas[c]} onChange={(e) => setAreas({ ...areas, [c]: e.target.value })} />
          </Field>
        ))}
        <Field label="Area unit">
          <select className={input} value={unit} onChange={(e) => setUnit(e.target.value as AreaUnit)}>
            <option value="m2">m²</option>
            <option value="km2">km²</option>
          </select>
        </Field>
      </div>
      <div><button type="submit" className={btn} disabled={!entries.length}><Plus className="h-4 w-4" />Add water measurement</button></div>
    </form>
  );
}

function LandForm({ spillId, reportedVolumeM3, onSaved }: { spillId: string; reportedVolumeM3: number | null; onSaved: (m: string) => void }) {
  const [area, setArea] = useState("");
  const [soil, setSoil] = useState<SoilType>("clay_swamp_mud");
  const [depth, setDepth] = useState("");
  const [retention, setRetention] = useState(String(RETENTION_L_PER_M3.clay_swamp_mud));
  const areaN = Number(area) || 0;
  const preview = areaN > 0
    ? estimateLandVolume({ area_m2: areaN, soil, depth_m: num(depth), retention_l_per_m3: num(retention), reported_volume_m3: reportedVolumeM3 })
    : null;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!(areaN > 0) || num(depth) == null) return;
    addMeasurement(spillId, { kind: "land", input: { area_m2: areaN, soil, depth_m: num(depth), retention_l_per_m3: num(retention) } });
    setArea("");
    setDepth("");
    onSaved("Land measurement saved.");
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Impacted area (m²)">
          <input type="number" min={0} step="any" inputMode="decimal" className={input} value={area} onChange={(e) => setArea(e.target.value)} required />
        </Field>
        <Field label="Soil type">
          <select
            className={input}
            value={soil}
            onChange={(e) => {
              const s = e.target.value as SoilType;
              setSoil(s);
              setRetention(String(RETENTION_L_PER_M3[s]));
            }}
          >
            {SOIL_TYPES.map((s) => <option key={s} value={s}>{SOIL_LABELS[s]}</option>)}
          </select>
        </Field>
        <Field label="Oil retention (L/m³)" hint={RETENTION_SOURCE_NOTE}>
          <input type="number" min={0} step="any" inputMode="decimal" className={input} value={retention} onChange={(e) => setRetention(e.target.value)} />
        </Field>
        <Field label="Penetration depth (m, optional)">
          <input type="number" min={0} step="any" inputMode="decimal" className={input} value={depth} onChange={(e) => setDepth(e.target.value)} />
        </Field>
      </div>
      {preview?.volume && (
        <p className="text-xs text-text">
          {formatNumber(preview.volume.low_m3, 2)} – {formatNumber(preview.volume.high_m3, 2)} m³, best {formatNumber(preview.volume.best_m3, 2)} m³ (±30 % on retention)
        </p>
      )}
      {preview && !preview.volume && preview.implied_depth_m && (
        <p className="text-xs text-muted">
          No depth entered. Check: the reported {formatNumber(reportedVolumeM3 ?? 0, 1)} m³ would need oil to penetrate{" "}
          {formatNumber(preview.implied_depth_m.low * 100, 1)}–{formatNumber(preview.implied_depth_m.high * 100, 1)} cm (best{" "}
          {formatNumber(preview.implied_depth_m.best * 100, 1)} cm) into this area.
        </p>
      )}
      <div><button type="submit" className={btn} disabled={!(areaN > 0) || num(depth) == null}><Plus className="h-4 w-4" />Add land measurement</button></div>
    </form>
  );
}

function SatelliteForm({ spillId, onSaved }: { spillId: string; onSaved: (m: string) => void }) {
  const [area, setArea] = useState("");
  const [appearance, setAppearance] = useState<AssumedAppearance>(DEFAULT_SATELLITE_APPEARANCE);
  const [source, setSource] = useState("");
  const options: AssumedAppearance[] = ["rainbow_metallic", ...APPEARANCE_CLASSES];
  function submit(e: FormEvent) {
    e.preventDefault();
    const a = Number(area);
    if (!(a > 0)) return;
    addMeasurement(spillId, { kind: "satellite", input: { area_km2: a, appearance, source: source.trim() || "typed in" } });
    setArea("");
    onSaved("Satellite area saved (screening estimate).");
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-xs text-muted">Screening estimate: imagery gives area, not thickness, so an appearance class is assumed.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Slick area (km²)">
          <input type="number" min={0} step="any" inputMode="decimal" className={input} value={area} onChange={(e) => setArea(e.target.value)} required />
        </Field>
        <Field label="Assumed appearance">
          <select className={input} value={appearance} onChange={(e) => setAppearance(e.target.value as AssumedAppearance)}>
            {options.map((o) => { const b = assumedBand(o); return <option key={o} value={o}>{b.label} ({b.low_um}–{b.high_um} µm)</option>; })}
          </select>
        </Field>
        <Field label="Source (optional)">
          <input className={input} value={source} placeholder="e.g. Sentinel-1, 20 Nov" onChange={(e) => setSource(e.target.value)} />
        </Field>
      </div>
      <div><button type="submit" className={btn} disabled={!(Number(area) > 0)}><Plus className="h-4 w-4" />Add satellite area</button></div>
    </form>
  );
}

function FlowlineForm({ spillId, onSaved }: { spillId: string; onSaved: (m: string) => void }) {
  const [v, setV] = useState({ gross: "", wc: "", gor: "", start: "", stop: "", after: "", meters: false });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!v.start || !v.stop || Date.parse(v.stop) <= Date.parse(v.start)) {
      setError("Leak stop must be after leak start.");
      return;
    }
    setError(null);
    addMeasurement(spillId, {
      kind: "flowline",
      input: {
        gross_rate_bbl_d: Number(v.gross) || 0,
        water_cut_pct: Number(v.wc) || 0,
        gor_scf_bbl: num(v.gor),
        leak_start: new Date(v.start).toISOString(),
        leak_stop: new Date(v.stop).toISOString(),
        gross_rate_after_bbl_d: num(v.after),
        has_meters: v.meters,
      },
    });
    onSaved(v.after.trim() ? "Flowline estimate saved." : `Saved. No post-leak rate: use the ${v.meters ? "meter mass balance" : "field method"} instead.`);
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-xs text-muted">{MULTIPHASE_NOTE}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Well test gross rate (bbl/d)"><input type="number" min={0} step="any" className={input} value={v.gross} onChange={set("gross")} required /></Field>
        <Field label="Water cut (%)"><input type="number" min={0} max={100} step="any" className={input} value={v.wc} onChange={set("wc")} required /></Field>
        <Field label="GOR (scf/bbl, optional)"><input type="number" min={0} step="any" className={input} value={v.gor} onChange={set("gor")} /></Field>
        <Field label="Gross rate after leak (bbl/d, if known)"><input type="number" min={0} step="any" className={input} value={v.after} onChange={set("after")} /></Field>
        <Field label="Leak start"><input type="datetime-local" className={input} value={v.start} onChange={set("start")} required /></Field>
        <Field label="Leak stop"><input type="datetime-local" className={input} value={v.stop} onChange={set("stop")} required /></Field>
        <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted">
          <input type="checkbox" checked={v.meters} onChange={(e) => setV({ ...v, meters: e.target.checked })} /> Line has meters
        </label>
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div><button type="submit" className={btn}><Plus className="h-4 w-4" />Add flowline estimate</button></div>
    </form>
  );
}

function RecoveryForm({ spillId }: { spillId: string }) {
  const { recovery } = useSpillFieldData(spillId);
  const [v, setV] = useState({ bbl: "", start: "", end: "", method: "skimming" as RecoveryMethod });
  function submit(e: FormEvent) {
    e.preventDefault();
    const bbl = Number(v.bbl);
    if (!(bbl > 0) || !v.start) return;
    addRecovery(spillId, { recovered_bbl: bbl, start_date: v.start, end_date: v.end || null, method: v.method });
    setV({ ...v, bbl: "", start: "", end: "" });
  }
  return (
    <div className="mt-5 border-t border-border pt-4">
      <h4 className="mb-3 text-xs font-medium uppercase tracking-[0.08em] text-muted">Recovery</h4>
      {recovery.length > 0 && (
        <ul className="mb-3 space-y-1 text-sm">
          {recovery.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 rounded-[8px] bg-surface2 px-3 py-1.5">
              <span className="tabular-nums text-text">
                {formatNumber(r.recovered_bbl, 0)} bbl · {RECOVERY_METHOD_LABELS[r.method]} · {r.start_date}{r.end_date ? ` → ${r.end_date}` : ""}
                {r.pending && <span className="ml-2 text-xs text-warn">not synced yet</span>}
              </span>
              <span className="flex flex-wrap items-start justify-end gap-1">
                <EditEntryButton spillId={spillId} entryId={r.id} label="Correct recovery entry" />
                <RemoveEntryButton spillId={spillId} entryId={r.id} label="Remove recovery entry" />
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Quantity recovered (bbl)"><input type="number" min={0} step="any" className={input} value={v.bbl} onChange={(e) => setV({ ...v, bbl: e.target.value })} required /></Field>
        <Field label="From"><input type="date" className={input} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} required /></Field>
        <Field label="To (optional)"><input type="date" className={input} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} /></Field>
        <Field label="Method">
          <select className={input} value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as RecoveryMethod })}>
            {(Object.keys(RECOVERY_METHOD_LABELS) as RecoveryMethod[]).map((m) => <option key={m} value={m}>{RECOVERY_METHOD_LABELS[m]}</option>)}
          </select>
        </Field>
        <div className="self-end"><button type="submit" className={btn}><Plus className="h-4 w-4" />Add recovery</button></div>
      </form>
    </div>
  );
}
