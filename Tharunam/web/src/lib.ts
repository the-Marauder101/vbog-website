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
  if (a >= 1e3) return `${sg}₹${n0.format(a)}`;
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
/** The days to compare with: one day against the same weekday last week, a month so far against the same days of the last month,
 *  anything else against the same number of days just before it. */
export function before(from: string, to: string, kind = ""): { from: string; to: string } {
  if (from === to) return { from: addDays(from, -7), to: addDays(to, -7) };
  if (kind === "month") {
    const last = addDays(from, -1), start = monthStart(last), end = `${last.slice(0, 7)}${to.slice(7)}`;
    return { from: start, to: end < last ? end : last };
  }
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  return { from: addDays(from, -n), to: addDays(from, -1) };
}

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
/** Nawaz's role has full admin rights (the database says the same in my_role()). */
export const actingRole = (r: Role): Role => (r === "discrepancy" ? "admin" : r);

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
export function csvRows(text: string): string[][] {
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
  return rows;
}
export function parseCsv(text: string): Row[] {
  const [head, ...body] = csvRows(text).filter((r) => r.some((x) => x.trim()));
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
  ORDER_PRICE: ["Not the price on our order", "ऑर्डर वाली कीमत नहीं", "ஆர்டரில் உள்ள விலை இல்லை"],
  OVER_ORDER: ["More than we ordered", "ऑर्डर से ज़्यादा", "ஆர்டரை விட அதிகம்"],
  NOT_ORDERED: ["Not on our order", "ऑर्डर में नहीं था", "ஆர்டரில் இல்லை"],
};

/** What to check for each flag: the steps, in plain words (tap "What to check" or a check chip). */
export const FLAG_HELP: Record<string, [string, string?, string?]> = {
  TOTAL_MISMATCH: ["Add up the lines on the paper bill and compare with its printed total. If a line was misread or missed, correct it. If the paper bill itself does not add up, ask the vendor. Tax, delivery and round-off are already allowed for.",
    "कागज़ के बिल की लाइनें जोड़कर छपे हुए कुल से मिलाएँ। कोई लाइन गलत पढ़ी गई या छूट गई हो तो ठीक करें। अगर कागज़ का बिल ही सही नहीं जुड़ता तो वेंडर से पूछें। टैक्स, डिलीवरी और राउंड-ऑफ़ पहले से गिने गए हैं।",
    "காகித பில்லின் வரிகளைக் கூட்டி அச்சிட்ட மொத்தத்துடன் ஒப்பிடுங்கள். ஏதேனும் வரி தவறாகப் படிக்கப்பட்டிருந்தால் அல்லது விடுபட்டிருந்தால் திருத்துங்கள். காகித பில்லே சரியாகக் கூடவில்லை என்றால் விற்பனையாளரிடம் கேளுங்கள். வரி, டெலிவரி, ரவுண்ட்-ஆஃப் ஏற்கனவே கணக்கில் உள்ளன."],
  LINE_MATH: ["On that line, quantity × rate should equal the amount. Compare all three with the photo: one was probably misread. If the paper bill itself is wrong, ask the vendor.",
    "उस लाइन पर मात्रा × दर = रकम होनी चाहिए। तीनों को फोटो से मिलाएँ: कोई एक शायद गलत पढ़ा गया है। अगर कागज़ का बिल ही गलत है तो वेंडर से पूछें।",
    "அந்த வரியில் அளவு × விலை = தொகை வர வேண்டும். மூன்றையும் படத்துடன் ஒப்பிடுங்கள்: ஒன்று தவறாகப் படிக்கப்பட்டிருக்கலாம். காகித பில்லே தவறு என்றால் விற்பனையாளரிடம் கேளுங்கள்."],
  NO_PRICE: ["The line has a quantity but no rate (a challan). Enter the rate from the final bill when it comes, or from the agreed price list.",
    "लाइन में मात्रा है पर दर नहीं (चालान)। फ़ाइनल बिल आने पर उसकी दर भरें, या तय रेट लिस्ट से।",
    "வரியில் அளவு உள்ளது, விலை இல்லை (சலான்). இறுதி பில் வந்ததும் அதன் விலையை, அல்லது ஒப்புக்கொண்ட விலைப் பட்டியலின் விலையை நிரப்புங்கள்."],
  UNKNOWN_ITEM: ["The name on the bill does not match any item. Pick the right item on the line (it may be spelt differently), or add it in Set-up › Items.",
    "बिल पर लिखा नाम किसी आइटम से नहीं मिलता। लाइन पर सही आइटम चुनें (नाम अलग तरह लिखा हो सकता है)।",
    "பில்லில் உள்ள பெயர் எந்தப் பொருளுடனும் பொருந்தவில்லை. வரியில் சரியான பொருளைத் தேர்ந்தெடுங்கள் (பெயர் வேறு மாதிரி எழுதப்பட்டிருக்கலாம்)."],
  RATE_DRIFT: ["First compare the rate and the unit with the photo (kg or g, packet or litre): a misread is the usual cause. If the bill really says this, ask the vendor why the price changed.",
    "पहले दर और इकाई (किलो या ग्राम, पैकेट या लीटर) फोटो से मिलाएँ: अक्सर गलत पढ़ने से ऐसा होता है। अगर बिल में सच में यही है तो वेंडर से पूछें कि दाम क्यों बदला।",
    "முதலில் விலையையும் அலகையும் (கிலோ அல்லது கிராம், பாக்கெட் அல்லது லிட்டர்) படத்துடன் ஒப்பிடுங்கள்: பெரும்பாலும் தவறாகப் படித்ததே காரணம். பில்லில் உண்மையிலேயே இதுதான் என்றால், விலை ஏன் மாறியது என்று விற்பனையாளரிடம் கேளுங்கள்."],
  ABOVE_PRICE_LIST: ["The rate is above the agreed price list. Check the rate and unit on the photo. If right, ask the vendor for the agreed price or a credit note. If a new price was agreed, update the price list instead."],
  PRICE_UP: ["The rate is above this vendor's recent average, or has been creeping up. Check the rate and unit on the photo. If right, ask the vendor. Accept it if it is a genuine market change: vegetables and fruit move a lot.",
    "दर इस वेंडर के हाल के औसत से ज़्यादा है, या धीरे-धीरे बढ़ रही है। फोटो पर दर और इकाई जाँचें। सही हो तो वेंडर से पूछें।",
    "இந்த விற்பனையாளரின் சமீபத்திய சராசரியை விட விலை அதிகம், அல்லது மெல்ல உயர்ந்து வருகிறது. படத்தில் விலையையும் அலகையும் சரிபார்க்கவும். சரி என்றால் விற்பனையாளரிடம் கேளுங்கள்."],
  CHEAPER_ELSEWHERE: ["Only a note: another vendor sold this item cheaper in the last two weeks. Nothing to fix on this bill; keep it in mind for the next order."],
  QTY_UNUSUAL: ["Much more than this shop usually takes. Check the quantity and unit on the photo (10 kg or 10 g?). If right, confirm with the shop that this much really came.",
    "दुकान आमतौर पर इतना नहीं लेती। फोटो पर मात्रा और इकाई जाँचें (10 किलो या 10 ग्राम?)। सही हो तो पक्का करें कि इतना माल सच में आया।",
    "இந்தக் கடை வழக்கமாக இவ்வளவு எடுப்பதில்லை. படத்தில் அளவையும் அலகையும் சரிபார்க்கவும் (10 கிலோவா, 10 கிராமா?). சரி என்றால், இவ்வளவு சரக்கு உண்மையில் வந்ததா என்று உறுதிசெய்யுங்கள்."],
  LIKELY_KEYING_ERROR: ["The quantity or amount is far beyond normal, usually a misread digit or the wrong unit. Compare with the photo and correct it.",
    "मात्रा या रकम बहुत ज़्यादा है; अक्सर कोई अंक गलत पढ़ा जाता है या इकाई गलत होती है। फोटो से मिलाकर ठीक करें।",
    "அளவு அல்லது தொகை மிக அதிகம்; பெரும்பாலும் ஒரு எண் தவறாகப் படிக்கப்பட்டிருக்கும் அல்லது அலகு தவறாக இருக்கும். படத்துடன் ஒப்பிட்டுத் திருத்துங்கள்."],
  HAND_MARKED_SHORT: ["Someone wrote on the paper that something was short or returned. Check what actually came and raise a claim for the difference.",
    "कागज़ पर हाथ से लिखा है कि माल कम आया या लौटाया गया। देखें असल में क्या आया और कमी का क्लेम करें।",
    "சரக்கு குறைவு அல்லது திருப்பி அனுப்பப்பட்டது என்று காகிதத்தில் கையால் எழுதப்பட்டுள்ளது. உண்மையில் என்ன வந்தது என்று பார்த்து, வித்தியாசத்துக்கு கிளைம் செய்யுங்கள்."],
  DUPLICATE: ["A bill with the same vendor, number and date is already entered. If it is the same bill, void this one (office). If they really are two bills, mark this as right.",
    "इसी वेंडर, नंबर और तारीख का बिल पहले से दर्ज है। अगर यह वही बिल है तो इसे रद्द करें (ऑफ़िस)। अगर सच में दो अलग बिल हैं तो इसे सही मार्क करें।",
    "இதே விற்பனையாளர், எண், தேதியுடன் ஒரு பில் ஏற்கனவே பதிவாகியுள்ளது. இது அதே பில் என்றால் இதை ரத்து செய்யுங்கள் (அலுவலகம்). உண்மையிலேயே இரண்டு தனி பில்கள் என்றால், இதைச் சரி என்று குறிக்கவும்."],
  ENTITY_NOT_APPROVED: ["The bill is made out to a company name Tharunam does not use (for example J.S Ventures). Ask the vendor to reissue it in the approved name."],
  UNKNOWN_BUYER: ["The “billed to” name does not match any of our outlets. Check the photo: if it is ours, pick the right shop in “Billed to”. If not, this bill may not be ours."],
  NO_LOCATION: ["Choose the shop or godown that received this delivery."],
  READER_UNSURE: ["The phone could not read some parts clearly. Compare each line marked unsure with the photo, correct anything wrong, then confirm.",
    "फोन कुछ हिस्से साफ़ नहीं पढ़ पाया। संदिग्ध लाइनों को फोटो से मिलाएँ और गलत हो तो ठीक करें।",
    "சில பகுதிகளை போன் தெளிவாகப் படிக்கவில்லை. சந்தேகமான வரிகளைப் படத்துடன் ஒப்பிட்டு, தவறு இருந்தால் திருத்துங்கள்."],
  UNKNOWN_VENDOR: ["Pick the vendor from the list. If it is a new vendor, add it in Set-up › Vendors first."],
  NO_DATE: ["Enter the date printed on the bill."],
  FUTURE_DATE: ["The date is after today, usually a misread day or month. Correct it from the photo."],
  OLD_BILL: ["The bill is older than usual when entered. Check the date on the photo. If it really is old, make sure it was not entered or paid before."],
  DATE_OUT_OF_SEQUENCE: ["This bill number does not fit the dates of this vendor's other bills. Check the date and number on the photo; some vendors use two bill books."],
  ORDER_PRICE: ["The bill's rate is not the price on our purchase order. Check the rate and unit on the photo. If the vendor charged more, ask for the ordered price or a credit note. If a new price was agreed, accept it and update the price list."],
  OVER_ORDER: ["Together, the bills for this order come to more than was ordered. Check the quantity on the photo and what the shop ticked. If extra really came and is wanted, accept it; if not, return it."],
  NOT_ORDERED: ["This item is not on the purchase order this bill answers. Check that the right order was chosen and the line was read as the right item. If the vendor sent it unasked, return it or accept it."],
};
