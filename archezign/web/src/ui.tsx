// Building blocks. Big targets, few choices, a word beside every colour.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { backend } from "./backend";
import { ICONS, type IconName } from "./icons";
import type { Entry, Totals as TotalsOf } from "./ledger";
import { day, rs } from "./lib";

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}
export function Btn({ kind = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "quiet" | "danger" | "" }) {
  return <button type="button" {...p} className={`btn ${kind} ${p.className ?? ""}`} />;
}
export function Field({ label, hint, warn, children }: { label: string; hint?: ReactNode; warn?: ReactNode; children: ReactNode }) {
  return <label className={`field ${warn ? "warn" : ""}`}><span>{label}</span>{children}{warn ? <small className="warn">{warn}</small> : hint && <small>{hint}</small>}</label>;
}
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}><span>{label}</span>
      <div className="seg">{options.map(([v, text]) => <button type="button" key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{text}</button>)}</div>
    </div>
  );
}
export const Err = ({ children }: { children?: ReactNode }) => (children ? <p className="error" role="alert">{children}</p> : null);
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Page({ title, back, right, children }: { title: string; back?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <main className="page">
      <header className="head">{back !== undefined && <a className="round" href={`#${back}`} aria-label="Back"><Icon name="arrow_back" /></a>}<h1>{title}</h1>{right}</header>
      {children}
    </main>
  );
}

/** A text box that offers names already in the list. */
export function NameIn({ id, value, onChange, names, placeholder }: { id: string; value: string; onChange: (v: string) => void; names: string[]; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const k = value.trim().toLowerCase();
  const hits = names.filter((n) => n.toLowerCase().includes(k) && n.toLowerCase() !== k).slice(0, 5);
  return (
    <span className="name-in">
      <input id={id} value={value} placeholder={placeholder} autoComplete="off" autoCapitalize="words"
             onChange={(e) => { onChange(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && hits.length > 0 && <span className="hits">{hits.map((n) => <button type="button" key={n} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(n); setOpen(false); }}>{n}</button>)}</span>}
    </span>
  );
}

/** One button for the camera, one for pictures already on the phone (a bill that came on WhatsApp, say). */
export function PhotoButtons({ onFiles, big, quiet, label = "Photograph a bill" }: { onFiles: (f: File[]) => void; big?: boolean; quiet?: boolean; label?: string }) {
  const camera = useRef<HTMLInputElement>(null), files = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) onFiles(f); };
  return (
    <div className={big ? "shoot big" : "shoot"}>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={take} data-testid="camera" />
      <input ref={files} type="file" accept="image/*,application/pdf" multiple hidden onChange={take} data-testid="files" />
      <Btn kind={quiet ? "" : "main"} onClick={() => camera.current?.click()}><Icon name="photo_camera" size={big ? 32 : 24} />{label}</Btn>
      <Btn onClick={() => files.current?.click()}><Icon name="photo_library" />Gallery</Btn>
    </div>
  );
}

/** Photos, full size on tap. Give it blobs just taken or paths already saved. */
const NONE: Blob[] = [];      // one empty list: a new one on every draw would load the photos again and again
export function Photos({ blobs = NONE, paths = [], onRemove }: { blobs?: Blob[]; paths?: string[]; onRemove?: (i: number) => void }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [open, setOpen] = useState("");
  useEffect(() => {
    let live = true;
    const mine = blobs.map((b) => URL.createObjectURL(b));
    Promise.all(paths.map((p) => backend.photoUrl(p).catch(() => ""))).then((u) => { if (live) setUrls([...u, ...mine]); });
    return () => { live = false; mine.forEach((u) => URL.revokeObjectURL(u)); };
  }, [blobs, paths.join("|")]);
  const isPdf = (i: number) => (i < paths.length ? paths[i].endsWith(".pdf") : blobs[i - paths.length]?.type === "application/pdf");
  return (
    <>
      <div className="photos">{urls.map((u, i) => (
        <span key={u || i}>
          {!u ? <em>Photo opens when there is signal</em> : isPdf(i) ? <a href={u} target="_blank" rel="noreferrer">PDF bill</a> : <button type="button" onClick={() => setOpen(u)} aria-label={`Open photo ${i + 1}`}><img src={u} alt="" /></button>}
          {onRemove && i >= paths.length && <button type="button" className="x" aria-label="Remove photo" onClick={() => onRemove(i - paths.length)}><Icon name="close" size={18} /></button>}
        </span>))}
      </div>
      {open && <Zoom src={open} onClose={() => setOpen("")} />}
    </>
  );
}
function Zoom({ src, onClose }: { src: string; onClose: () => void }) {
  const [near, setNear] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="zoom" role="dialog" aria-label="Bill photo">
      <div><img src={src} alt="Bill" className={near ? "near" : ""} onClick={() => setNear(!near)} /></div>
      <button type="button" className="round" onClick={onClose} aria-label="Close photo" autoFocus><Icon name="close" /></button>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="shade" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={title}><header className="head"><h2>{title}</h2><button type="button" className="round" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>{children}</div>
    </div>
  );
}

/** Billed, paid and what is left, always in the same order and words. */
export function Figures({ cost, paid, due }: TotalsOf) {
  return (
    <dl className="figs"><div><dt>Billed</dt><dd>{rs(cost)}</dd></div><div className="paid"><dt>Paid</dt><dd>{rs(paid)}</dd></div>
      {due > 0 ? <div className="owe"><dt>To pay</dt><dd>{rs(due)}</dd></div> : due < 0 ? <div className="extra"><dt>Paid without bill</dt><dd>{rs(-due)}</dd></div> : <div className="even"><dt>To pay</dt><dd>Settled</dd></div>}</dl>
  );
}
export function Totals({ cost, paid, due, opening, extra = 0, title }: TotalsOf & { opening?: number; extra?: number; title?: string }) {
  return (
    <dl className="totals">
      <div className="due"><dt>{title ? `${title}, ` : ""}{due < 0 ? "paid without bill" : "to pay"}</dt><dd>{rs(Math.abs(due))}</dd></div>
      <div><dt>Billed</dt><dd>{rs(cost)}</dd></div>
      <div><dt>Paid</dt><dd>{rs(paid)}</dd></div>
      {extra > 0 && <div><dt>Paid without bill</dt><dd>{rs(extra)}</dd></div>}
      {!!opening && <div><dt>From before</dt><dd>{rs(opening)}</dd></div>}
    </dl>
  );
}
/** The sum under, or over, a list. */
export const Sum = ({ label = "Total", children }: { label?: string; children: ReactNode }) => <p className="sumrow"><span>{label}</span><b>{children}</b></p>;

/** Ledger rows. `sub` says what the reader does not already know from the page: the site, or the vendor. */
export function Entries({ rows, sub, more = 60 }: { rows: (Entry & { balance?: number })[]; sub: (e: Entry) => { title: string; note: string }; more?: number }) {
  const [n, setN] = useState(more);
  if (!rows.length) return <Empty>No entries yet.</Empty>;
  return (
    <>
      <ul className="rows">{rows.slice(0, n).map((e) => {
        const s = sub(e);
        return (
          <li key={e.id} className={e.cancelled ? "off" : ""}><a href={`#${e.kind}-${e.id}`}>
            <span className="grow"><b>{s.title}</b><small>{day(e.date)}, {s.note}</small></span>
            <span className="amt">
              {e.cancelled ? <b>{rs(e.cost || e.paid)}</b> : e.cost ? <b>{rs(e.cost)}</b> : <b className="paid">−{rs(e.paid)}</b>}
              <small>{e.cancelled ? "Cancelled" : e.cost && e.paid ? "Spent" : e.cost ? "Billed" : "Paid"}{e.balance !== undefined && !e.cancelled && `, ${e.balance < 0 ? "without bill" : "to pay"} ${rs(Math.abs(e.balance))}`}</small>
            </span>
          </a></li>);
      })}</ul>
      {rows.length > n && <Btn className="wide" onClick={() => setN(n + more)}>Show older entries</Btn>}
    </>
  );
}
