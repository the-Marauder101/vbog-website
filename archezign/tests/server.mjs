// Local stand-in for the parts of Supabase that are not Postgres, for the end-to-end check only.
// Serves web/dist, passes /rest/v1 to PostgREST and fakes auth (three logins) and the photo bucket (in memory). Node built-ins only.
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 54321, REST = "http://127.0.0.1:3001";
const SECRET = process.env.JWT_SECRET ?? "e2e-local-secret-not-for-production-0123456789";
const DIST = process.env.DIST ?? fileURLToPath(new URL("../web/dist/", import.meta.url));
export const USERS = {
  "owner_admin@archezign.v-bog.com": { id: "00000000-0000-0000-0000-000000000001", pin: "owner-pass" },
  "staff@test": { id: "00000000-0000-0000-0000-000000000002", pin: "staff-pass" },
  "eng@test": { id: "00000000-0000-0000-0000-000000000004", pin: "eng-pass" },
  "stranger@test": { id: "00000000-0000-0000-0000-000000000003", pin: "stranger-pass" },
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
const userOf = (email) => ({ id: USERS[email].id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
// Sign-ins as Supabase keeps them: one per device. logout?scope=global ends all of a login's, local only its own.
const live = new Map(); let count = 0;
const TTL = Number(process.env.TOKEN_SECONDS ?? 3600), flags = { hang: false, busy: 0 };
const session = (email, sid = `s${++count}`) => {
  live.set(sid, email);
  const now = Math.floor(Date.now() / 1000);
  return { access_token: sign({ sub: USERS[email].id, role: "authenticated", aud: "authenticated", email, sid, exp: now + Math.max(TTL, 60) }),
    token_type: "bearer", expires_in: TTL, expires_at: now + TTL, refresh_token: sid, user: userOf(email) };
};

const photos = new Map();
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const send = (res, status, body, type = "application/json") => {
  res.writeHead(status, { ...CORS, "content-type": type });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const bodyOf = (req) => new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (req.method === "OPTIONS") return send(res, 204, "");
    if (p === "/health") return send(res, 200, "ok", "text/plain");
    if (p === "/config.js") return send(res, 200, `window.AZ_CONFIG = ${JSON.stringify({ supabaseUrl: `http://127.0.0.1:${PORT}`, supabaseKey: ANON })};`, "text/javascript");
    if (p === "/test/hang") { flags.hang = url.searchParams.get("on") === "1"; return send(res, 200, "ok", "text/plain"); }
    if (p === "/test/busy") { flags.busy = Number(url.searchParams.get("n")); flags.table = url.searchParams.get("t"); return send(res, 200, "ok", "text/plain"); }
    if (flags.busy > 0 && p === `/rest/v1/${flags.table}` && req.method === "GET") { flags.busy--; return flags.busy % 2 ? send(res, 504, { code: "PGRST003", message: "Timed out acquiring connection from connection pool." }) : send(res, 401, { code: "PGRST303", message: "JWT issued at future" }); }
    if (flags.hang && p.startsWith("/rest/")) return;   // a connection that never answers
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
      if (url.searchParams.get("grant_type") === "refresh_token") return live.has(b.refresh_token) ? send(res, 200, session(live.get(b.refresh_token), b.refresh_token)) : send(res, 400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" });
      const email = String(b.email ?? "").toLowerCase();
      if (!USERS[email] || USERS[email].pin !== b.password)
        return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials" });
      return send(res, 200, session(email));
    }
    if (p === "/auth/v1/user") { const c = claimsOf(req); return c?.email ? send(res, 200, userOf(c.email)) : send(res, 401, { msg: "bad token" }); }
    if (p === "/auth/v1/logout") { const c = claimsOf(req), all = url.searchParams.get("scope") !== "local"; for (const [sid, e] of live) if (sid === c?.sid || (all && e === c?.email)) live.delete(sid); return send(res, 204, ""); }
    if (p.startsWith("/storage/v1/object/sign/")) {
      const key = decodeURIComponent(p.slice("/storage/v1/object/sign/".length));
      if (req.method === "POST") return send(res, 200, { signedURL: `/object/sign/${encodeURI(key)}?token=e2e` });
      const f = photos.get(key); return f ? send(res, 200, f.data, f.type) : send(res, 404, { error: "not found" });
    }
    if (p.startsWith("/storage/v1/object/")) {
      if (!claimsOf(req)?.sub) return send(res, 401, { error: "Sign in again" });
      const key = decodeURIComponent(p.slice("/storage/v1/object/".length));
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
      return send(res, 200, { Key: key });
    }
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
