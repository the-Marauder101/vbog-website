// NOT CALLED BY THE APP since the phone reads bills itself (web/src/reader). Kept as the paid alternative.
// Reads a bill photo (or PDF) with Claude and fills the bill's header and lines (PRD M1).
//
// Called by the app right after a receiver photographs a delivery: POST {bill_id}
// with the signed-in person's token. The person must be allowed to see that bill (row-level access).
// The photos are read from the private "bills" bucket; the result is saved with apply_extract(),
// which only fills what is still empty and then runs every bill check.
//
// Secrets: ANTHROPIC_API_KEY (supabase secrets set ANTHROPIC_API_KEY=...)
// Deploy: supabase functions deploy bill-extract --no-verify-jwt   (the function checks the token itself)
import Anthropic from "npm:@anthropic-ai/sdk@1.21.0";
import { betaZodOutputFormat } from "npm:@anthropic-ai/sdk@1.21.0/helpers/beta/zod";
import { z } from "npm:zod@4.6.7";
import { admin, asCaller, callerProfile, cors, Refuse, reply } from "../_shared/http.ts";

const MODEL = "claude-opus-5-5";
const MAX_PHOTOS = 6;

const Line = z.object({
  item: z.string().describe("Item name exactly as printed or written on the bill"),
  unit: z.string().nullable().describe("Unit as written: KGS, NOS, PKT, 3L pkt, BOX ..."),
  qty: z.number().nullable(),
  rate: z.number().nullable().describe("Price per unit in rupees, as printed"),
  amount: z.number().nullable().describe("Line amount in rupees, as printed"),
  gst_pct: z.number().nullable(),
  hand_mark: z.string().nullable().describe("Any pen mark on this line: ticked, circled, crossed, 'not came', '53 received' ..."),
  unsure: z.boolean().describe("True if any number on this line was hard to read"),
});
const Bill = z.object({
  vendor: z.string().nullable().describe("Seller name as printed at the top of the bill"),
  vendor_gstin: z.string().nullable(),
  billed_to: z.string().nullable().describe("Buyer / 'Bill to' name as printed"),
  ship_to: z.string().nullable().describe("Ship-to or delivery name/address if different"),
  bill_no: z.string().nullable(),
  bill_date: z.string().nullable().describe("YYYY-MM-DD. Indian bills write dates day first."),
  mode: z.enum(["cash", "credit", "unknown"]),
  printed_total: z.number().nullable().describe("Grand total printed or written on the bill, in rupees"),
  tax_total: z.number().nullable().describe("Total GST (CGST+SGST+IGST) in rupees, if shown separately from the lines"),
  delivery_charge: z.number().nullable(),
  round_off: z.number().nullable(),
  closing_balance: z.number().nullable().describe("Running or closing balance printed on the bill (Cl. Bal, O.B. carried forward)"),
  lines: z.array(Line),
  handwritten: z.boolean(),
  notes: z.string().describe("Anything a checker should know: unreadable parts, totals that do not add up, overwritten numbers. Empty if none."),
});

const SYSTEM = `You read purchase bills for a food-and-beverage operator in Chennai (Tharunam).
Bills come from vegetable traders, milk suppliers, bakeries, brand kitchens and the company's own godown.
They may be printed, thermal receipts, handwritten estimates, or Tamil credit lists.

Copy what is on the paper. Do not correct or complete it:
- If a quantity, rate or total looks wrong (for example 100 KGS of parsley), copy it as printed and mention it in notes.
- If something cannot be read, use null and say so in notes. Never guess a number.
- Amounts are in rupees as printed. Dates are day-first on Indian bills; return YYYY-MM-DD.
- Pen marks on lines (ticks, circles, "not came", "53 received") go in hand_mark, word for word.
- Item names stay as written; the matching to the item list happens later.`;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY

type Part =
  | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } };

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function photoParts(paths: string[]): Promise<Part[]> {
  const parts: Part[] = [];
  for (const path of paths.slice(0, MAX_PHOTOS)) {
    const { data, error } = await admin.storage.from("bills").download(path);
    if (error || !data) throw new Refuse(`Could not open photo ${path}`);
    const bytes = new Uint8Array(await data.arrayBuffer());
    const type = data.type || (path.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
    if (type === "application/pdf") {
      parts.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } });
    } else {
      const mt = (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type) ? type : "image/jpeg") as
        "image/jpeg" | "image/png" | "image/webp" | "image/gif";
      parts.push({ type: "image", source: { type: "base64", media_type: mt, data: b64(bytes) } });
    }
  }
  return parts;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  try {
    await callerProfile(req);
    const { client: db } = asCaller(req);
    const { bill_id } = await req.json();
    if (typeof bill_id !== "string") throw new Refuse("bill_id is required");

    // read through the caller's own access: a shop user can only read their shop's bills
    const { data: bill, error } = await db.from("purchase_bills")
      .select("id, photos, location_id, locations(name), vendors(name)").eq("id", bill_id).maybeSingle();
    if (error || !bill) throw new Refuse("Bill not found", 404);
    if (!bill.photos?.length) throw new Refuse("This bill has no photo yet");

    const { data: vendors } = await admin.from("vendors").select("name").eq("active", true).order("name");
    const parts = await photoParts(bill.photos);
    const hint = [
      `Received at: ${(bill as { locations?: { name?: string } }).locations?.name ?? "unknown"}.`,
      (bill as { vendors?: { name?: string } }).vendors?.name ? `The receiver chose vendor: ${(bill as { vendors?: { name?: string } }).vendors?.name}.` : "",
      `Known vendors: ${(vendors ?? []).map((v) => v.name).join("; ")}.`,
      parts.length > 1 ? `There are ${parts.length} pages/photos of the same bill, in order.` : "",
      "Read this bill.",
    ].filter(Boolean).join("\n");

    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // if a safety check declines the bill, the API retries it on a fallback model
      system: SYSTEM,
      output_config: { effort: "high", format: betaZodOutputFormat(Bill) },
      messages: [{ role: "user", content: [...parts, { type: "text", text: hint }] }],
    });

    if (response.stop_reason === "refusal" || !response.parsed_output) {
      const why = response.stop_reason === "refusal" ? "The reader declined this image" : "The reader could not read this bill";
      await admin.from("purchase_bills").update({ review_note: why }).eq("id", bill_id);
      throw new Refuse(`${why}. Enter it by hand.`, 422);
    }
    const x = response.parsed_output;
    const { data: flags, error: e2 } = await db.rpc("apply_extract", { p_bill: bill_id, p_x: { ...x, model: response.model } });
    if (e2) throw new Refuse(e2.message);
    return reply({ bill_id, flags, extract: x });
  } catch (e) {
    const status = e instanceof Refuse ? e.status : 500;
    console.error("bill-extract", (e as Error).message);
    return reply({ error: (e as Error).message }, status);
  }
});
