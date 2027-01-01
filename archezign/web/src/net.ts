// Requests that cannot hang, and a sign-in lock that cannot block: a phone on poor signal, or a second tab, must never leave the app on "Opening…".
const WAIT = 20_000, UPLOAD = 120_000;
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Reading is safe to repeat, so a busy database, a dropped connection or a clock a second apart is tried again before anyone sees an error. */
export async function steadyFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const reading = (init.method ?? "GET") === "GET" && String(input instanceof Request ? input.url : input).includes("/rest/v1/");
  for (let wait = 700; ; wait *= 3) {
    const last = !reading || wait > 2100 || !navigator.onLine;
    try { const r = await timedFetch(input, init); if (last || (r.status < 500 && r.status !== 401 && r.status !== 429)) return r; }
    catch (e) { if (last || /timed out/.test((e as Error).message)) throw e; }
    await pause(wait);
  }
}
/** At most four at a time, so one person opening the app leaves room for the others. */
export async function fewAtATime<T>(work: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = []; let next = 0;
  await Promise.all([1, 2, 3, 4].map(async () => { while (next < work.length) { const i = next++; out[i] = await work[i](); } }));
  return out;
}
async function timedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const c = new AbortController(), upload = String(input instanceof Request ? input.url : input).includes("/storage/v1/object/") && init.method === "POST";
  const t = setTimeout(() => c.abort(), upload ? UPLOAD : WAIT);
  init.signal?.addEventListener("abort", () => c.abort());
  try { return await fetch(input, { ...init, signal: c.signal }); }
  catch (e) { throw c.signal.aborted ? new TypeError("The connection timed out. Check the signal and try again.") : e; }
  finally { clearTimeout(t); }
}

/** One tab at a time renews the sign-in. A tab the phone has frozen can keep the lock for ever, so after 4 seconds go on without it, and do not wait that long again. */
let patience = 4000;
export async function patientLock<T>(name: string, _wait: number, run: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return run();
  const c = new AbortController(), t = setTimeout(() => c.abort(), patience);
  let started = false;
  try { return await navigator.locks.request(name, { signal: c.signal }, () => { started = true; clearTimeout(t); return run(); }); }
  catch (e) { if (started || !c.signal.aborted) throw e; patience = 200; return run(); }
  finally { clearTimeout(t); }
}
