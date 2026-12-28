// Sample data for the preview, held in memory: made-up vendors and amounts, gone when the page is closed.
// Follows the same rules as supabase/setup.sql.
import type { Backend, NewPhotos } from "./backend";
import { today } from "./lib";
import type { Bill, Data, Voucher } from "./ledger";

const fyOf = (d: string) => { const y = Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 4 ? 1 : 0); return `${y}-${String((y + 1) % 100).padStart(2, "0")}`; };
const ago = (n: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export function sampleBackend(): Backend {
  const me = { id: "me", name: "Sample owner", role: "owner" };
  const d: Data = { sites: [], vendors: [], bills: [], vouchers: [], members: [me] };
  const photos = new Map<string, string>();
  const made = () => ({ created_by: me.id, created_at: new Date().toISOString(), cancelled_at: null, cancel_reason: null });
  const vendor = (name: string, gstin = "") => {
    const hit = d.vendors.find((v) => v.name.toLowerCase() === name.trim().toLowerCase());
    if (hit) { hit.gstin ||= gstin; return hit; }
    const v = { id: crypto.randomUUID(), name: name.trim(), phone: "", gstin, opening_p: 0 };
    d.vendors.push(v);
    return v;
  };
  const number = (date: string) => { const fy = fyOf(date); return { fy, no: Math.max(0, ...d.vouchers.filter((v) => v.fy === fy).map((v) => v.no)) + 1 }; };
  const keep = (files: NewPhotos) => files.forEach((f) => photos.set(f.path, URL.createObjectURL(f.blob)));
  const put = <T extends { id: string }>(list: T[], x: T) => { const i = list.findIndex((y) => y.id === x.id); if (i < 0) list.push(x); else list[i] = x; };
  const stop = (x: Bill | Voucher, reason: string) => { x.cancelled_at = new Date().toISOString(); x.cancel_reason = reason; };

  const b: Backend = {
    sample: true,
    me: async () => me, signIn: async () => {}, signOut: async () => {},
    load: async () => structuredClone(d),
    async saveBill({ vendor_name, gstin, paid_mode, reading: _, ...x }, files) {
      keep(files);
      const v = vendor(vendor_name, gstin), old = d.bills.find((y) => y.id === x.id);
      put(d.bills, { ...made(), ...old, ...x, vendor_id: v.id });
      const paid = d.vouchers.find((y) => y.bill_id === x.id);
      if (paid_mode) put(d.vouchers, {
        ...made(), id: crypto.randomUUID(), ...number(x.bill_date), voucher_date: x.bill_date, photos: [], ...paid, bill_id: x.id, site_id: x.site_id, vendor_id: v.id, paid_to: v.name,
        purpose: x.bill_no ? `Bill ${x.bill_no}` : "Bill paid", mode: paid_mode, amount_p: x.total_p, cancelled_at: null, cancel_reason: null,
      });
      else if (paid && !paid.cancelled_at) stop(paid, "Bill changed to not paid");
      return { queued: false };
    },
    async saveVoucher({ is_vendor, ...x }, files) {
      keep(files);
      const old = d.vouchers.find((y) => y.id === x.id);
      if (old && fyOf(x.voucher_date) !== old.fy) throw new Error(`Keep the date inside financial year ${old.fy}, or cancel this voucher and make a new one`);
      put(d.vouchers, { ...made(), ...number(x.voucher_date), bill_id: null, ...old, ...x, vendor_id: is_vendor ? vendor(x.paid_to).id : null });
      return { queued: false };
    },
    async cancel(kind, id, reason) {
      if (kind === "voucher") return stop(d.vouchers.find((v) => v.id === id)!, reason);
      stop(d.bills.find((y) => y.id === id)!, reason);
      const paid = d.vouchers.find((v) => v.bill_id === id && !v.cancelled_at);
      if (paid) stop(paid, `Bill cancelled: ${reason}`);
    },
    async addSite(id, name) { if (d.sites.some((s) => s.name.toLowerCase() === name.trim().toLowerCase())) throw new Error("That name is already in the list"); d.sites.push({ id, name: name.trim(), active: true }); },
    async editSite(id, p) { Object.assign(d.sites.find((s) => s.id === id)!, p); },
    async editVendor(id, p) {
      if (d.vendors.some((v) => v.id !== id && v.name.toLowerCase() === p.name.trim().toLowerCase())) throw new Error("That name is already in the list");
      Object.assign(d.vendors.find((v) => v.id === id)!, p);
    },
    photoUrl: async (p) => photos.get(p) ?? "",
    waiting: async () => [], sendWaiting: async () => 0, retry: async () => {}, discard: async () => {},
  };

  const site = (name: string) => { const id = crypto.randomUUID(); d.sites.push({ id, name, active: true }); return id; };
  const [a, c, e, g] = ["Sample site: Gangapur Road flat", "Sample site: College Road villa", "Sample site: Indira Nagar home", "Office and general"].map(site);
  const bill = (n: number, site_id: string, vendor_name: string, bill_no: string, rupees: number, paid_mode: "" | "cash" | "upi" | "bank", lines: [string, number, string, number][]) =>
    b.saveBill({ id: crypto.randomUUID(), site_id, vendor_name, gstin: "", bill_no, bill_date: ago(n), total_p: rupees * 100, note: "", photos: [], marks: [], paid_mode,
      lines: lines.map(([name, qty, unit, rate]) => ({ name, qty, unit, rate, amount: qty * rate })) }, []);
  const voucher = (n: number, site_id: string | null, paid_to: string, is_vendor: boolean, purpose: string, mode: "cash" | "upi" | "bank", rupees: number) =>
    b.saveVoucher({ id: crypto.randomUUID(), voucher_date: ago(n), site_id, paid_to, is_vendor, purpose, mode, amount_p: rupees * 100, photos: [] }, []);
  bill(19, a, "Sample Marble Depot", "418", 86400, "", [["Italian marble slab", 160, "sqft", 540]]);
  bill(16, c, "Sample Ply & Laminates", "PL/2291", 52300, "", [["BWP ply 19 mm", 15, "sheet", 2850], ["Laminate 1 mm", 5, "sheet", 1910]]);
  bill(13, a, "Sample Hardware Stores", "7741", 3260, "cash", [["Soft-close hinge", 20, "nos", 163]]);
  voucher(12, a, "Ramesh (helper)", false, "Debris removal, two trips", "cash", 1800);
  voucher(9, null, "Sample Marble Depot", true, "Part payment", "bank", 50000);
  bill(8, e, "Sample Marble Depot", "431", 38750, "", [["Granite, kitchen top", 62, "sqft", 625]]);
  bill(5, c, "Sample Hardware Stores", "7802", 6480, "", [["Drawer channel 18 inch", 24, "pair", 270]]);
  voucher(3, g, "Tempo driver", false, "Material shifting to office", "cash", 950);
  voucher(2, c, "Sample Ply & Laminates", true, "Bill PL/2291, part", "upi", 25000);
  return b;
}
