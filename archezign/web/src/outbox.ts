// What was saved with no signal waits here (IndexedDB) and is sent when the phone is back online.
// Every save carries an id made on the phone, so sending one twice never makes two entries.
export type Job = { id: string; label: string; fn: string; args: Record<string, unknown>; files: { path: string; blob: Blob }[]; created: number; error?: string };

let opening: Promise<IDBDatabase> | null = null;
const db = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open("archezign-outbox", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("jobs", { keyPath: "id" });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => { const r = f(d.transaction("jobs", mode).objectStore("jobs")); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
export const jobs = async () => (await tx("readonly", (s) => s.getAll() as IDBRequest<Job[]>)).sort((a, b) => a.created - b.created);
export const putJob = (j: Job) => tx("readwrite", (s) => s.put(j));
export const dropJob = (id: string) => tx("readwrite", (s) => s.delete(id));

export const isNetworkError = (e: unknown) => !navigator.onLine || /fetch|network|load failed|timed? ?out|connection/i.test(String((e as Error)?.message ?? e));

let sending = false;
/** Send everything waiting, oldest first. Returns how many went. A job the database refuses is kept, with the reason. */
export async function flush(deliver: (j: Job) => Promise<void>): Promise<number> {
  if (sending || !navigator.onLine) return 0;
  sending = true;
  let sent = 0;
  try {
    for (const j of await jobs()) {
      if (j.error) continue;
      try { await deliver(j); await dropJob(j.id); sent++; }
      catch (e) { if (isNetworkError(e)) break; await putJob({ ...j, error: (e as Error).message }); }
    }
  } finally { sending = false; }
  return sent;
}
