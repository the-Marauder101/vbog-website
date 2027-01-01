// Sales: Petpooja live connection per shop, the raw inbox and replay, and CSV upload when a brand gives no live access.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, csvRows, day, go, isBoss, parseCsv, q, rpc, rs, rs0, sb, SUPABASE_URL, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { readBills, readDayReport, readPayReport, readXlsx, type BillPay, type DayLine, type PayDay } from "../petpooja";
import { Btn, Chip, Err, Field, KV, Loading, Page, Section, Select, Stat, Table, Tabs, TextIn, toast } from "../ui";

export default function Sales({ tab = "petpooja" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Sales & Petpooja")} back="">
      <Tabs value={tab} onChange={(x) => go(`sales/${x}`)} tabs={[{ id: "petpooja", label: t("Petpooja link") }, { id: "orders", label: t("Orders") }, { id: "inbox", label: t("Inbox") }, { id: "upload", label: t("Upload") }]} />
      {tab === "petpooja" && <Links />}
      {tab === "orders" && <Orders />}
      {tab === "inbox" && <Inbox />}
      {tab === "upload" && <DayUpload />}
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
          <li>{t("Until a brand agrees, upload the day's report with all outlets (Upload tab). Everything downstream works the same.")}</li>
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

const nkey = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+/g, " ").trim();   // as norm() in the database
const SPLIT = "split", OUT = "out";

type Rep = { timed: boolean; partial: boolean; cancelled: number; odd: number; days: { date: string; lines: DayLine[]; pay?: BillPay[] }[] };

/** One file, every outlet: a month of bills, or one day's item report. An outlet is one shop, or a shared till whose categories belong to several shops. */
function DayUpload() {
  const t = useT();
  const m = useMasters();
  const saved = useLoad(() => q<Row[]>(sb.from("petpooja_split").select("outlet, category, location_id")), []);
  const [rep, setRep] = useState<Rep | null>(null);
  const [pay, setPay] = useState<PayDay[] | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const was = new Map((saved.data ?? []).map((r) => [`${r.outlet}|${r.category}`, (r.location_id as string | null) ?? OUT]));
  const isSplit = (o: string) => (saved.data ?? []).some((r) => r.outlet === nkey(o) && r.category !== "");
  const whole = (o: string) => picks[`${nkey(o)}|`] ?? was.get(`${nkey(o)}|`) ?? (isSplit(o) ? SPLIT : "");
  const cat = (o: string, c: string) => picks[`${nkey(o)}|${nkey(c)}`] ?? was.get(`${nkey(o)}|${nkey(c)}`) ?? "";
  const pick = (o: string, c: string, v: string) => setPicks((x) => ({ ...x, [`${nkey(o)}|${nkey(c)}`]: v }));
  const shops = [...m.locations.filter((l) => l.type === "shop" && l.active).map((l) => ({ value: l.id as string, label: l.name as string })), { value: OUT, label: t("Leave out") }];
  const read = async (f: File) => {
    setError(""); setRep(null); setPay(null);
    try {
      const rows = /\.csv$/i.test(f.name) ? csvRows(await f.text()) : await readXlsx(await f.arrayBuffer());
      const p = readPayReport(rows);
      if (p) { setPay(p); return; }
      const b = readBills(rows);
      if (b) { setRep({ ...b, timed: true }); return; }
      const r = readDayReport(rows);
      if (r.from !== r.to) throw new Error(t("This file covers several days added together. Export one day at a time, so each day gets its own sales"));
      setRep({ timed: r.timed, partial: false, cancelled: 0, odd: 0, days: [{ date: r.from, lines: r.lines }] });
    } catch (e) { setError((e as Error).message); }
  };
  const lines = useMemo(() => (rep?.days ?? []).flatMap((d) => d.lines), [rep]);
  const from = rep?.days[0].date ?? "", to = rep?.days[rep.days.length - 1].date ?? "", dates = from === to ? day(from) : `${day(from)} – ${day(to)}`;
  const goes = (l: DayLine) => (whole(l.outlet) === SPLIT ? cat(l.outlet, l.category) : whole(l.outlet));
  const add = (ls: DayLine[]) => ls.reduce((n, l) => n + l.total, 0) * 100;
  const outlets = [...new Set(lines.map((l) => l.outlet))];
  const open = lines.filter((l) => !goes(l)).length;
  const sums = shops.map((x) => ({ ...x, p: add(lines.filter((l) => goes(l) === x.value)) })).filter((x) => x.p);
  const send = async () => {
    if (!rep) return;
    setBusy(true); setError("");
    const loc = (v: string) => (v === OUT ? null : v);
    const split = outlets.flatMap((o) => (whole(o) === SPLIT
      ? [...new Set(lines.filter((l) => l.outlet === o).map((l) => l.category))].map((c) => ({ outlet: o, category: c, location_id: loc(cat(o, c)) }))
      : [{ outlet: o, category: "", location_id: loc(whole(o)) }]));
    try {
      const shopsSaved = new Set<string>();
      for (const [i, d] of rep.days.entries()) {   // day by day: each is saved whole, and sending the file again is safe
        if (rep.days.length > 1) setStep(`${t("Saving")} ${day(d.date)} (${i + 1}/${rep.days.length})`);
        const at = { p_date: d.date, p_rows: d.lines, p_split: i ? [] : split };
        const r = await (d.pay ? rpc<Row>("import_petpooja_bills", { ...at, p_pay: d.pay }) : rpc<Row>("import_petpooja_day", at)).catch((e: Error) => { throw new Error(`${day(d.date)}: ${e.message}`); });
        (r.shops as Row[]).forEach((x) => shopsSaved.add(x.location_id as string));
      }
      toast(`${dates}: ${shopsSaved.size} ${t("shops saved")}`); setRep(null); setPicks({}); saved.reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); setStep(""); }
  };
  const sendPay = async () => {
    if (!pay) return;
    setBusy(true); setError("");
    try {
      const news = [...new Set(pay.map((x) => x.outlet))].filter((o) => !was.has(`${nkey(o)}|`) && !isSplit(o));
      const r = await rpc<Row>("import_petpooja_payments", { p_rows: pay, p_split: news.map((o) => ({ outlet: o, location_id: whole(o) === OUT ? null : whole(o) })) });
      toast(`${r.days} ${t("days of payments saved")}`); setPay(null); setPicks({}); saved.reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="muted">{t("In Petpooja, export the Order Summary Item Report for all outlets, from yesterday to today. A whole month in one file works too. The same day again replaces, it does not add.")}</p>
      <p className="muted small">{t("Customer names, phone numbers and addresses in the file are not sent to the app.")}</p>
      <Field label={t("Petpooja report")}><input type="file" accept=".xlsx,.csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) read(f); }} /></Field>
      <Err error={error || saved.error} />
      {rep && saved.data && (
        <>
          <div className="stats"><Stat label={dates} value={rs0(add(lines))} sub={`${outlets.length} ${t("outlets")} · ${rep.days.length > 1 ? `${rep.days.length} ${t("days, tax included")}` : `${lines.length} ${t("items, tax included")}`}`} /></div>
          {to >= businessDate() && <p className="hint-box warn">{t("This day is not over. You can save it now, but upload it again tomorrow for the full sales.")}</p>}
          {rep.partial && to < businessDate() && <p className="hint-box">{t("The file ends at midnight, so the last night misses its sales after midnight:")} {day(to)}. {t("The next file, if it starts on that day, completes it.")}</p>}
          {rep.odd > 0 && <p className="hint-box warn">{rep.odd} {t("bills do not add up to their dishes. Their money is right; check that the export is complete.")}</p>}
          {!rep.timed && <p className="hint-box">{t("This file runs from midnight to midnight, so sales after midnight land on the next day. “With Time”, 5 am to 5 am, matches the stock and cash counts.")}</p>}
          {outlets.map((o) => {
            const mine = lines.filter((l) => l.outlet === o), paid = rep.days.flatMap((d) => d.pay ?? []).filter((x) => x.outlet === o), cats = [...new Set(mine.map((l) => l.category))];
            return (
              <Section key={o} title={o} right={<strong className="n">{rs0(add(mine))}</strong>}>
                <Select label={`${o}: ${t("which shop")}`} value={whole(o)} onChange={(v) => pick(o, "", v)} placeholder={t("Which shop is this?")} options={[...shops, { value: SPLIT, label: t("Several shops share this till") }]} />
                {whole(o) === SPLIT && (
                  <ul className="rows tillcats">{cats.map((c) => {
                    const own = mine.filter((l) => l.category === c), names = [...new Set(own.map((l) => l.item))];
                    return (
                      <li key={c} className="rec">
                        <div className="rec-top"><strong className="rec-open">{c || "—"}</strong><span className="rec-amount">{rs0(add(own))}</span></div>
                        <p className="rec-facts">{names.slice(0, 3).join(", ")}{names.length > 3 ? ` +${names.length - 3}` : ""}</p>
                        <Select label={`${o} › ${c}`} value={cat(o, c)} onChange={(v) => pick(o, c, v)} placeholder={t("Which shop sells this?")} options={shops} />
                      </li>);
                  })}</ul>)}
                {paid.length > 0 && whole(o) !== OUT && <PaidHow pay={paid} />}
              </Section>);
          })}
          {sums.length > 0 && <Section title={t("What will be saved")}><KV rows={sums.map((x): [string, string, string?] => [x.label, rs0(x.p), x.value === OUT ? "muted" : undefined])} /></Section>}
          <Btn kind="primary" className="block" disabled={busy || open > 0} onClick={send}>{open ? `${t("Pick a shop for the rest")} (${new Set(lines.filter((l) => !goes(l)).map((l) => `${l.outlet}|${whole(l.outlet) === SPLIT ? l.category : ""}`)).size})` : step || `${t("Save sales for")} ${dates}`}</Btn>
        </>
      )}
      {pay && saved.data && <PayPreview pay={pay} shops={shops} whole={whole} split={isSplit} seen={(o) => was.has(`${nkey(o)}|`)} pick={(o, v) => pick(o, "", v)} busy={busy} onSave={sendPay} />}
      <details className="history"><summary>{t("If you have another Petpooja report")}</summary>
        <ul className="plain">
          <li><strong>{t("Only what was sold, one day")}</strong>: {t("Outlet-Item Wise Report (Row) With Time, from 5 am to 5 am the next day.")}</li>
          <li><strong>{t("Only cash, card and UPI")}</strong>: {t("All Restaurant Report: Day Wise, as many days as you like.")}</li>
        </ul></details>
      <details className="history"><summary>{t("Upload another file for one shop (CSV)")}</summary><Upload /></details>
    </>
  );
}

function PaidHow({ pay }: { pay: Pick<BillPay, "cash" | "card" | "upi" | "online" | "other">[] }) {
  const t = useT();
  const sum = (k: "cash" | "card" | "upi" | "online" | "other") => pay.reduce((n, x) => n + x[k], 0) * 100;
  return <KV rows={([["cash", t("Cash")], ["card", t("Card")], ["upi", "UPI"], ["online", t("Swiggy, Zomato, online")], ["other", t("Paid in parts, due or other")]] as const).filter(([k]) => sum(k)).map(([k, l]): [string, string] => [l, rs0(sum(k))])} />;
}

/** The day-wise report: per outlet, what was paid how. A shared till stays one line, because Petpooja has one cash figure for all its shops. */
function PayPreview({ pay, shops, whole, split, seen, pick, busy, onSave }: { pay: PayDay[]; shops: { value: string; label: string }[]; whole: (o: string) => string; split: (o: string) => boolean;
  seen: (o: string) => boolean; pick: (o: string, v: string) => void; busy: boolean; onSave: () => void }) {
  const t = useT();
  const outlets = [...new Set(pay.map((x) => x.outlet))], days = [...new Set(pay.map((x) => x.date))].sort();
  const keep = outlets.filter((o) => whole(o) !== OUT), open = outlets.filter((o) => !whole(o)).length;
  const sum = (o: string) => pay.filter((x) => x.outlet === o).reduce((n, x) => n + x.total, 0) * 100;
  const all = keep.reduce((n, o) => n + sum(o), 0), n = pay.filter((x) => keep.includes(x.outlet)).length;
  return (
    <>
      <div className="stats"><Stat label={days.length > 1 ? `${day(days[0])} – ${day(days[days.length - 1])}` : day(days[0])} value={rs0(all)} sub={`${keep.length} ${t("outlets")} · ${days.length} ${t("days")}`} /></div>
      {outlets.map((o) => (
        <Section key={o} title={o} right={<strong className="n">{rs0(sum(o))}</strong>}>
          {split(o) ? <p className="muted">{t("Several shops share this till, so its cash is checked against all their counts together.")}</p>
            : seen(o) ? <p className="muted">{whole(o) === OUT ? t("Left out") : shops.find((x) => x.value === whole(o))?.label}</p>
            : <Select label={`${o}: ${t("which shop")}`} value={whole(o)} onChange={(v) => pick(o, v)} placeholder={t("Which shop is this?")} options={shops} />}
          {whole(o) !== OUT && <PaidHow pay={pay.filter((x) => x.outlet === o)} />}
        </Section>))}
      <p className="muted small">{t("Petpooja's days run from midnight to midnight, so one night's cash can differ by what was sold after midnight. Over several days it evens out.")}</p>
      <Btn kind="primary" className="block" disabled={busy || open > 0 || !n} onClick={onSave}>{open ? `${t("Pick a shop for the rest")} (${open})` : `${t("Save payments for")} ${days.length} ${t("days")}`}</Btn>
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
