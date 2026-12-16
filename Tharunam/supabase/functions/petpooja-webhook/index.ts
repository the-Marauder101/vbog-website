// Petpooja → Tharunam: receives each order as Petpooja pushes it and stores it against the right shop.
//
// Give Petpooja one URL per shop (Admin > Shops shows it):
//   https://<project>.supabase.co/functions/v1/petpooja-webhook?t=<that shop's petpooja_token>
// The token can also come as the last path segment or as a "token" field in the body.
// Every payload is kept in petpooja_inbox first, so nothing is lost if a shop or menu item is not set up
// yet: fix the set-up, then Sales > Petpooja > Replay.
// Deploy: supabase functions deploy petpooja-webhook --no-verify-jwt   (Petpooja sends no Supabase login)
import { admin, cors, reply } from "../_shared/http.ts";

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const type = req.headers.get("content-type") ?? "";
  const text = await req.text();
  if (!text.trim()) return {};
  if (type.includes("application/x-www-form-urlencoded") || (!text.trim().startsWith("{") && text.includes("="))) {
    const form = new URLSearchParams(text);
    const out: Record<string, unknown> = {};
    for (const [k, v] of form) {
      try { out[k] = JSON.parse(v); } catch { out[k] = v; }
    }
    // some integrations wrap the order JSON in a single form field
    for (const k of ["data", "payload", "order", "orderinfo"]) {
      if (typeof out[k] === "object" && out[k] !== null && Object.keys(out).length <= 2) return { ...(out[k] as object), token: out.token };
    }
    return out;
  }
  return JSON.parse(text);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET") return reply({ success: "1", message: "Tharunam Petpooja endpoint is up" });
  if (req.method !== "POST") return reply({ success: "0", message: "Use POST" }, 405);

  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
  } catch {
    return reply({ success: "0", message: "Body is not JSON" }, 400);
  }
  const lastSegment = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const token = url.searchParams.get("t") ?? url.searchParams.get("token") ??
    (lastSegment !== "petpooja-webhook" ? lastSegment : "") ?? "";
  const bodyToken = typeof body.token === "string" ? body.token : "";
  delete body.token;

  const { data, error } = await admin.rpc("ingest_petpooja", { p_token: token || bodyToken, p_payload: body });
  if (error) {
    console.error("ingest_petpooja failed", error.message);
    return reply({ success: "0", message: "Could not save order" }, 500);
  }
  // Petpooja expects {success:"1"} for a saved order; anything else may be retried by them.
  return reply(data, (data as { success?: string })?.success === "1" ? 200 : 401);
});
