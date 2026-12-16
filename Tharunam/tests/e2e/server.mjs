// Local stand-in for the parts of Supabase that are not Postgres, for the end-to-end check only.
// Serves web/dist, passes /rest/v1 to PostgREST, and fakes auth (three fixed logins), the photo bucket (in memory)
// and the three edge functions. bill-extract returns a fixed reading instead of calling Claude, then saves it
// through apply_extract exactly as the real function does. Node built-ins only.
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 54321, REST = "http://127.0.0.1:3001";
const SECRET = process.env.JWT_SECRET ?? "e2e-local-secret-not-for-production-0123456789";
const DIST = fileURLToPath(new URL("../../web/dist/", import.meta.url));
export const USERS = {
  "owner@staff.tharunam.app": { id: "00000000-0000-0000-0000-00000000e001", pin: "482915" },
  "mchk@staff.tharunam.app": { id: "00000000-0000-0000-0000-00000000e002", pin: "739204" },
  "godown@staff.tharunam.app": { id: "00000000-0000-0000-0000-00000000e003", pin: "615380" },
};
const b64 = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
const sign = (claims) => {
  const head = b64({ alg: "HS256", typ: "JWT" }), body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url")}`;
};
const claimsOf = (req) => {
  const tok = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const [h, p, s] = tok.split(".");
  if (!s || createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  return JSON.parse(Buffer.from(p, "base64url").toString());
};
const ANON = sign({ role: "anon", iss: "e2e", exp: 4102444800 });
const SERVICE = sign({ role: "service_role", iss: "e2e", exp: 4102444800 });
const userOf = (email) => ({ id: USERS[email].id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = (email) => {
  const now = Math.floor(Date.now() / 1000);
  return { access_token: sign({ sub: USERS[email].id, role: "authenticated", aud: "authenticated", email, exp: now + 3600 }),
    token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: Buffer.from(email).toString("base64url"), user: userOf(email) };
};

const photos = new Map();
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const send = (res, status, body, type = "application/json") => {
  res.writeHead(status, { ...CORS, "content-type": type });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const bodyOf = (req) => new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
const rest = (path, { method = "GET", token = SERVICE, body } = {}) =>
  fetch(`${REST}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) })
    .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.message ?? r.statusText); return j; });

// What the photo reader would return for a Vethaa Foods milk delivery (two lines, one of them coffee).
const READING = {
  vendor: "Vethaa Foods", billed_to: "Tharunam Food Ventures", bill_no: "E2E-101", bill_date: null, mode: "credit",
  printed_total: 6420, tax_total: 0, delivery_charge: 0, round_off: 0, closing_balance: null,
  lines: [
    { item: "FCM 3000 ML (22 nos / 5 crates)", unit: "l", qty: 66, rate: 70, amount: 4620, gst_pct: null, hand_mark: null, unsure: false },
    { item: "Coffee Powder", unit: "kg", qty: 2, rate: 900, amount: 1800, gst_pct: null, hand_mark: null, unsure: false },
  ],
  handwritten: false, notes: null, model: "e2e-fixed-reading",
};

async function functions(name, req, res, url) {
  const raw = await bodyOf(req);
  if (name === "petpooja-webhook") {
    const payload = raw.length ? JSON.parse(raw.toString()) : {};
    const r = await rest("/rpc/ingest_petpooja", { method: "POST", body: { p_token: url.searchParams.get("t") ?? "", p_payload: payload } });
    return send(res, r?.success === "1" ? 200 : 401, r);
  }
  const who = claimsOf(req);
  if (!who?.sub) return send(res, 401, { error: "Sign in again" });
  const token = req.headers.authorization.replace(/^Bearer /, "");
  const b = JSON.parse(raw.toString() || "{}");
  if (name === "bill-extract") {
    const bill = (await rest(`/purchase_bills?id=eq.${b.bill_id}&select=id,bill_date`, { token }))[0];
    if (!bill) return send(res, 404, { error: "No such bill" });
    const x = { ...READING, bill_date: bill.bill_date };
    const flags = await rest("/rpc/apply_extract", { method: "POST", token, body: { p_bill: b.bill_id, p_x: x } });
    return send(res, 200, { bill_id: b.bill_id, flags, extract: x });
  }
  if (name === "staff-admin") {
    const me = (await rest(`/profiles?id=eq.${who.sub}&select=role`))[0];
    if (!["owner", "admin"].includes(me?.role)) return send(res, 403, { error: "Only an owner or admin can manage staff" });
    if (b.action === "list") return send(res, 200, { staff: await rest("/profiles?select=id,full_name,login,role,location_ids,lang,active,created_at&order=full_name") });
    return send(res, 400, { error: "Not in the local stand-in" });
  }
  send(res, 404, { error: "No such function" });
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (req.method === "OPTIONS") return send(res, 204, "");
    if (p === "/health") return send(res, 200, "ok", "text/plain");
    if (p === "/config.js") return send(res, 200, `window.TH_CONFIG = ${JSON.stringify({ supabaseUrl: `http://127.0.0.1:${PORT}`, supabaseAnonKey: ANON })};`, "text/javascript");
    if (p.startsWith("/rest/v1/")) {
      const headers = {};
      for (const k of ["authorization", "prefer", "accept", "content-type", "range", "range-unit", "accept-profile", "content-profile"]) if (req.headers[k]) headers[k] = req.headers[k];
      const body = ["GET", "HEAD"].includes(req.method) ? undefined : await bodyOf(req);
      const r = await fetch(`${REST}${p.slice(8)}${url.search}`, { method: req.method, headers, body });
      const out = Buffer.from(await r.arrayBuffer());
      const h = { ...CORS }; for (const k of ["content-type", "content-range", "preference-applied"]) if (r.headers.get(k)) h[k] = r.headers.get(k);
      res.writeHead(r.status, h); return res.end(out);
    }
    if (p === "/auth/v1/token") {
      const b = JSON.parse((await bodyOf(req)).toString() || "{}");
      const email = url.searchParams.get("grant_type") === "refresh_token" ? Buffer.from(b.refresh_token ?? "", "base64url").toString() : String(b.email ?? "").toLowerCase();
      if (!USERS[email] || (url.searchParams.get("grant_type") === "password" && USERS[email].pin !== b.password))
        return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials" });
      return send(res, 200, session(email));
    }
    if (p === "/auth/v1/user") { const c = claimsOf(req); return c?.email ? send(res, 200, userOf(c.email)) : send(res, 401, { msg: "bad token" }); }
    if (p === "/auth/v1/logout") return send(res, 204, "");
    if (p.startsWith("/storage/v1/object/sign/bills/")) {
      const key = decodeURIComponent(p.slice("/storage/v1/object/sign/bills/".length));
      if (req.method === "POST") return send(res, 200, { signedURL: `/object/sign/bills/${encodeURI(key)}?token=e2e` });
      const f = photos.get(key); return f ? send(res, 200, f.data, f.type) : send(res, 404, { error: "not found" });
    }
    if (p.startsWith("/storage/v1/object/bills/")) {
      if (!claimsOf(req)?.sub) return send(res, 401, { error: "Sign in again" });
      const key = decodeURIComponent(p.slice("/storage/v1/object/bills/".length));
      let data = await bodyOf(req), type = req.headers["content-type"] ?? "image/jpeg";
      const m = /multipart\/form-data; boundary=(.+)$/.exec(type);
      if (m) {   // supabase-js sends a Blob as a form: keep only the file part
        const bound = Buffer.from(`--${m[1]}`);
        for (let at = data.indexOf(bound); at >= 0;) {
          const next = data.indexOf(bound, at + bound.length);
          if (next < 0) break;
          const part = data.subarray(at + bound.length, next), head = part.indexOf("\r\n\r\n");
          const headers = part.subarray(0, head).toString();
          if (/filename=/.test(headers)) { type = /content-type: *([^\r\n]+)/i.exec(headers)?.[1] ?? "image/jpeg"; data = part.subarray(head + 4, part.length - 2); break; }
          at = next;
        }
      }
      photos.set(key, { data, type });
      return send(res, 200, { Key: `bills/${key}` });
    }
    if (p.startsWith("/functions/v1/")) return await functions(p.slice(14), req, res, url);
    // the app
    const file = normalize(join(DIST, p === "/" ? "index.html" : p));
    if (!file.startsWith(DIST)) return send(res, 403, "no");
    const data = await readFile(file).catch(() => null);
    if (data) return send(res, 200, data, TYPES[extname(file)] ?? "application/octet-stream");
    return send(res, 404, "not found", "text/plain");
  } catch (e) {
    console.error(p, e);
    send(res, 500, { error: e.message, message: e.message });
  }
});
server.on("upgrade", (_req, socket) => socket.destroy());   // no realtime locally: the app falls back to reloading
server.listen(PORT, "127.0.0.1", () => console.log(`e2e stand-in on :${PORT}`));
