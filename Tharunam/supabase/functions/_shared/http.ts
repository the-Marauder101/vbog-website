// Shared bits for the Tharunam edge functions.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
export const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
export class Refuse extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
export const admin: SupabaseClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// A client that acts as the signed-in caller, so row-level access and the database's own checks apply.
export function asCaller(req: Request): { client: SupabaseClient; token: string } {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Refuse("Not signed in", 401);
  const client = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { client, token };
}

export async function callerProfile(req: Request) {
  const { token } = asCaller(req);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new Refuse("Not signed in", 401);
  const { data: p } = await admin.from("profiles").select("id, role, active, location_ids").eq("id", data.user.id).maybeSingle();
  if (!p?.active) throw new Refuse("Your login is not active", 403);
  return p as { id: string; role: string; active: boolean; location_ids: string[] };
}
