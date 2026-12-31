// Salaries, in their own section: one row per person per month per shop. What each person earned goes to the P&L;
// the advance only lowers what is left to pay. Names and pay are for the owner and the accountant; the database enforces it.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, csv, day, download, monthStart, q, rpc, rs0, sb, toPaise, useLoad, useMe, useT, type Row } from "../lib";
import { Btn, Chip, Empty, Err, Field, Icon, KV, Loading, NumIn, Page, Select, Sheet, Stat, TextIn, toast, type Tone } from "../ui";

const STATUS: Record<string, [string, Tone]> = { due: ["to pay", "wait"], hold: ["on hold", "bad"], paid: ["paid", "ok"], not_paid: ["will not be paid", "none"] };
const rupees = (v: unknown) => Number(v ?? 0) / 100;
const num = (v: unknown) => String(Number(v ?? 0));
const shift = (month: string, by: number) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10); };
const daysIn = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const cost = (l: Row[]) => l.filter((r) => r.status !== "not_paid").reduce((s, r) => s + Number(r.net_p), 0);
const isDue = (r: Row) => r.status === "due" && Number(r.net_p) > 0;
const canPay = (r: Row) => (r.status === "due" || r.status === "hold") && Number(r.net_p) > 0;
const left = (l: Row[]) => l.filter((r) => r.status === "due" || r.status === "hold").reduce((s, r) => s + Number(r.payable_p), 0);

export default function Salaries() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const [month, setMonth] = useState(shift(monthStart(businessDate()), -1));
  const [edit, setEdit] = useState<Row | null>(null);
  const [pay, setPay] = useState<Row[] | null>(null);
  const [show, setShow] = useState("all");
  const [busy, setBusy] = useState(false);
  const allowed = me.role === "owner" || me.role === "finance";
  const { data, error, reload } = useLoad(async () => (allowed ? q<Row[]>(sb.from("salaries").select("*").eq("month", month).order("emp_code", { nullsFirst: false }).order("name")) : []), [month, allowed]);
  if (!allowed) return <Page title={t("Salaries")} back=""><Empty>{t("Only the owner and the accountant can open salaries.")}</Empty></Page>;
  const rows = data ?? [];
  const kinds: [string, string, Row[]][] = [["all", t("Everyone"), rows], ["due", t("To pay"), rows.filter((r) => r.status === "due")], ["paid", t("Paid"), rows.filter((r) => r.status === "paid")], ["hold", t("On hold"), rows.filter((r) => r.status === "hold")]];
  const shown = kinds.find(([k]) => k === show)?.[2] ?? rows;
  const places = m.locations.filter((l) => shown.some((r) => r.location_id === l.id));
  const copy = async () => {
    setBusy(true);
    try { const n = await rpc<number>("copy_salaries", { p_from: shift(month, -1), p_to: month }); toast(n ? `${n} ${t("people copied")}` : t("Nobody to copy from the month before."), n ? "ok" : "bad"); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
    setBusy(false);
  };
  const sheet = () => download(`salaries-${month.slice(0, 7)}.csv`, csv(rows, [["location_id", "Shop", (v) => m.byId.get(String(v))?.name], ["emp_code", "Employee ID"], ["name", "Name"],
    ["monthly_p", "Monthly salary ₹", rupees], ["month_days", "Month days"], ["days", "Days present"], ["week_offs", "Week offs worked"], ["duty_hours", "Duty hours"], ["ot_hours", "OT hours"],
    ["earned_p", "Earned ₹", rupees], ["week_off_p", "Week off pay ₹", rupees], ["ot_p", "OT pay ₹", rupees], ["extra_p", "Extra ₹", rupees], ["net_p", "Net salary ₹", rupees],
    ["advance_p", "Advance ₹", rupees], ["payable_p", "To pay ₹", rupees], ["status", "Status"], ["paid_on", "Paid on"], ["note", "Note"]]));
  return (
    <Page title={t("Salaries")} back="" right={<Btn small kind="primary" onClick={() => setEdit({ month, days: daysIn(month), duty_hours: 10, status: "due" })}><Icon name="add" size={20} /> {t("Person")}</Btn>}>
      <div className="month">
        <button type="button" onClick={() => setMonth(shift(month, -1))} aria-label={t("Earlier", "पहले", "முந்தைய")}><Icon name="chevron_left" /></button>
        <input type="month" value={month.slice(0, 7)} onChange={(e) => e.target.value && setMonth(`${e.target.value}-01`)} aria-label={t("Month")} />
        <button type="button" onClick={() => setMonth(shift(month, 1))} aria-label={t("Later", "बाद में", "அடுத்த")}><Icon name="chevron_right" /></button>
      </div>
      <Err error={error} />
      {!data ? <Loading /> : !rows.length ? (
        <>
          <Empty>{t("No salaries for this month yet.")}</Empty>
          <Btn className="block" disabled={busy} onClick={copy}>{t("Copy the people from the month before")}</Btn>
        </>
      ) : (
        <>
          <div className="stats">
            <Stat label={t("Left to pay")} value={rs0(left(rows))} tone={left(rows) > 0 ? "wait" : "ok"} sub={`${rows.filter((r) => r.status === "paid").length} ${t("of")} ${rows.filter((r) => r.status !== "not_paid").length} ${t("people paid")}`} />
            <Stat label={t("Salary cost, in the P&L")} value={rs0(cost(rows))} />
            <Stat label={t("Advances taken")} value={rs0(rows.reduce((x, r) => x + Number(r.advance_p), 0))} />
          </div>
          <div className="seg wide" role="radiogroup" aria-label={t("Show")}>
            {kinds.filter(([k, , l]) => k !== "hold" || l.length > 0).map(([k, label, l]) => <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>{label} <span className="seg-n">{l.length}</span></button>)}
          </div>
          {!shown.length && <Empty>{show === "due" ? t("Everyone is paid for this month.") : t("Nobody here.")}</Empty>}
          {places.map((l) => {
            const every = rows.filter((r) => r.location_id === l.id), list = shown.filter((r) => r.location_id === l.id), due = every.filter(isDue);
            return (
              <section key={l.id} className="section">
                <div className="section-head"><h2>{l.name}</h2><strong className="n">{rs0(cost(every))}</strong></div>
                <ul className="rows">{list.map((r) => <PersonRow key={r.id} r={r} onOpen={() => setEdit(r)} onPay={() => setPay([r])} />)}</ul>
                {due.length > 1 && show !== "paid" && <Btn className="block" onClick={() => setPay(due)}><Icon name="check" size={20} /> {t("Mark several paid")}: {due.length} · {rs0(left(due))}</Btn>}
              </section>
            );
          })}
          <p className="muted small">{t("The P&L takes the salary before the advance is taken off. Marking someone paid only records it: no money moves.")}</p>
          <Btn small onClick={sheet}><Icon name="download" size={20} /> CSV</Btn>
        </>
      )}
      {edit && <Person row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {pay && <Pay people={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); reload(); }} />}
    </Page>
  );
}

function PersonRow({ r, onOpen, onPay }: { r: Row; onOpen: () => void; onPay: () => void }) {
  const t = useT();
  const [label, tone] = STATUS[String(r.status)];
  const facts = [`${num(r.days)}${Number(r.week_offs) > 0 ? ` + ${num(r.week_offs)} ${t("week off")}` : ""} ${t("days")}`, `${t("salary")} ${rs0(r.net_p)}`, ...(Number(r.advance_p) ? [`${t("advance")} −${rs0(r.advance_p)}`] : [])];
  return (
    <li className="rec open">
      <div className="rec-top"><button type="button" className="rec-open" onClick={onOpen}>{r.name}</button><span className="rec-amount"><strong>{rs0(r.payable_p)}</strong></span></div>
      <p className="rec-facts">{facts.join(" · ")}</p>
      {r.note && <p className="rec-facts">{r.note}</p>}
      <div className="rec-act">
        <Chip tone={tone}>{t(label)}{r.status === "paid" && r.paid_on ? ` ${day(r.paid_on)}` : ""}</Chip>
        {canPay(r) && <button type="button" className="btn small tonal" onClick={onPay} aria-label={`${t("Mark paid")}: ${r.name}`}><Icon name="check" size={18} /> {t("Mark paid")}</button>}
      </div>
    </li>
  );
}

/** One person, or everyone still to be paid in a shop with a tick each: untick whoever was not paid. */
function Pay({ people, onClose, onDone }: { people: Row[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [on, setOn] = useState(businessDate());
  const [off, setOff] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const one = people.length === 1 ? people[0] : null;
  const picked = people.filter((p) => !off.has(p.id));
  const flip = (id: string) => setOff((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setBusy(true); setError("");
    try { const n = await rpc<number>("mark_salaries", { p_ids: picked.map((p) => p.id), p_on: on }); toast(one ? `${one.name}: ${t("marked paid")}` : `${n} ${t("marked paid")}`); onDone(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Sheet title={one ? one.name : t("Who has been paid?")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !on || !picked.length} onClick={save}>{t("Mark paid")}{one ? "" : `: ${picked.length}`} · {rs0(left(picked))}</Btn>}>
      {one ? <p className="big-num">{rs0(one.payable_p)}</p> : (
        <ul className="ticks">
          <li><label><input type="checkbox" checked={!off.size} onChange={() => setOff(off.size ? new Set() : new Set(people.map((p) => p.id)))} /><span><strong>{t("Everyone")}</strong></span></label></li>
          {people.map((p) => <li key={p.id}><label><input type="checkbox" checked={!off.has(p.id)} onChange={() => flip(p.id)} /><span>{p.name}</span><b>{rs0(p.payable_p)}</b></label></li>)}
        </ul>
      )}
      {one?.status === "hold" && <p className="hint-box warn">{t("On hold")}{one.note ? `: ${one.note}` : ""}. {t("Marking it paid takes it off hold.")}</p>}
      <Field label={t("Paid on")}><input type="date" value={on} max={businessDate()} onChange={(e) => setOn(e.target.value)} /></Field>
      <p className="muted small">{t("This only records it: no money moves.")}</p>
      <Err error={error} />
    </Sheet>
  );
}

function Person({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const [f, setF] = useState<Record<string, string>>({
    location_id: row.location_id ?? "", name: row.name ?? "", emp_code: row.emp_code ?? "", monthly: row.monthly_p ? String(rupees(row.monthly_p)) : "", duty_hours: num(row.duty_hours), days: num(row.days),
    week_offs: num(row.week_offs), ot_hours: num(row.ot_hours), extra: String(Math.abs(rupees(row.extra_p))), sign: Number(row.extra_p) < 0 ? "less" : "more", advance: String(rupees(row.advance_p)),
    status: row.status ?? "due", paid_on: row.paid_on ?? businessDate(), note: row.note ?? "",
  });
  const set = (k: string) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const md = daysIn(row.month);
  // the same sum the database does, so the total moves while typing
  const c = useMemo(() => {
    const p = toPaise(f.monthly) ?? 0, n = (k: string) => Number(f[k]) || 0;
    const earned = Math.round((p * n("days")) / md), off = Math.round((p * n("week_offs")) / md), ot = n("duty_hours") ? Math.round((p * n("ot_hours")) / (md * n("duty_hours"))) : 0;
    const extra = (toPaise(f.extra) ?? 0) * (f.sign === "less" ? -1 : 1), adv = toPaise(f.advance) ?? 0;
    return { earned, off, ot, extra, adv, net: earned + off + ot + extra };
  }, [f, md]);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setError("");
    try { await fn(); toast(msg); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const save = () => run(() => rpc("save_salary", { p: { id: row.id ?? null, month: row.month, location_id: f.location_id || null, name: f.name, emp_code: f.emp_code, monthly_p: toPaise(f.monthly) ?? 0,
    duty_hours: Number(f.duty_hours) || 10, days: Number(f.days) || 0, week_offs: Number(f.week_offs) || 0, ot_hours: Number(f.ot_hours) || 0, extra_p: c.extra, advance_p: c.adv,
    status: f.status, paid_on: f.status === "paid" ? f.paid_on : null, note: f.note } }), t("Saved"));
  return (
    <Sheet title={row.id ? row.name : t("Add a person")} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={busy || !f.name.trim() || !f.location_id || !(Number(f.monthly) > 0)} onClick={save}>{busy ? "…" : t("Save")}</Btn>}>
      <Field label={t("Name")}><TextIn value={f.name} onValue={set("name")} /></Field>
      <Field label={t("Shop")}><Select value={f.location_id} onChange={set("location_id")} placeholder="—" options={m.locations.map((l) => ({ value: l.id, label: l.name }))} /></Field>
      <div className="form-grid">
        <Field label={t("Monthly salary ₹")}><NumIn value={f.monthly} onChange={set("monthly")} /></Field>
        <Field label={t("Employee ID")}><TextIn value={f.emp_code} onValue={set("emp_code")} /></Field>
        <Field label={`${t("Days present")} (${t("of")} ${md})`}><NumIn value={f.days} onChange={set("days")} /></Field>
        <Field label={t("Week offs worked")}><NumIn value={f.week_offs} onChange={set("week_offs")} /></Field>
        <Field label={t("Overtime hours")}><NumIn value={f.ot_hours} onChange={set("ot_hours")} /></Field>
        <Field label={t("Duty hours a day")}><NumIn value={f.duty_hours} onChange={set("duty_hours")} /></Field>
        <Field label={t("Advance taken ₹")}><NumIn value={f.advance} onChange={set("advance")} /></Field>
        <Field label={t("Extra ₹")} hint={t("needs a note")}><NumIn value={f.extra} onChange={set("extra")} /></Field>
        {Number(f.extra) > 0 && <Field label={t("Extra is")}><Select value={f.sign} onChange={set("sign")} options={[{ value: "more", label: t("added") }, { value: "less", label: t("taken off") }]} /></Field>}
        <Field label={t("Status")}><Select value={f.status} onChange={set("status")} options={Object.entries(STATUS).map(([value, [label]]) => ({ value, label: t(label) }))} /></Field>
        {f.status === "paid" && <Field label={t("Paid on")}><input type="date" value={f.paid_on} max={businessDate()} onChange={(e) => set("paid_on")(e.target.value)} /></Field>}
      </div>
      <Field label={t("Note")}><TextIn value={f.note} onValue={set("note")} /></Field>
      <KV rows={[
        [t("Days present"), rs0(c.earned)],
        ...(c.off ? [[t("Week offs worked"), rs0(c.off)] as [string, string]] : []),
        ...(c.ot ? [[t("Overtime"), rs0(c.ot)] as [string, string]] : []),
        ...(c.extra ? [[t("Extra"), rs0(c.extra)] as [string, string]] : []),
        [f.status === "not_paid" ? t("Salary, left out of the P&L") : t("Salary, in the P&L"), rs0(c.net), "total"],
        ...(c.adv ? [[t("Advance"), `−${rs0(c.adv)}`] as [string, string]] : []),
        [t("To pay"), rs0(c.net - c.adv), "total"],
      ]} />
      {row.status === "paid" && <div className="paid-line"><Chip tone="ok">{t("paid")} {day(row.paid_on)}</Chip><Btn small disabled={busy} onClick={() => run(() => rpc("mark_salaries", { p_ids: [row.id], p_on: null }), t("Put back to “to pay”"))}>{t("Not paid after all")}</Btn></div>}
      <Err error={error} />
      {row.id && row.status !== "paid" && <Btn kind="danger" small disabled={busy} onClick={() => run(() => rpc("delete_salary", { p_id: row.id }), t("Removed from this month"))}>{t("Remove from this month")}</Btn>}
    </Sheet>
  );
}
