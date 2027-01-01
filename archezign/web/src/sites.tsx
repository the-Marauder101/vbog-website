// One site: progress against the plan, client payments, costs, photos and drawings.
import { useRef, useState, type ReactNode } from "react";
import { backend, type StageIn } from "./backend";
import { CHANGED, useApp } from "./App";
import { entriesOf, MODES, totals, type Mode, type Site } from "./ledger";
import { day, digits, fullDay, go, rs, shrink, toPaise, today } from "./lib";
import { addDays, clientOf, daysBetween, lastReport, needsReport, processFor, progressOf, snagsBlocking, stateOf, type Kind, type Move, type Progress, type Report, type State, type Step } from "./plan";
import { Btn, Empty, Err, Field, Icon, Page, PhotoButtons, Photos, Seg, Sheet, Sum } from "./ui";

export const isOffice = (role: string) => role === "owner" || role === "staff";
const TABS: [string, string][] = [["site", "Progress"], ["work", "Work"], ["client", "Client"], ["costs", "Ledger"], ["files", "Photos"]];
const STATE: Record<State, string> = { todo: "Not started", doing: "Working", done: "Finished" };
const lateWords = (n: number) => (n > 0 ? `${n} day${n === 1 ? "" : "s"} late` : n < 0 ? `${-n} day${n === -1 ? "" : "s"} early` : "On time");
export const photoName = (siteId: string, i: number, b: Blob) => `sites/${siteId}/${Date.now()}-${i}.${b.type === "application/pdf" ? "pdf" : b.type.split("/")[1]?.replace("jpeg", "jpg").replace("svg+xml", "svg") ?? "jpg"}`;

/** The heading and tabs shared by a site's pages. */
export function SitePage({ id, tab, children }: { id: string; tab: string; children: (s: Site) => ReactNode }) {
  const { data, me } = useApp();
  const site = data.sites.find((s) => s.id === id), job = data.jobs.find((j) => j.site_id === id), office = isOffice(me.role);
  if (!site) return <Page title="Site" back="sites"><Empty>This site is not in the list.</Empty></Page>;
  return (
    <Page title={site.name} back="sites" right={office && <a className="round" aria-label="Site details" href={`#setup-${id}`}><Icon name="edit" /></a>}>
      {job && (job.client || job.address) && <p className="where">{[job.client, job.address].filter(Boolean).join(", ")}{job.phone && office && <>, <a href={`tel:${job.phone}`}>{job.phone}</a></>}</p>}
      <nav className="subtabs">{TABS.filter(([t]) => office || t === "site" || t === "work" || t === "files").map(([t, label]) => <a key={t} href={`#${t}-${id}`} aria-current={t === tab ? "page" : undefined}>{label}</a>)}</nav>
      {children(site)}
    </Page>
  );
}

/** Phases as wide as their planned days, filled by what is finished, with a mark where the plan says the site should be. */
export function PhaseBar({ p, names }: { p: Progress; names?: boolean }) {
  const phases = [...new Set(p.steps.map((s) => s.phase))].map((name) => { const own = p.steps.filter((s) => s.phase === name); return { name, days: own.reduce((n, s) => n + s.days, 0), done: own.reduce((n, s) => n + (s.done_on ? s.days : s.started_on ? s.days / 2 : 0), 0) }; });
  return (
    <div className="phases" role="img" aria-label={`${Math.round(p.done * 100)}% done, ${Math.round(p.shouldBe * 100)}% planned by today`}>
      <div className="track">{phases.map((f) => <i key={f.name} style={{ flexGrow: f.days }}><b style={{ width: `${(f.done / Math.max(1, f.days)) * 100}%` }} /></i>)}<em style={{ left: `${Math.min(99.5, p.shouldBe * 100)}%` }} /></div>
      {names && <p className="scale"><span>{Math.round(p.done * 100)}% done</span><span>Plan for today: {Math.round(p.shouldBe * 100)}%</span></p>}
    </div>
  );
}

export function SiteProgress({ id }: { id: string }) {
  const { data, me } = useApp();
  const t = today(), p = progressOf(data, id, t), job = data.jobs.find((j) => j.site_id === id), last = lastReport(data, id), office = isOffice(me.role);
  const reports = data.reports.filter((r) => r.site_id === id).sort((a, b) => b.report_date.localeCompare(a.report_date) || b.created_at.localeCompare(a.created_at));
  const [all, setAll] = useState(3);
  return (
    <SitePage id={id} tab="site">{() => !p || !job ? (
      <div className="setup"><h2>No plan for this site yet</h2><p>Add the client, the budget and the start date. The usual steps and payment stages are filled in for you, and you can change them.</p>
        {office && <a className="btn main wide" href={`#setup-${id}`}>Set up this site</a>}</div>
    ) : (
      <>
        <section className={`status ${p.late > 0 && !p.finished ? "bad" : ""}`}>
          <p className="big">{p.finished ? "All steps finished" : lateWords(p.late)}</p>
          <PhaseBar p={p} names />
          <dl><div><dt>Started</dt><dd>{day(job.start_on)}</dd></div><div><dt>Planned finish</dt><dd>{day(job.finish_on ?? p.planEnd)}</dd></div><div><dt>Now expected</dt><dd>{day(p.expectEnd)}</dd></div></dl>
        </section>
        {last?.stuck && <p className="notice"><Icon name="flag" /><span>{last.stuck}<small>Reported {day(last.report_date)}</small></span></p>}
        {!p.finished && <a className="btn main wide" href={`#report-${id}`}><Icon name="photo_camera" />{needsReport(data, p, id, t) ? "Send today's site report" : "Send a site report"}</a>}
        <h2>Working now</h2>
        {p.now.length ? <StepRows steps={p.now} p={p} /> : <p className="hint">{p.next ? `Nothing is running. Next is ${p.next.name}.` : "Every step is finished."}</p>}
        <h2>Site reports</h2>
        {reports.length ? reports.slice(0, all).map((r) => <ReportCard key={r.id} r={r} />) : <Empty>No reports yet.</Empty>}
        {reports.length > all && <Btn className="wide" onClick={() => setAll(all + 10)}>Show older reports</Btn>}
        <h2>The full plan</h2>
        {[...new Set(p.steps.map((s) => s.phase))].map((phase) => { const own = p.steps.filter((s) => s.phase === phase), done = own.filter((s) => s.done_on).length;
          return <details key={phase} className="phase"><summary><b>{phase}</b><small>{done === own.length ? "Finished" : done ? `${done} of ${own.length} finished` : `${own.length} steps, from ${day(p.plan.get(own[0].id)!.from)}`}</small></summary><StepRows steps={own} p={p} /></details>; })}
      </>
    )}</SitePage>
  );
}

function StepRows({ steps, p }: { steps: Step[]; p: Progress }) {
  const t = today();
  return <ul className="rows">{steps.map((s) => { const plan = p.plan.get(s.id)!, st = stateOf(s), over = daysBetween(plan.to, s.done_on ?? t);
    return <li key={s.id}><a href={`#step-${s.id}`}><span className="grow"><b>{s.name}</b><small>{s.owner}, planned {day(plan.from)}{plan.to !== plan.from && ` to ${day(plan.to)}`}</small></span>
      <span className="amt"><b className={st === "done" ? "paid" : ""}>{STATE[st]}</b><small>{st === "done" ? day(s.done_on!) : over > 0 ? `${over} days over` : st === "doing" ? `since ${day(s.started_on!)}` : `${s.days} day${s.days === 1 ? "" : "s"}`}</small></span></a></li>; })}</ul>;
}

function ReportCard({ r }: { r: Report }) {
  const { data } = useApp();
  const step = (id: string) => data.steps.find((s) => s.id === id)?.name ?? "A step";
  return (
    <article className="report"><p><b>{fullDay(r.report_date)}</b><small>{data.members.find((m) => m.id === r.created_by)?.name ?? "Someone"}{r.crew != null && `, ${r.crew} people on site`}</small></p>
      {r.moves.map((m) => <p key={m.step_id} className="move"><Icon name={m.to === "done" ? "check_circle" : "schedule"} size={20} />{step(m.step_id)}: {STATE[m.to].toLowerCase()}</p>)}
      {r.note && <p>{r.note}</p>}{r.stuck && <p className="stuck"><Icon name="flag" size={20} />{r.stuck}</p>}
      {r.photos.length > 0 && <Photos paths={r.photos} />}</article>
  );
}

/** The site engineer's daily report: photos, what moved, what is stopping work. */
export function ReportForm({ id }: { id: string }) {
  const { data, reload, say } = useApp();
  const rid = useRef(crypto.randomUUID()), p = progressOf(data, id, today()), site = data.sites.find((s) => s.id === id);
  const [blobs, setBlobs] = useState<Blob[]>([]), [to, setTo] = useState<Record<string, State>>({}), [f, setF] = useState({ note: "", stuck: "", crew: "" });
  const [stuck, setStuck] = useState<"no" | "yes">("no"), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  if (!site || !p) return <Page title="Site report" back={`site-${id}`}><Empty>This site has no plan yet.</Empty></Page>;
  const open = p.steps.filter((s) => !s.done_on), soon = open.filter((s) => stateOf(s) === "todo").slice(0, 2), shown = more ? open : open.filter((s) => s.started_on || soon.includes(s));
  const moves: Move[] = Object.entries(to).filter(([k, v]) => v !== stateOf(p.steps.find((s) => s.id === k)!)).map(([step_id, v]) => ({ step_id, to: v }));
  const missing = !blobs.length ? "Add at least one photo" : stuck === "yes" && !f.stuck.trim() ? "Say what is stopping work" : "";
  const save = async () => {
    setBusy(true); setError("");
    try {
      const names = blobs.map((b, i) => photoName(id, i, b));
      const r = await backend.saveReport({ id: rid.current, site_id: id, report_date: today(), note: f.note.trim(), stuck: stuck === "yes" ? f.stuck.trim() : "", crew: f.crew ? Number(f.crew) : null, photos: names, moves }, blobs.map((blob, i) => ({ path: names[i], blob })));
      await reload(); say(r.queued ? "Saved on this phone. It goes when there is signal." : "Report sent"); go(`site-${id}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Page title="Today's report" back={`site-${id}`}>
      <div className="narrow"><p className="where">{site.name}, {fullDay(today())}</p>
        <h2>Photos</h2><Photos blobs={blobs} onRemove={(i) => setBlobs(blobs.filter((_, j) => j !== i))} />
        <PhotoButtons label={blobs.length ? "Another photo" : "Take a photo"} onFiles={async (x) => { const s = await Promise.all(x.map((y) => shrink(y, 1600))); setBlobs((b) => [...b, ...s]); }} />
        {backend.samplePhoto && !blobs.length && <button type="button" className="link" onClick={async () => { const b = await backend.samplePhoto!(); setBlobs([b]); }}>Use a sample photo</button>}
        <h2>What moved today</h2>
        {shown.map((s) => <Seg key={s.id} label={s.name} value={to[s.id] ?? stateOf(s)} options={(["todo", "doing", "done"] as State[]).map((x) => [x, STATE[x]])} onChange={(v) => setTo({ ...to, [s.id]: v })} />)}
        {!more && open.length > shown.length && <button type="button" className="link" onClick={() => setMore(true)}>Show all steps</button>}
        <Field label="People on site today"><input id="crew" inputMode="numeric" value={f.crew} onChange={(e) => setF({ ...f, crew: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>
        <Seg label="Is anything stopping work?" value={stuck} options={[["no", "No"], ["yes", "Yes"]]} onChange={setStuck} />
        {stuck === "yes" && <Field label="What is needed?"><textarea id="stuck" rows={2} value={f.stuck} onChange={(e) => setF({ ...f, stuck: e.target.value })} placeholder="Tiles not delivered, waiting for the switch layout…" /></Field>}
        <Field label="Note (optional)"><textarea id="note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Err>{error}</Err><Btn kind="main" className="wide" disabled={busy || !!missing} onClick={save}>{busy ? "Sending…" : missing || "Send report"}</Btn></div>
    </Page>
  );
}

export function StepView({ id }: { id: string }) {
  const { data, me, reload, say } = useApp();
  const s = data.steps.find((x) => x.id === id), office = isOffice(me.role), [edit, setEdit] = useState(false), [error, setError] = useState("");
  if (!s) return <Page title="Step" back="sites"><Empty>This step is not in the plan.</Empty></Page>;
  const site = data.sites.find((x) => x.id === s.site_id)!, plan = progressOf(data, s.site_id, today())?.plan.get(id), pays = clientOf(data, s.site_id, today()).rows.filter((r) => r.step_id === id);
  const about = data.reports.filter((r) => r.site_id === s.site_id && (r.moves.some((m) => m.step_id === id) || (s.started_on && r.report_date >= s.started_on && r.report_date <= (s.done_on ?? today())))).sort((a, b) => b.report_date.localeCompare(a.report_date)).slice(0, 5);
  const sign = async (ok: boolean) => { try { await backend.signOff(id, ok); await reload(); say(ok ? "Signed off" : "Sent back to the site"); } catch (e) { setError((e as Error).message); } };
  const snags = snagsBlocking(data, s), bill = pays.filter((r) => !r.held);
  return (
    <Page title={s.name} back={`site-${s.site_id}`} right={office && <button className="round" aria-label="Edit step" onClick={() => setEdit(true)}><Icon name="edit" /></button>}>
      <p className="where">{site.name}, {s.phase}</p>
      {s.done_on && !s.signed_on && (office ? <section className="ask"><h2>Is this really finished?</h2><p>Look at the photos below.{bill.length > 0 && ` ${bill[0].open ? `${bill[0].open} earlier step${bill[0].open === 1 ? " is" : "s are"} still open in this phase. Once those finish too,` : "Signing off makes"} ${rs(bill.reduce((n, r) => n + r.amount, 0))} ${bill[0].open ? "falls" : ""} due from the client.`}</p>
        {snags > 0 && <p className="error">{snags} snag{snags === 1 ? " is" : "s are"} still open. <a href={`#work-${s.site_id}`}>Close {snags === 1 ? "it" : "them"} first</a></p>}<div className="acts"><Btn kind="main" disabled={snags > 0} onClick={() => sign(true)}><Icon name="task_alt" />Sign off</Btn><Btn onClick={() => sign(false)}>Not finished, send back</Btn></div></section> : <p className="notice"><Icon name="schedule" />Waiting for the office to check</p>)}
      <Err>{error}</Err>
      <dl className="facts">
        <div><dt>Status</dt><dd>{STATE[stateOf(s)]}{s.signed_on && `, signed off ${day(s.signed_on)}`}</dd></div><div><dt>Owner</dt><dd>{s.owner}</dd></div>
        {plan && <div><dt>Planned</dt><dd>{day(plan.from)} to {day(plan.to)}, {s.days} day{s.days === 1 ? "" : "s"}</dd></div>}
        {s.started_on && <div><dt>What happened</dt><dd>Started {day(s.started_on)}{s.done_on && `, finished ${day(s.done_on)}`}</dd></div>}
        {office && pays.map((r) => <div key={r.id}><dt>Client pays</dt><dd><a href={`#client-${s.site_id}`}>{r.name}, {rs(r.amount)}</a></dd></div>)}
      </dl>
      <h2>Reports while this was running</h2>{about.length ? about.map((r) => <ReportCard key={r.id} r={r} />) : <Empty>None yet.</Empty>}
      {edit && <StepSheet s={s} pays={pays.length > 0} onClose={() => setEdit(false)} />}
    </Page>
  );
}
function StepSheet({ s, pays, onClose }: { s: Step; pays: boolean; onClose: () => void }) {
  const { data, reload, changed } = useApp(), [opened] = useState(data);
  const [f, setF] = useState({ owner: s.owner, days: String(s.days), alongside: s.alongside, skipped: s.skipped, state: stateOf(s), started: s.started_on ?? today(), done: s.done_on ?? today() }), [error, setError] = useState("");
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const bad = !Number(f.days) ? "Days must be 1 or more" : f.state === "done" && f.done < f.started ? "It cannot finish before it starts" : "";
  const save = async () => { try { if (await changed((d) => d.steps.find((x) => x.id === s.id), opened)) throw new Error(CHANGED); await backend.editStep(s.id, { owner: f.owner.trim(), days: Number(f.days), alongside: f.alongside, skipped: f.skipped, started_on: f.state === "todo" ? null : f.started, done_on: f.state === "done" ? f.done : null }); await reload(); onClose(); if (f.skipped) go(`site-${s.site_id}`); } catch (e) { setError((e as Error).message); } };
  return (
    <Sheet title={s.name} onClose={onClose}>
      <Seg label="Status" value={f.state} options={(["todo", "doing", "done"] as State[]).map((x) => [x, STATE[x]])} onChange={(state) => set({ state })} />
      <div className="cols">{f.state !== "todo" && <Field label="Started"><input id="s-start" type="date" value={f.started} max={today()} onChange={(e) => set({ started: e.target.value })} /></Field>}
        {f.state === "done" && <Field label="Finished"><input id="s-done" type="date" value={f.done} max={today()} onChange={(e) => set({ done: e.target.value })} /></Field>}
        <Field label="Planned days"><input id="s-days" inputMode="numeric" value={f.days} onChange={(e) => set({ days: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>
        <Field label="Owner"><input id="s-owner" value={f.owner} onChange={(e) => set({ owner: e.target.value })} /></Field></div>
      <label className="tick"><input type="checkbox" checked={f.alongside} onChange={(e) => set({ alongside: e.target.checked })} /> Runs at the same time as the step before it</label>
      <label className="tick"><input type="checkbox" checked={f.skipped} disabled={pays} onChange={(e) => set({ skipped: e.target.checked })} /> Not needed on this site</label>
      {pays && <p className="hint">A client payment depends on this step, so it cannot be left out. Move the payment to another step first.</p>}
      <Err>{error || bad}</Err><Btn kind="main" className="wide" disabled={!!bad} onClick={save}>Save step</Btn>
    </Sheet>
  );
}

export function SiteClient({ id }: { id: string }) {
  const { data, me, reload } = useApp();
  const t = today(), c = clientOf(data, id, t), out = totals(entriesOf(data).filter((r) => r.site === id)), [adding, setAdding] = useState(false), [error, setError] = useState("");
  const got = data.receipts.filter((r) => r.site_id === id).sort((a, b) => b.received_on.localeCompare(a.received_on));
  const drop = async (rid: string) => { try { await backend.cancelReceipt(rid, "Entered by mistake"); await reload(); } catch (e) { setError((e as Error).message); } };
  return (
    <SitePage id={id} tab="client">{() => !c.rows.length ? <div className="setup"><h2>No payment stages yet</h2><p>Set up the site first. Its payment stages come with it.</p><a className="btn main wide" href={`#setup-${id}`}>Set up this site</a></div> : (
      <>
        <dl className="totals"><div className="due"><dt>{c.ahead ? "Received ahead of stage" : "To collect now"}</dt><dd>{rs(c.ahead || c.toCollect)}</dd></div>
          <div><dt>Contract</dt><dd>{rs(c.value)}</dd></div><div><dt>Received</dt><dd>{rs(c.received)}</dd></div>{c.held > 0 && <div><dt>Held back at the end</dt><dd>{rs(c.held)}</dd></div>}</dl>
        <Btn kind="main" className="wide gap" onClick={() => setAdding(true)}><Icon name="currency_rupee" />Record money received</Btn>
        {c.unplanned !== 0 && <p className="notice"><Icon name="warning" />{c.unplanned > 0 ? `${rs(c.unplanned)} of the contract is not in any payment stage.` : `The stages add up to ${rs(-c.unplanned)} more than the contract.`}</p>}
        <div className="bar"><h2>Payment stages</h2><a className="btn quiet" href={`#stages-${id}`}><Icon name="edit" />Change</a></div>
        <ol className="stages">{c.rows.map((r) => { const full = r.got >= r.amount && r.amount > 0;
          const say = !r.agreed ? "Client has not agreed yet" : full ? "Received" : r.due_on ? (r.got ? `${rs(r.amount - r.got)} still due` : `Due since ${day(r.due_on)}`) : r.step?.done_on && !r.step.signed_on && !r.held ? "Check and sign off" : r.step?.done_on && r.open ? `${r.open} earlier step${r.open === 1 ? "" : "s"} still open` : r.held ? (r.release_on ? `Held until ${day(r.release_on)}` : "Held back, no date set") : r.expected ? `Expected ${day(r.expected)}` : "Later";
          return <li key={r.id} className={full ? "got" : r.due_on ? "due" : ""}><a href={r.step && !r.held ? `#step-${r.step.id}` : `#stages-${id}`}><span className="grow"><b>{r.name}</b><small>{r.percent != null ? `${r.percent}%` : "Extra work"}{r.step && `, ${r.held ? "released after" : "when"} ${r.step.name}${r.held ? "" : " is finished"}`}</small></span>
            <span className="amt"><b>{rs(r.agreed ? r.amount : r.amount_p ?? 0)}</b><small>{say}</small></span></a></li>; })}</ol>
        <Sum label={c.rows.some((r) => !r.agreed) ? "Total agreed so far" : "All stages"}>{rs(c.rows.reduce((n, r) => n + r.amount, 0))}</Sum>
        <h2>Money received</h2>
        {got.length ? <ul className="rows">{got.map((r) => <li key={r.id} className={r.cancelled_at ? "off" : ""}><div><span className="grow"><b>{day(r.received_on)}</b><small>{[MODES[r.mode], r.ref].filter(Boolean).join(", ")}</small></span><span className="amt"><b className="paid">{rs(r.amount_p)}</b>{r.cancelled_at && <small>Cancelled</small>}</span>
          {!r.cancelled_at && me.role === "owner" && <Btn kind="quiet" onClick={() => drop(r.id)} aria-label={`Cancel ${rs(r.amount_p)}`}>Cancel</Btn>}</div></li>)}</ul> : <Empty>Nothing recorded yet.</Empty>}
        {c.received > 0 && <Sum label="Total received">{rs(c.received)}</Sum>}
        <Err>{error}</Err>
        <h2>Is the client's money covering the work?</h2>
        <ul className="split"><li><span>Received from client</span><b>{rs(c.received)}</b></li><li><span>Paid out on this site</span><b>{rs(out.paid)}</b></li><li><span>{c.received - out.paid < 0 ? "Archezign has put in" : "In hand"}</span><b>{rs(Math.abs(c.received - out.paid))}</b></li><li><span>Still to pay vendors</span><b>{rs(out.due)}</b></li></ul>
        {adding && <ReceiptSheet id={id} suggest={c.toCollect} onClose={() => setAdding(false)} />}
      </>
    )}</SitePage>
  );
}
function ReceiptSheet({ id, suggest, onClose }: { id: string; suggest: number; onClose: () => void }) {
  const { reload, say } = useApp();
  const rid = useRef(crypto.randomUUID()), [f, setF] = useState({ amount: suggest ? String(suggest / 100) : "", date: today(), mode: "bank" as Mode, ref: "" }), [blobs, setBlobs] = useState<Blob[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { const names = blobs.map((b, i) => `${rid.current}/${Date.now()}-${i}.${b.type === "application/pdf" ? "pdf" : "jpg"}`);
    const r = await backend.saveReceipt({ id: rid.current, site_id: id, received_on: f.date, amount_p: toPaise(f.amount), mode: f.mode, ref: f.ref.trim(), photos: names }, blobs.map((blob, i) => ({ path: names[i], blob }))); await reload(); say(r.queued ? "Saved on this phone. It goes when there is signal." : "Money recorded"); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <Sheet title="Money received from client" onClose={onClose}>
      <Field label="Amount (₹)" hint="It fills the oldest stage that is due first"><input id="r-amount" className="money" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: digits(e.target.value) })} /></Field>
      <Field label="Date"><input id="r-date" type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Seg label="How" value={f.mode} options={[["bank", "Bank"], ["upi", "UPI"], ["cash", "Cash"]]} onChange={(mode) => setF({ ...f, mode })} />
      <Field label="Reference (optional)"><input id="r-ref" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} placeholder="UTR or cheque number" /></Field>
      <Photos blobs={blobs} onRemove={(i) => setBlobs(blobs.filter((_, j) => j !== i))} /><PhotoButtons quiet label="Payment proof" onFiles={async (x) => { const s = await Promise.all(x.map((y) => shrink(y))); setBlobs((b) => [...b, ...s]); }} />
      <Err>{error}</Err><Btn kind="main" className="wide" disabled={busy || !toPaise(f.amount) || !f.date} onClick={save}>Save</Btn>
    </Sheet>
  );
}

export function StagesForm({ id }: { id: string }) {
  const { data, reload, say, changed } = useApp(), [opened] = useState(data);
  const c = clientOf(data, id, today()), steps = data.steps.filter((s) => s.site_id === id && !s.skipped).sort((a, b) => a.no - b.no);
  const [rows, setRows] = useState(() => c.rows.map((r) => ({ id: r.id, name: r.name, extra: r.percent == null, num: String(r.percent ?? (r.amount_p ?? 0) / 100), step_id: r.step_id ?? "", held: r.held, release_on: r.release_on ?? "", agreed: r.agreed }))), [error, setError] = useState("");
  const set = (i: number, p: Partial<(typeof rows)[0]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const add = (extra: boolean) => setRows([...rows, { id: crypto.randomUUID(), name: extra ? "Extra work: " : "", extra, num: "", step_id: "", held: false, release_on: "", agreed: !extra }]);
  const sum = rows.reduce((n, r) => n + (r.extra ? 0 : Number(r.num) || 0), 0), bad = rows.some((r) => !r.name.trim() || !(Number(r.num) > 0)) ? "Give every stage a name and an amount" : rows.some((r) => !r.step_id) ? "Pick the step each payment waits for" : "";
  const save = async () => { try { if (await changed((d) => d.stages.filter((s) => s.site_id === id).sort((a, b) => a.no - b.no), opened)) throw new Error(CHANGED); await backend.saveStages(id, rows.map((r, i): StageIn => ({ id: r.id, no: i + 1, name: r.name.trim(), percent: r.extra ? null : Number(r.num), amount_p: r.extra ? toPaise(r.num) : null, step_id: r.step_id, held: r.held, release_on: r.held && r.release_on ? r.release_on : null, agreed: !r.extra || r.agreed }))); await reload(); say("Payment stages saved"); go(`client-${id}`); } catch (e) { setError((e as Error).message); } };
  return (
    <Page title="Payment stages" back={`client-${id}`}><div className="narrow">
      <p className={`sumline ${sum === 100 ? "" : "bad"}`}>{sum === 100 ? `The stages add up to 100% of ${rs(c.value)}.` : `The stages add up to ${sum}%, not 100%.`}</p>
      {rows.map((r, i) => <fieldset key={r.id} className="stage-in">
        <Field label={r.extra ? "Extra work" : "Stage"}><input id={`g-name-${i}`} value={r.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
        <div className="cols"><Field label={r.extra ? "Amount (₹)" : "Percent"}><input id={`g-num-${i}`} inputMode="decimal" value={r.num} onChange={(e) => set(i, { num: digits(e.target.value) })} /></Field>
          <Field label={r.held ? "Held back after" : "Due when this is finished"}><select id={`g-step-${i}`} value={r.step_id} onChange={(e) => set(i, { step_id: e.target.value })}><option value="">Pick a step</option>{steps.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          {r.held && <Field label="Client releases it on" hint="Leave empty until it is agreed"><input id={`g-rel-${i}`} type="date" value={r.release_on} onChange={(e) => set(i, { release_on: e.target.value })} /></Field>}</div>
        {r.extra ? <label className="tick"><input type="checkbox" checked={r.agreed} onChange={(e) => set(i, { agreed: e.target.checked })} /> The client has agreed to this price</label>
          : <label className="tick"><input type="checkbox" checked={r.held} onChange={(e) => set(i, { held: e.target.checked })} /> The client holds this back for a time</label>}
        <Btn kind="quiet" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Btn></fieldset>)}
      <div className="acts"><Btn onClick={() => add(false)}><Icon name="add" />Stage</Btn><Btn onClick={() => add(true)}><Icon name="add" />Extra work</Btn></div>
      <Err>{error || bad}</Err><Btn kind="main" className="wide" disabled={!!bad} onClick={save}>Save stages</Btn></div></Page>
  );
}

export function SiteFiles({ id }: { id: string }) {
  const { data, me, reload, say } = useApp();
  const [draw, setDraw] = useState<Blob[]>([]), [title, setTitle] = useState(""), [error, setError] = useState("");
  const docs = data.docs.filter((d) => d.site_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)), names = [...new Set(docs.filter((d) => d.kind === "drawing").map((d) => d.title))];
  const photos = [...docs.filter((d) => d.kind === "photo").map((d) => ({ on: d.created_at.slice(0, 10), paths: [d.path] })), ...data.reports.filter((r) => r.site_id === id && r.photos.length).map((r) => ({ on: r.report_date, paths: r.photos }))];
  const days = [...new Set(photos.map((p) => p.on))].sort().reverse(), office = isOffice(me.role);
  const save = async (kind: "photo" | "drawing", blobs: Blob[], name: string) => { setError(""); try { const paths = blobs.map((b, i) => photoName(id, i, b)); await backend.addDocs(paths.map((path) => ({ id: crypto.randomUUID(), site_id: id, kind, title: name, path })), blobs.map((blob, i) => ({ path: paths[i], blob }))); await reload(); say(kind === "photo" ? "Photos added" : "Drawing added"); setDraw([]); setTitle(""); } catch (e) { setError((e as Error).message); } };
  return (
    <SitePage id={id} tab="files">{() => (<>
      <Err>{error}</Err>
      <h2>Drawings</h2>
      {names.length ? <ul className="rows">{names.map((n) => { const v = docs.filter((d) => d.kind === "drawing" && d.title === n); return <li key={n}><div className="drawing"><span className="grow"><b>{n}</b><small>Latest, {day(v[0].created_at)}{v.length > 1 && office && `. Replaces ${v.length - 1} older`}</small></span><Photos paths={[v[0].path]} /></div></li>; })}</ul> : <p className="hint">No drawings yet. The site sees only the latest one of each name.</p>}
      {office && <PhotoButtons quiet label="Add a drawing" onFiles={(f) => setDraw(f)} />}
      <h2>Site photos</h2>
      <PhotoButtons label="Add site photos" onFiles={async (f) => save("photo", await Promise.all(f.map((x) => shrink(x, 1600))), "")} />
      {days.map((d) => <section key={d}><p className="hint">{fullDay(d)}</p><Photos paths={photos.filter((p) => p.on === d).flatMap((p) => p.paths)} /></section>)}
      {!days.length && <Empty>No photos yet. Photos from site reports show here too.</Empty>}
      {draw.length > 0 && <Sheet title="Which drawing is this?" onClose={() => setDraw([])}><Photos blobs={draw.slice(0, 1)} />
        {names.length > 0 && <div className="pick">{names.map((n) => <button type="button" key={n} onClick={() => save("drawing", draw.slice(0, 1), n)}><Icon name="draw" /><span>New version of {n}</span></button>)}</div>}
        <Field label="A new drawing"><input id="d-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Kitchen elevation" /></Field><Btn kind="main" className="wide" disabled={!title.trim()} onClick={() => save("drawing", draw.slice(0, 1), title.trim())}>Save drawing</Btn></Sheet>}
    </>)}</SitePage>
  );
}

/** A new site, or the details of one already in the list. */
export function SiteForm({ id }: { id: string }) {
  const { data, reload, say, changed } = useApp(), [opened] = useState(data);
  const site = data.sites.find((s) => s.id === id), job = data.jobs.find((j) => j.site_id === id), engineers = data.members.filter((m) => m.role === "engineer");
  const sid = useRef(site?.id ?? crypto.randomUUID()), value = data.contracts.find((c) => c.site_id === id)?.value_p;
  const [f, setF] = useState({ name: site?.name ?? "", active: site?.active === false ? "no" : "yes", client: job?.client ?? "", phone: job?.phone ?? "", address: job?.address ?? "", kind: (job?.kind ?? "turnkey") as Kind, value: value ? String(value / 100) : "", start: job?.start_on ?? "", finish: job?.finish_on ?? "", at: "0", received: "", crew: data.crew.filter((c) => c.site_id === id).map((c) => c.member_id) }), steps = processFor(data.process, f.kind).steps;
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p }), usual = f.start && !job ? addDays(f.start, steps.reduce((n, s) => n + s.days, 0) - 1) : "";
  const missing = !f.name.trim() ? "Give the site a name" : !toPaise(f.value) ? "Add the contract value" : !f.start ? "Add the start date" : f.finish && f.finish < f.start ? "The finish is before the start" : "";
  const save = async () => { setBusy(true); setError(""); try {
    if (site && await changed((d) => [d.sites, d.jobs, d.contracts, d.crew.slice().sort((a, b) => a.member_id.localeCompare(b.member_id))].map((l) => (l as { id?: string; site_id?: string }[]).filter((x) => (x.id ?? x.site_id) === id)), opened)) throw new Error(CHANGED);
    await backend.saveSite({ site_id: sid.current, name: f.name.trim(), active: f.active === "yes", client: f.client.trim(), phone: f.phone.trim(), address: f.address.trim(), kind: f.kind, value_p: toPaise(f.value), start_on: f.start, finish_on: f.finish || null, crew: f.crew }, job ? null : { at: Number(f.at), received_p: toPaise(f.received) });
    await reload(); say(job ? "Site saved" : "Site set up"); go(`site-${sid.current}`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <Page title={job ? "Site details" : site ? `Set up ${site.name}` : "New site"} back={site ? `site-${id}` : "sites"}><div className="narrow">
      <Field label="Site name"><input id="p-name" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="cols"><Field label="Client"><input id="p-client" value={f.client} onChange={(e) => set({ client: e.target.value })} /></Field><Field label="Client's phone"><input id="p-phone" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field></div>
      <Field label="Address"><textarea id="p-address" rows={2} value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <Seg label="Type of project" value={f.kind} options={[["turnkey", "Design and build"], ["design", "Design only"]]} onChange={(kind) => set({ kind, at: "0" })} />
      <Field label="Budget agreed with the client (₹)"><input id="p-value" className="money" inputMode="decimal" value={f.value} onChange={(e) => set({ value: digits(e.target.value) })} /></Field>
      <div className="cols"><Field label="Start"><input id="p-start" type="date" value={f.start} onChange={(e) => set({ start: e.target.value })} /></Field>
        <Field label="Finish promised to client" hint={usual && `The usual steps would end on ${fullDay(usual)}`}><input id="p-finish" type="date" value={f.finish} onChange={(e) => set({ finish: e.target.value })} /></Field></div>
      {engineers.length > 0 && <div className="field"><span>Site engineer</span>{engineers.map((m) => <label key={m.id} className="tick"><input type="checkbox" checked={f.crew.includes(m.id)} onChange={(e) => set({ crew: e.target.checked ? [...f.crew, m.id] : f.crew.filter((x) => x !== m.id) })} /> {m.name}</label>)}</div>}
      {!job && <><h2>Where is it now?</h2><Field label="Step under way" hint="Earlier steps are marked finished and signed off"><select id="p-at" value={f.at} onChange={(e) => set({ at: e.target.value })}>{steps.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></Field>
        <Field label="Already received from the client (₹)" hint="The total so far. Leave empty if nothing yet"><input id="p-got" inputMode="decimal" value={f.received} onChange={(e) => set({ received: digits(e.target.value) })} /></Field></>}
      {site && <Seg label="Status" value={f.active} options={[["yes", "Running"], ["no", "Closed"]]} onChange={(active) => set({ active })} />}
      <Err>{error}</Err><Btn kind="main" className="wide" disabled={busy || !!missing} onClick={save}>{missing || (job ? "Save" : "Set up site")}</Btn></div></Page>
  );
}
