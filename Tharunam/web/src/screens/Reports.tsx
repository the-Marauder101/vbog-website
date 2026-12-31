// M7 reports: food cost by shop, slippage, P&L per shop, vendor scorecard, missing data, stock on hand. All export to CSV.
import { useMemo, useState } from "react";
import { useMasters, zoneName } from "../data";
import { addDays, businessDate, csv, day, download, go, monthStart, nm, pct, q, rpc, rs0, sb, useLang, useLoad, useT, type Row } from "../lib";
import { Btn, Chip, Err, Loading, Page, Select, Table, Tabs } from "../ui";

export default function Reports({ tab = "food" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Reports")} back="">
      <Tabs value={tab} onChange={(x) => go(`reports/${x}`)} tabs={[
        { id: "food", label: t("Food cost") }, { id: "slippage", label: t("Slippage") }, { id: "pnl", label: "P&L" },
        { id: "vendors", label: t("Vendors") }, { id: "missing", label: t("Missing data") }, { id: "stock", label: t("Stock") }]} />
      {tab === "food" && <Food />}
      {tab === "slippage" && <Slippage />}
      {tab === "pnl" && <Pnl />}
      {tab === "vendors" && <Vendors />}
      {tab === "missing" && <Missing />}
      {tab === "stock" && <Stock />}
    </Page>
  );
}

function Range({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return (
    <div className="filters">
      <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
      <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
    </div>
  );
}
const money = (v: unknown) => (v == null ? "" : Number(v) / 100);

function Food() {
  const t = useT();
  const m = useMasters();
  const [to, setTo] = useState(addDays(businessDate(), -1));
  const [from, setFrom] = useState(addDays(businessDate(), -7));
  const { data, error } = useLoad(() => q<Row[]>(sb.from("location_day").select("*").gte("business_date", from).lte("business_date", to)), [from, to]);
  const rows = useMemo(() => {
    const g = new Map<string, Row>();
    for (const r of data ?? []) {
      const x = g.get(r.location_id) ?? { location_id: r.location_id, net_p: 0, food_cost_p: 0, disposables_p: 0, consumables_p: 0, wastage_p: 0, staff_food_p: 0, godown_markup_p: 0, orders: 0 };
      for (const k of ["net_p", "food_cost_p", "disposables_p", "consumables_p", "wastage_p", "staff_food_p", "godown_markup_p", "orders"]) x[k] += Number(r[k] ?? 0);
      g.set(r.location_id, x);
    }
    return [...g.values()].map((x) => ({ ...x, name: m.byId.get(x.location_id)?.name, zone: zoneName(m, x.location_id),
      food_pct: x.net_p ? (x.food_cost_p / x.net_p) * 100 : null, disp_pct: x.net_p ? (x.disposables_p / x.net_p) * 100 : null }))
      .sort((a, b) => (b.food_pct ?? -1) - (a.food_pct ?? -1));
  }, [data, m]);
  const cols: [string, string, ((v: unknown) => unknown)?][] = [["zone", "Zone"], ["name", "Shop"], ["net_p", "Net sales ₹", money], ["food_cost_p", "Food ₹", money],
    ["food_pct", "Food %"], ["disposables_p", "Disposables ₹", money], ["wastage_p", "Wastage ₹", money], ["staff_food_p", "Staff food ₹", money], ["godown_markup_p", "Godown markup ₹", money]];
  return (
    <>
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <p className="muted small">{t("Food = goods received in the period at purchase cost (bills, plus godown transfers at cost). Staff food is excluded. Sales are net of discounts, before tax.")}</p>
      <Btn small onClick={() => download(`food-cost-${from}-${to}.csv`, csv(rows, cols))}>CSV</Btn>
      <Err error={error} />
      {!data ? <Loading /> : <Table compare rows={rows} empty={t("No sales or receipts in this period.")} cols={[
        { k: "name", h: t("Shop"), f: (v, r) => <>{String(v)}<br /><small className="muted">{r.zone}</small></> }, { k: "net_p", h: t("Sales"), cls: "n", f: (v) => rs0(v) },
        { k: "food_cost_p", h: t("Food"), cls: "n", f: (v) => rs0(v) }, { k: "food_pct", h: "%", cls: "n", f: (v) => <b className={Number(v) > 35 ? "bad" : ""}>{pct(v)}</b> },
        { k: "disposables_p", h: t("Disposables"), cls: "n", f: (v, r) => `${rs0(v)} · ${pct(r.disp_pct)}` },
        { k: "wastage_p", h: t("Wastage"), cls: "n", f: (v) => rs0(v) }, { k: "staff_food_p", h: t("Staff food"), cls: "n", f: (v) => rs0(v) },
        { k: "godown_markup_p", h: t("Godown markup"), cls: "n", f: (v) => rs0(v) },
      ]} />}
    </>
  );
}

function Slippage() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [to, setTo] = useState(addDays(businessDate(), -1));
  const [from, setFrom] = useState(addDays(businessDate(), -7));
  const [loc, setLoc] = useState("");
  const { data, error } = useLoad(() => {
    let x = sb.from("slippage").select("*").gte("to_date", from).lte("to_date", to).order("unexplained_p", { ascending: false }).limit(1000);
    if (loc) x = x.eq("location_id", loc);
    return q<Row[]>(x);
  }, [from, to, loc]);
  const rows = (data ?? []).map((r) => ({ ...r, shop: m.byId.get(r.location_id)?.name, item: nm(lang, m.byId.get(r.item_id)), unit: m.byId.get(r.item_id)?.base_unit }));
  return (
    <>
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="filters"><Select value={loc} onChange={setLoc} placeholder={t("All shops")} options={m.locations.map((l) => ({ value: l.id, label: l.name }))} label={t("Shop")} /></div>
      <p className="muted small">{t("Between two counts: opening + received − sent out − closing = used. Unexplained = used − what sales × recipes say − logged wastage.")}</p>
      <Btn small onClick={() => download("slippage.csv", csv(rows, [["shop", "Shop"], ["item", "Item"], ["from_date", "From"], ["to_date", "To"], ["open_qty", "Open"], ["in_qty", "In"],
        ["out_qty", "Out"], ["close_qty", "Close"], ["actual_use", "Used"], ["expected_use", "Sales say"], ["wastage_qty", "Wasted"], ["unexplained_qty", "Unexplained"], ["unit", "Unit"], ["unexplained_p", "Unexplained ₹", money]]))}>CSV</Btn>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={rows} empty={t("No consecutive counts in this period.")} cols={[
        { k: "to_date", p: "bare", h: t("Night"), f: (v) => day(v) }, { k: "shop", p: "bare", h: t("Shop") }, { k: "item", p: "title", h: t("Item") },
        { k: "actual_use", h: t("Used"), cls: "n", f: (v) => Number(v).toFixed(2) }, { k: "expected_use", h: t("Sales say"), cls: "n", f: (v) => Number(v).toFixed(2) },
        { k: "wastage_qty", h: t("Wasted"), cls: "n", f: (v) => Number(v).toFixed(2) },
        { k: "unexplained_qty", h: t("Unexplained"), cls: "n", f: (v, r) => <span className={Number(v) > 0 ? "bad" : ""}>{Number(v).toFixed(2)} {r.unit}</span> },
        { k: "unexplained_p", p: "amount", h: "₹", cls: "n", f: (v, r) => (r.no_sales_data ? <Chip tone="wait">{t("no sales")}</Chip> : rs0(v)) },
      ]} />}
    </>
  );
}

function Pnl() {
  const t = useT();
  const [month, setMonth] = useState(monthStart(addDays(businessDate(), -28)));
  const { data, error } = useLoad(() => rpc<Row[]>("pnl", { p_month: month }), [month]);
  const keys: [string, string][] = [["gross_p", "Gross sales"], ["tax_p", "GST"], ["net_p", "Net sales"], ["food_p", "Food"], ["stock_change_p", "Stock change"], ["disposables_p", "Disposables"],
    ["consumables_p", "Consumables"], ["wastage_p", "Wastage (in food)"], ["staff_food_p", "Staff food"], ["godown_markup_p", "Godown markup paid"], ["rent_p", "Rent"], ["eb_p", "EB"], ["water_p", "Water"],
    ["cam_p", "CAM"], ["salary_p", "Salary"], ["petty_cash_p", "Petty cash"], ["other_exp_p", "Other"], ["royalty_p", "Royalty"], ["profit_p", "Profit"]];
  return (
    <>
      <div className="filters"><input type="month" value={month.slice(0, 7)} onChange={(e) => setMonth(`${e.target.value}-01`)} aria-label={t("Month")} /></div>
      <p className="muted small">{t("Basis “counted” when full counts exist at both ends of the month, else “receipts”. Shared Avenue Centre Shop costs are split as set in Set-up › Expenses. Salaries come from the Salaries section. Built from primary data, not the P&L sheets.")}</p>
      <Err error={error} />
      {!data ? <Loading /> : (
        <>
          <Btn small onClick={() => download(`pnl-${month.slice(0, 7)}.csv`, csv(data, [["zone", "Zone"], ["name", "Shop"], ["basis", "Basis"], ...keys.map(([k, h]) => [k, `${h} ₹`, money] as [string, string, (v: unknown) => unknown]), ["food_pct", "Food %"], ["margin_pct", "Margin %"]]))}>CSV</Btn>
          <div className="table-wrap">
            <table className="pnl">
              <thead><tr><th /> {data.map((r) => <th key={r.location_id} className="n">{r.name}<br /><small className="muted">{r.basis}</small></th>)}</tr></thead>
              <tbody>
                {keys.map(([k, h]) => <tr key={k} className={k === "net_p" || k === "profit_p" ? "strong" : ""}><td>{t(h)}</td>{data.map((r) => <td key={r.location_id} className={`n ${k === "profit_p" && Number(r[k]) < 0 ? "bad" : ""}`}>{rs0(r[k])}</td>)}</tr>)}
                <tr><td>{t("Food %")}</td>{data.map((r) => <td key={r.location_id} className="n">{pct(r.food_pct)}</td>)}</tr>
                <tr><td>{t("Margin %")}</td>{data.map((r) => <td key={r.location_id} className="n">{pct(r.margin_pct)}</td>)}</tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Vendors() {
  const t = useT();
  const { data, error } = useLoad(() => q<Row[]>(sb.from("vendor_scorecard").select("*").order("bills", { ascending: false })), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <Btn small onClick={() => download("vendor-scorecard.csv", csv(data, [["name", "Vendor"], ["bills", "Bills"], ["total_mismatches", "Totals wrong"], ["keying_errors", "Keying errors"],
        ["price_changes", "Price changes"], ["short_bills", "Short deliveries"], ["claims_p", "Claims ₹", money], ["recovered_p", "Recovered ₹", money]]))}>CSV</Btn>
      <Table compare rows={data.filter((r) => r.bills > 0)} cols={[
        { k: "name", h: t("Vendor") }, { k: "bills", h: t("Bills"), cls: "n" },
        { k: "total_mismatches", h: t("Totals wrong"), cls: "n", f: (v, r) => <span className={Number(v) / r.bills > 0.05 ? "bad" : ""}>{String(v)}</span> },
        { k: "keying_errors", h: t("Keying errors"), cls: "n" }, { k: "price_changes", h: t("Price changes"), cls: "n" }, { k: "short_bills", h: t("Short"), cls: "n" },
        { k: "claims_p", h: t("Claims"), cls: "n", f: (v) => rs0(v) }, { k: "recovered_p", h: t("Recovered"), cls: "n", f: (v) => rs0(v) },
      ]} />
    </>
  );
}

function Missing() {
  const t = useT();
  const [to, setTo] = useState(addDays(businessDate(), -1));
  const [from, setFrom] = useState(addDays(businessDate(), -14));
  const { data, error } = useLoad(() => rpc<Row[]>("missing_data", { p_from: from, p_to: to }), [from, to]);
  const rows = (data ?? []).filter((r) => !r.has_sales || !r.has_receipts || !r.has_count);
  const mark = (v: unknown) => (v ? <Chip tone="ok">✓</Chip> : <Chip tone="bad">{t("missing")}</Chip>);
  return (
    <>
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <p className="muted small">{t("Days where a shop has no sales, no deliveries or no night count. A gap in data is shown, never guessed.")}</p>
      <Err error={error} />
      {!data ? <Loading /> : <Table compare rows={rows} empty={t("Nothing missing.")} cols={[
        { k: "day", h: t("Day"), f: (v) => day(v) }, { k: "name", h: t("Shop") },
        { k: "has_sales", h: t("Sales"), f: mark }, { k: "has_receipts", h: t("Deliveries"), f: mark }, { k: "has_count", h: t("Count"), f: mark },
      ]} />}
    </>
  );
}

function Stock() {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [loc, setLoc] = useState(m.locations[0]?.id ?? "");
  const { data, error } = useLoad(() => q<Row[]>(sb.from("stock_on_hand").select("*").eq("location_id", loc)), [loc]);
  const rows = (data ?? []).map((r) => ({ ...r, item: nm(lang, m.byId.get(r.item_id)), unit: m.byId.get(r.item_id)?.base_unit })).sort((a, b) => String(a.item).localeCompare(String(b.item)));
  return (
    <>
      <div className="filters"><Select value={loc} onChange={setLoc} options={m.locations.map((l) => ({ value: l.id, label: l.name }))} label={t("Place")} /></div>
      <p className="muted small">{t("Last count plus everything that moved since. Items never counted start from zero.")}</p>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={rows} empty={t("No stock movement here yet.")} cols={[
        { k: "item", h: t("Item") }, { k: "qty_base", p: "amount", h: t("On hand"), cls: "n", f: (v, r) => `${Number(v).toFixed(2)} ${r.unit}` },
        { k: "last_count_date", h: t("Last counted"), f: (v) => day(v) }, { k: "last_count_qty", h: t("Then"), cls: "n", f: (v) => (v == null ? "—" : Number(v).toFixed(2)) },
      ]} />}
    </>
  );
}
