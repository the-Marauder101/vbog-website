// Reads a bill's photos on this phone and saves the reading with apply_extract(), which fills only what is still
// empty and then runs every bill check. Free: no paid service, and no photo leaves the app.
import { BUCKET, businessDate, q, rpc, sb, type Row } from "../lib";
import { toExtract } from "./extract.js";
import { joinPages, parseBill, type Catalog, type ReadBill } from "./parse.js";

const TURNS = [0, 1, 3];   // upright first; a photo taken sideways has no readable table until it is turned

/** Start the one-time download early, while the person is still choosing the vendor. */
export const warmUpReader = () => { import("./ocr").then((o) => o.loadReader()).catch(() => { /* tried again on reading */ }); };

/** What each vendor usually sells and how its bills look. Names only if the database has no reader set-up yet. */
async function loadCatalog(): Promise<Catalog> {
  try { return await rpc<Catalog>("reader_catalog"); } catch {
    const vendors = await q<Row[]>(sb.from("vendors").select("id, name, bill_style").eq("active", true));
    return { vendors: vendors.map((v) => ({ id: v.id, name: v.name, marks: [v.name], items: [], handwritten: v.bill_style === "handwritten_estimate" })) };
  }
}

async function photosOf(paths: string[]): Promise<Blob[]> {
  return Promise.all(paths.map(async (p) => q<Blob>(sb.storage.from(BUCKET).download(p))));
}

/** Read the bill. Pass the photos when they are at hand, else they are fetched from the app's own storage. */
export async function readBill(billId: string, photos?: Blob[]): Promise<void> {
  const bill = await q<Row>(sb.from("purchase_bills").select("id, vendor_id, photos").eq("id", billId).single());
  const [{ readText }, catalog, blobs] = await Promise.all([import("./ocr"), loadCatalog(), photos ?? photosOf(bill.photos ?? [])]);
  const images = blobs.filter((b) => b.type !== "application/pdf");
  if (!images.length) throw new Error("PDF bills cannot be read yet");

  const today = businessDate();
  const pages: ReadBill[] = [];
  for (const image of images) {
    let page: ReadBill | null = null;
    for (const turn of TURNS) {
      const next = parseBill(await readText(image, turn), catalog, { today, vendorId: bill.vendor_id ?? undefined });
      if (!page || next.lines.length > page.lines.length) page = next;
      if (page.lines.length) break;
    }
    pages.push(page!);
  }
  const read = pages.length > 1 ? joinPages(pages, catalog, { today }) : pages[0];
  if (!read.lines.length) throw new Error("No items found on the photo");
  await rpc("apply_extract", { p_bill: billId, p_x: toExtract(read, catalog, today) });
}
