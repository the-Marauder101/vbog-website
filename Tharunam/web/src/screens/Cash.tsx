// Cash. The shop counts the drawer at closing and says when it went to the bank; the office sees every shop's
// Petpooja sales by payment type next to what was counted, and confirms each deposit.
import { useState } from "react";
import { useMasters } from "../data";
import { PlacePicker, usePlace } from "../common";
import { addDays, businessDate, csv, day, download, go, photoPath, q, rpc, rs, rs0, sb, seesAll, shrinkImage, toPaise, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { send } from "../outbox";
import { Btn, CameraBtn, Chip, Choice, Empty, Err, Field, Icon, KV, Loading, NumIn, Page, Photos, Section, Sheet, Stat, Table, Tabs, TextIn, toast } from "../ui";

export default function Cash({ tab }: { tab?: string }) {
  const me = useMe();
  if (tab === "count" || !seesAll(me.role)) return <Close back={seesAll(me.role) ? "cash" : ""} />;
  return <Office tab={tab ?? "days"} />;
}

const NOTES = [500, 200, 100, 50, 20, 10];
const p0 = (s: string) => toPaise(s) ?? 0;

function Close({ back }: { back: string }) {
  const t = useT();
  const [place, setPlace, places] = usePlace(["shop"]);
  const [d, setD] = useState(businessDate());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [coins, setCoins] = useState("");
  const [kept, setKept] = useState("");
  const [out, setOut] = useState("");
  const [outFor, setOutFor] = useState("");
  const [card, setCard] = useState("");
  const [upi, setUpi] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dep, setDep] = useState(false);
  const { data, reload } = useLoad(async () => {
    if (!place) return null;
    const [today, before, wait, deps] = await Promise.all([
      q<Row | null>(sb.from("cash_closings").select("*").eq("location_id", place).eq("business_date", d).maybeSingle()),
      q<Row | null>(sb.from("cash_closings").select("kept_p").eq("location_id", place).lt("business_date", d).order("business_date", { ascending: false }).limit(1).maybeSingle()),
      q<Row | null>(sb.from("cash_with_shop").select("*").eq("location_id", place).maybeSingle()),
      q<Row[]>(sb.from("cash_deposits").select("*").eq("location_id", place).is("deleted_at", null).order("deposited_on", { ascending: false }).limit(8))]);
    return { today, before, wait, deps };
  }, [place, d]);
  const total = NOTES.reduce((s, n) => s + n * 100 * Number(notes[n] || 0), 0) + p0(coins);
  const any = NOTES.some((n) => (notes[n] ?? "") !== "") || coins !== "";
  const save = async () => {
    setBusy(true); setError("");
    try {
      const up = (await Promise.all(files.map((f) => shrinkImage(f)))).map((f) => ({ path: photoPath(place, f.name), blob: f as Blob }));
      const r = await send(t("Cash count", "कैश गिनती", "பண எண்ணிக்கை"), "submit_cash", { p_location: place, p_date: d, p_cash_p: total, p_notes: { ...Object.fromEntries(NOTES.filter((n) => Number(notes[n]) > 0).map((n) => [n, Number(notes[n])])), ...(p0(coins) ? { coins: p0(coins) / 100 } : {}) },
        p_kept_p: p0(kept), p_paid_out_p: p0(out), p_paid_out_note: outFor || null, p_card_p: toPaise(card), p_upi_p: toPaise(upi), p_photos: up.map((x) => x.path), p_note: null }, up);
      toast(r.queued ? t("Saved on this phone; will send when online.", "फोन में सेव; बाद में भेजा जाएगा।", "சேமிக்கப்பட்டது; பின்னர் அனுப்பப்படும்.") : t("Cash saved", "कैश सेव हुआ", "பணம் சேமிக்கப்பட்டது"), r.queued ? "wait" : "ok");
      setNotes({}); setCoins(""); setKept(""); setOut(""); setOutFor(""); setCard(""); setUpi(""); setFiles([]); reload(); window.scrollTo(0, 0);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const bad = p0(kept) > total ? t("The float cannot be more than the cash counted.", "छोड़ी रकम गिने कैश से ज़्यादा नहीं हो सकती।", "வைக்கும் பணம் எண்ணிய பணத்தை விட அதிகமாக இருக்க முடியாது.") : p0(out) > 0 && !outFor.trim() ? t("Write what the cash was paid for.", "कैश किसके लिए दिया, लिखें।", "எதற்குக் கொடுத்தது என்று எழுதவும்.") : "";
  return (
    <Page title={t("Cash count", "कैश गिनती", "பண எண்ணிக்கை")} back={back}>
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("Day", "दिन", "நாள்")}><input type="date" value={d} max={businessDate()} onChange={(e) => e.target.value && setD(e.target.value)} /></Field>
      {data?.today && <p className="hint-box"><Icon name="check_circle" size={20} className="inline" /> {t("Counted", "गिना हुआ", "எண்ணியது")}: <strong>{rs(data.today.cash_p)}</strong> · {when(data.today.submitted_at)}. {t("Saving again replaces it.", "दोबारा सेव करने पर बदल जाएगा।", "மீண்டும் சேமித்தால் மாறும்.")}</p>}
      <Section title={t("Cash in the drawer", "दराज़ में कैश", "டிராயரில் உள்ள பணம்")}>
        <ul className="count cash">{NOTES.map((n) => (
          <li key={n}><span className="count-name">₹{n} <span className="muted">×</span></span><NumIn value={notes[n] ?? ""} onChange={(v) => setNotes({ ...notes, [n]: v })} label={`₹${n}`} /><span className="amt">{rs0(n * 100 * Number(notes[n] || 0))}</span></li>))}
          <li><span className="count-name">{t("Coins ₹", "सिक्के ₹", "சில்லறை ₹")}</span><NumIn value={coins} onChange={setCoins} label={t("Coins ₹", "सिक्के ₹", "நாணயங்கள் ₹")} /><span className="amt">{rs0(p0(coins))}</span></li>
        </ul>
        <p className="total">{t("Total", "कुल", "மொத்தம்")}: <strong>{rs(total)}</strong></p>
      </Section>
      <div className="form-grid">
        <Field label={t("Left in the drawer for tomorrow ₹", "कल के लिए छोड़ा ₹", "நாளைக்கு விட்டது ₹")} hint={data?.before ? `${t("Last night", "कल रात", "நேற்று இரவு")}: ${rs0(data.before.kept_p)}` : undefined}><NumIn value={kept} onChange={setKept} /></Field>
        <Field label={t("Paid out of the drawer ₹", "दराज़ से दिया ₹", "டிராயரிலிருந்து கொடுத்தது ₹")}><NumIn value={out} onChange={setOut} /></Field>
        {p0(out) > 0 && <Field label={t("Paid for what", "किसलिए दिया", "எதற்கு")}><TextIn value={outFor} onValue={setOutFor} /></Field>}
        <Field label={t("Card machine total ₹", "कार्ड मशीन कुल ₹", "கார்டு மெஷின் மொத்தம் ₹")}><NumIn value={card} onChange={setCard} /></Field>
        <Field label={t("UPI total ₹", "UPI कुल ₹", "UPI மொத்தம் ₹")}><NumIn value={upi} onChange={setUpi} /></Field>
      </div>
      <CameraBtn kind="" label={files.length ? `${files.length} ${t("photo(s)", "फोटो", "புகைப்படம்")}` : t("Photo of the machine slip (optional)", "मशीन पर्ची की फोटो", "மெஷின் சீட்டின் புகைப்படம்")} onFiles={(f) => setFiles([...files, ...f])} />
      {any && <p>{t("To the bank", "बैंक के लिए", "வங்கிக்கு")}: <strong>{rs(Math.max(0, total - p0(kept)))}</strong></p>}
      {bad && <p className="muted small">{bad}</p>}
      <Err error={error} />
      <Btn kind="primary" className="block" disabled={busy || !any || !!bad || !place} onClick={save}>{busy ? "…" : t("Save cash count", "कैश गिनती सेव करें", "பண எண்ணிக்கையைச் சேமி")}</Btn>
      <Section title={t("Cash to the bank", "बैंक में कैश", "வங்கிக்குப் பணம்")}>
        {data?.wait && <p>{t("Still with the shop", "अभी दुकान में", "கடையில் உள்ளது")}: <strong className={data.wait.waiting_p > 0 ? "" : "ok"}>{rs(data.wait.waiting_p)}</strong></p>}
        <Btn className="block" onClick={() => setDep(true)}><Icon name="account_balance" size={20} /> {t("Cash went to the bank or office", "कैश बैंक या ऑफिस गया", "பணம் வங்கி/அலுவலகம் சென்றது")}</Btn>
        <Deposits rows={data?.deps ?? []} />
      </Section>
      {dep && <Deposit place={place} max={data?.wait?.waiting_p} onClose={() => setDep(false)} onDone={() => { setDep(false); reload(); }} />}
    </Page>
  );
}

function Deposits({ rows, onPick }: { rows: Row[]; onPick?: (r: Row) => void }) {
  const t = useT();
  const m = useMasters();
  if (!rows.length) return null;
  return <ul className="list">{rows.map((x) => (
    <li key={x.id}><span><strong>{rs(x.amount_p)}</strong> <span className="muted small">{day(x.deposited_on)} · {x.how === "bank" ? t("bank", "बैंक", "வங்கி") : t("handed over", "सौंपा", "ஒப்படைத்தது")}{x.reference ? ` · ${x.reference}` : ""}{onPick ? ` · ${m.byId.get(x.location_id)?.name}` : ""}</span></span>
      {x.confirmed_at ? <Chip tone="ok">{t("Office saw it", "ऑफिस ने देखा", "அலுவலகம் பார்த்தது")}</Chip> : onPick ? <Btn small onClick={() => onPick(x)}>{t("Check")}</Btn> : <Chip tone="wait">{t("Office to check", "ऑफिस जाँचेगा", "அலுவலகம் சரிபார்க்கும்")}</Chip>}</li>))}</ul>;
}

function Deposit({ place, max, onClose, onDone }: { place: string; max?: number; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [amt, setAmt] = useState(max && max > 0 ? String(max / 100) : "");
  const [on, setOn] = useState(businessDate());
  const [how, setHow] = useState("bank");
  const [ref, setRef] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try {
      const up = (await Promise.all(files.map((f) => shrinkImage(f)))).map((f) => ({ path: photoPath(place, f.name), blob: f as Blob }));
      await send(t("Bank deposit", "बैंक में जमा", "வங்கி டெபாசிட்"), "record_deposit", { p_location: place, p_amount_p: p0(amt), p_on: on, p_how: how, p_ref: ref || null, p_photos: up.map((x) => x.path), p_note: null }, up);
      toast(t("Saved", "सेव हुआ", "சேமிக்கப்பட்டது")); onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Cash handed on", "कैश आगे दिया", "பணம் ஒப்படைப்பு")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !(p0(amt) > 0) || (how === "bank" && !files.length) || (how !== "bank" && !ref.trim())} onClick={save}>{busy ? "…" : t("Save", "सेव करें", "சேமி")}</Btn>}>
      <Field label={t("Where", "कहाँ", "எங்கே")}><Choice value={how} onChange={setHow} options={[{ value: "bank", label: t("Bank", "बैंक", "வங்கி") }, { value: "handed_over", label: t("Given to someone", "किसी को दिया", "ஒருவரிடம் கொடுத்தது") }]} /></Field>
      <Field label={t("Amount ₹", "रकम ₹", "தொகை ₹")}><NumIn value={amt} onChange={setAmt} /></Field>
      <Field label={t("Date", "तारीख", "தேதி")}><input type="date" value={on} max={businessDate()} onChange={(e) => setOn(e.target.value)} /></Field>
      <Field label={how === "bank" ? t("Slip number (optional)", "पर्ची नंबर", "சீட்டு எண்") : t("Given to whom", "किसको दिया", "யாரிடம்")}><TextIn value={ref} onValue={setRef} /></Field>
      <CameraBtn kind="" label={files.length ? `${files.length} ${t("photo(s)", "फोटो", "புகைப்படம்")}` : how === "bank" ? t("Photo of the bank slip", "बैंक पर्ची की फोटो", "வங்கி சீட்டின் புகைப்படம்") : t("Photo (optional)", "फोटो", "புகைப்படம்")} onFiles={(f) => setFiles([...files, ...f])} />
      <Err error={error} />
    </Sheet>
  );
}

/** Sales are in but nothing says how they were paid: cash is unknown, not ₹0. */
const unpaid = (r: Row) => Number(r.total_p) > 0 && !r.pay_from;
const diffTone = (v: unknown, tol: number) => (v == null ? "" : Math.abs(Number(v)) > tol ? "bad" : "ok");

function Office({ tab }: { tab: string }) {
  const t = useT();
  const m = useMasters();
  const [from, setFrom] = useState(addDays(businessDate(), -7));
  const [to, setTo] = useState(businessDate());
  const [pick, setPick] = useState<Row | null>(null);
  const [see, setSee] = useState<Row | null>(null);
  const { data, error, reload } = useLoad(async () => {
    const [days, tills, wait, deps, tol] = await Promise.all([
      q<Row[]>(sb.from("cash_day").select("*").gte("business_date", from).lte("business_date", to).order("business_date", { ascending: false }).limit(1000)),
      q<Row[]>(sb.from("till_day").select("*").gte("business_date", from).lte("business_date", to).order("business_date", { ascending: false }).limit(400)),
      q<Row[]>(sb.from("cash_with_shop").select("*").order("waiting_p", { ascending: false })),
      q<Row[]>(sb.from("cash_deposits").select("*").is("deleted_at", null).order("confirmed_at", { ascending: false, nullsFirst: true }).order("deposited_on", { ascending: false }).limit(60)),
      q<Row | null>(sb.from("settings").select("value").eq("key", "cash_tolerance_p").maybeSingle())]);
    return { days, tills, wait, deps, tol: Number(tol?.value ?? 10000) };
  }, [from, to]);
  useLive(["cash_closings", "cash_deposits", "sales_orders"], reload);
  const sum = (k: string) => (data?.days ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const paid = (k: string) => sum(k) + (data?.tills ?? []).filter((r) => Number(r.sold_p)).reduce((s, r) => s + Number(r[k]), 0);   // a shared till's payments belong to no single shop
  const diff = sum("diff_p") + sum("about_p") + (data?.tills ?? []).reduce((s, r) => s + Number(r.about_p ?? 0), 0);
  const about = (v: unknown) => `${t("about")} ${rs0(Math.abs(Number(v)))} ${Number(v) < 0 ? t("short") : t("over")}`;
  const waiting = (data?.wait ?? []).reduce((s, r) => s + Number(r.waiting_p), 0), check = (data?.deps ?? []).filter((x) => !x.confirmed_at).length;
  const r2 = (v: unknown) => (v == null ? "" : Number(v) / 100);
  return (
    <Page title={t("Cash", "कैश", "பணம்")} back="" right={<a className="btn small" href="#/cash/count">{t("Count", "गिनती", "எண்ணிக்கை")}</a>}>
      <Tabs value={tab} onChange={(x) => go(`cash/${x}`)} tabs={[{ id: "days", label: t("Day by day") }, { id: "bank", label: t("Cash to the bank", "बैंक में कैश", "வங்கிக்குப் பணம்"), badge: check || undefined }]} />
      <Err error={error} />
      {!data ? <Loading /> : tab === "days" ? <>
        <div className="form-grid"><Field label={t("From", "किससे", "யாரிடமிருந்து")}><input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field><Field label={t("To")}><input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field></div>
        <div className="stats">
          <Stat label={t("Money in, Petpooja")} value={rs0(sum("total_p"))} sub={`${t("cash")} ${rs0(paid("cash_p"))} · ${t("card")} ${rs0(paid("card_p"))} · UPI ${rs0(paid("upi_p"))} · ${t("online")} ${rs0(paid("online_p"))}`} />
          <Stat label={t("Counted against Petpooja cash")} value={rs0(diff)} sub={t("minus = short, plus = over")} tone={diff < -data.tol ? "bad" : undefined} />
        </div>
        <Table rows={data.days} onRow={(r) => r.closing_id && setSee(r)} empty={t("No sales or cash counts in these days.")} cols={[
          { k: "business_date", p: "bare", h: t("Day", "दिन", "நாள்"), f: (v) => day(v) }, { k: "location_id", p: "title", h: t("Shop", "दुकान", "கடை"), f: (v) => m.byId.get(String(v))?.name },
          { k: "cash_p", h: t("Cash sales"), cls: "n", f: (v, r) => (unpaid(r) ? t("not known") : rs0(v)) },
          { k: "counted_p", h: t("Counted", "गिना गया", "எண்ணப்பட்டது"), cls: "n", f: (v) => (v == null ? <Chip tone="bad">{t("not counted")}</Chip> : rs0(v)) },
          { k: "diff_p", p: "amount", h: t("Difference", "फ़र्क", "வித்தியாசம்"), cls: "n", f: (v, r) => <span className={diffTone(v, data.tol)}>{v == null ? (r.about_p != null ? about(r.about_p) : !Number(r.total_p) ? t("no sales yet") : !r.closing_id ? "—" : t("needs the day-wise report")) : !Number(v) ? t("exact") : `${rs0(Math.abs(Number(v)))} ${Number(v) < 0 ? t("short") : t("over")}`}</span> },
          { k: "card_p", p: "hide", h: t("Card", "कार्ड", "கார்டு"), cls: "n", f: (v) => rs0(v) }, { k: "upi_p", p: "hide", h: "UPI", cls: "n", f: (v) => rs0(v) },
          { k: "online_p", p: "hide", h: t("Online"), cls: "n", f: (v) => rs0(v) }, { k: "total_p", h: t("All sales"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> }]} />
        {data.tills.length > 0 && <Section title={t("Tills shared by several shops")}>
          <Table rows={data.tills} empty="" cols={[
            { k: "business_date", p: "bare", h: t("Day", "दिन", "நாள்"), f: (v) => day(v) }, { k: "outlet_name", p: "title", h: t("Till") },
            { k: "cash_p", h: t("Cash sales"), cls: "n", f: (v) => rs0(v) },
            { k: "counted_p", h: t("Counted", "गिना गया", "எண்ணப்பட்டது"), cls: "n", f: (v, r) => (v == null ? <Chip tone="bad">{t("not counted")}</Chip> : `${rs0(v)} (${r.counted_shops}/${r.shops.length} ${t("shops")})`) },
            { k: "about_p", p: "amount", h: t("Difference", "फ़र्क", "வித்தியாசம்"), cls: "n", f: (v, r) => (v == null ? "—" : r.exact ? <span className={diffTone(v, data.tol)}>{rs(v)}</span> : about(v)) },
            { k: "card_p", p: "hide", h: t("Card", "कार्ड", "கார்டு"), cls: "n", f: (v) => rs0(v) }, { k: "upi_p", p: "hide", h: "UPI", cls: "n", f: (v) => rs0(v) }, { k: "total_p", h: t("All sales"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> }]} />
        </Section>}
        {[...data.days, ...data.tills].some((r) => r.about_p != null && !r.exact) && <p className="muted small">{t("“About”: Petpooja's day-wise report runs from midnight to midnight, so cash taken after midnight shows on the next day.")}</p>}
        <p><Btn small disabled={!data.days.length} onClick={() => download(`cash-${from}-${to}.csv`, csv(data.days, [["business_date", "Day"], ["location_id", "Shop", (v) => m.byId.get(String(v))?.name ?? ""], ...(["cash_p", "card_p", "upi_p", "online_p", "other_p", "total_p", "opening_p", "counted_p", "kept_p", "paid_out_p", "diff_p", "about_p", "counted_card_p", "counted_upi_p"].map((k) => [k, `${k.replace(/_p$/, "").replace(/_/g, " ")} ₹`, r2]) as [string, string, (v: unknown) => unknown][]), ["paid_out_note", "paid for"]]))}><Icon name="download" size={20} /> CSV</Btn></p>
      </> : <>
        <div className="stats"><Stat label={t("Cash still at the shops")} value={rs0(waiting)} tone={waiting > 0 ? "wait" : "ok"} /><Stat label={t("Deposits to check")} value={check} tone={check ? "wait" : "ok"} /></div>
        <Table rows={data.wait} empty={t("No shop has counted cash yet.")} cols={[{ k: "name", p: "title", h: t("Shop", "दुकान", "கடை") }, { k: "waiting_p", p: "amount", h: t("Still there"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> }, { k: "last_deposit", h: t("Last handed on"), f: (v) => (v ? day(v) : t("never")) }]} />
        <Section title={t("Handed on", "आगे दिया", "ஒப்படைத்தது")}>{data.deps.length ? <Deposits rows={data.deps} onPick={setPick} /> : <Empty>{t("Nothing yet.", "अभी कुछ नहीं।", "இன்னும் எதுவும் இல்லை.")}</Empty>}</Section>
      </>}
      {pick && <CheckDeposit r={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
      {see && <Counted r={see} onClose={() => setSee(null)} />}
    </Page>
  );
}

function CheckDeposit({ r, onClose, onDone }: { r: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const me = useMe();
  const [why, setWhy] = useState("");
  const [error, setError] = useState("");
  const run = async (ok: boolean) => { try { await rpc("check_deposit", { p_deposit: r.id, p_ok: ok, p_reason: why || null }); toast(ok ? t("Confirmed", "पक्का हुआ", "உறுதி செய்யப்பட்டது") : t("Removed", "हटाया", "நீக்கப்பட்டது")); onDone(); } catch (e) { setError((e as Error).message); } };
  const may = ["owner", "admin", "finance"].includes(me.role);
  return (
    <Sheet title={`${m.byId.get(r.location_id)?.name} · ${rs(r.amount_p)}`} onClose={onClose} footer={may && <Btn kind="primary" className="block" onClick={() => run(true)}>{r.how === "bank" ? t("It is in the bank") : t("The cash is here")}</Btn>}>
      <KV rows={[[t("Date", "तारीख", "தேதி"), day(r.deposited_on)], [r.how === "bank" ? t("Slip number", "पर्ची नंबर", "சீட்டு எண்") : t("Given to", "किसे दिया", "யாரிடம் கொடுத்தது"), r.reference ?? "—"]]} />
      <Photos paths={r.photos} />
      {may && <><Field label={t("Not there? Say why, and it goes back to the shop's cash")}><TextIn value={why} onValue={setWhy} /></Field><Btn disabled={!why.trim()} onClick={() => run(false)}>{t("Not received", "नहीं मिला", "கிடைக்கவில்லை")}</Btn></>}
      <Err error={error} />
    </Sheet>
  );
}

function Counted({ r, onClose }: { r: Row; onClose: () => void }) {
  const t = useT();
  const m = useMasters();
  const { data: c } = useLoad(() => q<Row>(sb.from("cash_closings").select("*").eq("id", r.closing_id).single()), [r.closing_id]);
  return (
    <Sheet title={`${m.byId.get(r.location_id)?.name} · ${day(r.business_date)}`} onClose={onClose}>
      {!c ? <Loading /> : <>
        <KV rows={[[t("In the drawer from the night before"), rs(c.opening_p)], [t("+ Cash sales, Petpooja"), unpaid(r) ? t("not known") : rs(r.cash_p)], [t("− Paid out"), `${rs(c.paid_out_p)}${c.paid_out_note ? ` (${c.paid_out_note})` : ""}`],
          [t("= Should be in the drawer"), unpaid(r) ? t("not known") : rs(Number(c.opening_p) + Number(r.cash_p) - Number(c.paid_out_p))], [t("Counted", "गिना गया", "எண்ணப்பட்டது"), <strong key="c">{rs(c.cash_p)}</strong>], [t("Difference", "फ़र्क", "வித்தியாசம்"), r.diff_p != null ? rs(r.diff_p) : r.about_p != null ? `${t("about")} ${rs(r.about_p)}` : t("Petpooja's cash for that day is not in yet")],
          [t("Left for the next day", "अगले दिन के लिए छोड़ा", "அடுத்த நாளுக்கு வைத்தது"), rs(c.kept_p)], [t("Card: machine / Petpooja"), `${rs0(c.card_p)} / ${unpaid(r) ? "—" : rs0(r.card_p)}`], [t("UPI: app / Petpooja"), `${rs0(c.upi_p)} / ${unpaid(r) ? "—" : rs0(r.upi_p)}`]]} />
        <p className="muted small">{Object.entries(c.notes as Record<string, number>).map(([k, v]) => (k === "coins" ? `${t("coins", "सिक्के", "சில்லறை")} ₹${v}` : `₹${k} × ${v}`)).join(" · ")}</p>
        <Photos paths={c.photos} />
        <p className="muted small">{t("Counted", "गिना गया", "எண்ணப்பட்டது")} {when(c.submitted_at)}</p></>}
    </Sheet>
  );
}
