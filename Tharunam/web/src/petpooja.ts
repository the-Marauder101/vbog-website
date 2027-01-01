// Reads two Petpooja reports straight from the .xlsx it exports (or the same saved as CSV): "Outlet-Item Wise Report (Row)", with or
// without time, for what was sold; and "All Restaurant Report: Day Wise" for how it was paid.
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
