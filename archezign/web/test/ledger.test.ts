import test from "node:test";
import assert from "node:assert/strict";
import { duplicatesOf, entriesOf, inWords, sumOf, totals, withBalance, type Data } from "../src/ledger.ts";

const made = { created_by: "u", created_at: "2026-12-01T00:00:00Z", cancelled_at: null, cancel_reason: null };
const bill = (id: string, site_id: string, vendor_id: string, date: string, rupees: number, more = {}) => ({ ...made, id, site_id, vendor_id, bill_no: id, bill_date: date, total_p: rupees * 100, lines: [], note: "", photos: [], ...more });
const pay = (id: string, site_id: string | null, vendor_id: string | null, date: string, rupees: number, more = {}) =>
  ({ ...made, id, fy: "2026-27", no: 1, voucher_date: date, site_id, vendor_id, bill_id: null, paid_to: "x", purpose: "", mode: "cash" as const, amount_p: rupees * 100, photos: [], ...more });
const d: Data = {
  members: [], sites: [{ id: "A", name: "A", active: true }, { id: "B", name: "B", active: true }],
  vendors: [{ id: "T", name: "Tiles", phone: "", gstin: "", opening_p: 100000 }, { id: "P", name: "Ply", phone: "", gstin: "", opening_p: 0 }],
  bills: [bill("101", "A", "T", "2026-12-01", 5000), bill("102", "B", "T", "2026-12-02", 3000), bill("103", "A", "P", "2026-12-03", 700), bill("104", "A", "T", "2026-12-03", 999, { cancelled_at: "x" })],
  vouchers: [pay("v1", "A", "T", "2026-12-04", 2000), pay("v2", "A", null, "2026-12-05", 400), pay("v3", null, "T", "2026-12-06", 1000)],
};
const rows = entriesOf(d);

test("one bill shows in its site and in its vendor across sites", () => {
  assert.deepEqual(totals(rows.filter((r) => r.site === "A")), { cost: 610000, paid: 240000, due: 370000 });
  assert.deepEqual(totals(rows.filter((r) => r.vendor === "T"), 100000), { cost: 800000, paid: 300000, due: 600000 });
});
test("sites and vendors agree on what is owed", () => {
  const due = (k: "site" | "vendor", ids: (string | null)[]) => ids.reduce((s, id) => s + totals(rows.filter((r) => r[k] === id)).due, 0);
  assert.equal(due("site", ["A", "B", null]), due("vendor", ["T", "P", null]));
});
test("running balance ends at the balance owed, and skips cancelled rows", () => {
  const led = withBalance(rows.filter((r) => r.vendor === "T"), 100000);
  assert.equal(led[0].balance, 600000);
  assert.equal(led.find((r) => r.id === "104")!.balance, led.find((r) => r.id === "102")!.balance);
});
const line = (amount: number) => ({ name: "x", qty: 1, unit: "", rate: amount, amount });
const fresh = { id: "new", vendor: " TILES", bill_no: "No. 101", bill_date: "2026-01-01", total_p: 1, lines: [], marks: [] as string[] };
const twins = (more: object, data = d, waiting = [] as Parameters<typeof duplicatesOf>[3]) => duplicatesOf(data, { ...fresh, ...more }, (a, b) => a === b, waiting).map((x) => x.id);
test("spots the same bill entered twice", () => {
  assert.deepEqual(twins({ bill_no: "0101" }), ["101"]);
  assert.deepEqual(twins({ bill_no: "", bill_date: "2026-12-02", total_p: 300000 }), ["102"]);
  assert.deepEqual(twins({ bill_no: "104" }), [], "a cancelled bill can be entered again");
  assert.deepEqual(twins({ id: "101", bill_no: "101" }), [], "a bill is not its own twin");
});
test("spots it when the vendor's name was read differently", () => {
  assert.deepEqual(twins({ vendor: "Tlles", bill_no: "101", total_p: 500000 }), ["101"]);
  assert.deepEqual(twins({ vendor: "Other shop", bill_no: "101", total_p: 1200 }), [], "two shops may both have a bill 101");
  const e = { ...d, bills: [bill("9", "A", "T", "2026-12-05", 900, { lines: [line(400), line(500)] })] };
  const same = { vendor: "Tlles", bill_no: "", bill_date: "2026-12-05", total_p: 90000 };
  assert.deepEqual(twins({ ...same, lines: [line(500), line(400)] }, e), ["9"]);
  assert.deepEqual(twins({ ...same, lines: [line(300), line(600)] }, e), []);
  assert.deepEqual(twins({ ...same, lines: [line(900)] }, e), [], "a round amount on one day is not enough");
});
test("spots the same picture", () => {
  const e = { ...d, bills: [bill("7", "A", "T", "2026-12-05", 900, { marks: ["m"] })] };
  const other = { vendor: "Someone", bill_no: "", total_p: 0, marks: ["m"] };
  assert.deepEqual(twins(other, e), ["7"]);
  assert.deepEqual(twins({ ...other, marks: ["n"] }, e), []);
  assert.deepEqual(twins({ ...other, bill_no: "8", total_p: 5000 }, e), [], "alike as pictures, but number and amount both differ");
});
test("spots a bill still waiting for signal, once", () => {
  const w = { ...fresh, id: "w", vendor_name: "New shop", bill_no: "55", site_id: "A" };
  assert.deepEqual(twins({ vendor: "new shop", bill_no: "55" }, d, [w]), ["w"]);
  assert.deepEqual(twins({ bill_no: "101" }, d, [{ ...w, id: "101", vendor_name: "Tiles", bill_no: "101" }]), ["101"]);
});
test("amounts in words", () => {
  assert.equal(inWords(12345050), "One Lakh Twenty Three Thousand Four Hundred Fifty Rupees and Fifty Paise Only");
  assert.equal(inWords(100), "One Rupee Only");
  assert.equal(inWords(1000000000), "One Crore Rupees Only");
});

test("a total keeps what is owed apart from what was paid without a bill", () => {
  assert.deepEqual(sumOf([{ cost: 100, paid: 40, due: 60 }, { cost: 0, paid: 25, due: -25 }, { cost: 5, paid: 5, due: 0 }]), { cost: 105, paid: 70, due: 60, extra: 25 });
});
