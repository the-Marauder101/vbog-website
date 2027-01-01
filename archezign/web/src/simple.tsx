// The bills-only view: the home, sites and vendors pages for somebody who just records bills and vouchers.
// Everything else is in the full app, one button away. Both views show the same saved entries.
import { useState } from "react";
import { backend } from "./backend";
import { useApp } from "./App";
import { entriesOf, totals, withBalance, type Site } from "./ledger";
import { rs, today } from "./lib";
import { List, saveSheet, Split, useNames, VendorList } from "./screens";
import { Btn, Empty, Entries, Err, Field, Icon, Page, PhotoButtons, Seg, Sheet, Totals } from "./ui";

export function SimpleHome() {
  const { data, me, waiting, startBill, setFull } = useApp();
  const rows = entriesOf(data), live = rows.filter((r) => !r.cancelled);
  const due = data.vendors.reduce((s, v) => s + Math.max(0, totals(rows.filter((r) => r.vendor === v.id), v.opening_p).due), 0);
  const month = totals(live.filter((r) => r.date.startsWith(today().slice(0, 7)))).cost;
  const name = useNames();
  return (
    <main className="page home">
      <section className="hero">
        <h1>{me.name ? `Hello, ${me.name.split(" ")[0]}` : "Archezign bills"}</h1>
        <PhotoButtons big onFiles={startBill} />
        {backend.sample && <button type="button" className="btn" onClick={async () => startBill([new File([await (await fetch("sample-bill.jpg")).blob()], "sample-bill.jpg", { type: "image/jpeg" })])}><Icon name="search" />Try it with a sample bill</button>}
        <a className="btn" href="#newvoucher"><Icon name="receipt_long" />Make a cash voucher</a>
      </section>
      {waiting.length > 0 && <a className="notice" href="#waiting"><Icon name="cloud_off" />{waiting.some((j) => j.error) ? "Some entries could not be sent. Tap to see." : `${waiting.length} saved on this phone, waiting for signal`}</a>}
      <dl className="pair">
        <a href="#vendors"><dt>Owed to vendors</dt><dd>{rs(due)}</dd></a>
        <a href="#sites"><dt>Spent this month</dt><dd>{rs(month)}</dd></a>
      </dl>
      <button type="button" className="tofull" onClick={() => setFull(true)}><span><b>Go to full app</b><small>Site progress, client payments, site reports</small></span><Icon name="chevron_right" /></button>
      <h2>Latest entries</h2>
      <Entries rows={[...rows].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6)} sub={(e) => ({ title: e.who, note: name.site(e.site) })} />
    </main>
  );
}

export function SimpleSites() {
  const { data } = useApp();
  const rows = entriesOf(data);
  const [adding, setAdding] = useState(false);
  const item = (s: Site) => { const t = totals(rows.filter((r) => r.site === s.id)); return { id: s.id, href: `#site-${s.id}`, name: s.name, note: `${rs(t.cost)} spent`, due: t.due }; };
  const open = data.sites.filter((s) => s.active), closed = data.sites.filter((s) => !s.active);
  return (
    <Page title="Sites" right={<Btn onClick={() => setAdding(true)}><Icon name="add" />Add</Btn>}>
      {open.length ? <List items={open.map(item)} /> : <Empty>No sites yet. Add the first one.</Empty>}
      {closed.length > 0 && <><h2>Finished sites</h2><List items={closed.map(item)} /></>}
      {adding && <SiteSheet onClose={() => setAdding(false)} />}
    </Page>
  );
}

function SiteSheet({ site, onClose }: { site?: Site; onClose: () => void }) {
  const { reload } = useApp();
  const [name, setName] = useState(site?.name ?? "");
  const [active, setActive] = useState<"yes" | "no">(site?.active === false ? "no" : "yes");
  const [error, setError] = useState("");
  const save = async () => {
    try { await (site ? backend.editSite(site.id, { name, active: active === "yes" }) : backend.addSite(crypto.randomUUID(), name)); await reload(); onClose(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={site ? "Edit site" : "Add a site"} onClose={onClose}>
      <Field label="Site name"><input id="site-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      {site && <Seg label="Status" value={active} options={[["yes", "Running"], ["no", "Finished"]]} onChange={setActive} />}
      <Err>{error}</Err><Btn kind="main" className="wide" disabled={!name.trim()} onClick={save}>Save site</Btn>
    </Sheet>
  );
}

export function SimpleSiteLedger({ id }: { id: string }) {
  const { data } = useApp();
  const [edit, setEdit] = useState(false);
  const name = useNames();
  const site = data.sites.find((s) => s.id === id);
  if (!site) return <Page title="Site" back="sites"><Empty>This site is not in the list.</Empty></Page>;
  const rows = withBalance(entriesOf(data).filter((r) => r.site === id));
  const shared = totals(entriesOf(data).filter((r) => r.site === null)).paid;
  return (
    <Page title={site.name} back="sites" right={<button className="round" aria-label="Edit site" onClick={() => setEdit(true)}><Icon name="edit" /></button>}>
      <Totals {...totals(rows)} />
      {shared > 0 && <p className="hint">{rs(shared)} was paid to vendors for several sites together. Those payments are in the vendor ledgers, not here.</p>}
      <Split rows={rows} by="vendor" title="By vendor" />
      <div className="bar"><h2>Site ledger</h2>{!backend.sample && rows.length > 0 && <Btn kind="quiet" onClick={() => saveSheet(site.name, rows, name.site)}><Icon name="download" />Excel</Btn>}</div>
      <Entries rows={rows} sub={(e) => ({ title: e.who, note: e.what })} />
      {edit && <SiteSheet site={site} onClose={() => setEdit(false)} />}
    </Page>
  );
}

export function SimpleVendors() { return <Page title="Vendors"><VendorList /></Page>; }
