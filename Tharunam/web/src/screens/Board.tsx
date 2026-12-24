// M7: the owner's board. Every shop, worst first; what needs a decision today. Updates live.
import { useState } from "react";
import { useMasters } from "../data";
import { addDays, businessDate, day, nm, pct, q, rpc, rs0, rsShort, sb, useLang, useLive, useLoad, useT, when, type Row } from "../lib";
import { Chip, Err, Loading, Page, Sheet, Stat, Table } from "../ui";

export default function Board() {
  const t = useT();
  const m = useMasters();
  const [d, setD] = useState(addDays(businessDate(), -1));
  const [zone, setZone] = useState("");
  const [shop, setShop] = useState<Row | null>(null);
  const today = businessDate();
  const { data, error, reload } = useLoad(async () => {
    const [board, alerts, live] = await Promise.all([
      rpc<Row[]>("shop_board", { p_date: d }),
      rpc<Row[]>("alerts", { p_date: d }),
      q<Row[]>(sb.from("sales_orders").select("location_id, total_p, gross_p, discount_p, tax_p, ordered_at").eq("business_date", today).eq("cancelled", false)),
    ]);
    return { board, alerts, live };
  }, [d, today]);
  useLive(["sales_orders", "stock_counts", "claims", "transfers", "purchase_bills"], reload);

  if (error) return <Page title={t("Today")} back=""><Err error={error} /></Page>;
  if (!data) return <Loading />;
  const board = data.board.filter((b) => !zone || b.zone === zone);
  const liveBy = new Map<string, { net: number; n: number; last: string }>();
  for (const o of data.live) {
    const x = liveBy.get(o.location_id) ?? { net: 0, n: 0, last: "" };
    x.net += Number(o.gross_p) - Number(o.discount_p); x.n += 1; if (o.ordered_at > x.last) x.last = o.ordered_at;
    liveBy.set(o.location_id, x);
  }
  const liveTotal = [...liveBy.entries()].filter(([id]) => !zone || board.some((b) => b.location_id === id)).reduce((s, [, x]) => s + x.net, 0);
  const net7 = board.reduce((s, b) => s + Number(b.net_7d_p ?? 0), 0);
  const food7 = board.reduce((s, b) => s + Number(b.food_7d_p ?? 0), 0);
  const slip = board.reduce((s, b) => s + Number(b.slippage_p ?? 0), 0);
  const claims = board.reduce((s, b) => s + Number(b.open_claims_p ?? 0), 0);
  const alerts = data.alerts.filter((a) => !zone || !a.location_id || board.some((b) => b.location_id === a.location_id));

  return (
    <Page title={t("Shops")} back="" right={<input type="date" value={d} max={today} onChange={(e) => setD(e.target.value)} aria-label={t("Day")} />}>
      <div className="seg wide" role="radiogroup" aria-label={t("Zone")}>
        {["", ...m.zones.map((z) => z.name)].map((z) => <button key={z} type="button" role="radio" aria-checked={zone === z} className={zone === z ? "on" : ""} onClick={() => setZone(z)}>{z || t("Both zones")}</button>)}
      </div>
      <div className="stats">
        <Stat label={t("Sales so far today")} value={rsShort(liveTotal)} sub={t("live from Petpooja")} />
        <Stat label={t("Food cost, last 7 days")} value={pct(net7 ? (food7 / net7) * 100 : null)} sub={`${rsShort(food7)} / ${rsShort(net7)}`} />
        <Stat label={`${t("Unexplained stock")} ${day(d)}`} value={rsShort(slip)} tone={slip > 0 ? "bad" : "ok"} />
        <Stat label={t("Open claims")} value={rsShort(claims)} tone={claims > 0 ? "wait" : "ok"} />
      </div>

      {alerts.length > 0 && (
        <section className="section">
          <h2>{t("Needs a decision")} <span className="badge bad">{alerts.length}</span></h2>
          <ul className="alerts">
            {alerts.slice(0, 30).map((a, i) => (
              <li key={i} className={`sev${a.severity}`}>
                <a href={alertLink(a)}>{a.message}</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <h2>{t("Every shop, worst first")}</h2>
        <ul className="shops">
          {board.map((b) => {
            const lv = liveBy.get(b.location_id);
            return (
              <li key={b.location_id}>
                <button type="button" className="shop-card" onClick={() => setShop(b)}>
                  <div className="shop-top"><strong>{b.name}</strong><span className="muted">{b.zone}</span></div>
                  <div className="shop-nums">
                    <span><small>{t("Food 7d")}</small><b className={Number(b.food_pct_7d) > 35 ? "bad" : ""}>{pct(b.food_pct_7d)}</b></span>
                    <span><small>{t("Disposables")}</small><b>{pct(b.disposables_pct_7d)}</b></span>
                    <span><small>{t("Unexplained")}</small><b className={Number(b.slippage_p) > 0 ? "bad" : ""}>{rs0(b.slippage_p)}</b></span>
                    <span><small>{t("Sales")} {day(d)}</small><b>{rsShort(Number(b.net_p))}</b></span>
                  </div>
                  <div className="shop-foot">
                    <Chip tone={b.count_status === "done" ? "ok" : b.count_status === "late" ? "wait" : "bad"}>{t("Count")}: {t(b.count_status)}</Chip>
                    {Number(b.open_claims_p) > 0 && <Chip tone="wait">{t("Claims")} {rs0(b.open_claims_p)}</Chip>}
                    {b.petpooja_live
                      ? <Chip tone="ok">● {t("Live")}{lv ? ` · ${rsShort(lv.net)} · ${lv.n} ${t("orders")}` : ""}</Chip>
                      : <Chip>{t("Petpooja not linked")}</Chip>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {shop && <ShopDay shop={shop} d={d} onClose={() => setShop(null)} />}
    </Page>
  );
}

function alertLink(a: Row) {
  switch (a.kind) {
    case "bill_flagged": case "bill_problem": case "followup_overdue": return a.ref ? `#/bill/${a.ref}` : "#/reconcile";
    case "price_up": return "#/prices/rises";
    case "claim_stale": return "#/claims";
    case "transfer_price_conflict": return "#/prices/conflicts";
    case "statement_mismatch": return "#/money/statements";
    case "unmapped_sales": return "#/menu/unmapped";
    case "slippage": return "#/reports/slippage";
    default: return "#/board";
  }
}

function ShopDay({ shop, d, onClose }: { shop: Row; d: string; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data } = useLoad(async () => ({
    slip: await q<Row[]>(sb.from("slippage").select("*").eq("location_id", shop.location_id).eq("to_date", d).order("unexplained_p", { ascending: false })),
    days: await q<Row[]>(sb.from("location_day").select("*").eq("location_id", shop.location_id).gte("business_date", addDays(d, -13)).lte("business_date", d).order("business_date")),
  }), [shop.location_id, d]);
  return (
    <Sheet title={shop.name} onClose={onClose}>
      {!data ? <Loading /> : (
        <>
          <h3>{t("Stock since the last count")} · {day(d)}</h3>
          <Table rows={data.slip} empty={t("No two counts in a row yet: slippage starts after the second night count.")} cols={[
            { k: "item_id", h: t("Item"), f: (v) => nm(lang, m.byId.get(String(v))) },
            { k: "actual_use", h: t("Used"), cls: "n", f: (v) => Number(v).toFixed(2) },
            { k: "expected_use", h: t("Sales say"), cls: "n", f: (v) => Number(v).toFixed(2) },
            { k: "wastage_qty", h: t("Wasted"), cls: "n", f: (v) => Number(v).toFixed(2) },
            { k: "unexplained_qty", h: t("Unexplained"), cls: "n", f: (v, r) => <span className={Number(v) > 0 ? "bad" : ""}>{Number(v).toFixed(2)} {m.byId.get(r.item_id)?.base_unit}</span> },
            { k: "unexplained_p", h: "₹", cls: "n", f: (v, r) => r.no_sales_data ? <Chip tone="wait">{t("no sales data")}</Chip> : rs0(v) },
          ]} />
          <h3>{t("Last 14 days")}</h3>
          <Table rows={data.days} cols={[
            { k: "business_date", h: t("Day"), f: (v) => day(v) },
            { k: "net_p", h: t("Sales"), cls: "n", f: (v) => rs0(v) },
            { k: "food_cost_p", h: t("Food in"), cls: "n", f: (v) => rs0(v) },
            { k: "food_pct", h: "%", cls: "n", f: (_v, r) => pct(Number(r.net_p) ? (Number(r.food_cost_p) / Number(r.net_p)) * 100 : null) },
            { k: "wastage_p", h: t("Wasted"), cls: "n", f: (v) => rs0(v) },
            { k: "staff_food_p", h: t("Staff food"), cls: "n", f: (v) => rs0(v) },
          ]} />
          <p className="muted small">{t("Food in = goods received that day (bills + godown at cost). Staff food is kept out.")} {shop.last_sale_at ? `${t("Last sale")}: ${when(shop.last_sale_at)}` : ""}</p>
        </>
      )}
    </Sheet>
  );
}
