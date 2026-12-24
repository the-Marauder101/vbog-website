// The reading in the shape apply_extract() saves. Amounts in rupees.
import { likeness } from "./parse.js";

const TAX = /cgst|sgst|igst|gst/i, EXTRA = /delivery|gas|packing|freight/i;
const total = (list) => Math.round(list.reduce((s, c) => s + c.value, 0) * 100) / 100;

/** GST already inside a line's amount (5, 12, 18 or 40), else 0. */
function gstInside({ qty, rate, amount }) {
  if (!qty || !rate || !amount) return 0;
  return [5, 12, 18, 40].find((p) => Math.abs(qty * rate * (1 + p / 100) - amount) <= Math.max(0.06, amount * 0.0006)) ?? 0;
}

/** Many bills print no unit. Take the one this vendor's item had at about this price, so stock counts right. */
function usualUnit(line, vendor) {
  const units = vendor?.items.find((i) => i.name === line.item)?.units ?? [];
  if (!line.rate) return units[0]?.unit ?? null;
  const off = (u) => Math.abs(u.rate / line.rate - 1);
  const best = units.filter((u) => u.rate && off(u) <= 0.25).sort((a, b) => off(a) - off(b))[0];
  return best?.unit ?? null;
}

/** "mcH Kathipora" -> "MCH Kathipara". Null if it is like none of our names. */
function knownBuyer(text, names = []) {
  const best = names.map((name) => ({ name, like: likeness(text, name) })).sort((a, b) => b.like - a.like)[0];
  return best?.like >= 0.7 ? best.name : null;
}

/**
 * @param {import("./parse").ReadBill} bill
 * @param {import("./parse").Catalog} catalog
 * @param {string} today  used when the date could not be read; the bill is flagged for it
 */
export function toExtract(bill, catalog, today) {
  const vendor = catalog.vendors.find((v) => v.id === bill.vendorId);
  // A shop name in a hurried hand is often misread, so a name we do not know is a note for the office, not a flag on every bill.
  const buyer = bill.buyer ? knownBuyer(bill.buyer, catalog.buyers) : null;
  const issues = bill.buyer && !buyer ? [...bill.issues, { field: "buyer", message: `Billed to reads "${bill.buyer}"`, level: "note" }] : bill.issues;
  const tax = bill.charges.filter((c) => TAX.test(c.label));
  const extra = bill.charges.filter((c) => !TAX.test(c.label) && EXTRA.test(c.label));
  const rest = bill.charges.filter((c) => !tax.includes(c) && !extra.includes(c));   // round-off and discounts
  return {
    vendor: bill.vendor || null, billed_to: buyer, bill_no: bill.billNo || null, bill_date: bill.date || today, mode: "unknown",
    printed_total: bill.total, tax_total: total(tax), delivery_charge: total(extra), round_off: total(rest), closing_balance: null,
    lines: bill.lines.map((l, i) => ({
      item: l.item || l.readAs || "?", read_as: l.readAs, unit: l.unit || usualUnit(l, vendor), qty: l.qty, rate: l.rate, amount: l.amount,
      gst_pct: gstInside(l), hand_mark: null, unsure: bill.issues.some((x) => x.line === i && x.level === "fix"),
    })),
    handwritten: bill.handwritten, issues, model: "on-device PP-OCRv6 small",
  };
}
