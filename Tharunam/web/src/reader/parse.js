// Turns the raw text boxes from a photo into a bill, then checks the bill against its
// own arithmetic. No network, no AI: a bill either adds up or it gets flagged.

const TAX_RATIOS = [1, 1.05, 1.12, 1.18, 1.4]; // some vendors print line amounts with GST in them
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;
const letters = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const sum = (list) => round2(list.reduce((a, b) => a + b, 0));
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

/* ---------- small readers ---------- */

/** "₹ 1,860.00" -> 1860. With loose=true, also undoes common handwriting slips (1s0 -> 150). */
export function toNumber(text, loose = false) {
  // The rupee sign is often read as €, ¥, t or +.
  let t = text.replace(/[₹￥¥€,\s]/g, "").replace(/^(rs\.?|[t+](?=\d+[.:]?\d*$)|\.(?=\d+\.\d))/i, "").replace(/[、。]+$/, "").replace(/^(\d+):(\d\d)$/, "$1.$2");
  if (loose && /\d/.test(t)) t = t.replace(/[sS]/g, "5").replace(/[oOσ]/g, "0").replace(/[lI|]/g, "1");
  return /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : null;
}

const WORDS = Object.fromEntries(
  ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen " +
    "seventeen eighteen nineteen").split(" ").map((w, i) => [w, i]));
"twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((w, i) => (WORDS[w] = (i + 2) * 10));
const SCALES = { hundred: 100, thousand: 1e3, lakh: 1e5, lakhs: 1e5, crore: 1e7 };

/** "Two Thousand Two Hundred Ninety One only" -> 2291. Null if any word is unreadable. */
export function wordsToNumber(text) {
  const [rupees, paise = ""] = text.toLowerCase().replace(/^.*words\W*/, "").split(/rupees?\s+and\b/);
  const read = (part) => {
    let total = 0, group = 0, seen = false;
    for (const w of part.match(/[a-z]+/g) || []) {
      if (/^(rupees?|and|only|paise|paisa|inr|rs)$/.test(w)) continue;
      if (w in WORDS) group += WORDS[w];
      else if (w === "hundred") group = (group || 1) * 100;
      else if (w in SCALES) { total += (group || 1) * SCALES[w]; group = 0; }
      else return null;
      seen = true;
    }
    return seen ? total + group : null;
  };
  const whole = read(rupees);
  if (whole == null) return null;
  const part = paise ? read(paise) : 0;
  return part == null ? null : round2(whole + part / 100);
}

/** "Nov", "November" -> 11. "Od" -> 10, because only October starts with O. */
function monthOf(word) {
  const w = word.toLowerCase();
  const exact = MONTHS.indexOf(w.slice(0, 3));
  if (exact >= 0) return exact + 1;
  const same = MONTHS.filter((m) => m[0] === w[0]);
  return same.length === 1 && w.length <= 4 ? MONTHS.indexOf(same[0]) + 1 : 0;
}

/** Any of the date styles seen on these bills -> "2026-11-22", else null. */
export function toDate(text, loose = false) {
  const t = text.replace(/\s+/g, "");
  let m = t.match(/(\d{1,2})[-/. ]?([A-Za-z]{2,9})[-/. ]?(20\d\d|\d\d)(?!\d)/);
  let d, mo, y;
  const month = m && monthOf(m[2]);
  if (month) [d, mo, y] = [+m[1], month, +m[3]];
  else {
    m = t.match(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.]+(20\d\d|\d\d)(?!\d)/);
    // In handwriting a slash often reads as a 1: "20111126" is 20/11/26.
    if (!m && loose) m = t.match(/(?<!\d)(\d\d)[-/.1](\d\d)[-/.1]{1,2}(\d\d)$/);
    if (!m) return null;
    [d, mo, y] = [+m[1], +m[2], +m[3]];
  }
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** 0..1, how alike two names are (edit distance on letters and digits only). */
export function likeness(a, b) {
  a = letters(a); b = letters(b);
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

/* ---------- geometry ---------- */

/** Boxes with their centre straightened, so that one printed line shares one y. */
function straighten(items) {
  const tilts = items
    .map(({ poly: [a, b, c] }) => ({ w: Math.hypot(b[0] - a[0], b[1] - a[1]), h: Math.hypot(c[0] - b[0], c[1] - b[1]), t: Math.atan2(b[1] - a[1], b[0] - a[0]) }))
    .filter((e) => e.w > e.h * 2 && Math.abs(e.t) < 0.6);
  const angle = tilts.length ? median(tilts.map((e) => e.t)) : 0;
  const [cos, sin] = [Math.cos(-angle), Math.sin(-angle)];
  const boxes = [];
  for (const { text, score, poly } of items) {
    const p = poly.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
    const xs = p.map((q) => q[0]);
    const box = {
      text: text.trim(), score, poly,
      left: Math.min(...xs), right: Math.max(...xs),
      y: (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4,
      h: (Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1]) + Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1])) / 2,
    };
    // "170.00 2040.00", "04012000 22.00 Ltr" and "HSN/SAC Quantity" are cells that the detector joined.
    const joined = box.text.match(/^(\d{8}|hsn\s?\/\s?sac)\s+(\S.*)$/i);
    const parts = joined ? joined.slice(1) : box.text.split(/\s+/);
    if (parts.length > 1 && (joined || parts.every((s) => toNumber(s) != null))) {
      const unit = (box.right - box.left) / box.text.length;
      let at = 0;
      for (const part of parts) {
        at = box.text.indexOf(part, at);
        boxes.push({ ...box, text: part, left: box.left + at * unit, right: box.left + (at + part.length) * unit });
        at += part.length;
      }
    } else if (box.text) boxes.push(box);
  }
  for (const b of boxes) b.x = (b.left + b.right) / 2;
  return boxes.sort((a, b) => a.y - b.y);
}

/* ---------- table ---------- */

const HEADERS = {
  name: /^(particulars?|items?name|items?|descriptionofgoods(andservices)?|description(of)?|productname|itemdescription|goodsdescription)$/,
  qty: /^(qty|qnty|onty|quantity|qtynos|aty|oty|totalqty)$/,
  rate: /^(rate|srate|price|priceunitt?|unitprice|rateunit|mrprate)$/,
  amount: /^(amountt?|amountrs|amt|total|totalamount|netamount|netamt|lineamount|value)$/,
  unit: /^(unit|uom)$/,
  other: /^(gstt?|hsn|hsnsac|crates?|crat|pkt|pktnos|ltrkg|per|cgst\w*|sgst|igst|disc|discount|mrp|taxable|taxablevalue|taxableamount|sno|slno|taxrate|taxamount|cess|rateincltax)$/,
};
// The second line of a heading, such as "QTY / (NOS)". Never an item.
const HEADER_TAIL = /^(\(?nos\)?|es|goods|and services|incl\.? ?tax|t\+igst.*|\(?rs\.?\)?|%\)?|s[il1]\.?|(s[il1]\.?\s*)?no\.?|sr\.?)$/i;
const HEADER_WORDS = { particulars: "name", "item name": "name", "description of goods": "name", "product name": "name", quantity: "qty", amount: "amount" };
const FOOTER = /^(sub\s*)?tota[li]?\s*[:;.]?\s*\d*$|^(cgst|sgst|igst|tax summary|bank details|round|grand|net amount|delivery charge|e\.?\s?&\s?o)/i;

/** Every reasonable way to read the heading row. A bill can have two "Rate" or "Amount" columns. */
function findHeaders(boxes) {
  const tagged = [];
  for (const box of boxes) {
    const key = letters(box.text);
    let kind = Object.keys(HEADERS).find((k) => HEADERS[k].test(key));
    if (!kind && key.length > 5) kind = HEADER_WORDS[Object.keys(HEADER_WORDS).find((w) => likeness(key, w) >= 0.75)];
    if (kind) tagged.push({ kind, box });
  }
  let best = null;
  for (const { kind, box } of tagged) {
    if (kind !== "name") continue;
    const row = tagged.filter((t) => t.box !== box && t.kind !== "name" && t.box.x > box.x && Math.abs(t.box.y - box.y) <= box.h * 3.2);
    const score = new Set(row.map((t) => t.kind).filter((k) => k !== "other")).size;
    if (score && (!best || score > best.score)) best = { box, row, score };
  }
  if (!best) return [];
  const { box, row } = best;
  const of = (kind) => row.filter((t) => t.kind === kind).map((t) => t.box);
  const closest = (list) => list.sort((a, b) => Math.abs(a.y - box.y) - Math.abs(b.y - box.y))[0];
  const amounts = of("amount").sort((a, b) => b.x - a.x).slice(0, 6), rates = of("rate").sort((a, b) => a.x - b.x).slice(0, 3);
  const options = [];
  for (const amount of amounts.length ? amounts : [undefined])
    for (const rate of rates.length ? rates : [undefined]) {
      const cols = { name: box, qty: closest(of("qty")), unit: closest(of("unit")), rate, amount };
      for (const k in cols) if (!cols[k]) delete cols[k];
      options.push({ cols, others: row.map((t) => t.box).filter((b) => !Object.values(cols).includes(b)) });
    }
  return options;
}

/** Match each cell of a column to a row. Same count: by order (survives tilted and shifted prints). */
function alignColumn(cells, rows, pitch, byPosition = false) {
  if (!rows.length) return [];
  if (!byPosition && cells.length === rows.length) return cells.slice();
  let best = null;
  for (let shift = -1; shift <= 1.001; shift += 0.1) {
    const out = Array(rows.length).fill(null);
    let cost = 0;
    for (const cell of cells) {
      let r = 0;
      rows.forEach((row, i) => { if (Math.abs(cell.y + shift * pitch - row.y) < Math.abs(cell.y + shift * pitch - rows[r].y)) r = i; });
      const gap = Math.abs(cell.y + shift * pitch - rows[r].y) / pitch;
      if (out[r] || gap > 0.6) cost += 1;
      else { out[r] = cell; cost += gap; }
    }
    cost += Math.abs(shift) * 0.4;
    if (!best || cost < best.cost) best = { cost, out };
  }
  return best.out;
}

function readTable(boxes, { cols, others }, vendor) {
  const loose = !!vendor?.handwritten;
  const top = Math.max(...Object.values(cols).map((b) => b.y - b.h * 0.2));
  // On a tilted photo the left and right ends of the header sit at different heights,
  // so each column starts below its own heading.
  const below = (b, head) => b.y > (head ?? cols.name).y + b.h * 0.5;
  const numeric = [...["unit", "qty", "rate", "amount"].filter((k) => cols[k]).map((k) => ({ kind: k, x: cols[k].x, right: cols[k].right })),
    ...others.map((b) => ({ kind: "other", x: b.x, right: b.right }))].sort((a, b) => a.x - b.x);
  const firstRight = numeric[0]?.x ?? Infinity;

  const footer = boxes.find((b) => b.y > top + b.h * 0.5 && FOOTER.test(b.text) && (b.left < (cols.amount?.left ?? Infinity) || /:$/.test(b.text)));
  const bottom = footer ? footer.y - footer.h * 0.45 : Infinity;

  const found = { qty: [], rate: [], amount: [], unit: [], name: [], other: [] };
  const tail = [];
  for (const b of boxes) {
    if (Object.values(cols).includes(b) || others.includes(b) || HEADER_TAIL.test(b.text)) continue;
    // Right edges line up better than centres when a column is right-aligned; use the closer of the two.
    const col = numeric.reduce((p, c) => {
      const gap = Math.min(Math.abs(b.x - c.x), Math.abs(b.right - c.right));
      return !p || gap < p.gap ? { kind: c.kind, gap } : p;
    }, null);
    // Compare with the "Total" line as it would sit at this column's height on a tilted page.
    const lean = b.x < firstRight || !col ? 0 : (cols[col.kind] ?? nearest(others, b)).y - cols.name.y;
    if (b.y - (Math.abs(lean) < b.h * 3.5 ? lean : 0) >= bottom) { tail.push(b); continue; }
    const value = loose ? handFigure(b.text) : toNumber(b.text);
    const inNames = b.x < firstRight && (b.left < cols.name.right || b.x < (cols.name.right + firstRight) / 2);
    if (inNames && !below(b, cols.name)) continue;
    if (inNames && /[A-Za-z].*[A-Za-z].*[A-Za-z]|[\u0B80-\u0BFF]{2}/.test(b.text)) { if (!/^gst\s?(no|in)/i.test(b.text)) found.name.push(b); }
    else if (inNames || !col) continue; // serial numbers, ticks
    else if (!below(b, cols[col.kind])) continue;
    else if (col.gap > (cols.amount ? Math.abs(cols.amount.x - cols.name.x) * 0.25 : 200)) continue; // text from a neighbouring paper
    else if (col.kind === "amount" && b.left > cols.amount.right + b.h) continue; // a paper lying to the right
    else if (vendor?.quantityOnly && /rate|amount/.test(col.kind)) continue;
    else if (col.kind === "unit") found.unit.push(b);
    else if (col.kind !== "other") {
      if (value != null) found[col.kind].push({ ...b, value });
      else {
        const m = b.text.match(/^(\d+(?:\.\d+)?)\s*(kgs?|ltr|nos|pcs?|pkt)\.?$/i);
        if (m && col.kind === "qty") found.qty.push({ ...b, value: Number(m[1]), unit: m[2] });
      }
    }
  }
  for (const kind of ["qty", "rate", "amount"]) found[kind] = dropStrays(found[kind]);
  // Serial numbers glued to names: "1 FCM AROKYA 5500 ML"
  for (const n of found.name) n.text = n.text.replace(/^(\d{1,2})[\s.)]+(?=[A-Za-z]{2})/, (all, no) => (no <= found.name.length + 1 ? "" : all));
  return { found, tail, cols, footer };
}

/** Handwritten bills use whole rupees, so "1.76" is 176 and "20.0" is 200. */
function handFigure(text) {
  const value = toNumber(text, true);
  if (value == null || Number.isInteger(value) && !/\.\d$/.test(text)) return value;
  return toNumber(text.replace(".", ""), true);
}

const nearest = (list, b) => list.reduce((p, c) => (Math.abs(c.x - b.x) < Math.abs(p.x - b.x) ? c : p));

/** Remove figures that belong to another paper lying beside the bill. */
function dropStrays(cells) {
  if (cells.length < 3) return cells;
  const [l, x, r] = ["left", "x", "right"].map((k) => median(cells.map((c) => c[k])));
  return cells.filter((c) => Math.min(Math.abs(c.left - l), Math.abs(c.x - x), Math.abs(c.right - r)) < c.h * 1.8);
}

function sortedPitch(cells, fallback) {
  const gaps = cells.slice(1).map((c, i) => c.y - cells[i].y).filter((g) => g > 2);
  return gaps.length ? median(gaps) : fallback;
}

/* ---------- footer: charges and total ---------- */

const CHARGE = /(cgst|sgst|igst|delivery|gas|packing|freight|round|r\.?\s*off|discount)/i;
const GRAND = /^(grand\s*|sub\s*|net\s*|invoice\s*)?(tota[li]?|amount)\b\s*[:;.]?/i;

function readFooter(tail, loose, amountX) {
  const labels = tail.filter((b) => (CHARGE.test(b.text) || GRAND.test(b.text)) && !/words|taxable|received|balance|total tax/i.test(b.text));
  // Figures under the amount column. The rest are item counts, tax rates, or another paper at the edge.
  const figures = tail
    .map((b) => ({ ...b, value: toNumber(b.text, loose) }))
    .filter((b) => b.value != null && Math.min(Math.abs(b.x - amountX), Math.abs(b.right - amountX)) < b.h * 4);
  const open = [];
  const values = new Map();
  for (const label of labels) {
    const inline = label.text.match(/[:;]\s*[₹￥]?\s*([\d,]*\.?\d+)$/);
    if (inline) values.set(label, toNumber(inline[1], loose));
    else open.push(label);
  }
  const pitch = sortedPitch(open, open[0]?.h * 1.5 || 30);
  alignColumn(figures, open, Math.max(pitch, open[0]?.h || 1), true).forEach((f, i) => f && values.set(open[i], f.value));

  const charges = [], totals = [];
  // Some bills print the payable total to the right of the amount column.
  for (const label of open.filter((l) => GRAND.test(l.text) && !CHARGE.test(l.text))) {
    const beside = tail.filter((b) => b.left > label.right && Math.abs(b.y - label.y) < label.h * 0.7).map((b) => toNumber(b.text, loose)).filter((v) => v != null);
    if (beside.length === 1) totals.push(beside[0]);
  }
  for (const [label, value] of values) {
    if (value == null) continue;
    if (!CHARGE.test(label.text)) { totals.push(value); continue; }
    const minus = /discount|\(\s*-\s*\)/i.test(label.text) ||
      tail.some((b) => /^\(?-\)?$/.test(b.text) && Math.abs(b.y - label.y) < label.h * 0.8);
    charges.push({ label: label.text.replace(/\s*[:;].*$/, ""), value: minus ? -value : value, rounding: /round|off/i.test(label.text) });
  }
  let words = null;
  for (const b of tail) {
    if (loose || !/\b(hundred|thousand|lakh|rupees)\b/i.test(b.text)) continue; // handwritten words are not dependable
    words = wordsToNumber(b.text);
    if (words != null) break;
  }
  return { charges, totals, words };
}

/* ---------- vendor, number, date ---------- */

export function findVendor(boxes, catalog) {
  const all = letters(boxes.map((b) => b.text).join(" "));
  let best = null;
  for (const v of catalog.vendors) {
    const hits = v.marks.filter((m) => all.includes(letters(m))).length;
    if (hits && (!best || hits > best.hits)) best = { v, hits };
  }
  if (best) return best.v;
  // Nothing exact: compare each line of text with the vendor names.
  for (const v of catalog.vendors)
    for (const b of boxes) if (letters(b.text).length > 6 && likeness(b.text, v.name) >= 0.8) return v;
  return null;
}

function findBillNo(boxes, vendor) {
  const shape = vendor?.billNo ? new RegExp(`(?<![\\dA-Z])(${vendor.billNo})(?![\\dA-Z])`) : null;
  const labels = boxes.filter((b) => /\b(invoice|bill|estimate)?\s*no\b/i.test(b.text) && !/plot|phone|cell|contact|a\/c|order|crate|route|vehicle|doc|reference|po no/i.test(b.text));
  const options = [];
  for (const b of boxes) {
    if (/cell|phone|mobile|gst|fssai|chennai|a\/c|bank|state|date|tamil/i.test(b.text)) continue;
    const text = b.text.replace(/^[:：\s]+/, "").replace(/^.*?\bno\b\.?\s*[:.]?\s*/i, "").replace(/^n[o0°]\.?\s*(?=\d{4}$)/i, "").replace(/\s+/g, "").toUpperCase();
    const m = text.match(shape ?? /^([A-Z0-9][A-Z0-9/-]*\d\d)$/);
    if (!m || (!shape && /^\d{10,}$/.test(m[0]))) continue; // ten digits is a phone number
    const own = (/\bno\b/i.test(b.text) && !/plot/i.test(b.text)) || /^n[o0°]\.?\s*\d{4}$/i.test(b.text);
    const gap = own ? 0 : Math.min(...labels.map((l) => Math.hypot(Math.max(0, b.left - l.right), (b.y - l.y) * 1.5) / l.h), Infinity);
    if (own || gap < (shape ? 6 : 4) || (shape && /[A-Z/]/.test(m[1]))) options.push({ no: m[1], gap });
  }
  return options.sort((a, b) => a.gap - b.gap)[0]?.no ?? "";
}

function findDate(boxes, loose) {
  const options = [];
  const labels = boxes.filter((b) => /^(bill\s*|invoice\s*)?dated?\b/i.test(b.text));
  for (const b of boxes) {
    if (/crate|rec\.|due/i.test(b.text)) continue;
    const date = toDate(b.text.replace(/^.*?date[d]?\s*[:.]*/i, ""), loose);
    if (!date) continue;
    const own = /date/i.test(b.text);
    const gap = own ? 0 : Math.min(...labels.map((l) => Math.hypot(Math.max(0, b.left - l.right), (b.y - l.y) * 2) / l.h), 50);
    options.push({ date, gap });
  }
  return options.sort((a, b) => a.gap - b.gap)[0]?.date ?? "";
}

function findBuyer(boxes, vendor) {
  const label = boxes.find((b) => /^(buyer|bill to|m\/s|delivery address|address)\b(?!')/i.test(b.text));
  if (!label) return "";
  const own = label.text.replace(/^(buyer|bill to|m\/s|delivery address|address)[\s.:]*/i, "").replace(/^\(.*?\)/, "").trim();
  if (own.length > 2) return own;
  const near = boxes
    .filter((b) => b !== label && /[A-Za-z]{3}/.test(b.text) && b.y > label.y - label.h * 0.8 && b.y < label.y + label.h * 3 && b.left > label.left - label.h * 2 && b.left < label.right + label.h * 6)
    .filter((b) => !HEADERS.name.test(letters(b.text)) && !/details|date|invoice/i.test(b.text));
  return near[0]?.text ?? "";
}

/* ---------- items ---------- */

/** Snap a read name to one this vendor has sold before. The price helps when the writing is poor. */
export function matchItem(text, rate, vendor) {
  if (!vendor?.items?.length) return null;
  const scored = vendor.items.map((item) => {
    const like = Math.max(...[item.name, ...(item.also || [])].map((n) => likeness(text, n)));
    const priced = rate != null && item.rates?.some((r) => near(r, rate, Math.max(0.05, r * 0.005)));
    return { item, like, priced, score: like + (priced ? 0.15 : 0) };
  }).sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  if (first.like >= 0.86) return { ...first, sure: true };
  if (first.like >= 0.5 && first.score - (second?.score ?? 0) >= 0.08) return { ...first, sure: first.like >= 0.7 || first.priced };
  return null;
}

/* ---------- putting a bill together ---------- */

function slipWithoutTable(boxes) {
  // A handwritten list: names on the left, amounts down the right, a total under them.
  const nums = boxes.map((b) => ({ ...b, value: handFigure(b.text) })).filter((b) => b.value >= 10 && b.value < 1e6);
  if (nums.length < 3) return null;
  const total = nums.at(-1);
  const column = nums.filter((b) => Math.abs(b.x - total.x) < total.h * 1.3);
  for (let from = 0; from < column.length - 2; from++) {
    const body = column.slice(from, -1);
    if (near(sum(body.map((b) => b.value)), total.value)) return { body, total: total.value };
  }
  return { body: column.slice(0, -1), total: total.value };
}

/**
 * @param {{text:string, score:number, poly:number[][]}[]} items  boxes from readText()
 * @param {{vendors: object[]}} catalog
 */
export function parseBill(items, catalog, { today, vendorId } = {}) {
  const boxes = straighten(items);
  // The person at the door may already have picked the vendor.
  const vendor = catalog.vendors.find((v) => v.id === vendorId) ?? findVendor(boxes, catalog);
  const loose = !!vendor?.handwritten;
  const headers = findHeaders(boxes);
  const topBoxes = headers.length ? boxes.filter((b) => b.y < headers[0].cols.name.y) : boxes;
  const bill = {
    vendorId: vendor?.id ?? "", vendor: vendor?.name ?? "", handwritten: loose,
    billNo: findBillNo(topBoxes, vendor), date: findDate(topBoxes, loose) || findDate(boxes, loose), buyer: findBuyer(topBoxes, vendor),
    lines: [], charges: [], total: null, totalInWords: null, quantityOnly: false,
  };

  if (!headers.length) {
    const slip = slipWithoutTable(boxes);
    if (slip) {
      bill.handwritten = true;
      bill.total = slip.total;
      bill.lines = slip.body.map((b) => ({ item: "", readAs: "", unit: "", qty: null, rate: null, amount: b.value, derived: {}, where: b.poly }));
    }
    return check(bill, catalog, { today });
  }

  // Where two columns could be the rate or the amount, keep the reading that holds together best.
  let best = null;
  for (const header of headers) {
    const option = check(fillFromTable({ ...bill }, boxes, header, vendor), catalog, { today });
    const faults = option.issues.filter((i) => i.level === "fix").length + (option.lines.length ? 0 : 100);
    if (!best || faults < best.faults) best = { option, faults };
  }
  return best.option;
}

function fillFromTable(bill, boxes, header, vendor) {
  const loose = !!vendor?.handwritten;
  const table = readTable(boxes, header, vendor);
  const { found, tail } = table;
  const footer = readFooter(tail, loose, table.cols.amount?.x ?? Math.max(...boxes.map((b) => b.right)));
  if (vendor?.taxInLines) footer.charges = footer.charges.filter((c) => c.rounding);

  // Where do the item rows stop? Trust the "Total" label, then let the sum confirm or correct it.
  const tailNumbers = tail.map((b) => toNumber(b.text, loose)).filter((v) => v != null);
  const addsUp = (list, extra) => [...tailNumbers, ...extra, footer.words].some((v) => v != null && v > 0 && near(v, sum(list), 1));
  let amounts = found.amount;
  // The "Total" row can sit level with the items on a curled page. Page two of a bill also carries page one's sum.
  if (amounts.length > 1 && footer.totals.includes(amounts.at(-1).value) && amounts.at(-1).value > Math.max(...amounts.slice(0, -1).map((a) => a.value))) {
    const y = amounts.at(-1).y;
    amounts = amounts.slice(0, -1);
    found.qty = found.qty.filter((q) => q.y < y + q.h * 0.7 && q.y < amounts.at(-1).y + q.h * 1.2);
  }
  if (amounts.length > 1 && !addsUp(amounts.map((a) => a.value), [])) {
    for (let cut = 1; cut <= Math.min(3, amounts.length - 1); cut++) {
      const kept = amounts.slice(0, -cut), rest = amounts.slice(-cut).map((a) => a.value);
      if (near(sum(kept.map((a) => a.value)), rest[0], 1)) { amounts = kept; footer.totals.push(...rest); break; }
    }
  }

  const anchor = [amounts, found.rate, found.qty].reduce((a, b) => (b.length > a.length ? b : a));
  const pitch = sortedPitch(anchor, sortedPitch(found.name, 30));
  const names = mergeWrapped(found.name, anchor.length, pitch);
  const rows = anchor.length ? anchor : names;
  const col = {
    amount: alignColumn(amounts, rows, pitch), rate: alignColumn(found.rate, rows, pitch),
    qty: alignColumn(found.qty, rows, pitch), unit: alignColumn(found.unit, rows, pitch), name: alignColumn(names, rows, pitch),
  };

  bill.lines = rows.map((row, i) => {
    const cells = [col.name[i], col.qty[i], col.rate[i], col.amount[i]].filter(Boolean);
    return solveLine({
      readAs: col.name[i]?.text ?? "", unit: col.unit[i]?.text ?? col.qty[i]?.unit ?? "",
      qty: col.qty[i]?.value ?? null, rate: col.rate[i]?.value ?? null, amount: col.amount[i]?.value ?? null,
      derived: {}, where: hull(cells.flatMap((c) => c.poly)),
    }, vendor);
  });
  // A last row with only a quantity, equal to all the others together, is the "Total" row.
  const end = bill.lines.at(-1);
  if (bill.lines.length > 1 && !end.readAs && end.amount == null && end.qty != null && near(end.qty, sum(bill.lines.slice(0, -1).map((l) => l.qty ?? 0)))) bill.lines.pop();
  bill.quantityOnly = !!vendor?.quantityOnly || (!found.amount.length && !found.rate.length && !footer.totals.length && found.qty.length > 0);

  // Some vendors print line amounts with GST already in them. Then the GST lines below are not extra.
  const gross = bill.lines.some((l) => l.qty && l.rate && l.amount && !l.derived.qty && !l.derived.rate && !near(l.qty * l.rate, l.amount) && ratioOk(l.qty, l.rate, l.amount));
  if (gross) footer.charges = footer.charges.filter((c) => c.rounding);
  const lastRow = rows.at(-1)?.y ?? 0;
  settleTotal(bill, footer, vendor, boxes.filter((b) => b.y > lastRow).map((b) => toNumber(b.text, loose)).filter((v) => v != null));
  bill.totalInWords = footer.words;
  return bill;
}

/** Decide what the bill asks to be paid, and which charges lead there from the item lines. */
function settleTotal(bill, footer, vendor, tailNumbers) {
  const lineSum = sum(bill.lines.map((l) => l.amount ?? 0));
  const charges = footer.charges.filter((c) => c.value);
  const real = charges.filter((c) => !c.rounding);
  const candidates = [...footer.totals, footer.words].filter((v) => v > 0);

  if (real.length) {
    // The figure that equals the items alone is the subtotal here, never the amount to pay.
    // Rounding is under a rupee, so a misread rounding line must not hide the right total.
    for (const list of [charges, real]) {
      const paid = candidates.find((v) => near(v, lineSum + sum(list.map((c) => c.value)), 1.01));
      if (paid != null) return Object.assign(bill, { total: paid, charges: list });
    }
    return Object.assign(bill, { total: candidates.length ? Math.max(...candidates) : null, charges: real });
  }
  const plain = candidates.filter((v) => near(v, lineSum, 1.01));
  // GST printed per line without a label: the total is exactly the items plus 5, 12 or 18 percent.
  const gst = [0.05, 0.12, 0.18].find((t) => candidates.some((v) => near(v, lineSum * (1 + t), 0.1) && v > lineSum + 1.01));
  if (gst && !vendor?.taxInLines) {
    bill.total = candidates.find((v) => near(v, lineSum * (1 + gst), 0.1));
    bill.charges = [{ label: `GST ${gst * 100}%`, value: round2(bill.total - lineSum) }];
  } else if (plain.length) bill.total = plain.find(Number.isInteger) ?? plain[0];
  // The total's label was lost, but a figure below the items is exactly their sum.
  else if (bill.lines.length > 1 && tailNumbers.some((v) => near(v, lineSum, 0.01))) bill.total = lineSum;
  else bill.total = candidates.length ? Math.max(...candidates) : (tailNumbers.length && !bill.quantityOnly ? tailNumbers[0] : null);
}

/** Two boxes for one long item name become one. */
function mergeWrapped(names, want, pitch) {
  const out = names.map((n) => ({ ...n }));
  // same printed line, split into words
  for (let i = out.length - 1; i > 0; i--) {
    const [a, b] = [out[i - 1], out[i]];
    const apart = a.right < b.left + a.h * 0.3 || b.right < a.left + a.h * 0.3;
    if (apart && Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.45) {
      const [l, r] = a.left < b.left ? [a, b] : [b, a];
      out.splice(i - 1, 2, { ...l, text: `${l.text} ${r.text}`, right: r.right, poly: hull([...l.poly, ...r.poly]) });
    }
  }
  while (want && out.length > want) {
    let at = -1, gap = pitch * 0.85;
    for (let i = 1; i < out.length; i++) if (out[i].y - out[i - 1].y < gap) { gap = out[i].y - out[i - 1].y; at = i; }
    if (at < 0) break;
    const [a, b] = [out[at - 1], out[at]];
    out.splice(at - 1, 2, { ...a, text: `${a.text} ${b.text}`, y: (a.y + b.y) / 2, poly: hull([...a.poly, ...b.poly]) });
  }
  return out;
}

function hull(points) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [[l, t], [r, t], [r, b], [l, b]];
}

const ratioOk = (qty, rate, amount) => TAX_RATIOS.some((t) => near(qty * rate * t, amount, Math.max(0.06, amount * 0.0006)));
const tidy = (n) => near(n * 1000, Math.round(n * 1000), 0.02) && n > 0;

/** Fill one missing figure from the other two. A figure worked out this way is marked. */
export function solveLine(line, vendor) {
  const l = { item: "", ...line };
  let first = matchItem(l.readAs, l.rate ?? (l.qty && l.amount ? l.amount / l.qty : null), vendor);
  // A scrap of the paper behind can stick to the front of a name: "ui CHANNA MASALA".
  if (!first?.sure && /^\S{1,2}\s/.test(l.readAs)) {
    const trimmed = matchItem(l.readAs.replace(/^\S+\s+/, ""), l.rate, vendor);
    if (trimmed?.like >= 0.95) first = trimmed;
  }
  // Print is read well, so a loose match there is a different item: "Sweet biscuits" is not "Salt biscuit".
  if (first && !vendor?.handwritten && first.like < 0.86) first = null;
  const known = first?.item;
  l.item = first ? first.item.name : l.readAs;
  l.itemSure = !!first?.sure;
  if (l.amount != null && l.rate && l.qty == null) {
    const options = TAX_RATIOS.map((t) => l.amount / l.rate / t).filter(tidy).map((q) => Math.round(q * 1000) / 1000);
    const q = options.find(Number.isInteger) ?? options[0];
    if (q) { l.qty = q; l.derived.qty = true; }
  } else if (l.amount == null && l.qty != null && l.rate != null) { l.amount = round2(l.qty * l.rate); l.derived.amount = true; }
  else if (l.rate == null && l.qty && l.amount != null) { l.rate = round2(l.amount / l.qty); l.derived.rate = true; }
  else if (l.rate == null && l.qty == null && l.amount != null && known?.rates?.length) {
    const r = known.rates.find((r) => near(l.amount / r, Math.round(l.amount / r), 0.001));
    if (r) { l.rate = r; l.qty = Math.round(l.amount / r); l.derived.rate = l.derived.qty = true; }
  }
  return l;
}

/** Join the pages of one bill: heading from the first page that has it, total from the last. */
export function joinPages(pages, catalog, options) {
  const first = (key) => pages.find((p) => p[key])?.[key] ?? "";
  const last = pages.at(-1);
  const lead = pages.find((p) => p.vendorId) ?? pages[0];
  return check({
    ...lead, billNo: first("billNo"), date: first("date"), buyer: first("buyer"),
    lines: pages.flatMap((p, page) => p.lines.map((l) => ({ ...l, page }))),
    charges: last.charges, total: last.total, totalInWords: last.totalInWords,
  }, catalog, options);
}

/* ---------- checks ---------- */

const PRICE_JUMP = 0.25;

/**
 * Re-runs every check. Call it again after each edit. Sets bill.issues and bill.ok.
 * issue.field: vendor | billNo | date | total | lines | item | qty | rate | amount
 */
export function check(bill, catalog, { today = new Date().toISOString().slice(0, 10), saved = [] } = {}) {
  const issues = [];
  const add = (field, message, line, level = "fix") => issues.push({ field, message, line, level });
  const vendor = catalog.vendors.find((v) => v.id === bill.vendorId);
  if (!bill.vendor) add("vendor", "Which vendor is this?");
  if (!bill.billNo && !vendor?.noBillNo) add("billNo", "Bill number not read");
  if (bill.billNo && vendor?.handwritten && !bill.billNoChecked) add("billNo", "Stamped number. Compare it with the bill", undefined, "note");
  if (!bill.date) add("date", "Date not read");
  else {
    const age = (Date.parse(today) - Date.parse(bill.date)) / 864e5;
    if (age < -1 || age > 60) add("date", "This date looks wrong");
  }
  if (!bill.lines.length) add("lines", "No items read. Take the photo again, closer and flat.");

  bill.lines.forEach((l, i) => {
    if (!l.item) add("item", "Item name not read", i);
    else if (!l.confirmed && vendor?.items?.length && !l.itemSure) add("item", "New item, or name misread", i);
    if (l.qty == null) add("qty", "Quantity not read", i);
    if (bill.quantityOnly) return;
    if (l.amount == null) return add("amount", "Amount not read", i);
    if (l.qty != null && l.rate != null && !ratioOk(l.qty, l.rate, l.amount) && !l.derived.rate)
      add("amount", `${l.qty} × ${l.rate} is ${round2(l.qty * l.rate)}, not ${l.amount}`, i);
    if (l.derived.qty && !l.confirmed) add("qty", "Worked out from the amount. Check the bill", i);
    const known = vendor?.items?.find((it) => it.name === l.item);
    if (known?.last && l.rate != null && Math.abs(l.rate / known.last - 1) > PRICE_JUMP && !known.rates.some((r) => near(r, l.rate, 0.05)))
      // A price we never saw on a bill without a printed rate usually means a misread figure.
      add("rate", `Last price was ₹${known.last}`, i, l.derived.rate && !l.confirmed ? "fix" : "note");
    if (known?.maxQty && l.qty > known.maxQty * 5) add("qty", `Unusually large. The most so far is ${known.maxQty}`, i, "note");
  });

  if (!bill.quantityOnly && bill.lines.length) {
    const lineSum = sum(bill.lines.map((l) => l.amount ?? 0));
    const expected = round2(lineSum + sum(bill.charges.map((c) => c.value)));
    if (bill.total == null) add("total", "Total not read");
    else if (!near(expected, bill.total, 1.01)) add("total", `Items add up to ₹${expected}, the bill says ₹${bill.total}`);
    else if (bill.totalInWords != null && !near(bill.totalInWords, bill.total, 1.01)) add("total", `The total in words is ₹${bill.totalInWords}`);
  }
  const twin = saved.find((s) => s.vendorId === bill.vendorId && bill.billNo && s.billNo === bill.billNo && s.date === bill.date && s.id !== bill.id);
  if (twin) add("billNo", "This bill is already saved");
  bill.issues = issues;
  bill.ok = !issues.some((i) => i.level === "fix");
  return bill;
}
