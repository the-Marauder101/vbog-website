// Shared plumbing: Supabase client, loading, money and dates, three languages, who am I, routing.
import { createClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

// Keys come from config.js at run time (a built copy is configured without rebuilding), or .env at build time.
const cfg = ((window as unknown as { TH_CONFIG?: Record<string, string> }).TH_CONFIG) ?? {};
const URL_ = cfg.supabaseUrl || (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const KEY = cfg.supabaseAnonKey || (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
export const configured = Boolean(URL_ && KEY);
export const SUPABASE_URL = URL_, SUPABASE_KEY = KEY;
export const sb = createClient(URL_ || "http://localhost", KEY || "missing");
export const BUCKET = "bills";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export async function q<T = Row[]>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}
export const rpc = <T = unknown,>(fn: string, args?: Row) => q<T>(sb.rpc(fn, args));

/** Call an edge function with the signed-in person's token. */
export async function fn<T = Row>(name: string, body: Row): Promise<T> {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as unknown as { context: Response }).context.json(); if (j?.error) msg = j.error; } catch { /* keep msg */ }
    throw new Error(msg);
  }
  return data as T;
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    load().then((d) => { if (live) setData(d); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, reload };
}

/** Reload when any of these tables change (Supabase Realtime). */
export function useLive(tables: string[], onChange: () => void) {
  useEffect(() => {
    if (!configured) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const ch = sb.channel(`live-${tables.join("-")}-${Math.random().toString(36).slice(2, 7)}`);
    for (const table of tables) {
      ch.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        if (t) clearTimeout(t);
        t = setTimeout(onChange, 800);
      });
    }
    ch.subscribe();
    return () => { if (t) clearTimeout(t); sb.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables.join(",")]);
}

// ---------- money and numbers (money is stored in paise) ----------
const n2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const nq = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
export const rs = (p: unknown) => (p == null || p === "" ? "—" : `${Number(p) < 0 ? "−" : ""}₹${n2.format(Math.abs(Number(p)) / 100)}`);
export const rs0 = (p: unknown) => (p == null || p === "" ? "—" : `${Number(p) < 0 ? "−" : ""}₹${n0.format(Math.abs(Number(p)) / 100)}`);
export function rsShort(p: number) {
  const a = Math.abs(p) / 100;
  const sg = p < 0 ? "−" : "";
  if (a >= 1e7) return `${sg}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sg}₹${(a / 1e5).toFixed(2)} L`;
  if (a >= 1e3) return `${sg}₹${(a / 1e3).toFixed(1)}k`;
  return `${sg}₹${Math.round(a)}`;
}
export const qty = (v: unknown, unit?: string) => (v == null || v === "" ? "—" : `${nq.format(Number(v))}${unit ? ` ${unit}` : ""}`);
export const pct = (v: unknown) => (v == null || v === "" ? "—" : `${Number(v).toFixed(1)}%`);
export const toPaise = (s: string) => (s.trim() === "" ? null : Math.round(Number(s) * 100));
export const fromPaise = (p: unknown) => (p == null ? "" : String(Number(p) / 100));
export const toNum = (s: string) => (s.trim() === "" ? null : Number(s));
export const isNum = (s: string) => s.trim() !== "" && !Number.isNaN(Number(s));

// ---------- dates (the business runs on IST; a business day ends at 5 am) ----------
export function day(d: unknown) {
  if (!d) return "—";
  const s = String(d);
  const dt = new Date(s.length === 10 ? `${s}T00:00:00` : s);
  return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
export function when(ts: unknown) {
  if (!ts) return "—";
  return new Date(String(ts)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
export function istNow() { return new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000); }
export function businessDate() {
  const d = istNow();
  d.setHours(d.getHours() - 5);
  return iso(d);
}
export function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function addDays(s: string, n: number) {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}
export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;

// ---------- language: English, Hindi, Tamil ----------
export type Lang = "en" | "hi" | "ta";
export const LANGS: { id: Lang; label: string }[] = [{ id: "en", label: "English" }, { id: "hi", label: "हिंदी" }, { id: "ta", label: "தமிழ்" }];
export const LangCtx = createContext<Lang>("en");
export function useT() {
  const lang = useContext(LangCtx);
  return (en: string, hi?: string, ta?: string) => (lang === "hi" && hi ? hi : lang === "ta" && ta ? ta : en);
}
export function useLang() { return useContext(LangCtx); }
/** An item's name in the reader's language when we have it. */
export const nm = (lang: Lang, r: Row | undefined | null) =>
  !r ? "" : (lang === "hi" && r.name_hi) || (lang === "ta" && r.name_ta) || r.name;

// ---------- who am I ----------
export type Role = "owner" | "finance" | "admin" | "godown" | "store" | "discrepancy" | "data_entry";
export type Me = { id: string; full_name: string; role: Role; location_ids: string[]; lang: Lang; login: string };
export const MeCtx = createContext<Me>({ id: "", full_name: "", role: "store", location_ids: [], lang: "en", login: "" });
export function useMe() { return useContext(MeCtx); }
export const seesAll = (r: Role) => ["owner", "finance", "admin", "discrepancy", "data_entry"].includes(r);
export const isBoss = (r: Role) => r === "owner" || r === "admin";

// ---------- routing (hash, so the phone's back button works) ----------
export function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean);
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => { setR(read()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}
export const go = (path: string) => { window.location.hash = `/${path}`; };

// ---------- logins ----------
// Floor staff get a short login ID and a 6-digit PIN. Supabase needs an email, so the ID is
// stored as <id>@staff.tharunam.app (the staff-admin function does the same). No mail is sent to it.
export const LOGIN_DOMAIN = "staff.tharunam.app";
export const toLogin = (s: string) => { const v = s.trim().toLowerCase(); return v.includes("@") ? v : `${v}@${LOGIN_DOMAIN}`; };

// ---------- files ----------
export function download(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function csv(rows: Row[], cols: [string, string, ((v: unknown, r: Row) => unknown)?][]) {
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.map((c) => esc(c[1])).join(","), ...rows.map((r) => cols.map((c) => esc(c[2] ? c[2](r[c[0]], r) : r[c[0]])).join(","))].join("\n");
}
/** Parse a CSV (quoted fields allowed) into objects keyed by the header row, lower-cased. */
export function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let cur: string[] = [], f = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') inQ = false; else f += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { cur.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; cur.push(f); rows.push(cur); cur = []; f = ""; }
    else f += c;
  }
  if (f || cur.length) { cur.push(f); rows.push(cur); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

// ---------- photos: shrink before upload (shop data is slow and phones take 4 MB photos) ----------
export async function shrinkImage(file: File, maxSide = 2000, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1_500_000) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((res) => c.toBlob(res, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return file; }
}
export const photoPath = (locationId: string, name: string) =>
  `${locationId}/${businessDate()}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${(name.split(".").pop() || "jpg").toLowerCase()}`;
export async function signedUrl(path: string) {
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? "";
}

// ---------- flags on bills, in words ----------
export const FLAG_TEXT: Record<string, [string, string?, string?]> = {
  TOTAL_MISMATCH: ["Lines do not add up to the printed total", "लाइनें कुल से मेल नहीं खातीं", "வரிகள் மொத்தத்துடன் பொருந்தவில்லை"],
  LINE_MATH: ["Qty × rate ≠ amount on a line"],
  NO_PRICE: ["A line has no price (quantity-only bill)"],
  UNKNOWN_ITEM: ["An item is not in the item list yet"],
  RATE_DRIFT: ["Price changed from this vendor's last bill"],
  ABOVE_PRICE_LIST: ["Price is above the agreed price list"],
  PRICE_UP: ["Price went up against the last two weeks", "पिछले दो हफ़्तों से दाम बढ़ा", "கடந்த இரண்டு வாரங்களை விட விலை உயர்வு"],
  CHEAPER_ELSEWHERE: ["Another vendor sold it cheaper lately"],
  QTY_UNUSUAL: ["Much more than this shop usually takes", "दुकान की सामान्य मात्रा से बहुत ज़्यादा", "வழக்கத்தை விட மிக அதிகம்"],
  LIKELY_KEYING_ERROR: ["Quantity or amount far above normal: likely a keying error", "मात्रा बहुत ज़्यादा: शायद गलती", "அளவு மிக அதிகம்: தவறு இருக்கலாம்"],
  HAND_MARKED_SHORT: ["Hand-marked as short on the paper"],
  DUPLICATE: ["Same vendor, bill number and date already entered", "यह बिल पहले से है", "இந்த பில் ஏற்கனவே உள்ளது"],
  ENTITY_NOT_APPROVED: ["Billed to a name that is not approved"],
  UNKNOWN_BUYER: ["Billed to an outlet that is not ours"],
  NO_LOCATION: ["Shop not set"],
  READER_UNSURE: ["The reader was unsure: compare with the photo", "पढ़ने में शंका है: फोटो से मिलाएँ", "படித்ததில் சந்தேகம்: படத்துடன் ஒப்பிடவும்"],
  UNKNOWN_VENDOR: ["Vendor not in the vendor list"],
  NO_DATE: ["No bill date"],
  FUTURE_DATE: ["Bill date is in the future"],
  OLD_BILL: ["Bill is older than allowed when entered"],
  DATE_OUT_OF_SEQUENCE: ["Date does not fit this vendor's bill-number sequence"],
};
