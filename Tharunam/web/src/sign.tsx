// Signing a delivery note: photos of the lot that came, the name of whoever takes it, and a drawn signature.
// The signature is saved as a picture next to the bill photos.
import { useEffect, useRef } from "react";
import { photoPath, shrinkImage, useMe, useT, type Row } from "./lib";
import type { OutItem } from "./outbox";
import { Btn, CameraBtn, Field, TextIn } from "./ui";

export type Signed = { name: string; sig: Blob | null; lot: File[]; note: string };
export function useBlankSign(): Signed { const me = useMe(); return { name: me.full_name, sig: null, lot: [], note: "" }; }

/** Draw with a finger or a mouse. */
function SignPad({ onChange }: { onChange: (b: Blob | null) => void }) {
  const t = useT();
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const len = useRef(0);
  const clear = () => {
    const c = ref.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    len.current = 0; onChange(null);
  };
  useEffect(() => {
    const c = ref.current!, r = c.getBoundingClientRect(), k = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * k); c.height = Math.round(r.height * k);
    const g = c.getContext("2d")!;
    g.scale(k, k); g.lineWidth = 2.5; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#171d1a";
  }, []);
  const at = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const move = (e: React.PointerEvent) => {
    if (!last.current) return;
    const p = at(e), g = ref.current!.getContext("2d")!;
    g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke();
    len.current += Math.hypot(p.x - last.current.x, p.y - last.current.y);
    last.current = p;
  };
  // a dot is not a signature
  const up = () => { if (!last.current) return; last.current = null; if (len.current > 40) ref.current!.toBlob((b) => onChange(b), "image/png"); };
  return (
    <div className="signpad">
      <canvas ref={ref} role="img" aria-label={t("Sign here", "यहाँ हस्ताक्षर करें", "இங்கே கையொப்பமிடவும்")}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); }} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <Btn kind="ghost" small onClick={clear}>{t("Clear", "मिटाएँ", "அழி")}</Btn>
    </div>
  );
}

/** The last step of taking a delivery. */
export function SignOff({ value, onChange, keepPhotos }: { value: Signed; onChange: (v: Signed) => void; keepPhotos?: boolean }) {
  const t = useT();
  const set = (p: Partial<Signed>) => onChange({ ...value, ...p });
  return (
    <section className="section signoff">
      <h2>{t("Sign the delivery note", "डिलीवरी नोट पर हस्ताक्षर", "டெலிவரி குறிப்பில் கையொப்பம்")}</h2>
      <CameraBtn kind="" label={value.lot.length ? t("Add another photo", "एक और फोटो", "இன்னொரு புகைப்படம்") : t("Photo of the goods", "माल की फोटो", "பொருட்களின் புகைப்படம்")}
                 onFiles={(f) => set({ lot: [...value.lot, ...f] })} />
      {keepPhotos && !value.lot.length && <p className="muted small">{t("The photos already taken are kept unless you take new ones.", "नई फ़ोटो न लें तो पुरानी फ़ोटो बनी रहेंगी।", "புதிய படம் எடுக்காவிட்டால் பழைய படங்கள் இருக்கும்.")}</p>}
      {value.lot.length > 0 && (
        <ul className="files">{value.lot.map((_, i) => (
          <li key={i}>{t("Photo", "फोटो", "புகைப்படம்")} {i + 1} <button type="button" className="link" onClick={() => set({ lot: value.lot.filter((_, j) => j !== i) })}>{t("Remove", "हटाएँ", "நீக்கு")}</button></li>))}</ul>
      )}
      <Field label={t("Taken by", "किसने लिया", "பெற்றவர்")}><TextIn value={value.name} onValue={(v) => set({ name: v })} autoComplete="name" /></Field>
      <span className="label sign-label">{t("Signature", "हस्ताक्षर", "கையொப்பம்")}</span>
      <SignPad onChange={(b) => set({ sig: b })} />
      <Field label={t("Note (optional)", "नोट", "குறிப்பு")}><TextIn value={value.note} onValue={(v) => set({ note: v })} /></Field>
    </section>
  );
}

/** What is still missing before it can be saved, in words ("" when complete). */
export function useSignMissing(v: Signed, anyCame: boolean, keepPhotos?: boolean) {
  const t = useT();
  if (anyCame && !v.lot.length && !keepPhotos) return t("Take a photo of the goods.", "माल की फोटो लें।", "பொருட்களைப் படம் எடுக்கவும்.");
  if (!v.name.trim()) return t("Write who took the delivery.", "किसने लिया, नाम लिखें।", "பெற்றவரின் பெயரை எழுதவும்.");
  if (!v.sig) return t("Sign in the box.", "बॉक्स में हस्ताक्षर करें।", "பெட்டியில் கையொப்பமிடவும்.");
  return "";
}

/** Database arguments plus the files to upload with them. */
export async function signArgs(place: string, v: Signed): Promise<{ args: Row; files: OutItem["files"] }> {
  const lot = await Promise.all(v.lot.map((f) => shrinkImage(f, 1600, 0.8)));
  const files = lot.map((f) => ({ path: photoPath(place, f.name), blob: f as Blob }));
  const sig = photoPath(place, "signature.png");
  return { args: { p_photos: files.map((f) => f.path), p_signed_name: v.name.trim(), p_signature: sig, p_note: v.note.trim() || null }, files: [...files, { path: sig, blob: v.sig! }] };
}
