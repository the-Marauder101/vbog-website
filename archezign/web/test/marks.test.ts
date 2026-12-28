import test from "node:test";
import assert from "node:assert/strict";
import { markDistance, markOfPixels, samePicture } from "../src/marks.ts";

/** A made-up page: dark blocks on white, placed by the seed, drawn at any size and brightness. */
function page(seed: number, w: number, h: number, gain = 1) {
  const px = new Uint8ClampedArray(w * h * 4).fill(235 * gain);
  let s = seed; const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    const x = next() * 0.85, y = next() * 0.95, bw = 0.03 + next() * 0.1, bh = 0.02;
    for (let r = Math.round(y * h); r < (y + bh) * h; r++) for (let c = Math.round(x * w); c < (x + bw) * w; c++) px.fill(40 * gain, (r * w + c) * 4, (r * w + c) * 4 + 3);
  }
  return markOfPixels(px, w, h);
}
test("the same picture at another size and brightness is the same", () => {
  assert.ok(samePicture(page(7, 1500, 2000), page(7, 720, 960)));
  assert.ok(samePicture(page(7, 1500, 2000), page(7, 1500, 2000, 1.05)));
});
test("another picture is not", () => { for (const n of [8, 9, 10, 11]) assert.ok(markDistance(page(7, 900, 1200), page(n, 900, 1200)) > 0.3); });
test("a blank picture, a missing mark and a different file match nothing", () => {
  const blank = markOfPixels(new Uint8ClampedArray(400 * 400 * 4).fill(200), 400, 400);
  assert.ok(!samePicture(blank, page(7, 400, 400))); assert.ok(!samePicture("", ""));
  assert.ok(samePicture("f1:abc", "f1:abc")); assert.ok(!samePicture("f1:abc", "f1:abd"));
});
