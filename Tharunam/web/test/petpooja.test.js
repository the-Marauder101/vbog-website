// The Petpooja day report: read from a real .xlsx (made-up sales) and from rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const src = readFileSync(new URL("../src/petpooja.ts", import.meta.url), "utf8");
const { readXlsx, readDayReport, readPayReport, readBills } = await import(`data:text/javascript,${encodeURIComponent(ts.transpile(src, { target: "ES2022", module: "ESNext" }))}`);
const f = readFileSync(new URL("../../tests/e2e/day-report.xlsx", import.meta.url));
const rows = await readXlsx(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength));
test("reads the day, every line and no subtotals", () => {
  const r = readDayReport(rows);
  assert.equal(r.from, r.to); assert.equal(r.lines.length, 7);
  assert.deepEqual(r.lines[0], { outlet: "E2E Court", category: "Juice-JW", item: "E2E Shake & Cream", qty: 2, amount: 200, discount: 0, tax: 10, total: 210 });
});
test("refuses a file that does not add up", () => assert.throws(() => readDayReport(rows.map((r) => (r[0] === "Total" ? [...r.slice(0, 8), "1"] : r))), /do not add up/));
test("refuses another report", () => assert.throws(() => readDayReport([["Date", "Bill"], ["2026-12-30", "1"]]), /another report/));
const timed = (w) => readDayReport(rows.map((r, i) => (i ? r : ["Date:", w])));
test("with time: 5 am to 5 am is the day it starts on", () => {
  const r = timed("2026-11-20 05:00:00 to 2026-11-21 05:00:00"); assert.deepEqual([r.from, r.to, r.timed], ["2026-11-20", "2026-11-20", true]);
});
test("with time: midnight to midnight is one day, and is told apart", () => {
  const r = timed("2026-11-20 00:00:00 to 2026-11-21 00:00:00"); assert.deepEqual([r.from, r.to, r.timed], ["2026-11-20", "2026-11-20", false]);
});
test("with time: two days stay two days; 2 am still belongs to the night before", () => {
  const two = timed("2026-11-20 05:00:00 to 2026-11-22 05:00:00"); assert.notEqual(two.from, two.to);
  assert.equal(timed("2026-11-21 02:00:00 to 2026-11-21 04:00:00").from, "2026-11-20");
});
const H = ["Restaurants", "Date", "Invoice Nos.", "Total no. of bills", "My Amount", "Total Discount", "Total Tax", "Total Sales", "Not Paid", "Cash", "Card", "Due Payment", "Other", "Wallet", "UPI", "Online"];
const days = [["Date:", "2026-11-19 to 2026-11-20"], ["Name:", "All Restaurant Report: Day Wise"], [], H, ["Total", "", "", "6", "600", "0", "30", "630", "10", "200", "100", "0", "0", "20", "300", "0"], ["Min.", "", "", "1"],
  ["A", "2026-11-19", "1-2", "2", "200", "0", "10", "210", "10", "100", "0", "0", "0", "0", "100", "0"], ["", "2026-11-20", "3-4", "2", "200", "0", "10", "210", "0", "0", "100", "0", "0", "10", "100", "0"], ["Sub Total", "", "", "4", "400"],
  ["B", "46346", "1-2", "2", "200", "0", "10", "210", "0", "100", "0", "0", "0", "10", "100", "0"]];
test("day wise: every outlet and day, wallet with UPI, unpaid as other, and a date turned into a number", () => {
  const p = readPayReport(days);
  assert.deepEqual(p.map((x) => [x.outlet, x.date, x.cash, x.card, x.upi, x.other]), [["A", "2026-11-19", 100, 0, 100, 10], ["A", "2026-11-20", 0, 100, 110, 0], ["B", "2026-11-20", 100, 0, 110, 0]]);
});
test("day wise: refused when it does not add up; the item report is not one", () => {
  assert.throws(() => readPayReport(days.slice(0, -1)), /do not add up/); assert.equal(readPayReport(rows), null);
});

const BH = ["restaurant_name", "invoice_no", "date", "payment_type", "status", "area", "customer_name", "customer_phone", "my_amount", "total_tax", "discount", "round_off", "total", "item_name", "category_name", "item_price", "item_quantity", "item_total"];
const bl = (o, n, at, pay, st, my, tax, disc, tot, item, cat, qty, amt, area = "") => [o, n, at, pay, st, area, "A Customer", "9000000000", my, tax, disc, "0", tot, item, cat, "1", qty, amt];
const bills = [BH,
  bl("Court", "1", "2026-11-20 02:00:00", "Cash", "Success", "100", "5", "0", "105", "Early", "C", "1", "100"),
  bl("Court", "2", "2026-11-20 09:00:00", "Cash", "Success", "300", "15", "30", "285", "Juice", "J-JW", "2", "200"), bl("Court", "2", "2026-11-20 09:00:00", "Cash", "Success", "300", "15", "30", "285", "Tea", "T", "1", "100"),
  bl("Court", "3", "2026-11-21 01:30:00", "UPI [Pinelabs EDC]", "Success", "100", "5", "0", "105", "Juice", "J-JW", "1", "100"),
  bl("Court", "4", "2026-11-20 10:00:00", "Cash", "Cancelled", "100", "5", "0", "105", "Juice", "J-JW", "1", "100"),
  bl("Court", "5", "2026-11-20 11:00:00", "Cash", "Complimentary", "100", "5", "0", "105", "Tea", "T", "1", "100"),
  bl("Momos", "2", "46347.5", "Part Payment", "Success", "100", "5", "0", "105", "Momo", "M", "1", "100"),
  bl("Momos", "3", "2026-11-21 12:00:00", "Online", "Success", "100", "5", "0", "105", "Momo", "M", "1", "100", "Swiggy")];
test("bills: cut at 5 am, cancelled left out, free food counted without money, the last day marked as not complete", () => {
  const r = readBills(bills);
  assert.deepEqual(r.days.map((d) => [d.date, d.pay.map((p) => [p.outlet, p.bills, p.total, p.cash, p.upi, p.online, p.other, p.partial])]),
    [["2026-11-20", [["Court", 3, 390, 285, 105, 0, 0, false]]], ["2026-11-21", [["Momos", 2, 210, 0, 0, 105, 105, true]]]]);
  const [juice, tea] = ["Juice", "Tea"].map((n) => r.days[0].lines.find((l) => l.item === n));
  assert.deepEqual([juice.qty, juice.amount, Math.round(juice.total * 100), tea.qty, Math.round(tea.total * 100)], [3, 300, 29500, 2, 9500]);
  assert.deepEqual([r.partial, r.cancelled, r.odd], [true, 1, 0]);
});
test("bills: no customer detail is in what goes to the app; another report is not one", () => {
  assert.doesNotMatch(JSON.stringify(readBills(bills)), /Customer|9000000000/); assert.equal(readBills(rows), null); assert.equal(readBills(days), null);
});
