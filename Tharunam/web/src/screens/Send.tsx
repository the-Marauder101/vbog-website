// M3, godown side: send goods to a shop. Prices come from the transfer price list; only an owner can change one.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, day, isBoss, nm, q, qty as qtyText, rpc, rs, sb, useLive, useLang, useLoad, useMe, useT, type Row } from "../lib";
import { PlacePicker, usePlace } from "../common";
import { Btn, Chip, Err, Field, ItemPicker, NumIn, Page, Select, TextIn, toast } from "../ui";

type L = { item: Row; qty: string; price: string; reason: string };

export default function Send() {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const [from, setFrom, places] = usePlace(["godown", "home_store", "central_kitchen"]);
  const [party, setParty] = useState("");
  const [lines, setLines] = useState<L[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Row | null>(null);
  const d = businessDate();
  const [order, setOrder] = useState<Row | null>(null);
  const { data: orders, reload } = useLoad(() => q<Row[]>(sb.from("indents").select("*").eq("status", "open").order("created_at")), []);
  useLive(["indents"], reload);
  const waiting = (orders ?? []).filter((o) => o.to_location_id === from);
  const take = (o: Row) => {
    setOrder(o); setParty(o.party_id); setDone(null);
    setLines((o.lines as Row[]).map((l) => ({ item: m.byId.get(l.item_id)!, qty: String(Number(l.qty)), price: "", reason: "" })).filter((l) => l.item));
  };
  const refuse = async (o: Row) => {
    const why = prompt(t("Cannot send this order? Say why; the shop sees it.", "नहीं भेज सकते? कारण लिखें।", "அனுப்ப முடியாதா? காரணம் எழுதவும்."));
    if (!why) return;
    try { await rpc("cancel_indent", { p_indent: o.id, p_reason: why }); reload(); } catch (e) { toast((e as Error).message, "bad"); }
  };

  const { data: prices } = useLoad(() => q<Row[]>(sb.from("price_transfer").select("item_id, party_id, price_p, valid_from").lte("valid_from", d).order("valid_from", { ascending: false })), [d]);
  const priceOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of prices ?? []) {
      const k = `${p.item_id}|${p.party_id ?? ""}`;
      if (!map.has(k)) map.set(k, p.price_p);
    }
    return (item: string) => map.get(`${item}|${party}`) ?? map.get(`${item}|`);
  }, [prices, party]);

  const parties = m.parties.filter((p) => p.active && p.location_id);
  const missing = lines.filter((l) => Number(l.qty) !== 0 && priceOf(l.item.id) == null && !l.price);
  const total = lines.reduce((s, l) => s + Number(l.qty || 0) * (l.price ? Number(l.price) * 100 : priceOf(l.item.id) ?? 0), 0);

  const save = async () => {
    setBusy(true); setError("");
    try {
      const p_lines = lines.filter((l) => Number(l.qty) > 0).map((l) => ({ item_id: l.item.id, qty: Number(l.qty), ...(l.price ? { price_p: Math.round(Number(l.price) * 100), reason: l.reason } : {}) }));
      const id = order ? await rpc<string>("send_indent", { p_indent: order.id, p_lines })
                       : await rpc<string>("create_transfer", { p_from: from, p_party: party, p_note: null, p_date: null, p_lines });
      const tr = await q<Row>(sb.from("transfers").select("id, transfer_no").eq("id", id).single());
      setDone(tr); setLines([]); setOrder(null); setParty(""); reload();
      toast(`${t("Sent", "भेजा", "அனுப்பப்பட்டது")} #${tr.transfer_no}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (done) {
    return (
      <Page title={t("Sent", "भेजा गया", "அனுப்பப்பட்டது")} back="">
        <p className="big">#{done.transfer_no}</p>
        <p>{t("The shop confirms what arrives on their phone. Anything short comes back as a claim.", "दुकान अपने फोन पर पक्का करेगी।", "கடை தங்கள் தொலைபேசியில் உறுதிசெய்யும்.")}</p>
        <Btn kind="primary" className="block" onClick={() => setDone(null)}>{t("Send another", "और भेजें", "இன்னொன்று அனுப்பு")}</Btn>
      </Page>
    );
  }
  return (
    <Page title={t("Send to a shop", "दुकान को भेजें", "கடைக்கு அனுப்பு")} back="">
      <PlacePicker value={from} onChange={setFrom} places={places} />
      {!order && !party && waiting.length > 0 && (
        <section className="section"><h2>{t("Shops are waiting for", "दुकानें इंतज़ार में", "கடைகள் காத்திருக்கின்றன")}</h2>
          <ul className="cards">{waiting.map((o) => (
            <li key={o.id} className="card"><span className="bill-card-top"><strong>{m.byId.get(o.party_id)?.name}</strong><span className="muted small">{t("Order", "ऑर्डर", "ஆர்டர்")} {o.order_no}{o.needed_on ? ` · ${t("for", "के लिए", "தேவை")} ${day(o.needed_on)}` : ""}</span></span>
              <span>{(o.lines as Row[]).map((l) => `${nm(lang, m.byId.get(l.item_id))} ${qtyText(l.qty, m.byId.get(l.item_id)?.base_unit)}`).join(", ")}</span>
              {o.note && <span className="small">“{o.note}”</span>}
              <div className="issue-btns"><Btn onClick={() => refuse(o)}>{t("Cannot send", "नहीं भेज सकते", "அனுப்ப முடியாது")}</Btn><Btn kind="primary" onClick={() => take(o)}>{t("Pack and send", "पैक करें, भेजें", "பேக் செய்து அனுப்பு")}</Btn></div></li>))}</ul></section>
      )}
      {order && <p className="hint-box">{t("Order", "ऑर्डर", "ஆர்டர்")} {order.order_no}: {t("change any quantity you cannot send in full; 0 leaves it out.", "जो पूरा नहीं भेज सकते, मात्रा बदलें; 0 = नहीं।", "முழுமையாக அனுப்ப முடியாததை மாற்றவும்; 0 = இல்லை.")} <button type="button" className="link" onClick={() => { setOrder(null); setParty(""); setLines([]); }}>{t("Back to orders", "वापस", "பின்")}</button></p>}
      {!order && <Field label={t("To", "किसे", "யாருக்கு")}>
        <Select value={party} onChange={setParty} placeholder={t("Choose shop or staff", "दुकान या स्टाफ चुनें", "கடை அல்லது பணியாளர்")}
                options={parties.map((p) => ({ value: p.id, label: `${p.name}${p.type === "staff" ? " (staff food)" : ""}` }))} />
      </Field>}
      {party && (
        <>
          <ItemPicker items={m.items} onPick={(it) => { if (!lines.find((l) => l.item.id === it.id)) setLines([...lines, { item: it, qty: "", price: "", reason: "" }]); }} />
          <ul className="lines">
            {lines.map((l, i) => {
              const p = priceOf(l.item.id);
              const set = (x: Partial<L>) => setLines(lines.map((y, j) => (j === i ? { ...y, ...x } : y)));
              return (
                <li key={l.item.id}>
                  <div className="line-main">
                    <strong>{nm(lang, l.item)}</strong>
                    {p != null ? <span className="muted">{rs(p)} / {l.item.base_unit}</span> : <Chip tone="bad">{t("No price set", "कीमत नहीं", "விலை இல்லை")}</Chip>}
                    <button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>{t("Remove", "हटाएँ", "நீக்கு")}</button>
                  </div>
                  <Field label={t("Quantity", "मात्रा", "அளவு")}><NumIn value={l.qty} onChange={(v) => set({ qty: v })} suffix={l.item.base_unit} autoFocus /></Field>
                  {isBoss(me.role) && (
                    <details>
                      <summary>{t("Different price (owner)")}</summary>
                      <Field label={`₹ / ${l.item.base_unit}`}><NumIn value={l.price} onChange={(v) => set({ price: v })} /></Field>
                      <Field label={t("Why")}><TextIn value={l.reason} onValue={(v) => set({ reason: v })} /></Field>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {missing.length > 0 && <p className="error">{t("Ask the owner to set a transfer price for", "इनकी कीमत मालिक से सेट कराएँ", "இவற்றுக்கு விலை அமைக்கவும்")}: {missing.map((l) => l.item.name).join(", ")}</p>}
          {lines.length > 0 && <p className="total">{t("Value", "मूल्य", "மதிப்பு")}: <strong>{rs(Math.round(total))}</strong></p>}
          <Err error={error} />
          <Btn kind="primary" className="block" disabled={busy || !lines.length || missing.length > 0 || (order ? !lines.some((l) => Number(l.qty) > 0) : lines.some((l) => !(Number(l.qty) > 0)))} onClick={save}>
            {busy ? "…" : t("Send", "भेजें", "அனுப்பு")}
          </Btn>
        </>
      )}
    </Page>
  );
}
