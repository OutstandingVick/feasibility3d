/**
 * Offline queues (IndexedDB): evidence uploads and field quantification
 * entries (create / delete-with-reason).
 *
 * Changes made while offline are stored here and sent when the server is
 * reachable again (see PwaProvider). Works on every browser with IndexedDB,
 * including iOS Safari, which has no Background Sync.
 */
import type { EvidenceRecord } from "./types";

export interface QueuedUpload {
  id?: number;
  spillId: string;
  file: Blob;
  filename: string;
  note?: string;
  actor: string;
  queuedAt: string;
}

const DB_NAME = "feasibility3d";
const STORE = "evidence-queue";
const FIELD_STORE = "field-queue";
export const QUEUE_EVENT = "feasibility3d:evidence-queue";
export const SYNCED_EVENT = "feasibility3d:evidence-synced";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(FIELD_STORE)) db.createObjectStore(FIELD_STORE, { keyPath: "seq", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function enqueueUpload(item: Omit<QueuedUpload, "id" | "queuedAt">): Promise<void> {
  await tx("readwrite", (s) => s.add({ ...item, queuedAt: new Date().toISOString() }));
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

export function listQueued(): Promise<QueuedUpload[]> {
  return tx("readonly", (s) => s.getAll() as IDBRequest<QueuedUpload[]>);
}

function remove(id: number): Promise<undefined> {
  return tx("readwrite", (s) => s.delete(id) as IDBRequest<undefined>);
}

let flushing: Promise<number> | null = null;

/** Send every queued upload and field change. Returns how many were sent. */
export function flushQueue(): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = await flushFieldQueue();
    for (const item of await listQueued()) {
      const form = new FormData();
      form.append("file", item.file, item.filename);
      if (item.note) form.append("note", item.note);
      let response: Response;
      try {
        response = await fetch(`/api/spills/${encodeURIComponent(item.spillId)}/evidence`, {
          method: "POST",
          body: form,
          credentials: "include",
          headers: { "X-Feasibility3D-Actor": item.actor },
        });
      } catch {
        break; // still offline; try again later
      }
      if (response.status === 503 || response.status === 401) break; // offline or logged out: keep it
      if (item.id !== undefined) await remove(item.id);
      if (response.ok) {
        sent++;
        const record = (await response.json()) as EvidenceRecord;
        window.dispatchEvent(new CustomEvent(SYNCED_EVENT, { detail: record }));
      }
    }
    window.dispatchEvent(new Event(QUEUE_EVENT));
    return sent;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// --- Field quantification entries ----------------------------------------

export type FieldOp =
  | { seq?: number; op: "create"; spillId: string; id: string; kind: string; payload: unknown; actor: string; queuedAt: string }
  | { seq?: number; op: "delete"; spillId: string; id: string; reason: string; actor: string; queuedAt: string }
  | {
      seq?: number;
      op: "correct";
      spillId: string;
      id: string;
      reason: string;
      replacement: { id: string; kind: string; payload: unknown };
      actor: string;
      queuedAt: string;
    };

type NewFieldOp = FieldOp extends infer O ? (O extends FieldOp ? Omit<O, "seq" | "queuedAt"> : never) : never;

export const FIELD_QUEUE_EVENT = "feasibility3d:field-queue";
/** Fired with detail { id, message } when the server rejected a queued change. */
export const FIELD_REJECTED_EVENT = "feasibility3d:field-rejected";

export async function enqueueFieldOp(op: NewFieldOp): Promise<void> {
  await tx("readwrite", (s) => s.add({ ...op, queuedAt: new Date().toISOString() }), FIELD_STORE);
  window.dispatchEvent(new Event(FIELD_QUEUE_EVENT));
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

export function listFieldOps(): Promise<FieldOp[]> {
  return tx("readonly", (s) => s.getAll() as IDBRequest<FieldOp[]>, FIELD_STORE);
}

function removeFieldOp(seq: number): Promise<undefined> {
  return tx("readwrite", (s) => s.delete(seq) as IDBRequest<undefined>, FIELD_STORE);
}

let fieldFlushing: Promise<number> | null = null;

/** Send queued field changes in order. Stops at the first network failure. */
export function flushFieldQueue(): Promise<number> {
  if (fieldFlushing) return fieldFlushing;
  fieldFlushing = (async () => {
    let sent = 0;
    for (const op of await listFieldOps()) {
      const base = `/api/spills/${encodeURIComponent(op.spillId)}/field-entries`;
      let response: Response;
      try {
        response =
          op.op === "create"
            ? await fetch(base, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json", "X-Feasibility3D-Actor": op.actor },
                body: JSON.stringify({ id: op.id, kind: op.kind, payload: op.payload }),
              })
            : await fetch(`${base}/${encodeURIComponent(op.id)}`, {
                method: op.op === "correct" ? "POST" : "DELETE",
                credentials: "include",
                headers: { "Content-Type": "application/json", "X-Feasibility3D-Actor": op.actor },
                body: JSON.stringify(op.op === "correct" ? { reason: op.reason, replacement: op.replacement } : { reason: op.reason }),
              });
      } catch {
        break; // still offline; try again later
      }
      if (response.status === 503 || response.status === 401 || response.status >= 500) break; // keep it
      if (op.seq !== undefined) await removeFieldOp(op.seq);
      if (response.ok) sent++;
      else {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        window.dispatchEvent(
          new CustomEvent(FIELD_REJECTED_EVENT, {
            detail: { id: op.id, op: op.op, spillId: op.spillId, message: body?.message ?? `Rejected (${response.status})` },
          }),
        );
      }
    }
    window.dispatchEvent(new Event(FIELD_QUEUE_EVENT));
    return sent;
  })().finally(() => {
    fieldFlushing = null;
  });
  return fieldFlushing;
}
