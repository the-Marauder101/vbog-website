import test from "node:test";
import assert from "node:assert/strict";
import { clientOf, planOf, processFor, progressOf, setUp, todosOf, unmatchedOf, type All, type Process } from "../src/plan.ts";

const process: Process = {
  steps: [["A", "Order", 2, false], ["A", "Drawings", 3, false], ["B", "Civil", 10, true], ["B", "Paint", 5, true]].map(([phase, name, days, onsite]) => ({ phase, name, owner: "x", days, onsite })) as Process["steps"],
  stages: [{ name: "Booking", percent: 10, step: 1 }, { name: "Civil", percent: 50, step: 3 }, { name: "End", percent: 30, step: 4 }, { name: "Retention", percent: 5, step: 4, held: true }],
};
let n = 0; const id = () => `i${++n}`;
const world = (at: number, today: string): All => ({ sites: [{ id: "S", name: "S", active: true }], vendors: [], bills: [], vouchers: [], members: [], jobs: [{ site_id: "S", client: "c", phone: "", address: "", kind: "turnkey", start_on: "2026-12-01", finish_on: null }],
  contracts: [{ site_id: "S", value_p: 100000 }], receipts: [], reports: [], docs: [], tasks: [], crew: [], process, ...setUp(process, "S", "2026-12-01", at, today, id) });
const pay = (amount_p: number) => ({ id: id(), site_id: "S", received_on: "2026-12-02", amount_p, mode: "upi" as const, ref: "", photos: [], created_by: "u", created_at: "", cancelled_at: null, cancel_reason: null });

test("steps follow one another; one alongside starts with the step before", () => {
  const { steps } = world(0, "2026-12-01");
  assert.deepEqual([...planOf("2026-12-01", steps).values()].map((p) => p.from), ["2026-12-01", "2026-12-03", "2026-12-06", "2026-12-16"]);
  steps[3].alongside = true;
  assert.deepEqual([...planOf("2026-12-01", steps).values()].at(-1), { from: "2026-12-06", to: "2026-12-10" });
  steps[1].skipped = true;
  assert.equal(planOf("2026-12-01", steps).get(steps[2].id)!.from, "2026-12-03");
});
test("on time is 0 days late; a step that overruns pushes the finish out", () => {
  assert.equal(progressOf(world(2, "2026-12-10"), "S", "2026-12-10")!.late, 0);
  const p = progressOf(world(2, "2026-12-10"), "S", "2026-12-20")!;           // civil was planned to 15 Dec
  assert.equal(p.late, 5); assert.equal(p.expectEnd, "2026-12-25"); assert.equal(p.planEnd, "2026-12-20");
});
test("a finished step is due only once signed off; receipts fill the oldest first; the missing percent shows", () => {
  const d = world(2, "2026-12-10"), civil = d.steps[2];
  assert.equal(clientOf(d, "S", "2026-12-10").toCollect, 10000);
  assert.equal(clientOf(d, "S", "2026-12-10").unplanned, 5000);
  civil.done_on = "2026-12-14";
  assert.equal(clientOf(d, "S", "2026-12-14").toCollect, 10000);
  assert.ok(todosOf(d, "2026-12-14").some((t) => t.kind === "sign"));
  civil.signed_on = "2026-12-15"; d.receipts.push(pay(30000));
  const c = clientOf(d, "S", "2026-12-15");
  assert.deepEqual(c.rows.map((r) => r.got), [10000, 20000, 0, 0]); assert.equal(c.toCollect, 30000);
  d.receipts.push(pay(40000)); assert.equal(clientOf(d, "S", "2026-12-15").ahead, 10000);
});
test("money held back is due only on its release date, and never before handover", () => {
  const d = world(4, "2026-12-20"), held = d.stages[3];
  assert.equal(clientOf(d, "S", "2026-12-25").dueSoFar, 90000); assert.equal(clientOf(d, "S", "2026-12-25").held, 5000);
  assert.ok(todosOf(d, "2026-12-25").some((t) => t.what.startsWith("Set the date")));
  held.release_on = "2027-03-20";
  assert.equal(clientOf(d, "S", "2027-03-19").dueSoFar, 90000); assert.equal(clientOf(d, "S", "2027-03-20").dueSoFar, 95000);
});
test("payments fill the oldest vendor bill; a paid bill is not used for another", () => {
  const d = world(0, "2026-12-01"), made = { created_by: "u", created_at: "", cancelled_at: null, cancel_reason: null };
  d.vendors.push({ id: "V", name: "V", phone: "", gstin: "", opening_p: 100 });
  const bill = (id: string, bill_date: string, total_p: number) => d.bills.push({ ...made, id, site_id: "S", vendor_id: "V", bill_no: id, bill_date, total_p, lines: [], note: "", photos: [] });
  const v = (id: string, amount_p: number, bill_id: string | null) => d.vouchers.push({ ...made, id, fy: "", no: 1, voucher_date: "2026-12-05", site_id: "S", vendor_id: "V", bill_id, paid_to: "V", purpose: "", mode: "cash", amount_p, photos: [] });
  bill("1", "2026-12-01", 500); bill("2", "2026-12-02", 300); bill("3", "2026-12-03", 200); v("a", 300, "2"); v("b", 400, null);
  assert.deepEqual(unmatchedOf(d).unpaid.map((u) => [u.bill.id, u.left]), [["1", 200], ["3", 200]]);
  v("c", 900, null); assert.equal(unmatchedOf(d).advance[0].amount, 500); assert.equal(unmatchedOf(d).unpaid.length, 0);
});
test("a stage is not due while an earlier step of its phase is open", () => {
  const d = world(2, "2026-12-10"); d.steps[3].started_on = d.steps[3].done_on = d.steps[3].signed_on = "2026-12-12";
  assert.equal(clientOf(d, "S", "2026-12-12").rows[2].due_on, null); assert.equal(clientOf(d, "S", "2026-12-12").rows[2].open, 1);
  d.steps[2].done_on = "2026-12-14"; assert.equal(clientOf(d, "S", "2026-12-14").rows[2].due_on, "2026-12-14");
});
test("design only keeps the first phase and shares its payments over the whole fee", () => {
  const d = processFor({ ...process, stages: [{ name: "a", percent: 5, step: 1 }, { name: "b", percent: 5, step: 2 }, { name: "c", percent: 90, step: 4 }] }, "design");
  assert.deepEqual([d.steps.length, ...d.stages.map((s) => s.percent)], [2, 50, 50]);
});
