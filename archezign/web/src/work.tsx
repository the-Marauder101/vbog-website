// Materials, contractor work and snags on a site. The site asks or reports; the office decides.
//   Material: asked, approved, delivered, then matched to its bill.
//   Work done: reported by the site with a quantity; approving it with a rate makes the contractor's bill, so it is in both ledgers.
//   Snag: open, fixed with a photo, checked and closed. Handover cannot be signed off while any is open.
import { useRef, useState } from "react";
import { backend } from "./backend";
import { useApp } from "./App";
import { day, digits, fullDay, go, rs, shrink, toPaise, today } from "./lib";
import { stateWords, waits, type Task, type TaskKind } from "./plan";
import { isOffice, photoName, SitePage } from "./sites";
import { Btn, Empty, Err, Field, Icon, NameIn, Page, PhotoButtons, Photos, Seg } from "./ui";

const KINDS: [TaskKind, string, string][] = [["material", "Material", "Ask for material"], ["labour", "Work done", "Report work done"], ["snag", "Snags", "Add a snag"]];
const amount = (t: Task) => [t.qty, t.unit].filter(Boolean).join(" ");

export function SiteWork({ id }: { id: string }) {
  const { data, me } = useApp(), office = isOffice(me.role);
  const all = data.tasks.filter((t) => t.site_id === id), mine = (k: TaskKind) => all.filter((t) => t.kind === k), open = (k: TaskKind) => mine(k).filter((t) => waits(t)).length;
  const [kind, setKind] = useState<TaskKind>(() => KINDS.find(([k]) => office && open(k))?.[0] ?? "material");
  const list = mine(kind).sort((a, b) => Number(!waits(a)) - Number(!waits(b)) || b.created_at.localeCompare(a.created_at));
  return (
    <SitePage id={id} tab="work">{() => (<>
      <Seg label="Show" value={kind} options={KINDS.map(([k, l]) => [k, open(k) ? `${l} (${open(k)})` : l])} onChange={setKind} />
      <a className="btn main wide" href={`#new${kind}-${id}`}><Icon name="add" />{KINDS.find(([k]) => k === kind)![2]}</a>
      {list.length ? <ul className="rows gap">{list.map((t) => <li key={t.id} className={t.state === "refused" ? "off" : ""}><a href={`#task-${t.id}`}><span className="grow"><b>{t.what}</b><small>{[amount(t), t.who, t.need_by && t.state !== "done" && `needed by ${day(t.need_by)}`].filter(Boolean).join(", ") || day(t.created_at)}</small></span><span className="amt"><b className={waits(t) ? "" : "paid"}>{stateWords(t)}</b></span></a></li>)}</ul>
        : <Empty>{kind === "material" ? "Nothing asked for yet." : kind === "labour" ? "No contractor work reported yet." : "No snags."}</Empty>}
    </>)}</SitePage>
  );
}

export function NewTask({ kind, siteId }: { kind: TaskKind; siteId: string }) {
  const { data, reload, say } = useApp();
  const id = useRef(crypto.randomUUID()), [f, setF] = useState({ what: "", qty: "", unit: kind === "labour" ? "sqft" : "", who: "", need: "" }), [blobs, setBlobs] = useState<Blob[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p }), site = data.sites.find((s) => s.id === siteId);
  const names = [...new Set([...data.vendors.map((v) => v.name), ...data.tasks.map((t) => t.who)])].filter(Boolean);
  const missing = !f.what.trim() ? "Say what it is" : kind !== "snag" && !Number(f.qty) ? "Add the quantity" : kind === "labour" && !f.who.trim() ? "Add the contractor" : kind !== "material" && !blobs.length ? "Add a photo" : "";
  const save = async () => { setBusy(true); setError(""); try { const paths = blobs.map((b, i) => photoName(siteId, i, b));
    const r = await backend.saveTask({ id: id.current, site_id: siteId, kind, what: f.what.trim(), qty: f.qty ? Number(f.qty) : null, unit: f.unit.trim(), who: f.who.trim(), need_by: f.need || null, photos: paths }, blobs.map((blob, i) => ({ path: paths[i], blob })));
    await reload(); say(r.queued ? "Saved on this phone. It goes when there is signal." : "Sent to the office"); go(`work-${siteId}`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <Page title={KINDS.find(([k]) => k === kind)![2]} back={`work-${siteId}`}><div className="narrow"><p className="where">{site?.name}</p>
      {kind === "labour" && <Field label="Contractor or team"><NameIn id="t-who" value={f.who} onChange={(who) => set({ who })} names={names} /></Field>}
      <Field label={kind === "material" ? "What is needed" : kind === "labour" ? "Work finished" : "What is wrong, and where"}><textarea id="t-what" rows={2} value={f.what} onChange={(e) => set({ what: e.target.value })} placeholder={kind === "material" ? "BWP ply 19 mm" : kind === "labour" ? "False ceiling, living room" : "Master bedroom: wardrobe door does not close"} /></Field>
      {kind !== "snag" && <div className="cols"><Field label="Quantity"><input id="t-qty" inputMode="decimal" value={f.qty} onChange={(e) => set({ qty: digits(e.target.value) })} /></Field>
        <Field label="Unit"><select id="t-unit" value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{(kind === "labour" ? ["sqft", "rft", "nos", "person-days", "job"] : ["", "nos", "sheets", "bags", "sqft", "rft", "kg", "boxes", "litres"]).map((u) => <option key={u} value={u}>{u || "Pick one"}</option>)}</select></Field></div>}
      {kind === "material" && <Field label="Needed by (optional)"><input id="t-need" type="date" min={today()} value={f.need} onChange={(e) => set({ need: e.target.value })} /></Field>}
      <Shots blobs={blobs} setBlobs={setBlobs} />
      <Err>{error}</Err><Btn kind="main" className="wide" disabled={busy || !!missing} onClick={save}>{busy ? "Sending…" : missing || "Send to the office"}</Btn></div></Page>
  );
}
function Shots({ blobs, setBlobs }: { blobs: Blob[]; setBlobs: (f: (b: Blob[]) => Blob[]) => void }) {
  return <><Photos blobs={blobs} onRemove={(i) => setBlobs((b) => b.filter((_, j) => j !== i))} /><PhotoButtons quiet label="Take a photo" onFiles={async (x) => { const s = await Promise.all(x.map((y) => shrink(y, 1600))); setBlobs((b) => [...b, ...s]); }} />
    {backend.samplePhoto && !blobs.length && <button type="button" className="link" onClick={async () => { const b = await backend.samplePhoto!(); setBlobs(() => [b]); }}>Use a sample photo</button>}</>;
}

export function TaskView({ id }: { id: string }) {
  const { data, me, reload, say } = useApp(), office = isOffice(me.role), t = data.tasks.find((x) => x.id === id);
  const [note, setNote] = useState(""), [rate, setRate] = useState(""), [blobs, setBlobs] = useState<Blob[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  if (!t) return <Page title="Site work" back="sites"><Empty>This is not in the list.</Empty></Page>;
  const site = data.sites.find((s) => s.id === t.site_id), bill = data.bills.find((b) => b.id === t.bill_id), who = data.members.find((m) => m.id === t.created_by)?.name ?? "someone";
  const move = async (to: Task["state"], done: string) => { setBusy(true); setError(""); try { const paths = blobs.map((b, i) => photoName(t.site_id, i, b)); await backend.moveTask(id, { to, note: note.trim(), photos: paths, rate_p: toPaise(rate) }, blobs.map((blob, i) => ({ path: paths[i], blob }))); await reload(); say(done); setBlobs([]); setNote(""); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const cost = Math.round((t.qty ?? 0) * toPaise(rate)), why = <Field label="Note"><input id="t-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Needed if you say no" /></Field>;
  const no = (label: string, to: Task["state"], done: string) => <Btn disabled={busy || !note.trim()} onClick={() => move(to, done)}>{label}</Btn>;
  return (
    <Page title={t.what} back={`work-${t.site_id}`}><div className="narrow"><p className="where">{site?.name}</p>
      <dl className="facts"><div><dt>Status</dt><dd>{stateWords(t)}</dd></div>{amount(t) && <div><dt>Quantity</dt><dd>{amount(t)}</dd></div>}{t.who && <div><dt>Contractor</dt><dd>{t.who}</dd></div>}{t.need_by && <div><dt>Needed by</dt><dd>{fullDay(t.need_by)}</dd></div>}
        <div><dt>Sent by</dt><dd>{who}, {day(t.created_at)}</dd></div>{t.done_on && <div><dt>{t.kind === "snag" ? "Fixed" : "Delivered"}</dt><dd>{fullDay(t.done_on)}</dd></div>}{t.note && <div><dt>Note</dt><dd>{t.note}</dd></div>}
        {office && t.state !== "refused" && (bill || (t.kind === "material" && t.state === "done")) && <div><dt>Bill</dt><dd>{bill ? <a href={`#bill-${bill.id}`}>{bill.bill_no || "Bill"}, {rs(bill.total_p)}</a> : "Not matched yet. Open the vendor's bill and tick this delivery."}</dd></div>}</dl>
      {t.photos.length > 0 && <Photos paths={t.photos} />}
      {t.state === "open" && t.kind === "material" && office && <section className="ask"><h2>Approve this request?</h2>{why}<div className="acts"><Btn kind="main" disabled={busy} onClick={() => move("approved", "Approved")}>Approve</Btn>{no("Say no", "refused", "Turned down")}</div></section>}
      {t.state === "approved" && t.kind === "material" && <section className="ask"><h2>Has it reached the site?</h2><p>Check the quantity and take a photo of the material or the challan.</p><Shots blobs={blobs} setBlobs={setBlobs} /><Field label="Short or damaged? (optional)"><input id="t-short" value={note} onChange={(e) => setNote(e.target.value)} /></Field><Btn kind="main" className="wide" disabled={busy || !blobs.length} onClick={() => move("done", "Delivery recorded")}>{blobs.length ? "It is delivered" : "Add a photo"}</Btn></section>}
      {t.state === "open" && t.kind === "labour" && office && <section className="ask"><h2>Approve this work for payment?</h2><Field label={`Rate per ${t.unit || "unit"} (₹)`} hint={cost > 0 && `${rs(cost)} is added to what is owed to ${t.who}`}><input id="t-rate" className="money" inputMode="decimal" value={rate} onChange={(e) => setRate(digits(e.target.value))} /></Field>{why}<div className="acts"><Btn kind="main" disabled={busy || !cost} onClick={() => move("approved", "Approved, and added to the ledgers")}>Approve</Btn>{no("Say no", "refused", "Turned down")}</div></section>}
      {t.state === "open" && t.kind === "snag" && <section className="ask"><h2>Is it fixed?</h2><Shots blobs={blobs} setBlobs={setBlobs} /><Btn kind="main" className="wide" disabled={busy || !blobs.length} onClick={() => move("done", "Marked fixed")}>{blobs.length ? "It is fixed" : "Add a photo of the repair"}</Btn></section>}
      {t.state === "done" && t.kind === "snag" && office && <section className="ask"><h2>Is the repair good?</h2>{why}<div className="acts"><Btn kind="main" disabled={busy} onClick={() => move("closed", "Snag closed")}>Close the snag</Btn>{no("Not yet", "open", "Sent back to the site")}</div></section>}
      <Err>{error}</Err></div></Page>
  );
}

/** On a bill: which deliveries it covers. */
export function Deliveries({ billId, siteId }: { billId: string; siteId: string }) {
  const { data, reload } = useApp(), [error, setError] = useState("");
  const list = data.tasks.filter((t) => t.kind === "material" && t.site_id === siteId && t.state === "done" && (!t.bill_id || t.bill_id === billId));
  if (!data.tasks.some((t) => t.kind === "material" && t.site_id === siteId)) return null;
  const flip = async (t: Task) => { try { await backend.matchBill(t.id, t.bill_id ? null : billId); await reload(); } catch (e) { setError((e as Error).message); } };
  return <section><h2>Deliveries this bill covers</h2>{list.length ? list.map((t) => <label key={t.id} className="tick"><input type="checkbox" checked={!!t.bill_id} onChange={() => flip(t)} /> {t.what}{amount(t) && `, ${amount(t)}`}, delivered {day(t.done_on!)}{t.note && ` (${t.note})`}</label>)
    : <p className="twin">No delivery is recorded at this site that is still without a bill. Check that the material arrived before paying.</p>}<Err>{error}</Err></section>;
}
