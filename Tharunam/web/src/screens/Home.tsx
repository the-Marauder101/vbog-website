// Start screen: only what this person does, with what is waiting. Shops and the accountant each see a short list.
import { useMasters } from "../data";
import { businessDate, isBoss, q, sb, seesAll, useLive, useLoad, useMe, useT, type Row } from "../lib";
import { useMyPlaces } from "../common";
import type { IconName } from "../icons";
import { Icon } from "../ui";

type Tile = { href: string; icon: IconName; label: string; sub?: string; badge?: number; tone?: "bad" | "wait" };

export default function Home() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const places = useMyPlaces();
  const ids = places.map((p) => p.id);
  const parties = m.parties.filter((p) => p.location_id && ids.includes(p.location_id)).map((p) => p.id);
  const d = businessDate();
  const all = seesAll(me.role), boss = isBoss(me.role), fin = me.role === "finance", entry = me.role === "data_entry";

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
  }, [ids.join(","), d]);
  useLive(["receipts", "transfers", "purchase_bills", "payment_requests", "purchase_orders", "indents"], reload);

  const shops = places.filter((p) => p.type === "shop").length;
  const store = places.some((p) => p.type !== "shop");
  const of = (x: number | undefined, y: number) => (x == null ? undefined : `${x}/${y} ${t("done today", "आज हो गई", "இன்று முடிந்தது")}`);
  const L = {
    goods: { href: "goods", icon: "assignment_turned_in", label: t("Goods in", "माल आया", "சரக்கு வரவு"), sub: all ? t("Delivery notes, missing, returns") : t("Bill photo, tick, sign", "बिल फोटो, टिक, हस्ताक्षर", "பில் படம், டிக், கையொப்பம்"), badge: all ? n?.review : n?.goods, tone: "wait" } as Tile,
    order: { href: "order", icon: "warehouse", label: t("Order from godown", "गोदाम से मँगाएँ", "கிடங்கில் ஆர்டர்"), sub: t("Instead of WhatsApp", "WhatsApp की जगह", "WhatsApp-க்கு பதிலாக") } as Tile,
    send: { href: "send", icon: "local_shipping", label: t("Send to a shop", "दुकान को भेजें", "கடைக்கு அனுப்பு"), sub: t("Godown to shop, fixed prices", "गोदाम ट्रांसफर", "கிடங்கு பரிமாற்றம்"), badge: n?.indents, tone: "wait" } as Tile,
    po: { href: "po", icon: "shopping_cart", label: t("Orders to vendors", "विक्रेता ऑर्डर", "விற்பனையாளர் ஆர்டர்கள்"), sub: t("At price-list prices", "तय कीमत पर", "நிர்ணய விலையில்"), badge: boss ? n?.pos : undefined, tone: "wait" } as Tile,
    waste: { href: "wastage", icon: "delete", label: t("Wastage", "बर्बादी", "வீணானது"), sub: t("Spilt, expired, damaged", "गिरा, खराब, टूटा", "சிந்தியது, காலாவதி, சேதம்") } as Tile,
    count: { href: "count", icon: "nightlight", label: shops ? t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை") : t("Stock count", "स्टॉक गिनती", "இருப்பு எண்ணிக்கை"), sub: all ? t("Shops nightly, godown monthly") : of(n?.counted, ids.length) } as Tile,
    cash: { href: "cash", icon: "savings", label: t("Cash", "कैश", "பணம்"), sub: all ? t("Counted against Petpooja") : of(n?.cash, shops), badge: all ? n?.deps : undefined, tone: "wait" } as Tile,
    board: { href: "board", icon: "monitoring", label: t("Dashboard", "डैशबोर्ड", "டாஷ்போர்டு"), sub: t("Money in, food use, slippage") } as Tile,
    recon: { href: "reconcile", icon: "fact_check", label: t("Reconcile bills"), sub: n ? (n.open || n.late ? `${n.open} ${t("to settle")}${n.late ? ` · ${n.late} ${t("vendor late")}` : ""}` : `${n.ready} ${t("ready")}`) : undefined, badge: n ? n.open + n.late : undefined, tone: "bad" } as Tile,
    bills: { href: "bills", icon: "receipt_long", label: fin ? t("Bills in") : t("Bills"), sub: t("Every bill, search") } as Tile,
    paper: { href: "money/paper", icon: "folder_check", label: t("Paper bills"), sub: t("Tick when the paper reaches you"), badge: n?.paper, tone: "wait" } as Tile,
    money: { href: "money", icon: "payments", label: boss ? t("Payments", "भुगतान", "பணம் செலுத்துதல்") : t("To pay"), sub: boss ? t("Dues, paper bills, approvals") : t("By payment cycle, claims taken off"), badge: boss ? (n ? n.ask : undefined) : undefined, tone: "bad" } as Tile,
    ask: { href: "money/approvals", icon: "approval", label: t("Approvals"), sub: t("Held payments"), badge: n?.ask, tone: "wait" } as Tile,
    ledger: { href: "money/payments", icon: "history", label: t("Payment ledger"), sub: t("Every payment, month by month") } as Tile,
    state: { href: "money/statements", icon: "account_balance", label: t("Vendor statements"), sub: t("Check our balance with theirs") } as Tile,
    files: { href: "money/files", icon: "download", label: t("Downloads"), sub: t("Bills, payments, claims as CSV") } as Tile,
    prices: { href: "prices", icon: "sell", label: t("Price lists"), sub: t("Purchase, transfer, what changed") } as Tile,
    menu: { href: "menu", icon: "restaurant", label: t("Menu & recipes") } as Tile,
    sales: { href: "sales", icon: "point_of_sale", label: t("Sales & Petpooja") } as Tile,
    reports: { href: "reports", icon: "bar_chart", label: t("Reports"), sub: t("Food cost, P&L, vendors") } as Tile,
    pay: { href: "salaries", icon: "group", label: t("Salaries"), sub: t("Each shop, month by month") } as Tile,
    admin: { href: "admin", icon: "settings", label: t("Set-up"), sub: t("Shops, vendors, items, staff, rules") } as Tile,
  };
  const groups: [string, Tile[]][] = fin ? [["", [L.paper, L.bills, L.money, L.ledger, L.ask, L.state, L.pay, L.files]]]
    : entry ? [["", [L.recon, L.bills, L.goods, L.sales]]]
    : boss ? [["", [L.board, L.goods, L.money, L.cash]], [t("Buying and stock"), [L.recon, L.bills, L.po, L.send, L.order, L.waste, L.count]], [t("Set-up and reports"), [L.reports, ...(me.role === "owner" ? [L.pay] : []), L.prices, L.menu, L.sales, L.admin]]]
    : [["", [L.goods, ...(shops ? [L.order] : []), ...(store ? [L.send] : []), L.po, L.waste, L.count, ...(shops ? [L.cash] : [])]]];
  return (
    <main className="page">
      <p className="hello">{t("Hello", "नमस्ते", "வணக்கம்")}, <strong>{me.full_name.split(" ")[0]}</strong></p>
      {groups.map(([h, tiles], i) => <div key={i}>{h && <h2 className="tiles-head">{h}</h2>}<Tiles tiles={tiles} /></div>)}
    </main>
  );
}

function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <nav className="tiles">
      {tiles.map((x) => (
        <a key={x.href} href={`#/${x.href}`} className="tile">
          <span className="tile-icon"><Icon name={x.icon} /></span>
          <span className="tile-text"><strong>{x.label}</strong>{x.sub && <small>{x.sub}</small>}</span>
          {!!x.badge && <span className={`badge ${x.tone ?? ""}`}>{x.badge}</span>}
        </a>
      ))}
    </nav>
  );
}
