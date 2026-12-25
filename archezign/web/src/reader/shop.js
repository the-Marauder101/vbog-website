// What the table reader does not know on a first bill from a shop: the shop's name, GST number and, when the
// item table was unreadable, the total. No list of vendors is needed.
import { likeness, toDate, toNumber } from "./parse.js";

const GSTIN = /\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]/;
const SHOP = /\b(enterprises?|traders?|trading|hardwares?|marbles?|granites?|tiles?|ceramics?|sanitary\w*|ply(wood)?s?|laminates?|glass\w*|electric\w*|lights?|lighting|steels?|metals?|paints?|agenc(y|ies)|industries|compan(y|ies)|co|sons|bros|brothers|pvt|ltd|llp|stores?|mart|cent(re|er)|decors?|furnish\w*|furniture|interiors?|timbers?|wood\w*|fabricat\w*|suppliers?|house|gallery|depot|works?|udyog|bhandar)\b/i;
const NOT_SHOP = /invoice|estimate|quotation|challan|cash memo|credit memo|^bill\b|bill of|gst|phone|\bph\b|mob|email|@|www|original|duplicate|triplicate|copy|jurisdiction|\bto\b|m\/s|buyer|customer|date|\bno\b|address|\d{6}|^\W*(shree|shri|sri|om) (ganesh\w*|sai ram)( namah?a?)?\W*$|state|dealers? in|all kinds|authori[sz]ed/i;
const PLACE = /road|\brd\b|nagar|nashik|nasik|near|opp\b/i;   // an address, unless it is part of a shop's name
// Read off its label, a total may sit beside it or just under it.
const TOTAL = /^(grand|net|bill|invoice)?\s*\.?\s*(total|amount|payable|amt)\b(?!.*(words|tax|qty|quantity))/i;

const heightOf = (b) => Math.hypot(b.poly[3][0] - b.poly[0][0], b.poly[3][1] - b.poly[0][1]);
const top = (b) => Math.min(...b.poly.map((p) => p[1])), left = (b) => Math.min(...b.poly.map((p) => p[0])), right = (b) => Math.max(...b.poly.map((p) => p[0]));

/** The biggest shop-like words near the top of the paper. */
export function guessVendor(boxes, notThese = []) {
  if (!boxes.length) return "";
  const ys = boxes.map(top), from = Math.min(...ys), tall = Math.max(...ys) - from || 1;
  const usual = [...boxes.map(heightOf)].sort((a, b) => a - b)[boxes.length >> 1] || 1;
  const best = boxes
    .filter((b) => (b.text.match(/[A-Za-z]/g) ?? []).length >= 4 && top(b) - from < tall * 0.35 && !NOT_SHOP.test(b.text) && (!PLACE.test(b.text) || (SHOP.test(b.text) && !/[,\d]/.test(b.text))))
    .filter((b) => !notThese.some((n) => likeness(b.text, n) >= 0.7))
    .map((b) => ({ b, score: heightOf(b) / usual + (SHOP.test(b.text) ? 1 : 0) - ((top(b) - from) / tall) * 1.5 }))
    .sort((x, y) => y.score - x.score)[0];
  if (!best || best.score < 1) return "";
  return best.b.text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.)]+$/g, "").replace(/\s+/g, " ")
    .toLowerCase().replace(/(^|[\s&.(-])([a-z])/g, (_, a, c) => a + c.toUpperCase()).replace(/ (And|Of|For) /g, (w) => w.toLowerCase());
}

/** The shop's GST number: the first on the paper that is not the buyer's. */
export function findGstin(boxes, own = "") {
  for (const b of boxes) {
    const m = b.text.toUpperCase().replace(/[\s:]/g, "").match(GSTIN);
    if (m && m[0] !== own) return m[0];
  }
  return "";
}

/** The largest figure on the same line as a word like Total. */
export function findTotal(boxes) {
  const figures = boxes.map((b) => ({ b, v: toNumber(b.text.replace(/\/-?$/, ""), true) })).filter((f) => f.v > 0 && f.v < 1e8 && !toDate(f.b.text));
  const found = [];
  for (const l of boxes) {
    if (!TOTAL.test(l.text.trim())) continue;
    const inline = l.text.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:\/-?)?$/);
    if (inline && toNumber(inline[1]) > 0) found.push(toNumber(inline[1]));
    const h = heightOf(l);
    for (const f of figures) if (left(f.b) >= right(l) - h && Math.abs(top(f.b) - top(l)) < h * 0.9) found.push(f.v);
  }
  return found.length ? Math.max(...found) : null;
}

/** What is written to the left of a figure, for lists with no headings. The photo may be tilted. */
export function besideOf(boxes, where) {
  const slopes = boxes.filter((b) => right(b) - left(b) > heightOf(b) * 2).map(({ poly: [a, b] }) => (b[1] - a[1]) / (b[0] - a[0])).sort((a, b) => a - b);
  const tilt = slopes[slopes.length >> 1] ?? 0;
  const middle = (p) => [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2];
  const [x, y] = middle(where), from = Math.min(...where.map((p) => p[0]));
  const off = (b) => { const [bx, by] = middle(b.poly); return by + (x - bx) * tilt - y; };
  const names = boxes.filter((b) => /[A-Za-z]{2}/.test(b.text) && right(b) < from && Math.abs(off(b)) < heightOf(b) * 1.2).sort((a, b) => Math.abs(off(a)) - Math.abs(off(b)));
  return names.filter((b) => Math.abs(off(b) - off(names[0])) < heightOf(b) * 0.4).sort((a, b) => left(a) - left(b)).map((b) => b.text).join(" ");
}

/** Most words stand on end: the photo was taken sideways. */
export function isSideways(boxes) {
  const words = boxes.filter((b) => b.text.length > 3);
  const span = (b, k) => Math.max(...b.poly.map((p) => p[k])) - Math.min(...b.poly.map((p) => p[k]));
  return words.filter((b) => span(b, 1) > span(b, 0)).length > words.length / 2;
}
/** How much text was read, and how surely. Right way up scores highest. */
export const legibility = (boxes) => boxes.reduce((s, b) => s + b.text.length * b.score ** 2, 0);
