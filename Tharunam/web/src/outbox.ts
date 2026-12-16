// Work done with no signal waits here (IndexedDB) and is sent when the phone is back online.
// Each entry: photos to upload first (stored as blobs), then one database call.
// A call the database refuses (not a network problem) stays in the outbox, marked, for someone to look at.
import { useEffect, useState } from "react";
import { BUCKET, sb, type Row } from "./lib";

export type OutItem = {
  id: string; label: string; fn: string; args: Row; created: number;
  files: { path: string; blob: Blob; arg?: string }[];   // arg: the call argument that lists these paths
  error?: string;
};

const DB = "tharunam-outbox", STORE = "items";
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const r = f(d.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const all = () => tx<OutItem[]>("readonly", (s) => s.getAll() as IDBRequest<OutItem[]>);
const put = (x: OutItem) => tx("readwrite", (s) => s.put(x));
export const removeOut = async (id: string) => { await tx("readwrite", (s) => s.delete(id)); changed(); };

const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

export const isNetworkError = (e: unknown) =>
  !navigator.onLine || /fetch|network|load failed|timed? ?out|connection/i.test(String((e as Error)?.message ?? e));

/** Run a database call now; if there is no signal, keep it (with its photos) and send it later. */
export async function send(label: string, fn: string, args: Row, files: OutItem["files"] = []): Promise<{ queued: boolean; data?: unknown }> {
  const item: OutItem = { id: crypto.randomUUID(), label, fn, args, files, created: Date.now() };
  if (navigator.onLine) {
    try {
      return { queued: false, data: await deliver(item) };
    } catch (e) {
      if (!isNetworkError(e)) throw e;
    }
  }
  await put(item);
  changed();
  return { queued: true };
}

async function deliver(x: OutItem) {
  for (const f of x.files) {
    const { error } = await sb.storage.from(BUCKET).upload(f.path, f.blob, { upsert: true, contentType: f.blob.type || "image/jpeg" });
    if (error && !/exists/i.test(error.message)) throw new Error(error.message);
  }
  const { data, error } = await sb.rpc(x.fn, x.args);
  if (error) throw new Error(error.message);
  return data;
}

let flushing = false;
export async function flush() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    for (const x of (await all()).sort((a, b) => a.created - b.created)) {
      if (x.error) continue;
      try {
        await deliver(x);
        await tx("readwrite", (s) => s.delete(x.id));
      } catch (e) {
        if (isNetworkError(e)) break;
        await put({ ...x, error: (e as Error).message });
      }
      changed();
    }
  } finally { flushing = false; }
}
export const retryOut = async (x: OutItem) => { await put({ ...x, error: undefined }); changed(); flush(); };

export function startOutbox() {
  window.addEventListener("online", () => { flush(); });
  setInterval(() => { flush(); }, 60_000);
  setTimeout(() => { flush(); }, 3000);
}

export function useOutbox() {
  const [items, setItems] = useState<OutItem[]>([]);
  useEffect(() => {
    const load = () => { all().then(setItems).catch(() => setItems([])); };
    subs.add(load);
    load();
    return () => { subs.delete(load); };
  }, []);
  return items;
}
export function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener("online", a); window.addEventListener("offline", b);
    return () => { window.removeEventListener("online", a); window.removeEventListener("offline", b); };
  }, []);
  return on;
}
