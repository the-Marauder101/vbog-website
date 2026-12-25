// M1 + M2: a delivery arrives. Photo of the bill → the reader fills the lines → tick what actually came.
// Anything short, missing, wrong or damaged becomes a claim against the vendor for Nawaz.
import { useEffect, useState } from "react";
import { useMasters } from "../data";
import { fromPaise, go, FLAG_TEXT, nm, photoPath, q, rpc, rs, sb, shrinkImage, useLang, useLoad, useT, type Row } from "../lib";
import { send } from "../outbox";
import { PlacePicker, usePlace } from "../common";
import { readBill, warmUpReader } from "../reader";
import { Btn, CameraBtn, Chip, Err, Field, ItemPicker, Loading, NumIn, Page, Photos, Select, Sheet, TextIn, toast, Icon, CheckHelp } from "../ui";

export default function Receive({ billId }: { billId?: string }) {
  return billId ? <Tick billId={billId} /> : <Capture />;
}

function Capture() {
  const t = useT();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const [vendor, setVendor] = useState("");
  const [vendorText, setVendorText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(warmUpReader, []);
  const vendors = m.vendors.filter((v) => v.active && !v.is_internal);
  const start = async () => {
    setError("");
    if (!place) return;
    setBusy(t("Saving photos…", "फोटो सेव हो रही है…", "புகைப்படங்கள் சேமிக்கப்படுகின்றன…"));
    try {
      const shrunk = await Promise.all(files.map((f) => shrinkImage(f)));
      const paths = shrunk.map((f) => photoPath(place, f.name));
      const args = {
        p_location: place, p_vendor: vendor || null, p_vendor_text: vendor ? null : vendorText || null, p_bill_no: null,
        p_bill_date: null, p_photos: paths, p_lines: [], p_source: "photo",
      };
      const r = await send(t("Delivery photo"), "create_bill", args, shrunk.map((f, i) => ({ path: paths[i], blob: f })));
      if (r.queued) {
        toast(t("No signal. Photo saved on this phone; it will be sent later.", "नेटवर्क नहीं। फोटो फोन में सेव है, बाद में भेजी जाएगी।", "இணைப்பு இல்லை. புகைப்படம் சேமிக்கப்பட்டது; பின்னர் அனுப்பப்படும்."), "wait");
        go("");
        return;
      }
      const id = r.data as string;
      setBusy(t("Reading the bill… The first one on a phone takes longer.", "बिल पढ़ा जा रहा है… फोन पर पहली बार ज़्यादा समय लगता है।", "பில் படிக்கப்படுகிறது… முதல் முறை அதிக நேரம் ஆகும்."));
      try { await readBill(id, shrunk); }
      catch (e) { toast(`${t("Could not read the bill; enter the lines by hand.", "बिल पढ़ा नहीं जा सका; लाइनें खुद भरें।", "பில்லைப் படிக்க முடியவில்லை; கையால் உள்ளிடவும்.")} (${(e as Error).message})`, "bad"); }
      go(`receive/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  return (
    <Page title={t("Delivery arrived", "माल आया", "சரக்கு வந்தது")} back="">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("From which vendor", "किस विक्रेता से", "எந்த விற்பனையாளர்")}>
        <Select value={vendor} onChange={setVendor} placeholder={t("Not sure / not in list", "पता नहीं / सूची में नहीं", "தெரியவில்லை / பட்டியலில் இல்லை")}
                options={vendors.map((v) => ({ value: v.id, label: v.name }))} />
      </Field>
      {!vendor && <Field label={t("Name on the bill (optional)", "बिल पर नाम", "பில்லில் உள்ள பெயர்")}><TextIn value={vendorText} onValue={setVendorText} /></Field>}
      <CameraBtn label={files.length ? t("Add another page", "एक और पेज", "இன்னொரு பக்கம்") : t("Photo of the bill", "बिल की फोटो लें", "பில்லின் புகைப்படம்")}
                 onFiles={(f) => setFiles((x) => [...x, ...f])} />
      {files.length > 0 && (
        <ul className="files">
          {files.map((f, i) => <li key={i}>📄 {f.name} <button type="button" className="link" onClick={() => setFiles(files.filter((_, j) => j !== i))}>{t("Remove", "हटाएँ", "நீக்கு")}</button></li>)}
        </ul>
      )}
      <Err error={error} />
      <Btn kind="primary" className="block" disabled={!files.length || !place || !!busy} onClick={start}>
        {busy || t("Next: check what came", "आगे: जो आया उसे जाँचें", "அடுத்து: வந்ததைச் சரிபார்")}
      </Btn>
      <p className="muted small">{t("No bill? Take a photo of the goods or the challan. Quantity-only challans are fine.", "बिल नहीं? माल या चालान की फोटो लें।", "பில் இல்லையா? பொருட்கள் அல்லது சலானைப் படம் எடுக்கவும்.")}</p>
      <Pending />
    </Page>
  );
}

/** Deliveries photographed but not yet ticked, for the places this person works at. */
function Pending() {
  const t = useT();
  const [, , places] = usePlace();
  const ids = places.map((p) => p.id);
  const { data } = useLoad(() => ids.length
    ? q<Row[]>(sb.from("purchase_bills").select("id, vendor_text, bill_no, bill_date, created_at, location_id, vendors(name), receipts(id)")
        .in("location_id", ids).in("status", ["draft"]).is("deleted_at", null).order("created_at", { ascending: false }).limit(20))
    : Promise.resolve([]), [ids.join(",")]);
  const open = (data ?? []).filter((b) => !b.receipts?.length);
  if (!open.length) return null;
  return (
    <section className="section">
      <h2>{t("Not ticked yet", "अभी टिक नहीं हुआ", "இன்னும் டிக் செய்யவில்லை")}</h2>
      <ul className="list">
        {open.map((b) => (
          <li key={b.id}><a href={`#/receive/${b.id}`}>{b.vendors?.name ?? b.vendor_text ?? t("Unknown vendor")} <span className="muted">· {b.bill_no ?? ""} {new Date(b.created_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span></a></li>
        ))}
      </ul>
    </section>
  );
}

type Mark = { cond: "ok" | "short" | "not_received" | "wrong_item" | "damaged"; qty: string; note: string };

function Tick({ billId }: { billId: string }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data, error, reload } = useLoad(async () => {
    const bill = await q<Row>(sb.from("purchase_bills").select("*, vendors(name), locations(name)").eq("id", billId).single());
    const lines = await q<Row[]>(sb.from("purchase_bill_lines").select("*").eq("bill_id", billId).order("line_no"));
    const rec = await q<Row[]>(sb.from("receipts").select("id, received_at").eq("bill_id", billId));
    return { bill, lines, received: rec.length > 0 };
  }, [billId]);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [edit, setEdit] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<Row | null>(null);

  if (error) return <Page title={t("Delivery")} back="receive"><Err error={error} /></Page>;
  if (!data) return <Loading />;
  const { bill, lines, received } = data;
  const mark = (id: string): Mark => marks[id] ?? { cond: "ok", qty: "", note: "" };
  const setMark = (id: string, p: Partial<Mark>) => setMarks({ ...marks, [id]: { ...mark(id), ...p } });

  const confirm = async () => {
    setBusy(true); setErr("");
    try {
      const payload = lines.map((l) => {
        const k = mark(l.id);
        return { bill_line_id: l.id, condition: k.cond, qty_received: k.cond === "short" || k.cond === "damaged" ? k.qty : null, note: k.note || null };
      });
      const r = await rpc<Row>("receive_bill", { p_bill: billId, p_lines: payload });
      setResult(r);
      toast(t("Received", "माल प्राप्त", "பெறப்பட்டது"));
      reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  // a delivery photographed with no signal arrives unread
  const read = async () => {
    setReading(true); setErr("");
    try { await readBill(billId); reload(); } catch (e) { setErr((e as Error).message); } finally { setReading(false); }
  };

  const flags: string[] = bill.flags ?? [];
  // marked until someone changes the line
  const unsure = (l: Row) => ((bill.extract_raw?.lines ?? []) as Row[]).some((x) => x.unsure && x.item === l.item_text
    && (x.qty ?? null) === (l.qty == null ? null : Number(l.qty)) && (x.amount == null || Math.round(x.amount * 100) === l.amount_p));
  return (
    <Page title={bill.vendors?.name ?? bill.vendor_text ?? t("Delivery", "माल", "சரக்கு")} back="receive">
      <p className="muted">{bill.locations?.name} · {t("Bill", "बिल", "பில்")} {bill.bill_no ?? "—"} · {bill.bill_date ?? ""} · {t("Total", "कुल", "மொத்தம்")} {rs(bill.printed_total_p)}</p>
      <Photos paths={bill.photos ?? []} />
      {flags.length > 0 && (
        <ul className="flags">{flags.map((f) => <li key={f}><Chip tone="bad">!</Chip><div>{t(...(FLAG_TEXT[f] ?? [f]))}<CheckHelp code={f} /></div></li>)}</ul>
      )}
      {received ? (
        <div className="done">
          <p><Chip tone="ok">✓</Chip> {t("Already received.", "पहले ही प्राप्त।", "ஏற்கனவே பெறப்பட்டது.")}</p>
          {result && result.claims > 0 && <p>{t("Claims raised for Nawaz", "नवाज़ के लिए क्लेम", "நவாஸுக்கு கோரிக்கை")}: {result.claims} · {rs(result.claims_value_p)}</p>}
          <Btn className="block" onClick={() => go("receive")}>{t("Next delivery", "अगला माल", "அடுத்த சரக்கு")}</Btn>
        </div>
      ) : (
        <>
          <p className="hint-box">{t("Everything is ticked as came. Change only what did not come in full.", "सब आया मान लिया है। जो पूरा नहीं आया उसे ही बदलें।", "அனைத்தும் வந்ததாக டிக் செய்யப்பட்டுள்ளது. முழுமையாக வராததை மட்டும் மாற்றவும்.")}</p>
          <ul className="lines">
            {lines.map((l) => {
              const k = mark(l.id);
              const item = l.item_id ? m.byId.get(l.item_id) : null;
              return (
                <li key={l.id} className={k.cond === "ok" ? "" : "off"}>
                  <div className="line-main">
                    <strong>{item ? nm(lang, item) : l.item_text}</strong>
                    <span className="muted">{l.qty ?? "?"} {l.unit} {l.rate_p != null ? `× ${rs(l.rate_p)}` : ""} {l.amount_p != null ? `= ${rs(l.amount_p)}` : ""}</span>
                    {unsure(l) && <Chip tone="bad">{t("check with the bill", "बिल से मिलाएँ", "பில்லுடன் சரிபார்")}</Chip>}
                    <button type="button" className="link" onClick={() => setEdit(l)}>{t("Fix", "ठीक करें", "திருத்து")}</button>
                    {!l.item_id && <Chip tone="wait">{t("new item", "नया सामान", "புதிய பொருள்")}</Chip>}
                  </div>
                  <div className="seg" role="radiogroup" aria-label={t("What came")}>
                    {([["ok", t("Came", "आया", "வந்தது")], ["short", t("Less", "कम", "குறைவு")], ["not_received", t("Not came", "नहीं आया", "வரவில்லை")],
                       ["damaged", t("Damaged", "खराब", "சேதம்")], ["wrong_item", t("Wrong", "गलत", "தவறு")]] as const).map(([c, label]) => (
                      <button key={c} type="button" role="radio" aria-checked={k.cond === c} className={k.cond === c ? "on" : ""} onClick={() => setMark(l.id, { cond: c })}>{label}</button>
                    ))}
                  </div>
                  {(k.cond === "short" || k.cond === "damaged") && (
                    <Field label={k.cond === "short" ? t("How much came", "कितना आया", "எவ்வளவு வந்தது") : t("How much is fine", "कितना ठीक है", "எவ்வளவு சரியாக உள்ளது")}>
                      <NumIn value={k.qty} onChange={(v) => setMark(l.id, { qty: v })} suffix={l.unit} autoFocus />
                    </Field>
                  )}
                  {k.cond !== "ok" && <TextIn className="note" placeholder={t("Note (optional)", "नोट", "குறிப்பு")} value={k.note} onValue={(v) => setMark(l.id, { note: v })} />}
                </li>
              );
            })}
          </ul>
          {!lines.length && bill.photos?.length > 0 && <Btn className="block" disabled={reading} onClick={read}>{reading ? t("Reading the bill…", "बिल पढ़ा जा रहा है…", "பில் படிக்கப்படுகிறது…") : t("Read the photo", "फोटो पढ़ें", "புகைப்படத்தைப் படி")}</Btn>}
          <Btn className="block" onClick={() => setEdit({})}><Icon name="add" size={20} /> {lines.length ? t("Add a line the reader missed", "छूटी लाइन जोड़ें", "விடுபட்ட வரியைச் சேர்") : t("Add lines by hand", "लाइनें खुद जोड़ें", "வரிகளைக் கையால் சேர்")}</Btn>
          <Err error={err} />
          <Btn kind="primary" className="block" disabled={busy || !lines.length} onClick={confirm}>
            {busy ? "…" : t("Confirm received", "माल प्राप्त पक्का करें", "பெறப்பட்டதை உறுதிசெய்")}
          </Btn>
        </>
      )}
      {edit && <EditLine bill={bill} lines={lines} line={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

/** Add a line, or fix one the reader got wrong (line has an id). */
function EditLine({ bill, lines, line, onClose, onSaved }: { bill: Row; lines: Row[]; line: Row; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [item, setItem] = useState<Row | null>(line.item_id ? m.byId.get(line.item_id) ?? null : null);
  const [text, setText] = useState<string>(line.item_text ?? "");
  const [qn, setQn] = useState(line.qty == null ? "" : String(Number(line.qty)));
  const [amount, setAmount] = useState(fromPaise(line.amount_p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (remove = false) => {
    setBusy(true); setError("");
    try {
      const amount_p = amount ? Math.round(Number(amount) * 100) : null;
      const same = Number(qn) === Number(line.qty) && amount_p === line.amount_p;
      const next = { id: line.id ?? null, item_id: item?.id ?? null, item_text: item && item.id !== line.item_id ? item.name : text || item?.name, unit: line.unit ?? item?.base_unit ?? "",
                     factor: item && item.id === line.item_id ? line.factor : null, qty: Number(qn), amount_p,
                     rate_p: same ? line.rate_p ?? null : amount_p != null && Number(qn) ? Math.round(amount_p / Number(qn)) : null,
                     gst_pct: same ? line.gst_pct ?? 0 : 0, hand_mark: line.hand_mark ?? null };
      const keep: Row[] = lines.filter((l) => l.id !== line.id || !remove).map((l) => ({ id: l.id, item_id: l.item_id, item_text: l.item_text, unit: l.unit, factor: l.factor, qty: l.qty, rate_p: l.rate_p, amount_p: l.amount_p, gst_pct: l.gst_pct, hand_mark: l.hand_mark }));
      if (!remove) {
        const at = keep.findIndex((l) => l.id === line.id);
        if (at < 0) keep.push(next); else keep[at] = next;
      }
      await rpc("save_bill", { p_bill: bill.id, p_head: {}, p_lines: keep });
      onSaved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={line.id ? t("Fix this line", "लाइन ठीक करें", "வரியைத் திருத்து") : t("Add a line", "लाइन जोड़ें", "வரி சேர்")} onClose={onClose}
           footer={<>
             <Btn kind="primary" className="block" disabled={busy || !qn || (!item && !text)} onClick={() => save()}>{line.id ? t("Save", "सेव करें", "சேமி") : t("Add", "जोड़ें", "சேர்")}</Btn>
             {line.id && <Btn kind="danger" className="block" disabled={busy} onClick={() => save(true)}>{t("Not on the bill: remove", "बिल पर नहीं है: हटाएँ", "பில்லில் இல்லை: நீக்கு")}</Btn>}
           </>}>
      {item ? <p><strong>{nm(lang, item)}</strong> <button type="button" className="link" onClick={() => setItem(null)}>{t("change")}</button></p>
            : <><ItemPicker items={m.items} onPick={setItem} autoFocus />
                <Field label={t("Or the name as written", "या जैसा लिखा है", "அல்லது எழுதியபடி")}><TextIn value={text} onValue={setText} /></Field></>}
      <Field label={t("Quantity", "मात्रा", "அளவு")}><NumIn value={qn} onChange={setQn} suffix={line.unit || item?.base_unit} /></Field>
      <Field label={t("Amount on the bill (₹, optional)", "बिल पर रकम (₹)", "பில்லில் தொகை (₹)")}><NumIn value={amount} onChange={setAmount} /></Field>
      <Err error={error} />
    </Sheet>
  );
}
