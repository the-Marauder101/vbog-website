// Goods in. For the person at the door: what to tick now, what was sent back, what is still missing, past notes.
// For Nawaz and admins: delivery notes to check, everything missing or returned, and every note with its photos.
import { useEffect, useState } from "react";
import { useMasters } from "../data";
import { useMyPlaces } from "../common";
import { REASON } from "../claim";
import { addDays, businessDate, day, go, isBoss, nm, photoPath, q, qty, rpc, rs, rs0, sb, seesAll, shrinkImage, signedUrl, useLang, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { send } from "../outbox";
import { ClaimList } from "./Claims";
import { Btn, CameraBtn, Chip, Choice, Empty, Err, Field, Icon, KV, Loading, NumIn, Page, PageLoading, Photos, Section, Select, Sheet, Tabs, TextIn, toast, type Tone } from "../ui";

export const REVIEW: Record<string, { label: [string, string?, string?]; tone: Tone }> = {
  waiting: { label: ["To check", "जाँच बाकी", "சரிபார்க்க வேண்டும்"], tone: "wait" },
  approved: { label: ["Approved", "मंज़ूर", "அங்கீகரிக்கப்பட்டது"], tone: "ok" },
  flagged: { label: ["Flagged", "ध्यान दें", "கவனிக்கவும்"], tone: "bad" },
  denied: { label: ["Sent back", "वापस भेजा", "திருப்பி அனுப்பப்பட்டது"], tone: "bad" },
};

export default function Goods({ tab }: { tab?: string }) {
  const me = useMe();
  return seesAll(me.role) ? <Office tab={tab ?? "check"} /> : <Door />;
}

function NoteCard({ n }: { n: Row }) {
  const t = useT();
  const m = useMasters();
  return (
    <a href={`#/note/${n.id}`} className="card link">
      <span className="bill-card-top"><strong>{n.from_name ?? t("Unknown vendor", "विक्रेता पता नहीं", "தெரியாத விற்பனையாளர்")}</strong><span className="amt">{n.total_p != null ? rs0(n.total_p) : ""}</span></span>
      <span className="muted small">{t("Note", "नोट", "குறிப்பு")} {n.note_no} · {m.byId.get(n.location_id)?.name} · {when(n.received_at)}{n.signed_name ? ` · ${n.signed_name}` : ""}</span>
      <span className="flagchips">
        <Chip tone={REVIEW[n.review]?.tone}>{t(...(REVIEW[n.review]?.label ?? [n.review]))}</Chip>
        {n.problems_n > 0 && <Chip tone="wait">{n.problems_n} {t("not in full", "पूरा नहीं", "முழுமையாக இல்லை")}</Chip>}
        {n.open_claims_n > 0 && <Chip tone="bad">{t("Missing", "बाकी", "விடுபட்டது")} {rs0(n.open_claims_p)}</Chip>}
      </span>
      {n.review_note && n.review !== "approved" && <span className="small">“{n.review_note}”</span>}
    </a>
  );
}
const NoteCards = ({ rows }: { rows: Row[] }) => <ul className="cards">{rows.map((n) => <li key={n.id}><NoteCard n={n} /></li>)}</ul>;

/** The one view for whoever takes deliveries at a shop or the godown. */
function Door() {
  const t = useT();
  const m = useMasters();
  const places = useMyPlaces();
  const ids = places.map((p) => p.id);
  const parties = m.parties.filter((p) => p.location_id && ids.includes(p.location_id)).map((p) => p.id);
  const godown = places.some((p) => p.type !== "shop");
  const { data, error, reload } = useLoad(async () => {
    const [bills, transfers, notes] = await Promise.all([
      ids.length ? q<Row[]>(sb.from("purchase_bills").select("id, vendor_text, bill_no, created_at, location_id, vendors(name), receipts(id)").in("location_id", ids).eq("status", "draft").is("deleted_at", null).order("created_at", { ascending: false }).limit(30)) : [],
      parties.length ? q<Row[]>(sb.from("transfers").select("id, transfer_no, transfer_date, party_id, from_location_id, transfer_lines(id)").in("party_id", parties).eq("status", "dispatched").is("deleted_at", null).order("created_at", { ascending: false }).limit(30)) : [],
      q<Row[]>(sb.from("delivery_notes").select("*").order("received_at", { ascending: false }).limit(20)),
    ]);
    return { bills: bills.filter((b) => !b.receipts?.length), transfers, notes };
  }, [ids.join(","), parties.join(",")]);
  useLive(["transfers", "purchase_bills", "receipts"], reload);
  const back = (data?.notes ?? []).filter((n) => n.review === "denied");
  return (
    <Page title={t("Goods in", "माल आया", "சரக்கு வரவு")} back="">
      <a href="#/receive" className="btn primary block camera"><Icon name="photo_camera" /> {t("New delivery: photo of the bill", "नया माल: बिल की फोटो", "புதிய சரக்கு: பில் புகைப்படம்")}</a>
      <Err error={error} />
      {!data ? <Loading /> : <>
        {back.length > 0 && <Section title={t("Sent back: check again and sign", "वापस आया: फिर जाँचें", "திரும்பியது: மீண்டும் சரிபார்")}><NoteCards rows={back} /></Section>}
        {data.bills.length + data.transfers.length > 0 && (
          <Section title={t("Tick what came", "जो आया उस पर टिक करें", "வந்ததை டிக் செய்")}>
            <ul className="cards">
              {data.transfers.map((x) => <li key={x.id}><a href={`#/incoming/${x.id}`} className="card link">
                <strong>{t("From godown", "गोदाम से", "கிடங்கிலிருந்து")} · #{x.transfer_no}</strong><span className="muted small">{day(x.transfer_date)} · {x.transfer_lines.length} {t("items", "सामान", "பொருட்கள்")} · {m.byId.get(x.party_id)?.name}</span></a></li>)}
              {data.bills.map((b) => <li key={b.id}><a href={`#/receive/${b.id}`} className="card link">
                <strong>{b.vendors?.name ?? b.vendor_text ?? t("Unknown vendor", "अज्ञात विक्रेता", "தெரியாத விற்பனையாளர்")}</strong><span className="muted small">{b.bill_no ?? ""} {when(b.created_at)} · {m.byId.get(b.location_id)?.name}</span></a></li>)}
            </ul>
          </Section>
        )}
        <Section title={t("Did not come: follow up", "नहीं आया: पीछा करें", "வராதவை: தொடர்ந்து கேள்")}><ClaimList places={ids} /></Section>
        <Section title={t("Delivery notes", "डिलीवरी नोट", "டெலிவரி குறிப்புகள்")}>
          {data.notes.length ? <NoteCards rows={data.notes.filter((n) => n.review !== "denied").slice(0, 10)} /> : <Empty>{t("Each delivery you sign is kept here.", "हर हस्ताक्षरित डिलीवरी यहाँ रहेगी।", "நீங்கள் கையொப்பமிடும் ஒவ்வொரு சரக்கும் இங்கே இருக்கும்.")}</Empty>}
        </Section>
        {!godown && <p><a href="#/order">{t("Order from the godown", "गोदाम से मँगाएँ", "கிடங்கில் ஆர்டர் செய்")}</a></p>}
      </>}
    </Page>
  );
}

function Office({ tab }: { tab: string }) {
  const t = useT();
  const me = useMe();
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("delivery_notes").select("*").in("review", ["waiting", "flagged", "denied"]).order("received_at", { ascending: false }).limit(200)), []);
  useLive(["receipts"], reload);
  const check = (data ?? []).filter((n) => n.review === "waiting"), rest = (data ?? []).filter((n) => n.review !== "waiting");
  return (
    <Page title={t("Goods in", "माल आया", "சரக்கு வரவு")} back="" right={isBoss(me.role) ? <a className="btn small" href="#/receive"><Icon name="photo_camera" size={20} /> {t("New", "नया", "புதியது")}</a> : undefined}>
      <Tabs value={tab} onChange={(x) => go(`goods/${x}`)} tabs={[{ id: "check", label: t("To check", "जाँचना है", "சரிபார்க்க வேண்டும்"), badge: check.length || undefined }, { id: "missing", label: t("Missing & returns") }, { id: "all", label: t("All notes") }]} />
      <Err error={error} />
      {tab === "check" && (!data ? <Loading /> : <>
        {check.length ? <NoteCards rows={check} /> : <Empty>{t("Every signed delivery note is checked.", "हर साइन किया डिलीवरी नोट जाँचा गया है।", "கையெழுத்திட்ட எல்லா டெலிவரி குறிப்பும் சரிபார்க்கப்பட்டது.")}</Empty>}
        {rest.length > 0 && <Section title={t("Flagged, or sent back to the shop")}><NoteCards rows={rest} /></Section>}
      </>)}
      {tab === "missing" && <><ClaimList stats /><p><a href="#/claims">{t("Closed claims and CSV")}</a></p></>}
      {tab === "all" && <AllNotes />}
    </Page>
  );
}

function AllNotes() {
  const t = useT();
  const places = useMyPlaces();
  const [place, setPlace] = useState("");
  const [find, setFind] = useState("");
  const [from, setFrom] = useState(addDays(businessDate(), -30));
  const { data, error } = useLoad(() => {
    let x = sb.from("delivery_notes").select("*").gte("business_date", from);
    if (place) x = x.eq("location_id", place);
    return q<Row[]>(x.order("received_at", { ascending: false }).limit(500));
  }, [place, from]);
  const k = find.trim().toLowerCase();
  const rows = (data ?? []).filter((n) => !k || [n.from_name, n.ref_no, n.signed_name, String(n.note_no)].some((s) => String(s ?? "").toLowerCase().includes(k)));
  return (
    <>
      <div className="filters">
        <TextIn type="search" value={find} onValue={setFind} placeholder={t("Vendor, bill or note no.")} aria-label={t("Find")} />
        <Select value={place} onChange={setPlace} placeholder={t("Every place")} label={t("Place")} options={places.map((p) => ({ value: p.id, label: p.name }))} />
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t("From", "किससे", "யாரிடமிருந்து")} />
      </div>
      <Err error={error} />
      {!data ? <Loading /> : rows.length ? <NoteCards rows={rows} /> : <Empty>{t("No delivery notes for this.")}</Empty>}
    </>
  );
}

/** One signed delivery note: the bill, the lot, who signed, line by line, and what was decided. */
export function Note({ id }: { id: string }) {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const { data, error, reload } = useLoad(async () => {
    const [n, r, lines] = await Promise.all([
      q<Row>(sb.from("delivery_notes").select("*").eq("id", id).single()),
      q<Row>(sb.from("receipts").select("photos, signature, note").eq("id", id).single()),
      q<Row[]>(sb.from("receipt_lines").select("*").eq("receipt_id", id)),
    ]);
    const [bill, bl, tl, ev, people] = await Promise.all([
      n.bill_id ? q<Row>(sb.from("purchase_bills").select("photos, po_id").eq("id", n.bill_id).single()) : null,
      n.bill_id ? q<Row[]>(sb.from("purchase_bill_lines").select("id, line_no, item_id, item_text, unit, qty, amount_p, factor").eq("bill_id", n.bill_id)) : [],
      n.transfer_id ? q<Row[]>(sb.from("transfer_lines").select("id, item_id, qty, price_p").eq("transfer_id", n.transfer_id)) : [],
      q<Row[]>(sb.from("delivery_events").select("*").eq("note_no", n.note_no).order("at", { ascending: false })),
      q<Row[]>(sb.from("profiles").select("id, full_name")),
    ]);
    const po = bill?.po_id ? await q<Row[]>(sb.from("po_progress").select("*").eq("po_id", bill.po_id)) : [];
    const by = new Map([...bl, ...tl].map((x) => [x.id, x]));
    return { n, r, bill, po, ev, who: new Map(people.map((p) => [p.id, p.full_name as string])),
             lines: lines.map((l) => ({ ...l, src: by.get(l.bill_line_id ?? l.transfer_line_id) ?? {} }) as Row).sort((a, b) => (a.src.line_no ?? 0) - (b.src.line_no ?? 0)) };
  }, [id]);
  const [sheet, setSheet] = useState<"" | "flagged" | "denied">("");
  const [ret, setRet] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (error) return <Page title={t("Delivery note", "डिलीवरी नोट", "டெலிவரி குறிப்பு")} back="goods"><Err error={error} /></Page>;
  if (!data) return <PageLoading title={t("Delivery note", "डिलीवरी नोट", "டெலிவரி குறிப்பு")} back="goods" />;
  const { n, r, bill, lines } = data;
  const run = async (f: () => Promise<unknown>, msg: string) => {
    setBusy(true); setErr("");
    try { await f(); toast(msg); setSheet(""); setText(""); reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const decide = (d: string) => run(() => rpc("review_delivery", { p_receipt: id, p_decision: d, p_note: text || null }), t(...REVIEW[d].label));
  const redo = n.bill_id ? `receive/${n.bill_id}/redo` : `incoming/${n.transfer_id}/redo`;
  const unitOf = (l: Row) => (n.bill_id ? l.src.unit : m.byId.get(l.src.item_id)?.base_unit) ?? "";
  return (
    <Page title={`${t("Delivery note", "डिलीवरी नोट", "டெலிவரி குறிப்பு")} ${n.note_no}`} back="goods">
      <p className="issue-meta"><Chip tone={REVIEW[n.review].tone}>{t(...REVIEW[n.review].label)}</Chip>{n.version > 1 && <Chip>{t("Signed again", "दोबारा हस्ताक्षर", "மீண்டும் கையொப்பம்")} · {n.version}</Chip>}</p>
      {n.review_note && n.review !== "approved" && <p className="hint-box">“{n.review_note}” · {data.who.get(n.reviewed_by) ?? ""}</p>}
      {n.review === "denied" && !isBoss(me.role) && <Btn kind="primary" className="block" onClick={() => go(redo)}>{t("Check again and sign", "फिर जाँचें और हस्ताक्षर करें", "மீண்டும் சரிபார்த்து கையொப்பமிடு")}</Btn>}
      <KV rows={[
        [t("From", "किससे", "யாரிடமிருந்து"), n.from_name ?? "—"], [t("At", "कहाँ", "எங்கே"), m.byId.get(n.location_id)?.name],
        [n.bill_id ? t("Bill", "बिल", "பில்") : t("Transfer", "ट्रांसफर", "பரிமாற்றம்"), n.bill_id ? <a href={`#/bill/${n.bill_id}`}>{n.ref_no ?? t("Open", "खुला", "திறந்துள்ளது")}{n.total_p != null ? ` · ${rs(n.total_p)}` : ""}</a> : `#${n.ref_no}`],
        [t("Received", "मिला", "பெறப்பட்டது"), when(n.received_at)],
      ]} />
      <Section title={t("What came", "क्या आया", "வந்தவை")}>
        <ul className="lines">
          {lines.map((l) => {
            const it = m.byId.get(l.src.item_id);
            const ord = data.po.find((p) => p.item_id === l.src.item_id);
            return (
              <li key={l.id} className={l.condition === "ok" ? "" : "off"}>
                <div className="line-main"><strong>{it ? nm(lang, it) : l.src.item_text}</strong>
                  <span>{l.condition === "ok" ? <Chip tone="ok">{t("In full", "पूरा", "முழுமை")}</Chip> : <Chip tone="bad">{t(...(REASON[l.condition] ?? [l.condition]))}</Chip>}</span></div>
                <span className="muted small">{ord ? `${t("Ordered", "ऑर्डर", "ஆர்டர்")} ${qty(Number(ord.ordered_base) / Number(l.src.factor || 1), unitOf(l))} · ` : ""}{n.bill_id ? t("Billed", "बिल", "பில்") : t("Sent", "भेजा", "அனுப்பியது")} {qty(l.src.qty, unitOf(l))} · </span>
                <strong className="small">{t("Came", "आया", "வந்தது")} {qty(l.qty_received, unitOf(l))}</strong>
                {l.note && <span className="muted small"> · “{l.note}”</span>}
                {l.src.item_id && Number(l.qty_received) > 0 && <> <button type="button" className="link" onClick={() => setRet(l)}>{t("Found bad? Return", "खराब निकला? लौटाएँ", "கெட்டதா? திருப்பு")}</button></>}
              </li>
            );
          })}
        </ul>
        {n.open_claims_n > 0 && <p><Chip tone="bad">{n.open_claims_n} {t("still missing or to credit", "अभी बाकी", "இன்னும் பாக்கி")} · {rs(n.open_claims_p)}</Chip> <a href={seesAll(me.role) ? "#/goods/missing" : "#/goods"}>{t("Follow up", "पीछा करें", "தொடர்")}</a></p>}
      </Section>
      {bill && <Section title={t("The bill", "बिल", "பில்")}>{bill.photos?.length ? <Photos paths={bill.photos} /> : <p className="muted">{t("No photo of the bill.", "बिल की फ़ोटो नहीं है।", "பில் படம் இல்லை.")}</p>}</Section>}
      <Section title={t("The goods", "माल", "பொருட்கள்")}>{r.photos?.length ? <Photos paths={r.photos} /> : <p className="muted">{t("No photos: nothing came, or it was received before delivery notes.", "फ़ोटो नहीं: कुछ नहीं आया, या डिलीवरी नोट से पहले आया था।", "படங்கள் இல்லை: எதுவும் வரவில்லை, அல்லது டெலிவரி குறிப்புக்கு முன் வந்தது.")}</p>}</Section>
      <Section title={t("Signed by", "हस्ताक्षर", "கையொப்பமிட்டவர்")}>
        {r.signature ? <figure className="signature"><Sig path={r.signature} /><figcaption>{n.signed_name} · {when(n.received_at)}</figcaption></figure> : <p className="muted">{t("Received before delivery notes were signed.", "डिलीवरी नोट शुरू होने से पहले मिला।", "டெலிவரி குறிப்பு தொடங்கும் முன் பெறப்பட்டது.")}</p>}
        {r.note && <p>“{r.note}”</p>}
      </Section>
      {isBoss(me.role) && n.review !== "approved" && (
        <div className="row-btns sticky three">
          <Btn kind="danger" disabled={busy} onClick={() => setSheet("denied")}>{t("Send back")}</Btn>
          {n.review !== "flagged" && <Btn disabled={busy} onClick={() => setSheet("flagged")}>{t("Flag")}</Btn>}
          <Btn kind="primary" disabled={busy} onClick={() => decide("approved")}>{t("Approve")}</Btn>
        </div>
      )}
      <Err error={sheet ? "" : err} />
      <Section title={t("What happened", "क्या हुआ", "நடந்தவை")}>
        <div className="note-add"><TextIn value={sheet ? "" : text} onValue={setText} placeholder={t("Write a note…", "नोट लिखें…", "குறிப்பு எழுது…")} aria-label={t("Note", "नोट", "குறிப்பு")} />
          <Btn small disabled={busy || !text.trim() || !!sheet} onClick={() => run(() => rpc("add_delivery_comment", { p_receipt: id, p_note: text }), t("Saved", "सेव हुआ", "சேமிக்கப்பட்டது"))}>{t("Add", "जोड़ें", "சேர்")}</Btn></div>
        <ul className="timeline">{data.ev.map((e) => <li key={e.id}><span><strong>{e.kind === "note" ? t("Note", "नोट", "குறிப்பு") : e.kind === "signed" ? t("Signed", "हस्ताक्षर", "கையொப்பம்") : t(...(REVIEW[e.kind]?.label ?? [e.kind]))}</strong>{e.note ? ` · ${e.note}` : ""}</span>
          <span className="muted small">{data.who.get(e.by_user) ?? ""} · {when(e.at)}</span></li>)}</ul>
      </Section>
      {isBoss(me.role) && <p><Btn small onClick={() => go(redo)}>{t("Correct this note")}</Btn> <Btn small onClick={() => window.print()}>{t("Print", "प्रिंट", "அச்சிடு")}</Btn></p>}
      {sheet && (
        <Sheet title={sheet === "denied" ? t("Send back to the shop") : t("Flag this delivery")} onClose={() => setSheet("")}
               footer={<Btn kind="primary" className="block" disabled={busy || !text.trim()} onClick={() => decide(sheet)}>{sheet === "denied" ? t("Send back") : t("Flag")}</Btn>}>
          <p className="muted">{sheet === "denied" ? t("The shop counts again and signs a new version. Until then this bill cannot be paid.") : t("Keeps it on your list. The bill cannot be paid until you approve the note.")}</p>
          <Field label={t("What is wrong?")}><TextIn value={text} onValue={setText} autoFocus /></Field>
          <Err error={err} />
        </Sheet>
      )}
      {ret && <Return line={ret} place={n.location_id} unit={m.byId.get(ret.src.item_id)?.base_unit ?? ""} onClose={() => setRet(null)} onDone={() => { setRet(null); reload(); }} />}
    </Page>
  );
}

function Sig({ path }: { path: string }) {
  const t = useT();
  const [u, setU] = useState("");
  useEffect(() => { signedUrl(path).then(setU); }, [path]);
  return u ? <img src={u} alt={t("Signature", "हस्ताक्षर", "கையொப்பம்")} /> : null;
}

function Return({ line, place, unit, onClose, onDone }: { line: Row; place: string; unit: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [n, setN] = useState("");
  const [why, setWhy] = useState("damaged");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try {
      const up = (await Promise.all(files.map((f) => shrinkImage(f)))).map((f) => ({ path: photoPath(place, f.name), blob: f as Blob }));
      await send(t("Return", "वापसी", "திருப்பி அனுப்பு"), "return_goods", { p_receipt_line: line.id, p_qty: Number(n), p_reason: why, p_photos: up.map((x) => x.path), p_note: note || null }, up);
      toast(t("Saved. It is on the follow-up list.", "सेव हुआ।", "சேமிக்கப்பட்டது.")); onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Return to the vendor", "विक्रेता को लौटाएँ", "விற்பனையாளருக்குத் திருப்பு")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !(Number(n) > 0)} onClick={save}>{busy ? "…" : t("Save", "सेव करें", "சேமி")}</Btn>}>
      <Field label={t("How much is bad", "कितना खराब है", "எவ்வளவு கெட்டது")}><NumIn value={n} onChange={setN} suffix={unit} /></Field>
      <Field label={t("Why", "क्यों", "ஏன்")}><Choice value={why} onChange={setWhy} options={[{ value: "damaged", label: t(...REASON.damaged) }, { value: "wrong_item", label: t(...REASON.wrong_item) }]} /></Field>
      <CameraBtn kind="" label={files.length ? `${files.length} ${t("photo(s)", "फ़ोटो", "படங்கள்")}` : t("Photo", "फोटो", "புகைப்படம்")} onFiles={(f) => setFiles([...files, ...f])} />
      <Field label={t("Note (optional)", "नोट", "குறிப்பு")}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
    </Sheet>
  );
}
