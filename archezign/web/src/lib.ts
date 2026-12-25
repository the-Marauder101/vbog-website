// Money, dates, routing and photos.
import { useEffect, useState } from "react";

const n2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
/** Paise as rupees; paise are shown only when there are some. */
export const rs = (p: number) => `${p < 0 ? "−" : ""}₹${(p % 100 ? n2 : n0).format(Math.abs(p) / 100)}`;
export const toPaise = (s: string) => { const n = Number(s.replace(/,/g, "")); return s.trim() && Number.isFinite(n) ? Math.round(n * 100) : 0; };
export const digits = (s: string) => s.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");

export function today() {              // the date in India, whatever the phone's clock is set to
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
export const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.slice(0, 4) === today().slice(0, 4) ? undefined : "numeric" });
export const fullDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

/** The screen is the part after #, as words joined by a dash: #site-<id>. The phone's back button works. */
export const go = (to: string) => { window.location.hash = to; };
export function useRoute(): [string, string] {
  const read = (): [string, string] => { const h = window.location.hash.slice(1), i = h.indexOf("-"); return i < 0 ? [h, ""] : [h.slice(0, i), h.slice(i + 1)]; };
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => { setR(read()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}

/** Phones take 4 MB photos and site signal is poor: 2000 px is as much as the reader can use. */
export async function shrink(file: File, maxSide = 2000): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), "image/jpeg", 0.82));
  } catch { return file; }
}

export function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Quoted for Excel; a cell that starts like a formula is kept as text. */
export const csv = (rows: (string | number)[][]) => "\ufeff" + rows.map((r) => r.map((c) =>
  typeof c === "number" ? c : `"${(/^[=+\-@\t]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
