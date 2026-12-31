// M3, shop side: goods from the godown. Confirm each line; anything short becomes a claim against the godown.
import { useEffect, useState } from "react";
import { useMasters } from "../data";
import { day, go, nm, q, qty, rs, sb, useLang, useLoad, useT, type Row } from "../lib";
import { send } from "../outbox";
import { useMyPlaces } from "../common";
import { signArgs, SignOff, useBlankSign } from "../sign";
import { Confirm } from "./Receive";
import { Chip, Empty, Err, Field, Loading, NumIn, Page, PageLoading, TextIn, toast } from "../ui";

export default function Incoming({ id, more }: { id?: string; more?: string }) {
  return id ? <One key={id} id={id} redo={more === "redo"} /> : <List />;
}

function List() {
  const t = useT();
  const m = useMasters();
  const places = useMyPlaces().map((p) => p.id);
  const parties = m.parties.filter((p) => p.location_id && places.includes(p.location_id)).map((p) => p.id);
  const { data, error } = useLoad(() => parties.length
    ? q<Row[]>(sb.from("transfers").select("id, transfer_no, transfer_date, status, party_id, created_at, transfer_lines(id)")
        .in("party_id", parties).in("status", ["dispatched", "disputed", "received"]).is("deleted_at", null)
        .order("created_at", { ascending: false }).limit(40))
    : Promise.resolve([]), [parties.join(",")]);
  const waiting = (data ?? []).filter((x) => x.status === "dispatched");
  const done = (data ?? []).filter((x) => x.status !== "dispatched").slice(0, 10);
  return (
    <Page title={t("From godown", "गोदाम से माल", "கிடங்கிலிருந்து")} back="">
      <Err error={error} />
      {!data ? <Loading /> : (
        <>
          {waiting.length === 0 ? <Empty>{t("Nothing waiting from the godown.", "गोदाम से कुछ बाकी नहीं।", "கிடங்கிலிருந்து எதுவும் காத்திருக்கவில்லை.")}</Empty> : (
            <ul className="cards">
              {waiting.map((x) => (
                <li key={x.id}><a href={`#/incoming/${x.id}`} className="card link">
                  <strong>#{x.transfer_no} · {m.byId.get(x.party_id)?.name}</strong>
                  <span className="muted">{day(x.transfer_date)} · {x.transfer_lines.length} {t("items", "सामान", "பொருட்கள்")}</span>
                  <Chip tone="wait">{t("Check now", "अभी जाँचें", "இப்போது சரிபார்")}</Chip>
                </a></li>
              ))}
            </ul>
          )}
          {done.length > 0 && <section className="section"><h2>{t("Recent", "हाल के", "சமீபத்தியவை")}</h2>
            <ul className="list">{done.map((x) => <li key={x.id}>#{x.transfer_no} · {day(x.transfer_date)} · {x.status === "disputed" ? <Chip tone="bad">{t("short", "कम", "குறைவு")}</Chip> : <Chip tone="ok">✓</Chip>}</li>)}</ul></section>}
        </>
      )}
    </Page>
  );
}

function One({ id, redo }: { id: string; redo: boolean }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data, error } = useLoad(async () => ({
    tr: await q<Row>(sb.from("transfers").select("*").eq("id", id).single()),
    lines: await q<Row[]>(sb.from("transfer_lines").select("*").eq("transfer_id", id)),
    rec: (await q<Row[]>(sb.from("receipts").select("id, review_note, photos").eq("transfer_id", id).limit(1)))[0] ?? null,
  }), [id]);
  const [got, setGot] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const blank = useBlankSign();
  const [sign, setSign] = useState(blank);
  const again = redo && !!data?.rec;
  useEffect(() => { if (again) setGot(Object.fromEntries(data!.lines.filter((l) => l.qty_received != null && Number(l.qty_received) !== Number(l.qty)).map((l) => [l.id, String(Number(l.qty_received))]))); }, [again]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (error) return <Page title={t("Transfer", "ट्रांसफ़र", "டிரான்ஸ்ஃபர்")} back="incoming"><Err error={error} /></Page>;
  if (!data) return <PageLoading title={t("Transfer", "ट्रांसफ़र", "டிரான்ஸ்ஃபர்")} back="incoming" />;
  const { tr, lines } = data;
  const isOpen = tr.status === "dispatched" || again;
  const place = m.byId.get(tr.party_id)?.location_id ?? tr.from_location_id;
  const came = lines.some((l) => { const v = got[l.id]; return v === undefined || v === "" || Number(v) > 0; });

  const confirm = async () => {
    setBusy(true); setErr("");
    try {
      const p = lines.map((l) => {
        const v = got[l.id];
        const n = v === undefined || v === "" ? Number(l.qty) : Number(v);
        return { transfer_line_id: l.id, qty_received: n, condition: n === 0 ? "not_received" : n < Number(l.qty) ? "short" : "ok", note: notes[l.id] || null };
      });
      const s = await signArgs(place, sign);
      const r = await send(`${t("Godown transfer", "गोदाम से माल", "கிடங்கு சரக்கு")} #${tr.transfer_no}`, again ? "correct_delivery" : "receive_transfer", { ...(again ? { p_receipt: data.rec!.id } : { p_transfer: id }), p_lines: p, ...s.args }, s.files);
      toast(r.queued ? t("Saved on this phone; will send when online.", "फोन में सेव; नेटवर्क आने पर भेजा जाएगा।", "சேமிக்கப்பட்டது; இணைப்பு வந்ததும் அனுப்பப்படும்.")
                     : t("Confirmed", "पक्का हुआ", "உறுதிசெய்யப்பட்டது"), r.queued ? "wait" : "ok");
      go(r.queued ? "goods" : `note/${(r.data as Row).receipt_id}`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Page title={`#${tr.transfer_no} · ${m.byId.get(tr.party_id)?.name ?? ""}`} back="goods">
      <p className="muted">{day(tr.transfer_date)} · {m.byId.get(tr.from_location_id)?.name}</p>
      {again && data.rec!.review_note && <p className="hint-box bad">{t("Sent back", "वापस भेजा", "திருப்பி அனுப்பப்பட்டது")}: “{data.rec!.review_note}”</p>}
      {isOpen && <p className="hint-box">{t("Count each item. Change the number only if less came.", "हर सामान गिनें। कम आया हो तो ही संख्या बदलें।", "ஒவ்வொரு பொருளையும் எண்ணவும். குறைவாக வந்தால் மட்டும் மாற்றவும்.")}</p>}
      <ul className="lines">
        {lines.map((l) => {
          const it = m.byId.get(l.item_id);
          const v = got[l.id] ?? "";
          const short = v !== "" && Number(v) < Number(l.qty);
          return (
            <li key={l.id} className={short ? "off" : ""}>
              <div className="line-main">
                <strong>{nm(lang, it)}</strong>
                <span className="muted">{t("Sent", "भेजा", "அனுப்பியது")} {qty(l.qty, it?.base_unit)} · {rs(l.price_p)}/{it?.base_unit}</span>
                {!isOpen && <span>{t("Came", "आया", "வந்தது")} {qty(l.qty_received, it?.base_unit)}</span>}
              </div>
              {isOpen && <Field label={t("Came", "आया", "வந்தது")}><NumIn value={v} placeholder={String(Number(l.qty))} onChange={(x) => setGot({ ...got, [l.id]: x })} suffix={it?.base_unit} /></Field>}
              {isOpen && short && <TextIn className="note" placeholder={t("Note (optional)", "नोट", "குறிப்பு")} value={notes[l.id] ?? ""} onValue={(x) => setNotes({ ...notes, [l.id]: x })} />}
            </li>
          );
        })}
      </ul>
      {isOpen && <SignOff value={sign} onChange={setSign} keepPhotos={again && data.rec!.photos?.length > 0} />}
      <Err error={err} />
      {isOpen && <Confirm busy={busy} sign={sign} came={came} keep={again && data.rec!.photos?.length > 0} onClick={confirm} />}
    </Page>
  );
}
