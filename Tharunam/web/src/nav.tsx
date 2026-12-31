// Where each person can go. One list feeds all three: the bar at the bottom of a phone (the four or five places used
// most), the panel on a laptop, and the "More" page that lists everything. Owners and admins open on the dashboard.
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useMasters } from "./data";
import { useMyPlaces } from "./common";
import { businessDate, isBoss, q, sb, seesAll, useLive, useLoad, useMe, useT, type Role, type Row } from "./lib";
import type { IconName } from "./icons";
import { Icon, NavCtx } from "./ui";

export type Dest = { href: string; icon: IconName; label: string; short?: string; sub?: string; badge?: number; tone?: "bad" | "wait"; done?: boolean };
export type Nav = { bar: Dest[]; groups: { title: string; list: Dest[] }[] };
const Ctx = createContext<Nav>({ bar: [], groups: [] });
export const useNav = () => useContext(Ctx);

/** The page the app opens on: the dashboard for owners and admins, the list of jobs for everyone else. */
export const landsOnBoard = (r: Role) => isBoss(r);

/** Which place in the list a screen belongs to, so the right one is lit. */
const HOME_OF: Record<string, string> = { note: "goods", receive: "goods", incoming: "goods", claims: "goods", ledger: "money", bill: "bills", shop: "board", staff: "admin", item: "prices" };
/** Screens with one job and their own button at the bottom: the bar steps aside. */
const isTask = ([a, b]: string[]) => ["note", "bill"].includes(a) || (!!b && ["receive", "incoming", "po"].includes(a)) || (a === "cash" && b === "count");

function pickActive(route: string[], list: Dest[]) {
  const [a = "", b] = route;
  return list.find((d) => b && d.href === `${a}/${b}`) ?? list.find((d) => d.href === (HOME_OF[a] ?? a));
}

export function NavProvider({ route, account, children }: { route: string[]; account: ReactNode; children: ReactNode }) {
  const me = useMe();
  const nav = useDests(route[0] ?? "");
  const boss = landsOnBoard(me.role);
  const r = route.length ? route : [boss ? "board" : ""];
  const active = pickActive(r, nav.bar);
  const home = boss ? "more" : "";
  // a place in the bar needs no back arrow; anything else goes back to the list it was opened from
  const top = !!active && (active.href === r[0] || active.href === r.join("/"));
  const bare = isTask(r);
  useEffect(() => { document.body.classList.toggle("no-bar", bare); }, [bare]);
  const lit = active?.href ?? home;
  const all = nav.groups.flatMap((g) => g.list);
  const side = pickActive(r, all)?.href ?? "";
  return (
    <Ctx.Provider value={nav}>
      <NavCtx.Provider value={{ top, up: home, account }}>
        <SidePanel nav={nav} lit={side} boss={boss} account={account} />
        <div className="app">{children}</div>
        {!bare && <BottomBar bar={nav.bar} lit={lit} />}
      </NavCtx.Provider>
    </Ctx.Provider>
  );
}

const Badge = ({ d }: { d: Dest }) => (d.badge ? <span className={`badge ${d.tone ?? ""}`}>{d.badge > 99 ? "99+" : d.badge}</span> : null);

function BottomBar({ bar, lit }: { bar: Dest[]; lit: string }) {
  const t = useT();
  return (
    <nav className="nav" aria-label={t("Main", "मुख्य", "முதன்மை")}>
      {bar.map((d) => (
        <a key={d.href} href={`#/${d.href}`} aria-current={d.href === lit ? "page" : undefined}>
          <span className="nav-icon"><Icon name={d.icon} /><Badge d={d} /></span><span className="nav-label">{d.short ?? d.label}</span>
        </a>
      ))}
    </nav>
  );
}

function SidePanel({ nav, lit, boss, account }: { nav: Nav; lit: string; boss: boolean; account: ReactNode }) {
  const t = useT();
  const me = useMe();
  return (
    <aside className="side">
      <a href="#/" className="side-brand" aria-label={t("Home", "होम", "முகப்பு")}><span className="brand-dot" aria-hidden="true">த</span> Tharunam</a>
      <nav aria-label={t("All sections", "सभी विभाग", "எல்லா பிரிவுகள்")}>
        {!boss && <a href="#/" className="side-link" aria-current={lit === "" ? "page" : undefined}><Icon name="home" size={20} /><span>{t("Home", "होम", "முகப்பு")}</span></a>}
        {nav.groups.map((g, i) => (
          <div key={i}>
            {g.title && <h2>{g.title}</h2>}
            {g.list.map((d) => <a key={d.href} href={`#/${d.href}`} className="side-link" aria-current={d.href === lit ? "page" : undefined}><Icon name={d.icon} size={20} /><span>{d.label}</span><Badge d={d} /></a>)}
          </div>
        ))}
      </nav>
      <div className="side-foot">{account}<span>{me.full_name}</span></div>
    </aside>
  );
}

function useDests(at: string): Nav {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const places = useMyPlaces();
  const ids = places.map((p) => p.id);
  const parties = m.parties.filter((p) => p.location_id && ids.includes(p.location_id)).map((p) => p.id);
  const d = businessDate();
  const all = seesAll(me.role), boss = isBoss(me.role), fin = me.role === "finance", entry = me.role === "data_entry";

  // what is waiting: read again each time a list of places is opened, and when something changes
  const { data: n, reload } = useLoad(async () => {
    const count = async (x: PromiseLike<{ count: number | null }>) => (await x).count ?? 0;
    const head = { count: "exact" as const, head: true };
    const [transfers, drafts, back, review, counted, cash, recon, paper, ask, pos, indents, deps] = await Promise.all([
      !all && parties.length ? count(sb.from("transfers").select("id", head).eq("status", "dispatched").is("deleted_at", null).in("party_id", parties)) : 0,
      !all && ids.length ? count(sb.from("purchase_bills").select("id", head).eq("status", "draft").is("deleted_at", null).in("location_id", ids)) : 0,
      !all ? count(sb.from("receipts").select("id", head).eq("review", "denied")) : 0,
      boss ? count(sb.from("receipts").select("id", head).eq("review", "waiting")) : 0,
      !all && ids.length ? q<Row[]>(sb.from("stock_counts").select("location_id").eq("business_date", d).in("location_id", ids)) : [],
      !all && ids.length ? q<Row[]>(sb.from("cash_closings").select("location_id").eq("business_date", d).in("location_id", ids)) : [],
      all ? q<Row[]>(sb.from("bill_recon").select("stage, overdue_n").in("stage", ["open", "following", "ready"])) : [],
      boss || fin ? count(sb.from("purchase_bills").select("id", head).is("paper_at", null).is("deleted_at", null).in("status", ["received", "confirmed"])) : 0,
      boss || fin ? count(sb.from("payment_requests").select("id", head).in("status", boss ? ["waiting"] : ["approved"])) : 0,
      boss ? count(sb.from("purchase_orders").select("id", head).eq("status", "waiting")) : 0,
      count(sb.from("indents").select("id", head).eq("status", "open")),
      boss || fin ? count(sb.from("cash_deposits").select("id", head).is("confirmed_at", null).is("deleted_at", null)) : 0,
    ]);
    return { goods: transfers + drafts + back, review, counted: new Set(counted.map((c) => c.location_id)).size, cash: new Set(cash.map((c) => c.location_id)).size,
             open: recon.filter((r) => r.stage === "open").length, late: recon.filter((r) => r.overdue_n > 0).length, ready: recon.filter((r) => r.stage === "ready").length, paper, ask, pos, indents, deps };
  }, [ids.join(","), d, at === "" || at === "more" ? at : "in"]);
  useLive(["receipts", "transfers", "purchase_bills", "payment_requests", "purchase_orders", "indents"], reload);

  const shops = places.filter((p) => p.type === "shop").length;
  const store = places.some((p) => p.type !== "shop");
  const of = (x: number | undefined, y: number) => (x == null || !y ? {} : { sub: `${x}/${y} ${t("done today", "आज हो गई", "இன்று முடிந்தது")}`, done: x >= y });
  const D = (href: string, icon: IconName, label: string, more: Partial<Dest> = {}): Dest => ({ href, icon, label, tone: "wait", ...more });
  const L = {
    home: D("", "home", t("Home", "होम", "முகப்பு")),
    more: D("more", "apps", t("More", "और", "மேலும்")),
    board: D("board", "monitoring", t("Dashboard", "डैशबोर्ड", "டாஷ்போர்டு"), { short: t("Dashboard", "डैशबोर्ड", "முகப்பு"), sub: t("Money in, food use, slippage") }),
    goods: D("goods", "assignment_turned_in", t("Goods in", "माल आया", "சரக்கு வரவு"), { short: t("Goods in", "माल आया", "வரவு"), sub: all ? t("Delivery notes, missing, returns") : t("Bill photo, tick, sign", "बिल फोटो, टिक, हस्ताक्षर", "பில் படம், டிக், கையொப்பம்"), badge: all ? n?.review : n?.goods }),
    order: D("order", "warehouse", t("Order from godown", "गोदाम से मँगाएँ", "கிடங்கில் ஆர்டர்"), { short: t("Order", "मँगाएँ", "ஆர்டர்"), sub: t("Instead of WhatsApp", "WhatsApp की जगह", "WhatsApp-க்கு பதிலாக") }),
    send: D("send", "local_shipping", t("Send to a shop", "दुकान को भेजें", "கடைக்கு அனுப்பு"), { short: t("Send", "भेजें", "அனுப்பு"), sub: t("Godown to shop, fixed prices", "गोदाम ट्रांसफर", "கிடங்கு பரிமாற்றம்"), badge: n?.indents }),
    po: D("po", "shopping_cart", t("Orders to vendors", "विक्रेता ऑर्डर", "விற்பனையாளர் ஆர்டர்கள்"), { short: t("Vendors", "विक्रेता", "ஆர்டர்"), sub: t("At price-list prices", "तय कीमत पर", "நிர்ணய விலையில்"), badge: boss ? n?.pos : undefined }),
    waste: D("wastage", "delete", t("Wastage", "बर्बादी", "வீணானது"), { sub: t("Spilt, expired, damaged", "गिरा, खराब, टूटा", "சிந்தியது, காலாவதி, சேதம்") }),
    count: D("count", "nightlight", shops ? t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை") : t("Stock count", "स्टॉक गिनती", "இருப்பு எண்ணிக்கை"), { short: t("Count", "गिनती", "எண்ணல்"), ...(all ? { sub: t("Shops nightly, godown monthly") } : of(n?.counted, ids.length)) }),
    cash: D("cash", "savings", t("Cash", "कैश", "பணம்"), { ...(all ? { sub: t("Counted against Petpooja") } : of(n?.cash, shops)), badge: all ? n?.deps : undefined }),
    recon: D("reconcile", "fact_check", t("Reconcile bills"), { short: t("Reconcile"), sub: n ? (n.open || n.late ? `${n.open} ${t("to settle")}${n.late ? ` · ${n.late} ${t("vendor late")}` : ""}` : `${n.ready} ${t("ready")}`) : undefined, badge: n ? n.open + n.late : undefined, tone: "bad" }),
    bills: D("bills", "receipt_long", fin ? t("Bills in") : t("Bills"), { short: t("Bills"), sub: t("Every bill, search") }),
    paper: D("money/paper", "folder_check", t("Paper bills"), { short: t("Paper"), sub: t("Tick when the paper reaches you"), badge: n?.paper }),
    money: D("money", "payments", boss ? t("Payments", "भुगतान", "பணம் செலுத்துதல்") : t("To pay"), { short: boss ? t("Payments", "भुगतान", "கட்டணம்") : undefined, sub: boss ? t("Dues, paper bills, approvals") : t("By payment cycle, claims taken off"), badge: boss ? n?.ask : undefined, tone: "bad" }),
    ask: D("money/approvals", "approval", t("Approvals"), { sub: t("Held payments"), badge: n?.ask }),
    ledger: D("money/payments", "history", t("Payment ledger"), { sub: t("Every payment, month by month") }),
    state: D("money/statements", "account_balance", t("Vendor statements"), { sub: t("Check our balance with theirs") }),
    files: D("money/files", "download", t("Downloads"), { sub: t("Bills, payments, claims as CSV") }),
    prices: D("prices", "sell", t("Price lists"), { sub: t("Purchase, transfer, what changed") }),
    menu: D("menu", "restaurant", t("Menu & recipes"), { sub: t("What each dish uses and costs") }),
    sales: D("sales", "point_of_sale", t("Sales & Petpooja"), { short: t("Sales"), sub: t("Orders as they come in") }),
    reports: D("reports", "bar_chart", t("Reports"), { sub: t("Food cost, P&L, vendors") }),
    pay: D("salaries", "group", t("Salaries"), { sub: t("Each shop, month by month") }),
    admin: D("admin", "settings", t("Set-up"), { sub: t("Shops, vendors, items, staff, rules") }),
  };
  const g = (title: string, ...list: (Dest | false)[]) => ({ title, list: list.filter((x): x is Dest => !!x) });
  if (fin) return { bar: [L.home, L.money, L.paper, L.bills, L.pay], groups: [g("", L.money, L.paper, L.bills, L.pay), g(t("Records"), L.ask, L.ledger, L.state, L.files)] };
  if (entry) return { bar: [L.home, L.recon, L.bills, L.goods, L.sales], groups: [g("", L.recon, L.bills, L.goods, L.sales)] };
  if (boss) return { bar: [L.board, L.goods, L.money, L.cash, L.more], groups: [g("", L.board, L.goods, L.money, L.cash), g(t("Buying and stock"), L.recon, L.bills, L.po, L.send, L.order, L.waste, L.count),
    g(t("Results"), L.reports, L.sales, me.role === "owner" && L.pay), g(t("Set-up"), L.menu, L.prices, L.admin)] };
  const mine = [L.goods, ...(shops ? [L.order] : []), ...(store ? [L.send] : []), L.po, L.waste, L.count, ...(shops ? [L.cash] : [])];
  return { bar: [L.home, L.goods, ...(shops ? [L.order] : [L.send, L.po]), L.count, ...(shops ? [L.cash] : [])], groups: [g("", ...mine)] };
}
