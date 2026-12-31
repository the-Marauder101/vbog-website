// M4: two price layers kept apart. Purchase prices (what we pay vendors) and transfer prices (what the godown charges shops).
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, day, go, nm, pct, q, rpc, rs, sb, toPaise, useLang, useLoad, useT, type Row } from "../lib";
import { Btn, Chip, Err, Field, ItemPicker, Loading, NumIn, Page, Select, Sheet, Table, Tabs, TextIn, toast, Icon } from "../ui";

export default function Prices({ tab = "transfer" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Price lists")} back="">
      <Tabs value={tab} onChange={(x) => go(`prices/${x}`)} tabs={[
        { id: "transfer", label: t("Godown → shop") }, { id: "purchase", label: t("Vendor → us") },
        { id: "rises", label: t("Going up") }, { id: "conflicts", label: t("Two prices, one day") }, { id: "drift", label: t("Price drift") }]} />
      {tab === "transfer" && <Transfer />}
      {tab === "purchase" && <Purchase />}
      {tab === "conflicts" && <Conflicts />}
      {tab === "drift" && <Drift />}
      {tab === "rises" && <Rises />}
    </Page>
  );
}

function latest(rows: Row[], key: (r: Row) => string) {
  const m = new Map<string, Row>();
  for (const r of rows) if (!m.has(key(r))) m.set(key(r), r);
  return [...m.values()];
}

function Transfer() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [s, setS] = useState("");
  const [edit, setEdit] = useState<Row | null>(null);
  const d = businessDate();
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("price_transfer").select("*").lte("valid_from", d).order("valid_from", { ascending: false }).order("set_at", { ascending: false })), [d]);
  const rows = useMemo(() => latest(data ?? [], (r) => `${r.item_id}|${r.party_id ?? ""}`)
    .filter((r) => !s || m.byId.get(r.item_id)?.name.toLowerCase().includes(s.toLowerCase()))
    .sort((a, b) => (m.byId.get(a.item_id)?.name ?? "").localeCompare(m.byId.get(b.item_id)?.name ?? "")), [data, s, m.byId]);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="filters"><TextIn type="search" placeholder={t("Find item")} value={s} onValue={setS} aria-label={t("Find item")} /><Btn small kind="primary" onClick={() => setEdit({})}><Icon name="add" size={20} /> {t("Set a price")}</Btn></div>
      <p className="muted small">{t("Prices seeded from the October godown report are marked “confirm”. A transfer cannot go out for an item with no price.")}</p>
      <Table rows={rows} onRow={setEdit} cols={[
        { k: "item_id", p: "title", h: t("Item"), f: (v) => <a href={`#/item/${v}`} onClick={(e) => e.stopPropagation()}>{nm(lang, m.byId.get(String(v)))}</a> },
        { k: "party_id", p: "bare", h: t("For"), f: (v) => (v ? m.byId.get(String(v))?.name : t("every shop")) },
        { k: "price_p", p: "amount", h: t("Price"), cls: "n", f: (v, r) => `${rs(v)} / ${m.byId.get(r.item_id)?.base_unit ?? ""}` },
        { k: "valid_from", h: t("From"), f: (v) => day(v) },
        { k: "reason", h: t("Note"), f: (v) => (String(v ?? "").includes("confirm") ? <Chip tone="wait">{t("confirm")}</Chip> : (v as string) ?? "—") },
      ]} />
      {edit && <SetPrice kind="transfer" row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function Purchase() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [s, setS] = useState("");
  const [edit, setEdit] = useState<Row | null>(null);
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("price_purchase").select("*").order("valid_from", { ascending: false }).order("set_at", { ascending: false })), []);
  const rows = useMemo(() => latest(data ?? [], (r) => `${r.vendor_id ?? ""}|${r.item_id}|${r.unit}`)
    .filter((r) => !s || m.byId.get(r.item_id)?.name.toLowerCase().includes(s.toLowerCase())), [data, s, m.byId]);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="filters"><TextIn type="search" placeholder={t("Find item")} value={s} onValue={setS} aria-label={t("Find item")} /><Btn small kind="primary" onClick={() => setEdit({})}><Icon name="add" size={20} /> {t("Set a price")}</Btn></div>
      <p className="muted small">{t("Agreed purchase prices. A bill line above its vendor's price by more than the set margin is flagged. “Any vendor” is the godown's price sheet.")}</p>
      <Table rows={rows} onRow={setEdit} cols={[
        { k: "item_id", p: "title", h: t("Item"), f: (v) => <a href={`#/item/${v}`} onClick={(e) => e.stopPropagation()}>{nm(lang, m.byId.get(String(v)))}</a> },
        { k: "vendor_id", p: "bare", h: t("Vendor"), f: (v) => (v ? m.byId.get(String(v))?.name : t("any vendor")) },
        { k: "price_p", p: "amount", h: t("Price"), cls: "n", f: (v, r) => `${rs(v)} / ${r.unit || m.byId.get(r.item_id)?.base_unit || ""}` },
        { k: "valid_from", h: t("From"), f: (v) => day(v) },
        { k: "reason", h: t("Note") },
      ]} />
      {edit && <SetPrice kind="purchase" row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function SetPrice({ kind, row, onClose, onDone }: { kind: "transfer" | "purchase"; row: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [item, setItem] = useState<Row | null>(row.item_id ? m.byId.get(row.item_id) ?? null : null);
  const [who, setWho] = useState<string>(kind === "transfer" ? row.party_id ?? "" : row.vendor_id ?? "");
  const [unit, setUnit] = useState<string>(row.unit ?? "");
  const [price, setPrice] = useState(row.price_p != null ? String(row.price_p / 100) : "");
  const [from, setFrom] = useState(businessDate());
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    try {
      if (kind === "transfer") await rpc("set_transfer_price", { p_item: item!.id, p_party: who || null, p_price_p: toPaise(price), p_from: from, p_reason: reason });
      else await rpc("set_purchase_price", { p_vendor: who || null, p_item: item!.id, p_unit: unit, p_price_p: toPaise(price), p_from: from, p_reason: reason });
      toast(t("Price saved")); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={kind === "transfer" ? t("Transfer price") : t("Purchase price")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={!item || price === "" || !reason.trim()} onClick={save}>{t("Save price")}</Btn>}>
      {item ? <p><strong>{nm(lang, item)}</strong> · {item.base_unit} {!row.item_id && <button type="button" className="link" onClick={() => setItem(null)}>{t("change")}</button>}</p>
            : <ItemPicker items={m.items} onPick={setItem} autoFocus />}
      {kind === "transfer"
        ? <Field label={t("For")}><Select value={who} onChange={setWho} placeholder={t("Every shop")} options={m.parties.map((p) => ({ value: p.id, label: p.name }))} /></Field>
        : <>
            <Field label={t("Vendor")}><Select value={who} onChange={setWho} placeholder={t("Any vendor (godown sheet)")} options={m.vendors.map((v) => ({ value: v.id, label: v.name }))} /></Field>
            <Field label={t("Per unit")} hint={t("Leave empty for the item's base unit. A pack size (\"250 g\") needs a unit conversion in Set-up › Items.")}><TextIn value={unit} onValue={setUnit} placeholder={item?.base_unit} /></Field>
          </>}
      <Field label={`₹ / ${unit || item?.base_unit || ""}`}><NumIn value={price} onChange={setPrice} /></Field>
      <Field label={t("From")}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label={t("Why (kept in the history)")}><TextIn value={reason} onValue={setReason} /></Field>
      <Err error={error} />
    </Sheet>
  );
}

function Conflicts() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data, error } = useLoad(() => q<Row[]>(sb.from("transfer_price_conflicts").select("*").order("transfer_date", { ascending: false }).limit(300)), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <p className="muted">{t("The same item sent at different prices on the same day (e.g. sugar at ₹52 and ₹62 on 1 Oct). Set one price per item.")}</p>
      <Table rows={data} empty={t("None.")} cols={[
        { k: "transfer_date", p: "bare", h: t("Day"), f: (v) => day(v) }, { k: "item_id", p: "title", h: t("Item"), f: (v) => <a href={`#/item/${v}`} onClick={(e) => e.stopPropagation()}>{nm(lang, m.byId.get(String(v)))}</a> },
        { k: "prices", p: "bare", h: t("Prices"), f: (v) => (v as number[]).map((p) => rs(p)).join(" · ") }, { k: "transfers", h: t("Transfers"), cls: "n" },
      ]} />
    </>
  );
}

function Drift() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data, error } = useLoad(() => q<Row[]>(sb.from("price_drift").select("*").gt("spread_pct", 10).order("spread_pct", { ascending: false }).limit(300)), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <p className="muted">{t("Items whose price from the same vendor moved more than 10% between its lowest and highest bill (per base unit).")}</p>
      <Table rows={data} empty={t("None.")} cols={[
        { k: "item_id", p: "title", h: t("Item"), f: (v) => <a href={`#/item/${v}`} onClick={(e) => e.stopPropagation()}>{nm(lang, m.byId.get(String(v)))}</a> }, { k: "vendor_id", p: "bare", h: t("Vendor"), f: (v) => m.byId.get(String(v))?.name },
        { k: "min_p", h: t("Low"), cls: "n", f: (v) => rs(v) }, { k: "max_p", h: t("High"), cls: "n", f: (v) => rs(v) },
        { k: "last_p", h: t("Last"), cls: "n", f: (v, r) => `${rs(v)} (${day(r.last_date)})` }, { k: "spread_pct", p: "amount", h: t("Spread"), cls: "n", f: (v) => pct(v) },
        { k: "bills", h: t("Bills"), cls: "n" },
      ]} />
    </>
  );
}

/** Vendor prices this fortnight against the fortnight before, per base unit. */
function Rises() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [allRows, setAll] = useState(false);
  const { data, error } = useLoad(() => q<Row[]>(sb.rpc("price_rises", {})), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const rows = data.filter((r) => Number(r.change_pct) > 0 && (allRows || r.over)).sort((a, b) => Number(b.change_pct) - Number(a.change_pct));
  const unit = (r: Row) => m.byId.get(r.item_id)?.base_unit ?? "";
  return (
    <>
      <p className="muted">{t("Average price in the last 14 days against the 14 days before, per vendor. Shown when it rose more than 5% (vegetables and fruit 20%). Bills with a rise get a check to settle.")}</p>
      <label className="check-row"><input type="checkbox" checked={allRows} onChange={(e) => setAll(e.target.checked)} /> {t("Show every rise, small ones too")}</label>
      <Table rows={rows} empty={t("No prices went up.")} cols={[
        { k: "item_id", p: "title", h: t("Item"), f: (v) => <a href={`#/item/${v}`} onClick={(e) => e.stopPropagation()}>{nm(lang, m.byId.get(String(v)))}</a> }, { k: "vendor_id", p: "bare", h: t("Vendor"), f: (v) => m.byId.get(String(v))?.name },
        { k: "was_p", h: t("Before"), cls: "n", f: (v, r) => `${rs(v)}/${unit(r)}` }, { k: "now_p", h: t("Now"), cls: "n", f: (v, r) => `${rs(v)}/${unit(r)}` },
        { k: "change_pct", p: "amount", h: t("Up"), cls: "n", f: (v, r) => <Chip tone={r.over ? "bad" : "none"}>+{pct(v)}</Chip> },
        { k: "last_p", h: t("Last bill"), cls: "n", f: (v, r) => `${rs(v)} (${day(r.last_date)})` },
      ]} />
    </>
  );
}
