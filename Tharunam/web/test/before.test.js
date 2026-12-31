// The days the dashboard compares with. The function is cut out of lib.ts and run as it is.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const src = readFileSync(new URL("../src/lib.ts", import.meta.url), "utf8");
const cut = (name) => { const i = src.indexOf(`export function ${name}(`); return src.slice(i, src.indexOf("\n}", i) + 2); };
const code = `${cut("iso")}\n${cut("addDays")}\n${src.match(/export const monthStart = .*;/)[0]}\n${cut("before")}`;
const { before } = await import(`data:text/javascript,${encodeURIComponent(ts.transpile(code, { target: "ES2022", module: "ESNext" }))}`);
test("one day is compared with the same weekday last week", () => assert.deepEqual(before("2026-12-30", "2026-12-30"), { from: "2026-12-23", to: "2026-12-23" }));
test("a week with the week before", () => assert.deepEqual(before("2026-12-24", "2026-12-30", "week"), { from: "2026-12-17", to: "2026-12-23" }));
test("a month so far with the same days last month", () => assert.deepEqual(before("2026-12-01", "2026-12-15", "month"), { from: "2026-11-01", to: "2026-11-15" }));
test("a longer month stops at the last month's end", () => assert.deepEqual(before("2026-12-01", "2026-12-31", "month"), { from: "2026-11-01", to: "2026-11-30" }));
