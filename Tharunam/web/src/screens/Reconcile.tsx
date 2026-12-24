// Every current bill by where it stands: checks to settle, waiting on the vendor, ready to reconcile, done.
// The office works down "To settle" and "Waiting"; a bill moves on by itself as its checks are settled.
import { useState } from "react";
import { useMasters } from "../data";
import { addDays, businessDate, day, go, q, rpc, rs0, sb, useLive, useLoad, useMe, useT, type Row } from "../lib";
import { issueText } from "../recon";
import { Btn, Chip, Empty, Err, Loading, Page, Select, Stat, Tabs, toast } from "../ui";

const TABS = ["settle", "waiting", "ready", "shop", "done"] as const;
const STAGE_OF: Record<string, string> = { settle: "open", waiting: "following", ready: "ready", shop: "to_receive", done: "reconciled" };

export default function Reconcile({ tab = "settle" }: { tab?: string }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const [vendor, setVendor] = useState("");
  const today = businessDate();
  const { data, error, reload } = useLoad(async () => {
    const [current, done] = await Promise.all([
      q<Row[]>(sb.from("bill_recon").select("*").neq("stage", "reconciled").order("bill_date", { ascending: true }).limit(1000)),
      q<Row[]>(sb.from("bill_recon").select("*").eq("stage", "reconciled").gte("reconciled_at", `${addDays(today, -30)}T00:00:00`)
        .order("reconciled_at", { ascending: false }).limit(300)),
    ]);
    const rows = [...current, ...done];
    const busy = rows.filter((r) => r.stage === "open" || r.stage === "following").map((r) => r.bill_id).slice(0, 300);
    const [issues, lines] = busy.length ? await Promise.all([
      q<Row[]>(sb.from("bill_issues").select("*").in("bill_id", busy).neq("status", "resolved").order("line_no")),
      q<Row[]>(sb.from("purchase_bill_lines").select("bill_id, line_no, item_id, item_text, qty, rate_p, amount_p, hand_mark").in("bill_id", busy)),
    ]) : [[], []];
    return { rows, issues, lines };
  }, [today]);
  useLive(["bill_issues", "purchase_bills", "claims"], reload);

  if (error) return <Page title={t("Reconcile bills")} back=""><Err error={error} /></Page>;
  if (!data) return <Page title={t("Reconcile bills")} back=""><Loading /></Page>;
  const all = data.rows.filter((r) => !vendor || r.vendor_id === vendor);
  const count = (s: string) => all.filter((r) => r.stage === s).length;
  const overdue = all.filter((r) => r.overdue_n > 0).length;
  const atStake = all.filter((r) => r.stage === "open" || r.stage === "following").reduce((s, r) => s + Number(r.at_stake_p) + Number(r.claims_p), 0);
  const rows = all.filter((r) => r.stage === STAGE_OF[tab])
    .sort((a, b) => (tab === "waiting" ? (b.overdue_n - a.overdue_n) || String(a.next_due).localeCompare(String(b.next_due)) : 0));
  const vendorsHere = [...new Set(data.rows.map((r) => r.vendor_id).filter(Boolean))].map((id) => m.byId.get(id)).filter(Boolean) as Row[];

  return (
    <Page title={t("Reconcile bills")} back="">
      <div className="stats">
        <Stat label={t("Bills to settle")} value={count("open")} tone={count("open") ? "bad" : "ok"} />
        <Stat label={t("Waiting on vendors")} value={count("following")} sub={overdue ? `${overdue} ${t("late")}` : undefined} tone={overdue ? "bad" : undefined} />
        <Stat label={t("At stake")} value={rs0(atStake)} />
      </div>
      <Tabs value={tab} onChange={(x) => go(`reconcile/${x}`)} tabs={[
        { id: "settle", label: t("To settle"), badge: count("open") },
        { id: "waiting", label: t("Waiting on vendor"), badge: count("following") },
        { id: "ready", label: t("Ready"), badge: count("ready") },
        { id: "shop", label: t("Not ticked"), badge: count("to_receive") },
        { id: "done", label: t("Done") },
      ]} />
      {vendorsHere.length > 1 && (
        <div className="filters">
          <Select value={vendor} onChange={setVendor} placeholder={t("All vendors")} label={t("Vendor")}
                  options={vendorsHere.sort((a, b) => a.name.localeCompare(b.name)).map((v) => ({ value: v.id, label: v.name }))} />
        </div>
      )}
      <p className="muted small">{t({
        settle: "Each bill has something to check or to take up with the vendor. Open it to settle.",
        waiting: "Asked the vendor or claimed from them. Late ones first.",
        ready: "Goods ticked and every check settled. Reconcile to confirm them.",
        shop: "Photographed, but the shop has not ticked what came.",
        done: "Reconciled in the last 30 days.",
      }[tab as (typeof TABS)[number]] ?? "")}</p>
      {!rows.length ? <Empty>{tab === "settle" ? t("Nothing to settle. 👍") : t("No bills here.")}</Empty> : (
        <ul className="cards">
          {rows.map((r) => <BillCard key={r.bill_id} r={r} issues={data.issues.filter((i) => i.bill_id === r.bill_id)}
                                     lines={data.lines.filter((l) => l.bill_id === r.bill_id)} canReconcile={["owner", "admin", "finance", "data_entry"].includes(me.role)} onDone={reload} />)}
        </ul>
      )}
    </Page>
  );
}

function BillCard({ r, issues, lines, canReconcile, onDone }: { r: Row; issues: Row[]; lines: Row[]; canReconcile: boolean; onDone: () => void }) {
  const t = useT();
  const m = useMasters();
  const [busy, setBusy] = useState(false);
  const first = issues.find((i) => i.status === "open") ?? issues[0];
  lines = lines.map((l) => ({ ...l, base_unit: m.byId.get(l.item_id)?.base_unit }));
  const reconcile = async () => {
    setBusy(true);
    try { await rpc("reconcile_bill", { p_bill: r.bill_id }); toast(t("Reconciled")); onDone(); }
    catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  return (
    <li className="card bill-card">
      <a href={`#/bill/${r.bill_id}`} className="bill-card-link">
        <span className="bill-card-top">
          <strong>{m.byId.get(r.vendor_id)?.name ?? r.vendor_text ?? t("Unknown vendor")}</strong>
          <span className="amt">{rs0(r.total_p)}</span>
        </span>
        <span className="muted small">{t("Bill")} {r.bill_no ?? "—"} · {day(r.bill_date)} · {m.byId.get(r.location_id)?.name ?? "?"}</span>
        {first && <span className="issue-line">{issueText(first, lines)}{issues.length > 1 ? ` ${t("+")}${issues.length - 1} ${t("more")}` : ""}</span>}
        <span className="flagchips">
          {r.overdue_n > 0 && <Chip tone="bad">{t("Vendor late")} · {t("due")} {day(r.next_due)}</Chip>}
          {r.overdue_n === 0 && r.next_due && <Chip tone="info">{t("Answer due")} {day(r.next_due)}</Chip>}
          {r.at_stake_p > 0 && <Chip tone="wait">{rs0(r.at_stake_p)} {t("at stake")}</Chip>}
          {r.claims_n > 0 && <Chip tone="info">{r.claims_n} {t("claim(s)")} {rs0(r.claims_p)}</Chip>}
          {r.stage === "reconciled" && <Chip tone={r.paid ? "ok" : "none"}>{r.paid ? t("Paid") : t("Not paid")}</Chip>}
        </span>
      </a>
      {r.stage === "ready" && canReconcile && <Btn kind="primary" small disabled={busy} onClick={reconcile}>{busy ? "…" : t("Reconcile")}</Btn>}
    </li>
  );
}
