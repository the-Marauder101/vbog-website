// Where the entries live: the Archezign Supabase project, or, when none is configured, sample data in memory.
import { createClient } from "@supabase/supabase-js";
import type { Data, Mode, Line } from "./ledger";
import { dropJob, flush, isNetworkError, jobs, putJob, type Job } from "./outbox";
import { sampleBackend } from "./sample";

export type BillIn = {
  id: string; site_id: string; vendor_name: string; gstin: string; bill_no: string; bill_date: string; total_p: number;
  lines: Line[]; note: string; photos: string[]; marks: string[]; reading?: unknown; paid_mode: Mode | "";
};
export type VoucherIn = { id: string; voucher_date: string; site_id: string | null; is_vendor: boolean; paid_to: string; purpose: string; mode: Mode; amount_p: number; photos: string[] };
export type NewPhotos = { path: string; blob: Blob }[];
export type Me = { id: string; name: string; role: string };
/** queued: there was no signal, so it is waiting on the phone. */
export type Saved = { queued: boolean };

export interface Backend {
  sample: boolean;
  me(): Promise<Me | null>;                 // null: nobody signed in
  signIn(user: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  load(): Promise<Data>;
  saveBill(b: BillIn, photos: NewPhotos): Promise<Saved>;
  saveVoucher(v: VoucherIn, photos: NewPhotos): Promise<Saved>;
  cancel(kind: "bill" | "voucher", id: string, reason: string): Promise<void>;
  addSite(id: string, name: string): Promise<void>;
  editSite(id: string, p: { name: string; active: boolean }): Promise<void>;
  editVendor(id: string, p: { name: string; phone: string; gstin: string; opening_p: number }): Promise<void>;
  photoUrl(path: string): Promise<string>;
  waiting(): Promise<Job[]>;
  sendWaiting(): Promise<number>;
  retry(j: Job): Promise<void>;
  discard(id: string): Promise<void>;
}

const cfg = (window as unknown as { AZ_CONFIG?: { supabaseUrl: string; supabaseKey: string } }).AZ_CONFIG;
// Supabase needs an email, so a username is stored as <username>@archezign.v-bog.com. No mail is sent to it.
const toEmail = (user: string) => { const u = user.trim().toLowerCase(); return u.includes("@") ? u : `${u}@archezign.v-bog.com`; };
const CACHE = "az-data", ME = "az-me";

function supabaseBackend(url: string, key: string): Backend {
  const sb = createClient(url, key);
  const ok = async <T,>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) => { const { data, error } = await p; if (error) throw new Error(plain(error.message)); return data as T; };
  const plain = (m: string) => /sites_name|vendors_name/.test(m) ? "That name is already in the list" : /JWT|refresh token/i.test(m) ? "Sign in again" : m;

  const deliver = async (j: Job) => {
    for (const f of j.files) {
      const { error } = await sb.storage.from("bills").upload(f.path, f.blob, { contentType: f.blob.type || "image/jpeg" });
      if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message);
    }
    await ok(sb.rpc(j.fn, j.args));
  };
  const send = async (id: string, label: string, fn: string, args: Job["args"], files: NewPhotos): Promise<Saved> => {
    const j: Job = { id, label, fn, args, files, created: Date.now() };
    if (navigator.onLine) try { await deliver(j); return { queued: false }; } catch (e) { if (!isNetworkError(e)) throw e; }
    await putJob(j);
    return { queued: true };
  };
  // Supabase returns at most 1,000 rows a request
  const all = async <T,>(table: string, order: string) => {
    const rows: T[] = [];
    for (;;) {
      const page = await ok<T[]>(sb.from(table).select("*").order(order).order("id").range(rows.length, rows.length + 999));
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
    async signOut() { localStorage.removeItem(CACHE); localStorage.removeItem(ME); await sb.auth.signOut(); },
    async load() {
      try {
        const [sites, vendors, bills, vouchers, members] = await Promise.all([all("sites", "name"), all("vendors", "name"), all("bills", "created_at"), all("vouchers", "created_at"), all("members", "name")]);
        const data = { sites, vendors, bills, vouchers, members } as Data;
        try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* full: no offline copy */ }
        return data;
      } catch (e) {
        const kept = localStorage.getItem(CACHE);
        if (kept && isNetworkError(e)) return JSON.parse(kept);
        throw e;
      }
    },
    saveBill: (b, photos) => send(b.id, `Bill, ${b.vendor_name}`, "save_bill", { p: b }, photos),
    saveVoucher: (v, photos) => send(v.id, `Voucher, ${v.paid_to}`, "save_voucher", { p: v }, photos),
    cancel: (kind, id, reason) => ok(sb.rpc("cancel_entry", { p_kind: kind, p_id: id, p_reason: reason })),
    addSite: (id, name) => ok(sb.from("sites").insert({ id, name: name.trim() })),
    editSite: (id, p) => ok(sb.from("sites").update({ ...p, name: p.name.trim() }).eq("id", id)),
    editVendor: (id, p) => ok(sb.from("vendors").update({ ...p, name: p.name.trim() }).eq("id", id)),
    async photoUrl(path) { return (await ok<{ signedUrl: string }>(sb.storage.from("bills").createSignedUrl(path, 3600))).signedUrl; },
    waiting: jobs,
    sendWaiting: () => flush(deliver),
    retry: async (j) => { await putJob({ ...j, error: undefined }); },
    discard: async (id) => { await dropJob(id); },
  };
}

export const backend: Backend = cfg?.supabaseUrl && cfg.supabaseKey ? supabaseBackend(cfg.supabaseUrl, cfg.supabaseKey) : sampleBackend();
