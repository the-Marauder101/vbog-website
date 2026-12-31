// Orders. A shop asks the godown for stock; anyone who buys raises a purchase order to a vendor at the price-list price.
import { useEffect, useState } from "react";
import { useMasters } from "../data";
import { PlacePicker, useMyPlaces, usePlace } from "../common";
import { day, go, isBoss, nm, q, qty, rpc, rs, rs0, sb, useLang, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { waLink } from "../recon";
import { Btn, Chip, Empty, Err, Field, Icon, ItemPicker, KV, Loading, NumIn, Page, PageLoading, Section, Select, Sheet, Tabs, TextIn, toast, type Tone } from "../ui";

// ---------- shop → godown ----------
const IND: Record<string, [string, Tone, string?, string?]> = { open: ["Waiting", "wait", "बाकी", "காத்திருக்கிறது"], sent: ["Sent", "ok", "भेजा", "அனுப்பப்பட்டது"], closed: ["Closed", "none"], cancelled: ["Cancelled", "none", "रद्द", "ரத்து"] };

export function ShopOrder() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const stores = m.locations.filter((l) => l.active && ["godown", "home_store"].includes(l.type) && l.id !== place)
    .sort((a, b) => Number(b.type === "godown") - Number(a.type === "godown") || Number(b.zone_id === m.byId.get(place)?.zone_id) - Number(a.zone_id === m.byId.get(place)?.zone_id));
  const [from, setFrom] = useState("");
  const store = stores.find((s) => s.id === from)?.id ?? stores[0]?.id ?? "";
  const party = m.parties.find((p) => p.location_id === place && p.active && p.type !== "staff")?.id ?? "";
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Row[]>([]);
  const [on, setOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data, reload } = useLoad(async () => {
    if (!party) return { mine: [], usual: [] };
    const [mine, sent] = await Promise.all([
      q<Row[]>(sb.from("indents").select("*, transfers(transfer_no)").eq("party_id", party).order("created_at", { ascending: false }).limit(20)),
      q<Row[]>(sb.from("transfers").select("transfer_lines(item_id)").eq("party_id", party).is("deleted_at", null).order("created_at", { ascending: false }).limit(20))]);
    const n = new Map<string, number>();
    for (const id of [...sent.flatMap((s) => (s.transfer_lines as Row[]).map((l) => l.item_id)), ...mine.flatMap((s) => (s.lines as Row[]).map((l) => l.item_id))]) n.set(id, (n.get(id) ?? 0) + 1);
    return { mine, usual: [...n].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([id]) => id) };
  }, [party]);
  useLive(["indents"], reload);
  const items = [...extra, ...(data?.usual ?? []).map((id) => m.byId.get(id)).filter((i): i is Row => !!i && !extra.some((e) => e.id === i.id))];
  const lines = items.filter((i) => Number(qtys[i.id]) > 0).map((i) => ({ item_id: i.id, qty: Number(qtys[i.id]) }));
  const save = async () => {
    setBusy(true); setError("");
    try {
      await rpc("create_indent", { p_party: party, p_from: store, p_lines: lines, p_needed_on: on || null, p_note: note || null });
      toast(t("Order sent to the godown", "ऑर्डर गोदाम को भेजा", "ஆர்டர் கிடங்குக்கு அனுப்பப்பட்டது")); setQtys({}); setExtra([]); setNote(""); setOn(""); reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const cancel = async (i: Row) => {
    const why = prompt(t("Cancel this order? Say why.", "रद्द करें? कारण लिखें।", "ரத்து செய்யவா? காரணம் எழுதவும்."));
    if (!why) return;
    try { await rpc("cancel_indent", { p_indent: i.id, p_reason: why }); reload(); } catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <Page title={t("Order from godown", "गोदाम से मँगाएँ", "கிடங்கில் ஆர்டர்")} back="">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      {stores.length > 1 && <Field label={t("Order from", "कहाँ से", "எங்கிருந்து")}><Select value={store} onChange={setFrom} options={stores.map((s) => ({ value: s.id, label: s.name }))} /></Field>}
      <ItemPicker items={m.items} onPick={(i) => { if (!items.some((x) => x.id === i.id)) setExtra([i, ...extra]); }} placeholder={t("Add an item…", "सामान जोड़ें…", "பொருள் சேர்…")} />
      {items.length > 0 && <ul className="count">{items.map((i) => <li key={i.id}><span className="count-name">{nm(lang, i)}</span><NumIn value={qtys[i.id] ?? ""} onChange={(v) => setQtys({ ...qtys, [i.id]: v })} suffix={i.base_unit} label={i.name} /></li>)}</ul>}
      {!items.length && data && <p className="muted">{t("Items you order often will be listed here.", "अक्सर मँगाया सामान यहाँ दिखेगा।", "அடிக்கடி ஆர்டர் செய்பவை இங்கே வரும்.")}</p>}
      <div className="form-grid">
        <Field label={t("Needed on (optional)", "कब चाहिए", "எப்போது வேண்டும்")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label={t("Note (optional)", "नोट", "குறிப்பு")}><TextIn value={note} onValue={setNote} /></Field>
      </div>
      <Err error={error} />
      <Btn kind="primary" className="block" disabled={busy || !lines.length || !party || !store} onClick={save}>{busy ? "…" : `${t("Send order", "ऑर्डर भेजें", "ஆர்டர் அனுப்பு")} (${lines.length})`}</Btn>
      {!!data?.mine.length && (
        <Section title={t("Your orders", "आपके ऑर्डर", "உங்கள் ஆர்டர்கள்")}>
          <ul className="cards">{data.mine.map((i) => { const [w, tone, hi, ta] = IND[i.status]; return (
            <li key={i.id} className="card"><span className="bill-card-top"><strong>{t("Order", "ऑर्डर", "ஆர்டர்")} {i.order_no}</strong><Chip tone={tone}>{t(w, hi, ta)}</Chip></span>
              <span>{(i.lines as Row[]).map((l) => `${nm(lang, m.byId.get(l.item_id))} ${qty(l.qty, m.byId.get(l.item_id)?.base_unit)}`).join(", ")}</span>
              <span className="muted small">{when(i.created_at)}{i.needed_on ? ` · ${t("for", "के लिए", "தேவை")} ${day(i.needed_on)}` : ""}{i.close_note ? ` · ${i.close_note}` : ""}</span>
              {i.status === "sent" && i.transfer_id && <a href={`#/incoming/${i.transfer_id}`}>{t("Check what came", "जो आया जाँचें", "வந்ததைச் சரிபார்")} · #{i.transfers?.transfer_no}</a>}
              {i.status === "open" && <button type="button" className="link" onClick={() => cancel(i)}>{t("Cancel", "रद्द करें", "ரத்து செய்")}</button>}</li>); })}</ul>
        </Section>
      )}
    </Page>
  );
}

// ---------- purchase orders ----------
const PO: Record<string, [string, Tone]> = { waiting: ["Waiting for approval", "wait"], approved: ["Approved", "info"], part: ["Part came", "wait"], received: ["All came", "ok"], refused: ["Refused", "bad"], closed: ["Closed", "none"], cancelled: ["Cancelled", "none"] };
const poState = (p: Row): [string, Tone] => (p.status === "approved" ? (p.sent_at ? ["Sent to vendor", "info"] : ["Send it to the vendor", "wait"]) : PO[p.status]);

export default function Orders({ id }: { id?: string }) {
  return id === "new" ? <NewPo /> : id ? <OnePo id={id} /> : <PoList />;
}

function PoList() {
  const t = useT();
  const m = useMasters();
  const [tab, setTab] = useState("open");
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("purchase_orders").select("*").in("status", tab === "open" ? ["waiting", "approved", "part"] : ["received", "closed", "cancelled", "refused"]).order("created_at", { ascending: false }).limit(200)), [tab]);
  useLive(["purchase_orders"], reload);
  return (
    <Page title={t("Orders to vendors", "विक्रेता ऑर्डर", "விற்பனையாளர் ஆர்டர்கள்")} back="" right={<a className="btn primary small" href="#/po/new"><Icon name="add" size={20} /> {t("New", "नया", "புதிது")}</a>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "open", label: t("To come", "आना बाकी", "வர வேண்டியவை") }, { id: "done", label: t("Done", "पूरे", "முடிந்தவை") }]} />
      <Err error={error} />
      {!data ? <Loading /> : !data.length ? <Empty>{tab === "open" ? t("No orders waiting to come.", "कोई ऑर्डर बाकी नहीं।", "வர வேண்டிய ஆர்டர் இல்லை.") : t("None yet.", "अभी कुछ नहीं।", "இன்னும் எதுவும் இல்லை.")}</Empty> : (
        <ul className="cards">{data.map((p) => { const [w, tone] = poState(p); return (
          <li key={p.id}><a href={`#/po/${p.id}`} className="card link"><span className="bill-card-top"><strong>{m.byId.get(p.vendor_id)?.name}</strong><span className="amt">{rs0(p.total_p)}</span></span>
            <span className="muted small">{t("Order", "ऑर्डर", "ஆர்டர்")} {p.po_no} · {m.byId.get(p.location_id)?.name} · {day(p.created_at)}{p.needed_on ? ` · ${t("for", "के लिए", "தேவை")} ${day(p.needed_on)}` : ""}</span>
            <span><Chip tone={tone}>{t(w)}</Chip></span></a></li>); })}</ul>)}
    </Page>
  );
}

type L = { item: Row; unit: string; qty: string; price: number | null; from: string; typed: string };

function NewPo() {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const [vendor, setVendor] = useState("");
  const [lines, setLines] = useState<L[]>([]);
  const [on, setOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data: lim } = useLoad(() => q<Row | null>(sb.from("settings").select("value").eq("key", "po_approval_over_p").maybeSingle()), []);
  useEffect(() => {
    setLines([]);
    // old bills made separate items of "FCM 3000 ML (7 nos / 1 crate)" and the like: offer the plain item only
    const names = new Set(m.items.map((i) => i.name));
    const spelling = (n: string) => n.includes(" (") && names.has(n.slice(0, n.indexOf(" (")));
    if (vendor) rpc<Row[]>("vendor_items", { p_vendor: vendor }).then((r) => setLines(r.filter((x) => !spelling(m.byId.get(x.item_id)?.name ?? "")).slice(0, 40).map((x) => ({ item: m.byId.get(x.item_id)!, unit: x.unit, qty: "", price: x.price_p, from: x.price_from, typed: "" })).filter((x) => x.item)))
      .catch((e: Error) => setError(e.message));
  }, [vendor]);
  const add = async (item: Row) => {
    if (lines.some((l) => l.item.id === item.id)) return;
    const p = await rpc<Row>("order_price", { p_vendor: vendor, p_item: item.id, p_unit: item.base_unit }).catch(() => null);
    setLines((l) => [{ item, unit: item.base_unit, qty: "", price: p?.price_p ?? null, from: p?.price_from ?? "none", typed: "" }, ...l]);
  };
  const set = (id: string, p: Partial<L>) => setLines(lines.map((l) => (l.item.id === id ? { ...l, ...p } : l)));
  const chosen = lines.filter((l) => Number(l.qty) > 0);
  const priceOf = (l: L) => (l.typed !== "" ? Math.round(Number(l.typed) * 100) : l.price);
  const total = chosen.reduce((s, l) => s + Number(l.qty) * (priceOf(l) ?? 0), 0);
  const over = me.role !== "owner" && Number(lim?.value) > 0 && total > Number(lim?.value);
  const save = async () => {
    setBusy(true); setError("");
    try {
      const r = await rpc<Row>("create_po", { p_vendor: vendor, p_location: place, p_needed_on: on || null, p_note: note || null,
        p_lines: chosen.map((l) => ({ item_id: l.item.id, unit: l.unit, qty: Number(l.qty), ...(l.typed !== "" ? { price_p: priceOf(l) } : {}) })) });
      toast(r.status === "waiting" ? t("Waiting for approval", "मंज़ूरी बाकी", "அங்கீகாரம் தேவை") : t("Order made", "ऑर्डर बना", "ஆர்டர் உருவாக்கப்பட்டது"), r.status === "waiting" ? "wait" : "ok");
      go(`po/${r.po_id}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Page title={t("New order", "नया ऑर्डर", "புதிய ஆர்டர்")} back="po">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("Vendor", "विक्रेता", "விற்பனையாளர்")}><Select value={vendor} onChange={setVendor} placeholder={t("Choose", "चुनें", "தேர்வு செய்")} options={m.vendors.filter((v) => v.active && !v.is_internal).map((v) => ({ value: v.id, label: v.name }))} /></Field>
      {vendor && <>
        <ItemPicker items={m.items} onPick={add} placeholder={t("Add an item…", "सामान जोड़ें…", "பொருள் சேர்…")} />
        <ul className="count">{lines.map((l) => (
          <li key={l.item.id}>
            <span className="count-name order-name"><span>{nm(lang, l.item)}</span>
              {l.price != null ? <small className="muted">{rs(l.price)} / {l.unit || l.item.base_unit} · {l.from === "list" ? t("price list", "दाम सूची", "விலைப் பட்டியல்") : t("last bill", "पिछला बिल", "கடைசி பில்")}</small>
                : isBoss(me.role) ? <NumIn value={l.typed} onChange={(v) => set(l.item.id, { typed: v })} placeholder="₹" suffix={`/ ${l.unit || l.item.base_unit}`} label={`${t("Price", "दाम", "விலை")} ${l.item.name}`} />
                : <Chip tone="wait">{t("No price: needs approval", "कीमत नहीं", "விலை இல்லை")}</Chip>}</span>
            <NumIn value={l.qty} onChange={(v) => set(l.item.id, { qty: v })} suffix={l.unit || l.item.base_unit} label={l.item.name} />
          </li>))}</ul>
        {!lines.length && <p className="muted">{t("Nothing bought from this vendor yet. Add items above.", "इस विक्रेता से अभी कुछ नहीं खरीदा। ऊपर सामान जोड़ें।", "இந்த விற்பனையாளரிடம் இன்னும் எதுவும் வாங்கவில்லை. மேலே பொருட்களைச் சேர்க்கவும்.")}</p>}
        <div className="form-grid">
          <Field label={t("Needed on (optional)", "कब चाहिए", "எப்போது வேண்டும்")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
          <Field label={t("Note (optional)", "नोट", "குறிப்பு")}><TextIn value={note} onValue={setNote} /></Field>
        </div>
        {chosen.length > 0 && <p className="total">{t("Total", "कुल", "மொத்தம்")}: <strong>{rs(Math.round(total))}</strong></p>}
        {over && <p className="hint-box">{t("Above", "इससे ऊपर", "இதற்கு மேல்")} {rs0(lim?.value)}: {t("the owner approves it before it goes to the vendor.", "विक्रेता को भेजने से पहले मालिक मंज़ूरी देंगे।", "விற்பனையாளருக்கு அனுப்பும் முன் உரிமையாளர் ஒப்புதல் தருவார்.")}</p>}
        <Err error={error} />
        <Btn kind="primary" className="block" disabled={busy || !chosen.length || !place} onClick={save}>{busy ? "…" : t("Make the order", "ऑर्डर बनाएँ", "ஆர்டர் உருவாக்கு")}</Btn>
      </>}
    </Page>
  );
}

function OnePo({ id }: { id: string }) {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const mine = useMyPlaces().map((p) => p.id);
  const { data, error, reload } = useLoad(async () => {
    const [po, lines, bills] = await Promise.all([
      q<Row>(sb.from("purchase_orders").select("*").eq("id", id).single()), q<Row[]>(sb.from("po_progress").select("*").eq("po_id", id)),
      q<Row[]>(sb.from("purchase_bills").select("id, bill_no, bill_date, created_at, printed_total_p, receipts(id, note_no)").eq("po_id", id).is("deleted_at", null).neq("status", "void"))]);
    return { po, lines, bills };
  }, [id]);
  useLive(["purchase_orders", "receipts"], reload);
  const [why, setWhy] = useState<"" | "refuse" | "close">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (error) return <Page title={t("Order", "ऑर्डर", "ஆர்டர்")} back="po"><Err error={error} /></Page>;
  if (!data) return <PageLoading title={t("Order", "ऑर्डर", "ஆர்டர்")} back="po" />;
  const { po, lines, bills } = data;
  const v = m.byId.get(po.vendor_id), loc = m.byId.get(po.location_id);
  const [w, tone] = poState(po);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(""); try { await f(); setWhy(""); setNote(""); reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const text = [`Order ${po.po_no} from Tharunam`, `Deliver to: ${loc?.name ?? ""}`, ...(po.needed_on ? [`Needed on: ${day(po.needed_on)}`] : []), "",
    ...lines.map((l, i) => `${i + 1}. ${m.byId.get(l.item_id)?.name}: ${qty(l.qty, l.unit || m.byId.get(l.item_id)?.base_unit)}${l.price_p != null ? ` @ ${rs(l.price_p)}` : ""}`), "",
    `Total: ${rs(po.total_p)}`, ...(po.note ? [po.note] : []), `Please write "Order ${po.po_no}" on the bill.`].join("\n");
  const canSend = ["approved", "part"].includes(po.status);
  const canDecide = po.status === "waiting" && isBoss(me.role);
  return (
    <Page title={`${t("Order", "ऑर्डर", "ஆர்டர்")} ${po.po_no}`} back="po">
      <p><Chip tone={tone}>{t(w)}</Chip></p>
      <KV rows={[[t("Vendor", "विक्रेता", "விற்பனையாளர்"), v?.name], [t("Deliver to", "कहाँ", "எங்கே"), loc?.name], ...(po.needed_on ? [[t("Needed on", "कब चाहिए", "தேவைப்படும் நாள்"), day(po.needed_on)] as [string, string]] : []), [t("Total", "कुल", "மொத்தம்"), rs(po.total_p)]]} />
      {po.note && <p>“{po.note}”</p>}
      {(po.decide_note || po.close_note) && <p className="hint-box">{po.close_note ?? po.decide_note}</p>}
      <ul className="lines">{lines.map((l) => { const it = m.byId.get(l.item_id); const u = l.unit || it?.base_unit; const got = Number(l.received_base) / Number(l.factor); return (
        <li key={l.line_id}><div className="line-main"><strong>{nm(lang, it)}</strong><span>{qty(l.qty, u)} × {l.price_p != null ? rs(l.price_p) : "—"}</span></div>
          <span className="muted small">{l.price_from === "list" ? t("price list", "दाम सूची", "விலைப் பட்டியல்") : l.price_from === "last_bill" ? t("last bill price", "पिछले बिल का दाम", "கடைசி பில் விலை") : l.price_from === "typed" ? t("price typed in", "हाथ से लिखा दाम", "கையால் எழுதிய விலை") : t("no price known", "दाम पता नहीं", "விலை தெரியாது")}
            {got > 0 && <> · <strong className={got + 0.001 < Number(l.qty) ? "" : "ok"}>{t("Came", "आया", "வந்தது")} {qty(got, u)}</strong></>}</span>
          {" "}<a className="small" href={`#/item/${l.item_id}`}>{t("Prices", "दाम", "விலைகள்")}</a></li>); })}</ul>
      <Err error={why ? "" : err} />
      {canDecide && <div className="row-btns"><Btn disabled={busy} onClick={() => setWhy("refuse")}>{t("Refuse")}</Btn><Btn kind="primary" disabled={busy} onClick={() => run(() => rpc("decide_po", { p_po: id, p_approve: true }))}>{t("Approve")}</Btn></div>}
      {canSend && <div className="stack">
        <a className={`btn block ${po.sent_at ? "" : "primary"}`} href={waLink(v?.phone, text)} target="_blank" rel="noreferrer" onClick={() => run(() => rpc("po_sent", { p_po: id }))}><Icon name="chat" size={20} /> {po.sent_at ? t("Send again on WhatsApp", "फिर WhatsApp पर भेजें", "மீண்டும் WhatsApp-இல் அனுப்பு") : t("Send on WhatsApp", "WhatsApp पर भेजें", "WhatsApp-இல் அனுப்பு")}</a>
        {mine.includes(po.location_id) && <Btn kind={po.sent_at ? "primary" : ""} className="block" onClick={() => go(`receive/po/${id}`)}><Icon name="photo_camera" size={20} /> {t("It came: photo of the bill", "आ गया: बिल की फोटो", "வந்தது: பில் புகைப்படம்")}</Btn>}
      </div>}
      {bills.length > 0 && <Section title={t("Deliveries", "डिलीवरी", "வரவுகள்")}><ul className="list">{bills.map((b) => <li key={b.id}><a href={b.receipts?.[0] ? `#/note/${b.receipts[0].id}` : `#/receive/${b.id}`}>{t("Bill", "बिल", "பில்")} {b.bill_no ?? "—"} · {day(b.bill_date ?? b.created_at)} · {rs0(b.printed_total_p)}</a>{b.receipts?.[0] ? <Chip tone="ok">{t("Note", "नोट", "குறிப்பு")} {b.receipts[0].note_no}</Chip> : <Chip tone="wait">{t("To tick", "टिक करना है", "டிக் செய்ய வேண்டும்")}</Chip>}</li>)}</ul></Section>}
      {["waiting", "approved", "part"].includes(po.status) && <Btn small onClick={() => setWhy("close")}>{po.status === "part" ? t("Close: the rest is not coming", "बंद करें: बाकी नहीं आएगा", "மூடு: மீதி வராது") : t("Cancel this order", "ऑर्डर रद्द करें", "ஆர்டரை ரத்து செய்")}</Btn>}
      {why && <Sheet title={why === "refuse" ? t("Refuse this order") : t("Close this order", "यह ऑर्डर बंद करें", "இந்த ஆர்டரை மூடு")} onClose={() => setWhy("")} footer={<Btn kind="primary" className="block" disabled={busy || !note.trim()} onClick={() => run(() => (why === "refuse" ? rpc("decide_po", { p_po: id, p_approve: false, p_note: note }) : rpc("close_po", { p_po: id, p_reason: note })))}>{t("Save", "सेव करें", "சேமி")}</Btn>}>
        <Field label={t("Why", "क्यों", "ஏன்")}><TextIn value={note} onValue={setNote} autoFocus /></Field><Err error={err} /></Sheet>}
    </Page>
  );
}
