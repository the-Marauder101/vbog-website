// Reads Petpooja's reports straight from the .xlsx it exports (or the same saved as CSV). "Order Summary Item Report" has every bill line
// and is the one to use. "Outlet-Item Wise Report (Row)", with or without time, says only what was sold; "All Restaurant Report: Day Wise" only how it was paid.
// An .xlsx is a zip of XML: the browser can unpack it itself, so no library is needed.

export type DayLine = { outlet: string; category: string; item: string; qty: number; amount: number; discount: number; tax: number; total: number };
export type DayReport = { from: string; to: string; timed: boolean; lines: DayLine[] };

async function unzip(buf: ArrayBuffer): Promise<(name: string) => Promise<string>> {
  const v = new DataView(buf), u8 = new Uint8Array(buf), txt = new TextDecoder();
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not an Excel (.xlsx) file");
  const at = new Map<string, { off: number; size: number; method: number }>();
  for (let i = 0, p = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const n = v.getUint16(p + 28, true);
    at.set(txt.decode(u8.subarray(p + 46, p + 46 + n)), { off: v.getUint32(p + 42, true), size: v.getUint32(p + 20, true), method: v.getUint16(p + 10, true) });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = at.get(name);
    if (!f) return "";
    const s = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true);
    const raw = u8.slice(s, s + f.size);
    if (f.method === 0) return txt.decode(raw);
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}

const unxml = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e] ?? all);
const texts = (xml: string) => unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));

/** The first sheet as rows of text. */
export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const file = await unzip(buf);
  const shared = [...(await file("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const rows: string[][] = [];
  for (const r of (await file("xl/worksheets/sheet1.xml")).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const c of (r[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)/.exec(c[1])?.[1];
      const col = ref ? [...ref].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1 : row.length;
      const type = /\bt="(\w+)"/.exec(c[1])?.[1], val = /<v>([^<]*)<\/v>/.exec(c[2] ?? "")?.[1] ?? "";
      while (row.length < col) row.push("");
      row[col] = type === "s" ? shared[Number(val)] ?? "" : type === "inlineStr" ? texts(c[2] ?? "") : unxml(val);
    }
    rows.push(row);
  }
  return rows;
}

const key = (s: string) => s.trim().toLowerCase();
const num = (v: string | undefined) => Number((v ?? "").replace(/,/g, "")) || 0;
const before = (ymd: string) => new Date(Date.parse(ymd) - 864e5).toISOString().slice(0, 10);

/** The day a report is for. "With Time" gives a window ("2027-01-02 05:00:00 to 2027-01-03 05:00:00"): up to 24 hours is one day,
 *  named after the day it starts on. Our day starts at 5 am, so a window starting after midnight but before 5 belongs to the day before. */
function span(head: string): { from: string; to: string; timed: boolean } {
  const d = [...head.matchAll(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2})?)?/g)];
  if (!d.length) throw new Error("The report does not say which day it is for");
  const a = d[0], b = d[d.length - 1];
  if (!a[2] || !b[2]) return { from: a[1], to: b[1], timed: false };
  const at = (x: RegExpMatchArray) => Date.parse(`${x[1]}T${x[2]}:${x[3]}:00Z`), early = a[2] < "05" && `${a[2]}${a[3]}` !== "0000";
  const from = early ? before(a[1]) : a[1];
  return { from, to: at(b) - at(a) <= 864e5 ? from : b[1], timed: `${a[2]}${a[3]}` !== "0000" };
}

/** Finds the columns by name, leaves out the totals Petpooja mixes in, and checks the lines against its own total. */
export function readDayReport(rows: string[][]): DayReport {
  const h = rows.findIndex((r) => ["restaurant", "category", "item", "qty"].every((n) => r.some((c) => key(c ?? "") === n)));
  if (h < 0) throw new Error("This is another report. In Petpooja pick “Outlet-Item Wise Report (Row) With Time”, or “All Restaurant Report: Day Wise” for cash, card and UPI");
  const col = (n: string) => rows[h].findIndex((c) => key(c ?? "") === n);
  const [o, c, i, q, a, d, x, g] = ["restaurant", "category", "item", "qty", "my amount", "discount", "tax", "gross sales"].map(col);
  if ([a, d, x, g].some((n) => n < 0)) throw new Error("The report has no My Amount, Discount, Tax and Gross Sales columns");
  const body = rows.slice(h + 1);
  const lines = body.filter((r) => r[o]?.trim() && r[i]?.trim()).map((r) => ({
    outlet: r[o].trim(), category: (r[c] ?? "").trim(), item: r[i].trim(), qty: num(r[q]), amount: num(r[a]), discount: num(r[d]), tax: num(r[x]), total: num(r[g]) }));
  const said = body.find((r) => key(r[0] ?? "") === "total");
  if (said && Math.abs(num(said[g]) - lines.reduce((s, l) => s + l.total, 0)) > 1) throw new Error(NOT_EQUAL);
  return { ...span(rows.slice(0, h).flat().join(" ")), lines };
}
const NOT_EQUAL = "The lines do not add up to the total in the file. Export it again";

export type PayDay = { outlet: string; date: string; bills: number; gross: number; discount: number; tax: number; total: number; cash: number; card: number; upi: number; online: number; other: number };
/** "All Restaurant Report: Day Wise": a row per outlet and day, with what was paid by cash, card, UPI and apps. Null when it is another report. */
export function readPayReport(rows: string[][]): PayDay[] | null {
  const h = rows.findIndex((r) => ["restaurants", "date", "total sales", "cash", "upi"].every((n) => r.some((c) => key(c ?? "") === n)));
  if (h < 0) return null;
  const at = (r: string[], n: string) => num(r[rows[h].findIndex((c) => key(c ?? "") === n)]);
  const [o, d] = ["restaurants", "date"].map((n) => rows[h].findIndex((c) => key(c ?? "") === n));
  const out: PayDay[] = [];
  let outlet = "";
  for (const r of rows.slice(h + 1)) {
    if (r[o]?.trim()) outlet = r[o].trim();   // the name stands only on an outlet's first row
    const raw = (r[d] ?? "").trim(), serial = /^\d{5}(\.0+)?$/.test(raw);   // saved again from Google Sheets or Excel, a date becomes a day number
    const date = serial ? new Date((Number(raw) - 25569) * 864e5).toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
    if (!date) continue;
    const x: PayDay = { outlet, date, bills: at(r, "total no. of bills"), gross: at(r, "my amount"), discount: at(r, "total discount"), tax: at(r, "total tax"), total: at(r, "total sales"),
      cash: at(r, "cash"), card: at(r, "card"), upi: at(r, "upi") + at(r, "wallet"), online: at(r, "online"), other: at(r, "other") + at(r, "due payment") + at(r, "not paid") };
    if (Math.abs(x.cash + x.card + x.upi + x.online + x.other - x.total) > 1) x.other = x.total - x.cash - x.card - x.upi - x.online;   // never lose money between columns
    out.push(x);
  }
  const said = rows.slice(h + 1).find((r) => key(r[o] ?? "") === "total");
  if (!out.length) throw new Error("There are no sales in this file");
  if (said && Math.abs(at(said, "total sales") - out.reduce((s, x) => s + x.total, 0)) > 1) throw new Error(NOT_EQUAL);
  return out;
}

export type BillPay = { outlet: string; bills: number; total: number; cash: number; card: number; upi: number; online: number; other: number; partial: boolean };
export type BillDay = { date: string; lines: DayLine[]; pay: BillPay[] };
export type BillReport = { days: BillDay[]; partial: boolean; cancelled: number; odd: number };
const DAY = 864e5, FIVE = 5 * 36e5;
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** As pay_bucket() in the database. Paid in parts: the file does not say how much was cash. */
const bucket = (type: string, area: string) => (/zomato|swiggy|magicpin|ondc/i.test(area) ? "online" : /part|split|,|\+/i.test(type) ? "other" : /cash/i.test(type) ? "cash"
  : /upi|wallet|qr/i.test(type) ? "upi" : /card/i.test(type) ? "card" : /online|zomato|swiggy/i.test(type) ? "online" : "other") as "cash" | "card" | "upi" | "online" | "other";

/** "Order Summary Item Report": a row per dish on every bill. Cut into our days (5 am to 5 am) and added up here, so customers' names, phones and
 *  addresses are never sent anywhere. Null when it is another report. */
export function readBills(rows: string[][]): BillReport | null {
  const h = rows.findIndex((r) => ["restaurant_name", "invoice_no", "date", "payment_type", "status", "total", "item_name", "category_name", "item_quantity", "item_total"].every((n) => r.some((c) => key(c ?? "") === n)));
  if (h < 0) return null;
  const col = (n: string) => rows[h].findIndex((c) => key(c ?? "") === n);
  const [o, inv, d, pay, st, area, my, tax, disc, tot, item, cat, q, amt] = ["restaurant_name", "invoice_no", "date", "payment_type", "status", "area", "my_amount", "total_tax", "discount", "total", "item_name", "category_name", "item_quantity", "item_total"].map(col);
  const bills = new Map<string, { outlet: string; at: number; rows: string[][] }>();
  let first = Infinity, last = 0, cancelled = 0, odd = 0;
  for (const r of rows.slice(h + 1)) {
    if (!r[o]?.trim() || !r[item]?.trim()) continue;
    const raw = (r[d] ?? "").trim(), m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(raw);
    const at = m ? Date.parse(`${m[1]}T${m[2]}Z`) : /^\d{5}(\.\d+)?$/.test(raw) ? Math.round((Number(raw) - 25569) * 86400) * 1000 : NaN;   // from Google Sheets or Excel a time is a day number
    if (Number.isNaN(at)) throw new Error("A bill in this file has no date and time");
    const k = `${r[o].trim()}|${r[inv]}|${at}`, b = bills.get(k);
    if (b) b.rows.push(r); else bills.set(k, { outlet: r[o].trim(), at, rows: [r] });
    first = Math.min(first, at); last = Math.max(last, at);
  }
  if (!bills.size) throw new Error("There are no sales in this file");
  const start = Math.floor(first / DAY) * DAY + FIVE;   // the hours before belong to the night before, which this file does not have
  const days = new Map<string, { lines: Map<string, DayLine>; pay: Map<string, BillPay> }>();
  for (const b of bills.values()) {
    if (b.at < start) continue;
    const r0 = b.rows[0], status = key(r0[st] ?? "");
    if (/cancel|void/.test(status)) { cancelled++; continue; }
    const date = ymd(b.at - FIVE), free = /complimentary/.test(status), total = free ? 0 : num(r0[tot]), sum = b.rows.reduce((n, r) => n + num(r[amt]), 0);   // given away: the food is used, no money comes in
    if (Math.abs(sum - num(r0[my])) > 1) odd++;
    if (!days.has(date)) days.set(date, { lines: new Map(), pay: new Map() });
    const D = days.get(date)!;
    const p = D.pay.get(b.outlet) ?? { outlet: b.outlet, bills: 0, total: 0, cash: 0, card: 0, upi: 0, online: 0, other: 0, partial: last < Date.parse(date) + DAY + FIVE };
    p.bills++; p.total += total; p[bucket(r0[pay] ?? "", r0[area] ?? "")] += total;
    D.pay.set(b.outlet, p);
    for (const r of b.rows) {   // the bill's tax, discount and rounding, shared out by price
      const part = free ? 0 : sum ? num(r[amt]) / sum : 1 / b.rows.length, category = (r[cat] ?? "").trim(), name = r[item].trim(), k = `${b.outlet}|${category}|${name}`;
      const l = D.lines.get(k) ?? { outlet: b.outlet, category, item: name, qty: 0, amount: 0, discount: 0, tax: 0, total: 0 };
      l.qty += num(r[q]); l.amount += free ? 0 : num(r[amt]); l.discount += part * num(r0[disc]); l.tax += part * num(r0[tax]); l.total += part * total;
      D.lines.set(k, l);
    }
  }
  const list = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, x]) => ({ date, lines: [...x.lines.values()], pay: [...x.pay.values()] }));
  if (!list.length) throw new Error("There are no sales in this file");
  return { days: list, partial: list[list.length - 1].pay.some((p) => p.partial), cancelled, odd };
}
