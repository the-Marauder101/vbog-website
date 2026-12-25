export type Box = { text: string; score: number; poly: number[][] };
export type CatalogItem = { name: string; also?: string[]; last?: number; rates?: number[]; units?: { unit: string; rate?: number }[]; maxQty?: number };
export type CatalogVendor = {
  id: string; name: string; marks: string[]; items: CatalogItem[];
  billNo?: string; handwritten?: boolean; quantityOnly?: boolean; taxInLines?: boolean; noBillNo?: boolean;
};
export type Catalog = { vendors: CatalogVendor[]; buyers?: string[] };
export type Issue = { field: string; message: string; line?: number; level: "fix" | "note" };
export type BillLine = {
  item: string; readAs: string; unit: string; qty: number | null; rate: number | null; amount: number | null;
  derived: { qty?: boolean; rate?: boolean; amount?: boolean }; itemSure?: boolean; where?: number[][]; page?: number;
};
export type ReadBill = {
  vendorId: string; vendor: string; handwritten: boolean; billNo: string; date: string; buyer: string; lines: BillLine[];
  charges: { label: string; value: number; rounding?: boolean }[]; total: number | null; quantityOnly: boolean; issues: Issue[]; ok: boolean;
};
type Options = { today?: string; vendorId?: string };
export function parseBill(items: Box[], catalog: Catalog, options?: Options): ReadBill;
export function joinPages(pages: ReadBill[], catalog: Catalog, options?: Options): ReadBill;
