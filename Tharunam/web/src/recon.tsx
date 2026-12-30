// Settling a bill: what is wrong in plain words, what to do about it, and where the bill stands.
// Used on the bill page and the Reconcile list. Every change goes through a database function (0008_reconcile.sql).
import { useState } from "react";
import { useMasters } from "./data";
import { addDays, businessDate, day, FLAG_TEXT, isBoss, q, qty, rpc, rs, rs0, sb, useLoad, useMe, useT, when, type Row } from "./lib";
import { Btn, Chip, Choice, Err, Field, Loading, NumIn, Select, Sheet, TextIn, toast, type Tone, Icon, CheckHelp } from "./ui";

export const STAGE: Record<string, { label: string; tone: Tone }> = {
  to_receive: { label: "Shop to tick what came", tone: "wait" },
  open: { label: "Checks to settle", tone: "bad" },
  following: { label: "Waiting on the vendor", tone: "info" },
  ready: { label: "Ready to reconcile", tone: "ok" },
  reconciled: { label: "Reconciled", tone: "ok" },
};

const PRICE = ["PRICE_UP", "RATE_DRIFT", "ABOVE_PRICE_LIST", "ORDER_PRICE"];
/** Problems that only a correction can settle: the bill cannot be right without them. */
const FIX_ONLY = ["UNKNOWN_ITEM", "UNKNOWN_VENDOR", "NO_LOCATION", "NO_DATE"];
const OUTCOME: Record<string, string> = { fixed: "Fixed on the bill", accepted: "Accepted", claimed: "Claimed from the vendor", written_off: "Written off" };

/** ₹ per unit without needless paise: ₹54/kg, ₹7.50/pcs */
const per = (p: unknown, unit?: string) => `${Number(p) % 100 === 0 ? rs0(p) : rs(p)}${unit ? `/${unit}` : ""}`;
const change = (now: unknown, was: unknown) => {
  const c = (Number(now) / Number(was) - 1) * 100;
  return `${c > 0 ? "+" : ""}${c.toFixed(0)}%`;
};

/** One sentence: what is wrong, with the numbers. */
export function issueText(i: Row, lines: Row[] = [], raw: Row | null = null): string {
  const d = i.detail ?? {};
  const line = lines.find((l) => l.line_no === i.line_no);
  const item = d.item ?? line?.item_text ?? (i.line_no ? `Line ${i.line_no}` : "");
  switch (i.code) {
    case "PRICE_UP":
      return d.kind === "trend"
        ? `${item}: ${per(d.now, d.unit)}, up from ${per(d.was, d.unit)} two weeks before (${change(d.now, d.was)}). The price has kept rising.`
        : `${item}: ${per(d.now, d.unit)}, against ${per(d.was, d.unit)} on average over the last ${d.days ?? 14} days (${change(d.now, d.was)}).`;
    case "RATE_DRIFT":
      return `${item}: ${per(d.now, line?.base_unit)}${line?.base_unit ? "" : " a unit"}, last bill ${per(d.was, line?.base_unit)} (${change(d.now, d.was)}).`;
    case "ABOVE_PRICE_LIST":
      return d.was ? `${item}: ${per(d.now, d.unit)}, the agreed price is ${per(d.was, d.unit)}.` : `${item}: above the agreed price.`;
    case "ORDER_PRICE":
      return `${item}: billed at ${per(d.now, d.unit)}, ordered at ${per(d.was, d.unit)} (${change(d.now, d.was)}).`;
    case "OVER_ORDER":
      return `${item}: ${qty(d.billed, d.unit)} billed, ${qty(d.ordered, d.unit)} ordered.`;
    case "NOT_ORDERED":
      return `${item}: not on our order.`;
    case "TOTAL_MISMATCH":
      return `The lines add up to ${rs(d.lines)}, the bill says ${rs(d.printed)}.`;
    case "QTY_UNUSUAL":
      return `${item}: ${qty(d.qty, d.unit)}, this shop usually takes ${qty(d.usual, d.unit)}.`;
    case "LIKELY_KEYING_ERROR":
      return `${item}: ${d.qty != null ? qty(d.qty) : "the quantity"} is far above normal${d.usual ? ` (usually ${qty(d.usual)})` : ""}. Probably a misread or a typing slip.`;
    case "LINE_MATH":
      return `${item}: quantity × rate is not the amount${line ? ` (${qty(line.qty)} × ${rs(line.rate_p)} ≠ ${rs(line.amount_p)})` : ""}.`;
    case "UNKNOWN_ITEM":
      return `“${line?.item_text || item}” is not in the item list yet.`;
    case "HAND_MARKED_SHORT":
      return `${item}: marked by hand on the paper${line?.hand_mark ? ` (“${line.hand_mark}”)` : ""}.`;
    case "READER_UNSURE": {
      const why = ((raw?.issues ?? []) as Row[]).filter((x) => x.level === "fix").map((x) => (x.line == null ? "" : `line ${x.line + 1}: `) + x.message);
      return `The phone could not read everything${why.length ? `: ${why.slice(0, 3).join("; ")}` : ""}. Compare with the photo.`;
    }
    default:
      return (FLAG_TEXT[i.code]?.[0] ?? i.code.replace(/_/g, " ").toLowerCase()) + (i.line_no && item ? ` (${item})` : "") + ".";
  }
}

/** What the person should do next, in a few words. */
function nextStep(i: Row) {
  if (FIX_ONLY.includes(i.code)) return "Correct the bill below and save.";
  if (i.side === "ours") return "Correct the bill below, or mark it as right.";
  if (PRICE.includes(i.code)) return "Ask the vendor. Then claim the difference, or accept the new price.";
  if (i.code === "TOTAL_MISMATCH") return "Check the lines against the photo first. If the bill itself is wrong, ask the vendor.";
  return "Ask the vendor, then settle it.";
}

function askText(i: Row, bill: Row, vendor: string, shop: string, lines: Row[]) {
  const what = issueText(i, lines, bill.extract_raw);
  const ask = PRICE.includes(i.code) && i.amount_p > 0
    ? `Please confirm the price, or send a credit note for ${rs(i.amount_p)}.`
    : i.code === "TOTAL_MISMATCH" ? "Please check and send a corrected bill." : "Please check and let us know.";
  return `Hello ${vendor}, this is Tharunam${shop ? ` (${shop})` : ""}. About your bill ${bill.bill_no ?? ""} of ${day(bill.bill_date)}: ${what} ${ask} Thank you.`;
}

export function waLink(phone: string | null | undefined, text: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const to = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/** Where the bill stands: ticked at the shop → checks settled → reconciled, and whether it is paid. */
export function BillSteps({ r }: { r: Row }) {
  const t = useT();
  const settled = r.open_n + r.following_n + r.claims_n === 0;
  const steps = [
    { label: t("Ticked at shop", "दुकान पर टिक", "கடையில் டிக்"), done: r.received },
    { label: t("Checks settled", "जाँच पूरी", "சரிபார்ப்பு முடிந்தது"), done: settled },
    { label: t("Reconciled", "मिलान हो गया", "சரிசெய்யப்பட்டது"), done: !!r.reconciled_at },
  ];
  return (
    <div className="steps-row">
      <ol className="steps">
        {steps.map((s, i) => <li key={i} className={s.done ? "done" : ""}><span aria-hidden="true">{s.done ? "✓" : i + 1}</span>{s.label}</li>)}
      </ol>
      <Chip tone={r.paid ? "ok" : "none"}>{r.paid ? t("Paid") : t("Not paid")}</Chip>
    </div>
  );
}

/** The top of a bill page: where it stands, what to settle, notes, and the reconcile button. */
export function SettlePanel({ bill, lines: raw, onChange }: { bill: Row; lines: Row[]; onChange: () => void }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const lines = raw.map((l) => ({ ...l, base_unit: m.byId.get(l.item_id)?.base_unit }));
  const { data, error, reload } = useLoad(async () => {
    const [recon, issues, notes, people] = await Promise.all([
      q<Row | null>(sb.from("bill_recon").select("*").eq("bill_id", bill.id).maybeSingle()),
      q<Row[]>(sb.from("bill_issues").select("*").eq("bill_id", bill.id).order("status").order("line_no")),
      q<Row[]>(sb.from("bill_notes").select("*").eq("bill_id", bill.id).order("at", { ascending: false })),
      q<Row[]>(sb.from("profiles").select("id, full_name")),
    ]);
    return { recon, issues, notes, who: new Map(people.map((p) => [p.id, p.full_name as string])) };
  }, [bill.id, bill.flags?.join(","), bill.status]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const done = () => { reload(); onChange(); };

  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  if (!data.recon) return null;   // history and void bills are not reconciled here
  const r = data.recon;
  const open = data.issues.filter((i) => i.status !== "resolved").sort((a, b) => (a.status === b.status ? 0 : a.status === "open" ? -1 : 1));
  const settled = data.issues.filter((i) => i.status === "resolved");
  const cheaper = Object.entries(bill.flag_detail ?? {}).filter(([k]) => k.startsWith("CHEAPER_ELSEWHERE:")).map(([, v]) => v as Row);
  const office = ["owner", "admin", "finance", "data_entry", "discrepancy"].includes(me.role);
  const canReconcile = ["owner", "admin", "finance", "data_entry"].includes(me.role);

  const reconcile = async () => {
    setBusy(true); setErr("");
    try { await rpc("reconcile_bill", { p_bill: bill.id }); toast(t("Reconciled")); done(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const reopen = async () => {
    const why = prompt(t("Why open this bill again?"));
    if (!why) return;
    try { await rpc("unreconcile_bill", { p_bill: bill.id, p_reason: why }); done(); } catch (e) { setErr((e as Error).message); }
  };
  const addNote = async () => {
    try { await rpc("add_bill_note", { p_bill: bill.id, p_note: note }); setNote(""); reload(); } catch (e) { setErr((e as Error).message); }
  };
  const waiting = !r.received ? t("The shop has not ticked what came yet.")
    : r.open_n ? `${t("Settle")} ${r.open_n} ${t(r.open_n === 1 ? "check" : "checks")} ${t("first.")}`
    : r.following_n || r.claims_n ? t("Waiting on the vendor") + (r.claims_n ? ` · ${r.claims_n} ${t("claim(s) open")} ${rs(r.claims_p)}` : "") : "";

  return (
    <section className="settle">
      <BillSteps r={r} />
      {open.length > 0 && (
        <>
          <h2 className="settle-head">{t("To settle")} <span className="badge bad">{open.length}</span>
            {r.at_stake_p > 0 && <span className="muted small"> · {rs0(r.at_stake_p)} {t("at stake")}</span>}</h2>
          <ul className="cards">
            {open.map((i) => <IssueCard key={i.id} issue={i} bill={bill} lines={lines} canAct={office} onDone={done} />)}
          </ul>
        </>
      )}
      {cheaper.length > 0 && (
        <p className="hint-box small">{t("Cheaper elsewhere")}: {cheaper.map((c) => `${c.item} ${per(c.was, c.unit)} ${t("at")} ${c.vendor}`).join("; ")}</p>
      )}
      {r.reconciled_at ? (
        <p className="reconciled">✓ {t("Reconciled")} {when(r.reconciled_at)}
          {["owner", "admin", "finance"].includes(me.role) && <> · <button type="button" className="link" onClick={reopen}>{t("Open again")}</button></>}</p>
      ) : canReconcile && (
        <div className="reconcile-bar">
          <Btn kind="primary" className="block" disabled={busy || r.stage !== "ready"} onClick={reconcile}>{busy ? "…" : t("Reconcile this bill")}</Btn>
          <p className="muted small">{r.stage === "ready" ? t("Goods ticked, every check and claim settled. Reconciling also confirms the bill.") : waiting}</p>
        </div>
      )}
      <Err error={err} />
      {(settled.length > 0 || data.notes.length > 0 || office) && (
        <details className="history">
          <summary>{t("Settled and notes")} ({settled.length + data.notes.length})</summary>
          {settled.length > 0 && (
            <ul className="plain">
              {settled.map((i) => <li key={i.id}><Chip tone="ok">{t(OUTCOME[i.outcome] ?? i.outcome)}</Chip> {issueText(i, lines, bill.extract_raw)}</li>)}
            </ul>
          )}
          {office && (
            <div className="note-add">
              <TextIn value={note} onValue={setNote} placeholder={t("Add a note: spoke to…, promised…")} aria-label={t("Note")} />
              <Btn small disabled={!note.trim()} onClick={addNote}>{t("Add")}</Btn>
            </div>
          )}
          <ul className="timeline">
            {data.notes.map((n) => (
              <li key={n.id}><span className="muted small">{when(n.at)}{data.who.get(n.by_user) ? ` · ${data.who.get(n.by_user)}` : ""}</span> 
                {n.kind === "message" && <Icon name="chat" size={16} className="inline" />}{n.note}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function IssueCard({ issue: i, bill, lines, canAct, onDone }: { issue: Row; bill: Row; lines: Row[]; canAct: boolean; onDone: () => void }) {
  const t = useT();
  const [sheet, setSheet] = useState<"" | "ask" | "settle">("");
  const [busy, setBusy] = useState(false);
  const overdue = i.status === "following" && i.due_on && i.due_on < businessDate();
  const accept = async () => {
    setBusy(true);
    try { await rpc("resolve_issue", { p_issue: i.id, p_outcome: "accepted", p_note: "checked: the bill is right" }); toast(t("Settled")); onDone(); }
    catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  return (
    <li className={`card issue ${i.side} ${overdue ? "late" : ""}`}>
      <p className="issue-what">{issueText(i, lines, bill.extract_raw)}</p>
      <p className="issue-meta">
        {i.status === "following"
          ? <Chip tone={overdue ? "bad" : "info"}>{overdue ? t("Vendor is late") : t("Asked the vendor")} · {t("due")} {day(i.due_on)}</Chip>
          : <Chip tone={i.side === "vendor" ? "bad" : "wait"}>{i.side === "vendor" ? t("Take up with vendor") : t("Check our entry")}</Chip>}
        {i.amount_p > 0 && <strong>{rs(i.amount_p)} {t("at stake")}</strong>}
      </p>
      <p className="muted small">{nextStep(i)}</p>
      <CheckHelp code={i.code} />
      {canAct && (
        <div className="issue-btns">
          {i.side === "vendor" ? (
            <>
              <Btn small onClick={() => setSheet("ask")}>{i.status === "following" ? t("Remind vendor") : t("Ask vendor")}</Btn>
              <Btn small kind="primary" onClick={() => setSheet("settle")}>{t("Settle…")}</Btn>
            </>
          ) : !FIX_ONLY.includes(i.code) && (
            <>
              <Btn small disabled={busy} onClick={accept}>{t("It's right")}</Btn>
              <Btn small kind="ghost" onClick={() => setSheet("settle")}>{t("Other…")}</Btn>
            </>
          )}
        </div>
      )}
      {sheet === "ask" && <AskVendor issue={i} bill={bill} lines={lines} onClose={() => setSheet("")} onDone={() => { setSheet(""); onDone(); }} />}
      {sheet === "settle" && <SettleSheet issue={i} bill={bill} lines={lines} onClose={() => setSheet("")} onDone={() => { setSheet(""); onDone(); }} />}
    </li>
  );
}

function SettleSheet({ issue: i, bill, lines, onClose, onDone }: { issue: Row; bill: Row; lines: Row[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const me = useMe();
  const line = lines.find((l) => l.line_no === i.line_no);
  const [outcome, setOutcome] = useState(i.side === "vendor" && i.amount_p > 0 ? "claimed" : "accepted");
  const [amount, setAmount] = useState(i.amount_p > 0 ? String(i.amount_p / 100) : "");
  const [note, setNote] = useState("");
  const [toList, setToList] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const priceLine = PRICE.includes(i.code) && line?.item_id && line?.rate_p > 0 && isBoss(me.role);
  const ok = outcome === "claimed" ? Number(amount) > 0 : outcome === "written_off" ? note.trim() !== "" : true;
  const save = async () => {
    setBusy(true); setError("");
    try {
      await rpc("resolve_issue", { p_issue: i.id, p_outcome: outcome, p_note: note || null,
        p_amount_p: outcome === "claimed" ? Math.round(Number(amount) * 100) : null, p_update_price: outcome === "accepted" && toList });
      toast(outcome === "claimed" ? t("Claim raised: it stays open until the vendor credits it") : t("Settled"));
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Settle this check")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !ok} onClick={save}>{busy ? "…" : t("Settle")}</Btn>}>
      <p>{issueText(i, lines, bill.extract_raw)}</p>
      <Field label={t("Outcome")}>
        <Choice value={outcome} onChange={setOutcome} cols={1} options={[
          ...(i.side === "vendor" ? [{ value: "claimed", label: t("Claim from the vendor"), sub: t("A claim for Nawaz, open until the vendor credits it") }] : []),
          { value: "accepted", label: i.side === "vendor" ? t("Accept as billed") : t("The bill is right"), sub: PRICE.includes(i.code) ? t("The price really went up") : t("Nothing to recover") },
          { value: "written_off", label: t("Write off"), sub: t("Not worth chasing: say why") },
        ]} />
      </Field>
      {outcome === "claimed" && <Field label={t("Amount to claim ₹")}><NumIn value={amount} onChange={setAmount} /></Field>}
      {outcome === "accepted" && priceLine && (
        <label className="check-row"><input type="checkbox" checked={toList} onChange={(e) => setToList(e.target.checked)} />
          {t("Make")} {rs(line!.rate_p)}{line!.unit ? `/${line!.unit}` : ""} {t("the agreed price from now on")}</label>
      )}
      <Field label={outcome === "written_off" ? t("Why (needed)") : t("Note (optional)")}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
    </Sheet>
  );
}

function AskVendor({ issue: i, bill, lines, onClose, onDone }: { issue: Row; bill: Row; lines: Row[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const vendor = m.byId.get(bill.vendor_id);
  const shop = m.byId.get(bill.location_id)?.name ?? "";
  const { data: people } = useLoad(() => q<Row[]>(sb.from("profiles").select("id, full_name, role")
    .in("role", ["owner", "admin", "finance", "discrepancy", "data_entry"]).eq("active", true).order("full_name")), []);
  const [text, setText] = useState(askText(i, bill, vendor?.name ?? bill.vendor_text ?? "", shop, lines));
  const [owner, setOwner] = useState<string>(i.owner_id ?? me.id);
  const [due, setDue] = useState(i.due_on ?? addDays(businessDate(), 3));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (whatsapp: boolean) => {
    if (whatsapp) window.open(waLink(vendor?.phone, text), "_blank", "noopener");
    setBusy(true); setError("");
    try {
      await rpc("follow_issue", { p_issue: i.id, p_owner: owner || null, p_due: due, p_note: whatsapp ? "sent on WhatsApp" : null });
      if (whatsapp) await rpc("add_bill_note", { p_bill: bill.id, p_issue: i.id, p_note: text, p_kind: "message" });
      toast(t("Follow-up set")); onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Ask the vendor")} onClose={onClose} footer={<>
      <Btn kind="primary" className="block" disabled={busy} onClick={() => save(true)}><Icon name="chat" size={20} /> {t("Send on WhatsApp")}</Btn>
      <Btn className="block" disabled={busy} onClick={() => save(false)}>{t("Asked another way (call, in person)")}</Btn>
    </>}>
      <Field label={t("Message")} hint={vendor?.phone ? `${t("To")} ${vendor.phone}` : t("No phone saved for this vendor: WhatsApp will ask whom to send it to. Add it in Set-up › Vendors.")}>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="form-grid">
        <Field label={t("Who follows it up")}>
          <Select value={owner} onChange={setOwner} options={(people ?? [{ id: me.id, full_name: me.full_name }]).map((p) => ({ value: p.id, label: p.full_name }))} />
        </Field>
        <Field label={t("Answer due by")}><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      <Err error={error} />
    </Sheet>
  );
}
