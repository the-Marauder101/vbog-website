// Small set of building blocks. Big targets, few choices, words plus colour for every status.
import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ICONS, type IconName } from "./icons";
import { nm, signedUrl, useLang, useT, type Row } from "./lib";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "danger" | "ghost" | ""; small?: boolean };
/** A Material Symbols icon (see icons.ts). Decorative unless given a label. */
export function Icon({ name, size = 24, className = "", label }: { name: IconName; size?: number; className?: string; label?: string }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 -960 960 960" fill="currentColor"
         aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label} focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Btn({ kind = "", small, className = "", ...p }: BtnProps) {
  return <button type="button" className={`btn ${kind} ${small ? "small" : ""} ${className}`} {...p} />;
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  if (isValidElement(children) && children.type === Choice) {
    return (
      <div className={`field ${wide ? "wide" : ""}`} role="group" aria-label={label}>
        <span className="label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}
      </div>
    );
  }
  return (
    <label className={`field ${wide ? "wide" : ""}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function NumIn({ value, onChange, suffix, placeholder, autoFocus, label }: {
  value: string; onChange: (v: string) => void; suffix?: string; placeholder?: string; autoFocus?: boolean; label?: string;
}) {
  return (
    <span className="num">
      <input inputMode="decimal" value={value} placeholder={placeholder} autoFocus={autoFocus} aria-label={label}
             onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} />
      {suffix && <span className="suffix" aria-hidden="true">{suffix}</span>}
    </span>
  );
}

export function TextIn(p: React.InputHTMLAttributes<HTMLInputElement> & { onValue: (v: string) => void }) {
  const { onValue, ...rest } = p;
  return <input {...rest} onChange={(e) => onValue(e.target.value)} />;
}

export function Select({ value, onChange, options, placeholder, label }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; label?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Choice({ value, onChange, options, cols }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string; sub?: string }[]; cols?: number;
}) {
  return (
    <div className="choice" style={cols ? { gridTemplateColumns: `repeat(${cols}, 1fr)` } : undefined} role="radiogroup">
      {options.map((o) => (
        <button type="button" key={o.value} role="radio" aria-checked={value === o.value}
                className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const t = useT();
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", on);
    document.body.classList.add("locked");
    return () => { document.removeEventListener("keydown", on); document.body.classList.remove("locked"); };
  }, [onClose]);
  return (
    <div className="sheet-wrap" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button type="button" className="x" onClick={onClose} aria-label={t("Close", "बंद करें", "மூடு")}><Icon name="close" /></button></header>
        <div className="sheet-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export type Tone = "ok" | "wait" | "bad" | "none" | "info";
export function Chip({ tone = "none", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`chip ${tone}`}>{children}</span>;
}

export function Section({ title, right, children }: { title: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head"><h2>{title}</h2>{right}</div>
      {children}
    </section>
  );
}

export function Page({ title, back, right, children }: { title: string; back?: string; right?: ReactNode; children: ReactNode }) {
  const t = useT();
  return (
    <main className="page">
      <div className="page-head">
        {back !== undefined && <a className="back" href={`#/${back}`} aria-label={t("Back", "वापस", "பின்")}><Icon name="arrow_back" /></a>}
        <h1>{title}</h1>
        {right}
      </div>
      {children}
    </main>
  );
}

export function Loading() { const t = useT(); return <p className="muted pad">{t("Loading…", "लोड हो रहा है…", "ஏற்றுகிறது…")}</p>; }
export function Err({ error }: { error: string }) { return error ? <p className="error" role="alert">{error}</p> : null; }
export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p>; }

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string; badge?: number }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((x) => (
        <button type="button" key={x.id} role="tab" aria-selected={value === x.id} className={value === x.id ? "on" : ""} onClick={() => onChange(x.id)}>
          {x.label}{x.badge ? <span className="badge">{x.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode, string?][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v, cls], i) => <div key={i} className={cls}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

export function SaveBar({ busy, error, onSave, label, disabled }: { busy: boolean; error: string; onSave: () => void; label: string; disabled?: boolean }) {
  const t = useT();
  return (
    <>
      <Err error={error} />
      <Btn kind="primary" className="block" disabled={busy || disabled} onClick={onSave}>{busy ? t("Saving…", "सेव हो रहा है…", "சேமிக்கிறது…") : label}</Btn>
    </>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return <div className={`stat ${tone ?? ""}`}><span className="stat-label">{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</div>;
}

/** Search the item list by name, alias or Hindi/Tamil name. */
export function ItemPicker({ items, onPick, placeholder, autoFocus }: { items: Row[]; onPick: (it: Row) => void; placeholder?: string; autoFocus?: boolean }) {
  const t = useT();
  const lang = useLang();
  const [s, setS] = useState("");
  const hits = useMemo(() => {
    const k = s.trim().toLowerCase();
    if (k.length < 2) return [];
    return items.filter((i) => [i.name, i.name_hi, i.name_ta, ...(i.aliases ?? [])].some((n: string | null) => n && n.toLowerCase().includes(k))).slice(0, 12);
  }, [s, items]);
  return (
    <div className="picker">
      <input type="search" value={s} autoFocus={autoFocus} onChange={(e) => setS(e.target.value)}
             placeholder={placeholder ?? t("Type 2 letters of the item…", "सामान का नाम लिखें…", "பொருளின் பெயர்…")} aria-label={t("Find item", "सामान खोजें", "பொருள் தேடு")} />
      {hits.length > 0 && (
        <ul className="picker-list" role="listbox">
          {hits.map((i) => (
            <li key={i.id}><button type="button" role="option" aria-selected="false" onClick={() => { onPick(i); setS(""); }}>
              <span>{nm(lang, i)}</span><small>{i.base_unit}</small>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Photos from the private bucket, opened full-size on tap. */
export function Photos({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { let live = true; Promise.all(paths.map(signedUrl)).then((u) => { if (live) setUrls(u); }); return () => { live = false; }; }, [paths.join("|")]);
  if (!paths.length) return null;
  return (
    <>
      <div className="photos">
        {urls.map((u, i) => u.includes(".pdf") || paths[i].endsWith(".pdf")
          ? <a key={i} href={u} target="_blank" rel="noreferrer" className="pdf">PDF {i + 1}</a>
          : <button type="button" key={i} onClick={() => setOpen(u)}><img src={u} alt={`Bill photo ${i + 1}`} /></button>)}
      </div>
      {open && <div className="lightbox" onClick={() => setOpen(null)} role="dialog" aria-label="Photo"><img src={open} alt="Bill photo" /></div>}
    </>
  );
}

/** Camera button: on phones opens the back camera. */
export function CameraBtn({ onFiles, label, multiple = true }: { onFiles: (f: File[]) => void; label: string; multiple?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/*,application/pdf" capture="environment" multiple={multiple} hidden
             onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) onFiles(f); }} />
      <Btn kind="primary" className="block camera" onClick={() => ref.current?.click()}><Icon name="photo_camera" /> {label}</Btn>
    </>
  );
}

type ToastMsg = { id: number; text: string; tone: "ok" | "bad" | "wait" };
let toastSink: ((m: ToastMsg) => void) | null = null; let toastId = 0;
export function toast(text: string, tone: "ok" | "bad" | "wait" = "ok") { toastSink?.({ id: ++toastId, text, tone }); }
export function Toaster() {
  const [m, setM] = useState<ToastMsg | null>(null);
  useEffect(() => { toastSink = setM; return () => { toastSink = null; }; }, []);
  useEffect(() => { if (!m) return; const h = setTimeout(() => setM(null), 3000); return () => clearTimeout(h); }, [m]);
  return <div className="toast-wrap" aria-live="polite">{m && <div key={m.id} className={`toast ${m.tone}`} role="status">{m.tone === "ok" && <Icon name="check_circle" size={20} />}<span>{m.text}</span></div>}</div>;
}

/** A simple table with a header row; numbers right-aligned by giving the column cls "n". */
export function Table({ cols, rows, empty, onRow }: {
  cols: { k: string; h: string; cls?: string; f?: (v: unknown, r: Row) => ReactNode }[]; rows: Row[]; empty?: string; onRow?: (r: Row) => void;
}) {
  if (!rows.length) return <Empty>{empty ?? "Nothing here."}</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{cols.map((c) => <th key={c.k} className={c.cls}>{c.h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} className={onRow ? "link" : ""} onClick={onRow ? () => onRow(r) : undefined}>
              {cols.map((c) => <td key={c.k} className={c.cls}>{c.f ? c.f(r[c.k], r) : r[c.k] ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
