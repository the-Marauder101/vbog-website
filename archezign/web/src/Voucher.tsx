// Cash vouchers (and payments by UPI or bank): the form, and the paper that is shared or printed.
import { useRef, useState } from "react";
import { backend, type VoucherIn } from "./backend";
import { CHANGED, useApp } from "./App";
import { inWords, voucherNo, type Mode, type Voucher } from "./ledger";
import { digits, download, fullDay, go, rs, shrink, today, toPaise } from "./lib";
import { Btn, Err, Field, Icon, NameIn, Page, PhotoButtons, Photos, Seg } from "./ui";

export function VoucherForm({ voucher: v, onDone }: { voucher?: Voucher; onDone?: () => void }) {
  const { data, reload, say, changed } = useApp(), [opened] = useState(data);
  const id = useRef(v?.id ?? crypto.randomUUID());
  const [f, setF] = useState({
    paid_to: v?.paid_to ?? "", purpose: v?.purpose ?? "", amount: v ? String(v.amount_p / 100) : "", date: v?.voucher_date ?? today(),
    mode: (v?.mode ?? "cash") as Mode, site: v ? v.site_id ?? "several" : "", newVendor: false,
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const [blobs, setBlobs] = useState<Blob[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const known = data.vendors.find((x) => x.name.toLowerCase() === f.paid_to.trim().toLowerCase());
  const isVendor = !!known || f.newVendor, amount_p = toPaise(f.amount);
  const site = f.site === "several" && !isVendor ? "" : f.site;
  const missing = !f.paid_to.trim() ? "who was paid" : !amount_p ? "the amount" : !site ? "the site" : !isVendor && !f.purpose.trim() ? "what it was for" : !f.date ? "the date" : "";
  const save = async () => {
    setBusy(true); setError("");
    try {
      const names = blobs.map((b, i) => `${id.current}/${Date.now()}-${i}.${b.type === "application/pdf" ? "pdf" : "jpg"}`);
      const p: VoucherIn = { id: id.current, voucher_date: f.date, site_id: site === "several" ? null : site, is_vendor: isVendor, paid_to: f.paid_to.trim(), purpose: f.purpose.trim(), mode: f.mode, amount_p, photos: [...(v?.photos ?? []), ...names] };
      if (v && await changed((d) => d.vouchers.find((x) => x.id === v.id), opened)) throw new Error(CHANGED);
      const r = await backend.saveVoucher(p, blobs.map((blob, i) => ({ path: names[i], blob })));
      await reload();
      say(r.queued ? "Saved on this phone. It gets its number when there is signal." : "Voucher saved");
      if (v) onDone?.(); else go(r.queued ? "" : `voucher-${id.current}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Page title={v ? `Edit voucher ${voucherNo(v)}` : f.mode === "cash" ? "Cash voucher" : "Payment voucher"} back={v ? undefined : ""}>
      <div className="narrow">
        <Field label="Paid to" hint={known ? `Vendor. This goes into ${known.name}'s ledger.` : "A person, or a vendor from your list"}><NameIn id="paid-to" value={f.paid_to} onChange={(paid_to) => set({ paid_to })} names={data.vendors.map((x) => x.name)} /></Field>
        {f.paid_to.trim() && !known && <label className="tick"><input type="checkbox" checked={f.newVendor} onChange={(e) => set({ newVendor: e.target.checked })} /> This is a new vendor, keep a ledger for them</label>}
        <Field label="Amount (₹)" hint={amount_p > 0 && inWords(amount_p)}><input id="amount" className="money" inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: digits(e.target.value) })} /></Field>
        <Field label={isVendor ? "What it was for (optional)" : "What it was for"}><input id="purpose" value={f.purpose} onChange={(e) => set({ purpose: e.target.value })} placeholder="Labour, transport, part payment…" /></Field>
        <Field label="Site" hint={site === "several" ? "This will show in the vendor ledger only, not under any one site." : ""}>
          <select id="v-site" value={site} onChange={(e) => set({ site: e.target.value })}>
            <option value="" disabled>Choose a site</option>
            {data.sites.filter((s) => s.active || s.id === site).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {isVendor && <option value="several">Several sites together</option>}
          </select></Field>
        <div className="cols">
          <Seg label="Paid by" value={f.mode} options={[["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank"]]} onChange={(mode) => set({ mode })} />
          <Field label="Date"><input id="v-date" type="date" max={today()} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        </div>
        <Photos blobs={blobs} paths={v?.photos} onRemove={(i) => setBlobs(blobs.filter((_, j) => j !== i))} />
        <PhotoButtons quiet label="Add proof (optional)" onFiles={async (x) => { const more = await Promise.all(x.map((y) => shrink(y))); setBlobs((b) => [...b, ...more]); }} />
        <Err>{error}</Err>
        <div className="save"><Btn kind="main" className="wide" disabled={busy || !!missing} onClick={save}>{busy ? "Saving…" : missing ? `Fill in ${missing}` : "Save voucher"}</Btn>
          {v && <Btn kind="quiet" className="wide" onClick={onDone}>Leave as it was</Btn>}</div>
      </div>
    </Page>
  );
}

const wrap = (s: string, n: number, max: number) => {
  const out = [""];
  for (const w of s.split(/\s+/)) if ((out[out.length - 1] + " " + w).trim().length <= n) out[out.length - 1] = `${out[out.length - 1]} ${w}`.trim(); else out.push(w.slice(0, n));
  return out.length > max ? [...out.slice(0, max - 1), `${out[max - 1].slice(0, n - 1)}…`] : out;
};

/** Drawn once as an SVG, so the screen, the printout and the picture sent on WhatsApp are the same paper. */
export function VoucherPaper({ v, site, by }: { v: Voucher; site: string; by: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [busy, setBusy] = useState(false);
  const row = (y: number, label: string, value: string, n = 38, max = 2) => (
    <g><text x="36" y={y} fontSize="15" fill="#5d5560">{label}</text>{wrap(value || "-", n, max).map((l, i) => <text key={i} x="160" y={y + i * 23} fontSize="18" fontWeight="600">{l}</text>)}
      <line x1="36" x2="524" y1={y + 36} y2={y + 36} stroke="#d9d2d8" /></g>);
  const share = async () => {
    setBusy(true);
    try {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(ref.current!))}`;
      await img.decode();
      const c = document.createElement("canvas"); c.width = 1120; c.height = 1300;
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/png"));
      const file = new File([blob], `Voucher ${voucherNo(v).replace("/", "-")}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] }).catch(() => { /* closed without sharing */ });
      else download(file.name, blob);
    } finally { setBusy(false); }
  };
  return (
    <>
      <svg ref={ref} className="voucher" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 650" width="560" height="650" fontFamily="Arial, Helvetica, sans-serif" fill="#1d1420" role="img" aria-label={`Voucher ${voucherNo(v)}, ${rs(v.amount_p)} paid to ${v.paid_to}`}>
        <rect x="1" y="1" width="558" height="648" fill="#fff" stroke="#1d1420" strokeWidth="2" />
        <text x="36" y="56" fontSize="28" fontWeight="700">Archezign</text>
        <text x="524" y="54" fontSize="20" fontWeight="700" textAnchor="end">{v.mode === "cash" ? "Cash voucher" : "Payment voucher"}</text>
        <text x="36" y="92" fontSize="16">No. {voucherNo(v)}</text><text x="524" y="92" fontSize="16" textAnchor="end">{fullDay(v.voucher_date)}</text>
        <line x1="36" x2="524" y1="110" y2="110" stroke="#1d1420" strokeWidth="2" />
        {row(146, "Paid to", v.paid_to)}
        {row(212, "Towards", v.purpose || (v.vendor_id ? "On account" : ""))}
        {row(278, "Site", site)}
        {row(344, "Paid by", { cash: "Cash", upi: "UPI", bank: "Bank transfer" }[v.mode], 38, 1)}
        <rect x="36" y="402" width="488" height="96" fill="#f5eef4" />
        <text x="54" y="440" fontSize="28" fontWeight="700">{rs(v.amount_p)}</text>
        {wrap(inWords(v.amount_p), 52, 2).map((l, i) => <text key={i} x="54" y={466 + i * 20} fontSize="15">{l}</text>)}
        <text x="36" y="574" fontSize="15">{by}</text>
        <line x1="36" x2="236" y1="584" y2="584" stroke="#1d1420" /><line x1="324" x2="524" y1="584" y2="584" stroke="#1d1420" />
        <text x="36" y="606" fontSize="14" fill="#5d5560">Prepared by</text><text x="324" y="606" fontSize="14" fill="#5d5560">Receiver's signature</text>
        {v.cancelled_at && <text x="280" y="350" fontSize="72" fontWeight="700" fill="#b3261e" opacity=".35" textAnchor="middle" transform="rotate(-25 280 330)">CANCELLED</text>}
      </svg>
      {backend.sample ? <p className="hint">Sharing to WhatsApp and printing work in the installed app, not in this preview.</p>
        : <div className="acts"><Btn kind="main" disabled={busy} onClick={share}><Icon name="share" />Share</Btn><Btn onClick={() => window.print()}><Icon name="print" />Print</Btn></div>}
    </>
  );
}
