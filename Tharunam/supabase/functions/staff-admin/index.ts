// Staff logins for Tharunam Ops. The only code besides the webhook that holds the service key.
//
// Shop and godown staff share phones, so a login is a short ID plus a 6-digit PIN. Supabase needs an email,
// so the ID becomes <id>@staff.tharunam.app behind the scenes (the app does the same when signing in).
// Only owner and admin may manage staff. Called by Admin > Staff with the signed-in person's token.
// Deploy: supabase functions deploy staff-admin --no-verify-jwt   (the function checks the token itself)
import { admin, callerProfile, cors, Refuse, reply } from "../_shared/http.ts";

export const LOGIN_DOMAIN = "staff.tharunam.app";
const ROLES = ["owner", "finance", "admin", "godown", "store", "discrepancy", "data_entry"];
const LANGS = ["en", "hi", "ta"];

const ok = <T,>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Refuse(r.error.message);
  return r.data;
};
const loginOf = (v: unknown) => {
  const l = String(v ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,30}$/.test(l)) throw new Refuse("Login ID: 3 to 31 letters or digits, no spaces");
  return l;
};
const pinOf = (v: unknown) => {
  const p = String(v ?? "");
  if (!/^\d{6}$/.test(p)) throw new Refuse("PIN must be 6 digits");
  if (/^(\d)\1{5}$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p)) throw new Refuse("Choose a PIN that is harder to guess");
  return p;
};
const roleOf = (v: unknown) => {
  if (typeof v !== "string" || !ROLES.includes(v)) throw new Refuse("Unknown role");
  return v;
};
async function locationsOf(v: unknown): Promise<string[]> {
  const ids = Array.isArray(v) ? v.map(String) : [];
  if (!ids.length) return [];
  const found = ok(await admin.from("locations").select("id").in("id", ids)) as { id: string }[];
  if (found.length !== new Set(ids).size) throw new Refuse("Unknown location");
  return ids;
}
const audit = (by: string, id: string, action: string, detail: Record<string, unknown> = {}) =>
  admin.from("audit_log").insert({ tbl: "profiles", row_id: id, action, new: detail, by_user: by, reason: "staff admin" });

async function list() {
  const profiles = ok(await admin.from("profiles")
    .select("id, full_name, login, role, location_ids, lang, active, created_at").order("full_name")) as Record<string, unknown>[];
  const seen = new Map<string, string | null>();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Refuse(error.message);
    for (const u of data.users) seen.set(u.id, u.last_sign_in_at ?? null);
    if (data.users.length < 1000) break;
  }
  return profiles.map((p) => ({ ...p, last_sign_in_at: seen.get(p.id as string) ?? null }));
}

async function create(me: string, b: Record<string, unknown>) {
  const full_name = String(b.full_name ?? "").trim();
  if (!full_name) throw new Refuse("Name is required");
  const login = loginOf(b.login);
  const role = roleOf(b.role);
  const pin = pinOf(b.pin);
  const location_ids = await locationsOf(b.location_ids);
  if (["store", "godown"].includes(role) && !location_ids.length) throw new Refuse("Choose at least one shop or godown for this person");
  const lang = LANGS.includes(String(b.lang)) ? String(b.lang) : "en";
  const { data, error } = await admin.auth.admin.createUser({
    email: `${login}@${LOGIN_DOMAIN}`, password: pin, email_confirm: true, user_metadata: { full_name },
  });
  if (error) throw new Refuse(/already/i.test(error.message) ? "This login ID is taken" : error.message);
  const id = data.user.id;
  const ins = await admin.from("profiles").insert({ id, full_name, login, role, location_ids, lang });
  if (ins.error) { await admin.auth.admin.deleteUser(id); throw new Refuse(ins.error.message); }
  await audit(me, id, "staff_created", { login, role, location_ids });
  return { id };
}

async function update(me: string, b: Record<string, unknown>) {
  const id = String(b.id ?? "");
  const patch: Record<string, unknown> = {};
  if (b.full_name !== undefined) {
    const n = String(b.full_name).trim();
    if (!n) throw new Refuse("Name is required");
    patch.full_name = n;
  }
  if (b.role !== undefined) {
    if (id === me) throw new Refuse("You cannot change your own role");
    patch.role = roleOf(b.role);
  }
  if (b.location_ids !== undefined) patch.location_ids = await locationsOf(b.location_ids);
  if (b.lang !== undefined && LANGS.includes(String(b.lang))) patch.lang = String(b.lang);
  ok(await admin.from("profiles").update(patch).eq("id", id));
  await audit(me, id, "staff_updated", patch);
  return {};
}

async function resetPin(me: string, b: Record<string, unknown>) {
  const id = String(b.id ?? "");
  const { error } = await admin.auth.admin.updateUserById(id, { password: pinOf(b.pin) });
  if (error) throw new Refuse(error.message);
  await audit(me, id, "pin_reset");
  return {};
}

async function setActive(me: string, b: Record<string, unknown>) {
  const id = String(b.id ?? "");
  const active = b.active === true;
  if (id === me && !active) throw new Refuse("You cannot switch off your own login");
  // the ban stops new sign-ins; profiles.active stops reads at once
  const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
  if (error) throw new Refuse(error.message);
  ok(await admin.from("profiles").update({ active }).eq("id", id));
  await audit(me, id, active ? "staff_reactivated" : "staff_deactivated");
  return {};
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  try {
    const me = await callerProfile(req);
    // Nawaz's role (discrepancy) has full admin rights for now, like my_role() in the database
    if (!["owner", "admin", "discrepancy"].includes(me.role)) throw new Refuse("Only an owner or admin can manage staff", 403);
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (b.action) {
      case "list": return reply({ staff: await list() });
      case "create": return reply(await create(me.id, b));
      case "update": return reply(await update(me.id, b));
      case "reset_pin": return reply(await resetPin(me.id, b));
      case "set_active": return reply(await setActive(me.id, b));
      default: throw new Refuse("Unknown action");
    }
  } catch (e) {
    const status = e instanceof Refuse ? e.status : 500;
    return reply({ error: (e as Error).message }, status);
  }
});
