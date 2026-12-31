// Set-up: shops and places, vendors, items, godown parties, billing names, settings, expenses. A new shop is set-up, not code.
import { useState } from "react";
import { useMasters } from "../data";
import { businessDate, go, monthStart, nm, q, rpc, rs0, sb, toPaise, useLang, useLoad, useT, type Row } from "../lib";
import { Btn, Err, Field, ItemPicker, Loading, NumIn, Page, Select, Sheet, Table, Tabs, TextIn, toast, Icon } from "../ui";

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
        { k: "serves", h: t("What / for whom"), list: true }, { k: "phone", h: t("Phone"), hint: t("For “Ask vendor” on WhatsApp: 10-digit mobile") },
        { k: "price_up_pct", h: t("Price rise limit %"), type: "num", hint: t("Empty = the overall limit in Rules") },
        { k: "price_trend_pct", h: t("Slow rise limit %"), type: "num", hint: t("Empty = the overall limit in Rules") },
        { k: "is_internal", h: t("Our own godown"), type: "bool" }, { k: "active", h: t("Active"), type: "bool" }]} />}
      {tab === "items" && <MasterTab table="items" rows={m.items} search extra={(r) => <Units item={r} />} specs={[
        { k: "name", h: t("Name"), list: true }, { k: "name_hi", h: "हिंदी" }, { k: "name_ta", h: "தமிழ்" }, { k: "aliases", h: t("Other spellings on bills"), type: "tags" },
        { k: "category", h: t("Category"), type: "select", list: true, options: opts(["beverage_raw", "food", "bakery", "dairy", "produce", "disposables", "packaging", "spices", "provisions", "housekeeping", "hygiene", "equipment", "serveware", "staff_food", "other"]) },
        { k: "base_unit", h: t("Base unit"), list: true, hint: t("kg, l, pcs, pkt… stock and prices are kept in this unit") },
        { k: "high_value", h: t("High value (count every night)"), type: "bool" }, { k: "max_qty_per_bill", h: t("Most ever on one bill"), type: "num", hint: t("Above this a bill line is flagged as a likely keying error") },
        { k: "price_tolerance_pct", h: t("Price limit % (this item)"), type: "num", hint: t("Overrides vendor and overall limits for both price checks. Empty = no own limit") },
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
    if (sp.type === "bool") return v ? t("yes", "हाँ", "ஆம்") : t("no", "नहीं", "இல்லை");
    if (sp.type === "select") return sp.options?.find((o) => o.value === v)?.label ?? (v == null ? "—" : String(v));
    if (sp.type === "tags") return ((v as string[]) ?? []).join(", ");
    return v == null || v === "" ? "—" : String(v);
  };
  return (
    <>
      <div className="filters">
        {(search || rows.length > 30) && <TextIn type="search" placeholder={t("Find")} value={s} onValue={setS} aria-label={t("Find")} />}
        <Btn small kind="primary" onClick={() => setEdit({})}><Icon name="add" size={20} /> {t("Add")}</Btn>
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
      <ul className="list">{(data ?? []).map((c) => <li key={c.item_id}>{nm(lang, m.byId.get(c.item_id))} <button type="button" className="link bad" onClick={() => del(c.item_id)}><Icon name="close" size={20} /></button></li>)}</ul>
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
      <ul className="list">{(data ?? []).map((u) => <li key={u.unit}>1 {u.unit} = {Number(u.factor)} {item.base_unit} <button type="button" className="link bad" onClick={() => del(u.unit)}><Icon name="close" size={20} /></button></li>)}</ul>
      <div className="filters"><TextIn placeholder={t("unit")} value={unit} onValue={setUnit} aria-label={t("unit")} /><NumIn value={factor} onChange={setFactor} suffix={item.base_unit} label={t("factor")} />
        <Btn small disabled={!unit || !(Number(factor) > 0)} onClick={add}><Icon name="add" size={20} /></Btn></div>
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
      <p className="muted small">{t("Rent, EB, water, CAM and petty cash per shop, or per shared site split equally or by sales. These feed the P&L. Each person’s salary goes in Salaries, not here.")}</p>
      <div className="form-grid">
        <Field label={t("For")}><Select value={f.where} onChange={(x) => setF({ ...f, where: x })} placeholder="—" options={[...sites.map((s) => ({ value: `site:${s}`, label: `${s} (shared)` })), ...m.locations.map((l) => ({ value: l.id, label: l.name }))]} /></Field>
        <Field label={t("Type")}><Select value={f.type} onChange={(x) => setF({ ...f, type: x })} options={["rent", "eb", "water", "cam", "salary", "petty_cash", "gas", "maintenance", "other"].map((x) => ({ value: x, label: x === "salary" ? t("shared staff salary") : x }))} /></Field>
        <Field label="₹"><NumIn value={f.amount} onChange={(x) => setF({ ...f, amount: x })} /></Field>
        {f.where.startsWith("site:") && <Field label={t("Split")}><Select value={f.allocation} onChange={(x) => setF({ ...f, allocation: x })} options={[{ value: "equal_split", label: t("Equally") }, { value: "sales_share", label: t("By sales") }]} /></Field>}
        <Field label={t("Note")}><TextIn value={f.note} onValue={(x) => setF({ ...f, note: x })} /></Field>
      </div>
      <Btn kind="primary" disabled={!f.where || !f.amount} onClick={add}><Icon name="add" size={20} /> {t("Add")}</Btn>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={data} empty={t("No expenses for this month.")} cols={[
        { k: "location_id", p: "bare", h: t("For"), f: (v, r) => (v ? m.byId.get(String(v))?.name : `${r.site} (${r.allocation === "sales_share" ? t("by sales") : t("equal")})`) },
        { k: "type", p: "title", h: t("Type") }, { k: "amount_p", p: "amount", h: "₹", cls: "n", f: (v) => rs0(v) }, { k: "note", p: "bare", h: t("Note") },
        { k: "id", p: "chip", h: "", f: (v) => <button type="button" className="link bad" onClick={(e) => { e.stopPropagation(); del(String(v)); }}><Icon name="close" size={20} /></button> },
      ]} />}
    </>
  );
}

/** Rules: the price checks first, in words, then everything else. */
function Settings() {
  return <><PriceRules /><Limits /><OtherSettings /></>;
}

const PRICE_KEYS = ["price_up_pct", "price_trend_pct", "price_up_pct_produce", "price_trend_pct_produce", "price_window_days", "rate_drift_pct",
  "cheaper_elsewhere_pct", "qty_unusual_x", "followup_days"];

function PriceRules() {
  const t = useT();
  const m = useMasters();
  const { data, error, reload } = useLoad(async () => ({
    settings: Object.fromEntries((await q<Row[]>(sb.from("settings").select("key, value").in("key", PRICE_KEYS))).map((r) => [r.key, String(r.value)])),
    vendors: await q<Row[]>(sb.from("vendors").select("id, name, price_up_pct, price_trend_pct").eq("is_internal", false).order("name")),
  }), []);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Row | null>(null);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const val = (k: string) => vals[k] ?? data.settings[k] ?? "";
  const changed = Object.keys(vals).filter((k) => vals[k] !== data.settings[k]);
  const num = (k: string, suffix = "%") => <NumIn value={val(k)} onChange={(x) => setVals({ ...vals, [k]: x })} suffix={suffix} label={k} />;
  const save = async () => {
    if (changed.some((k) => !(Number(vals[k]) > 0))) { toast(t("Every limit needs a number above 0"), "bad"); return; }
    setBusy(true);
    try {
      for (const k of changed) await q(sb.from("settings").update({ value: Number(vals[k]) }).eq("key", k).select());
      const n = await rpc<number>("recheck_bills", {});
      toast(`${t("Saved")} · ${n} ${t("open bills checked again")}`); setVals({}); reload();
    } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  const own = data.vendors.filter((v) => v.price_up_pct != null || v.price_trend_pct != null);
  return (
    <section className="section">
      <h2>{t("Price checks")}</h2>
      <p className="muted small">{t("Fixed rules, the same every time, so a flag can always be explained. Change a number and save: open bills are checked again.")}</p>
      <div className="card rules">
        <h3>{t("All vendors")}</h3>
        {([["price_up", t("Price above the recent average by more than")], ["price_trend", t("Slow rise, fortnight on fortnight, more than")]] as const).map(([k, label]) => (
          <div key={k} className="rule-row">
            <span>{label}</span>
            <div className="rule-pair">
              <div><span className="label">{t("Normal items")}</span>{num(`${k}_pct`)}</div>
              <div><span className="label">{t("Vegetables & fruit")}</span>{num(`${k}_pct_produce`)}</div>
            </div>
          </div>
        ))}
        <div className="form-grid">
          <Field label={t("“Recent” means the last")}>{num("price_window_days", t("days"))}</Field>
          <Field label={t("Change from the last bill, more than")} hint={t("A wider vendor or vegetables limit takes over")}>{num("rate_drift_pct")}</Field>
          <Field label={t("Note when another vendor is cheaper by")}>{num("cheaper_elsewhere_pct")}</Field>
          <Field label={t("Unusual quantity: more than")} hint={t("times what the shop usually takes")}>{num("qty_unusual_x", "×")}</Field>
          <Field label={t("Vendor should answer within")}>{num("followup_days", t("days"))}</Field>
        </div>
        <Btn kind="primary" disabled={busy || !changed.length} onClick={save}>{busy ? "…" : t("Save and check open bills")}</Btn>
      </div>
      <div className="card rules">
        <div className="section-head"><h3>{t("Vendors with their own limit")}</h3><Btn small onClick={() => setEdit({})}><Icon name="add" size={20} /> {t("Add")}</Btn></div>
        {!own.length ? <p className="muted small">{t("None. Every vendor uses the limits above.")}</p> : (
          <ul className="list">
            {own.map((v) => (
              <li key={v.id}><button type="button" className="row-link" onClick={() => setEdit(v)}>
                <strong>{v.name}</strong>
                <span className="muted small">{t("rise")} {v.price_up_pct != null ? `${v.price_up_pct}%` : t("overall")} · {t("slow rise")} {v.price_trend_pct != null ? `${v.price_trend_pct}%` : t("overall")}</span>
              </button></li>
            ))}
          </ul>
        )}
        <p className="muted small">{t("An item can have its own limit too (Set-up › Items). Order: item, then vendor, then vegetables, then all vendors.")}</p>
      </div>
      {edit && <VendorLimit row={edit} vendors={data.vendors} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); m.reload(); }} />}
    </section>
  );
}

function VendorLimit({ row, vendors, onClose, onDone }: { row: Row; vendors: Row[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [id, setId] = useState<string>(row.id ?? "");
  const [up, setUp] = useState(row.price_up_pct != null ? String(row.price_up_pct) : "");
  const [trend, setTrend] = useState(row.price_trend_pct != null ? String(row.price_trend_pct) : "");
  const [busy, setBusy] = useState(false);
  const put = async (u: string, tr: string) => {
    setBusy(true);
    try {
      await q(sb.from("vendors").update({ price_up_pct: u === "" ? null : Number(u), price_trend_pct: tr === "" ? null : Number(tr) }).eq("id", id).select());
      const n = await rpc<number>("recheck_bills", {});
      toast(`${t("Saved")} · ${n} ${t("open bills checked again")}`); onDone();
    } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Vendor's own price limit")} onClose={onClose} footer={<>
      <Btn kind="primary" className="block" disabled={busy || !id || (up === "" && trend === "")} onClick={() => put(up, trend)}>{busy ? "…" : t("Save")}</Btn>
      {row.id && <Btn className="block" disabled={busy} onClick={() => put("", "")}>{t("Use the overall limits again")}</Btn>}
    </>}>
      <Field label={t("Vendor")}>
        {row.id ? <strong>{row.name}</strong> : <Select value={id} onChange={setId} placeholder="—" options={vendors.map((v) => ({ value: v.id, label: v.name }))} />}
      </Field>
      <div className="form-grid">
        <Field label={t("Price rise limit")} hint={t("Above the recent average, and from the last bill")}><NumIn value={up} onChange={setUp} suffix="%" /></Field>
        <Field label={t("Slow rise limit")} hint={t("Fortnight on fortnight")}><NumIn value={trend} onChange={setTrend} suffix="%" /></Field>
      </div>
      <p className="muted small">{t("Leave one empty to use the overall limit for it. Applies to this vendor's open bills and every new one.")}</p>
    </Sheet>
  );
}

// limits people change, in rupees and plain words; anything else is listed below them by name
const PLAIN: [string, string, "rs" | "days" | "hours"][] = [
  ["payment_approval_over_p", "A vendor payment above this needs an owner (per vendor, per day)", "rs"], ["po_approval_over_p", "An order to a vendor above this needs an owner", "rs"],
  ["paper_days", "Remind when a paper bill has not reached the accountant after", "days"], ["cash_tolerance_p", "Counted cash may differ from Petpooja by", "rs"],
  ["cash_bank_days", "Remind when a shop's cash is not in the bank after", "days"], ["store_count_days", "Godown and home store: full count due every", "days"], ["claim_sla_hours", "Someone must ask about a missing item within", "hours"]];

function Limits() {
  const t = useT();
  const { data, reload } = useLoad(async () => Object.fromEntries((await q<Row[]>(sb.from("settings").select("key, value").in("key", PLAIN.map((x) => x[0])))).map((r) => [r.key, Number(r.value)])), []);
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const shown = (k: string, u: string) => v[k] ?? String(u === "rs" ? data[k] / 100 : data[k]);
  const save = async () => {
    if (Object.values(v).some((x) => x === "" || !(Number(x) >= 0))) { toast(t("Every limit needs a number"), "bad"); return; }
    setBusy(true);
    try {
      for (const [k, , u] of PLAIN) if (v[k] !== undefined) await q(sb.from("settings").update({ value: u === "rs" ? Math.round(Number(v[k]) * 100) : Number(v[k]) }).eq("key", k).select());
      toast(t("Saved")); setV({}); reload();
    } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  return (
    <section className="section"><h2>{t("Approvals and reminders")}</h2>
      <div className="card rules"><div className="form-grid">{PLAIN.filter(([k]) => k in data).map(([k, l, u]) => <Field key={k} label={t(l)}><NumIn value={shown(k, u)} onChange={(x) => setV({ ...v, [k]: x })} suffix={u === "rs" ? "₹" : t(u)} label={t(l)} /></Field>)}</div>
        <Btn kind="primary" disabled={busy || !Object.keys(v).length} onClick={save}>{busy ? "…" : t("Save limits")}</Btn></div></section>
  );
}

function OtherSettings() {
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
    <section className="section">
      <h2>{t("Other rules")}</h2>
      <ul className="cards">
        {data.filter((s) => !PRICE_KEYS.includes(s.key) && !PLAIN.some(([k]) => k === s.key)).map((s) => (
          <li key={s.key} className="card">
            <strong>{s.key}</strong>
            <span className="muted small">{s.note}</span>
            <div className="filters"><TextIn value={vals[s.key] ?? JSON.stringify(s.value)} onValue={(x) => setVals({ ...vals, [s.key]: x })} aria-label={s.key} />
              <Btn small disabled={vals[s.key] === undefined} onClick={() => save(s.key)}>{t("Save")}</Btn></div>
          </li>
        ))}
      </ul>
    </section>
  );
}
