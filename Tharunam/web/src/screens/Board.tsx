// The main dashboard: money in, the food those sales should have used, and what slipped. Tap a shop for its items,
// an item for every movement behind the number, and a movement for the document. Updates live.
import { useState } from "react";
import { useMasters } from "../data";
import { addDays, before, businessDate, day, go, monthStart, nm, pct, qty, rpc, rs, rs0, rsShort, useLang, useLive, useLoad, useT, when, type Row, q, sb } from "../lib";
import { Btn, Chip, Empty, Err, Field, Icon, KV, Loading, Page, PageLoading, Section, Stat, Table, TextIn } from "../ui";

type Span = { id: string; from: string; to: string };
const KEY = "th-span";
function useSpan(): [Span, (s: Span) => void] {
  const y = addDays(businessDate(), -1);
  const make = (id: string): Span => (id === "today" ? { id, from: businessDate(), to: businessDate() } : id === "week" ? { id, from: addDays(y, -6), to: y } : id === "month" ? { id, from: monthStart(y), to: y } : { id: "yesterday", from: y, to: y });
  const [s, set] = useState<Span>(() => { try { const v = JSON.parse(sessionStorage.getItem(KEY) || "") as Span; return v.id === "custom" ? v : make(v.id); } catch { return make("yesterday"); } });
  return [s, (v) => { const n = v.id === "custom" ? v : make(v.id); sessionStorage.setItem(KEY, JSON.stringify(n)); set(n); }];
}

function SpanPicker({ span, onChange }: { span: Span; onChange: (s: Span) => void }) {
  const t = useT();
  return (
    <>
      <div className="seg wide tight" role="radiogroup" aria-label={t("Days")}>
        {[["today", t("Today")], ["yesterday", t("Yesterday")], ["week", t("7 days")], ["month", t("Month")], ["custom", t("Dates")]].map(([id, l]) => (
          <button key={id} type="button" role="radio" aria-checked={span.id === id} className={span.id === id ? "on" : ""} onClick={() => onChange({ ...span, id })}>{l}</button>))}
      </div>
      {span.id === "custom" ? <div className="form-grid"><Field label={t("From")}><input type="date" value={span.from} max={span.to} onChange={(e) => e.target.value && onChange({ ...span, from: e.target.value })} /></Field>
        <Field label={t("To")}><input type="date" value={span.to} max={businessDate()} min={span.from} onChange={(e) => e.target.value && onChange({ ...span, to: e.target.value })} /></Field></div>
        : <p className="span-note">{day(span.from)}{span.to !== span.from ? ` – ${day(span.to)}` : ""}</p>}
    </>
  );
}

/** Slippage needs two counts of the same item: one count alone has nothing to compare with. */
const compared = (b: Row) => b.has_recipes && (Number(b.used_p) !== 0 || Number(b.counted_ideal_p) !== 0 || Number(b.slip_p) !== 0);
const LIVE = ["sales_orders", "stock_counts", "claims", "purchase_bills", "receipts", "cash_closings", "payment_requests", "purchase_orders"];

export default function Board() {
  const t = useT();
  const m = useMasters();
  const [span, setSpan] = useSpan();
  const [zone, setZone] = useState("");
  const [by, setBy] = useState("shop");
  const [more, setMore] = useState(false);
  const { data, error, reload } = useLoad(async () => {
    const [board, alerts, tills, early] = await Promise.all([rpc<Row[]>("money_board", { p_from: span.from, p_to: span.to }), rpc<Row[]>("alerts", { p_date: addDays(businessDate(), -1) }),
      q<Row[]>(sb.from("till_day").select("shops, bills, cash_p, card_p, upi_p, online_p, other_p").gt("sold_p", 0).gte("business_date", span.from).lte("business_date", span.to).limit(1000)),
      rpc<Row[]>("early_recipes", { p_from: span.from, p_to: span.to })]);
    return { board, alerts, tills, early };
  }, [span.from, span.to]);
  useLive(LIVE, reload);
  if (error) return <Page title={t("Dashboard", "डैशबोर्ड", "டாஷ்போர்டு")} back=""><Err error={error} /></Page>;
  // the same days one step earlier, for "more or less than usual"; today is not over yet, so it gets no comparison
  const past = before(span.from, span.to, span.id);
  const { data: was } = useLoad(async () => (span.id === "today" ? null : rpc<Row[]>("money_board", { p_from: past.from, p_to: past.to })), [span.from, span.to, span.id]);
  if (!data) return <PageLoading title={t("Dashboard", "डैशबोर्ड", "டாஷ்போர்டு")} back="" />;
  const board = data.board.filter((b) => !zone || b.zone === zone);
  const sum = (k: string, l = board) => l.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  // a shared till's payments belong to no single shop: its shops' sales arrive as "not known", and are told apart here
  const tills = data.tills.filter((r) => board.some((b) => r.shops.includes(b.location_id))), PAY = ["cash_p", "card_p", "upi_p", "online_p"];
  const paid = (k: string) => (k === "other_p" ? Math.max(0, sum(k) - PAY.reduce((s, x) => s + sum(x, tills), 0)) : sum(k) + sum(k, tills));
  const alerts = together(data.alerts.filter((a) => !zone || !a.location_id || board.some((b) => b.location_id === a.location_id)), t("shops"));
  const anySales = sum("cash_in_p") > 0, recipes = board.some((b) => b.has_recipes), counted = board.filter(compared).length;
  const wasIn = (was ?? []).filter((b) => !zone || b.zone === zone).reduce((x, r) => x + Number(r.cash_in_p ?? 0), 0);
  const change = wasIn > 0 && anySales ? (sum("cash_in_p") / wasIn - 1) * 100 : null;
  const pastName = past.from === past.to ? new Date(`${past.from}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : `${day(past.from)} – ${day(past.to)}`;
  const top = Math.max(0, ...board.map((b) => Number(b.cash_in_p)));
  const brands = [...new Set(board.map((b) => (b.brand ?? "") as string))].map((x) => ({ x, l: board.filter((b) => (b.brand ?? "") === x) })).sort((a, b) => sum("slip_p", b.l) - sum("slip_p", a.l));
  return (
    <Page title={t("Dashboard", "डैशबोर्ड", "டாஷ்போர்டு")} back="">
      <SpanPicker span={span} onChange={setSpan} />
      <div className="seg wide" role="radiogroup" aria-label={t("Zone")}>
        {["", ...m.zones.map((z) => z.name)].map((z) => <button key={z} type="button" role="radio" aria-checked={zone === z} className={zone === z ? "on" : ""} onClick={() => setZone(z)}>{z || t("Both zones")}</button>)}
      </div>
      <section className="takings" aria-label={t("Headline numbers")}>
        <a className="head-num first" href="#/cash"><span>{t("Money in")}</span><strong>{rsShort(sum("cash_in_p"))}</strong>
          <small>{anySales ? sum("orders") + sum("bills", tills) ? `${(sum("orders") + sum("bills", tills)).toLocaleString("en-IN")} ${t("orders")}` : "" : t("No sales from Petpooja for these days")}{change != null && <> · <b className="change">{change >= 0 ? "▲" : "▼"} {pct(Math.abs(change))}</b> {t("than")} {pastName}</>}</small></a>
        <div className="head-num"><span>{t("Food the sales should have used")}</span><strong>{recipes ? rsShort(sum("ideal_p")) : "—"}</strong>
          <small>{!recipes ? <a href="#/menu">{t("Needs recipes: add them")}</a> : sum("net_p") ? `${pct((sum("ideal_p") / sum("net_p")) * 100)} ${t("of sales")}` : ""}</small></div>
        <div className={`head-num ${sum("slip_p") > 0 ? "bad" : ""}`}><span>{t("Slippage")}</span><strong>{counted && recipes ? rsShort(sum("slip_p")) : "—"}</strong>
          <small>{!recipes ? t("Needs recipes") : !counted ? t("Needs two night counts in a row") : `${t("used")} ${rsShort(sum("used_p"))}, ${t("should be")} ${rsShort(sum("counted_ideal_p"))}${sum("wasted_p") ? `, ${t("logged waste")} ${rsShort(sum("wasted_p"))}` : ""} · ${counted}/${board.length} ${t("shops counted")}`}</small></div>
      </section>
      <EarlyNote rows={data.early} />
      {alerts.length > 0 && (
        <Section title={<>{t("Needs you today")} <span className="badge bad">{alerts.length}</span></>}>
          <ul className="alerts">{alerts.slice(0, more ? 200 : 6).map((a, i) => <li key={i} className={`sev${a.severity}`}><a href={alertLink(a)}><span>{a.message}{a.names && <small>{a.names}</small>}</span></a></li>)}</ul>
          {alerts.length > 6 && <Btn small onClick={() => setMore(!more)}>{more ? t("Show fewer") : `${t("Show all")} ${alerts.length}`}</Btn>}
        </Section>
      )}
      <Section title={t("Worst first")} right={<div className="seg" role="radiogroup" aria-label={t("Show by")}>{[["shop", t("Shops")], ["brand", t("Brands")]].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={by === v} className={by === v ? "on" : ""} onClick={() => setBy(v)}>{l}</button>)}</div>}>
        {by === "shop" ? <ul className="shops">{board.map((b) => <li key={b.location_id}><ShopCard b={b} top={top} /></li>)}</ul>
          : brands.map(({ x, l }) => (
            <div key={x} className="card brand"><h3>{x || t("No brand set")}</h3>
              <Table compare rows={[...l, ...(l.length > 1 ? [{ location_id: "", site: t("Together"), ...Object.fromEntries(["cash_in_p", "net_p", "ideal_p", "slip_p", "food_in_p", "used_p", "counted_ideal_p"].map((k) => [k, sum(k, l)])), has_recipes: l.some((b) => b.has_recipes) } as Row] : [])]}
                     onRow={(r) => r.location_id && go(`shop/${r.location_id}`)} cols={[
                { k: "zone", p: "title", h: t("Where"), f: (v, r) => String(r.site && !r.location_id ? r.site : v ?? r.name) },
                { k: "slip_p", p: "amount", h: t("Slippage"), cls: "n", f: (v, r) => (compared(r) ? <span className={Number(v) > 0 ? "bad" : ""}>{rs0(v)}</span> : "—") }, { k: "cash_in_p", h: t("Money in"), cls: "n", f: (v) => rsShort(Number(v)) },
                { k: "ideal_p", h: t("Should use"), cls: "n", f: (v, r) => (r.has_recipes && Number(r.net_p) ? pct((Number(v) / Number(r.net_p)) * 100) : "—") },
                { k: "food_in_p", h: t("Food bought"), cls: "n", f: (v, r) => (Number(r.net_p) ? pct((Number(v) / Number(r.net_p)) * 100) : "—") }]} /></div>))}
      </Section>
      <Section title={t("Cash count")} right={<a href="#/cash">{t("Day by day")}</a>}>
        <dl className="pays">{([["cash_p", t("Cash")], ["card_p", t("Card")], ["upi_p", "UPI"], ["online_p", t("Swiggy, Zomato, online")], ["other_p", t("Not known or other")]] as const).filter(([k]) => k !== "other_p" || paid(k)).map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{rs0(paid(k))}</dd></div>)}</dl>
        <div className="stats">
          <Stat label={t("Cash counted by the shops")} value={rs0(sum("counted_cash_p"))} sub={`${sum("nights_closed")} ${t("night(s) counted")}`} />
          <Stat label={t("Short or over")} value={board.some((b) => b.cash_diff_p != null) ? rs0(sum("cash_diff_p")) : "—"} tone={sum("cash_diff_p") < -10000 ? "bad" : undefined} sub={board.some((b) => b.cash_diff_p != null) ? t("counted against Petpooja") : t("needs a cash count and Petpooja sales")} />
          <Stat label={t("Not in the bank yet")} value={rs0(sum("waiting_cash_p"))} tone={sum("waiting_cash_p") > 0 ? "wait" : undefined} sub={t("all days so far")} />
        </div>
      </Section>
    </Page>
  );
}

/** One shop on one row. The bar is its money in against the busiest shop, so the big ones stand out before any number is read. */
function ShopCard({ b, top }: { b: Row; top: number }) {
  const t = useT();
  const slip = compared(b), short = b.cash_diff_p != null && Math.abs(Number(b.cash_diff_p)) > 10000;
  return (
    <a className="shop-card" href={`#/shop/${b.location_id}`}>
      <div className="shop-top"><strong>{b.name}</strong><b>{rsShort(Number(b.cash_in_p))}</b></div>
      {top > 0 && <span className="len" aria-hidden="true"><i style={{ width: `${(Number(b.cash_in_p) / top) * 100}%` }} /></span>}
      <div className="shop-nums">
        <span>{t("Should use")} <b>{b.has_recipes ? rsShort(Number(b.ideal_p)) : "—"}</b></span>
        <span>{t("Slippage")} <b className={slip && Number(b.slip_p) > 0 ? "bad" : ""}>{slip ? rs0(b.slip_p) : "—"}</b></span>
      </div>
      <div className="shop-foot">
        {b.has_recipes ? <Chip tone={b.count_status === "done" ? "ok" : b.count_status === "late" ? "wait" : "bad"}>{t("Night count")}: {t(b.count_status)}</Chip> : <Chip>{t("Recipes missing")}</Chip>}
        {short && <Chip tone="bad">{t("Cash")} {Number(b.cash_diff_p) < 0 ? t("short") : t("over")} {rs0(Math.abs(Number(b.cash_diff_p)))}</Chip>}
        {Number(b.open_claims_p) > 0 && <Chip tone="wait">{t("Claims")} {rs0(b.open_claims_p)}</Chip>}
        {!b.last_sale_at && <Chip>{t("Petpooja not linked")}</Chip>}
      </div>
    </a>
  );
}

/** The same thing at three or more shops is one line, with the shops named under it. */
function together(list: Row[], word: string): Row[] {
  const key = (a: Row) => { const i = String(a.message).indexOf(": "); return a.location_id && !a.ref && i > 0 ? `${a.kind}|${a.message.slice(i + 2)}` : ""; };
  const n = new Map<string, Row[]>();
  for (const a of list) { const k = key(a); if (k) n.set(k, [...(n.get(k) ?? []), a]); }
  const seen = new Set<string>();
  return list.flatMap((a) => {
    const k = key(a), g = n.get(k) ?? [];
    if (!k || g.length < 3) return [a];
    if (seen.has(k)) return [];
    seen.add(k);
    return [{ ...a, location_id: null, message: `${g.length} ${word}: ${k.split("|")[1]}`, names: g.map((x) => String(x.message).split(": ")[0]).join(", ") }];
  });
}

function alertLink(a: Row) {
  const shop = a.location_id ? `#/shop/${a.location_id}` : "#/reports/missing";
  switch (a.kind) {
    case "bill_flagged": case "bill_problem": case "followup_overdue": return a.ref ? `#/bill/${a.ref}` : "#/reconcile";
    case "price_up": return "#/prices/rises";
    case "claim_stale": case "claim_due": return "#/goods/missing";
    case "transfer_price_conflict": return "#/prices/conflicts";
    case "statement_mismatch": return "#/money/statements";
    case "unmapped_sales": return "#/menu/unmapped";
    case "slippage": case "count_missing": case "missing_count": return shop;
    case "payment_approval": return "#/money/approvals";
    case "po_approval": return `#/po/${a.ref}`;
    case "delivery_denied": return `#/note/${a.ref}`;
    case "delivery_review": return "#/goods";
    case "paper_missing": return "#/money/paper";
    case "cash_missing": case "cash_short": return "#/cash";
    case "cash_unbanked": return "#/cash/bank";
    case "store_count": return "#/count";
    case "indent_waiting": return "#/send";
    default: return shop;
  }
}

/** One shop: every item, most money lost first. */
export function Shop({ id, item }: { id: string; item?: string }) {
  return item ? <Trail place={id} item={item} /> : <ShopItems id={id} />;
}

function ShopItems({ id }: { id: string }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [span, setSpan] = useSpan();
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const { data, error, reload } = useLoad(async () => {
    const at = { p_location: id, p_from: span.from, p_to: span.to };
    const [items, board, bought, cover, early] = await Promise.all([rpc<Row[]>("item_use", at), rpc<Row[]>("money_board", { p_from: span.from, p_to: span.to }), rpc<Row[]>("bought_use", at), rpc<Row[]>("bought_cover", at), rpc<Row[]>("early_recipes", at)]);
    return { items, b: board.find((x) => x.location_id === id) ?? null, bought, cover: cover[0], early };
  }, [id, span.from, span.to]);
  useLive(LIVE, reload);
  const k = find.trim().toLowerCase();
  const list = (data?.items ?? []).filter((x) => !k || String(m.byId.get(x.item_id)?.name).toLowerCase().includes(k));
  const lost = list.filter((x) => Number(x.slip_p) !== 0 || Number(x.short_qty) > 0 || Number(x.wasted_p) > 0);
  const rows = all || k || !lost.length ? list : lost;
  const b = data?.b;
  return (
    <Page title={m.byId.get(id)?.name ?? t("Shop")} back="board">
      <SpanPicker span={span} onChange={setSpan} />
      <Err error={error} />
      {!data ? <Loading /> : <>
        {b && <div className="stats">
          <Stat label={t("Money in")} value={rs0(b.cash_in_p)} sub={b.last_sale_at ? `${t("last sale")} ${when(b.last_sale_at)}` : undefined} />
          <Stat label={t("Food the sales should have used")} value={b.has_recipes ? rs0(b.ideal_p) : "—"} sub={!b.has_recipes ? t("no recipes yet") : Number(b.net_p) ? `${pct((Number(b.ideal_p) / Number(b.net_p)) * 100)} ${t("of sales")}` : undefined} />
          <Stat label={t("Slippage")} value={compared(b) ? rs0(b.slip_p) : "—"} tone={Number(b.slip_p) > 0 ? "bad" : undefined} sub={compared(b) ? `${b.nights_counted} ${t("night(s) counted")}` : t("needs two night counts in a row")} />
          <Stat label={t("Food bought")} value={rs0(b.food_in_p)} sub={Number(b.net_p) ? `${pct((Number(b.food_in_p) / Number(b.net_p)) * 100)} ${t("of sales")}` : undefined} />
        </div>}
        <EarlyNote rows={data.early} />
        {b && !compared(b) && data.bought.length > 0 && <Bought id={id} rows={data.bought} cover={data.cover} />}
        {(!b || compared(b) || !data.bought.length) && <Section title={t("Items, most money lost first")}>
          {data.items.length > 0 && <div className="filters"><TextIn type="search" value={find} onValue={setFind} placeholder={t("Find an item")} aria-label={t("Find an item")} />
            {lost.length > 0 && <label className="check-row"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {t("Show all")} {data.items.length}</label>}</div>}
          {!rows.length ? <Empty>{b?.has_recipes ? t("No counts or sales in these days.") : t("Add recipes and count at night: this list then shows what was over-used, item by item.")}</Empty> : (
            <ul className="cards">{rows.map((x) => { const it = m.byId.get(x.item_id), u = it?.base_unit; return (
              <li key={x.item_id}><a className="card link" href={`#/shop/${id}/${x.item_id}`}>
                <span className="bill-card-top"><strong>{nm(lang, it)}</strong><span className={`amt ${Number(x.slip_p) > 0 ? "bad" : ""}`}>{x.counts > 0 ? rs0(x.slip_p) : ""}</span></span>
                <span className="muted small">{x.counts > 0 ? `${t("Used")} ${qty(x.used_qty, u)}, ${t("sales say")} ${qty(x.counted_ideal_qty, u)}` : `${t("Sales say")} ${qty(x.ideal_qty, u)} · ${t("not counted")}`}</span>
                <span className="flagchips">{x.counts > 0 && Number(x.slip_qty) > 0 && <Chip tone="bad">{t("Gone")} {qty(x.slip_qty, u)}</Chip>}{Number(x.slip_qty) < 0 && <Chip tone="info">{t("More left than expected")} {qty(-Number(x.slip_qty), u)}</Chip>}
                  {Number(x.wasted_qty) > 0 && <Chip tone="wait">{t("Wasted")} {qty(x.wasted_qty, u)}</Chip>}{Number(x.short_qty) > 0 && <Chip tone="wait">{t("Delivered short")} {qty(x.short_qty, u)}</Chip>}</span></a></li>); })}</ul>)}
        </Section>}
        {b && compared(b) && data.bought.length > 0 && <Bought id={id} rows={data.bought} cover={data.cover} />}
        <p className="muted small">{t("Slippage = what the counts say was used, minus what the sales should have used, minus logged wastage. Staff food is kept out.")}</p>
      </>}
    </Page>
  );
}

/** Said wherever expected use is shown: on these days there was no recipe yet, so a later one stands in. */
function EarlyNote({ rows }: { rows: Row[] }) {
  const t = useT();
  if (!rows.length) return null;
  const a = rows[0].business_date as string, z = rows[rows.length - 1].business_date as string, made = [...new Set(rows.map((r) => day(r.recipe_date as string)))].join(", ");
  return <p className="muted small">{day(a)}{z !== a ? ` – ${day(z)}` : ""}: {t("“should have used” comes from a later recipe, of")} {made}. {t("The dish may have been made differently then.")}</p>;
}

/** Bought against what the sales should have used: works without counts, but what is left, spoilt or trimmed is still inside the gap. */
function Bought({ id, rows, cover }: { id: string; rows: Row[]; cover: Row }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [all, setAll] = useState(false);
  const gap = (x: Row) => Number(x.bought_p) - Number(x.need_p), name = (x: Row) => nm(lang, m.byId.get(x.item_id));
  const both = rows.filter((x) => Number(x.need_qty) > 0 && Number(x.bought_qty) > 0).sort((a, b) => gap(b) - gap(a));
  const over = both.filter((x) => gap(x) > 0), under = both.filter((x) => gap(x) <= 0).reverse();
  const never = rows.filter((x) => Number(x.need_qty) > 0 && !Number(x.bought_qty)).sort((a, b) => Number(b.need_p) - Number(a.need_p));
  const loose = rows.filter((x) => !Number(x.need_qty)).sort((a, b) => Number(b.bought_p) - Number(a.bought_p));
  const share = Number(cover.sold_p) ? Number(cover.recipe_p) / Number(cover.sold_p) : 0;
  const card = (x: Row) => { const u = m.byId.get(x.item_id)?.base_unit, more = Number(x.bought_qty) - Number(x.need_qty); return (
    <li key={x.item_id}><a className="card link" href={`#/shop/${id}/${x.item_id}`}>
      <span className="bill-card-top"><strong>{name(x)}</strong><span className="amt">{gap(x) > 0 ? rs0(gap(x)) : ""}</span></span>
      <span className="muted small">{t("Bought")} {qty(x.bought_qty, u)}, {t("sales say")} {qty(x.need_qty, u)}</span>
      <span className="flagchips">{more > 0 ? <Chip tone="wait">{qty(more, u)} {t("more than needed")}</Chip> : <Chip tone="info">{qty(-more, u)} {t("less than needed")}</Chip>}</span></a></li>); };
  const plain = (xs: Row[], k: "bought" | "need") => <KV rows={xs.slice(0, 60).map((x): [string, string] => [`${name(x)} · ${qty(x[`${k}_qty`], m.byId.get(x.item_id)?.base_unit)}`, rs0(x[`${k}_p`])])} />;
  return (
    <Section title={t("Bought, against what the sales should have used")}>
      <p className="muted small">{t("Goods came in on")} {cover.buy_days} {t("days, sales on")} {cover.sale_days}.{Number(cover.sold_p) > 0 && <> {pct(share * 100)} {t("of the sales have a recipe.")}{share < 0.9 && <> <a href="#/menu/unmapped">{t("Match the rest")}</a></>}</>}</p>
      <p className="hint-box">{t("This is not slippage yet: what is still in the store, spoilt or trimmed is inside the difference. Count on two nights in a row to see what is really gone.")}</p>
      {!both.length ? <Empty>{t("Nothing bought in these days is in a recipe that was sold.")}</Empty> : <>
        {over.length > 0 && <ul className="cards">{(all ? over : over.slice(0, 10)).map(card)}</ul>}
        {over.length > 10 && <Btn small onClick={() => setAll(!all)}>{all ? t("Show fewer") : `${t("Show all")} ${over.length}`}</Btn>}
        {under.length > 0 && <details className="history"><summary>{t("Bought less than the sales needed")} ({under.length})</summary>
          <p className="muted small">{t("Usually a bill is missing, older stock was used, or the recipe has too much of it.")}</p><ul className="cards">{under.map(card)}</ul></details>}
      </>}
      {never.length > 0 && <details className="history"><summary>{t("Needed, but not on any bill in these days")} ({never.length})</summary>
        <p className="muted small">{t("A missing bill, stock from before, or the same item under two names.")}</p>{plain(never, "need")}</details>}
      {loose.length > 0 && <details className="history"><summary>{t("Bought, but in no dish that was sold")} ({loose.length})</summary>{plain(loose, "bought")}</details>}
    </Section>
  );
}

const MOVE: Record<string, string> = { count: "Counted", purchase: "Came from a vendor", transfer_in: "Came from the godown", transfer_out: "Sent out", wastage: "Wasted", staff_issue: "Staff food", ideal: "Sales should have used", adjustment: "Adjusted", opening: "Opening stock" };

/** Everything that happened to one item at one shop, newest first, each with its document. */
function Trail({ place, item }: { place: string; item: string }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const [span, setSpan] = useSpan();
  const it = m.byId.get(item), u = it?.base_unit;
  const { data, error } = useLoad(async () => {
    const [trail, use, bought, early] = await Promise.all([rpc<Row[]>("item_trail", { p_location: place, p_item: item, p_from: span.from, p_to: span.to }), rpc<Row[]>("item_use", { p_location: place, p_from: span.from, p_to: span.to }),
      rpc<Row[]>("bought_use", { p_location: place, p_from: span.from, p_to: span.to }), rpc<Row[]>("early_recipes", { p_location: place, p_from: addDays(span.from, -1), p_to: span.to, p_item: item })]);
    return { early: new Map(early.map((r) => [r.business_date as string, r.recipe_date as string])), trail, x: use.find((r) => r.item_id === item) ?? null, b: bought.find((r) => r.item_id === item) ?? null };
  }, [place, item, span.from, span.to]);
  const x = data?.x;
  return (
    <Page title={nm(lang, it)} back={`shop/${place}`}>
      <p className="muted">{m.byId.get(place)?.name} · <a href={`#/item/${item}`}>{t("Price history")}</a></p>
      <SpanPicker span={span} onChange={setSpan} />
      <Err error={error} />
      {!data ? <Loading /> : <>
        {x && x.counts > 0 && <KV rows={[[t("Used, by the counts"), qty(x.used_qty, u)], [t("− Sales should have used"), qty(x.counted_ideal_qty, u)], [t("− Logged as wasted"), qty(x.wasted_qty, u)], [t("= Slippage"), <strong key="s" className={Number(x.slip_p) > 0 ? "bad" : ""}>{qty(x.slip_qty, u)} · {rs(x.slip_p)}</strong>]]} />}
        {!x?.counts && data.b && <KV rows={[[t("Bought"), `${qty(data.b.bought_qty, u)} · ${rs0(data.b.bought_p)}`], [t("Sales should have used"), `${qty(data.b.need_qty, u)} · ${rs0(data.b.need_p)}`], [t("Difference"), qty(Number(data.b.bought_qty) - Number(data.b.need_qty), u)]]} />}
        {!x?.counts && <p className="hint-box">{t("Not counted on two nights in a row in these days, so slippage cannot be worked out yet.")}</p>}
        <Section title={t("What happened")}>
          {!data.trail.length ? <Empty>{t("Nothing in these days.")}</Empty> : <ul className="ledger">{data.trail.map((r, i) => {
            const link = r.ref_kind === "bill" ? `#/bill/${r.ref_id}` : r.ref_kind === "transfer" ? `#/incoming/${r.ref_id}` : "";
            return <li key={i}><div className="ledger-row"><span className="ledger-when">{day(r.on_date)}</span>
              <span className="ledger-what">{t(MOVE[r.kind] ?? r.kind)}{link && <> · <a href={link}>{r.ref_kind === "bill" ? t("bill") : t("transfer")} {r.ref ?? ""}</a></>}{r.note && <span className="muted small"> · {r.note}</span>}{r.kind === "ideal" && data.early.has(r.on_date as string) && <span className="muted small"> · {t("later recipe, of")} {day(data.early.get(r.on_date as string)!)}</span>}</span>
              <span className={`ledger-amt ${r.kind === "wastage" ? "bad" : ""}`}>{r.kind === "count" ? "= " : Number(r.qty) > 0 ? "+" : Number(r.qty) < 0 ? "−" : ""}{qty(Math.abs(Number(r.qty)), u)}</span></div></li>; })}</ul>}
        </Section></>}
    </Page>
  );
}

/** Every price we have ever paid, listed or charged for one item. Nothing is overwritten. */
export function ItemPrices({ id }: { id: string }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const it = m.byId.get(id);
  const [who, setWho] = useState("");
  const { data, error } = useLoad(() => rpc<Row[]>("item_prices", { p_item: id }), [id]);
  const name = (r: Row) => (r.kind === "transfer" ? `${t("Godown to")} ${r.party_id ? m.byId.get(r.party_id)?.name : t("every shop")}` : m.byId.get(r.vendor_id)?.name ?? t("Any vendor"));
  const names = [...new Set((data ?? []).map(name))];
  const rows = (data ?? []).filter((r) => !who || name(r) === who);
  const last = names.map((n) => (data ?? []).find((r) => name(r) === n)!);
  return (
    <Page title={nm(lang, it)} back="prices/purchase">
      <Err error={error} />
      {!data ? <Loading /> : !data.length ? <Empty>{t("No prices for this item yet.")}</Empty> : <>
        <Section title={t("Now")}><div className="stats">{last.slice(0, 6).map((r) => <Stat key={name(r)} label={name(r)} value={`${rs(r.rate_p)} / ${it?.base_unit}`} sub={day(r.on_date)} />)}</div></Section>
        <Section title={t("Every price, newest first")} right={names.length > 1 ? <select value={who} onChange={(e) => setWho(e.target.value)} aria-label={t("From whom")}><option value="">{t("Everyone")}</option>{names.map((n) => <option key={n}>{n}</option>)}</select> : undefined}>
          <ul className="ledger">{rows.slice(0, 300).map((r, i) => (
            <li key={i}><div className="ledger-row"><span className="ledger-when">{day(r.on_date)}</span>
              <span className="ledger-what"><strong>{name(r)}</strong> <span className="muted small">{r.kind === "bill" ? <a href={`#/bill/${r.ref_id}`}>{t("bill")} {r.ref ?? "—"}</a> : t("price list")}{r.unit && r.unit !== it?.base_unit ? ` · ${rs(r.unit_price_p)} / ${r.unit}` : ""}{r.note ? ` · ${r.note}` : ""}</span>
                {r.change_pct != null && Number(r.change_pct) !== 0 && <> <Chip tone={Number(r.change_pct) > 0 ? "bad" : "ok"}><Icon name="trending_up" size={16} className={Number(r.change_pct) < 0 ? "flip" : ""} /> {Number(r.change_pct) > 0 ? "+" : "−"}{pct(Math.abs(Number(r.change_pct)))}</Chip></>}</span>
              <span className="ledger-amt">{rs(r.rate_p)}</span></div></li>))}</ul>
          <p className="muted small">{t("Per")} {it?.base_unit}. {t("The change is against the same vendor's price before it.")}</p>
        </Section></>}
    </Page>
  );
}
