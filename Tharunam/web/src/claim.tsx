// One missing, damaged or overbilled item, and everything that can be done about it: note who promised what by when,
// send the vendor the proof, book what came later, hand back what was bad, or close it with a credit note.
import { useState } from "react";
import { useMasters } from "./data";
import { BUCKET, day, nm, photoPath, q, qty, rpc, rs, sb, shrinkImage, useLang, useLoad, useMe, useT, when, type Me, type Row } from "./lib";
import { send } from "./outbox";
import { waLink } from "./recon";
import { Btn, CameraBtn, Chip, Err, Field, Icon, NumIn, Photos, Sheet, TextIn, toast, type Tone } from "./ui";

export const REASON: Record<string, [string, string?, string?]> = {
  short: ["Less came", "कम आया", "குறைவாக வந்தது"], not_received: ["Did not come", "नहीं आया", "வரவில்லை"], wrong_item: ["Wrong item", "गलत सामान", "தவறான பொருள்"],
  damaged: ["Damaged", "खराब", "சேதம்"], overbilled: ["Overbilled"], price_mismatch: ["Price difference"] };
export const CLAIM_SELECT = "*, purchase_bills(bill_no, bill_date, photos), purchase_bill_lines(bill_id, purchase_bills(bill_no, bill_date, photos)), transfer_lines(transfer_id, transfers(transfer_no, transfer_date))";
const STATUS: Record<string, [string, Tone, string, string]> = { open: ["Open", "wait", "खुला", "திறந்துள்ளது"], sent: ["Asked", "info", "पूछा है", "கேட்டுள்ளோம்"],
  received: ["Came later", "ok", "बाद में आया", "பின்னர் வந்தது"], credited: ["Credited", "ok", "पैसा वापस मिला", "வரவு வைக்கப்பட்டது"], written_off: ["Written off", "none", "छोड़ दिया", "கைவிடப்பட்டது"] };
export const canSettle = (me: Me) => ["owner", "admin", "finance"].includes(me.role);
const billOf = (c: Row): Row | null => c.purchase_bill_lines?.purchase_bills ?? c.purchase_bills ?? null;

export function ClaimCard({ c, onPick, late }: { c: Row; onPick: () => void; late?: boolean }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const it = m.byId.get(c.item_id);
  const [en, tone, hi, ta] = STATUS[c.status] ?? [c.status, "none" as Tone];
  const word = t(en, hi, ta);
  const overdue = late || (c.due_on && ["open", "sent"].includes(c.status) && c.due_on < new Date().toISOString().slice(0, 10));
  return (
    <button type="button" className="card link" onClick={onPick}>
      <span className="bill-card-top"><strong>{it ? nm(lang, it) : t("Whole bill", "पूरा बिल", "முழு பில்")}{Number(c.qty_short) > 0 ? ` · ${qty(c.qty_short, it?.base_unit)}` : ""}</strong><span className="amt">{rs(c.value_p)}</span></span>
      <span className="muted">{c.against === "vendor" ? `${m.byId.get(c.vendor_id)?.name ?? "?"} · ${t("bill", "बिल", "பில்")} ${billOf(c)?.bill_no ?? "—"}` : `${t("Godown", "गोदाम", "கிடங்கு")} · #${c.transfer_lines?.transfers?.transfer_no ?? ""}`}</span>
      <span className="muted small">{m.byId.get(c.location_id)?.name} · {when(c.raised_at)}</span>
      <span className="flagchips">
        <Chip tone={overdue ? "bad" : tone}>{overdue && c.due_on ? `${t("Promised", "वादा", "வாக்கு")} ${day(c.due_on)}` : late ? t("Open · late", "खुला · देर", "திறந்துள்ளது · தாமதம்") : word}</Chip>
        <Chip>{t(...(REASON[c.reason] ?? [c.reason]))}</Chip>
        {c.returned_at && <Chip tone="info">{t("Sent back", "लौटाया", "திருப்பி அனுப்பப்பட்டது")}</Chip>}
        {!overdue && c.due_on && ["open", "sent"].includes(c.status) && <Chip tone="info">{t("by", "तक", "க்குள்")} {day(c.due_on)}</Chip>}
      </span>
    </button>
  );
}

export function ClaimSheet({ claim, onClose, onDone }: { claim: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const it = m.byId.get(claim.item_id);
  const v = m.byId.get(claim.vendor_id);
  const bill = billOf(claim);
  const billId = claim.bill_id ?? claim.purchase_bill_lines?.bill_id;
  const { data: notes, reload } = useLoad(() => q<Row[]>(sb.from("claim_notes").select("*").eq("claim_id", claim.id).order("at", { ascending: false })), [claim.id]);
  const open = ["open", "sent"].includes(claim.status);
  const goods = ["short", "not_received", "damaged", "wrong_item"].includes(claim.reason) && Number(claim.qty_short) > 0;
  const [mode, setMode] = useState<"" | "note" | "arrived" | "returned" | "close">("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  const [n, setN] = useState(String(Number(claim.qty_short)));
  const [ref, setRef] = useState(claim.credit_note_ref ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (f: () => Promise<unknown>, stay = false) => {
    setBusy(true); setError("");
    try { await f(); toast(t("Saved", "सेव हुआ", "சேமிக்கப்பட்டது")); if (stay) { setMode(""); setNote(""); reload(); } else onDone(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const withPhotos = async (fn: string, args: Row) => {
    const small = await Promise.all(files.map((f) => shrinkImage(f)));
    const up = small.map((f) => ({ path: photoPath(claim.location_id, f.name), blob: f as Blob }));
    await send(t("Missing item", "जो सामान नहीं आया", "வராத பொருள்"), fn, { ...args, p_photos: up.map((u) => u.path), p_note: note || null }, up);
  };
  const setStatus = (s: string) => rpc("set_claim", { p_claim: claim.id, p_status: s, p_ref: ref || null, p_note: note || null });

  // the bill photo goes along: attached where the phone can share files, else as a link that works for a week
  const tell = async () => {
    const what = `${it?.name ?? "the bill"}${Number(claim.qty_short) > 0 ? ` ${qty(claim.qty_short, it?.base_unit)}` : ""}`;
    const from = claim.against === "vendor" ? `Hello ${v?.name ?? ""}, this is Tharunam (${m.byId.get(claim.location_id)?.name ?? ""}). Your bill ${bill?.bill_no ?? ""} of ${day(bill?.bill_date)}`
                                            : `${m.byId.get(claim.location_id)?.name ?? ""}: godown transfer #${claim.transfer_lines?.transfers?.transfer_no ?? ""}`;
    let text = `${from}: ${what}, ${(REASON[claim.reason]?.[0] ?? claim.reason).toLowerCase()} (${rs(claim.value_p)}). ${claim.against === "vendor" ? "Please send it, or a credit note." : "Please send the rest."}`;
    const paths: string[] = [...(bill?.photos ?? []), ...(claim.photos ?? [])];
    try {
      if (paths.length && navigator.canShare) {
        const got = await Promise.all(paths.slice(0, 4).map(async (p, i) => { const { data } = await sb.storage.from(BUCKET).download(p); return data ? new File([data], `bill-${i + 1}.${p.split(".").pop()}`, { type: data.type }) : null; }));
        const fs = got.filter(Boolean) as File[];
        if (fs.length && navigator.canShare({ files: fs })) { await navigator.share({ files: fs, text }); await run(() => setStatus("sent")); return; }
      }
    } catch (e) { if ((e as Error).name === "AbortError") return; }
    if (paths[0]) { const { data } = await sb.storage.from(BUCKET).createSignedUrl(paths[0], 7 * 86400); if (data?.signedUrl) text += ` Bill photo: ${data.signedUrl}`; }
    window.open(waLink(claim.against === "vendor" ? v?.phone : null, text), "_blank", "noopener");
    if (claim.status === "open") await run(() => setStatus("sent"));
  };

  return (
    <Sheet title={`${it ? nm(lang, it) : t("Whole bill", "पूरा बिल", "முழு பில்")}${Number(claim.qty_short) > 0 ? ` · ${qty(claim.qty_short, it?.base_unit)}` : ""}`} onClose={onClose}>
      <p>{rs(claim.value_p)} · {t(...(REASON[claim.reason] ?? [claim.reason]))} · {claim.against === "vendor" ? v?.name : t("Godown", "गोदाम", "கிடங்கு")}
        {billId && <> · <a href={`#/bill/${billId}`}>{t("Open the bill", "बिल खोलें", "பில்லைத் திற")}</a></>}</p>
      <Photos paths={[...(bill?.photos ?? []), ...(claim.photos ?? [])]} />
      {!open && <p><Chip tone={STATUS[claim.status]?.[1]}>{t(STATUS[claim.status]?.[0] ?? claim.status, STATUS[claim.status]?.[2], STATUS[claim.status]?.[3])}</Chip> {claim.credit_note_ref} {day(claim.resolved_at)}</p>}
      {open && !mode && (
        <div className="stack">
          <Btn kind="primary" className="block" disabled={busy} onClick={tell}><Icon name="chat" size={20} /> {claim.against === "vendor" ? t("Message the vendor with the bill photo", "बिल की फोटो के साथ विक्रेता को मैसेज", "பில் படத்துடன் விற்பனையாளருக்குச் செய்தி") : t("Message the godown", "गोदाम को मैसेज", "கிடங்குக்குச் செய்தி")}</Btn>
          {goods && <Btn className="block" onClick={() => setMode("arrived")}>{t("It came later", "बाद में आ गया", "பின்னர் வந்தது")}</Btn>}
          {["damaged", "wrong_item"].includes(claim.reason) && !claim.returned_at && <Btn className="block" onClick={() => setMode("returned")}>{t("Sent back to them", "वापस भेजा", "திருப்பி அனுப்பியது")}</Btn>}
          <Btn className="block" onClick={() => setMode("note")}>{t("Note what they said", "उन्होंने क्या कहा", "அவர்கள் சொன்னது")}</Btn>
          {canSettle(me) && <Btn className="block" onClick={() => setMode("close")}>{t("Credit note, or close it")}</Btn>}
        </div>
      )}
      {mode === "note" && <>
        <Field label={t("What did they say?", "क्या कहा?", "என்ன சொன்னார்கள்?")}><TextIn value={note} onValue={setNote} autoFocus /></Field>
        <Field label={t("Promised by (optional)", "किस तारीख तक", "எந்த தேதிக்குள்")}><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </>}
      {mode === "arrived" && <>
        <Field label={t("How much came now", "अब कितना आया", "இப்போது எவ்வளவு வந்தது")}><NumIn value={n} onChange={setN} suffix={it?.base_unit} /></Field>
        <CameraBtn kind="" label={files.length ? `${files.length} ${t("photo(s)", "फ़ोटो", "படங்கள்")}` : t("Photo (optional)", "फोटो", "புகைப்படம்")} onFiles={(f) => setFiles([...files, ...f])} />
      </>}
      {mode === "returned" && <>
        <CameraBtn kind="" label={files.length ? `${files.length} ${t("photo(s)", "फ़ोटो", "படங்கள்")}` : t("Photo of what went back", "वापस भेजे माल की फोटो", "திருப்பியதன் புகைப்படம்")} onFiles={(f) => setFiles([...files, ...f])} />
        <Field label={t("Who took it?", "कौन ले गया?", "யார் எடுத்தார்?")}><TextIn value={note} onValue={setNote} /></Field>
      </>}
      {mode === "close" && <>
        <Field label={t("Credit note number")}><TextIn value={ref} onValue={setRef} /></Field>
        <Field label={t("Note", "नोट", "குறிப்பு")}><TextIn value={note} onValue={setNote} /></Field>
      </>}
      <Err error={error} />
      {mode && (
        <div className="row-btns">
          <Btn onClick={() => { setMode(""); setError(""); }}>{t("Back", "वापस", "பின்")}</Btn>
          {mode === "note" && <Btn kind="primary" disabled={busy || !note.trim()} onClick={() => run(() => rpc("claim_note", { p_claim: claim.id, p_note: note, p_due: due || null }), true)}>{t("Save", "सेव करें", "சேமி")}</Btn>}
          {mode === "arrived" && <Btn kind="primary" disabled={busy || !(Number(n) > 0)} onClick={() => run(() => withPhotos("claim_arrived", { p_claim: claim.id, p_qty: Number(n) }))}>{t("Add to stock", "स्टॉक में जोड़ें", "இருப்பில் சேர்")}</Btn>}
          {mode === "returned" && <Btn kind="primary" disabled={busy} onClick={() => run(() => withPhotos("claim_returned", { p_claim: claim.id }))}>{t("Save", "सेव करें", "சேமி")}</Btn>}
          {mode === "close" && <><Btn kind="danger" disabled={busy || !note.trim()} title={t("Give a note first")} onClick={() => run(() => setStatus("written_off"))}>{t("Write off")}</Btn>
            <Btn kind="primary" disabled={busy || !ref.trim()} onClick={() => run(() => setStatus("credited"))}>{t("Credited", "पैसा वापस मिला", "வரவு வைக்கப்பட்டது")}</Btn></>}
        </div>
      )}
      {!open && canSettle(me) && claim.status !== "received" && <Btn disabled={busy} onClick={() => run(() => setStatus("open"))}>{t("Re-open")}</Btn>}
      {(notes?.length || claim.note) ? (
        <><h3>{t("What happened so far", "अब तक", "இதுவரை")}</h3><ul className="timeline">
          {(notes ?? []).map((x) => <li key={x.id}>{x.note}<span className="muted small">{when(x.at)}</span></li>)}
          {claim.note && <li>{claim.note}<span className="muted small">{when(claim.raised_at)}</span></li>}
        </ul></>) : null}
    </Sheet>
  );
}
