import type { Catalog, ReadBill } from "./parse";
export function toExtract(bill: ReadBill, catalog: Catalog, today: string): Record<string, unknown>;
