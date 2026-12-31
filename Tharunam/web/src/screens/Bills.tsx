// M1 back office: every bill, flagged ones first; the editor to fix, confirm, void or claim.
import { useState } from "react";
import { useMasters } from "../data";
import { csv, day, download, FLAG_TEXT, fromPaise, go, isBoss, nm, q, rpc, rs, sb, toPaise, useLang, useLoad, useMe, useT, type Row } from "../lib";
import { readBill } from "../reader";
import { SettlePanel } from "../recon";
import { REVIEW } from "./Goods";
import { Btn, CheckHelp, CheckTip, Chip, Err, Field, Icon, ItemPicker, KV, Loading, NumIn, Page, PageLoading, Photos, Select, Sheet, Table, Tabs, TextIn, toast } from "../ui";

export default function Bills() {
  const t = useT();
  const m = useMasters();
  const [tab, setTab] = useState("check");
  const [loc, setLoc] = useState("");
  const [vendor, setVendor] = useState("");
  const [s, setS] = useState("");
  const { data, error } = useLoad(() => {
    let x = sb.from("purchase_bills").select("id, vendor_id, vendor_text, location_id, bill_no, bill_date, printed_total_p, status, flags, source, created_at")
      .is("deleted_at", null).order("bill_date", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false }).limit(400);
    if (tab === "check") x = x.in("status", ["draft", "received"]);
    if (tab === "confirmed") x = x.eq("status", "confirmed");
    if (tab === "history") x = x.eq("status", "history");
    if (loc) x = x.eq("location_id", loc);
    if (vendor) x = x.eq("vendor_id", vendor);
    if (s.trim()) x = x.ilike("bill_no", `%${s.trim()}%`);
    return q<Row[]>(x);
  }, [tab, loc, vendor, s]);
  const rows = (data ?? []).slice().sort((a, b) => (tab === "check" ? (b.flags?.length ?? 0) - (a.flags?.length ?? 0) : 0));
  const exportCsv = () => download("bills.csv", csv(rows, [["bill_date", "Date"], ["vendor_id", "Vendor", (v, r) => m.byId.get(String(v))?.name ?? r.vendor_text],
    ["bill_no", "Bill no"], ["location_id", "Shop", (v) => m.byId.get(String(v))?.name ?? ""], ["printed_total_p", "Total ₹", (v) => (v == null ? "" : Number(v) / 100)],
    ["status", "Status"], ["flags", "Flags", (v) => ((v as string[]) ?? []).join(" ")]]));
  return (
    <Page title={t("Bills")} back="" right={<span className="row-btns"><Btn small onClick={exportCsv}>CSV</Btn><Btn small kind="primary" onClick={() => go("receive")}><Icon name="add" size={20} /> {t("New")}</Btn></span>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "check", label: t("Not confirmed") }, { id: "confirmed", label: t("Confirmed") }, { id: "history", label: t("History") }, { id: "all", label: t("All") }]} />
      <p className="hint-box small">{t("To settle checks and follow up with vendors, use")} <a href="#/reconcile">{t("Reconcile bills")}</a>.</p>
      <div className="filters">
        <Select value={loc} onChange={setLoc} placeholder={t("All shops")} options={m.locations.map((l) => ({ value: l.id, label: l.name }))} label={t("Shop")} />
        <Select value={vendor} onChange={setVendor} placeholder={t("All vendors")} options={m.vendors.map((v) => ({ value: v.id, label: v.name }))} label={t("Vendor")} />
        <TextIn type="search" placeholder={t("Bill no")} value={s} onValue={setS} aria-label={t("Bill no")} />
      </div>
      <Err error={error} />
      {!data ? <Loading /> : (
        <Table rows={rows} onRow={(r) => go(`bill/${r.id}`)} empty={t("No bills here.")} cols={[
          { k: "bill_date", p: "bare", h: t("Date"), f: (v) => day(v) },
          { k: "vendor_id", p: "title", h: t("Vendor"), f: (v, r) => m.byId.get(String(v))?.name ?? r.vendor_text ?? "?" },
          { k: "bill_no", h: t("No") },
          { k: "location_id", p: "bare", h: t("Shop"), f: (v) => m.byId.get(String(v))?.name ?? <Chip tone="bad">?</Chip> },
          { k: "printed_total_p", p: "amount", h: t("Total"), cls: "n", f: (v) => rs(v) },
          { k: "flags", p: "chip", h: t("Checks"), f: (v) => ((v as string[]) ?? []).length ? <span className="flagchips">{(v as string[]).map((f) => <CheckTip key={f} code={f} />)}</span> : <Chip tone="ok">ok</Chip> },
          { k: "status", p: "hide", h: t("Status") },
        ]} />
      )}
    </Page>
  );
}

type Line = Row & { _key: string };

export function BillEdit({ id }: { id?: string }) {
  const t = useT();
  const lang = useLang();
  const me = useMe();
  const m = useMasters();
  const { data, error, reload } = useLoad(async () => {
    const bill = await q<Row>(sb.from("purchase_bills").select("*").eq("id", id!).single());
    const lines = await q<Row[]>(sb.from("purchase_bill_lines").select("*").eq("bill_id", id!).order("line_no"));
    const rec = await q<Row[]>(sb.from("receipts").select("id, note_no, review, received_at, business_date, receipt_lines(bill_line_id, qty_received, condition, note)").eq("bill_id", id!));
    const claims = await q<Row[]>(sb.from("claims").select("id, bill_line_id, value_p, reason, status").in("bill_line_id", lines.map((l) => l.id).concat(["00000000-0000-0000-0000-000000000000"])));
    const pos = bill.vendor_id ? await q<Row[]>(sb.from("purchase_orders").select("id, po_no, created_at, status").eq("vendor_id", bill.vendor_id).not("status", "in", "(waiting,refused,cancelled)").order("created_at", { ascending: false }).limit(20)) : [];
    return { bill, lines, rec: rec[0] ?? null, claims, pos };
  }, [id]);
  const [head, setHead] = useState<Row | null>(null);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [claimFor, setClaimFor] = useState<Row | null>(null);
  const [pickFor, setPickFor] = useState<string | null>(null);

  if (error) return <Page title={t("Bill")} back="bills"><Err error={error} /></Page>;
  if (!data) return <PageLoading title={t("Bill")} back="bills" />;
  const b = data.bill;
  const h = head ?? {
    vendor_id: b.vendor_id ?? "", vendor_text: b.vendor_text ?? "", location_id: b.location_id ?? "", bill_no: b.bill_no ?? "", bill_date: b.bill_date ?? "",
    mode: b.mode ?? "", printed_total: fromPaise(b.printed_total_p), tax: fromPaise(b.tax_total_p), delivery: fromPaise(b.delivery_p), round: fromPaise(b.round_off_p),
    balance: fromPaise(b.printed_balance_p), billing_entity_id: b.billing_entity_id ?? "", billed_to_text: b.billed_to_text ?? "", review_note: b.review_note ?? "",
  };
  const ls: Line[] = lines ?? data.lines.map((l) => ({ ...l, _key: l.id, qty: l.qty ?? "", rate: fromPaise(l.rate_p), amount: fromPaise(l.amount_p) }));
  const setH = (p: Row) => setHead({ ...h, ...p });
  const setL = (k: string, p: Row) => setLines(ls.map((l) => (l._key === k ? { ...l, ...p } : l)));
  const locked = b.status === "void" || !!b.reconciled_at;
  const received = !!data.rec;
  const recBy = new Map((data.rec?.receipt_lines ?? []).map((r: Row) => [r.bill_line_id, r]));
  const lineSum = ls.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const total = lineSum + (Number(h.tax) || 0) + (Number(h.delivery) || 0) + (Number(h.round) || 0);

  const save = async (andConfirm = false) => {
    setBusy("save"); setErr("");
    try {
      const flags = await rpc<string[]>("save_bill", {
        p_bill: b.id,
        p_head: {
          vendor_id: h.vendor_id || "", vendor_text: h.vendor_text, location_id: h.location_id, bill_no: h.bill_no, bill_date: h.bill_date, mode: h.mode,
          printed_total_p: toPaise(String(h.printed_total)) ?? "", tax_total_p: toPaise(String(h.tax)) ?? 0, delivery_p: toPaise(String(h.delivery)) ?? 0,
          round_off_p: toPaise(String(h.round)) ?? 0, printed_balance_p: toPaise(String(h.balance)) ?? "", billing_entity_id: h.billing_entity_id || "",
          billed_to_text: h.billed_to_text, review_note: h.review_note,
        },
        p_lines: ls.map((l) => ({ id: l.id ?? null, item_id: l.item_id ?? null, item_text: l.item_text, unit: l.unit ?? "", factor: l.factor ?? null,
          qty: l.qty === "" ? null : Number(l.qty), rate_p: toPaise(String(l.rate ?? "")), amount_p: toPaise(String(l.amount ?? "")),
          gst_pct: Number(l.gst_pct) || 0, hand_mark: l.hand_mark || null })),
      });
      if (andConfirm) await rpc("confirm_bill", { p_bill: b.id, p_note: h.review_note || null });
      toast(andConfirm ? t("Confirmed") : flags.length ? `${t("Saved")} · ${flags.length} ${t("check(s) still open")}` : t("Saved"));
      setHead(null); setLines(null); reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const reread = async () => {
    setBusy("read"); setErr("");
    try { await readBill(b.id); toast(t("Read again")); setHead(null); setLines(null); reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const voidIt = async () => {
    const why = prompt(t("Why is this bill void? (duplicate, wrong photo…)"));
    if (!why) return;
    try { await rpc("void_bill", { p_bill: b.id, p_reason: why }); toast(t("Voided")); go("bills"); } catch (e) { setErr((e as Error).message); }
  };

  const vendorName = m.byId.get(b.vendor_id)?.name ?? b.vendor_text ?? t("Unknown vendor");
  return (
    <Page title={`${vendorName} ${b.bill_no ?? ""}`} back="bills" right={<Chip tone={b.status === "confirmed" ? "ok" : b.status === "void" ? "bad" : "wait"}>{b.status}</Chip>}>
      {b.status !== "history" && b.status !== "void" && <SettlePanel bill={b} lines={data.lines} onChange={() => { setHead(null); setLines(null); reload(); }} />}
      {b.status !== "history" && b.status !== "void" && (
        <KV rows={[
          [t("Delivery note"), data.rec ? <a href={`#/note/${data.rec.id}`}>{t("Note")} {data.rec.note_no} · {t(...REVIEW[data.rec.review].label)}</a> : <Chip tone="wait">{t("not signed yet")}</Chip>],
          [t("Paper bill"), b.paper_at ? `${t("with the accountant")} · ${day(b.paper_at)}${b.paper_note ? ` · ${b.paper_note}` : ""}` : <Chip tone="wait">{t("not received")}</Chip>],
          ...(data.pos.length ? [[t("Our order"), <span key="po">{b.po_id && <><a href={`#/po/${b.po_id}`}>{t("Open")}</a> </>}<Select value={b.po_id ?? ""} label={t("Our order")} placeholder={t("No order")} options={data.pos.map((x) => ({ value: x.id, label: `${x.po_no} · ${day(x.created_at)}` }))}
            onChange={async (v) => { try { await rpc("link_bill_po", { p_bill: b.id, p_po: v || null }); toast(t("Saved")); reload(); } catch (e) { setErr((e as Error).message); } }} /></span>] as [string, React.ReactNode]] : []),
        ]} />
      )}
      {b.status !== "history" && b.status !== "void" && <h2 className="settle-head">{t("The bill")}</h2>}
      <div className="bill-grid">
        <div className="bill-photos"><Photos paths={b.photos ?? []} />{!b.photos?.length && <p className="muted">{t("No photo")}</p>}</div>
        <div>
          {(b.status === "history" || b.status === "void") && (b.flags ?? []).length > 0 && (
            <ul className="flags">
              {(b.flags as string[]).map((f) => <li key={f}><Chip tone="bad">!</Chip><div>{t(...(FLAG_TEXT[f] ?? [f]))}{detail(b.flag_detail, f, b.extract_raw)}<CheckHelp code={f} /></div></li>)}
            </ul>
          )}
          <div className="form-grid">
            <Field label={t("Vendor")}><Select value={h.vendor_id} onChange={(v) => setH({ vendor_id: v })} placeholder={t("Not in list")} options={m.vendors.map((v) => ({ value: v.id, label: v.name }))} /></Field>
            {!h.vendor_id && <Field label={t("Vendor as written")}><TextIn value={h.vendor_text} onValue={(v) => setH({ vendor_text: v })} /></Field>}
            <Field label={t("Received at")}><Select value={h.location_id} onChange={(v) => setH({ location_id: v })} placeholder="—" options={m.locations.map((l) => ({ value: l.id, label: l.name }))} /></Field>
            <Field label={t("Bill no")}><TextIn value={h.bill_no} onValue={(v) => setH({ bill_no: v })} /></Field>
            <Field label={t("Bill date")}><input type="date" value={h.bill_date} onChange={(e) => setH({ bill_date: e.target.value })} /></Field>
            <Field label={t("Cash or credit")}><Select value={h.mode} onChange={(v) => setH({ mode: v })} placeholder="—" options={[{ value: "credit", label: t("Credit") }, { value: "cash", label: t("Cash") }]} /></Field>
            <Field label={t("Billed to")} hint={h.billed_to_text ? `“${h.billed_to_text}”` : undefined}>
              <Select value={h.billing_entity_id} onChange={(v) => setH({ billing_entity_id: v })} placeholder={t("(as written)")} options={m.entities.map((e) => ({ value: e.id, label: `${e.name}${e.approved ? "" : " — not approved"}` }))} />
            </Field>
            <Field label={t("Printed total ₹")}><NumIn value={String(h.printed_total)} onChange={(v) => setH({ printed_total: v })} /></Field>
            <Field label={t("GST ₹ (if not in lines)")}><NumIn value={String(h.tax)} onChange={(v) => setH({ tax: v })} /></Field>
            <Field label={t("Delivery ₹")}><NumIn value={String(h.delivery)} onChange={(v) => setH({ delivery: v })} /></Field>
            <Field label={t("Round off ₹")}><input inputMode="decimal" value={String(h.round)} onChange={(e) => setH({ round: e.target.value.replace(/[^0-9.-]/g, "") })} /></Field>
            <Field label={t("Balance printed on bill ₹")}><NumIn value={String(h.balance)} onChange={(v) => setH({ balance: v })} /></Field>
          </div>
        </div>
      </div>

      <div className="table-wrap">
        <table className="edit">
          <thead><tr><th>#</th><th>{t("Item")}</th><th>{t("Unit")}</th><th className="n">{t("Qty")}</th><th className="n">{t("Rate ₹")}</th><th className="n">{t("Amount ₹")}</th><th className="n">GST%</th><th>{t("Mark")}</th><th>{t("Came")}</th><th /></tr></thead>
          <tbody>
            {ls.map((l, i) => {
              const it = l.item_id ? m.byId.get(l.item_id) : null;
              const rec = recBy.get(l.id) as Row | undefined;
              const claim = data.claims.find((c) => c.bill_line_id === l.id);
              return (
                <tr key={l._key} className={(l.flags ?? []).length ? "flagged" : ""}>
                  <td>{i + 1}</td>
                  <td>
                    <button type="button" className="link" onClick={() => setPickFor(l._key)}>{it ? nm(lang, it) : <span className="bad">{l.item_text || t("choose")} ?</span>}</button>
                    {it && l.item_text && it.name !== l.item_text && <small className="muted"> “{l.item_text}”</small>}
                    {(l.flags ?? []).map((f: string) => <CheckTip key={f} code={f} />)}
                  </td>
                  <td><input className="w5" value={l.unit ?? ""} onChange={(e) => setL(l._key, { unit: e.target.value })} aria-label={t("Unit")} /></td>
                  <td className="n"><input className="w6" inputMode="decimal" value={l.qty ?? ""} onChange={(e) => setL(l._key, { qty: e.target.value })} aria-label={t("Qty")} /></td>
                  <td className="n"><input className="w7" inputMode="decimal" value={l.rate ?? ""} onChange={(e) => setL(l._key, { rate: e.target.value })} aria-label={t("Rate")} /></td>
                  <td className="n"><input className="w7" inputMode="decimal" value={l.amount ?? ""} onChange={(e) => setL(l._key, { amount: e.target.value })} aria-label={t("Amount")} /></td>
                  <td className="n"><input className="w4" inputMode="decimal" value={l.gst_pct ?? 0} onChange={(e) => setL(l._key, { gst_pct: e.target.value })} aria-label="GST" /></td>
                  <td><input className="w7" value={l.hand_mark ?? ""} onChange={(e) => setL(l._key, { hand_mark: e.target.value })} aria-label={t("Pen mark")} /></td>
                  <td>{rec ? <Chip tone={rec.condition === "ok" ? "ok" : "bad"}>{Number(rec.qty_received)} {rec.condition !== "ok" ? rec.condition : ""}</Chip> : "—"}</td>
                  <td>
                    {claim ? <Chip tone="wait">{t("claim")} {rs(claim.value_p)}</Chip>
                      : l.id && <button type="button" className="link" onClick={() => setClaimFor(l)}>{t("claim")}</button>}
                    {!received && <button type="button" className="link bad" onClick={() => setLines(ls.filter((x) => x._key !== l._key))} aria-label={t("Delete line")}><Icon name="close" size={20} /></button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!locked && <Btn small onClick={() => setLines([...ls, { _key: crypto.randomUUID(), item_text: "", unit: "", qty: "", rate: "", amount: "", gst_pct: 0 }])}><Icon name="add" size={20} /> {t("Line")}</Btn>}
      <KV rows={[[t("Lines"), rs(Math.round(lineSum * 100))], [t("With GST, delivery, round off"), rs(Math.round(total * 100))], [t("Printed total"), rs(toPaise(String(h.printed_total)))],
        [t("Difference"), <span className={Math.abs(total - Number(h.printed_total || 0)) > 1.5 && h.printed_total !== "" ? "bad" : ""}>{rs(Math.round((Number(h.printed_total || 0) - total) * 100))}</span>]]} />
      <Field label={t("Note for review")} wide><TextIn value={h.review_note} onValue={(v) => setH({ review_note: v })} /></Field>
      {received && <p className="muted">{t("Received")} {day(data.rec.business_date)} — {t("quantities received stay as ticked; editing lines changes cost and checks only.")}</p>}
      <Err error={err} />
      {b.reconciled_at && <p className="muted small">{t("Reconciled bills are locked. Open it again (above) to change it.")}</p>}
      {!locked && (
        <div className={`row-btns ${head || lines ? "sticky" : ""}`}>
          <Btn kind="primary" disabled={!!busy} onClick={() => save(false)}>{busy === "save" ? "…" : t("Save and check")}</Btn>
          {["owner", "admin", "finance", "data_entry"].includes(me.role) && b.status !== "history" && <Btn disabled={!!busy} onClick={() => save(true)}>{t("Save and confirm")}</Btn>}
          {(b.photos ?? []).length > 0 && <Btn disabled={!!busy} onClick={reread}>{busy === "read" ? t("Reading…") : t("Read photo again")}</Btn>}
          {!received && (isBoss(me.role) || me.role === "data_entry") && <Btn kind="danger" disabled={!!busy} onClick={voidIt}>{t("Void")}</Btn>}
        </div>
      )}
      {pickFor && (
        <Sheet title={t("Which item is this?")} onClose={() => setPickFor(null)}>
          <p className="muted">“{ls.find((l) => l._key === pickFor)?.item_text}”</p>
          <ItemPicker items={m.items} autoFocus onPick={(it) => { setL(pickFor, { item_id: it.id, unit: ls.find((l) => l._key === pickFor)?.unit || it.base_unit }); setPickFor(null); }} />
          <p className="muted small">{t("Not in the list? Add it in Set-up › Items, with this spelling as an alias so the next bill matches by itself.")}</p>
        </Sheet>
      )}
      {claimFor && <RaiseClaim line={claimFor} onClose={() => setClaimFor(null)} onDone={() => { setClaimFor(null); reload(); }} />}
    </Page>
  );
}

function detail(d: Row | null, f: string, raw: Row | null) {
  if (f === "READER_UNSURE" && raw?.issues) return <span className="muted"> — {(raw.issues as Row[]).filter((i) => i.level === "fix").map((i) => (i.line == null ? "" : `#${i.line + 1} `) + i.message).join("; ")}</span>;
  if (!d) return null;
  const x = d[f];
  if (f === "TOTAL_MISMATCH" && x) return <span className="muted"> — {rs(x.lines)} vs {rs(x.printed)} ({rs(x.diff)})</span>;
  if (f === "ENTITY_NOT_APPROVED" && x) return <span className="muted"> — {String(x)}</span>;
  if (f === "UNKNOWN_BUYER" && x) return <span className="muted"> — “{String(x)}”</span>;
  if (f === "DATE_OUT_OF_SEQUENCE" && x) return <span className="muted"> — {x.before ?? "?"} … {x.after ?? "?"}</span>;
  const per = Object.entries(d).filter(([k]) => k.startsWith(`${f}:`)).map(([k, v]) => `#${k.split(":")[1]} ${(v as Row).item ?? ""}`);
  return per.length ? <span className="muted"> — {per.join("; ")}</span> : null;
}

function RaiseClaim({ line, onClose, onDone }: { line: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [reason, setReason] = useState("overbilled");
  const [value, setValue] = useState("");
  const [qn, setQn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    try { await rpc("raise_claim", { p_bill_line: line.id, p_reason: reason, p_value_p: Math.round(Number(value) * 100), p_qty: Number(qn) || 0, p_note: note || null }); toast(t("Claim raised")); onDone(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={t("Raise a claim")} onClose={onClose} footer={<Btn kind="primary" className="block" disabled={!(Number(value) > 0)} onClick={save}>{t("Raise")}</Btn>}>
      <p>{line.item_text} · {line.qty} {line.unit} · {rs(line.amount_p)}</p>
      <Field label={t("Why")}><Select value={reason} onChange={setReason} options={[
        { value: "overbilled", label: t("Overbilled (e.g. 100 kg for 0.1 kg)") }, { value: "price_mismatch", label: t("Price above agreed") },
        { value: "short", label: t("Short") }, { value: "not_received", label: t("Not received") }, { value: "damaged", label: t("Damaged") }, { value: "wrong_item", label: t("Wrong item") }]} /></Field>
      <Field label={t("Amount to recover ₹")}><NumIn value={value} onChange={setValue} /></Field>
      <Field label={t("Quantity (optional)")}><NumIn value={qn} onChange={setQn} /></Field>
      <Field label={t("Note")}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
    </Sheet>
  );
}
