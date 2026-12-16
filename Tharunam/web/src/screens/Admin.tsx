// Set-up: shops and places, vendors, items, godown parties, billing names, settings, expenses. A new shop is set-up, not code.
import { useState } from "react";
import { useMasters } from "../data";
import { businessDate, go, monthStart, nm, q, rs0, sb, toPaise, useLang, useLoad, useT, type Row } from "../lib";
import { Btn, Chip, Err, Field, ItemPicker, Loading, NumIn, Page, Select, Sheet, Table, Tabs, TextIn, toast } from "../ui";

type Spec = { k: string; h: string; type?: "text" | "num" | "bool" | "tags" | "select" | "time" | "money"; options?: { value: string; label: string }[]; list?: boolean; hint?: string };

export default function Admin({ tab = "shops" }: { tab?: string }) {
  const t = useT();
  const m = useMasters();
  const zones = m.zones.map((z) => ({ value: z.id, label: z.name }));
  const brands = m.brands.map((b) => ({ value: b.id, label: b.name }));
  const locs = m.locations.map((l) => ({ value: l.id, label: l.name }));
  const ents = m.entities.map((e) => ({ value: e.id, label: e.name }));
  const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
  return (
    <Page title={t("Set-up")} back="" right={<Btn small onClick={() => go("staff")}>{t("Staff logins")}</Btn>}>
      <Tabs value={tab} onChange={(x) => go(`admin/${x}`)} tabs={[
        { id: "shops", label: t("Shops & places") }, { id: "vendors", label: t("Vendors") }, { id: "items", label: t("Items") }, { id: "parties", label: t("Godown parties") },
        { id: "entities", label: t("Billing names") }, { id: "brands", label: t("Brands") }, { id: "expenses", label: t("Expenses") }, { id: "settings", label: t("Rules") }]} />
      {tab === "shops" && <MasterTab table="locations" rows={m.locations} extra={(r) => <CountList location={r} />} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "type", h: t("Type"), type: "select", options: opts(["shop", "godown", "home_store", "central_kitchen", "staff_kitchen"]), list: true },
        { k: "zone_id", h: t("Zone"), type: "select", options: zones, list: true }, { k: "brand_id", h: t("Brand"), type: "select", options: brands, list: true },
        { k: "site", h: t("Shared-cost site"), hint: t("Shops with the same site share rent, EB and CAM (e.g. Avenue Centre Shop)"), list: true },
        { k: "aliases", h: t("Names seen on bills"), type: "tags" }, { k: "close_time", h: t("Closes at"), type: "time" }, { k: "count_grace_min", h: t("Minutes to count after close"), type: "num" },
        { k: "address", h: t("Address") }, { k: "active", h: t("Active"), type: "bool", list: true }]} />}
      {tab === "vendors" && <MasterTab table="vendors" rows={m.vendors} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "aliases", h: t("Other spellings"), type: "tags" }, { k: "gstin", h: "GSTIN" },
        { k: "mode", h: t("Mode"), type: "select", options: opts(["account", "cash"]), list: true }, { k: "cycle", h: t("Pay cycle"), type: "select", options: opts(["bill_to_bill", "immediate", "weekly", "10d", "15d", "monthly"]), list: true },
        { k: "credit_days", h: t("Credit days (overrides cycle)"), type: "num" },
        { k: "bill_style", h: t("Bill style"), type: "select", options: opts(["printed", "thermal", "handwritten_estimate", "credit_slip", "qty_only_challan", "internal"]) },
        { k: "default_billing_entity_id", h: t("Usually billed to"), type: "select", options: ents }, { k: "delivers_to", h: t("Delivers to"), type: "select", options: opts(["shop", "godown", "both"]) },
        { k: "serves", h: t("What / for whom"), list: true }, { k: "phone", h: t("Phone") }, { k: "is_internal", h: t("Our own godown"), type: "bool" }, { k: "active", h: t("Active"), type: "bool" }]} />}
      {tab === "items" && <MasterTab table="items" rows={m.items} search extra={(r) => <Units item={r} />} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "name_hi", h: "हिंदी" }, { k: "name_ta", h: "தமிழ்" }, { k: "aliases", h: t("Other spellings on bills"), type: "tags" },
        { k: "category", h: t("Category"), type: "select", list: true, options: opts(["beverage_raw", "food", "bakery", "dairy", "produce", "disposables", "packaging", "spices", "provisions", "housekeeping", "hygiene", "equipment", "serveware", "staff_food", "other"]) },
        { k: "base_unit", h: t("Base unit"), list: true, hint: t("kg, l, pcs, pkt… stock and prices are kept in this unit") },
        { k: "high_value", h: t("High value (count every night)"), type: "bool" }, { k: "max_qty_per_bill", h: t("Most ever on one bill"), type: "num", hint: t("Above this a bill line is flagged as a likely keying error") },
        { k: "shelf_life_days", h: t("Shelf life, days"), type: "num" }, { k: "verified", h: t("Checked"), type: "bool", list: true }, { k: "active", h: t("Active"), type: "bool" }]} />}
      {tab === "parties" && <MasterTab table="parties" rows={m.parties} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "type", h: t("Type"), type: "select", options: opts(["counter", "staff", "others"]), list: true, hint: t("“staff”: everything sent is staff food, never food cost") },
        { k: "location_id", h: t("Shop that receives"), type: "select", options: locs, list: true }, { k: "aliases", h: t("Names on the godown invoices"), type: "tags" }, { k: "active", h: t("Active"), type: "bool", list: true }]} />}
      {tab === "entities" && <MasterTab table="billing_entities" rows={m.entities} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "gstin", h: "GSTIN", list: true }, { k: "approved", h: t("Approved to bill to"), type: "bool", list: true },
        { k: "aliases", h: t("Spellings on bills"), type: "tags" }, { k: "address", h: t("Address") }, { k: "notes", h: t("Notes") }]} />}
      {tab === "brands" && <MasterTab table="brands" rows={m.brands} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "short_name", h: t("Short name"), list: true }, { k: "franchise", h: t("Franchise"), type: "bool", list: true },
        { k: "royalty_pct", h: t("Royalty %"), type: "num", list: true }, { k: "royalty_basis", h: t("Royalty on"), type: "select", options: opts(["net", "gross"]) }, { k: "notes", h: t("Notes") }]} />}
      {tab === "expenses" && <Expenses />}
      {tab === "settings" && <Settings />}
    </Page>
  );
}

function MasterTab({ table, rows, specs, extra, search }: { table: string; rows: Row[]; specs: Spec[]; extra?: (r: Row) => React.ReactNode; search?: boolean }) {
  const t = useT();
  const m = useMasters();
  const [edit, setEdit] = useState<Row | null>(null);
  const [s, setS] = useState("");
  // the lists carry only some columns: read the whole row so saving never blanks a field the list didn't load
  const open = (r: Row) => { q<Row>(sb.from(table).select("*").eq("id", r.id).single()).then(setEdit, (e) => toast(e.message, "bad")); };
  const shown = rows.filter((r) => !s || JSON.stringify([r.name, r.aliases]).toLowerCase().includes(s.toLowerCase()));
  const label = (sp: Spec, v: unknown) => {
    if (sp.type === "bool") return v ? <Chip tone="ok">✓</Chip> : <Chip>—</Chip>;
    if (sp.type === "select") return sp.options?.find((o) => o.value === v)?.label ?? (v == null ? "—" : String(v));
    if (sp.type === "tags") return ((v as string[]) ?? []).join(", ");
    return v == null || v === "" ? "—" : String(v);
  };
  return (
    <>
      <div className="filters">
        {(search || rows.length > 30) && <TextIn type="search" placeholder={t("Find")} value={s} onValue={setS} aria-label={t("Find")} />}
        <Btn small kind="primary" onClick={() => setEdit({})}>＋ {t("Add")}</Btn>
      </div>
      <Table rows={shown.slice(0, 500)} onRow={open} cols={specs.filter((x) => x.list).map((sp) => ({ k: sp.k, h: sp.h, f: (v: unknown) => label(sp, v) }))} />
      {edit && <Editor table={table} row={edit} specs={specs} extra={extra} onClose={() => setEdit(null)} onDone={() => { setEdit(null); m.reload(); }} />}
    </>
  );
}

function Editor({ table, row, specs, extra, onClose, onDone }: { table: string; row: Row; specs: Spec[]; extra?: (r: Row) => React.ReactNode; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [v, setV] = useState<Row>(() => Object.fromEntries(specs.map((sp) => [sp.k, sp.type === "tags" ? ((row[sp.k] as string[]) ?? []).join(", ") : row[sp.k] ?? (sp.type === "bool" ? sp.k === "active" : "")])));
  const [error, setError] = useState("");
  const save = async () => {
    setError("");
    const out: Row = {};
    for (const sp of specs) {
      const x = v[sp.k];
      out[sp.k] = sp.type === "tags" ? String(x).split(",").map((s) => s.trim()).filter(Boolean)
        : sp.type === "num" ? (x === "" || x == null ? null : Number(x)) : sp.type === "bool" ? !!x : x === "" ? null : x;
    }
    try {
      if (row.id) await q(sb.from(table).update(out).eq("id", row.id).select());
      else await q(sb.from(table).insert(Object.fromEntries(Object.entries(out).filter(([, x]) => x !== null))).select());
      toast(t("Saved")); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={row.name ?? t("New")} onClose={onClose} footer={<Btn kind="primary" className="block" onClick={save}>{t("Save")}</Btn>}>
      {specs.map((sp) => (
        <Field key={sp.k} label={sp.h} hint={sp.hint}>
          {sp.type === "bool" ? <input type="checkbox" checked={!!v[sp.k]} onChange={(e) => setV({ ...v, [sp.k]: e.target.checked })} />
            : sp.type === "select" ? <Select value={v[sp.k] ?? ""} onChange={(x) => setV({ ...v, [sp.k]: x })} placeholder="—" options={sp.options ?? []} />
            : sp.type === "num" ? <NumIn value={String(v[sp.k] ?? "")} onChange={(x) => setV({ ...v, [sp.k]: x })} />
            : sp.type === "time" ? <input type="time" value={String(v[sp.k] ?? "").slice(0, 5)} onChange={(e) => setV({ ...v, [sp.k]: e.target.value })} />
            : <TextIn value={String(v[sp.k] ?? "")} onValue={(x) => setV({ ...v, [sp.k]: x })} />}
        </Field>
      ))}
      {sp_hint(table, t)}
      <Err error={error} />
      {row.id && extra?.(row)}
    </Sheet>
  );
}
const sp_hint = (table: string, t: (s: string) => string) => table === "locations"
  ? <p className="muted small">{t("Petpooja link and restaurant ID are set in Sales › Petpooja link.")}</p> : null;

function CountList({ location }: { location: Row }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data, reload } = useLoad(() => q<Row[]>(sb.from("count_lists").select("item_id, sort").eq("location_id", location.id).order("sort")), [location.id]);
  const add = async (it: Row) => { await q(sb.from("count_lists").insert({ location_id: location.id, item_id: it.id, sort: (data?.length ?? 0) }).select()).catch(() => {}); reload(); };
  const del = async (id: string) => { await q(sb.from("count_lists").delete().eq("location_id", location.id).eq("item_id", id).select()); reload(); };
  return (
    <section className="section">
      <h3>{t("Night count list")} ({data?.length ?? 0})</h3>
      <p className="muted small">{t("Keep it short: the 10–15 items that matter (high value, high use). Seeded from the top items by spend.")}</p>
      <ul className="list">{(data ?? []).map((c) => <li key={c.item_id}>{nm(lang, m.byId.get(c.item_id))} <button type="button" className="link bad" onClick={() => del(c.item_id)}>×</button></li>)}</ul>
      <ItemPicker items={m.items} onPick={add} placeholder={t("Add an item to count…")} />
    </section>
  );
}

function Units({ item }: { item: Row }) {
  const t = useT();
  const { data, reload } = useLoad(() => q<Row[]>(sb.from("unit_conversions").select("*").eq("item_id", item.id)), [item.id]);
  const [unit, setUnit] = useState("");
  const [factor, setFactor] = useState("");
  const add = async () => { await q(sb.from("unit_conversions").upsert({ item_id: item.id, unit: unit.trim().toLowerCase(), factor: Number(factor) }).select()).catch((e) => toast(e.message, "bad")); setUnit(""); setFactor(""); reload(); };
  const del = async (u: string) => { await q(sb.from("unit_conversions").delete().eq("item_id", item.id).eq("unit", u).select()); reload(); };
  return (
    <section className="section">
      <h3>{t("Pack sizes")}</h3>
      <p className="muted small">{t(`How many ${item.base_unit} in one of each unit written on bills (e.g. “3l pkt” = 3, “crate” = 24).`)}</p>
      <ul className="list">{(data ?? []).map((u) => <li key={u.unit}>1 {u.unit} = {Number(u.factor)} {item.base_unit} <button type="button" className="link bad" onClick={() => del(u.unit)}>×</button></li>)}</ul>
      <div className="filters"><TextIn placeholder={t("unit")} value={unit} onValue={setUnit} aria-label={t("unit")} /><NumIn value={factor} onChange={setFactor} suffix={item.base_unit} label={t("factor")} />
        <Btn small disabled={!unit || !(Number(factor) > 0)} onClick={add}>＋</Btn></div>
    </section>
  );
}

function Expenses() {
  const t = useT();
  const m = useMasters();
  const [month, setMonth] = useState(monthStart(businessDate()));
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("expenses").select("*").eq("month", month).order("created_at")), [month]);
  const sites = [...new Set(m.locations.map((l) => l.site).filter(Boolean))] as string[];
  const [f, setF] = useState<Row>({ where: "", type: "rent", amount: "", allocation: "equal_split", note: "" });
  const add = async () => {
    try {
      const isSite = f.where.startsWith("site:");
      await q(sb.from("expenses").insert({ location_id: isSite ? null : f.where, site: isSite ? f.where.slice(5) : null, type: f.type, month, amount_p: toPaise(f.amount),
        allocation: isSite ? f.allocation : "direct", note: f.note || null }).select());
      setF({ ...f, amount: "", note: "" }); reload();
    } catch (e) { toast((e as Error).message, "bad"); }
  };
  const del = async (id: string) => { await q(sb.from("expenses").delete().eq("id", id).select()); reload(); };
  return (
    <>
      <div className="filters"><input type="month" value={month.slice(0, 7)} onChange={(e) => setMonth(`${e.target.value}-01`)} aria-label={t("Month")} /></div>
      <p className="muted small">{t("Rent, EB, water, CAM, salaries and petty cash per shop, or per shared site split equally or by sales. These feed the P&L.")}</p>
      <div className="form-grid">
        <Field label={t("For")}><Select value={f.where} onChange={(x) => setF({ ...f, where: x })} placeholder="—" options={[...sites.map((s) => ({ value: `site:${s}`, label: `${s} (shared)` })), ...m.locations.map((l) => ({ value: l.id, label: l.name }))]} /></Field>
        <Field label={t("Type")}><Select value={f.type} onChange={(x) => setF({ ...f, type: x })} options={["rent", "eb", "water", "cam", "salary", "petty_cash", "gas", "maintenance", "other"].map((x) => ({ value: x, label: x }))} /></Field>
        <Field label="₹"><NumIn value={f.amount} onChange={(x) => setF({ ...f, amount: x })} /></Field>
        {f.where.startsWith("site:") && <Field label={t("Split")}><Select value={f.allocation} onChange={(x) => setF({ ...f, allocation: x })} options={[{ value: "equal_split", label: t("Equally") }, { value: "sales_share", label: t("By sales") }]} /></Field>}
        <Field label={t("Note")}><TextIn value={f.note} onValue={(x) => setF({ ...f, note: x })} /></Field>
      </div>
      <Btn kind="primary" disabled={!f.where || !f.amount} onClick={add}>＋ {t("Add")}</Btn>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={data} empty={t("No expenses for this month.")} cols={[
        { k: "location_id", h: t("For"), f: (v, r) => (v ? m.byId.get(String(v))?.name : `${r.site} (${r.allocation === "sales_share" ? t("by sales") : t("equal")})`) },
        { k: "type", h: t("Type") }, { k: "amount_p", h: "₹", cls: "n", f: (v) => rs0(v) }, { k: "note", h: t("Note") },
        { k: "id", h: "", f: (v) => <button type="button" className="link bad" onClick={(e) => { e.stopPropagation(); del(String(v)); }}>×</button> },
      ]} />}
    </>
  );
}

function Settings() {
  const t = useT();
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("settings").select("*").order("key")), []);
  const [vals, setVals] = useState<Record<string, string>>({});
  const save = async (k: string) => {
    let value: unknown = vals[k];
    try { value = JSON.parse(String(value)); } catch { /* keep string */ }
    try { await q(sb.from("settings").update({ value }).eq("key", k).select()); toast(t("Saved")); reload(); } catch (e) { toast((e as Error).message, "bad"); }
  };
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <ul className="cards">
      {data.map((s) => (
        <li key={s.key} className="card">
          <strong>{s.key}</strong>
          <span className="muted small">{s.note}</span>
          <div className="filters"><TextIn value={vals[s.key] ?? JSON.stringify(s.value)} onValue={(x) => setVals({ ...vals, [s.key]: x })} aria-label={s.key} />
            <Btn small disabled={vals[s.key] === undefined} onClick={() => save(s.key)}>{t("Save")}</Btn></div>
        </li>
      ))}
    </ul>
  );
}
