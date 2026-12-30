// Claims: every short, missing, wrong, damaged or overbilled line, against a vendor or the godown, until it is closed.
import { useState } from "react";
import { useMasters } from "../data";
import { CLAIM_SELECT, ClaimCard, ClaimSheet, REASON } from "../claim";
import { csv, download, q, rs, sb, useLive, useLoad, useT, type Row } from "../lib";
import { Btn, Err, Loading, Page, Stat, Tabs } from "../ui";

export default function Claims() {
  const t = useT();
  const m = useMasters();
  const [tab, setTab] = useState("open");
  const { data } = useClaims(tab === "open");
  const exportCsv = () => download("claims.csv", csv(data ?? [], [
    ["raised_at", "Raised"], ["against", "Against"], ["vendor_id", "Vendor", (v) => m.byId.get(String(v))?.name ?? ""],
    ["location_id", "Shop", (v) => m.byId.get(String(v))?.name ?? ""], ["item_id", "Item", (v) => m.byId.get(String(v))?.name ?? ""],
    ["qty_short", "Qty"], ["value_p", "Value ₹", (v) => Number(v) / 100], ["reason", "Reason", (v) => REASON[String(v)]?.[0] ?? v], ["status", "Status"], ["due_on", "Promised by"], ["credit_note_ref", "Credit note"], ["note", "Note"]]));
  return (
    <Page title={t("Claims", "क्लेम", "கோரிக்கைகள்")} back="" right={<Btn small onClick={exportCsv}>CSV</Btn>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "open", label: t("Open", "खुले", "திறந்தவை"), badge: tab === "open" ? data?.length : undefined }, { id: "closed", label: t("Closed", "बंद", "முடிந்தவை") }]} />
      <ClaimList key={tab} open={tab === "open"} stats />
    </Page>
  );
}

function useClaims(open: boolean, places?: string[]) {
  const r = useLoad(() => {
    let x = sb.from("claims").select(CLAIM_SELECT).in("status", open ? ["open", "sent"] : ["credited", "written_off", "received"]);
    if (places) x = x.in("location_id", places);
    return q<Row[]>(x.order("raised_at", { ascending: false }).limit(300));
  }, [open, places?.join(",")]);
  useLive(["claims"], r.reload);
  return r;
}

export function ClaimList({ open = true, places, stats, empty }: { open?: boolean; places?: string[]; stats?: boolean; empty?: string }) {
  const t = useT();
  const { data, error, reload } = useClaims(open, places);
  const [pick, setPick] = useState<Row | null>(null);
  const { data: sla } = useLoad(() => q<Row | null>(sb.from("settings").select("value").eq("key", "claim_sla_hours").maybeSingle()), []);
  const slaH = Number(sla?.value ?? 48);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  const old = new Set(data.filter((c) => c.status === "open" && Date.now() - new Date(c.raised_at).getTime() > slaH * 3600e3).map((c) => c.id));
  return (
    <>
      {stats && open && data.length > 0 && (
        <div className="stats">
          <Stat label={t("Open value")} value={rs(data.reduce((s, c) => s + Number(c.value_p), 0))} />
          <Stat label={`${t("Nobody asked yet, over")} ${slaH} h`} value={old.size} tone={old.size ? "bad" : "ok"} />
          <Stat label={t("Against godown")} value={data.filter((c) => c.against === "godown").length} />
        </div>
      )}
      {!data.length ? <p className="empty">{empty ?? (open ? t("Nothing missing.", "कुछ बाकी नहीं।", "எதுவும் விடுபடவில்லை.") : t("None closed yet."))}</p>
        : <ul className="cards">{data.map((c) => <li key={c.id}><ClaimCard c={c} late={old.has(c.id)} onPick={() => setPick(c)} /></li>)}</ul>}
      {pick && <ClaimSheet claim={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
    </>
  );
}
