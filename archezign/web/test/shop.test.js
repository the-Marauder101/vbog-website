import test from "node:test";
import assert from "node:assert/strict";
import { besideOf, findGstin, findTotal, guessVendor } from "../src/reader/shop.js";

const box = (text, x, y, h = 20) => ({ text, score: 0.99, poly: [[x, y], [x + text.length * h * 0.5, y], [x + text.length * h * 0.5, y + h], [x, y + h]] });
const rest = [box("Item", 0, 300), box("Amount", 400, 300), box("Cement", 0, 340), box("900.00", 400, 340), box("Thank you", 0, 700)];

test("takes the shop's name, not the heading, address, blessing or buyer", () => {
  const paper = (name) => [box("|| SHREE GANESHAYA NAMAH ||", 90, 0, 16), box("TAX INVOICE", 100, 20, 30), box(name, 60, 60, 40), box("Main Road, Nashik 422001", 80, 110), box("Archezign Interiors", 0, 160, 24), ...rest];
  for (const name of ["Shree Ganesh Hardware Stores", "Nashik Tiles", "Bhavani & Sons"]) assert.equal(guessVendor(paper(name.toUpperCase()), ["Archezign"]), name);
  assert.equal(guessVendor([box("20/12/26", 0, 0), box("Sand", 0, 40), box("Tempo", 0, 80), ...rest].slice(0, 3)), "");
});
test("GST number is the seller's", () => {
  const b = [box("GSTIN: 27AAAAA0000A1Z5", 0, 0), box("27BBBBB0000B1Z5", 0, 90)];
  assert.equal(findGstin(b), "27AAAAA0000A1Z5");
  assert.equal(findGstin(b, "27AAAAA0000A1Z5"), "27BBBBB0000B1Z5");
});
test("total is the largest labelled figure; a tax or quantity total is not it", () => {
  assert.equal(findTotal([box("Sub Total", 200, 400), box("900.00", 400, 402), box("Grand Total", 200, 440), box("1,062/-", 400, 441), box("Total Qty", 0, 480), box("5000", 400, 480)]), 1062);
  assert.equal(findTotal([box("Net Amount: 2,360.00", 0, 0)]), 2360);
  assert.equal(findTotal(rest), null);
});
test("names in a list without headings", () => assert.equal(besideOf([box("Cement 4 bag", 0, 100), box("Sand", 0, 140)], box("1520", 400, 102).poly), "Cement 4 bag"));
