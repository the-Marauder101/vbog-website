// A new bill: which site, then check what was read, then save. Also edits a saved bill.
import { useEffect, useMemo, useRef, useState } from "react";
import { backend, type BillIn } from "./backend";
import { CHANGED, useApp } from "./App";
import { duplicatesOf, type Bill, type Line, type Mode } from "./ledger";
import { day, digits, go, rs, shrink, today, toPaise } from "./lib";
import { markOf, samePicture } from "./marks";
import { readBill, type Reading } from "./reader";
import { Btn, Err, Field, Icon, NameIn, Page, PhotoButtons, Photos, Seg } from "./ui";

type Form = { site_id: string; vendor: string; gstin: string; bill_no: string; date: string; total: string; paid: Mode | ""; note: string; lines: LineText[] };
type LineText = { name: string; qty: string; unit: string; rate: string; amount: string };
const text = (n: number | null) => (n == null ? "" : String(n));
const num = (s: string) => (s.trim() && Number.isFinite(Number(s)) ? Number(s) : null);
const toText = (l: Line): LineText => ({ name: l.name, qty: text(l.qty), unit: l.unit, rate: text(l.rate), amount: text(l.amount) });
const LAST = "az-last-site";
const remembered = () => { try { return localStorage.getItem(LAST) ?? ""; } catch { return ""; } };

export function SitePicker({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const { data, reload } = useApp();
  const [name, setName] = useState<string | null>(null), [error, setError] = useState("");
  const last = remembered();
  const sites = data.sites.filter((s) => s.active || s.id === value).sort((a, b) => Number(b.id === last) - Number(a.id === last) || a.name.localeCompare(b.name));
  const add = async () => {
    const id = crypto.randomUUID();
    try { await backend.addSite(id, name!); await reload(); setName(null); onPick(id); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="pick">
      {sites.map((s) => <button type="button" key={s.id} className={s.id === value ? "on" : ""} onClick={() => onPick(s.id)}><Icon name={s.id === value ? "check_circle" : "location_on"} /><span>{s.name}</span>{s.id === last && s.id !== value && <small>Last used</small>}</button>)}
      {name === null ? <button type="button" className="new" onClick={() => setName("")}><Icon name="add" /><span>Add a new site</span></button>
        : <div className="add"><input id="new-site" value={name} placeholder="Site name" aria-label="New site name" autoFocus onChange={(e) => setName(e.target.value)} /><Btn kind="main" disabled={!name.trim()} onClick={add}>Add</Btn></div>}
      <Err>{error}</Err>
    </div>
  );
}

export function BillForm({ bill, files = [], onDone }: { bill?: Bill; files?: File[]; onDone?: () => void }) {
  const { data, waiting, reload, say, startBill, changed } = useApp(), [opened] = useState(data);
  const paidNow = bill && data.vouchers.find((v) => v.bill_id === bill.id && !v.cancelled_at);
  const id = useRef(bill?.id ?? crypto.randomUUID());
  const [step, setStep] = useState<"site" | "check" | "done">(bill ? "check" : "site");
  const [f, setF] = useState<Form>({
    site_id: bill?.site_id ?? "", vendor: data.vendors.find((v) => v.id === bill?.vendor_id)?.name ?? "", gstin: "", bill_no: bill?.bill_no ?? "", date: bill?.bill_date ?? "",
    total: bill ? String(bill.total_p / 100) : "", paid: paidNow?.mode ?? "", note: bill?.note ?? "", lines: bill?.lines.map(toText) ?? [],
  });
  const touched = useRef(new Set<keyof Form>());
  const set = (p: Partial<Form>) => { (Object.keys(p) as (keyof Form)[]).forEach((k) => touched.current.add(k)); setF((x) => ({ ...x, ...p })); };
  const [blobs, setBlobs] = useState<Blob[]>([]), [marks, setMarks] = useState<string[]>([]);
  const [read, setRead] = useState<Reading | null>(null);
  const [reading, setReading] = useState<"" | "busy" | "failed" | "pdf">("");
  const [showItems, setShowItems] = useState(false);
  const [sure, setSure] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [queued, setQueued] = useState(false);
  const turn = useRef(0);

  const add = async (more: File[], have: Blob[]) => {
    const mine = ++turn.current;
    const all = [...have, ...await Promise.all(more.map((x) => shrink(x)))];
    setBlobs(all);
    const images = all.filter((b) => b.type.startsWith("image/"));
    setReading(images.length ? "busy" : all.length ? "pdf" : "");
    const now = await Promise.all(all.map(markOf));
    if (mine !== turn.current) return;             // another page was added meanwhile
    setMarks(now);
    if (!images.length) return;
    try {
      const r = await readBill(images, data.vendors, data.sites.map((s) => s.name), today());
      if (mine !== turn.current) return;
      setRead(r); setReading("");
      const got: Partial<Form> = { vendor: r.vendor, gstin: r.gstin, bill_no: r.billNo, date: r.date, total: r.total ? String(r.total) : "", lines: r.lines.map(toText) };
      for (const k of touched.current) delete got[k];
      setF((x) => ({ ...x, ...got }));
    } catch (e) { console.warn(e); if (mine === turn.current) setReading("failed"); }
  };
  useEffect(() => { if (files.length) add(files, []); }, []);

  const total_p = toPaise(f.total);
  const lines = f.lines.filter((l) => l.name.trim() || l.amount).map((l) => ({ name: l.name.trim(), qty: num(l.qty), unit: l.unit, rate: num(l.rate), amount: num(l.amount) }));
  const queuedBills = useMemo(() => waiting.filter((j) => j.fn === "save_bill").map((j) => j.args.p as BillIn), [waiting]);
  const twin = duplicatesOf(data, { id: id.current, vendor: f.vendor, bill_no: f.bill_no, bill_date: f.date, total_p, lines, marks }, samePicture, queuedBills)[0];
  const site = data.sites.find((s) => s.id === f.site_id)?.name ?? "";
  const missing = !f.vendor.trim() ? "the vendor" : !total_p ? "the total" : !f.date ? "the bill date" : !f.site_id ? "the site" : "";
  const items = f.lines.reduce((s, l) => s + (num(l.amount) ?? 0), 0);

  const save = async () => {
    setBusy(true); setError("");
    try {
      const names = blobs.map((b, i) => `${id.current}/${Date.now()}-${i}.${b.type === "application/pdf" ? "pdf" : (b.type.split("/")[1] || "jpeg").replace("jpeg", "jpg")}`);
      const p: BillIn = {
        id: id.current, site_id: f.site_id, vendor_name: f.vendor.trim(), gstin: f.gstin, bill_no: f.bill_no.trim(), bill_date: f.date, total_p, paid_mode: f.paid, note: f.note.trim(),
        lines, photos: [...(bill?.photos ?? []), ...names], marks: [...(bill?.marks ?? []), ...(await Promise.all(blobs.map(markOf))).filter(Boolean)], ...(read ? { reading: read } : {}),
      };
      if (bill && await changed((d) => d.bills.find((x) => x.id === bill.id), opened)) throw new Error(CHANGED);
      const r = await backend.saveBill(p, blobs.map((blob, i) => ({ path: names[i], blob })));
      try { localStorage.setItem(LAST, f.site_id); } catch { /* only a convenience */ }
      await reload();
      if (bill) { say(r.queued ? "Saved on this phone. It will be sent when there is signal." : "Bill saved"); onDone?.(); return; }
      setQueued(r.queued); setStep("done"); window.scrollTo(0, 0);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (step === "site") return (
    <Page title="Which site is this bill for?" back="">
      <Photos blobs={blobs} />
      {reading === "busy" && <p className="reading"><i />Reading the bill while you choose</p>}
      <SitePicker value={f.site_id} onPick={(s) => { set({ site_id: s }); setStep("check"); window.scrollTo(0, 0); }} />
    </Page>
  );

  if (step === "done") {
    const vendor = data.vendors.find((v) => v.name.toLowerCase() === f.vendor.trim().toLowerCase());
    return (
      <Page title={queued ? "Saved on this phone" : "Bill saved"} back="">
        <div className="done"><Icon name={queued ? "cloud_off" : "check_circle"} size={48} /><p className="sum">{rs(total_p)}</p>
          {queued ? <p>There is no signal. The bill and its photo will be sent by themselves, then appear in both ledgers.</p> : <p>Added to both ledgers{f.paid ? ", with a voucher for the payment" : ""}:</p>}</div>
        {!queued && <ul className="rows">
          <li><a href={`#costs-${f.site_id}`}><Icon name="location_on" /><span className="grow"><b>{site}</b><small>Site ledger</small></span><Icon name="chevron_right" /></a></li>
          {vendor && <li><a href={`#vendor-${vendor.id}`}><Icon name="storefront" /><span className="grow"><b>{vendor.name}</b><small>Vendor ledger, all sites</small></span><Icon name="chevron_right" /></a></li>}
        </ul>}
        <h2>Next bill</h2>
        <PhotoButtons onFiles={startBill} />
      </Page>
    );
  }

  const check = (k: "vendor" | "bill_no" | "date" | "total", got: boolean) => read && !touched.current.has(k) ? (got ? "" : "Not read. Please fill it in from the photo.") : "";
  return (
    <Page title={bill ? "Edit bill" : "Check the bill"} back={bill ? undefined : ""}>
      <div className="two">
        <div>
          <Photos blobs={blobs} paths={bill?.photos} onRemove={(i) => { const left = blobs.filter((_, j) => j !== i); setBlobs(left); setMarks(marks.filter((_, j) => j !== i)); }} />
          {reading === "busy" && <p className="reading"><i />Reading the bill. The first time on a phone takes a minute or two.</p>}
          {reading === "failed" && <p className="hint">The photo could not be read. Fill in the four boxes from the bill; the photo is still saved.</p>}
          {reading === "pdf" && <p className="hint">PDF bills are saved but not read yet. Fill in the four boxes.</p>}
          <PhotoButtons quiet label={blobs.length || bill?.photos.length ? "Add a page" : "Add a photo"} onFiles={(x) => add(x, blobs)} />
        </div>
        <div>
          <Field label="Vendor" warn={check("vendor", !!f.vendor)} hint={read && !touched.current.has("vendor") && f.vendor ? (read.knownVendor ? "Already in your vendor list" : "New vendor. Check the spelling, it becomes the ledger name.") : ""}>
            <NameIn id="vendor" value={f.vendor} onChange={(vendor) => set({ vendor })} names={data.vendors.map((v) => v.name)} /></Field>
          <Field label="Total to pay (₹)" warn={check("total", !!f.total) || (read && !read.addsUp && !touched.current.has("total") && "Not sure of this one. Compare it with the photo.")} hint={read?.addsUp && !touched.current.has("total") && "Matches the items on the bill"}>
            <input id="total" className="money" inputMode="decimal" value={f.total} onChange={(e) => { set({ total: digits(e.target.value) }); setSure(""); }} /></Field>
          <div className="cols">
            <Field label="Bill number" warn={check("bill_no", !!f.bill_no) && "Not read. Leave empty if there is none."}><input id="bill-no" value={f.bill_no} onChange={(e) => { set({ bill_no: e.target.value }); setSure(""); }} /></Field>
            <Field label="Bill date" warn={check("date", !!f.date)}><input id="bill-date" type="date" max={today()} value={f.date} onChange={(e) => { set({ date: e.target.value }); setSure(""); }} /></Field>
          </div>
          <Field label="Site"><select id="site" value={f.site_id} onChange={(e) => set({ site_id: e.target.value })}>{data.sites.filter((s) => s.active || s.id === f.site_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Seg label="Paid already?" value={f.paid} options={[["", "Not yet"], ["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank"]]} onChange={(paid) => set({ paid })} />
          {f.paid && <p className="hint">A payment voucher will be made for {total_p ? rs(total_p) : "the total"}.</p>}

          <button type="button" className="fold" aria-expanded={showItems} onClick={() => setShowItems(!showItems)}><span>Items ({f.lines.length})</span><b>{items > 0 && rs(Math.round(items * 100))}</b><Icon name="chevron_right" /></button>
          {showItems && <div className="items">
            {f.lines.map((l, i) => {
              const edit = (p: Partial<LineText>) => set({ lines: f.lines.map((x, j) => (j === i ? { ...x, ...p } : x)) });
              return <div key={i}>
                <input value={l.name} placeholder="Item" aria-label={`Item ${i + 1} name`} onChange={(e) => edit({ name: e.target.value })} />
                <input value={l.qty} placeholder="Qty" inputMode="decimal" aria-label={`Item ${i + 1} quantity`} onChange={(e) => edit({ qty: digits(e.target.value) })} />
                <input value={l.rate} placeholder="Rate" inputMode="decimal" aria-label={`Item ${i + 1} rate`} onChange={(e) => edit({ rate: digits(e.target.value) })} />
                <input value={l.amount} placeholder="Amount" inputMode="decimal" aria-label={`Item ${i + 1} amount`} onChange={(e) => edit({ amount: digits(e.target.value) })} />
                <button type="button" className="round" aria-label={`Remove item ${i + 1}`} onClick={() => set({ lines: f.lines.filter((_, j) => j !== i) })}><Icon name="close" size={20} /></button>
              </div>;
            })}
            {read && read.charges.length > 0 && <p className="hint">Also on the bill: {read.charges.map((c) => `${c.label} ${rs(Math.round(c.value * 100))}`).join(", ")}</p>}
            <Btn onClick={() => set({ lines: [...f.lines, { name: "", qty: "", unit: "", rate: "", amount: "" }] })}><Icon name="add" />Add an item</Btn>
          </div>}
          <Field label="Note (optional)"><input id="note" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>

          {twin && reading !== "busy" && <div className="twin" role="alert"><p><Icon name="warning" /><span>{twin.samePhoto ? "This photo looks the same as one already saved" : "This looks like a bill you already saved"}: {twin.vendor}, {twin.bill_no ? `number ${twin.bill_no}, ` : ""}{day(twin.bill_date)}, {rs(twin.total_p)}, {data.sites.find((s) => s.id === twin.site_id)?.name}.</span></p>
            {twin.photos.length > 0 && <><small>The saved bill. Tap to compare.</small><Photos paths={twin.photos} /></>}
            <label><input type="checkbox" checked={sure === twin.id} onChange={(e) => setSure(e.target.checked ? twin.id : "")} /> It is a different bill, save it too</label>
            {!bill && <Btn onClick={() => go("home")}>Same bill, don't save</Btn>}</div>}
          <Err>{error}</Err>
          <div className="save">
            <Btn kind="main" className="wide" disabled={busy || !!missing || (!!twin && sure !== twin.id) || reading === "busy"} onClick={save}>{busy ? "Saving…" : reading === "busy" ? "Reading the bill…" : missing ? `Fill in ${missing}` : bill ? "Save changes" : `Save to ${site}`}</Btn>
            {reading === "busy" && <Btn kind="quiet" className="wide" onClick={() => { turn.current++; setReading(""); }}>Don't wait, I'll type it</Btn>}
            {bill && <Btn kind="quiet" className="wide" onClick={onDone}>Leave as it was</Btn>}
          </div>
        </div>
      </div>
    </Page>
  );
}
export const NewBill = ({ files }: { files: File[] }) => files.length ? <BillForm files={files} /> : (
  <Page title="Add a bill" back=""><PhotoButtons big onFiles={useApp().startBill} /><p className="hint">Lay the bill flat in good light and fill the frame with it. <button type="button" className="link" onClick={() => go("typebill")}>No photo? Type it in</button></p></Page>);
