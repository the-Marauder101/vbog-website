// M5: the night count. A short list per shop, counted after close. A number far from what the system expects
// asks for one recount (the first number is kept); nothing is shown of the expected figure, so it cannot be copied.
import { useEffect, useState } from "react";
import { useMasters } from "../data";
import { businessDate, nm, q, rpc, sb, useLang, useLoad, useT, type Row } from "../lib";
import { send } from "../outbox";
import { PlacePicker, usePlace } from "../common";
import { Btn, Chip, Choice, Err, Field, ItemPicker, NumIn, Page, PageLoading, toast } from "../ui";

export default function Count() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [place, setPlace, places] = usePlace();
  const loc = m.byId.get(place);
  const store = ["godown", "home_store"].includes(loc?.type);
  const [kind, setKind] = useState(store ? "monthly_godown" : "nightly");
  useEffect(() => { setKind(store ? "monthly_godown" : "nightly"); }, [place]);
  const d = businessDate();
  const { data, error } = useLoad(async () => {
    if (!place) return { list: [], prev: null as Row | null };
    const list = await q<Row[]>(sb.from("count_lists").select("item_id, sort").eq("location_id", place).order("sort"));
    const prev = await q<Row | null>(sb.from("stock_counts").select("id, submitted_at, late, stock_count_lines(item_id, qty)").eq("location_id", place)
      .eq("business_date", d).eq("kind", kind).maybeSingle());
    // a full count also asks for whatever the books say is there
    const full = kind === "nightly" ? [] : await q<Row[]>(sb.from("stock_on_hand").select("item_id").eq("location_id", place).gt("qty_base", 0));
    const seen = new Set(list.map((x) => x.item_id));
    return { list: [...list, ...full.filter((x) => !seen.has(x.item_id))], prev };
  }, [place, d, kind]);
  // kept on the phone until it is saved: a godown count can take an afternoon
  const draft = `th-count-${place}-${kind}-${d}`;
  const [vals, setValsRaw] = useState<Record<string, string>>({});
  const setVals = (v: Record<string, string>) => { setValsRaw(v); try { if (Object.keys(v).length) localStorage.setItem(draft, JSON.stringify(v)); else localStorage.removeItem(draft); } catch { /* storage full */ } };
  useEffect(() => { try { setValsRaw(JSON.parse(localStorage.getItem(draft) || "{}")); } catch { setValsRaw({}); } setExtra([]); setRecount({}); }, [draft]);
  const [extra, setExtra] = useState<Row[]>([]);
  const [recount, setRecount] = useState<Record<string, string>>({});   // item -> first number, when a recount was asked
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (error) return <Page title={t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை")} back=""><Err error={error} /></Page>;
  if (!data) return <PageLoading title={t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை")} back="" />;
  const listed = data.list.map((x) => m.byId.get(x.item_id)).filter(Boolean) as Row[];
  const more = [...extra, ...Object.keys(vals).map((id) => m.byId.get(id)).filter((i): i is Row => !!i)].filter((i, n, l) => l.findIndex((y) => y.id === i.id) === n && !listed.some((y) => y.id === i.id));
  const items = [...listed, ...more];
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
      const r = await send(`${t("Count", "गिनती", "எண்ணிக்கை")} ${loc?.name ?? ""}`, "submit_count", { p_location: place, p_kind: kind, p_lines: lines, p_date: d, p_note: null });
      toast(r.queued ? t("Saved on this phone; will send when online.", "फोन में सेव; बाद में भेजा जाएगा।", "சேமிக்கப்பட்டது; பின்னர் அனுப்பப்படும்.") : t("Count saved", "गिनती सेव हुई", "எண்ணிக்கை சேமிக்கப்பட்டது"), r.queued ? "wait" : "ok");
      setVals({}); setRecount({});
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Page title={store ? t("Stock count", "स्टॉक गिनती", "இருப்பு எண்ணிக்கை") : t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை")} back="">
      <PlacePicker value={place} onChange={setPlace} places={places} />
      <Field label={t("Count type", "गिनती का प्रकार", "எண்ணிக்கை வகை")}>
        <Choice value={kind} onChange={setKind} cols={3} options={[
          { value: "nightly", label: t("Tonight", "आज रात", "இன்றிரவு") }, { value: "weekly_full", label: t("Full (weekly)", "पूरी (हफ़्ता)", "முழு (வாரம்)") },
          { value: "monthly_godown", label: t("Godown (monthly)", "गोदाम (महीना)", "கிடங்கு (மாதம்)") }]} />
      </Field>
      {data.prev && <p><Chip tone={data.prev.late ? "wait" : "ok"}>{data.prev.late ? t("Saved late", "देर से", "தாமதமாக") : t("Done", "हो गई", "முடிந்தது")}</Chip> {t("Saving again replaces tonight's numbers.", "दोबारा सेव करने पर आज की गिनती बदल जाएगी।", "மீண்டும் சேமித்தால் இன்றைய எண்கள் மாறும்.")}</p>}
      {items.length === 0 && <p className="muted">{t("No count list for this place yet. Add items below; the owner can set the list in Set-up.", "इस जगह की गिनती सूची अभी नहीं है। नीचे सामान जोड़ें; मालिक Set-up में सूची बना सकते हैं।", "இந்த இடத்திற்கு எண்ணிக்கைப் பட்டியல் இல்லை. கீழே பொருட்களைச் சேர்க்கவும்; உரிமையாளர் Set-up இல் பட்டியலை அமைக்கலாம்.")}</p>}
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
