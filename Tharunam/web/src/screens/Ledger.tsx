// One vendor's account: every bill, payment, credit note and settled claim with the running balance,
// what is safe to pay now, and the buttons to pay or record a credit note. Reached from Money › Dues.
import { useState } from "react";
import { useMasters } from "../data";
import { businessDate, day, isBoss, q, rpc, rs, rs0, sb, toPaise, useLoad, useMe, useT, type Row } from "../lib";
import { STAGE } from "../recon";
import { Btn, Chip, Choice, Empty, Err, Field, Loading, NumIn, Page, Sheet, Stat, TextIn, toast, Icon } from "../ui";
import { PaySheet } from "./Money";

const KIND: Record<string, string> = {
  bill: "Bill", payment: "Payment", opening: "Opening balance", credit_note: "Credit note", debit_note: "Extra charge",
  adjustment: "Adjustment", claim: "Claim credited",
};

export default function Ledger({ id }: { id: string }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const v = m.byId.get(id);
  const [sheet, setSheet] = useState<"" | "pay" | "entry">("");
  const [all, setAll] = useState(false);
  const { data, error, reload } = useLoad(async () => {
    const [rows, dues, claims, stmt] = await Promise.all([
      q<Row[]>(sb.rpc("vendor_ledger", { p_vendor: id })),
      q<Row | null>(sb.from("vendor_dues").select("*").eq("vendor_id", id).maybeSingle()),
      q<Row[]>(sb.from("claims").select("id, value_p, reason, item_id, bill_id, status, raised_at").eq("vendor_id", id).eq("against", "vendor").in("status", ["open", "sent"])),
      q<Row[]>(sb.from("statement_check").select("*").eq("vendor_id", id).order("as_of", { ascending: false }).limit(1)),
    ]);
    return { rows, dues, claims, stmt: stmt[0] ?? null };
  }, [id]);

  if (error) return <Page title={v?.name ?? t("Vendor")} back="money"><Err error={error} /></Page>;
  if (!data) return <Page title={v?.name ?? t("Vendor")} back="money"><Loading /></Page>;
  const d = data.dues ?? {};
  const bills = data.rows.filter((r) => r.kind === "bill" && !r.paid);
  const ready = bills.filter((r) => r.stage === "reconciled").reduce((s, r) => s + Number(r.amount_p), 0);
  const held = bills.filter((r) => r.stage !== "reconciled").reduce((s, r) => s + Number(r.amount_p), 0);
  const rows = [...data.rows].sort((a, b) => Number(b.seq) - Number(a.seq));
  const shown = all ? rows : rows.slice(0, 40);
  const money = isBoss(me.role) || me.role === "finance";
  const st = data.stmt;
  const diff = st ? Number(st.stated_p) - Number(st.ours_p) : 0;

  return (
    <Page title={v?.name ?? t("Vendor")} back="money">
      <div className="stats">
        <Stat label={t("We owe")} value={rs0(d.balance_p ?? 0)} sub={Number(d.open_claims_p) ? `${t("less claims")} ${rs0(d.open_claims_p)} = ${rs0(d.net_due_p)}` : undefined} />
        <Stat label={t("Ready to pay")} value={rs0(ready)} tone="ok" sub={t("reconciled, not paid")} />
        <Stat label={t("Still being checked")} value={rs0(held)} tone={held ? "wait" : undefined} sub={t("hold until reconciled")} />
        {Number(d.overdue_p) > 0 && <Stat label={t("Overdue")} value={rs0(d.overdue_p)} tone="bad" />}
      </div>
      {st && (
        <p className={`hint-box small ${Math.abs(diff) > 10000 ? "bad" : ""}`}>
          {t("Their statement")} {day(st.as_of)}: {rs0(st.stated_p)} · {t("our books")}: {rs0(st.ours_p)} ·{" "}
          {Math.abs(diff) <= 10000 ? <strong>{t("matches")}</strong> : <strong>{t("off by")} {rs0(diff)}</strong>}
        </p>
      )}
      {money && (
        <div className="row-btns">
          <Btn kind="primary" onClick={() => setSheet("pay")}>{t("Pay")}</Btn>
          <Btn onClick={() => setSheet("entry")}><Icon name="add" size={20} /> {t("Credit note / other")}</Btn>
        </div>
      )}
      {data.claims.length > 0 && (
        <p className="muted small">{data.claims.length} {t("claim(s) open with this vendor")}: {rs(data.claims.reduce((s, c) => s + Number(c.value_p), 0))}.{" "}
          <a href="#/claims">{t("See claims")}</a></p>
      )}
      {!rows.length ? <Empty>{t("Nothing yet. Bills appear here once the shop ticks them.")}</Empty> : (
        <ul className="ledger">
          {shown.map((r) => (
            <li key={`${r.kind}-${r.ref_id}`}>
              <a className="ledger-row" href={r.kind === "bill" ? `#/bill/${r.ref_id}` : undefined}>
                <span className="ledger-when">{day(r.on_date)}</span>
                <span className="ledger-what">
                  <strong>{t(KIND[r.kind] ?? r.kind)}</strong> {r.ref ? <span className="muted">{r.ref}</span> : null}
                  {r.kind === "bill" && r.stage && <> <Chip tone={r.paid ? "ok" : STAGE[r.stage]?.tone}>{r.paid ? t("Paid") : t(STAGE[r.stage]?.label ?? r.stage)}</Chip></>}
                  {r.note && r.kind !== "bill" ? <span className="muted small"> · {r.note}</span> : null}
                </span>
                <span className={`ledger-amt ${Number(r.amount_p) < 0 ? "minus" : ""}`}>{Number(r.amount_p) < 0 ? "−" : "+"}{rs(Math.abs(Number(r.amount_p)))}</span>
                <span className="ledger-bal">{rs0(r.balance_p)}</span>
              </a>
              {money && ["opening", "credit_note", "debit_note", "adjustment"].includes(r.kind) && <RemoveEntry id={r.ref_id} onDone={reload} />}
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown.length && <Btn small onClick={() => setAll(true)}>{t("Show all")} ({rows.length})</Btn>}
      <p className="muted small">{t("+ we owe more, − we owe less. Balance is after each line, newest first.")}</p>
      {sheet === "pay" && <PaySheet vendorId={id} onClose={() => setSheet("")} onDone={() => { setSheet(""); reload(); }} />}
      {sheet === "entry" && <EntrySheet vendorId={id} claims={data.claims} hasOpening={data.rows.some((r) => r.kind === "opening")}
                                        onClose={() => setSheet("")} onDone={() => { setSheet(""); reload(); }} />}
    </Page>
  );
}

function RemoveEntry({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useT();
  const go = async () => {
    const why = prompt(t("Remove this entry? Say why."));
    if (!why) return;
    try { await rpc("remove_vendor_entry", { p_entry: id, p_reason: why }); toast(t("Removed")); onDone(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return <button type="button" className="link small" onClick={go}>{t("Remove")}</button>;
}

function EntrySheet({ vendorId, claims, hasOpening, onClose, onDone }: { vendorId: string; claims: Row[]; hasOpening: boolean; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const [kind, setKind] = useState("credit_note");
  const [amount, setAmount] = useState("");
  const [dir, setDir] = useState("less");
  const [on, setOn] = useState(businessDate());
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pickSum = claims.filter((c) => picked.includes(c.id)).reduce((s, c) => s + Number(c.value_p), 0);
  const toggle = (c: Row) => {
    const next = picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id];
    setPicked(next);
    setAmount(String(claims.filter((x) => next.includes(x.id)).reduce((s, x) => s + Number(x.value_p), 0) / 100 || ""));
  };
  const save = async () => {
    setBusy(true); setError("");
    try {
      const p = toPaise(amount) ?? 0;
      await rpc("add_vendor_entry", { p_vendor: vendorId, p_kind: kind, p_amount_p: kind === "adjustment" && dir === "less" ? -p : p, p_on: on,
        p_ref: ref || null, p_note: note || null, p_claims: kind === "credit_note" ? picked : [] });
      toast(t("Saved")); onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Add to the ledger")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !(Number(amount) > 0) || (kind === "adjustment" && !note.trim())} onClick={save}>{busy ? "…" : t("Save")}</Btn>}>
      <Field label={t("What")}>
        <Choice value={kind} onChange={setKind} cols={1} options={[
          { value: "credit_note", label: t("Credit note from the vendor"), sub: t("We owe less. Tick the claims it settles.") },
          ...(!hasOpening ? [{ value: "opening", label: t("Opening balance"), sub: t("What we owed before the app (from their statement)") }] : []),
          { value: "debit_note", label: t("Extra charge (debit note)"), sub: t("We owe more") },
          { value: "adjustment", label: t("Adjustment"), sub: t("Anything else: say why") },
        ]} />
      </Field>
      {kind === "credit_note" && claims.length > 0 && (
        <Field label={t("Claims it settles")} hint={picked.length ? `${picked.length} ${t("ticked")}: ${rs(pickSum)}` : undefined}>
          <ul className="plain">
            {claims.map((c) => (
              <li key={c.id}><label className="check-row"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c)} />
                <span>{m.byId.get(c.item_id)?.name ?? t("Whole bill")} · {c.reason.replace(/_/g, " ")} · <strong>{rs(c.value_p)}</strong> <span className="muted">{day(c.raised_at)}</span></span></label></li>
            ))}
          </ul>
        </Field>
      )}
      {kind === "adjustment" && <Field label={t("Direction")}><Choice value={dir} onChange={setDir} options={[{ value: "less", label: t("We owe less") }, { value: "more", label: t("We owe more") }]} /></Field>}
      <div className="form-grid">
        <Field label={t("Amount ₹")}><NumIn value={amount} onChange={setAmount} /></Field>
        <Field label={kind === "opening" ? t("As of") : t("Date")}><input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      </div>
      <Field label={t("Their reference (CN no.)")}><TextIn value={ref} onValue={setRef} /></Field>
      <Field label={kind === "adjustment" ? t("Why (needed)") : t("Note")}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
    </Sheet>
  );
}
