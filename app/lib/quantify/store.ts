"use client";

/**
 * Field measurements and recovery records per spill, kept in the browser
 * (localStorage) so they can be entered and viewed offline. They never touch
 * the engine's stored analysis, so meter-based results are unchanged.
 */
import { useSyncExternalStore } from "react";
import type { AppearanceArea } from "./water";
import type { LandInput } from "./land";
import type { SatelliteInput } from "./satellite";
import type { FlowlineInput } from "./flowline";
import type { RecoveryEntry } from "./recovery";

export type Measurement =
  | { id: string; kind: "water"; recorded_at: string; areas: AppearanceArea[] }
  | { id: string; kind: "land"; recorded_at: string; input: LandInput }
  | { id: string; kind: "satellite"; recorded_at: string; input: SatelliteInput }
  | { id: string; kind: "flowline"; recorded_at: string; input: FlowlineInput };

export interface SpillFieldData {
  measurements: Measurement[];
  recovery: RecoveryEntry[];
}

const EMPTY: SpillFieldData = { measurements: [], recovery: [] };
const key = (spillId: string) => `feasibility3d-field-${spillId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; data: SpillFieldData }>();

function read(spillId: string): SpillFieldData {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key(spillId));
  } catch {
    return EMPTY;
  }
  const hit = cache.get(spillId);
  if (hit && hit.raw === raw) return hit.data;
  let data = EMPTY;
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<SpillFieldData>;
      data = { measurements: p.measurements ?? [], recovery: p.recovery ?? [] };
    } catch {
      data = EMPTY;
    }
  }
  cache.set(spillId, { raw, data });
  return data;
}

function write(spillId: string, data: SpillFieldData) {
  window.localStorage.setItem(key(spillId), JSON.stringify(data));
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key?.startsWith("feasibility3d-field-") && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSpillFieldData(spillId: string): SpillFieldData {
  return useSyncExternalStore(
    subscribe,
    () => read(spillId),
    () => EMPTY,
  );
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now() + Math.random());

type NewMeasurement = Measurement extends infer M ? (M extends Measurement ? Omit<M, "id" | "recorded_at"> : never) : never;

export function addMeasurement(spillId: string, m: NewMeasurement) {
  const d = read(spillId);
  write(spillId, {
    ...d,
    measurements: [...d.measurements, { ...m, id: newId(), recorded_at: new Date().toISOString() } as Measurement],
  });
}

export function removeMeasurement(spillId: string, id: string) {
  const d = read(spillId);
  write(spillId, { ...d, measurements: d.measurements.filter((m) => m.id !== id) });
}

export function addRecovery(spillId: string, r: RecoveryEntry) {
  const d = read(spillId);
  write(spillId, { ...d, recovery: [...d.recovery, r] });
}

export function removeRecovery(spillId: string, index: number) {
  const d = read(spillId);
  write(spillId, { ...d, recovery: d.recovery.filter((_, i) => i !== index) });
}
