// M8: what we owe each vendor (less open claims), each vendor's ledger, payments, and vendor statements checked against our books.
import { useState } from "react";
import { useMasters } from "../data";
import { businessDate, csv, day, download, go, q, rpc, rs, rs0, sb, toPaise, useLoad, useT, type Row } from "../lib";
import { STAGE } from "../recon";
import { Btn, Chip, Err, Field, Loading, NumIn, Page, Select, Sheet, Stat, Table, Tabs, TextIn, toast, Icon } from "../ui";

export default function Money({ tab = "dues" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Vendor dues")} back="">
      <Tabs value={tab} onChange={(x) => go(`money/${x}`)} tabs={[{ id: "dues", label: t("Dues") }, { id: "payments", label: t("Payments") }, { id: "statements", label: t("Statements") }]} />
      {tab === "dues" && <Dues />}
      {tab === "payments" && <Payments />}
      {tab === "statements" && <Statements />}
    </Page>
  );
}

function Dues() {
  const t = useT();
  const { data, error } = useLoad(() => q<Row[]>(sb.from("vendor_dues").select("*").order("overdue_p", { ascending: false })), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const sum = (k: string) => data.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  return (
    <>
      <div className="stats">
        <Stat label={t("We owe (net of claims)")} value={rs0(sum("net_due_p"))} />
        <Stat label={t("Overdue")} value={rs0(sum("overdue_p"))} tone={sum("overdue_p") > 0 ? "bad" : "ok"} />
        <Stat label={t("Due in 7 days")} value={rs0(sum("due_7d_p"))} />
        <Stat label={t("Open claims to net off")} value={rs0(sum("open_claims_p"))} tone="wait" />
      </div>
      <p className="row-btns"><Btn small onClick={() => download("vendor-dues.csv", csv(data, [["name", "Vendor"], ["cycle", "Cycle"], ["billed_p", "Billed ₹", (v) => Number(v) / 100], ["paid_p", "Paid ₹", (v) => Number(v) / 100],
        ["open_claims_p", "Open claims ₹", (v) => Number(v) / 100], ["net_due_p", "Net due ₹", (v) => Number(v) / 100], ["overdue_p", "Overdue ₹", (v) => Number(v) / 100], ["next_due", "Next due"]]))}>CSV</Btn></p>
      <Table rows={data.filter((r) => Number(r.billed_p) > 0 || Number(r.paid_p) > 0)} onRow={(r) => go(`ledger/${r.vendor_id}`)} cols={[
        { k: "name", h: t("Vendor") }, { k: "cycle", h: t("Cycle") },
        { k: "balance_p", h: t("Balance"), cls: "n", f: (v) => rs0(v) },
        { k: "open_claims_p", h: t("Claims"), cls: "n", f: (v) => (Number(v) ? <span className="bad">−{rs0(v)}</span> : "—") },
        { k: "net_due_p", h: t("Pay"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> },
        { k: "overdue_p", h: t("Overdue"), cls: "n", f: (v) => (Number(v) > 0 ? <Chip tone="bad">{rs0(v)}</Chip> : "—") },
        { k: "next_due", h: t("Next due"), f: (v) => day(v) },
      ]} />
      <p className="muted small">{t("Tap a vendor for their ledger. A bill counts once the shop has ticked it; bills from before the app (Sep–Nov) do not, so give each vendor an opening balance in their ledger.")}</p>
    </>
  );
}

export function PaySheet({ vendorId, onClose, onDone }: { vendorId: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const { data } = useLoad(async () => ({
    bills: await q<Row[]>(sb.from("bill_totals").select("*").eq("vendor_id", vendorId).in("status", ["received", "confirmed", "history"]).order("bill_date", { ascending: false }).limit(60)),
    claims: await q<Row[]>(sb.from("claims").select("id, value_p, reason, item_id, raised_at").eq("vendor_id", vendorId).in("status", ["open", "sent"])),
    stage: new Map((await q<Row[]>(sb.from("bill_recon").select("bill_id, stage, paid").eq("vendor_id", vendorId))).map((r) => [r.bill_id, r])),
  }), [vendorId]);
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(businessDate());
  const [mode, setMode] = useState("upi");
  const [ref, setRef] = useState("");
  const [bills, setBills] = useState<string[]>([]);
  const [claims, setClaims] = useState<string[]>([]);
  const [error, setError] = useState("");
  const toggle = (list: string[], set: (x: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const billSum = (data?.bills ?? []).filter((b) => bills.includes(b.bill_id)).reduce((s, b) => s + Number(b.total_p), 0);
  const claimSum = (data?.claims ?? []).filter((c) => claims.includes(c.id)).reduce((s, c) => s + Number(c.value_p), 0);
  const save = async () => {
    try {
      await rpc("record_payment", { p_vendor: vendorId, p_amount_p: toPaise(amount), p_on: on, p_mode: mode, p_ref: ref || null, p_bills: bills, p_claims: claims, p_note: null });
      toast(t("Payment recorded")); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={`${t("Pay")} ${m.byId.get(vendorId)?.name ?? ""}`} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={!(Number(amount) > 0)} onClick={save}>{t("Record payment")}</Btn>}>
      {!data ? <Loading /> : (
        <>
          <h3>{t("Bills paid")}</h3>
          <p className="muted small">{t("Reconciled bills are checked and right to pay.")}</p>
          <ul className="plain pay-bills">{data.bills.filter((b) => !data.stage.get(b.bill_id)?.paid).map((b) => { const st = data.stage.get(b.bill_id); return (
            <li key={b.bill_id}><label className="check-row"><input type="checkbox" checked={bills.includes(b.bill_id)} onChange={() => toggle(bills, setBills, b.bill_id)} />
              <span>{day(b.bill_date)} · {b.bill_no ?? "—"} · <strong>{rs(b.total_p)}</strong>{b.due_date ? <span className="muted"> · {t("due")} {day(b.due_date)}</span> : null}</span>
              {st && <Chip tone={STAGE[st.stage]?.tone}>{t(STAGE[st.stage]?.label ?? st.stage)}</Chip>}</label></li>); })}</ul>
          {data.claims.length > 0 && <><h3>{t("Claims to net off")}</h3>
            <ul className="checks">{data.claims.map((c) => <li key={c.id}><label><input type="checkbox" checked={claims.includes(c.id)} onChange={() => toggle(claims, setClaims, c.id)} /> {m.byId.get(c.item_id)?.name} · {c.reason} · −{rs(c.value_p)}</label></li>)}</ul></>}
          <p>{t("Selected")}: {rs(billSum)} − {rs(claimSum)} = <strong>{rs(billSum - claimSum)}</strong> <button type="button" className="link" onClick={() => setAmount(String((billSum - claimSum) / 100))}>{t("use")}</button></p>
          <Field label={t("Amount paid ₹")}><NumIn value={amount} onChange={setAmount} /></Field>
          <Field label={t("Date")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
          <Field label={t("How")}><Select value={mode} onChange={setMode} options={["upi", "bank", "cash", "cheque", "other"].map((x) => ({ value: x, label: x.toUpperCase() }))} /></Field>
          <Field label={t("Reference (UTR, cheque no)")}><TextIn value={ref} onValue={setRef} /></Field>
          <Err error={error} />
        </>
      )}
    </Sheet>
  );
}

function Payments() {
  const t = useT();
  const m = useMasters();
  const { data, error } = useLoad(() => q<Row[]>(sb.from("payments").select("*").is("deleted_at", null).order("paid_on", { ascending: false }).limit(300)), []);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return <Table rows={data} empty={t("No payments recorded yet.")} cols={[
    { k: "paid_on", h: t("Date"), f: (v) => day(v) }, { k: "vendor_id", h: t("Vendor"), f: (v) => m.byId.get(String(v))?.name },
    { k: "amount_p", h: t("Amount"), cls: "n", f: (v) => rs(v) }, { k: "mode", h: t("How") }, { k: "reference", h: t("Ref") },
    { k: "bill_ids", h: t("Bills"), cls: "n", f: (v) => (v as string[]).length }, { k: "claim_ids", h: t("Claims netted"), cls: "n", f: (v) => (v as string[]).length },
  ]} />;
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
        { k: "as_of", h: t("As of"), f: (v) => day(v) }, { k: "vendor", h: t("Vendor") }, { k: "account", h: t("Account") },
        { k: "stated_p", h: t("They say"), cls: "n", f: (v) => rs0(v) }, { k: "ours_p", h: t("We say"), cls: "n", f: (v) => rs0(v) },
        { k: "diff", h: t("Difference"), cls: "n", f: (_v, r) => { const d = Number(r.stated_p) - Number(r.ours_p); return <span className={Math.abs(d) > 10000 ? "bad" : ""}>{rs0(d)}</span>; } },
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
