// The accountant's place: what to pay, which paper bills are in hand, payments waiting for approval, the payment ledger,
// vendor statements checked against our books, and the month's files to download.
import { useState } from "react";
import { useMasters } from "../data";
import { addDays, businessDate, csv, day, download, go, isBoss, monthStart, q, rpc, rs, rs0, sb, toPaise, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { HOLD, holdsOf, MODES } from "../pay";
import { REASON } from "../claim";
import { Btn, Chip, Empty, Err, Field, Icon, Loading, NumIn, Page, Section, Select, Sheet, Stat, Table, Tabs, TextIn, toast } from "../ui";

export default function Money({ tab = "dues" }: { tab?: string }) {
  const t = useT();
  const { data: n, reload } = useLoad(async () => {
    const [paper, ask] = await Promise.all([
      sb.from("purchase_bills").select("id", { count: "exact", head: true }).is("paper_at", null).is("deleted_at", null).in("status", ["received", "confirmed"]),
      sb.from("payment_requests").select("id", { count: "exact", head: true }).in("status", ["waiting", "approved"])]);
    return { paper: paper.count ?? 0, ask: ask.count ?? 0 };
  }, [tab]);
  return (
    <Page title={t("Payments")} back="">
      <Tabs value={tab} onChange={(x) => go(`money/${x}`)} tabs={[{ id: "dues", label: t("To pay") }, { id: "paper", label: t("Paper bills"), badge: n?.paper || undefined }, { id: "approvals", label: t("Approvals"), badge: n?.ask || undefined },
        { id: "payments", label: t("Payment ledger") }, { id: "statements", label: t("Statements") }, { id: "files", label: t("Downloads") }]} />
      {tab === "dues" && <Dues />}
      {tab === "paper" && <Paper onChange={reload} />}
      {tab === "approvals" && <Approvals onChange={reload} />}
      {tab === "payments" && <Payments />}
      {tab === "statements" && <Statements />}
      {tab === "files" && <Files />}
    </Page>
  );
}

const rupees = (v: unknown) => Number(v ?? 0) / 100;

function Dues() {
  const t = useT();
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("vendor_dues").select("*").order("overdue_p", { ascending: false, nullsFirst: false })), []);
  useLive(["payments", "claims", "receipts"], reload);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const rows = data.filter((r) => Number(r.billed_p) > 0 || Number(r.paid_p) > 0);
  const sum = (k: string, l = rows) => l.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const cycles = [...new Set(rows.map((r) => r.cycle || "no cycle set"))];
  return (
    <>
      <div className="stats">
        <Stat label={t("We owe, claims taken off")} value={rs0(sum("net_due_p"))} />
        <Stat label={t("Overdue")} value={rs0(sum("overdue_p"))} tone={sum("overdue_p") > 0 ? "bad" : "ok"} />
        <Stat label={t("Due in 7 days")} value={rs0(sum("due_7d_p"))} />
        <Stat label={t("Held")} value={rs0(sum("held_p"))} tone={sum("held_p") > 0 ? "wait" : undefined} sub={t("paper bill or delivery note missing")} />
      </div>
      {!rows.length && <Empty>{t("Nothing owed yet. A bill counts once its delivery is signed.")}</Empty>}
      {cycles.map((c) => {
        const l = rows.filter((r) => (r.cycle || "no cycle set") === c);
        return (
          <Section key={c} title={t(`Paid ${c}`.replace("Paid no cycle set", "No payment cycle set"))} right={<strong>{rs0(sum("net_due_p", l))}</strong>}>
            <Table rows={l} onRow={(r) => go(`ledger/${r.vendor_id}`)} cols={[
              { k: "name", p: "title", h: t("Vendor"), f: (v, r) => <>{String(v)}{Number(r.no_paper_n) > 0 && <> <Chip tone="wait">{r.no_paper_n} {t("paper missing")}</Chip></>}</> },
              { k: "net_due_p", p: "amount", h: t("To pay"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> },
              { k: "overdue_p", h: t("Overdue"), cls: "n", f: (v) => (Number(v) > 0 ? <span className="bad">{rs0(v)}</span> : "—") },
              { k: "open_claims_p", h: t("Claims off"), cls: "n", f: (v) => (Number(v) ? `−${rs0(v)}` : "—") },
              { k: "held_p", h: t("Held"), cls: "n", f: (v) => (Number(v) ? rs0(v) : "—") },
              { k: "next_due", h: t("Next due"), f: (v) => day(v) },
            ]} />
          </Section>
        );
      })}
      <p className="muted small">{t("Tap a vendor for the ledger and to pay. Bills from before the app (Sep–Nov) do not count here: give each vendor an opening balance in the ledger.")}</p>
    </>
  );
}

/** Which paper bills the accountant has in hand. */
function Paper({ onChange }: { onChange: () => void }) {
  const t = useT();
  const m = useMasters();
  const [show, setShow] = useState("missing");
  const [find, setFind] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useLoad(() => {
    const x = sb.from("bill_recon").select("bill_id, vendor_id, vendor_text, location_id, bill_no, bill_date, created_at, total_p, status, received, paid, paper_at, paper_note, review").in("status", ["received", "confirmed", "draft"]);
    return q<Row[]>((show === "missing" ? x.is("paper_at", null) : x.not("paper_at", "is", null)).order("created_at", { ascending: show === "missing" }).limit(500));
  }, [show]);
  useLive(["purchase_bills"], reload);
  const name = (r: Row) => m.byId.get(r.vendor_id)?.name ?? r.vendor_text ?? t("Unknown vendor");
  const k = find.trim().toLowerCase();
  const rows = (data ?? []).filter((r) => !k || `${name(r)} ${r.bill_no ?? ""} ${m.byId.get(r.location_id)?.name ?? ""}`.toLowerCase().includes(k));
  const run = async (got: boolean, ids: string[]) => {
    const why = got ? file : prompt(t("The paper bill is not here after all? Say why."));
    if (!got && !why) return;
    setBusy(true);
    try { const n = await rpc<number>("set_paper", { p_bills: ids, p_got: got, p_note: why || null }); toast(`${n} ${got ? t("paper bill(s) received") : t("changed")}`); setSel([]); reload(); onChange(); }
    catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="muted">{t("Every bill has its photo here. Tick a bill when the paper is in your hand. Until then it cannot be paid without an approval.")}</p>
      <div className="seg wide" role="radiogroup" aria-label={t("Show")}>
        {[["missing", t("Not received")], ["have", t("Received")]].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={show === v} className={show === v ? "on" : ""} onClick={() => { setShow(v); setSel([]); }}>{l}</button>)}
      </div>
      <TextIn type="search" value={find} onValue={setFind} placeholder={t("Vendor, bill no. or shop")} aria-label={t("Find")} />
      <Err error={error} />
      {!data ? <Loading /> : !rows.length ? <Empty>{show === "missing" ? t("No paper bills are missing.") : t("None yet.")}</Empty> : (
        <ul className="plain paper">{rows.map((r) => (
          <li key={r.bill_id} className={sel.includes(r.bill_id) ? "on" : ""}>
            {show === "missing"
              ? <label className="tick"><input type="checkbox" checked={sel.includes(r.bill_id)} aria-label={`${name(r)} ${r.bill_no ?? ""}`} onChange={() => setSel(sel.includes(r.bill_id) ? sel.filter((x) => x !== r.bill_id) : [...sel, r.bill_id])} /></label>
              : <span className="tick"><Icon name="check_circle" className="ok" /></span>}
            <a href={`#/bill/${r.bill_id}`}><span className="bill-card-top"><strong>{name(r)}</strong><span className="amt">{rs0(r.total_p)}</span></span>
              <span className="muted small">{t("Bill")} {r.bill_no ?? "—"} · {day(r.bill_date)} · {m.byId.get(r.location_id)?.name ?? "—"}{r.paid ? ` · ${t("paid")}` : ""}{r.paper_at ? ` · ${t("filed")} ${day(r.paper_at)}${r.paper_note ? ` (${r.paper_note})` : ""}` : ""}</span></a>
            {show === "have" && <button type="button" className="link" disabled={busy} onClick={() => run(false, [r.bill_id])}>{t("Undo")}</button>}
          </li>))}</ul>
      )}
      {sel.length > 0 && (
        <div className="row-btns sticky">
          <TextIn value={file} onValue={setFile} placeholder={t("File or folder (optional)")} aria-label={t("File or folder")} />
          <Btn kind="primary" disabled={busy} onClick={() => run(true, sel)}>{t("Paper received")} ({sel.length})</Btn>
        </div>
      )}
    </>
  );
}

const ASK: Record<string, [string, "wait" | "ok" | "bad" | "none"]> = { waiting: ["Waiting for approval", "wait"], approved: ["Approved, not paid yet", "ok"], refused: ["Refused", "bad"], paid: ["Paid", "ok"], cancelled: ["Cancelled", "none"] };

function Approvals({ onChange }: { onChange: () => void }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const [act, setAct] = useState<{ r: Row; what: "approve" | "refuse" | "pay" } | null>(null);
  const { data, error, reload } = useLoad(async () => {
    const [req, pos, people] = await Promise.all([
      q<Row[]>(sb.from("payment_requests").select("*").order("created_at", { ascending: false }).limit(100)),
      isBoss(me.role) ? q<Row[]>(sb.from("purchase_orders").select("id, po_no, vendor_id, location_id, total_p, created_at").eq("status", "waiting").order("created_at")) : [],
      q<Row[]>(sb.from("profiles").select("id, full_name"))]);
    const ids = [...new Set(req.filter((r) => ["waiting", "approved"].includes(r.status)).flatMap((r) => r.bill_ids as string[]))];
    const bills = ids.length ? await q<Row[]>(sb.from("bill_recon").select("bill_id, bill_no, bill_date, due_p, paper_at, review").in("bill_id", ids)) : [];
    return { req, pos, who: new Map(people.map((p) => [p.id, p.full_name as string])), bills: new Map(bills.map((b) => [b.bill_id, b])) };
  }, []);
  const done = () => { setAct(null); reload(); onChange(); };
  useLive(["payment_requests", "purchase_orders"], reload);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const open = data.req.filter((r) => ["waiting", "approved"].includes(r.status)), closed = data.req.filter((r) => !["waiting", "approved"].includes(r.status)).slice(0, 20);
  const cancel = async (r: Row) => { try { await rpc("cancel_payment_request", { p_request: r.id }); toast(t("Cancelled")); done(); } catch (e) { toast((e as Error).message, "bad"); } };
  return (
    <>
      {!open.length && !data.pos.length && <Empty>{t("Nothing is waiting for approval.")}</Empty>}
      <ul className="cards">{open.map((r) => {
        const bills = (r.bill_ids as string[]).map((b) => data.bills.get(b)).filter(Boolean) as Row[];
        const cleared = r.status === "waiting" && bills.length > 0 && bills.every((b) => !holdsOf(b).length) && !r.reasons.includes("OVER_LIMIT") && !r.reasons.includes("ON_ACCOUNT");
        const mine = me.role === "owner" || (isBoss(me.role) && !r.reasons.includes("OVER_LIMIT"));
        return (
          <li key={r.id} className="card">
            <span className="bill-card-top"><strong>{m.byId.get(r.vendor_id)?.name}</strong><span className="amt">{rs(r.amount_p)}</span></span>
            <span className="muted small">{t("Asked by")} {data.who.get(r.created_by) ?? "—"} · {when(r.created_at)}</span>
            <span className="flagchips"><Chip tone={ASK[r.status][1]}>{t(ASK[r.status][0])}</Chip>{(r.reasons as string[]).map((x) => <Chip key={x} tone="bad">{t(HOLD[x] ?? x)}</Chip>)}</span>
            {bills.length > 0 && <ul className="plain small">{bills.map((b) => <li key={b.bill_id}><a href={`#/bill/${b.bill_id}`}>{t("Bill")} {b.bill_no ?? "—"} · {day(b.bill_date)} · {rs(b.due_p)}</a></li>)}</ul>}
            {r.decide_note && <span className="small">“{r.decide_note}” · {data.who.get(r.decided_by)}</span>}
            {cleared && <span className="small ok">{t("The papers have come since: it can be paid without an approval.")}</span>}
            <div className="issue-btns">
              {r.status === "waiting" && !cleared && mine && <><Btn onClick={() => setAct({ r, what: "refuse" })}>{t("Refuse")}</Btn><Btn kind="" onClick={() => setAct({ r, what: "approve" })}>{t("Approve")}</Btn></>}
              {(r.status === "approved" || cleared) && <Btn kind="" onClick={() => setAct({ r, what: "pay" })}>{t("Paid: enter it")}</Btn>}
              <Btn kind="ghost" onClick={() => cancel(r)}>{t("Cancel")}</Btn>
            </div>
          </li>);
      })}
      {data.pos.map((p) => <li key={p.id}><a href={`#/po/${p.id}`} className="card link"><span className="bill-card-top"><strong>{t("Order")} {p.po_no} · {m.byId.get(p.vendor_id)?.name}</strong><span className="amt">{rs0(p.total_p)}</span></span>
        <span className="muted small">{t("for")} {m.byId.get(p.location_id)?.name} · {when(p.created_at)}</span><span><Chip tone="wait">{t("Waiting for approval")}</Chip></span></a></li>)}
      </ul>
      {closed.length > 0 && <Section title={t("Decided")}><Table rows={closed} cols={[
        { k: "created_at", p: "bare", h: t("Asked"), f: (v) => day(v) }, { k: "vendor_id", p: "title", h: t("Vendor"), f: (v) => m.byId.get(String(v))?.name }, { k: "amount_p", p: "amount", h: t("Amount"), cls: "n", f: (v) => rs(v) },
        { k: "status", p: "chip", h: "", f: (v) => <Chip tone={ASK[String(v)]?.[1]}>{t(ASK[String(v)]?.[0] ?? String(v))}</Chip> }, { k: "decided_by", h: t("By"), f: (v) => data.who.get(String(v)) ?? "—" }, { k: "decide_note", h: t("Reason") }]} /></Section>}
      {act && <Decide {...act} onClose={() => setAct(null)} onDone={done} />}
    </>
  );
}

function Decide({ r, what, onClose, onDone }: { r: Row; what: "approve" | "refuse" | "pay"; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [note, setNote] = useState("");
  const [on, setOn] = useState(businessDate());
  const [mode, setMode] = useState(r.mode);
  const [ref, setRef] = useState(r.reference ?? "");
  const [error, setError] = useState("");
  const needs = what === "refuse" || (what === "approve" && (r.reasons as string[]).some((x) => x !== "OVER_LIMIT"));
  const save = async () => {
    try {
      if (what === "pay") await rpc("pay_request", { p_request: r.id, p_on: on, p_mode: mode, p_ref: ref || null });
      else await rpc("decide_payment", { p_request: r.id, p_approve: what === "approve", p_note: note || null });
      toast(what === "pay" ? t("Payment recorded") : what === "approve" ? t("Approved") : t("Refused")); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={what === "pay" ? t("Enter the payment") : what === "approve" ? t("Approve this payment") : t("Refuse this payment")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={needs && !note.trim()} onClick={save}>{what === "pay" ? t("Record payment") : what === "approve" ? t("Approve") : t("Refuse")}</Btn>}>
      <p className="big-num">{rs(r.amount_p)}</p>
      {what === "pay" ? <>
        <Field label={t("Date")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label={t("How")}><Select value={mode} onChange={setMode} options={MODES} /></Field>
        <Field label={t("Reference (UTR, cheque no)")}><TextIn value={ref} onValue={setRef} /></Field>
      </> : <>
        <ul className="bullets">{(r.reasons as string[]).map((x) => <li key={x}>{t(HOLD[x] ?? x)}</li>)}</ul>
        <Field label={needs ? t("Why (needed)") : t("Note")}><TextIn value={note} onValue={setNote} autoFocus /></Field>
      </>}
      <Err error={error} />
    </Sheet>
  );
}

function useMonth(): [string, string, React.ReactNode] {
  const t = useT();
  const [mth, setM] = useState(businessDate().slice(0, 7));
  const from = `${mth}-01`, to = addDays(monthStart(addDays(from, 35)), -1);
  return [from, to, <input key="m" type="month" value={mth} onChange={(e) => e.target.value && setM(e.target.value)} aria-label={t("Month")} />];
}
const payCols = (m: ReturnType<typeof useMasters>): [string, string, ((v: unknown, r: Row) => unknown)?][] => [["paid_on", "Date"], ["vendor_id", "Vendor", (v) => m.byId.get(String(v))?.name ?? ""], ["amount_p", "Amount ₹", rupees], ["mode", "How"], ["reference", "Reference"],
  ["bill_nos", "Bills"], ["claims_n", "Claims taken off"], ["authorised_note", "Authorised because"], ["note", "Note"]];

async function loadPayments(from: string, to: string) {
  const rows = await q<Row[]>(sb.from("payments").select("*, payment_bills(amount_p, purchase_bills(bill_no))").is("deleted_at", null).gte("paid_on", from).lte("paid_on", to).order("paid_on", { ascending: false }).order("created_at", { ascending: false }).limit(2000));
  return rows.map((r) => ({ ...r, bill_nos: (r.payment_bills as Row[]).map((b) => b.purchase_bills?.bill_no ?? "—").join(" "), claims_n: r.claim_ids.length }) as Row);
}

function Payments() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const [from, to, picker] = useMonth();
  const { data, error, reload } = useLoad(() => loadPayments(from, to), [from, to]);
  useLive(["payments"], reload);
  const remove = async (r: Row) => {
    const why = prompt(`${t("Remove this payment of")} ${rs(r.amount_p)}? ${t("Its bills become due again. Say why.")}`);
    if (!why) return;
    try { await rpc("remove_payment", { p_payment: r.id, p_reason: why }); toast(t("Removed")); reload(); } catch (e) { toast((e as Error).message, "bad"); }
  };
  const total = (data ?? []).reduce((s, r) => s + Number(r.amount_p), 0);
  return (
    <>
      <div className="filters">{picker}<Btn small disabled={!data?.length} onClick={() => download(`payments-${from.slice(0, 7)}.csv`, csv(data ?? [], payCols(m)))}><Icon name="download" size={20} /> CSV</Btn></div>
      <Err error={error} />
      {!data ? <Loading /> : <>
        {data.length > 0 && <p>{data.length} {data.length === 1 ? t("payment") : t("payments")} · <strong>{rs0(total)}</strong></p>}
        {!data.length ? <Empty>{t("No payments this month.")}</Empty> : <ul className="ledger">{data.map((r) => (
          <li key={r.id}><div className="ledger-row"><span className="ledger-when">{day(r.paid_on)}</span>
            <span className="ledger-what"><a href={`#/ledger/${r.vendor_id}`}><strong>{m.byId.get(r.vendor_id)?.name}</strong></a> <span className="muted small">{String(r.mode).toUpperCase()} {r.reference ?? ""}{r.bill_nos ? ` · ${t("bills")} ${r.bill_nos}` : ` · ${t("on account")}`}{r.claims_n ? ` · ${r.claims_n} ${t("claim(s) taken off")}` : ""}</span>
              {r.authorised_note && <span className="small"><Chip tone="wait">{t("Authorised")}</Chip> {r.authorised_note}</span>}</span>
            <span className="ledger-amt">{rs(r.amount_p)}</span></div>
            {isBoss(me.role) && <button type="button" className="link small" onClick={() => remove(r)}>{t("Remove")}</button>}</li>))}</ul>}
      </>}
    </>
  );
}

function Files() {
  const t = useT();
  const m = useMasters();
  const [from, to, picker] = useMonth();
  const [busy, setBusy] = useState("");
  const mth = from.slice(0, 7);
  const nm = (v: unknown) => m.byId.get(String(v))?.name ?? "";
  const get = async (what: string) => {
    setBusy(what);
    try {
      if (what === "bills") {
        const rows = await q<Row[]>(sb.from("bill_recon").select("*").gte("bill_date", from).lte("bill_date", to).order("bill_date").limit(5000));
        download(`bills-${mth}.csv`, csv(rows, [["bill_date", "Bill date"], ["vendor_id", "Vendor", (v, r) => nm(v) || r.vendor_text], ["bill_no", "Bill no"], ["location_id", "Place", nm], ["total_p", "Total ₹", rupees], ["paid_p", "Paid ₹", rupees], ["due_p", "Due ₹", rupees], ["due_date", "Due on"],
          ["received", "Delivery signed", (v) => (v ? "yes" : "no")], ["note_no", "Delivery note"], ["paper_at", "Paper received", (v) => String(v ?? "").slice(0, 10)], ["paper_note", "File"], ["stage", "Stage"]]));
      } else if (what === "payments") download(`payments-${mth}.csv`, csv(await loadPayments(from, to), payCols(m)));
      else if (what === "claims") {
        const rows = await q<Row[]>(sb.from("claims").select("*").gte("raised_at", `${from}T00:00:00+05:30`).lt("raised_at", `${addDays(to, 1)}T00:00:00+05:30`).order("raised_at").limit(5000));
        download(`claims-${mth}.csv`, csv(rows, [["raised_at", "Raised", (v) => String(v).slice(0, 10)], ["against", "Against"], ["vendor_id", "Vendor", nm], ["location_id", "Place", nm], ["item_id", "Item", nm], ["qty_short", "Qty"], ["value_p", "Value ₹", rupees], ["reason", "Reason", (v) => REASON[String(v)]?.[0] ?? v], ["status", "Status"], ["credit_note_ref", "Credit note"], ["note", "Note"]]));
      } else {
        const rows = await q<Row[]>(sb.from("vendor_dues").select("*").order("name"));
        download(`vendor-dues-${businessDate()}.csv`, csv(rows, [["name", "Vendor"], ["cycle", "Cycle"], ["billed_p", "Billed ₹", rupees], ["paid_p", "Paid ₹", rupees], ["open_claims_p", "Open claims ₹", rupees], ["net_due_p", "Net due ₹", rupees], ["overdue_p", "Overdue ₹", rupees], ["held_p", "Held ₹", rupees], ["next_due", "Next due"]]));
      }
    } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(""); }
  };
  return (
    <>
      <Field label={t("Month")}>{picker}</Field>
      <ul className="list">{[["bills", t("Bills")], ["payments", t("Payments")], ["claims", t("Claims")], ["dues", t("What we owe today, by vendor")]].map(([k, l]) => (
        <li key={k}><span>{l}</span><Btn small disabled={!!busy} onClick={() => get(k)}><Icon name="download" size={20} /> {busy === k ? "…" : "CSV"}</Btn></li>))}</ul>
      <p className="muted small">{t("Opens in Excel or Google Sheets.")}</p>
    </>
  );
}

function Statements() {
  const t = useT();
  const m = useMasters();
  const [add, setAdd] = useState(false);
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("statement_check").select("*").order("as_of", { ascending: false })), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <p className="muted">{t("A vendor's closing balance (from their statement or printed on a bill) next to what our books say on the same day.")}</p>
      <Btn small onClick={() => setAdd(true)}><Icon name="add" size={20} /> {t("Add statement")}</Btn>
      <Table rows={data} empty={t("No statements yet.")} cols={[
        { k: "as_of", p: "bare", h: t("As of"), f: (v) => day(v) }, { k: "vendor", p: "title", h: t("Vendor") }, { k: "account", p: "bare", h: t("Account") },
        { k: "stated_p", h: t("They say"), cls: "n", f: (v) => rs0(v) }, { k: "ours_p", h: t("We say"), cls: "n", f: (v) => rs0(v) },
        { k: "diff", p: "amount", h: t("Difference"), cls: "n", f: (_v, r) => { const d = Number(r.stated_p) - Number(r.ours_p); return <span className={Math.abs(d) > 10000 ? "bad" : ""}>{rs0(d)}</span>; } },
        { k: "source", h: t("Source") },
      ]} />
      {add && <AddStatement vendors={m.vendors} onClose={() => setAdd(false)} onDone={() => { setAdd(false); reload(); }} />}
    </>
  );
}

function AddStatement({ vendors, onClose, onDone }: { vendors: Row[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [v, setV] = useState("");
  const [account, setAccount] = useState("");
  const [asOf, setAsOf] = useState(businessDate());
  const [amt, setAmt] = useState("");
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    try { await rpc("add_statement", { p_vendor: v, p_account: account || null, p_as_of: asOf, p_closing_p: toPaise(amt), p_source: src || null }); toast(t("Saved")); onDone(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={t("Vendor statement")} onClose={onClose} footer={<Btn kind="primary" className="block" disabled={!v || amt === ""} onClick={save}>{t("Save")}</Btn>}>
      <Field label={t("Vendor")}><Select value={v} onChange={setV} placeholder="—" options={vendors.map((x) => ({ value: x.id, label: x.name }))} /></Field>
      <Field label={t("Account (if they keep several)")}><TextIn value={account} onValue={setAccount} /></Field>
      <Field label={t("As of")}><input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></Field>
      <Field label={t("Closing balance ₹")}><NumIn value={amt} onChange={setAmt} /></Field>
      <Field label={t("Source")}><TextIn value={src} placeholder={t("statement PDF, bill 1234…")} onValue={setSrc} /></Field>
      <Err error={error} />
    </Sheet>
  );
}
