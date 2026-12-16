// M3, godown side: send goods to a shop. Prices come from the transfer price list; only an owner can change one.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, isBoss, nm, q, rpc, rs, sb, useLang, useLoad, useMe, useT, type Row } from "../lib";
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
  const missing = lines.filter((l) => priceOf(l.item.id) == null && !l.price);
  const total = lines.reduce((s, l) => s + Number(l.qty || 0) * (l.price ? Number(l.price) * 100 : priceOf(l.item.id) ?? 0), 0);

  const save = async () => {
    setBusy(true); setError("");
    try {
      const id = await rpc<string>("create_transfer", {
        p_from: from, p_party: party, p_note: null, p_date: null,
        p_lines: lines.map((l) => ({ item_id: l.item.id, qty: Number(l.qty), ...(l.price ? { price_p: Math.round(Number(l.price) * 100), reason: l.reason } : {}) })),
      });
      const tr = await q<Row>(sb.from("transfers").select("id, transfer_no").eq("id", id).single());
      setDone(tr); setLines([]);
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
      <Field label={t("To", "किसे", "யாருக்கு")}>
        <Select value={party} onChange={setParty} placeholder={t("Choose shop or staff", "दुकान या स्टाफ चुनें", "கடை அல்லது பணியாளர்")}
                options={parties.map((p) => ({ value: p.id, label: `${p.name}${p.type === "staff" ? " (staff food)" : ""}` }))} />
      </Field>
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
          <Btn kind="primary" className="block" disabled={busy || !lines.length || missing.length > 0 || lines.some((l) => !(Number(l.qty) > 0))} onClick={save}>
            {busy ? "…" : t("Send", "भेजें", "அனுப்பு")}
          </Btn>
        </>
      )}
    </Page>
  );
}
