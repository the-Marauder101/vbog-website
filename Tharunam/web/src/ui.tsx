// Small set of building blocks. Big targets, few choices, words plus colour for every status.
import { createContext, Fragment, isValidElement, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ICONS, type IconName } from "./icons";
import { FLAG_HELP, FLAG_TEXT, nm, signedUrl, useLang, useT, type Row } from "./lib";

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

/** What the shell tells a page: is it a place in the bar (no back arrow), where "up" leads, and the account button. */
export const NavCtx = createContext<{ top: boolean; up: string; account: ReactNode }>({ top: false, up: "", account: null });

/** One header per screen: back arrow (not on places in the bar), title, the page's own button, and the account button on top-level places. */
export function Page({ title, back, right, children }: { title: string; back?: string; right?: ReactNode; children: ReactNode }) {
  const t = useT();
  const nav = useContext(NavCtx);
  const top = back === undefined || (back === "" && nav.top);
  return (
    <>
      <header className="bar">
        <div className="bar-in">
          {!top && <a className="back" href={`#/${back || nav.up}`} aria-label={t("Back", "वापस", "பின்")}><Icon name="arrow_back" /></a>}
          <h1>{title}</h1>
          {right && <div className="bar-right">{right}</div>}
          {top && <div className="bar-account">{nav.account}</div>}
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}

/** Grey bars where the content will be, so nothing jumps when it arrives. */
export function Loading() {
  const t = useT();
  return <div className="skeleton" role="status"><span className="sr">{t("Loading…", "लोड हो रहा है…", "ஏற்றுகிறது…")}</span><i /><i /><i /><i /></div>;
}
export function PageLoading({ title, back }: { title: string; back?: string }) { return <Page title={title} back={back}><Loading /></Page>; }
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
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { let live = true; Promise.all(paths.map(signedUrl)).then((u) => { if (live) setUrls(u); }); return () => { live = false; }; }, [paths.join("|")]);
  if (!paths.length) return null;
  const isPdf = (i: number) => (urls[i] ?? "").includes(".pdf") || paths[i].endsWith(".pdf");
  const images = urls.map((u, i) => ({ u, i })).filter((x) => !isPdf(x.i));
  return (
    <>
      <div className="photos">
        {urls.map((u, i) => isPdf(i)
          ? <a key={i} href={u} target="_blank" rel="noreferrer" className="pdf">PDF {i + 1}</a>
          : <button type="button" key={i} onClick={() => setOpen(images.findIndex((x) => x.i === i))}><img src={u} alt={`Bill photo ${i + 1}`} /></button>)}
      </div>
      {open != null && open >= 0 && <PhotoViewer urls={images.map((x) => x.u)} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

type View = { s: number; x: number; y: number; r: number };
const FIT: View = { s: 1, x: 0, y: 0, r: 0 };

/** Full-screen photo viewer above the whole app: pinch, double-tap or the buttons to zoom, drag to move, rotate,
 *  swipe or arrows between photos. Its own gestures, so the browser never zooms the page behind it. */
export function PhotoViewer({ urls, start, onClose }: { urls: string[]; start: number; onClose: () => void }) {
  const t = useT();
  const [i, setI] = useState(Math.min(start, urls.length - 1));
  const [v, setV] = useState<View>(FIT);
  const stage = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const prev = useRef<{ d: number; mx: number; my: number } | null>(null);
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastTap = useRef(0);
  const many = urls.length > 1;
  const go = (d: number) => { setI((n) => (n + d + urls.length) % urls.length); setV(FIT); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && many) go(1);
      else if (e.key === "ArrowLeft" && many) go(-1);
      else if (e.key === "+" || e.key === "=") zoomBy(1.5);
      else if (e.key === "-") zoomBy(1 / 1.5);
    };
    document.addEventListener("keydown", key);
    document.body.classList.add("locked", "viewing");
    return () => { document.removeEventListener("keydown", key); document.body.classList.remove("locked", "viewing"); };
  }, [onClose, many]);

  // point relative to the stage centre
  const rel = (cx: number, cy: number) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: cx - (r.left + r.width / 2), y: cy - (r.top + r.height / 2) };
  };
  // zoom keeping the point under (cx, cy) still
  const zoomAt = (k: number, cx = 0, cy = 0) => setV((o) => {
    const s = Math.min(6, Math.max(1, o.s * k));
    if (s === 1) return { ...o, s: 1, x: 0, y: 0 };
    const f = s / o.s;
    return { ...o, s, x: cx - (cx - o.x) * f, y: cy - (cy - o.y) * f };
  });
  const zoomBy = (k: number) => zoomAt(k);

  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      prev.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      swipe.current = null;
    } else if (pts.current.size === 1) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        const c = rel(e.clientX, e.clientY);
        if (v.s > 1) setV((o) => ({ ...o, s: 1, x: 0, y: 0 })); else zoomAt(2.5, c.x, c.y);
        lastTap.current = 0;
      } else lastTap.current = now;
      swipe.current = { x: e.clientX, y: e.clientY, t: now };
    }
  };
  const move = (e: React.PointerEvent) => {
    const p = pts.current.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && prev.current) {
      const [a, b] = [...pts.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const c = rel(mx, my);
      const k = d / (prev.current.d || d);
      const px = mx - prev.current.mx, py = my - prev.current.my;
      prev.current = { d, mx, my };
      setV((o) => {
        const s = Math.min(6, Math.max(1, o.s * k));
        if (s === 1) return { ...o, s: 1, x: 0, y: 0 };
        const f = s / o.s;
        return { ...o, s, x: c.x - (c.x - o.x) * f + px, y: c.y - (c.y - o.y) * f + py };
      });
    } else if (pts.current.size === 1 && v.s > 1) {
      setV((o) => ({ ...o, x: o.x + dx, y: o.y + dy }));
    }
  };
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) prev.current = null;
    const sw = swipe.current;
    if (sw && pts.current.size === 0 && v.s === 1 && many) {
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - sw.t < 600) go(dx < 0 ? 1 : -1);
    }
    if (pts.current.size === 0) swipe.current = null;
  };
  const wheel = (e: React.WheelEvent) => { const c = rel(e.clientX, e.clientY); zoomAt(e.deltaY < 0 ? 1.25 : 1 / 1.25, c.x, c.y); };

  const side = v.r % 180 !== 0;
  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={t("Bill photo", "बिल की फोटो", "பில் படம்")}>
      <div className="viewer-bar">
        <button type="button" className="viewer-btn" onClick={onClose} aria-label={t("Close", "बंद करें", "மூடு")}><Icon name="close" /></button>
        <span className="viewer-count">{many ? `${i + 1} / ${urls.length}` : ""}</span>
        <button type="button" className="viewer-btn" onClick={() => setV((o) => ({ ...o, r: (o.r + 90) % 360 }))} aria-label={t("Turn", "घुमाएँ", "திருப்பு")}><Icon name="rotate_right" /></button>
      </div>
      <div ref={stage} className="viewer-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
        <img src={urls[i]} alt={`${t("Bill photo", "बिल की फोटो", "பில் படம்")} ${i + 1}`} draggable={false} className={side ? "side" : ""}
             style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.s}) rotate(${v.r}deg)` }} />
        {many && <button type="button" className="viewer-btn viewer-prev" onClick={() => go(-1)} aria-label={t("Previous photo", "पिछली फ़ोटो", "முந்தைய படம்")}><Icon name="chevron_left" /></button>}
        {many && <button type="button" className="viewer-btn viewer-next" onClick={() => go(1)} aria-label={t("Next photo", "अगली फ़ोटो", "அடுத்த படம்")}><Icon name="chevron_right" /></button>}
      </div>
      <div className="viewer-bar viewer-tools">
        <button type="button" className="viewer-btn" disabled={v.s <= 1} onClick={() => zoomBy(1 / 1.5)} aria-label={t("Zoom out", "छोटा करें", "சிறிதாக்கு")}><Icon name="zoom_out" /></button>
        <button type="button" className="viewer-btn wide" disabled={v.s === 1 && v.r === 0} onClick={() => setV(FIT)}><Icon name="fit_screen" />{t("Fit", "पूरा", "முழுதும்")}</button>
        <button type="button" className="viewer-btn" disabled={v.s >= 6} onClick={() => zoomBy(1.5)} aria-label={t("Zoom in", "बड़ा करें", "பெரிதாக்கு")}><Icon name="zoom_in" /></button>
      </div>
    </div>,
    document.body,
  );
}

/** "What to check" under a check: tap to show the steps in place. */
export function CheckHelp({ code }: { code: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!FLAG_HELP[code]) return null;
  return (
    <div className="check-help">
      <button type="button" className="help-toggle" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <Icon name="help" size={18} />{t("What to check", "क्या जाँचें", "எதைச் சரிபார்க்க")}
      </button>
      {open && <p className="help-text">{t(...FLAG_HELP[code])}</p>}
    </div>
  );
}

/** A check chip that explains itself: tap (or click) for what the check means and what to look at. */
export function CheckTip({ code, label }: { code: string; label?: ReactNode }) {
  const t = useT();
  const [at, setAt] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const bub = useRef<HTMLDivElement>(null);
  const id = useMemo(() => `tip-${Math.random().toString(36).slice(2, 9)}`, []);
  useEffect(() => {
    if (!at) return;
    const out = (e: Event) => { const n = e.target as Node; if (!bub.current?.contains(n) && !btn.current?.contains(n)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    const gone = () => { const r = btn.current?.getBoundingClientRect(); if (!r || r.bottom < 0 || r.top > window.innerHeight) setAt(null); else setAt(r); };
    document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key);
    window.addEventListener("scroll", gone, true); window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", gone, true); window.removeEventListener("resize", gone);
    };
  }, [!!at]);
  const title = FLAG_TEXT[code] ? t(...FLAG_TEXT[code]) : code.replace(/_/g, " ").toLowerCase();
  const help = FLAG_HELP[code];
  const w = Math.min(300, window.innerWidth - 16);
  const pos = at && {
    left: Math.max(8, Math.min(at.left, window.innerWidth - w - 8)), width: w,
    ...(at.bottom + 200 < window.innerHeight ? { top: at.bottom + 6 } : { bottom: window.innerHeight - at.top + 6 }),
  };
  return (
    <>
      <button ref={btn} type="button" className="chip bad tip-btn" aria-expanded={!!at} aria-describedby={at ? id : undefined}
              onClick={(e) => { e.stopPropagation(); setAt(at ? null : e.currentTarget.getBoundingClientRect()); }}>
        {label ?? code.replace(/_/g, " ").toLowerCase()}<Icon name="help" size={16} />
      </button>
      {at && pos && createPortal(
        <div ref={bub} id={id} role="tooltip" className="tip" style={pos} onClick={(e) => e.stopPropagation()}>
          <strong>{title}</strong>
          {help ? <span>{t(...help)}</span> : null}
        </div>, document.body)}
    </>
  );
}

/** Camera button: on phones opens the back camera. */
export function CameraBtn({ onFiles, label, multiple = true, kind = "primary" }: { onFiles: (f: File[]) => void; label: string; multiple?: boolean; kind?: "primary" | "" }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/*,application/pdf" capture="environment" multiple={multiple} hidden
             onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) onFiles(f); }} />
      <Btn kind={kind} className="block camera" onClick={() => ref.current?.click()}><Icon name="photo_camera" /> {label}</Btn>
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

/** True on tablets and laptops. */
export function useWide() {
  const [w, set] = useState(() => window.matchMedia("(min-width: 760px)").matches);
  useEffect(() => { const m = window.matchMedia("(min-width: 760px)"); const on = () => set(m.matches); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);
  return w;
}

/** On a phone: "title" and "amount" share the first line, "chip" goes last, "bare" is a fact that needs no label, "hide" is left out; the rest are labelled facts. */
export type Col = { k: string; h: string; cls?: string; f?: (v: unknown, r: Row) => ReactNode; p?: "title" | "amount" | "chip" | "bare" | "hide" };

/** A list of records. Laptops get a table; phones get one block per record with nothing cut off at the edge.
 *  "compare" keeps the table on phones too, first column pinned: for rows of numbers people read against each other. */
export function Table({ cols, rows, empty, onRow, compare }: { cols: Col[]; rows: Row[]; empty?: string; onRow?: (r: Row) => void; compare?: boolean }) {
  const wide = useWide();
  const t = useT();
  if (!rows.length) return <Empty>{empty ?? t("Nothing here.")}</Empty>;
  const cell = (c: Col, r: Row): ReactNode => (c.f ? c.f(r[c.k], r) : r[c.k] ?? "—");
  if (!wide && !compare) {
    const title = cols.find((c) => c.p === "title") ?? cols[0];
    const amount = cols.find((c) => c.p === "amount");
    const chips = cols.filter((c) => c.p === "chip");
    const facts = cols.filter((c) => c !== title && c !== amount && !chips.includes(c) && c.p !== "hide");
    return (
      <ul className="rows">
        {rows.map((r, i) => {
          const said = facts.map((c) => [c, cell(c, r)] as const).filter(([, v]) => v !== "—" && v !== "" && v != null && v !== false);
          return (
            <li key={r.id ?? i} className={`rec ${onRow ? "open" : ""}`}>
              <div className="rec-top">
                {onRow ? <button type="button" className="rec-open" onClick={() => onRow(r)}>{cell(title, r)}</button> : <strong className="rec-open">{cell(title, r)}</strong>}
                {amount && <span className="rec-amount">{cell(amount, r)}</span>}
              </div>
              {said.length > 0 && <p className="rec-facts">{said.map(([c, v], x) => <Fragment key={c.k}>{x > 0 && <span className="dot" aria-hidden="true"> · </span>}<span>{c.p !== "bare" && c.h && <span className="k">{c.h} </span>}{v}</span></Fragment>)}</p>}
              {chips.length > 0 && <div className="flagchips">{chips.map((c) => <Fragment key={c.k}>{cell(c, r)}</Fragment>)}</div>}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className={`table-wrap ${compare ? "compare" : ""}`}>
      <table>
        <thead><tr>{cols.map((c) => <th key={c.k} className={c.cls}>{c.h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} className={`rec ${onRow ? "open" : ""}`} onClick={onRow ? () => onRow(r) : undefined} tabIndex={onRow ? 0 : undefined}
                onKeyDown={onRow ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) onRow(r); } : undefined}>
              {cols.map((c) => <td key={c.k} className={c.cls}>{cell(c, r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
