// Staff logins: a short ID and a 6-digit PIN per person, a role, and the shops or godowns they work at.
import { useState } from "react";
import { roleName } from "../App";
import { useMasters } from "../data";
import { fn, LANGS, useLoad, useMe, useT, when, type Row } from "../lib";
import { Btn, Chip, Choice, Err, Field, Loading, Page, Select, Sheet, Table, TextIn, toast, Icon } from "../ui";

const ROLES = ["store", "godown", "discrepancy", "data_entry", "finance", "admin", "owner"];
const ROLE_HELP: Record<string, string> = {
  store: "Signs deliveries, orders from the godown, logs wastage, counts stock and cash, for their own shop only",
  godown: "Sends goods to shops, orders from vendors, signs vendor deliveries at the godown",
  discrepancy: "Everything an admin can do. New claims are put in their name",
  data_entry: "Checks bills and enters what the photo read could not",
  finance: "Bills, paper bills, payments, vendor statements and downloads",
  admin: "Sets up shops, items, vendors and staff",
  owner: "Everything, including prices and overrides",
};
const needsPlaces = (r: string) => r === "store" || r === "godown";

export default function Staff() {
  const t = useT();
  const m = useMasters();
  const { data, error, reload } = useLoad(() => fn<{ staff: Row[] }>("staff-admin", { action: "list" }).then((r) => r.staff), []);
  const [edit, setEdit] = useState<Row | null>(null);
  const [showOff, setShowOff] = useState(false);
  const places = (ids: string[]) => (ids ?? []).map((id) => m.byId.get(id)?.name ?? "?").join(", ");
  const rows = (data ?? []).filter((s) => showOff || s.active);
  return (
    <Page title={t("Staff logins")} back="admin" right={<Btn small kind="primary" onClick={() => setEdit({})}><Icon name="add" size={20} /> {t("Add")}</Btn>}>
      <Err error={error} />
      <label className="check"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> {t("Show switched-off logins")}</label>
      {!data ? <Loading /> : <Table rows={rows} onRow={setEdit} empty={t("No staff yet.")} cols={[
        { k: "full_name", h: t("Name") }, { k: "login", h: t("Login ID") }, { k: "role", p: "bare", h: t("Role"), f: (v) => t(roleName(String(v))) },
        { k: "location_ids", p: "bare", h: t("Places"), f: (v, r) => (needsPlaces(r.role) ? places(v as string[]) : t("All")) },
        { k: "last_sign_in_at", h: t("Last signed in"), f: (v) => (v ? when(v) : "—") },
        { k: "active", p: "amount", h: "", f: (v) => (v ? <Chip tone="ok">{t("On")}</Chip> : <Chip tone="bad">{t("Off")}</Chip>) },
      ]} />}
      {edit && <Person row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

function Person({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const me = useMe();
  const m = useMasters();
  const isNew = !row.id;
  const [v, setV] = useState({ full_name: row.full_name ?? "", login: row.login ?? "", role: row.role ?? "store", lang: row.lang ?? "en",
    location_ids: (row.location_ids ?? []) as string[], pin: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call = async (body: Row, msg: string) => {
    setBusy(true); setError("");
    try { await fn("staff-admin", body); toast(msg); onDone(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const toggle = (id: string) => setV({ ...v, location_ids: v.location_ids.includes(id) ? v.location_ids.filter((x) => x !== id) : [...v.location_ids, id] });
  const placeList = m.locations.filter((l) => l.active && (v.role === "godown" ? l.type !== "shop" : true));
  const save = () => isNew
    ? call({ action: "create", ...v, location_ids: needsPlaces(v.role) ? v.location_ids : [] }, t("Login made. Give them the ID and PIN."))
    : call({ action: "update", id: row.id, full_name: v.full_name, role: row.id === me.id ? undefined : v.role, lang: v.lang,
             location_ids: needsPlaces(v.role) ? v.location_ids : [] }, t("Saved"));
  return (
    <Sheet title={isNew ? t("New login") : row.full_name} onClose={onClose}
      footer={<Btn kind="primary" className="block" disabled={busy || !v.full_name || (isNew && (!v.login || v.pin.length !== 6))} onClick={save}>{t("Save")}</Btn>}>
      <Field label={t("Name")}><TextIn value={v.full_name} onValue={(x) => setV({ ...v, full_name: x })} /></Field>
      {isNew
        ? <Field label={t("Login ID")} hint={t("Short, no spaces, e.g. kathipara1 or ravi")}><TextIn value={v.login} autoCapitalize="none" onValue={(x) => setV({ ...v, login: x.toLowerCase().replace(/\s/g, "") })} /></Field>
        : <p className="muted">{t("Login ID")}: <strong>{row.login}</strong></p>}
      {isNew && <Field label={t("6-digit PIN")} hint={t("Not 123456 or 111111")}><TextIn inputMode="numeric" maxLength={6} value={v.pin} onValue={(x) => setV({ ...v, pin: x.replace(/\D/g, "") })} /></Field>}
      <Field label={t("Role")} hint={t(ROLE_HELP[v.role])}>
        {row.id === me.id ? <span>{t(roleName(v.role))} <span className="muted small">({t("you cannot change your own role")})</span></span>
          : <Select value={v.role} onChange={(x) => setV({ ...v, role: x })} options={ROLES.filter((r) => r !== "owner" || me.role === "owner").map((r) => ({ value: r, label: t(roleName(r)) }))} />}
      </Field>
      {needsPlaces(v.role) && (
        <div className="field" role="group" aria-label={t("Works at")}>
          <span className="label">{t("Works at")}</span>
          <div className="checks">{placeList.map((l) => (
            <label key={l.id} className="check"><input type="checkbox" checked={v.location_ids.includes(l.id)} onChange={() => toggle(l.id)} /> {l.name}</label>
          ))}</div>
        </div>
      )}
      <Field label={t("Language")}><Choice value={v.lang} onChange={(x) => setV({ ...v, lang: x })} options={LANGS.map((l) => ({ value: l.id, label: l.label }))} cols={3} /></Field>
      <Err error={error} />
      {!isNew && <ResetPin id={row.id} busy={busy} onReset={(pin) => call({ action: "reset_pin", id: row.id, pin }, t("PIN changed"))} />}
      {!isNew && row.id !== me.id && (
        <Btn kind={row.active ? "danger" : ""} disabled={busy} onClick={() => call({ action: "set_active", id: row.id, active: !row.active }, row.active ? t("Login switched off") : t("Login switched on"))}>
          {row.active ? t("Switch off this login") : t("Switch this login back on")}
        </Btn>
      )}
      {!isNew && <p className="muted small">{t("Made")} {when(row.created_at)}</p>}
    </Sheet>
  );
}

function ResetPin({ busy, onReset }: { id: string; busy: boolean; onReset: (pin: string) => void }) {
  const t = useT();
  const [pin, setPin] = useState("");
  return (
    <section className="section">
      <h3>{t("New PIN")}</h3>
      <div className="filters">
        <TextIn inputMode="numeric" maxLength={6} value={pin} aria-label={t("New PIN")} onValue={(x) => setPin(x.replace(/\D/g, ""))} />
        <Btn small disabled={busy || pin.length !== 6} onClick={() => onReset(pin)}>{t("Change PIN")}</Btn>
      </div>
    </section>
  );
}
