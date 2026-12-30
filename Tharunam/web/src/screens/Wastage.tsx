// M5: log wastage (or food given to staff) as it happens, so it is never counted as theft at night.
import { useState } from "react";
import { businessDate, nm, q, sb, useLang, useLoad, useT, type Row } from "../lib";
import { useMasters } from "../data";
import { send } from "../outbox";
import { PlacePicker, usePlace } from "../common";
import { Btn, Choice, Err, Field, ItemPicker, NumIn, Page, TextIn, toast } from "../ui";

export default function Wastage() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const [kind, setKind] = useState<"waste" | "staff">("waste");
  const [item, setItem] = useState<Row | null>(null);
  const [qn, setQn] = useState("");
  const [reason, setReason] = useState("spilled");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const d = businessDate();
  const { data: today, reload } = useLoad(() => place
    ? q<Row[]>(sb.from("wastage").select("id, item_id, qty_base, reason, logged_at").eq("location_id", place).eq("business_date", d).order("logged_at", { ascending: false }))
    : Promise.resolve([]), [place, d]);

  const save = async () => {
    if (!item) return;
    setBusy(true); setError("");
    try {
      const r = kind === "waste"
        ? await send(t("Wastage", "बर्बादी", "வீணானது"), "log_wastage", { p_location: place, p_item: item.id, p_qty: Number(qn), p_reason: reason, p_note: note || null })
        : await send(t("Staff food", "स्टाफ़ का खाना", "ஊழியர் உணவு"), "issue_staff", { p_location: place, p_item: item.id, p_qty: Number(qn), p_note: note || null });
      toast(r.queued ? t("Saved on this phone; will send when online.", "फोन में सेव; बाद में भेजा जाएगा।", "சேமிக்கப்பட்டது; பின்னர் அனுப்பப்படும்.") : t("Logged", "दर्ज हुआ", "பதிவானது"), r.queued ? "wait" : "ok");
      setItem(null); setQn(""); setNote(""); reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Page title={t("Wastage", "बर्बादी", "வீணானது")} back="">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("What happened", "क्या हुआ", "என்ன நடந்தது")}>
        <Choice value={kind} onChange={(v) => setKind(v as "waste" | "staff")} cols={2}
                options={[{ value: "waste", label: t("Wasted", "बर्बाद", "வீணானது") }, { value: "staff", label: t("Given to staff", "स्टाफ को दिया", "பணியாளருக்கு") }]} />
      </Field>
      {item ? <p className="picked"><strong>{nm(lang, item)}</strong> <button type="button" className="link" onClick={() => setItem(null)}>{t("change", "बदलें", "மாற்று")}</button></p>
            : <ItemPicker items={m.items} onPick={setItem} />}
      {item && (
        <>
          <Field label={t("How much", "कितना", "எவ்வளவு")}><NumIn value={qn} onChange={setQn} suffix={item.base_unit} autoFocus /></Field>
          {kind === "waste" && (
            <Field label={t("Why", "क्यों", "ஏன்")}>
              <Choice value={reason} onChange={setReason} cols={3} options={[
                { value: "spilled", label: t("Spilt", "गिर गया", "சிந்தியது") }, { value: "expired", label: t("Expired", "खराब/पुराना", "காலாவதி") },
                { value: "damaged", label: t("Damaged", "टूटा", "சேதம்") }, { value: "returned", label: t("Customer return", "वापस", "திருப்பம்") },
                { value: "other", label: t("Other", "अन्य", "மற்றவை") }]} />
            </Field>
          )}
          <Field label={t("Note (optional)", "नोट", "குறிப்பு")}><TextIn value={note} onValue={setNote} /></Field>
          <Err error={error} />
          <Btn kind="primary" className="block" disabled={busy || !(Number(qn) > 0)} onClick={save}>{busy ? "…" : t("Save", "सेव करें", "சேமி")}</Btn>
        </>
      )}
      {(today ?? []).length > 0 && (
        <section className="section"><h2>{t("Today", "आज", "இன்று")}</h2>
          <ul className="list">{today!.map((w) => { const it = m.byId.get(w.item_id); return <li key={w.id}>{nm(lang, it)} · {Number(w.qty_base)} {it?.base_unit} · {w.reason}</li>; })}</ul>
        </section>
      )}
    </Page>
  );
}
