// Claims (Nawaz): every short, missing, wrong or damaged line, against a vendor or the godown, until credited.
import { useState } from "react";
import { useMasters } from "../data";
import { csv, download, nm, q, rpc, rs, sb, useLang, useLive, useLoad, useMe, useT, when, type Row } from "../lib";
import { Btn, Chip, Err, Field, Loading, Page, Sheet, Stat, Tabs, TextIn, toast } from "../ui";

const REASON: Record<string, string> = { short: "Short", not_received: "Not received", wrong_item: "Wrong item", damaged: "Damaged", overbilled: "Overbilled", price_mismatch: "Price mismatch" };

export default function Claims() {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const [tab, setTab] = useState("open");
  const [pick, setPick] = useState<Row | null>(null);
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("claims")
    .select("*, purchase_bills(bill_no, bill_date), purchase_bill_lines(bill_id, purchase_bills(bill_no, bill_date)), transfer_lines(transfer_id, transfers(transfer_no, transfer_date))")
    .in("status", tab === "open" ? ["open", "sent"] : ["credited", "written_off"]).order("raised_at", { ascending: false }).limit(300)), [tab]);
  useLive(["claims"], reload);
  const { data: sla } = useLoad(() => q<Row | null>(sb.from("settings").select("value").eq("key", "claim_sla_hours").maybeSingle()), []);
  const slaH = Number(sla?.value ?? 48);

  const rows = data ?? [];
  const old = rows.filter((c) => c.status === "open" && Date.now() - new Date(c.raised_at).getTime() > slaH * 3600e3);
  const exportCsv = () => download("claims.csv", csv(rows, [
    ["raised_at", "Raised"], ["against", "Against"], ["vendor_id", "Vendor", (v) => m.byId.get(String(v))?.name ?? ""],
    ["location_id", "Shop", (v) => m.byId.get(String(v))?.name ?? ""], ["item_id", "Item", (v) => m.byId.get(String(v))?.name ?? ""],
    ["qty_short", "Qty"], ["value_p", "Value ₹", (v) => Number(v) / 100], ["reason", "Reason"], ["status", "Status"], ["credit_note_ref", "Credit note"], ["note", "Note"]]));

  return (
    <Page title={t("Claims", "क्लेम", "கோரிக்கைகள்")} back="" right={<Btn small onClick={exportCsv}>CSV</Btn>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "open", label: t("Open"), badge: tab === "open" ? rows.length : undefined }, { id: "closed", label: t("Closed") }]} />
      {tab === "open" && data && (
        <div className="stats">
          <Stat label={t("Open value")} value={rs(rows.reduce((s, c) => s + Number(c.value_p), 0))} />
          <Stat label={t(`Older than ${slaH} h`)} value={old.length} tone={old.length ? "bad" : "ok"} />
          <Stat label={t("Against godown")} value={rows.filter((c) => c.against === "godown").length} />
        </div>
      )}
      <Err error={error} />
      {!data ? <Loading /> : (
        <ul className="cards">
          {rows.map((c) => {
            const it = m.byId.get(c.item_id);
            const ref = c.against === "vendor"
              ? `${m.byId.get(c.vendor_id)?.name ?? "?"} · ${t("bill")} ${c.purchase_bill_lines?.purchase_bills?.bill_no ?? c.purchase_bills?.bill_no ?? ""}`
              : `${t("Godown")} · #${c.transfer_lines?.transfers?.transfer_no ?? ""}`;
            const late = old.includes(c);
            return (
              <li key={c.id}>
                <button type="button" className="card link" onClick={() => setPick(c)}>
                  <strong>{it ? `${nm(lang, it)} · ` : `${t("Whole bill")} · `}{Number(c.qty_short) > 0 ? `${Number(c.qty_short)} ${it?.base_unit ?? ""} · ` : ""}{rs(c.value_p)}</strong>
                  <span>{ref}</span>
                  <span className="muted">{m.byId.get(c.location_id)?.name} · {when(c.raised_at)}{c.owner_id === me.id ? ` · ${t("yours")}` : ""}</span>
                  <span>
                    <Chip tone={c.status === "credited" ? "ok" : c.status === "sent" ? "info" : late ? "bad" : "wait"}>{t(c.status === "open" ? (late ? "Open · late" : "Open") : c.status === "sent" ? "Sent to vendor" : c.status === "credited" ? "Credited" : "Written off")}</Chip>
                    {" "}<Chip>{t(REASON[c.reason] ?? c.reason)}</Chip>
                  </span>
                  {c.note && <span className="muted">“{c.note}”</span>}
                </button>
              </li>
            );
          })}
          {!rows.length && <p className="empty">{t("No claims here.")}</p>}
        </ul>
      )}
      {pick && <Act claim={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
    </Page>
  );
}

function Act({ claim, onClose, onDone }: { claim: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [ref, setRef] = useState(claim.credit_note_ref ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = async (status: string) => {
    setBusy(true); setError("");
    try { await rpc("set_claim", { p_claim: claim.id, p_status: status, p_ref: ref || null, p_note: note || null }); toast(t("Saved")); onDone(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("Claim")} onClose={onClose}>
      <p>{rs(claim.value_p)} · {t(REASON[claim.reason] ?? claim.reason)}</p>
      {(claim.bill_id ?? claim.purchase_bill_lines?.bill_id) && <p><a href={`#/bill/${claim.bill_id ?? claim.purchase_bill_lines.bill_id}`}>{t("Open the bill")}</a></p>}
      <Field label={t("Credit note / reference")}><TextIn value={ref} onValue={setRef} /></Field>
      <Field label={t("Note")}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
      <div className="row-btns">
        <Btn disabled={busy} onClick={() => set("sent")}>{t("Sent to vendor")}</Btn>
        <Btn kind="primary" disabled={busy} onClick={() => set("credited")}>{t("Credited")}</Btn>
        <Btn kind="danger" disabled={busy || !note} onClick={() => set("written_off")} title={t("Give a note first")}>{t("Write off")}</Btn>
        {claim.status !== "open" && <Btn disabled={busy} onClick={() => set("open")}>{t("Re-open")}</Btn>}
      </div>
    </Sheet>
  );
}
