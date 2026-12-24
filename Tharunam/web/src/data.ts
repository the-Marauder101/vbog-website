// Master data every screen needs, loaded once after sign-in and shared.
import { createContext, useContext } from "react";
import { q, sb, type Row } from "./lib";

export type Masters = {
  locations: Row[]; items: Row[]; vendors: Row[]; parties: Row[]; brands: Row[]; zones: Row[]; entities: Row[];
  byId: Map<string, Row>;          // any of the above by id
  reload: () => void;
};
export const MastersCtx = createContext<Masters>({
  locations: [], items: [], vendors: [], parties: [], brands: [], zones: [], entities: [], byId: new Map(), reload: () => {},
});
export const useMasters = () => useContext(MastersCtx);

const CACHE_KEY = "th-masters-v2";

export async function loadMasters(): Promise<Omit<Masters, "byId" | "reload">> {
  try {
    const [locations, items, vendors, parties, brands, zones, entities] = await Promise.all([
      q(sb.from("locations").select("id, name, type, zone_id, brand_id, site, aliases, close_time, count_grace_min, petpooja_rest_id, petpooja_token, active").order("name")),
      q(sb.from("items").select("id, name, name_hi, name_ta, aliases, category, base_unit, high_value, max_qty_per_bill, price_tolerance_pct, verified, active").eq("active", true).order("name").limit(5000)),
      q(sb.from("vendors").select("id, name, aliases, mode, cycle, credit_days, bill_style, default_billing_entity_id, delivers_to, serves, phone, gstin, is_internal, price_up_pct, price_trend_pct, active").order("name")),
      q(sb.from("parties").select("id, name, type, location_id, aliases, active").order("name")),
      q(sb.from("brands").select("*").order("name")),
      q(sb.from("zones").select("*").order("name")),
      q(sb.from("billing_entities").select("*").order("name")),
    ]);
    const m = { locations, items, vendors, parties, brands, zones, entities };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(m)); } catch { /* storage full: fine */ }
    return m;
  } catch (e) {
    // no signal: the last copy on this phone is good enough to count and log wastage
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return JSON.parse(cached);
    throw e;
  }
}

export function index(m: Omit<Masters, "byId" | "reload">) {
  const byId = new Map<string, Row>();
  for (const list of Object.values(m)) for (const r of list as Row[]) byId.set(r.id, r);
  return byId;
}

export const zoneName = (m: Masters, locId: string | null | undefined) => {
  const l = locId ? m.byId.get(locId) : null;
  return l?.zone_id ? m.byId.get(l.zone_id)?.name ?? "" : "";
};
