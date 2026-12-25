// Photos of one bill in, a filled-in form out. Everything happens on this phone; nothing is saved here.
import { joinPages, parseBill, type Box, type Catalog, type ReadBill } from "./parse.js";
import { besideOf, findGstin, findTotal, guessVendor, isSideways, legibility } from "./shop.js";

export type Line = { name: string; qty: number | null; unit: string; rate: number | null; amount: number | null };
export type Reading = {
  vendor: string; knownVendor: boolean; gstin: string; billNo: string; date: string; total: number | null;
  lines: Line[]; charges: { label: string; value: number }[];
  addsUp: boolean;                      // items plus charges come to the total: the total can be trusted
};
type Known = { id: string; name: string; gstin: string; phone: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Start the one-time download early, while the person is still taking the photo. */
export const warmUpReader = () => { import("./ocr").then((o) => o.loadReader()).catch(() => { /* tried again on reading */ }); };

export async function readBill(photos: Blob[], vendors: Known[], siteNames: string[], today: string): Promise<Reading> {
  const { readText } = await import("./ocr");
  const catalog: Catalog = { vendors: vendors.map((v) => ({ id: v.id, name: v.name, items: [], marks: [v.name, v.gstin, v.phone.replace(/\D/g, "").slice(-10)].filter((m) => m.length >= 6) })) };
  const pages: { boxes: Box[]; bill: ReadBill }[] = [];
  for (const photo of photos) {
    let boxes = await readText(photo);
    let bill = parseBill(boxes, catalog, { today });
    if (isSideways(boxes) || !bill.lines.length) for (const turn of [1, 3]) {
      const turned = await readText(photo, turn);
      if (legibility(turned) <= legibility(boxes) * 1.05) continue;
      boxes = turned; bill = parseBill(boxes, catalog, { today });
      if (bill.lines.length && !isSideways(boxes)) break;
    }
    pages.push({ boxes, bill });
  }
  return toReading(pages, catalog, siteNames, today);
}

export function toReading(pages: { boxes: Box[]; bill: ReadBill }[], catalog: Catalog, siteNames: string[], today: string): Reading {
  const bill = pages.length > 1 ? joinPages(pages.map((p) => p.bill), catalog, { today }) : pages[0].bill;
  const boxes = pages.flatMap((p) => p.boxes);
  const lines = bill.lines.filter((l) => l.readAs || l.amount != null)
    .map((l) => ({ name: l.item || l.readAs || (l.where ? besideOf(pages[l.page ?? 0].boxes, l.where) : ""), qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount }));
  const items = lines.reduce((s, l) => s + (l.amount ?? 0), 0), extra = bill.charges.reduce((s, c) => s + c.value, 0);
  const labelled = findTotal(pages.at(-1)!.boxes);
  const agrees = (v: number | null) => v != null && lines.length > 0 && lines.every((l) => l.amount != null) && Math.abs(items + extra - v) <= 1.01;
  const total = agrees(bill.total) ? bill.total : labelled ?? bill.total;
  return {
    vendor: bill.vendor || guessVendor(pages[0].boxes, ["Archezign", ...siteNames]), knownVendor: !!bill.vendorId,
    gstin: findGstin(boxes), billNo: bill.billNo, date: bill.date && bill.date <= today ? bill.date : "", total: total && round2(total),
    lines, charges: bill.charges.map(({ label, value }) => ({ label, value })), addsUp: agrees(total),
  };
}
