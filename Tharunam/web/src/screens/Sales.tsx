// Sales: Petpooja live connection per shop, the raw inbox and replay, and CSV upload when a brand gives no live access.
import { useState } from "react";
import { useMasters } from "../data";
import { day, go, isBoss, parseCsv, q, rpc, rs, sb, SUPABASE_URL, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { Btn, Chip, Err, Field, Loading, Page, Select, Table, Tabs, TextIn, toast } from "../ui";

export default function Sales({ tab = "petpooja" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Sales & Petpooja")} back="">
      <Tabs value={tab} onChange={(x) => go(`sales/${x}`)} tabs={[{ id: "petpooja", label: t("Petpooja link") }, { id: "orders", label: t("Orders") }, { id: "inbox", label: t("Inbox") }, { id: "upload", label: t("Upload") }]} />
      {tab === "petpooja" && <Links />}
      {tab === "orders" && <Orders />}
      {tab === "inbox" && <Inbox />}
      {tab === "upload" && <Upload />}
    </Page>
  );
}

const hookUrl = (token: string) => `${SUPABASE_URL || "https://<project>.supabase.co"}/functions/v1/petpooja-webhook?t=${token}`;
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");

function Links() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const shops = m.locations.filter((l) => l.type === "shop" && l.active);
  const { data, reload } = useLoad(() => q<Row[]>(sb.from("sales_orders").select("location_id, ordered_at, source").eq("source", "petpooja_push").order("ordered_at", { ascending: false }).limit(2000)), []);
  useLive(["sales_orders"], reload);
  const last = new Map<string, string>();
  for (const o of data ?? []) if (!last.has(o.location_id)) last.set(o.location_id, o.ordered_at);
  const [restIds, setRestIds] = useState<Record<string, string>>({});
  const saveRest = async (l: Row) => {
    try { await q(sb.from("locations").update({ petpooja_rest_id: (restIds[l.id] ?? "").trim() || null }).eq("id", l.id).select()); toast(t("Saved")); m.reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  const rotate = async (l: Row) => {
    if (!confirm(t("Make a new secret link for this shop? The old link stops working; give Petpooja the new one."))) return;
    try { await q(sb.from("locations").update({ petpooja_token: newToken() }).eq("id", l.id).select()); toast(t("New link made")); m.reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  const copy = (s: string) => { navigator.clipboard?.writeText(s).then(() => toast(t("Copied"))); };
  return (
    <>
      <div className="hint-box">
        <p><strong>{t("How the live link works")}</strong></p>
        <ol>
          <li>{t("Each shop has its own secret link below. Petpooja sends every order (and cancellations) to it the moment it is billed.")}</li>
          <li>{t("The brands own the Petpooja accounts. Ask each brand (or Petpooja support, with the brand's approval) to add this link as the order “push” / third-party webhook for that outlet.")}</li>
          <li>{t("Put the Petpooja restaurant ID next to the shop. Orders that arrive before set-up are kept in the Inbox and can be replayed.")}</li>
          <li>{t("Until a brand agrees, upload the day's item-wise sales report (Upload tab). Everything downstream works the same.")}</li>
        </ol>
      </div>
      <ul className="cards">
        {shops.map((l) => {
          const lt = last.get(l.id);
          const fresh = lt && Date.now() - new Date(lt).getTime() < 6 * 3600e3;
          return (
            <li key={l.id} className="card">
              <div className="shop-top"><strong>{l.name}</strong>{lt ? <Chip tone={fresh ? "ok" : "wait"}>● {t("last order")} {when(lt)}</Chip> : <Chip>{t("nothing received yet")}</Chip>}</div>
              {isBoss(me.role) && (
                <>
                  <div className="copy"><code>{hookUrl(l.petpooja_token)}</code><Btn small onClick={() => copy(hookUrl(l.petpooja_token))}>{t("Copy")}</Btn></div>
                  <div className="filters">
                    <TextIn placeholder={t("Petpooja restaurant ID")} value={restIds[l.id] ?? l.petpooja_rest_id ?? ""} onValue={(v) => setRestIds({ ...restIds, [l.id]: v })} aria-label="restID" />
                    <Btn small onClick={() => saveRest(l)}>{t("Save")}</Btn>
                    <Btn small kind="ghost" onClick={() => rotate(l)}>{t("New secret")}</Btn>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Orders() {
  const t = useT();
  const m = useMasters();
  const [loc, setLoc] = useState("");
  const { data, error, reload } = useLoad(() => {
    let x = sb.from("sales_orders").select("id, location_id, source, external_id, business_date, ordered_at, order_type, order_from, payment_type, gross_p, discount_p, tax_p, total_p, cancelled, sales_lines(name, qty, menu_item_id)")
      .order("ordered_at", { ascending: false, nullsFirst: false }).limit(200);
    if (loc) x = x.eq("location_id", loc);
    return q<Row[]>(x);
  }, [loc]);
  useLive(["sales_orders"], reload);
  return (
    <>
      <div className="filters"><Select value={loc} onChange={setLoc} placeholder={t("All shops")} options={m.locations.filter((l) => l.type === "shop").map((l) => ({ value: l.id, label: l.name }))} label={t("Shop")} /></div>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={data} empty={t("No sales yet.")} cols={[
        { k: "ordered_at", p: "bare", h: t("When"), f: (v, r) => (v ? when(v) : day(r.business_date)) },
        { k: "location_id", p: "title", h: t("Shop"), f: (v) => m.byId.get(String(v))?.name },
        { k: "external_id", h: t("Order") },
        { k: "sales_lines", p: "bare", h: t("Items"), f: (v) => (v as Row[]).map((l) => `${Number(l.qty)}× ${l.name}${l.menu_item_id ? "" : " ?"}`).join(", ") },
        { k: "total_p", p: "amount", h: t("Total"), cls: "n", f: (v, r) => (r.cancelled ? <Chip tone="bad">{t("cancelled")}</Chip> : rs(v)) },
        { k: "source", h: t("From"), f: (v) => (v === "petpooja_push" ? "Petpooja" : String(v)) },
      ]} />}
    </>
  );
}

function Inbox() {
  const t = useT();
  const m = useMasters();
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("petpooja_inbox").select("id, received_at, location_id, rest_id, order_id, status, error").order("id", { ascending: false }).limit(200)), []);
  useLive(["petpooja_inbox"], reload);
  const replay = async () => {
    try { const n = await rpc<number>("replay_petpooja", {}); toast(`${t("Replayed")}: ${n}`); reload(); } catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <p className="muted">{t("Every payload Petpooja sent, exactly as received. Errors usually mean the shop's restaurant ID is not set yet: set it, then Replay.")}</p>
      <Btn small onClick={replay}>{t("Replay last 7 days")}</Btn>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={data} empty={t("Nothing received yet.")} cols={[
        { k: "received_at", p: "bare", h: t("Received"), f: (v) => when(v) }, { k: "location_id", p: "title", h: t("Shop"), f: (v) => (v ? m.byId.get(String(v))?.name : "—") },
        { k: "rest_id", h: "restID" }, { k: "order_id", h: t("Order") },
        { k: "status", p: "chip", h: t("Status"), f: (v, r) => <Chip tone={v === "ingested" ? "ok" : v === "error" ? "bad" : "none"}>{String(v)}{r.error ? `: ${r.error}` : ""}</Chip> },
      ]} />}
    </>
  );
}

function Upload() {
  const t = useT();
  const m = useMasters();
  const [loc, setLoc] = useState("");
  const [kind, setKind] = useState("items");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const read = async (f: File) => {
    setError("");
    const r = parseCsv(await f.text());
    // accept common Petpooja report headers too
    setRows(r.map((x) => ({
      date: x.date ?? x.bill_date ?? x.invoice_date ?? x.order_date ?? "",
      bill_no: x.bill_no ?? x.invoice_no ?? x.order_no ?? x.order_id ?? "",
      item: x.item ?? x.item_name ?? x.name ?? "", item_id: x.item_id ?? x.itemid ?? "",
      qty: x.qty ?? x.quantity ?? "", amount: x.amount ?? x.total ?? x.sub_total ?? x.price ?? "",
      tax: x.tax ?? x.total_tax ?? "", discount: x.discount ?? "",
      gross: x.gross ?? x.gross_sales ?? x.total ?? "", net: x.net ?? x.net_sales ?? "",
    })).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date)));
  };
  const send = async () => {
    setBusy(true); setError("");
    try {
      if (kind === "items") { const r = await rpc<Row>("import_sales", { p_location: loc, p_rows: rows }); toast(`${t("Imported")} ${r.orders} ${t("bills")}`); }
      else { const n = await rpc<number>("import_sales_totals", { p_location: loc, p_rows: rows }); toast(`${t("Imported")} ${n} ${t("days")}`); }
      setRows([]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="muted">{t("CSV with a header row. Dates as YYYY-MM-DD. Uploading the same file again replaces, it does not add.")}</p>
      <Field label={t("Shop")}><Select value={loc} onChange={setLoc} placeholder="—" options={m.locations.filter((l) => l.type === "shop").map((l) => ({ value: l.id, label: l.name }))} /></Field>
      <Field label={t("What is in the file")}><Select value={kind} onChange={setKind} options={[
        { value: "items", label: t("Item-wise sales: date, bill_no, item, item_id, qty, amount, tax, discount") },
        { value: "totals", label: t("Day totals only: date, gross, net, tax") }]} /></Field>
      <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} aria-label={t("CSV file")} />
      {rows.length > 0 && <p>{rows.length} {t("rows read")}, {new Set(rows.map((r) => r.date)).size} {t("days")}.</p>}
      <Err error={error} />
      <Btn kind="primary" className="block" disabled={!loc || !rows.length || busy} onClick={send}>{busy ? "…" : t("Import")}</Btn>
    </>
  );
}
