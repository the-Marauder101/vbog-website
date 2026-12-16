// M5: the night count. A short list per shop, counted after close. A number far from what the system expects
// asks for one recount (the first number is kept); nothing is shown of the expected figure, so it cannot be copied.
import { useState } from "react";
import { useMasters } from "../data";
import { businessDate, nm, q, rpc, sb, useLang, useLoad, useT, type Row } from "../lib";
import { send } from "../outbox";
import { PlacePicker, usePlace } from "../common";
import { Btn, Chip, Choice, Err, Field, ItemPicker, Loading, NumIn, Page, toast } from "../ui";

export default function Count() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const loc = m.byId.get(place);
  const [kind, setKind] = useState(loc?.type === "godown" ? "monthly_godown" : "nightly");
  const d = businessDate();
  const { data, error } = useLoad(async () => {
    if (!place) return { list: [], prev: null as Row | null };
    const list = await q<Row[]>(sb.from("count_lists").select("item_id, sort").eq("location_id", place).order("sort"));
    const prev = await q<Row | null>(sb.from("stock_counts").select("id, submitted_at, late, stock_count_lines(item_id, qty)").eq("location_id", place)
      .eq("business_date", d).eq("kind", kind).maybeSingle());
    return { list, prev };
  }, [place, d, kind]);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Row[]>([]);
  const [recount, setRecount] = useState<Record<string, string>>({});   // item -> first number, when a recount was asked
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (error) return <Page title={t("Night count")} back=""><Err error={error} /></Page>;
  if (!data) return <Loading />;
  const items = [...data.list.map((x) => m.byId.get(x.item_id)).filter(Boolean) as Row[], ...extra];
  const filled = items.filter((i) => (vals[i.id] ?? "") !== "");

  const submit = async () => {
    setBusy(true); setErr("");
    try {
      const lines = filled.map((i) => ({ item_id: i.id, qty: Number(vals[i.id]), first_qty: recount[i.id] ?? null }));
      // first pass: ask for a recount of anything far off (only once per item)
      if (navigator.onLine) {
        try {
          const off = await rpc<Row[]>("count_check", { p_location: place, p_lines: lines.filter((l) => l.first_qty == null), p_date: d });
          if (off.length) {
            const r = { ...recount };
            for (const o of off) r[o.item_id] = vals[o.item_id];
            setRecount(r);
            setVals({ ...vals, ...Object.fromEntries(off.map((o) => [o.item_id, ""])) });
            setErr(t("Please count these again", "इन्हें दोबारा गिनें", "இவற்றை மீண்டும் எண்ணவும்") + `: ${off.map((o) => nm(lang, m.byId.get(o.item_id))).join(", ")}`);
            return;
          }
        } catch { /* no check possible: submit as is */ }
      }
      const r = await send(`${t("Count")} ${loc?.name ?? ""}`, "submit_count", { p_location: place, p_kind: kind, p_lines: lines, p_date: d, p_note: null });
      toast(r.queued ? t("Saved on this phone; will send when online.", "फोन में सेव; बाद में भेजा जाएगा।", "சேமிக்கப்பட்டது; பின்னர் அனுப்பப்படும்.") : t("Count saved", "गिनती सेव हुई", "எண்ணிக்கை சேமிக்கப்பட்டது"), r.queued ? "wait" : "ok");
      setVals({}); setRecount({});
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Page title={t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை")} back="">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("Count type")}>
        <Choice value={kind} onChange={setKind} cols={3} options={[
          { value: "nightly", label: t("Tonight", "आज रात", "இன்றிரவு") }, { value: "weekly_full", label: t("Full (weekly)", "पूरी (हफ़्ता)", "முழு (வாரம்)") },
          { value: "monthly_godown", label: t("Godown (monthly)", "गोदाम (महीना)", "கிடங்கு (மாதம்)") }]} />
      </Field>
      {data.prev && <p><Chip tone={data.prev.late ? "wait" : "ok"}>{data.prev.late ? t("Saved late", "देर से", "தாமதமாக") : t("Done", "हो गई", "முடிந்தது")}</Chip> {t("Saving again replaces tonight's numbers.", "दोबारा सेव करने पर आज की गिनती बदल जाएगी।", "மீண்டும் சேமித்தால் இன்றைய எண்கள் மாறும்.")}</p>}
      {items.length === 0 && <p className="muted">{t("No count list for this place yet. Add items below; the owner can set the list in Set-up.")}</p>}
      <ul className="count">
        {items.map((i) => (
          <li key={i.id} className={recount[i.id] !== undefined ? "recount" : ""}>
            <span className="count-name">{nm(lang, i)}{recount[i.id] !== undefined && <Chip tone="wait">{t("count again", "दोबारा गिनें", "மீண்டும் எண்ணு")}</Chip>}</span>
            <NumIn value={vals[i.id] ?? ""} onChange={(v) => setVals({ ...vals, [i.id]: v })} suffix={i.base_unit} label={i.name} />
          </li>
        ))}
      </ul>
      <details><summary>{t("Count something not on the list", "सूची के बाहर का सामान", "பட்டியலில் இல்லாதது")}</summary>
        <ItemPicker items={m.items} onPick={(it) => { if (!items.find((x) => x.id === it.id)) setExtra([...extra, it]); }} />
      </details>
      <Err error={err} />
      <Btn kind="primary" className="block" disabled={busy || !filled.length} onClick={submit}>
        {busy ? "…" : `${t("Save count", "गिनती सेव करें", "எண்ணிக்கையைச் சேமி")} (${filled.length}/${items.length})`}
      </Btn>
    </Page>
  );
}
