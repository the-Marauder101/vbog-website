// The Petpooja day report: read from a real .xlsx (made-up sales) and from rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const src = readFileSync(new URL("../src/petpooja.ts", import.meta.url), "utf8");
const { readXlsx, readDayReport } = await import(`data:text/javascript,${encodeURIComponent(ts.transpile(src, { target: "ES2022", module: "ESNext" }))}`);
const f = readFileSync(new URL("../../tests/e2e/day-report.xlsx", import.meta.url));
const rows = await readXlsx(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength));
test("reads the day, every line and no subtotals", () => {
  const r = readDayReport(rows);
  assert.equal(r.from, r.to); assert.equal(r.lines.length, 7);
  assert.deepEqual(r.lines[0], { outlet: "E2E Court", category: "Juice-JW", item: "E2E Shake & Cream", qty: 2, amount: 200, discount: 0, tax: 10, total: 210 });
});
test("refuses a file that does not add up", () => assert.throws(() => readDayReport(rows.map((r) => (r[0] === "Total" ? [...r.slice(0, 8), "1"] : r))), /do not add up/));
test("refuses another report", () => assert.throws(() => readDayReport([["Date", "Bill"], ["2026-12-30", "1"]]), /another report/));
