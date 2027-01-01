// The ledger rules, in one place. Bills and vouchers are stored once each; every ledger is read from them here.
//   A bill adds to what is owed. A payment to a vendor takes away from it.
//   A voucher to anyone else (labour, transport) is a cost and its payment in one, so it leaves nothing owing.
export type Site = { id: string; name: string; active: boolean };
export type Vendor = { id: string; name: string; phone: string; gstin: string; opening_p: number };
export type Line = { name: string; qty: number | null; unit: string; rate: number | null; amount: number | null };
export type Mode = "cash" | "upi" | "bank";
type Made = { created_by: string; created_at: string; cancelled_at: string | null; cancel_reason: string | null };
export type Bill = Made & { id: string; site_id: string; vendor_id: string; bill_no: string; bill_date: string; total_p: number; lines: Line[]; note: string; photos: string[]; marks?: string[] };
export type Voucher = Made & {
  id: string; fy: string; no: number; voucher_date: string; site_id: string | null; vendor_id: string | null; bill_id: string | null;
  paid_to: string; purpose: string; mode: Mode; amount_p: number; photos: string[];
};
export type Data = { sites: Site[]; vendors: Vendor[]; bills: Bill[]; vouchers: Voucher[]; members: { id: string; name: string; role: string }[] };

export type Entry = {
  id: string; kind: "bill" | "voucher"; date: string; at: string; site: string | null; vendor: string | null;
  who: string; what: string; cost: number; paid: number; auto: boolean; cancelled: boolean; photos: number;
};
export const MODES: Record<Mode, string> = { cash: "Cash", upi: "UPI", bank: "Bank" };
export const voucherNo = (v: { fy: string; no: number }) => `${v.fy}/${String(v.no).padStart(3, "0")}`;

/** Every bill and voucher as a ledger row, newest first. */
export function entriesOf(d: Data): Entry[] {
  const vendor = new Map(d.vendors.map((v) => [v.id, v.name]));
  const rows: Entry[] = [
    ...d.bills.map((b): Entry => ({
      id: b.id, kind: "bill", date: b.bill_date, at: b.created_at, site: b.site_id, vendor: b.vendor_id, who: vendor.get(b.vendor_id) ?? "",
      what: b.bill_no ? `Bill ${b.bill_no}` : "Bill", cost: b.total_p, paid: 0, auto: false, cancelled: !!b.cancelled_at, photos: b.photos.length,
    })),
    ...d.vouchers.map((v): Entry => ({
      id: v.id, kind: "voucher", date: v.voucher_date, at: v.created_at, site: v.site_id, vendor: v.vendor_id, who: v.paid_to,
      what: `${MODES[v.mode]} voucher ${voucherNo(v)}${v.purpose ? `, ${v.purpose}` : ""}`,
      cost: v.vendor_id ? 0 : v.amount_p, paid: v.amount_p, auto: !!v.bill_id, cancelled: !!v.cancelled_at, photos: v.photos.length,
    })),
  ];
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at) || (a.kind === "voucher" ? -1 : 1));
}

export type Totals = { cost: number; paid: number; due: number };
export function totals(rows: Entry[], opening = 0): Totals {
  let cost = 0, paid = 0;
  for (const r of rows) if (!r.cancelled) { cost += r.cost; paid += r.paid; }
  return { cost, paid, due: opening + cost - paid };
}

/** Several sites or vendors together. What is owed to one is not hidden by what another was paid without a bill. */
export function sumOf(list: Totals[]): Totals & { extra: number } {
  return list.reduce<Totals & { extra: number }>((s, t) => ({ cost: s.cost + t.cost, paid: s.paid + t.paid, due: s.due + Math.max(0, t.due), extra: s.extra + Math.max(0, -t.due) }), { cost: 0, paid: 0, due: 0, extra: 0 });
}

/** Rows with what was owed after each one. Expects and returns newest first. */
export function withBalance(rows: Entry[], opening = 0): (Entry & { balance: number })[] {
  let balance = opening;
  return [...rows].reverse().map((r) => { if (!r.cancelled) balance += r.cost - r.paid; return { ...r, balance }; }).reverse();
}

type Details = { id: string; vendor: string; bill_no: string; bill_date: string; total_p: number; lines: Line[]; marks: string[] };
export type Twin = Details & { site_id: string; photos: string[]; samePhoto: boolean };
type WaitingBill = Omit<Details, "vendor"> & { vendor_name: string; site_id: string };

/** Bills already saved, or waiting on this phone, that look like this one:
 *  the same picture; or the same vendor with the same number, or the same day and amount;
 *  or, when the vendor's name was read or typed differently, the same amount with the same number, or the same day and items.
 *  The same vendor's computer-made bills look alike as pictures, so a picture does not count when both the number and the amount differ. */
export function duplicatesOf(d: Data, b: Details, samePicture: (a: string, b: string) => boolean, waiting: WaitingBill[] = []): Twin[] {
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/^0+/, "");
  const items = (l: Line[]) => l.map((x) => x.amount ?? 0).filter((n) => n > 0).sort((x, y) => x - y).join();
  const names = new Map(d.vendors.map((v) => [v.id, v.name]));
  const saved = d.bills.filter((x) => !x.cancelled_at).map((x) => ({ ...x, vendor: names.get(x.vendor_id) ?? "", marks: x.marks ?? [] }));
  const queued = waiting.filter((w) => !d.bills.some((x) => x.id === w.id)).map((w) => ({ ...w, vendor: w.vendor_name, marks: w.marks ?? [], photos: [] }));
  const no = key(b.bill_no), vendor = key(b.vendor), own = items(b.lines);
  const found = [...saved, ...queued].filter((x) => x.id !== b.id).flatMap((x): (Twin & { sameDetails: boolean })[] => {
    const sameNo = no !== "" && key(x.bill_no) === no, sameTotal = b.total_p > 0 && x.total_p === b.total_p, sameDay = x.bill_date === b.bill_date;
    const sameDetails = vendor !== "" && key(x.vendor) === vendor ? sameNo || (sameDay && sameTotal)
      : sameTotal && (sameNo || (sameDay && own.includes(",") && items(x.lines) === own));
    const other = no !== "" && key(x.bill_no) !== "" && !sameNo && b.total_p > 0 && !sameTotal;
    const samePhoto = !other && b.marks.some((m) => x.marks.some((n) => samePicture(m, n)));
    return sameDetails || samePhoto ? [{ ...x, samePhoto, sameDetails }] : [];
  });
  return found.sort((x, y) => Number(y.sameDetails) + Number(y.samePhoto) - Number(x.sameDetails) - Number(x.samePhoto));
}

const ONES = "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen".split(" ");
const TENS = "x x Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split(" ");
/** 12345000 paise -> "One Lakh Twenty Three Thousand Four Hundred Fifty Rupees Only" */
export function inWords(p: number): string {
  const below100 = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ""));
  const say = (n: number): string => {
    for (const [size, word] of [[1e7, "Crore"], [1e5, "Lakh"], [1e3, "Thousand"], [100, "Hundred"]] as const)
      if (n >= size) return `${say(Math.floor(n / size))} ${word}${n % size ? ` ${say(n % size)}` : ""}`;
    return below100(n);
  };
  const r = Math.floor(p / 100), ps = p % 100;
  return `${say(r)} Rupee${r === 1 ? "" : "s"}${ps ? ` and ${below100(ps)} Paise` : ""} Only`;
}
