// Sample data for the preview, held in memory: made-up vendors and amounts, gone when the page is closed.
// Follows the same rules as supabase/setup.sql and supabase/sites.sql.
import type { Backend, NewPhotos } from "./backend";
import { today } from "./lib";
import type { Bill, Voucher } from "./ledger";
import { processFor, setUp, stateOf, type All, type Process, type State, type Task } from "./plan";
import { scene, planDrawing } from "./scene";

const fyOf = (d: string) => { const y = Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 4 ? 1 : 0); return `${y}-${String((y + 1) % 100).padStart(2, "0")}`; };
const ago = (n: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

/** A short made-up process. The firm's own chart lives in its database; a preview can pass one in as AZ_PROCESS. */
const PROCESS: Process = (window as unknown as { AZ_PROCESS?: Process }).AZ_PROCESS ?? {
  steps: ([["Design", "Order", "Office", 2], ["Design", "Drawings", "Designer", 15], ["Site work", "Civil", "Site", 20], ["Site work", "Plumbing and electrical", "Site", 10], ["Finishes", "Carpentry", "Site", 30], ["Finishes", "Painting", "Site", 10], ["Handover", "Cleaning and handover", "Site", 4]] as const)
    .map(([phase, name, owner, days]) => ({ phase, name, owner, days, onsite: owner === "Site" })),
  stages: [{ name: "Order", percent: 10, step: 1 }, { name: "Design", percent: 10, step: 2 }, { name: "Site work", percent: 40, step: 4 }, { name: "Finishes", percent: 35, step: 6 }, { name: "Retention", percent: 5, step: 7, held: true }],
};

export function sampleBackend(): Backend {
  const owner = { id: "me", name: "Sample owner", role: "owner" }, eng = { id: "eng", name: "Sample engineer", role: "engineer" };
  let me = owner;
  const d: All = { sites: [], vendors: [], bills: [], vouchers: [], members: [owner, eng], jobs: [], contracts: [], steps: [], stages: [], receipts: [], reports: [], docs: [], tasks: [], crew: [], process: PROCESS };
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

  const move = (id: string, to: State, on: string) => { const s = d.steps.find((x) => x.id === id)!; if (s.signed_on || stateOf(s) === to) return; s.started_on = to === "todo" ? null : s.started_on ?? on; s.done_on = to === "done" ? on : null; };
  const b: Backend = {
    sample: true,
    me: async () => me, signIn: async () => {}, signOut: async () => {},
    cached: () => null, onSignedOut: () => () => {},
    load: async () => structuredClone(me.role === "owner" ? d : { ...d, vendors: [], bills: [], vouchers: [], contracts: [], stages: [], receipts: [], tasks: d.tasks.map((t) => ({ ...t, bill_id: null })), sites: d.sites.filter((s) => d.crew.some((c) => c.site_id === s.id)) }),
    viewAs: (role) => { me = role === "owner" ? owner : eng; }, samplePhoto: async () => scene(Math.floor(Math.random() * 4)),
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
      d.tasks.filter((t) => t.bill_id === id).forEach((t) => { t.bill_id = null; if (t.kind === "labour") t.state = "open"; });
      const paid = d.vouchers.find((v) => v.bill_id === id && !v.cancelled_at);
      if (paid) stop(paid, `Bill cancelled: ${reason}`);
    },
    async addSite(id, name) { if (d.sites.some((s) => s.name.toLowerCase() === name.trim().toLowerCase())) throw new Error("That name is already in the list"); d.sites.push({ id, name: name.trim(), active: true }); },
    async editSite(id, p) { Object.assign(d.sites.find((s) => s.id === id)!, p); },
    async saveSite({ name, active, value_p, crew, ...j }, first) {
      if (d.sites.some((s) => s.id !== j.site_id && s.name.toLowerCase() === name.toLowerCase())) throw new Error("That name is already in the list");
      put(d.sites, { id: j.site_id, name, active });
      for (const [list, row] of [[d.jobs, j], [d.contracts, { site_id: j.site_id, value_p }]] as [{ site_id: string }[], { site_id: string }][]) { const i = list.findIndex((x) => x.site_id === j.site_id); if (i < 0) list.push(row); else list[i] = row; }
      d.crew = [...d.crew.filter((c) => c.site_id !== j.site_id), ...crew.map((member_id) => ({ site_id: j.site_id, member_id }))];
      if (!first) return;
      const made2 = setUp(processFor(PROCESS, j.kind), j.site_id, j.start_on, first.at, today(), () => crypto.randomUUID());
      d.steps.push(...made2.steps); d.stages.push(...made2.stages);
      if (first.received_p) d.receipts.push({ ...made(), id: crypto.randomUUID(), site_id: j.site_id, received_on: today(), amount_p: first.received_p, mode: "bank", ref: "Total before this app", photos: [] });
    },
    async editStep(id, p) { const s = d.steps.find((x) => x.id === id)!; Object.assign(s, p); if (!s.done_on) s.signed_on = null; },
    async signOff(id, yes) { const s = d.steps.find((x) => x.id === id)!; if (yes) s.signed_on = today(); else s.done_on = s.signed_on = null; },
    async saveStages(site_id, list) { d.stages = [...d.stages.filter((s) => s.site_id !== site_id), ...list.map((s) => ({ ...s, site_id }))]; },
    async saveReceipt(r, files) { keep(files); put(d.receipts, { ...made(), ...r }); return { queued: false }; },
    async cancelReceipt(id, reason) { const r = d.receipts.find((x) => x.id === id)!; r.cancelled_at = new Date().toISOString(); r.cancel_reason = reason; },
    async saveReport(r, files) { keep(files); put(d.reports, { created_by: me.id, created_at: new Date().toISOString(), ...r }); r.moves.forEach((m) => move(m.step_id, m.to, r.report_date)); return { queued: false }; },
    async saveTask(t, files) { keep(files); put(d.tasks, { state: "open", done_on: null, note: "", bill_id: null, created_by: me.id, created_at: new Date().toISOString(), ...t }); return { queued: false }; },
    async moveTask(id, m, files) {
      keep(files); const t = d.tasks.find((x) => x.id === id)!;
      if (t.kind === "labour" && m.to === "approved") {
        const bill_id = crypto.randomUUID(), total_p = Math.round(t.qty! * m.rate_p);
        await b.saveBill({ id: bill_id, site_id: t.site_id, vendor_name: t.who, gstin: "", bill_no: "", bill_date: today(), total_p, note: "Work approved from the site", photos: t.photos, marks: [], paid_mode: "", lines: [{ name: t.what, qty: t.qty, unit: t.unit, rate: m.rate_p / 100, amount: total_p / 100 }] }, []);
        t.bill_id = bill_id;
      }
      Object.assign(t, { state: m.to, note: m.note || t.note, photos: [...t.photos, ...m.photos], done_on: m.to === "done" ? today() : m.to === "open" ? null : t.done_on });
    },
    async matchBill(id, bill) { d.tasks.find((t) => t.id === id)!.bill_id = bill; },
    async addDocs(list, files) { keep(files); d.docs.push(...list.map((x) => ({ ...x, created_by: me.id, created_at: new Date().toISOString() }))); },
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
  voucher(4, g, "Sample Electricals", true, "Advance for lights", "upi", 12000);
  voucher(3, g, "Tempo driver", false, "Material shifting to office", "cash", 950);
  voucher(2, c, "Sample Ply & Laminates", true, "Bill PL/2291, part", "upi", 25000);
  // Four sites at different points of the process, placed by share so that any process fits.
  const N = PROCESS.steps.length, days = PROCESS.steps.map((s) => s.days), firstOn = PROCESS.steps.findIndex((s) => s.onsite), start = (at: number, late: number) => ago(days.slice(0, at).reduce((n, x) => n + x, 0) + late);
  const job = (site_id: string, client: string, address: string, rupees: number, at: number, late: number, got: number) => {
    const s = d.sites.find((x) => x.id === site_id)!, begun = start(at, late);
    b.saveSite({ site_id, name: s.name, active: true, client, phone: "", address, kind: "turnkey", value_p: rupees * 100, start_on: begun, finish_on: null, crew: [eng.id] }, { at, received_p: 0 });
    if (got) d.receipts.push({ ...made(), id: crypto.randomUUID(), site_id, received_on: ago(20), amount_p: got * 100, mode: "bank", ref: "Sample transfer", photos: [] });
    return d.steps.filter((x) => x.site_id === site_id);
  };
  const report = (site_id: string, n: number, pic: number, note: string, crew: number, stuck = "", moves: { step_id: string; to: State }[] = []) => {
    const path = `sites/${site_id}/${n}`; photos.set(path, URL.createObjectURL(scene(pic)));
    d.reports.push({ id: crypto.randomUUID(), site_id, report_date: ago(n), note, stuck, crew, photos: [path], moves, created_by: eng.id, created_at: `${ago(n)}T12:00:00Z` });
  };
  const draw = (site_id: string, title: string, n: number, v: number) => { const path = `sites/${site_id}/${title}${v}`; photos.set(path, URL.createObjectURL(planDrawing(title, v))); d.docs.push({ id: crypto.randomUUID(), site_id, kind: "drawing", title, path, created_by: owner.id, created_at: `${ago(n)}T10:00:00Z` }); };
  const last = PROCESS.stages.filter((g) => !g.held).map((g) => g.step - 1), mid = last.find((i) => i > firstOn && PROCESS.steps[i].onsite) ?? firstOn;
  const s1 = job(a, "Sample client A", "Gangapur Road, Nashik", 1800000, Math.min(N - 3, mid + 2), 21, 720000);      // carpentry stage, running late
  report(a, 1, 2, "Wardrobe frames up in both bedrooms.", 6, "Laminate for the kitchen has not arrived"); report(a, 2, 1, "Kitchen carcass started.", 5);
  s1.filter((s) => stateOf(s) === "doing").forEach((s) => { s.started_on = ago(6); });
  const s2 = job(c, "Sample client B", "College Road, Nashik", 4200000, mid, 5, 630000);                                 // a payment step just reported finished
  s2[mid].started_on = ago(6); s2[mid].done_on = today();
  report(c, 0, 0, "All points tested. Ready for the next team.", 4, "", [{ step_id: s2[mid].id, to: "done" }]); report(c, 1, 0, "Pipes and conduits closed.", 7);
  const s3 = job(e, "Sample client C", "Indira Nagar, Nashik", 950000, firstOn, 4, 95000); s3[firstOn].started_on = ago(4);
  report(e, 4, 3, "Material reached the site.", 2);
  const task = (site_id: string, kind: Task["kind"], what: string, n: number, more: Partial<Task> = {}, pic = -1) => { const path = `sites/${site_id}/t${d.tasks.length}`; if (pic >= 0) photos.set(path, URL.createObjectURL(scene(pic)));
    d.tasks.push({ id: crypto.randomUUID(), site_id, kind, what, qty: null, unit: "", who: "", need_by: null, photos: pic >= 0 ? [path] : [], state: "open", done_on: null, note: "", bill_id: null, created_by: eng.id, created_at: `${ago(n)}T09:00:00Z`, ...more }); };
  task(a, "material", "Laminate 1 mm, kitchen shutters", 1, { qty: 12, unit: "sheets" }); task(a, "material", "Soft-close hinge", 6, { qty: 40, unit: "nos", state: "approved" }); task(c, "material", "BWP ply 19 mm", 17, { qty: 15, unit: "sheets", state: "done", done_on: ago(15) }, 3);
  task(c, "labour", "False ceiling, living and dining", 1, { qty: 620, unit: "sqft", who: "Sample ceiling contractor" }, 0); task(a, "snag", "Kitchen: tile chipped near the window", 3, {}, 1);
  d.stages.push({ id: crypto.randomUUID(), site_id: a, no: 90, name: "Extra work: study table", percent: null, amount_p: 4500000, step_id: s1.find((s) => !s.done_on)!.id, held: false, release_on: null, agreed: false });
  draw(a, "Kitchen elevation", 30, 1); draw(a, "Kitchen elevation", 9, 2); draw(a, "Floor plan", 40, 1); draw(c, "Floor plan", 25, 1);
  return b;
}
