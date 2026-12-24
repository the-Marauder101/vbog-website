import test from "node:test";
import assert from "node:assert/strict";
import { check, joinPages, matchItem, parseBill, toDate, toNumber, wordsToNumber } from "../src/reader/parse.js";
import { toExtract } from "../src/reader/extract.js";

// Made-up vendor and figures. No client data is needed to run these.
const catalog = {
  vendors: [
    { id: "veg", name: "Green Farm", marks: ["GREEN FARM"], billNo: "\\d{5}", items: [{ name: "Onion", last: 60, rates: [60] }, { name: "Potato", last: 36, rates: [36] }, { name: "Salt biscuit", last: 50, rates: [50] }] },
    { id: "hand", name: "Hand Bakery", marks: ["HAND BAKERY"], billNo: "\\d{4}", handwritten: true, items: [{ name: "Veg puff", last: 14, rates: [14] }, { name: "Brownie", last: 35, rates: [35] }] },
  ],
};
const today = "2026-11-20";

/** Text boxes like the reader's, laid out on a grid and tilted by `tilt` pixels per pixel. */
function page(rows, tilt = 0) {
  return rows.flatMap(([y, ...cells]) => cells.map(([x, text]) => {
    const w = text.length * 10, at = (px, py) => [px, py + px * tilt];
    return { text, score: 0.99, poly: [at(x, y), at(x + w, y), at(x + w, y + 20), at(x, y + 20)] };
  }));
}
const bill = ({ qty = "2.00", total = "192.00", extra = [], name = "Onion" } = {}) => [
  [0, [300, "GREEN FARM"]],
  [40, [600, "Invoice No : 12345"]], [70, [600, "Date : 18-Nov-2026"]],
  [120, [0, "S.No"], [80, "Particulars"], [400, "Qty"], [520, "Rate"], [640, "Amount"]],
  [160, [0, "1"], [80, name], [400, qty], [520, "60.00"], [640, "120.00"]],
  [200, [0, "2"], [80, "POTATO"], [400, "2.00"], [520, "36.00"], [640, "72.00"]],
  [400, [80, "Total"], [640, total]],
  ...extra,
];
const read = (rows, tilt) => parseBill(page(rows, tilt), catalog, { today });

test("reads a clean bill", () => {
  const b = read(bill());
  assert.equal(b.ok, true, JSON.stringify(b.issues));
  assert.deepEqual([b.vendor, b.billNo, b.date, b.total], ["Green Farm", "12345", "2026-11-18", 192]);
  assert.deepEqual(b.lines.map((l) => [l.item, l.qty, l.rate, l.amount]), [["Onion", 2, 60, 120], ["Potato", 2, 36, 72]]);
});
test("reads a tilted photo the same way", () => {
  for (const tilt of [-0.06, 0.06]) {
    const b = read(bill(), tilt);
    assert.deepEqual(b.lines.map((l) => [l.item, l.qty, l.amount]), [["Onion", 2, 120], ["Potato", 2, 72]]);
    assert.equal(b.ok, true, JSON.stringify(b.issues));
  }
});
test("flags a misread quantity and a wrong total", () => {
  assert.equal(read(bill({ qty: "3.00" })).issues[0].field, "amount");
  assert.ok(read(bill({ total: "182.00" })).issues.some((i) => i.field === "total"));
});
test("flags a total in words that disagrees", () => {
  const b = read(bill({ extra: [[430, [80, "Rupees One Hundred Eighty Two only"]]] }));
  assert.ok(b.issues.some((i) => /words/.test(i.message)));
});
test("a quantity hidden by a pen mark is worked out but still flagged", () => {
  const b = read(bill({ qty: "#" }));
  assert.equal(b.lines[0].qty, 2);
  assert.ok(b.issues.some((i) => i.field === "qty" && i.level === "fix"));
});
test("the total is what is payable, not the subtotal, even if rounding is misread", () => {
  const extra = [[430, [400, "CGST 2.5% :"], [640, "4.80"]], [460, [400, "SGST 2.5% :"], [640, "4.80"]], [490, [400, "Rounding :"], [640, "04"]], [530, [80, "Amount : 202.00"]]];
  const b = read(bill({ extra }));
  assert.equal(b.total, 202);
  assert.equal(b.ok, true, JSON.stringify(b.issues));
});
test("a printed name close to another item is not swapped for it", () => {
  const b = read(bill({ name: "Sweet biscuits" }));
  assert.equal(b.lines[0].item, "Sweet biscuits");
  assert.ok(b.issues.some((i) => i.field === "item" && i.level === "fix"));
});
test("handwriting snaps to known items with help from the price", () => {
  assert.equal(matchItem("veg pust", 14, catalog.vendors[1]).item.name, "Veg puff");
});
test("two pages make one bill", () => {
  const one = read(bill().filter(([y]) => y < 200)), two = read(bill().filter(([y]) => y !== 160 && y !== 40 && y !== 70));
  const b = joinPages([one, two], catalog, { today });
  assert.equal(b.ok, true, JSON.stringify(b.issues));
  assert.deepEqual([b.lines.length, b.billNo, b.total], [2, "12345", 192]);
});
test("a bill saved before is caught", () => {
  const b = { ...read(bill()), id: "b" };
  check(b, catalog, { today, saved: [{ ...b, id: "a" }] });
  assert.ok(b.issues.some((i) => /already saved/.test(i.message)));
});
test("numbers, words and dates", () => {
  assert.equal(toNumber("₹ 1,860.00"), 1860);
  assert.equal(toNumber(".500"), 0.5);
  assert.equal(toNumber("Total"), null);
  assert.equal(wordsToNumber("Two Thousand Twenty Eight Rupees and Fifty Paise only"), 2028.5);
  assert.equal(wordsToNumber("Two Thousnd only"), null);
  assert.equal(toDate("25-Od-2026"), "2026-10-25");
  assert.equal(toDate("31/02/2026"), null);
});
test("the vendor picked at the door wins over the one read", () => {
  assert.equal(parseBill(page(bill()), catalog, { today, vendorId: "hand" }).vendor, "Hand Bakery");
});
test("the saved reading: missing unit from the price, known buyer, GST inside a line, what was unsure", () => {
  const cat = { buyers: ["Main Street Shop"], vendors: [{ id: "milk", name: "Milk Co", marks: [], items: [{ name: "Milk 3 L", units: [{ unit: "l", rate: 70 }, { unit: "3l pkt", rate: 210 }] }] }] };
  const line = { item: "Milk 3 L", readAs: "MILK 3L", unit: "", qty: 22, rate: 210, amount: 4620, derived: {} };
  const read = { vendorId: "milk", vendor: "Milk Co", billNo: "7", date: "", buyer: "Main Stret Shcp", total: 5000, handwritten: false,
    lines: [line, { ...line, item: "Tea", unit: "kg", qty: 2, rate: 100, amount: 210 }],
    charges: [{ label: "CGST 2.5%", value: 10 }, { label: "Delivery Charge", value: 200 }, { label: "Round Off", value: -0.4, rounding: true }],
    issues: [{ field: "item", message: "New item", line: 1, level: "fix" }] };
  const x = toExtract(read, cat, today);
  assert.deepEqual([x.billed_to, x.bill_date, x.tax_total, x.delivery_charge, x.round_off], ["Main Street Shop", today, 10, 200, -0.4]);
  assert.deepEqual(x.lines.map((l) => [l.unit, l.gst_pct, l.unsure]), [["3l pkt", 0, false], ["kg", 5, true]]);
  const other = toExtract({ ...read, buyer: "Somebody Else" }, cat, today);
  assert.equal(other.billed_to, null);
  assert.ok(other.issues.some((i) => i.field === "buyer" && i.level === "note"));
});
