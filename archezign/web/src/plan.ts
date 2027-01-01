// The site rules, in one place: the plan against what happened, what the client owes, and what does not match.
//   A step's planned dates are worked out from the start date and the days, never stored, so they cannot disagree.
//   A client payment falls due once its step, and every step before it in that phase, is finished AND the office has signed its step off.
//   Money the client holds back (held) falls due on its release date, which is set by hand. Until then it is not overdue.
//   Money received fills the oldest due payment first.
import { entriesOf, totals, type Bill, type Data, type Mode, type Vendor } from "./ledger.ts";

export type Kind = "turnkey" | "design";
export type Job = { site_id: string; client: string; phone: string; address: string; kind: Kind; start_on: string; finish_on: string | null };
export type Contract = { site_id: string; value_p: number };
/** onsite: done by people at the site, so a daily report is expected while it runs. alongside: starts together with the step before it. */
export type Step = { id: string; site_id: string; no: number; phase: string; name: string; owner: string; days: number; onsite: boolean; alongside: boolean; skipped: boolean;
  started_on: string | null; done_on: string | null; signed_on: string | null };
/** percent of the contract, or a fixed amount for extra work, which counts only once the client has agreed to it. */
export type Stage = { id: string; site_id: string; no: number; name: string; percent: number | null; amount_p: number | null; step_id: string | null; held: boolean; release_on: string | null; agreed: boolean };
type Made = { created_by: string; created_at: string; cancelled_at: string | null; cancel_reason: string | null };
export type Receipt = Made & { id: string; site_id: string; received_on: string; amount_p: number; mode: Mode; ref: string; photos: string[] };
export type Move = { step_id: string; to: State };
export type Report = { id: string; site_id: string; report_date: string; note: string; stuck: string; crew: number | null; photos: string[]; moves: Move[]; created_by: string; created_at: string };
export type Doc = { id: string; site_id: string; kind: "photo" | "drawing"; title: string; path: string; created_by: string; created_at: string };
export type TaskKind = "material" | "labour" | "snag";
export type Task = { id: string; site_id: string; kind: TaskKind; what: string; qty: number | null; unit: string; who: string; need_by: string | null; photos: string[]; state: "open" | "approved" | "refused" | "done" | "closed"; done_on: string | null; note: string; bill_id: string | null; created_by: string; created_at: string };
export const stateWords = (t: Task) => t.state === "refused" ? "Turned down" : t.kind === "material" ? { open: "Asked for", approved: "Approved, on the way", done: "Delivered", closed: "" }[t.state] : t.kind === "labour" ? (t.state === "open" ? "Waiting for approval" : "Approved") : { open: "Open", done: "Fixed, to be checked", closed: "Closed", approved: "" }[t.state];
/** Still needs somebody to do something. */
export const waits = (t: Task) => t.state === "open" || (t.kind === "material" && t.state === "approved") || (t.kind === "snag" && t.state === "done");
export type Process = { steps: { phase: string; name: string; owner: string; days: number; onsite: boolean }[]; stages: { name: string; percent: number; step: number; held?: boolean }[] };
export type Work = { jobs: Job[]; contracts: Contract[]; steps: Step[]; stages: Stage[]; receipts: Receipt[]; reports: Report[]; docs: Doc[]; tasks: Task[]; crew: { site_id: string; member_id: string }[]; process: Process };
export type All = Data & Work;
export type State = "todo" | "doing" | "done";

export const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const later = (a: string, b: string) => (a > b ? a : b);
export const stateOf = (s: Pick<Step, "started_on" | "done_on">): State => (s.done_on ? "done" : s.started_on ? "doing" : "todo");

/** The planned first and last day of each step, one after another unless a step runs alongside the one before. */
export function planOf(start: string, steps: Step[]): Map<string, { from: string; to: string }> {
  const out = new Map<string, { from: string; to: string }>();
  let from = start, end = addDays(start, -1);
  for (const s of steps) if (!s.skipped) {
    if (!s.alongside) from = addDays(end, 1);
    const to = addDays(from, Math.max(1, s.days) - 1);
    out.set(s.id, { from, to }); end = later(end, to);
  }
  return out;
}

export type Progress = { steps: Step[]; plan: Map<string, { from: string; to: string }>; done: number; shouldBe: number; planEnd: string; expectEnd: string; late: number; finished: boolean; now: Step[]; next: Step | null };
export function progressOf(d: Work, siteId: string, today: string): Progress | null {
  const job = d.jobs.find((j) => j.site_id === siteId), steps = d.steps.filter((s) => s.site_id === siteId && !s.skipped).sort((a, b) => a.no - b.no);
  if (!job || !steps.length) return null;
  const plan = planOf(job.start_on, steps), all = steps.reduce((n, s) => n + s.days, 0);
  const share = (f: (s: Step) => number) => (all ? steps.reduce((n, s) => n + s.days * f(s), 0) / all : 0);
  const part = (from: string, days: number) => Math.min(1, Math.max(0, (daysBetween(from, today) + 1) / Math.max(1, days)));
  // what is left, run in the planned order from what really happened
  let from = job.start_on, end = addDays(job.start_on, -1);
  for (const s of steps) {
    if (!s.alongside) from = addDays(end, 1);
    const to = s.done_on ?? (s.started_on ? later(addDays(s.started_on, Math.max(1, s.days) - 1), today) : addDays(later(from, today), Math.max(1, s.days) - 1));
    end = later(end, to);
  }
  const planEnd = [...plan.values()].reduce((m, p) => later(m, p.to), job.start_on), finished = steps.every((s) => s.done_on);
  return { steps, plan, planEnd, expectEnd: end, late: daysBetween(planEnd, end), finished,
    done: share((s) => (s.done_on ? 1 : s.started_on ? Math.min(0.9, part(s.started_on, s.days)) : 0)), shouldBe: share((s) => part(plan.get(s.id)!.from, s.days)),
    now: steps.filter((s) => stateOf(s) === "doing"), next: steps.find((s) => stateOf(s) === "todo") ?? null };
}

export type StageRow = Stage & { amount: number; got: number; due_on: string | null; step: Step | null; expected: string | null; open: number };
export type Client = { value: number; rows: StageRow[]; dueSoFar: number; received: number; toCollect: number; ahead: number; held: number; unplanned: number };
export function clientOf(d: Work, siteId: string, today: string): Client {
  const value = d.contracts.find((c) => c.site_id === siteId)?.value_p ?? 0, plan = progressOf(d, siteId, today)?.plan;
  const rows = d.stages.filter((s) => s.site_id === siteId).sort((a, b) => a.no - b.no).map((s): StageRow => {
    const step = d.steps.find((x) => x.id === s.step_id) ?? null, p = step && plan?.get(step.id);
    const before = step ? d.steps.filter((x) => x.site_id === siteId && x.phase === step.phase && x.no < step.no && !x.skipped) : [], open = before.filter((x) => !x.done_on).length;
    const ready = step?.signed_on && !open ? before.reduce((m, x) => later(m, x.done_on!), step.signed_on) : null;
    return { ...s, step, open, got: 0, amount: !s.agreed ? 0 : s.amount_p ?? Math.round((value * (s.percent ?? 0)) / 100), due_on: !ready || !s.agreed ? null : !s.held ? ready : s.release_on && s.release_on <= today ? s.release_on : null, expected: s.held ? s.release_on : p?.to ?? null };
  });
  const received = d.receipts.filter((r) => r.site_id === siteId && !r.cancelled_at).reduce((n, r) => n + r.amount_p, 0);
  let left = received;
  for (const r of [...rows].sort((a, b) => (a.due_on ?? "9").localeCompare(b.due_on ?? "9") || Number(a.held) - Number(b.held) || a.no - b.no)) { r.got = Math.min(left, r.amount); left -= r.got; }
  const dueSoFar = rows.reduce((n, r) => n + (r.due_on ? r.amount : 0), 0), percent = rows.reduce((n, r) => n + (r.percent ?? 0), 0);
  return { value, rows, dueSoFar, received, toCollect: Math.max(0, dueSoFar - received), ahead: Math.max(0, received - dueSoFar), held: rows.reduce((n, r) => n + (r.held && !r.due_on ? r.amount - r.got : 0), 0), unplanned: Math.round((value * (100 - percent)) / 100) };
}

/** A site needs today's report while on-site work is running. */
export const lastReport = (d: Work, siteId: string) => d.reports.filter((r) => r.site_id === siteId).sort((a, b) => b.report_date.localeCompare(a.report_date) || b.created_at.localeCompare(a.created_at))[0];
export const needsReport = (d: Work, p: Progress | null, siteId: string, today: string) => !!p?.now.some((s) => s.onsite) && lastReport(d, siteId)?.report_date !== today;

export type Todo = { id: string; href: string; what: string; site: string; amount?: number; kind: "sign" | "ask" | "stuck" | "collect" | "late" | "quiet" };
export function todosOf(d: All, today: string): Todo[] {
  const out: Todo[] = [];
  for (const s of d.sites.filter((x) => x.active)) {
    const p = progressOf(d, s.id, today); if (!p) continue;
    const c = clientOf(d, s.id, today), last = lastReport(d, s.id);
    for (const k of d.tasks.filter((x) => x.site_id === s.id && (x.kind === "snag" ? x.state === "done" : x.state === "open"))) out.push({ id: k.id, kind: "ask", site: s.name, href: `task-${k.id}`, what: `${k.kind === "material" ? "Material asked for" : k.kind === "labour" ? `${k.who} finished` : "Snag fixed"}: ${k.what}` });
    for (const r of c.rows) {
      if (!r.agreed) out.push({ id: `${r.id}a`, kind: "ask", site: s.name, href: `stages-${s.id}`, what: `Waiting for the client's yes: ${r.name}`, amount: r.amount_p ?? 0 });
      if (r.step?.done_on && !r.step.signed_on && !r.held) out.push({ id: `${r.id}s`, kind: "sign", site: s.name, what: `${r.step.name} is reported finished. Check it to bill the client`, amount: r.amount, href: `step-${r.step.id}` });
      if (r.held && r.step?.signed_on && !r.release_on && r.got < r.amount) out.push({ id: `${r.id}h`, kind: "sign", site: s.name, what: `Set the date the client releases the ${r.name.toLowerCase()}`, amount: r.amount - r.got, href: `client-${s.id}` });
      if (r.due_on && r.got < r.amount) out.push({ id: `${r.id}c`, kind: "collect", site: s.name, what: `${r.name}, ${ago(r.due_on, today)}`, amount: r.amount - r.got, href: `client-${s.id}` });
    }
    if (last?.stuck) out.push({ id: `${s.id}k`, kind: "stuck", site: s.name, what: last.stuck, href: `site-${s.id}` });
    if (needsReport(d, p, s.id, today)) { const n = last ? daysBetween(last.report_date, today) : null; if (n === null || n > 1) out.push({ id: `${s.id}q`, kind: "quiet", site: s.name, what: n === null ? "No site report yet" : `No site report for ${n} days`, href: `site-${s.id}` }); }
    if (!p.finished && p.late > 3) out.push({ id: `${s.id}l`, kind: "late", site: s.name, what: `Running ${p.late} days late`, href: `site-${s.id}` });
  }
  const order = ["stuck", "sign", "ask", "collect", "quiet", "late"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.amount ?? 0) - (a.amount ?? 0));
}
export const ago = (d: string, today: string) => { const n = daysBetween(d, today); return n <= 0 ? "due today" : n === 1 ? "due since yesterday" : `due for ${n} days`; };

/** The step that ends the job: the last one a payment waits for. It cannot be signed off while snags are open. */
export const snagsBlocking = (d: Work, step: Step) => { const pays = d.stages.filter((s) => s.site_id === step.site_id).map((s) => d.steps.find((x) => x.id === s.step_id)?.no ?? 0);
  return pays.length && step.no === Math.max(...pays) ? d.tasks.filter((t) => t.site_id === step.site_id && t.kind === "snag" && t.state !== "closed").length : 0; };

/** Vendor bills against payments: a voucher made from a bill pays that bill, every other payment fills the oldest bill first. */
export function unmatchedOf(d: Data) {
  const unpaid: { bill: Bill; vendor: Vendor; left: number }[] = [], advance: { vendor: Vendor; amount: number }[] = [], rows = entriesOf(d);
  for (const v of d.vendors) {
    const mine = d.vouchers.filter((x) => x.vendor_id === v.id && !x.cancelled_at), direct = new Map(mine.filter((x) => x.bill_id).map((x) => [x.bill_id, x.amount_p]));
    let pool = mine.filter((x) => !x.bill_id).reduce((n, x) => n + x.amount_p, 0) - v.opening_p;
    for (const b of d.bills.filter((x) => x.vendor_id === v.id && !x.cancelled_at).sort((a, c) => a.bill_date.localeCompare(c.bill_date))) {
      let left = b.total_p - (direct.get(b.id) ?? 0);
      const use = Math.min(Math.max(0, pool), left); left -= use; if (pool > 0) pool -= use;
      if (left > 0) unpaid.push({ bill: b, vendor: v, left });
    }
    const t = totals(rows.filter((r) => r.vendor === v.id), v.opening_p); if (t.due < 0) advance.push({ vendor: v, amount: -t.due });
  }
  return { unpaid: unpaid.sort((a, b) => a.bill.bill_date.localeCompare(b.bill.bill_date)), advance,
    noProof: d.vouchers.filter((v) => !v.cancelled_at && !v.photos.length && !v.bill_id), noPhoto: d.bills.filter((b) => !b.cancelled_at && !b.photos.length) };
}

/** A design-only project keeps the first phase, with its payments shared out over the whole fee in the same proportions. */
export function processFor(p: Process, kind: Kind): Process {
  if (kind === "turnkey") return p;
  const steps = p.steps.filter((s) => s.phase === p.steps[0]?.phase), own = p.stages.filter((g) => g.step <= steps.length && !g.held), sum = own.reduce((n, g) => n + g.percent, 0);
  return { steps, stages: own.length ? own.map((g) => ({ ...g, percent: Math.round((g.percent / sum) * 1e4) / 100 })) : [{ name: "Design fee", percent: 100, step: steps.length }] };
}

/** Steps and payment stages for a new site, copied from the firm's usual process. `at` is the step under way now, for a site already running. */
export function setUp(process: Process, siteId: string, start: string, at: number, today: string, id: () => string): { steps: Step[]; stages: Stage[] } {
  const steps = process.steps.map((s, i): Step => ({ ...s, id: id(), site_id: siteId, no: i + 1, alongside: false, skipped: false, started_on: null, done_on: null, signed_on: null }));
  const plan = planOf(start, steps), upto = (d: string) => (d < today ? d : today);
  steps.forEach((s, i) => { const p = plan.get(s.id)!;
    if (i < at) { s.started_on = upto(p.from); s.done_on = s.signed_on = upto(p.to); } else if (i === at) s.started_on = upto(p.from); });
  return { steps, stages: process.stages.map((g, i) => ({ id: id(), site_id: siteId, no: i + 1, name: g.name, percent: g.percent, amount_p: null, step_id: steps[g.step - 1].id, held: !!g.held, release_on: null, agreed: true })) };
}
