// Looking things up: home, sites, vendors, all entries, one bill, one voucher.
import { useState } from "react";
import { backend } from "./backend";
import { useApp } from "./App";
import { entriesOf, MODES, totals, voucherNo, withBalance, type Entry, type Site, type Vendor } from "./ledger";
import { sumOf, type Totals as TotalsOf } from "./ledger";
import { csv, day, digits, download, fullDay, rs, today, toPaise } from "./lib";
import { Btn, Empty, Entries, Err, Field, Figures, Icon, Page, Photos, Seg, Sheet, Sum, Totals } from "./ui";
import { clientOf, progressOf } from "./plan";
import { isOffice, PhaseBar, SitePage } from "./sites";
import { Deliveries } from "./work";
import { BillForm } from "./BillForm";
import { VoucherForm, VoucherPaper } from "./Voucher";

/** The newest bills and vouchers, for the home page. */
export function Latest() {
  const { data } = useApp(), name = useNames();
  return <Entries rows={entriesOf(data).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)} sub={(e) => ({ title: e.who, note: name.site(e.site) })} />;
}

export function useNames() {
  const { data } = useApp();
  const s = new Map(data.sites.map((x) => [x.id, x.name]));
  return { site: (id: string | null) => (id ? s.get(id) ?? "" : "Several sites") };
}

export type Item = { id: string; href: string; name: string; note?: string; t: TotalsOf; empty?: boolean };
export function List({ items }: { items: Item[] }) {
  return <ul className="rows">{items.map((i) => (
    <li key={i.id}><a href={i.href} className="money-row"><span className="grow"><b>{i.name}</b>{(i.empty || i.note) && <small>{i.empty ? "No entries yet" : i.note}</small>}</span>{!i.empty && <Figures {...i.t} />}<Icon name="chevron_right" size={20} /></a></li>))}</ul>;
}

/** Every site's ledger in figures: those with entries first, newest first when `recent`. */
export function useSiteItems(recent = false): Item[] {
  const { data } = useApp(), rows = entriesOf(data);
  const items = data.sites.map((s) => { const own = rows.filter((r) => r.site === s.id && !r.cancelled); return { id: s.id, href: `#costs-${s.id}`, name: s.name, t: totals(own), empty: !own.length, at: own.reduce((m, r) => (r.at > m ? r.at : m), "") }; });
  return items.sort((a, b) => Number(a.empty) - Number(b.empty) || (recent ? b.at.localeCompare(a.at) : 0) || a.name.localeCompare(b.name));
}
/** On both home pages: the ledgers last used, and the way to all of them. */
export function SiteLedgers() {
  const items = useSiteItems(true), busy = items.filter((i) => !i.empty);
  return <><div className="bar"><h2>Site ledgers</h2><a className="btn quiet" href="#ledgers">All {items.length} sites</a></div>{busy.length ? <List items={busy.slice(0, 4)} /> : <Empty>A site's ledger starts with its first bill or voucher.</Empty>}</>;
}
export function SharedNote() {
  const { data } = useApp(), rows = entriesOf(data).filter((r) => !r.cancelled), shared = totals(rows.filter((r) => r.site === null)).paid, direct = rows.some((r) => r.kind === "voucher" && !r.vendor);
  return <>{shared > 0 && <p className="hint">{rs(shared)} more was paid for several sites together. It is in the vendor ledgers, not in any one site.</p>}{direct && <p className="hint">Billed includes labour and other spending paid by voucher.</p>}</>;
}
export function LedgerList() {
  const { data } = useApp(), [s, setS] = useState(""), closed = new Set(data.sites.filter((x) => !x.active).map((x) => x.id));
  const items = useSiteItems().filter((i) => i.name.toLowerCase().includes(s.trim().toLowerCase())), open = items.filter((i) => !closed.has(i.id)), done = items.filter((i) => closed.has(i.id));
  return (<>
    {data.sites.length > 6 && <Search value={s} onChange={setS} label="Find a site" />}
    {items.length > 0 && <Totals {...sumOf(items.map((i) => i.t))} title={s.trim() ? `${items.length} found` : "All sites"} />}
    <SharedNote />
    {open.length > 0 && <List items={open} />}
    {done.length > 0 && <><h2>Finished sites</h2><List items={done} /></>}
    {!items.length && <Empty>{s ? "No site by that name." : "No sites yet. Add the first one."}</Empty>}
  </>);
}

export function Sites() {
  const { data, me } = useApp(), t = today(), office = isOffice(me.role);
  const row = (s: Site) => { const p = progressOf(data, s.id, t), c = clientOf(data, s.id, t);
    const own = entriesOf(data).filter((r) => r.site === s.id && !r.cancelled), m = totals(own);
    return <li key={s.id} className="site-li"><a href={`#site-${s.id}`} className="site-row"><span className="line"><b>{s.name}</b>{p && <span className={p.late > 3 && !p.finished ? "tag bad" : "tag"}>{p.finished ? "Finished" : p.late > 0 ? `${p.late} days late` : "On time"}</span>}</span>
      {p ? <><PhaseBar p={p} /><small>{p.now.length ? `Now: ${p.now.map((x) => x.name).join(", ")}` : p.next ? `Next: ${p.next.name}` : "All steps finished"}{office && c.toCollect > 0 && `. ${rs(c.toCollect)} to collect`}</small></> : <small>No plan yet</small>}</a>
      {office && <a href={`#costs-${s.id}`} className="money-row tint" aria-label={`Ledger of ${s.name}`}><span className="grow"><b>Ledger</b>{!own.length && <small>No entries yet</small>}</span>{own.length > 0 && <Figures {...m} />}<Icon name="chevron_right" size={20} /></a>}</li>; };
  const open = data.sites.filter((s) => s.active).sort((a, b) => Number(data.jobs.some((j) => j.site_id === b.id)) - Number(data.jobs.some((j) => j.site_id === a.id))), closed = data.sites.filter((s) => !s.active);
  return (
    <Page title="Sites" right={office && <a className="btn" href="#setup-new"><Icon name="add" />Add</a>}>
      {office && <><Totals {...sumOf(data.sites.map((x) => totals(entriesOf(data).filter((r) => r.site === x.id))))} title="All sites" /><SharedNote /></>}
      {open.length ? <ul className="rows">{open.map(row)}</ul> : <Empty>No sites yet.</Empty>}
      {closed.length > 0 && <><h2>Finished sites</h2><ul className="rows">{closed.map(row)}</ul></>}
    </Page>
  );
}

/** What each vendor (on a site's page) or each site (on a vendor's page) adds up to. */
export function Split({ rows, by, title }: { rows: Entry[]; by: "vendor" | "site"; title: string }) {
  const name = useNames();
  const groups = new Map<string, Entry[]>();
  for (const r of rows) if (!r.cancelled) { const k = r[by] ?? ""; groups.set(k, [...(groups.get(k) ?? []), r]); }
  if (groups.size < 2) return null;
  const items = [...groups].map(([id, g]) => ({ id: id || "none", t: totals(g), name: by === "site" ? name.site(id || null) : id ? g[0].who : "Labour and other vouchers", href: id ? `#${by === "site" ? "costs" : by}-${id}` : "" }))
    .sort((a, b) => b.t.cost - a.t.cost);
  return (
    <><h2>{title}</h2><ul className="split money">{items.map((i) => (
      <li key={i.id}>{i.href ? <a href={i.href}>{i.name}</a> : <span>{i.name}</span>}<Figures {...i.t} /></li>))}<li className="all"><span>Total</span><Figures {...totals(rows)} /></li></ul></>
  );
}

export function saveSheet(title: string, rows: (Entry & { balance: number })[], site: (id: string | null) => string, opening = 0) {
  const lines: (string | number)[][] = [["Date", "Site", "Vendor or person", "Entry", "Billed", "Paid", "Balance owed"]];
  if (opening) lines.push(["", "", "", "Owed from before", "", "", opening / 100]);
  for (const r of [...rows].reverse()) if (!r.cancelled) lines.push([r.date, site(r.site), r.who, r.what, r.cost / 100, r.paid / 100, r.balance / 100]);
  const t = totals(rows, opening); lines.push(["", "", "", "Total", t.cost / 100, t.paid / 100, t.due / 100]);
  download(`${title.replace(/[^\w ]+/g, "")} ledger ${today()}.csv`, new Blob([csv(lines)], { type: "text/csv" }));
}

export function SiteLedger({ id }: { id: string }) {
  const { data } = useApp();
  const name = useNames();
  const rows = withBalance(entriesOf(data).filter((r) => r.site === id));
  const shared = totals(entriesOf(data).filter((r) => r.site === null)).paid;
  return (
    <SitePage id={id} tab="costs">{(site) => (<>
      <Totals {...totals(rows)} />
      {shared > 0 && <p className="hint">{rs(shared)} was paid to vendors for several sites together. Those payments are in the vendor ledgers, not here.</p>}
      <Split rows={rows} by="vendor" title="By vendor" />
      <div className="bar"><h2>Site ledger</h2>{!backend.sample && rows.length > 0 && <Btn kind="quiet" onClick={() => saveSheet(site.name, rows, name.site)}><Icon name="download" />Excel</Btn>}</div>
      <Entries rows={rows} sub={(e) => ({ title: e.who, note: e.what })} />
    </>)}</SitePage>
  );
}

export function VendorList() {
  const { data } = useApp();
  const [s, setS] = useState("");
  const rows = entriesOf(data);
  const items = data.vendors.filter((v) => v.name.toLowerCase().includes(s.trim().toLowerCase())).map((v) => {
    const mine = rows.filter((r) => r.vendor === v.id && !r.cancelled), n = new Set(mine.map((r) => r.site).filter(Boolean)).size;
    return { id: v.id, href: `#vendor-${v.id}`, name: v.name, note: `${n} site${n === 1 ? "" : "s"}${mine[0] ? `, last entry ${day(mine[0].date)}` : ""}`, t: totals(mine, v.opening_p) };
  }).sort((a, b) => b.t.due - a.t.due);
  return (
    <>
      {data.vendors.length > 6 && <Search value={s} onChange={setS} label="Find a vendor" />}
      {items.length > 0 && <Totals {...sumOf(items.map((i) => i.t))} title={s.trim() ? `${items.length} found` : "All vendors"} />}
      {items.length ? <List items={items} /> : <Empty>{s ? "No vendor by that name." : "Vendors appear here when you save their first bill."}</Empty>}
    </>
  );
}
const Search = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) =>
  <div className="search"><Icon name="search" /><input id="search" type="search" value={value} placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} /></div>;

export function VendorLedger({ id }: { id: string }) {
  const { data } = useApp();
  const [edit, setEdit] = useState(false);
  const name = useNames();
  const v = data.vendors.find((x) => x.id === id);
  if (!v) return <Page title="Vendor" back="vendors"><Empty>This vendor is not in the list.</Empty></Page>;
  const rows = withBalance(entriesOf(data).filter((r) => r.vendor === id), v.opening_p);
  return (
    <Page title={v.name} back="vendors" right={<button className="round" aria-label="Edit vendor" onClick={() => setEdit(true)}><Icon name="edit" /></button>}>
      {(v.phone || v.gstin) && <p className="hint">{v.phone && <a href={`tel:${v.phone}`}>{v.phone}</a>}{v.phone && v.gstin && ", "}{v.gstin && `GST ${v.gstin}`}</p>}
      <Totals {...totals(rows, v.opening_p)} opening={v.opening_p} />
      <Split rows={rows} by="site" title="By site" />
      <div className="bar"><h2>Vendor ledger, all sites</h2>{!backend.sample && rows.length > 0 && <Btn kind="quiet" onClick={() => saveSheet(v.name, rows, name.site, v.opening_p)}><Icon name="download" />Excel</Btn>}</div>
      <Entries rows={rows} sub={(e) => ({ title: name.site(e.site), note: e.what })} />
      {edit && <VendorSheet v={v} onClose={() => setEdit(false)} />}
    </Page>
  );
}
function VendorSheet({ v, onClose }: { v: Vendor; onClose: () => void }) {
  const { reload } = useApp();
  const [f, setF] = useState({ name: v.name, phone: v.phone, gstin: v.gstin, opening: v.opening_p ? String(v.opening_p / 100) : "" });
  const [error, setError] = useState("");
  const save = async () => {
    try { await backend.editVendor(v.id, { name: f.name, phone: f.phone.trim(), gstin: f.gstin.trim().toUpperCase(), opening_p: toPaise(f.opening) }); await reload(); onClose(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title="Edit vendor" onClose={onClose}>
      <Field label="Name"><input id="v-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Phone"><input id="v-phone" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="GST number"><input id="v-gst" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} /></Field>
      <Field label="Already owed before this app (₹)" hint="Old dues that are not entered here as bills"><input id="v-open" inputMode="decimal" value={f.opening} onChange={(e) => setF({ ...f, opening: digits(e.target.value) })} /></Field>
      <Err>{error}</Err><Btn kind="main" className="wide" disabled={!f.name.trim()} onClick={save}>Save vendor</Btn>
    </Sheet>
  );
}

export function All() {
  const { data } = useApp();
  const name = useNames();
  const [s, setS] = useState("");
  const [kind, setKind] = useState<"all" | "bill" | "voucher">("all");
  const k = s.trim().toLowerCase().replace(/,/g, "");
  const rows = entriesOf(data).filter((e) => (kind === "all" || e.kind === kind) &&
    (!k || `${e.who} ${e.what} ${name.site(e.site)} ${(e.cost || e.paid) / 100}`.toLowerCase().includes(k)));
  const sum = totals(rows), live = rows.filter((r) => !r.cancelled).length;      // cancelled entries are listed but never counted
  return (
    <Page title="All entries">
      <Search value={s} onChange={setS} label="Vendor, bill number or amount" />
      <Seg label="Show" value={kind} options={[["all", "All"], ["bill", "Bills"], ["voucher", "Vouchers"]]} onChange={setKind} />
      {rows.length > 0 && <dl className="totals">{kind !== "voucher" && <div><dt>Billed</dt><dd>{rs(sum.cost)}</dd></div>}{kind !== "bill" && <div><dt>Paid</dt><dd>{rs(sum.paid)}</dd></div>}<div><dt>{k ? "Found" : "Entries"}</dt><dd>{live}{live < rows.length && <small> and {rows.length - live} cancelled</small>}</dd></div></dl>}
      <Entries key={kind + k} rows={rows} sub={(e) => ({ title: e.who, note: `${name.site(e.site)}, ${e.what}` })} />
    </Page>
  );
}

function Cancel({ kind, id, what }: { kind: "bill" | "voucher"; id: string; what: string }) {
  const { reload, say } = useApp();
  const [open, setOpen] = useState(false), [why, setWhy] = useState(""), [error, setError] = useState("");
  const run = async () => { try { await backend.cancel(kind, id, why.trim()); await reload(); setOpen(false); say(`${what} cancelled`); } catch (e) { setError((e as Error).message); } };
  return (
    <><Btn kind="danger" onClick={() => setOpen(true)}>Cancel this {kind}</Btn>
      {open && <Sheet title={`Cancel this ${kind}?`} onClose={() => setOpen(false)}>
        <p>It leaves the site and vendor ledgers. The entry and its photo stay on record, marked cancelled.</p>
        <Field label="Reason"><input id="why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Entered twice, wrong bill…" autoFocus /></Field>
        <Err>{error}</Err><Btn kind="danger" className="wide" disabled={!why.trim()} onClick={run}>Cancel the {kind}</Btn>
      </Sheet>}</>
  );
}
const By = ({ x }: { x: { created_by: string; created_at: string } }) => {
  const { data } = useApp();
  return <p className="hint">Added by {data.members.find((m) => m.id === x.created_by)?.name ?? "someone"} on {day(x.created_at)}</p>;
};

export function BillView({ id }: { id: string }) {
  const { data, me, full } = useApp();
  const [edit, setEdit] = useState(false);
  const name = useNames();
  const b = data.bills.find((x) => x.id === id);
  if (!b) return <Page title="Bill" back="all"><Empty>This bill is not in the list.</Empty></Page>;
  const vendor = data.vendors.find((v) => v.id === b.vendor_id)!;
  const paid = data.vouchers.find((v) => v.bill_id === id && !v.cancelled_at);
  if (edit) return <BillForm bill={b} onDone={() => setEdit(false)} />;
  return (
    <Page title={vendor.name} back="all">
      {b.cancelled_at && <Err>Cancelled: {b.cancel_reason}</Err>}
      <Photos paths={b.photos} />
      <p className="sum">{rs(b.total_p)}</p>
      <dl className="facts">
        <div><dt>Site</dt><dd><a href={`#costs-${b.site_id}`}>{name.site(b.site_id)}</a></dd></div>
        <div><dt>Vendor</dt><dd><a href={`#vendor-${vendor.id}`}>{vendor.name}</a></dd></div>
        <div><dt>Bill number</dt><dd>{b.bill_no || "None"}</dd></div>
        <div><dt>Bill date</dt><dd>{fullDay(b.bill_date)}</dd></div>
        <div><dt>Payment</dt><dd>{paid ? <a href={`#voucher-${paid.id}`}>{MODES[paid.mode]}, voucher {voucherNo(paid)}</a> : "Added to what is owed"}</dd></div>
        {b.note && <div><dt>Note</dt><dd>{b.note}</dd></div>}
      </dl>
      {b.lines.length > 0 && <><h2>Items</h2><ul className="split">{b.lines.map((l, i) => <li key={i}><span>{l.name || "Item"}</span><b>{l.amount != null && rs(Math.round(l.amount * 100))}</b><small>{l.qty != null && `${l.qty} ${l.unit}`}{l.rate != null && ` at ${rs(Math.round(l.rate * 100))}`}</small></li>)}</ul><Sum label="Items add up to">{rs(b.lines.reduce((n, l) => n + Math.round((l.amount ?? 0) * 100), 0))}</Sum></>}
      {full && !b.cancelled_at && <Deliveries billId={id} siteId={b.site_id} />}
      <By x={b} />
      {!b.cancelled_at && <div className="acts"><Btn onClick={() => setEdit(true)}><Icon name="edit" />Edit bill</Btn>{me.role === "owner" && <Cancel kind="bill" id={id} what="Bill" />}</div>}
    </Page>
  );
}

export function VoucherView({ id }: { id: string }) {
  const { data, me } = useApp();
  const [edit, setEdit] = useState(false);
  const name = useNames();
  const v = data.vouchers.find((x) => x.id === id);
  if (!v) return <Page title="Voucher" back="all"><Empty>This voucher is not in the list.</Empty></Page>;
  if (edit) return <VoucherForm voucher={v} onDone={() => setEdit(false)} />;
  return (
    <Page title={`Voucher ${voucherNo(v)}`} back="all">
      {v.cancelled_at && <Err>Cancelled: {v.cancel_reason}</Err>}
      <VoucherPaper v={v} site={name.site(v.site_id)} by={data.members.find((m) => m.id === v.created_by)?.name ?? ""} />
      {v.photos.length > 0 && <><h2>Signed voucher or payment proof</h2><Photos paths={v.photos} /></>}
      <p className="hint">{v.vendor_id && <a href={`#vendor-${v.vendor_id}`}>Open {v.paid_to}'s ledger</a>}{v.vendor_id && v.site_id && " · "}{v.site_id && <a href={`#costs-${v.site_id}`}>Open the site ledger</a>}</p>
      {v.bill_id ? <p className="hint">Made from <a href={`#bill-${v.bill_id}`}>the bill it paid</a>. Change it there.</p>
        : !v.cancelled_at && <div className="acts"><Btn onClick={() => setEdit(true)}><Icon name="edit" />Edit or add photo</Btn>{me.role === "owner" && <Cancel kind="voucher" id={id} what="Voucher" />}</div>}
      <By x={v} />
    </Page>
  );
}

export function Waiting() {
  const { waiting, refreshWaiting, sendNow } = useApp();
  return (
    <Page title="Waiting to send" back="">
      <p className="hint">These are safe on this phone and go by themselves when there is signal. Keep the app installed until this list is empty.</p>
      {waiting.length ? <ul className="rows">{waiting.map((j) => (
        <li key={j.id}><div><span className="grow"><b>{j.label}</b><small>{j.error ? `Not accepted: ${j.error}` : `Saved ${day(new Date(j.created).toISOString())}`}</small></span>
          {j.error && <><Btn onClick={async () => { await backend.retry(j); sendNow(); }}>Try again</Btn><Btn kind="danger" onClick={async () => { await backend.discard(j.id); refreshWaiting(); }}>Remove</Btn></>}</div></li>))}</ul>
        : <Empty>Everything has been sent.</Empty>}
      {waiting.some((j) => !j.error) && <Btn className="wide" onClick={sendNow}>Send now</Btn>}
    </Page>
  );
}
