// Home for the office and for site engineers, and the money page: from clients, to vendors, not matched.
import { useState } from "react";
import { backend } from "./backend";
import { useApp } from "./App";
import { entriesOf, totals } from "./ledger";
import { day, rs, today } from "./lib";
import { ago, clientOf, daysBetween, lastReport, needsReport, progressOf, todosOf, unmatchedOf, type Todo } from "./plan";
import { Btn, Empty, Icon, Page, PhotoButtons, Seg, Sum } from "./ui";
import type { IconName } from "./icons";
import { Latest, SiteLedgers, VendorList } from "./screens";
import { PhaseBar } from "./sites";

const LOOK: Record<Todo["kind"], [IconName, string]> = { stuck: ["flag", "Work stopped"], sign: ["task_alt", "Needs your check"], ask: ["list_alt", "Needs your answer"], collect: ["currency_rupee", "Collect"], quiet: ["photo_camera", "No report"], late: ["schedule", "Late"] };
const collectable = (data: ReturnType<typeof useApp>["data"]) => data.sites.map((s) => ({ s, c: clientOf(data, s.id, today()) }));

export function Home() {
  const { data, me, waiting, startBill, setFull } = useApp();
  const [n, setN] = useState(5), rows = entriesOf(data), todos = todosOf(data, today());
  const owed = data.vendors.reduce((s, v) => s + Math.max(0, totals(rows.filter((r) => r.vendor === v.id), v.opening_p).due), 0), collect = collectable(data).reduce((s, x) => s + x.c.toCollect, 0);
  return (
    <main className="page home">
      <section className="hero both"><h1>{me.name ? `Hello, ${me.name.split(" ")[0]}` : "Archezign"}</h1>
        <PhotoButtons big onFiles={startBill} /><a className="btn" href="#newvoucher"><Icon name="receipt_long" />Voucher</a>
        {backend.sample && <button type="button" className="btn wide" onClick={async () => startBill([new File([await (await fetch("sample-bill.jpg")).blob()], "sample-bill.jpg", { type: "image/jpeg" })])}><Icon name="search" />Try it with a sample bill</button>}</section>
      {waiting.length > 0 && <a className="notice" href="#waiting"><Icon name="cloud_off" />{waiting.some((j) => j.error) ? "Some entries could not be sent. Tap to see." : `${waiting.length} saved on this phone, waiting for signal`}</a>}
      <dl className="pair"><a href="#money"><dt>To collect from clients</dt><dd>{rs(collect)}</dd></a><a href="#vendors"><dt>To pay vendors</dt><dd>{rs(owed)}</dd></a></dl>
      <h2>Needs you</h2>
      {todos.length ? <ul className="rows todo">{todos.slice(0, n).map((t) => <li key={t.id}><a href={`#${t.href}`} className={t.kind}><Icon name={LOOK[t.kind][0]} /><span className="grow"><small>{LOOK[t.kind][1]}, {t.site}</small><b>{t.what}</b></span>{t.amount && <span className="amt"><b>{rs(t.amount)}</b></span>}</a></li>)}</ul> : <Empty>Nothing is waiting for you.</Empty>}
      {todos.length > n && <Btn className="wide" onClick={() => setN(99)}>Show {todos.length - n} more</Btn>}
      <SiteLedgers />
      <h2>Latest bills and vouchers</h2><Latest />
      <Btn className="wide gap" onClick={() => setFull(false)}>Back to bills only</Btn>
    </main>
  );
}

/** The site engineer sees sites and work, never money. */
export function EngineerHome() {
  const { data, me, waiting } = useApp(), t = today();
  const mine = data.sites.filter((s) => s.active).map((s) => ({ s, p: progressOf(data, s.id, t), last: lastReport(data, s.id) })).filter((x) => x.p && !x.p.finished);
  return (
    <main className="page home"><section className="hero slim"><h1>{`Hello, ${me.name.split(" ")[0]}`}</h1><p>{mine.filter((x) => needsReport(data, x.p, x.s.id, t)).length} of {mine.length} sites need a report today</p></section>
      {waiting.length > 0 && <a className="notice" href="#waiting"><Icon name="cloud_off" />{waiting.length} saved on this phone, waiting for signal</a>}
      {mine.map(({ s, p, last }) => <section key={s.id} className="mysite"><a className="top" href={`#site-${s.id}`}><b>{s.name}</b><Icon name="chevron_right" /></a><PhaseBar p={p!} />
        <p>{p!.now.length ? `Now: ${p!.now.map((x) => x.name).join(", ")}` : p!.next ? `Next: ${p!.next.name}` : ""}</p>
        {needsReport(data, p, s.id, t) ? <a className="btn main wide" href={`#report-${s.id}`}><Icon name="photo_camera" />Send today's report</a> : <p className="ok"><Icon name="check_circle" />{last?.report_date === t ? "Report sent today" : "No on-site work running"} <a href={`#report-${s.id}`}>{last?.report_date === t ? "Add another" : "Send one anyway"}</a></p>}</section>)}
      {!mine.length && <Empty>No sites yet. The office adds you to a site.</Empty>}</main>
  );
}

type Tab = "money" | "vendors" | "check";
export function Money({ tab }: { tab: Tab }) {
  const { data } = useApp(), t = today();
  return (
    <Page title="Money"><nav className="subtabs">{([["money", "From clients"], ["vendors", "To vendors"], ["check", "Not matched"]] as [Tab, string][]).map(([k, l]) => <a key={k} href={`#${k}`} aria-current={k === tab ? "page" : undefined}>{l}</a>)}</nav>
      {tab === "money" ? <Clients t={t} /> : tab === "vendors" ? <VendorList /> : <Unmatched data={data} t={t} />}</Page>
  );
}
function Clients({ t }: { t: string }) {
  const { data } = useApp(), all = collectable(data).filter((x) => x.c.rows.length).sort((a, b) => b.c.toCollect - a.c.toCollect), sum = (f: (x: (typeof all)[0]) => number) => all.reduce((n, x) => n + f(x), 0);
  const bare = data.sites.filter((s) => s.active && !data.jobs.some((j) => j.site_id === s.id)).length;
  return (<>
    <dl className="totals"><div className="due"><dt>To collect now</dt><dd>{rs(sum((x) => x.c.toCollect))}</dd></div><div><dt>Contracts</dt><dd>{rs(sum((x) => x.c.value))}</dd></div><div><dt>Received</dt><dd>{rs(sum((x) => x.c.received))}</dd></div><div><dt>Held back at the end</dt><dd>{rs(sum((x) => x.c.held))}</dd></div></dl>
    <ul className="rows">{all.map(({ s, c }) => { const due = c.rows.find((r) => r.due_on && r.got < r.amount), next = c.rows.find((r) => !r.due_on && !r.held && r.got < r.amount);
      return <li key={s.id}><a href={`#client-${s.id}`}><span className="grow"><b>{s.name}</b><small>{due ? `${due.name}, ${ago(due.due_on!, t)}` : next ? `Next: ${next.name}, ${rs(next.amount)}${next.expected ? ` around ${day(next.expected)}` : ""}` : "All stages received"}</small></span><span className="amt"><b>{rs(c.toCollect)}</b><small>{c.toCollect ? "To collect" : c.ahead ? `${rs(c.ahead)} ahead` : "Up to date"}</small></span></a></li>; })}</ul>
    {bare > 0 && <p className="hint">{bare} site{bare === 1 ? " has" : "s have"} no budget or payment stages yet. <a href="#sites">Set them up</a></p>}
  </>);
}
function Unmatched({ data, t }: { data: ReturnType<typeof useApp>["data"]; t: string }) {
  const u = unmatchedOf(data), site = (id: string | null) => data.sites.find((s) => s.id === id)?.name ?? "Several sites", [show, setShow] = useState<"unpaid" | "advance" | "proof">("unpaid");
  const bare = data.tasks.filter((k) => k.kind === "material" && k.state === "done" && !k.bill_id), checks = (b: { id: string; site_id: string; lines: unknown }) => data.tasks.some((k) => k.kind === "material" && k.site_id === b.site_id) && !data.tasks.some((k) => k.bill_id === b.id);
  const proof = [...u.noProof.map((v) => ({ id: v.id, href: `voucher-${v.id}`, who: v.paid_to, note: `Payment without proof, ${day(v.voucher_date)}, ${site(v.site_id)}`, p: v.amount_p })), ...u.noPhoto.map((b) => ({ id: b.id, href: `bill-${b.id}`, who: data.vendors.find((v) => v.id === b.vendor_id)?.name ?? "", note: `Bill without a photo, ${day(b.bill_date)}, ${site(b.site_id)}`, p: b.total_p }))];
  return (<>
    <Seg label="Show" value={show} options={[["unpaid", `Not paid (${u.unpaid.length})`], ["advance", `No bill (${u.advance.length + bare.length})`], ["proof", `No proof (${proof.length})`]]} onChange={setShow} />
    <p className="hint">{show === "unpaid" ? "Bills received but not fully paid, oldest first. A payment that names no bill is taken against the vendor's oldest one." : show === "advance" ? "Material delivered with no bill, and vendors paid more than the bills they gave." : "Entries with no photo of the bill, receipt or payment."}</p>
    {show === "unpaid" ? u.unpaid.length > 0 && <Sum label="Total still to pay">{rs(u.unpaid.reduce((n, x) => n + x.left, 0))}</Sum> : show === "advance" ? u.advance.length > 0 && <Sum label="Total paid without bill">{rs(u.advance.reduce((n, x) => n + x.amount, 0))}</Sum>
      : proof.length > 0 && <Sum>{rs(proof.reduce((n, x) => n + x.p, 0))}</Sum>}
    {show === "unpaid" ? (u.unpaid.length ? <ul className="rows">{u.unpaid.map(({ bill: b, vendor: v, left }) => <li key={b.id}><a href={`#bill-${b.id}`}><span className="grow"><b>{v.name}</b><small>{b.bill_no ? `Bill ${b.bill_no}` : "Bill"}, {daysBetween(b.bill_date, t)} days old, {site(b.site_id)}{checks(b) && ". No delivery matched"}</small></span><span className="amt"><b>{rs(left)}</b><small>{left < b.total_p ? `of ${rs(b.total_p)}` : "Not paid"}</small></span></a></li>)}</ul> : <Empty>Every bill is paid.</Empty>)
      : show === "advance" ? (u.advance.length + bare.length ? <ul className="rows">{bare.map((k) => <li key={k.id}><a href={`#task-${k.id}`}><span className="grow"><b>{k.what}</b><small>Delivered {day(k.done_on!)}, {site(k.site_id)}</small></span><span className="amt"><b>{[k.qty, k.unit].filter(Boolean).join(" ")}</b></span></a></li>)}{u.advance.map(({ vendor: v, amount }) => <li key={v.id}><a href={`#vendor-${v.id}`}><span className="grow"><b>{v.name}</b><small>Paid without a bill</small></span><span className="amt"><b>{rs(amount)}</b></span></a></li>)}</ul> : <Empty>Every payment has a bill.</Empty>)
        : proof.length ? <ul className="rows">{proof.map((x) => <li key={x.id}><a href={`#${x.href}`}><span className="grow"><b>{x.who}</b><small>{x.note}</small></span><span className="amt"><b>{rs(x.p)}</b></span></a></li>)}</ul> : <Empty>Everything has a photo.</Empty>}
  </>);
}
