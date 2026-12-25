// Every check the database can raise has words (FLAG_TEXT) and "what to check" help (FLAG_HELP) in the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const lib = readFileSync(new URL("../src/lib.ts", import.meta.url), "utf8");
const keysOf = (name) => {
  const start = lib.indexOf(`export const ${name}`);
  const body = lib.slice(start, lib.indexOf("\n};", start));
  return new Set([...body.matchAll(/^  ([A-Z_]+): \[/gm)].map((m) => m[1]));
};
const dir = new URL("../../supabase/migrations/", import.meta.url);
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
// flag codes are appended as quoted literals in check_bill / price_checks: f := f || 'CODE'
const raised = new Set([...sql.matchAll(/\|\|\s*(?:array\[)?'([A-Z][A-Z_]{3,})'/g)].map((m) => m[1]));

test("every flag the database raises has words and help", () => {
  const text = keysOf("FLAG_TEXT"), help = keysOf("FLAG_HELP");
  assert.ok(raised.size >= 15, `found only ${raised.size} flag codes in the migrations`);
  for (const f of raised) {
    assert.ok(text.has(f), `${f} has no FLAG_TEXT`);
    assert.ok(help.has(f), `${f} has no FLAG_HELP`);
  }
  for (const f of text) assert.ok(help.has(f), `${f} has words but no help`);
});
