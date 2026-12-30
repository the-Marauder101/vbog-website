// Salaries, in their own section: one row per person per month per shop. What each person earned goes to the P&L;
// the advance only lowers what is left to pay. Names and pay are for the owner and the accountant; the database enforces it.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, csv, day, download, monthStart, q, rpc, rs0, sb, toPaise, useLoad, useMe, useT, type Row } from "../lib";
import { Btn, Chip, Empty, Err, Field, Icon, KV, Loading, NumIn, Page, Section, Select, Sheet, Stat, Table, TextIn, toast, type Tone } from "../ui";

const STATUS: Record<string, [string, Tone]> = { due: ["to pay", "wait"], hold: ["on hold", "bad"], paid: ["paid", "ok"], not_paid: ["will not be paid", "none"] };
const rupees = (v: unknown) => Number(v ?? 0) / 100;
const num = (v: unknown) => String(Number(v ?? 0));
const shift = (month: string, by: number) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10); };
const daysIn = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const cost = (l: Row[]) => l.filter((r) => r.status !== "not_paid").reduce((s, r) => s + Number(r.net_p), 0);
const left = (l: Row[]) => l.filter((r) => r.status === "due" || r.status === "hold").reduce((s, r) => s + Number(r.payable_p), 0);

export default function Salaries() {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const [month, setMonth] = useState(shift(monthStart(businessDate()), -1));
  const [edit, setEdit] = useState<Row | null>(null);
  const [pay, setPay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = me.role === "owner" || me.role === "finance";
  const { data, error, reload } = useLoad(async () => (allowed ? q<Row[]>(sb.from("salaries").select("*").eq("month", month).order("emp_code", { nullsFirst: false }).order("name")) : []), [month, allowed]);
  if (!allowed) return <Page title={t("Salaries")} back=""><Empty>{t("Only the owner and the accountant can open salaries.")}</Empty></Page>;
  const rows = data ?? [];
  const places = m.locations.filter((l) => rows.some((r) => r.location_id === l.id));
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
    <Page title={t("Salaries")} back="">
      <div className="filters">
        <input type="month" value={month.slice(0, 7)} onChange={(e) => e.target.value && setMonth(`${e.target.value}-01`)} aria-label={t("Month")} />
        <Btn small kind="primary" onClick={() => setEdit({ month, days: daysIn(month), duty_hours: 10, status: "due" })}><Icon name="add" size={20} /> {t("Person")}</Btn>
        {rows.length > 0 && <Btn small onClick={sheet}>CSV</Btn>}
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
            <Stat label={t("Salary cost, in the P&L")} value={rs0(cost(rows))} />
            <Stat label={t("Advances taken")} value={rs0(rows.reduce((s, r) => s + Number(r.advance_p), 0))} />
            <Stat label={t("Left to pay")} value={rs0(left(rows))} tone={left(rows) > 0 ? "wait" : "ok"} />
          </div>
          {places.map((l) => {
            const list = rows.filter((r) => r.location_id === l.id);
            const due = list.filter((r) => r.status === "due" && Number(r.net_p) > 0);
            return (
              <Section key={l.id} title={l.name} right={<strong>{rs0(cost(list))}</strong>}>
                <Table rows={list} onRow={setEdit} cols={[
                  { k: "name", h: t("Name"), f: (v, r) => <>{String(v)} <Chip tone={STATUS[String(r.status)][1]}>{t(STATUS[String(r.status)][0])}</Chip>{r.note && <><br /><small className="muted">{String(r.note)}</small></>}</> },
                  { k: "days", h: t("Days"), cls: "n", f: (v, r) => <>{num(v)}{Number(r.week_offs) > 0 && ` + ${num(r.week_offs)}`}</> },
                  { k: "net_p", h: t("Salary"), cls: "n", f: (v) => rs0(v) },
                  { k: "advance_p", h: t("Advance"), cls: "n", f: (v) => (Number(v) ? `−${rs0(v)}` : "—") },
                  { k: "payable_p", h: t("To pay"), cls: "n", f: (v) => <strong>{rs0(v)}</strong> },
                ]} />
                {due.length > 0 && <Btn small onClick={() => setPay(l.id)}><Icon name="check" size={20} /> {t("Mark paid")}: {due.length} · {rs0(left(due))}</Btn>}
              </Section>
            );
          })}
          <p className="muted small">{t("“29 + 1” means 29 days present and 1 week off worked. The P&L takes the salary before the advance is taken off.")}</p>
        </>
      )}
      {edit && <Person row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {pay && <PayShop month={month} id={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); reload(); }} />}
    </Page>
  );
}

function PayShop({ month, id, onClose, onDone }: { month: string; id: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const [on, setOn] = useState(businessDate());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError("");
    try { const n = await rpc<number>("pay_salaries", { p_month: month, p_location: id, p_on: on }); toast(`${n} ${t("marked paid")}`); onDone(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Sheet title={`${t("Mark paid")}: ${m.byId.get(id)?.name}`} onClose={onClose} footer={<Btn kind="primary" className="block" disabled={busy || !on} onClick={save}>{t("Mark paid")}</Btn>}>
      <p>{t("Everyone in this shop who is still to be paid. People on hold are left out. This only records it: no money moves.")}</p>
      <Field label={t("Paid on")}><input type="date" value={on} max={businessDate()} onChange={(e) => setOn(e.target.value)} /></Field>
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
      {row.paid_on && <p className="muted small">{t("Paid on")} {day(row.paid_on)}</p>}
      <Err error={error} />
      {row.id && row.status !== "paid" && <Btn kind="danger" small disabled={busy} onClick={() => run(() => rpc("delete_salary", { p_id: row.id }), t("Removed from this month"))}>{t("Remove from this month")}</Btn>}
    </Sheet>
  );
}
