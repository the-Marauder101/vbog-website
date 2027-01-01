// Where the entries live: the Archezign Supabase project, or, when none is configured, sample data in memory.
import { createClient } from "@supabase/supabase-js";
import type { Mode, Line } from "./ledger";
import type { All, Doc, Kind, Process, Receipt, Report, Stage, Step, Task } from "./plan";
import { fewAtATime, patientLock, steadyFetch } from "./net";
import { today } from "./lib";
import { processFor, setUp } from "./plan";
import { dropJob, flush, isNetworkError, jobs, putJob, type Job } from "./outbox";
import { sampleBackend } from "./sample";

export type BillIn = {
  id: string; site_id: string; vendor_name: string; gstin: string; bill_no: string; bill_date: string; total_p: number;
  lines: Line[]; note: string; photos: string[]; marks: string[]; reading?: unknown; paid_mode: Mode | "";
};
export type VoucherIn = { id: string; voucher_date: string; site_id: string | null; is_vendor: boolean; paid_to: string; purpose: string; mode: Mode; amount_p: number; photos: string[] };
export type SiteIn = { site_id: string; name: string; active: boolean; client: string; phone: string; address: string; kind: Kind; value_p: number; start_on: string; finish_on: string | null; crew: string[] };
export type StepIn = Pick<Step, "owner" | "days" | "alongside" | "skipped" | "started_on" | "done_on">;
export type StageIn = Omit<Stage, "site_id">;
export type ReceiptIn = Omit<Receipt, "created_by" | "created_at" | "cancelled_at" | "cancel_reason">;
export type ReportIn = Omit<Report, "created_by" | "created_at">;
export type DocIn = Omit<Doc, "created_by" | "created_at">;
export type TaskIn = Pick<Task, "id" | "site_id" | "kind" | "what" | "qty" | "unit" | "who" | "need_by" | "photos">;
export type TaskMove = { to: Task["state"]; note: string; photos: string[]; rate_p: number };
export type NewPhotos = { path: string; blob: Blob }[];
export type Me = { id: string; name: string; role: string };
/** queued: there was no signal, so it is waiting on the phone. */
export type Saved = { queued: boolean };

export interface Backend {
  sample: boolean;
  me(): Promise<Me | null>;                 // null: nobody signed in
  signIn(user: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  load(): Promise<All>;
  cached(meId: string): All | null;         // what this login last saw on this phone, to show while the latest loads
  onSignedOut(f: () => void): () => void;   // the sign-in ended by itself, or in another tab
  saveBill(b: BillIn, photos: NewPhotos): Promise<Saved>;
  saveVoucher(v: VoucherIn, photos: NewPhotos): Promise<Saved>;
  cancel(kind: "bill" | "voucher", id: string, reason: string): Promise<void>;
  addSite(id: string, name: string): Promise<void>;
  editSite(id: string, p: { name: string; active: boolean }): Promise<void>;
  /** first: set when the site gets its plan: the step under way now, and what the client has paid so far. */
  saveSite(s: SiteIn, first: { at: number; received_p: number } | null): Promise<void>;
  editStep(id: string, p: StepIn): Promise<void>;
  signOff(id: string, ok: boolean): Promise<void>;
  saveStages(siteId: string, stages: StageIn[]): Promise<void>;
  saveReceipt(r: ReceiptIn, photos: NewPhotos): Promise<Saved>;
  cancelReceipt(id: string, reason: string): Promise<void>;
  saveReport(r: ReportIn, photos: NewPhotos): Promise<Saved>;
  saveTask(t: TaskIn, photos: NewPhotos): Promise<Saved>;
  moveTask(id: string, m: TaskMove, photos: NewPhotos): Promise<void>;
  matchBill(taskId: string, billId: string | null): Promise<void>;
  addDocs(d: DocIn[], photos: NewPhotos): Promise<void>;
  editVendor(id: string, p: { name: string; phone: string; gstin: string; opening_p: number }): Promise<void>;
  photoUrl(path: string): Promise<string>;
  waiting(): Promise<Job[]>;
  sendWaiting(): Promise<number>;
  retry(j: Job): Promise<void>;
  discard(id: string): Promise<void>;
  viewAs?(role: "owner" | "engineer"): void;   // preview only
  samplePhoto?(): Promise<Blob>;
}

const cfg = (window as unknown as { AZ_CONFIG?: { supabaseUrl: string; supabaseKey: string } }).AZ_CONFIG;
// Supabase needs an email, so a username is stored as <username>@archezign.v-bog.com. No mail is sent to it.
const toEmail = (user: string) => { const u = user.trim().toLowerCase(); return u.includes("@") ? u : `${u}@archezign.v-bog.com`; };
const NO_WORK = { jobs: [], contracts: [], steps: [], stages: [], receipts: [], reports: [], docs: [], tasks: [], crew: [], process: { steps: [], stages: [] } };
const CACHE = "az-data", ME = "az-me", OWNER = "az-data-of";   // OWNER: whose copy it is, so one login never sees what another left on the phone

function supabaseBackend(url: string, key: string): Backend {
  const sb = createClient(url, key, { global: { fetch: steadyFetch }, auth: { lock: patientLock } });
  const ok = async <T,>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) => { const { data, error } = await p; if (error) throw new Error(plain(error.message)); return data as T; };
  const plain = (m: string) => /sites_name|vendors_name/.test(m) ? "That name is already in the list" : /JWT|refresh token/i.test(m) ? "Sign in again" : m;

  // Bills and payment proofs are in one private bucket, site photos and drawings in another that site engineers may also open.
  const place = (path: string): [string, string] => (path.startsWith("sites/") ? ["sites", path.slice(6)] : ["bills", path]);
  const upload = async (f: NewPhotos[0]) => {
    const [bucket, path] = place(f.path), { error } = await sb.storage.from(bucket).upload(path, f.blob, { contentType: f.blob.type || "image/jpeg" });
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message);
  };
  const deliver = async (j: Job) => {
    for (const f of j.files) await upload(f);
    await ok(sb.rpc(j.fn, j.args));
  };
  const send = async (id: string, label: string, fn: string, args: Job["args"], files: NewPhotos): Promise<Saved> => {
    const j: Job = { id, label, fn, args, files, created: Date.now() };
    if (navigator.onLine) try { await deliver(j); return { queued: false }; } catch (e) { if (!isNetworkError(e)) throw e; }
    await putJob(j);
    return { queued: true };
  };
  // Supabase returns at most 1,000 rows a request
  const all = async <T,>(table: string, order: string, then = "id") => {
    const rows: T[] = [];
    for (;;) {
      const page = await ok<T[]>(sb.from(table).select("*").order(order).order(then).range(rows.length, rows.length + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  };

  return {
    sample: false,
    async me() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return null;
      try {
        const rows = await ok<Me[]>(sb.from("members").select("*").eq("id", session.user.id));
        const me = rows[0] ?? { id: session.user.id, name: "", role: "" };
        localStorage.setItem(ME, JSON.stringify(me));
        return me;
      } catch (e) {
        const kept = localStorage.getItem(ME);
        if (kept && isNetworkError(e)) return JSON.parse(kept);
        throw e;
      }
    },
    async signIn(user, password) {
      const { error } = await sb.auth.signInWithPassword({ email: toEmail(user), password });
      if (error) throw new Error(/invalid/i.test(error.message) ? "Username or password is not right" : error.message);
    },
    // "local": only this phone. The library's default signs the same login out on every other phone too.
    async signOut() { localStorage.removeItem(CACHE); localStorage.removeItem(OWNER); localStorage.removeItem(ME); await sb.auth.signOut({ scope: "local" }); },
    cached(meId) { try { const kept = localStorage.getItem(OWNER) === meId && localStorage.getItem(CACHE); return kept ? { ...NO_WORK, ...JSON.parse(kept) } : null; } catch { return null; } },
    onSignedOut(f) { const { data } = sb.auth.onAuthStateChange((e) => { if (e === "SIGNED_OUT") setTimeout(f, 0); }); return () => data.subscription.unsubscribe(); },
    async load() {
      const { data: { session }, error } = await sb.auth.getSession();
      if (!session && !isNetworkError(error ?? "")) throw new Error("Sign in again");
      const meId = session?.user.id ?? localStorage.getItem(OWNER) ?? "";
      try {
        if (!session) throw error;
        // the database gives each login only the rows it may see: a site engineer gets no bills, payments or budgets
        const list: [string, string, string?][] = [["sites", "name"], ["vendors", "name"], ["bills", "created_at"], ["vouchers", "created_at"], ["members", "name"], ["jobs", "site_id", "site_id"], ["contracts", "site_id", "site_id"],
          ["steps", "site_id"], ["stages", "site_id"], ["receipts", "created_at"], ["reports", "created_at"], ["docs", "created_at"], ["tasks", "created_at"], ["crew", "site_id", "member_id"]];
        const [process, ...rows] = await fewAtATime<unknown[]>([() => ok<unknown[]>(sb.from("process").select("body")), ...list.map(([t, order, then]) => () => all<unknown>(t, order, then))]);
        const data = { ...Object.fromEntries(list.map(([t], i) => [t, rows[i]])), process: (process as { body: Process }[])[0]?.body ?? NO_WORK.process } as unknown as All;
        try { localStorage.setItem(CACHE, JSON.stringify(data)); localStorage.setItem(OWNER, meId); } catch { /* full: no offline copy */ }
        return data;
      } catch (e) {
        const kept = this.cached(meId);           // a copy kept by an older version has no sites work in it, hence NO_WORK
        if (kept && isNetworkError(e)) return kept;
        throw e;
      }
    },
    saveBill: (b, photos) => send(b.id, `Bill, ${b.vendor_name}`, "save_bill", { p: b }, photos),
    saveVoucher: (v, photos) => send(v.id, `Voucher, ${v.paid_to}`, "save_voucher", { p: v }, photos),
    cancel: (kind, id, reason) => ok(sb.rpc("cancel_entry", { p_kind: kind, p_id: id, p_reason: reason })),
    addSite: (id, name) => ok(sb.from("sites").insert({ id, name: name.trim() })),
    editSite: (id, p) => ok(sb.from("sites").update({ ...p, name: p.name.trim() }).eq("id", id)),
    async saveSite(s, first) {
      const { data: rows } = first ? await sb.from("process").select("body") : { data: null };
      const made = first && setUp(processFor((rows?.[0]?.body as Process) ?? { steps: [], stages: [] }, s.kind), s.site_id, s.start_on, first.at, today(), () => crypto.randomUUID());
      await ok(sb.rpc("save_site", { p: { ...s, ...made, received_p: first?.received_p ?? 0 } }));
    },
    editStep: (id, p) => ok(sb.rpc("edit_step", { p_id: id, p })),
    signOff: (id, yes) => ok(sb.rpc("sign_step", { p_id: id, p_ok: yes })),
    saveStages: (id, stages) => ok(sb.rpc("save_stages", { p_site: id, p: stages })),
    saveReceipt: (r, photos) => send(r.id, "Money from client", "save_receipt", { p: r }, photos),
    cancelReceipt: (id, reason) => ok(sb.rpc("cancel_receipt", { p_id: id, p_reason: reason })),
    saveReport: (r, photos) => send(r.id, `Site report, ${r.report_date}`, "save_report", { p: r }, photos),
    saveTask: (t, photos) => send(t.id, t.what, "save_task", { p: t }, photos),
    async moveTask(id, m, photos) { for (const f of photos) await upload(f); await ok(sb.rpc("move_task", { p_id: id, p: m })); },
    matchBill: (id, bill) => ok(sb.rpc("match_bill", { p_id: id, p_bill: bill })),
    async addDocs(docs, photos) { for (const f of photos) await upload(f); await ok(sb.rpc("add_docs", { p: docs })); },
    editVendor: (id, p) => ok(sb.from("vendors").update({ ...p, name: p.name.trim() }).eq("id", id)),
    async photoUrl(path) { return (await ok<{ signedUrl: string }>(sb.storage.from(place(path)[0]).createSignedUrl(place(path)[1], 3600))).signedUrl; },
    waiting: jobs,
    sendWaiting: () => flush(deliver),
    retry: async (j) => { await putJob({ ...j, error: undefined }); },
    discard: async (id) => { await dropJob(id); },
  };
}

export const backend: Backend = cfg?.supabaseUrl && cfg.supabaseKey ? supabaseBackend(cfg.supabaseUrl, cfg.supabaseKey) : sampleBackend();
