// Paying a vendor. The database decides what holds a payment (paper bill missing, delivery note flagged, above the limit);
// this shows why in words, and asks for approval or an owner's reason when something does.
import { useState } from "react";
import { useMasters } from "./data";
import { businessDate, day, isBoss, q, rpc, rs, sb, toPaise, useLoad, useMe, useT, type Row } from "./lib";
import { STAGE } from "./recon";
import { REASON } from "./claim";
import { Btn, Chip, Err, Field, Loading, NumIn, Select, Sheet, TextIn, toast } from "./ui";

export const HOLD: Record<string, string> = {
  NO_PAPER: "Paper bill not received", DELIVERY: "Delivery note flagged or sent back",
  ON_ACCOUNT: "More than the bills ticked, while other bills are held", OVER_LIMIT: "Above the approval limit" };
export const MODES = ["upi", "bank", "cash", "cheque", "other"].map((x) => ({ value: x, label: x.toUpperCase() }));
export const holdsOf = (b: Row) => [...(b.paper_at ? [] : ["NO_PAPER"]), ...(["flagged", "denied"].includes(b.review) ? ["DELIVERY"] : [])];

export function PaySheet({ vendorId, onClose, onDone }: { vendorId: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const { data } = useLoad(async () => ({
    bills: await q<Row[]>(sb.from("bill_recon").select("*").eq("vendor_id", vendorId).eq("received", true).eq("paid", false).order("bill_date").limit(200)),
    claims: await q<Row[]>(sb.from("claims").select("id, value_p, reason, item_id, raised_at").eq("vendor_id", vendorId).eq("against", "vendor").in("status", ["open", "sent"])),
  }), [vendorId]);
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(businessDate());
  const [mode, setMode] = useState("upi");
  const [ref, setRef] = useState("");
  const [why, setWhy] = useState("");
  const [bills, setBills] = useState<string[]>([]);
  const [claims, setClaims] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sum = (b: string[], c: string[]) => (data?.bills ?? []).filter((x) => b.includes(x.bill_id)).reduce((s, x) => s + Number(x.due_p), 0)
    - (data?.claims ?? []).filter((x) => c.includes(x.id)).reduce((s, x) => s + Number(x.value_p), 0);
  // the amount follows the ticks; it can still be typed over
  const pick = (b: string[], c: string[]) => { setBills(b); setClaims(c); const s = sum(b, c); setAmount(s > 0 ? String(s / 100) : ""); };
  const flip = (l: string[], id: string) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]);
  const p = toPaise(amount) ?? 0;
  const args = { p_vendor: vendorId, p_amount_p: p, p_on: on, p_bills: bills, p_claims: claims };
  const { data: why_ } = useLoad(() => (p > 0 && on ? rpc<string[]>("payment_reasons", args) : Promise.resolve([])), [p, on, bills.join(), claims.join()]);
  const reasons = (why_ ?? []).filter((r) => !(r === "OVER_LIMIT" && me.role === "owner"));
  const mayOverride = me.role === "owner" || (isBoss(me.role) && !reasons.includes("OVER_LIMIT"));
  const save = async (override: boolean) => {
    setBusy(true); setError("");
    try {
      const r = await rpc<Row>("pay_vendor", { ...args, p_mode: mode, p_ref: ref || null, p_note: null, p_override: override ? why : null });
      toast(r.status === "paid" ? t("Payment recorded") : t("Sent for approval"), r.status === "paid" ? "ok" : "wait"); onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const over = reasons.length > 0 && mayOverride;
  return (
    <Sheet title={`${t("Pay")} ${m.byId.get(vendorId)?.name ?? ""}`} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !(p > 0) || (over && !why.trim())} onClick={() => save(over)}>
             {busy ? "…" : !reasons.length ? t("Record payment") : over ? t("Authorise and record payment") : t("Ask for approval")}</Btn>}>
      {!data ? <Loading /> : (
        <>
          <h3>{t("Bills to pay")}</h3>
          {!data.bills.length && <p className="muted">{t("No unpaid bills. Money paid now stays on account.")}</p>}
          <ul className="plain pay-bills">{data.bills.map((b) => (
            <li key={b.bill_id}><label className="check-row"><input type="checkbox" checked={bills.includes(b.bill_id)} onChange={() => pick(flip(bills, b.bill_id), claims)} />
              <span>{day(b.bill_date)} · {b.bill_no ?? "—"} · <strong>{rs(b.due_p)}</strong>{Number(b.paid_p) > 0 ? <span className="muted"> {t("left of")} {rs(b.total_p)}</span> : null}{b.due_date ? <span className="muted"> · {t("due")} {day(b.due_date)}</span> : null}</span>
              <span className="flagchips">{holdsOf(b).map((h) => <Chip key={h} tone="bad">{t(HOLD[h])}</Chip>)}{!holdsOf(b).length && <Chip tone={STAGE[b.stage]?.tone}>{t(STAGE[b.stage]?.label ?? b.stage)}</Chip>}</span></label></li>))}</ul>
          {data.claims.length > 0 && <><h3>{t("Take off what they owe us")}</h3>
            <ul className="plain pay-bills">{data.claims.map((c) => <li key={c.id}><label className="check-row"><input type="checkbox" checked={claims.includes(c.id)} onChange={() => pick(bills, flip(claims, c.id))} />
              <span>{m.byId.get(c.item_id)?.name ?? t("Whole bill")} · {t(REASON[c.reason]?.[0] ?? c.reason)} · <strong className="nowrap">−{rs(c.value_p)}</strong></span></label></li>)}</ul></>}
          <div className="form-grid">
            <Field label={t("Amount ₹")}><NumIn value={amount} onChange={setAmount} /></Field>
            <Field label={t("Date")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
            <Field label={t("How")}><Select value={mode} onChange={setMode} options={MODES} /></Field>
            <Field label={t("Reference (UTR, cheque no)")}><TextIn value={ref} onValue={setRef} /></Field>
          </div>
          {reasons.length > 0 && (
            <div className="hint-box bad" role="status">
              <strong>{t("This payment is held")}</strong>
              <ul className="bullets">{reasons.map((r) => <li key={r}>{t(HOLD[r] ?? r)}</li>)}</ul>
              {over ? <Field label={t("Why pay anyway? (kept on the payment)")}><TextIn value={why} onValue={setWhy} /></Field>
                    : <p>{reasons.includes("OVER_LIMIT") ? t("An owner has to approve it. Nothing is recorded as paid until then.") : t("An owner or admin has to approve it. Nothing is recorded as paid until then.")}</p>}
            </div>
          )}
          <Err error={error} />
        </>
      )}
    </Sheet>
  );
}
