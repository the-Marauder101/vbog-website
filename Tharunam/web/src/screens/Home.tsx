// Start screen: big tiles for what this person does, with what is waiting.
import { useMasters } from "../data";
import { businessDate, isBoss, q, sb, seesAll, useLoad, useMe, useT, type Row } from "../lib";
import { useMyPlaces } from "../common";
import type { IconName } from "../icons";
import { Icon } from "../ui";

type Tile = { href: string; icon: IconName; label: string; sub?: string; badge?: number; tone?: "bad" | "wait" };

export default function Home() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const places = useMyPlaces();
  const placeIds = places.map((p) => p.id);
  const partyIds = m.parties.filter((p) => p.location_id && placeIds.includes(p.location_id)).map((p) => p.id);
  const d = businessDate();

  const { data } = useLoad(async () => {
    const office = ["owner", "admin", "finance", "data_entry", "discrepancy"].includes(me.role);
    const [incoming, claims, counted, recon] = await Promise.all([
      partyIds.length ? q<Row[]>(sb.from("transfers").select("id").eq("status", "dispatched").in("party_id", partyIds)) : Promise.resolve([]),
      q<Row[]>(sb.from("claims").select("id, owner_id").in("status", ["open", "sent"])),
      placeIds.length ? q<Row[]>(sb.from("stock_counts").select("location_id").eq("business_date", d).in("kind", ["nightly", "weekly_full", "monthly_godown"]).in("location_id", placeIds)) : Promise.resolve([]),
      office ? q<Row[]>(sb.from("bill_recon").select("stage, overdue_n").in("stage", ["open", "following", "ready"])) : Promise.resolve([]),
    ]);
    return { toSettle: recon.filter((r) => r.stage === "open").length, late: recon.filter((r) => r.overdue_n > 0).length,
             ready: recon.filter((r) => r.stage === "ready").length, incoming: incoming.length, claims: claims.length, myClaims: claims.filter((c) => c.owner_id === me.id).length, counted: new Set(counted.map((c) => c.location_id)).size };
  }, [placeIds.join(","), d]);

  const shops = places.filter((p) => p.type !== "godown" && p.type !== "home_store");
  const godown = places.some((p) => ["godown", "home_store", "central_kitchen"].includes(p.type));
  const floor: Tile[] = [
    { href: "receive", icon: "photo_camera" as const, label: t("Delivery arrived", "माल आया", "சரக்கு வந்தது"), sub: t("Photo of the bill, tick what came", "बिल की फोटो, जो आया उस पर टिक", "பில் புகைப்படம், வந்ததை டிக் செய்") },
    ...(shops.length ? [{ href: "incoming", icon: "inventory_2" as const, label: t("From godown", "गोदाम से माल", "கிடங்கிலிருந்து"), sub: t("Check and confirm", "जाँचें और पक्का करें", "சரிபார்த்து உறுதிசெய்"), badge: data?.incoming, tone: "wait" as const }] : []),
    ...(godown && (me.role === "godown" || isBoss(me.role)) ? [{ href: "send", icon: "local_shipping" as const, label: t("Send to a shop", "दुकान को भेजें", "கடைக்கு அனுப்பு"), sub: t("Godown transfer", "गोदाम ट्रांसफर", "கிடங்கு பரிமாற்றம்") }] : []),
    { href: "wastage", icon: "delete" as const, label: t("Wastage", "बर्बादी", "வீணானது"), sub: t("Spilt, expired, damaged", "गिरा, खराब, टूटा", "சிந்தியது, காலாவதி, சேதம்") },
    { href: "count", icon: "nightlight" as const, label: t("Night count", "रात की गिनती", "இரவு எண்ணிக்கை"),
      sub: data ? `${data.counted}/${places.filter((p) => p.type !== "staff_kitchen").length} ${t("done tonight", "आज हो गई", "இன்று முடிந்தது")}` : undefined },
  ];
  const office: Tile[] = [
    ...(seesAll(me.role) && me.role !== "data_entry" ? [{ href: "board", icon: "monitoring" as const, label: t("Today"), sub: t("Every shop, worst first") }] : []),
    ...(me.role !== "store" && me.role !== "godown" ? [{ href: "claims", icon: "warning" as const, label: t("Claims", "क्लेम", "கோரிக்கைகள்"), sub: t("Short, missing, wrong"),
      badge: me.role === "discrepancy" ? data?.myClaims : data?.claims, tone: "bad" as const }] : []),
    ...(["owner", "admin", "finance", "data_entry", "discrepancy"].includes(me.role) ? [{ href: "reconcile", icon: "fact_check" as const, label: t("Reconcile bills"),
      sub: data ? (data.toSettle || data.late ? `${data.toSettle} ${t("to settle")}${data.late ? ` · ${data.late} ${t("vendor late")}` : ""}` : `${data.ready} ${t("ready")}`) : undefined,
      badge: data ? data.toSettle + data.late : undefined, tone: "bad" as const }] : []),
    ...(seesAll(me.role) ? [{ href: "bills", icon: "receipt_long" as const, label: t("Bills"), sub: t("Every bill, search") }] : []),
    ...(["owner", "finance", "admin"].includes(me.role) ? [{ href: "money", icon: "payments" as const, label: t("Vendor dues"), sub: t("Ledgers, pay, statements") }] : []),
    ...(isBoss(me.role) ? [{ href: "prices", icon: "sell" as const, label: t("Price lists"), sub: t("Purchase and transfer") }] : []),
    ...(isBoss(me.role) ? [{ href: "menu", icon: "restaurant" as const, label: t("Menu & recipes") }] : []),
    ...(["owner", "finance", "admin", "data_entry"].includes(me.role) ? [{ href: "sales", icon: "point_of_sale" as const, label: t("Sales & Petpooja") }] : []),
    ...(["owner", "finance", "admin"].includes(me.role) ? [{ href: "reports", icon: "bar_chart" as const, label: t("Reports"), sub: t("Food cost, P&L, vendors") }] : []),
    ...(isBoss(me.role) ? [{ href: "admin", icon: "settings" as const, label: t("Set-up"), sub: t("Shops, vendors, items, staff") }] : []),
  ];
  const showFloor = me.role !== "finance" && me.role !== "discrepancy";
  return (
    <main className="page">
      <p className="hello">{t("Hello", "नमस्ते", "வணக்கம்")}, <strong>{me.full_name.split(" ")[0]}</strong></p>
      {showFloor && <Tiles tiles={floor} />}
      {office.length > 0 && <><h2 className="tiles-head">{t("Office")}</h2><Tiles tiles={office} /></>}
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
