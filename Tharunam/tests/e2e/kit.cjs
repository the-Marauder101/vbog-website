// Shared by the end-to-end drivers: sign in at phone size (360 x 740), look at a screen, sign a delivery note.
// A run fails on any page error, error message on screen, or page wider than the phone. Screenshots go to $OUT.
const { chromium } = require("playwright");
const path = require("node:path");

const APP = "http://127.0.0.1:54321/";
const OUT = process.env.OUT || path.join(__dirname, "out");
const problems = [];
const passed = [];
const ok = (what) => { passed.push(what); console.log(`pass: ${what}`); };
const bad = (what) => { problems.push(what); console.log(`FAIL: ${what}`); };

async function session(browser, login, pin) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 1, serviceWorkers: "block", locale: "en-IN" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);          // a stuck step fails quickly; the photo reader has its own longer waits
  page.on("pageerror", (e) => bad(`${login}: page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const s = m.text();
    if (/realtime|websocket|WebSocket/i.test(s)) return;          // no realtime in the local stand-in
    if (/Failed to load resource/.test(s)) return;                // reported below through responses instead
    bad(`${login}: console error: ${s.slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/realtime/")) bad(`${login}: ${r.status()} from ${r.request().method()} ${r.url().replace(APP, "/").slice(0, 160)}`);
  });
  await page.goto(APP);
  await page.getByLabel(/Login ID/).fill(login);
  await page.getByLabel(/^PIN/).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator(".bar h1").waitFor({ timeout: 15000 });
  ok(`${login}: signs in with ID and PIN`);
  return { ctx, page };
}

/** A made-up printed bill, photographed slightly tilted, for the on-phone reader to read for real. */
async function makeBill(browser, no, milk = 250) {
  const file = path.join(OUT, `test-bill-${no}.png`);
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  await page.setContent(`<style>body{margin:60px;font:26px Arial;transform:rotate(.7deg)} h1{font-size:38px;text-align:center} td,th{padding:9px 14px;text-align:right}
    td:nth-child(2),th:nth-child(2){text-align:left;width:430px} table{width:100%;border-collapse:collapse;margin-top:26px} th{border-bottom:2px solid}</style>
    <h1>VETHAA FOODS</h1><p>Bill To : MCH Kathipara</p><p>Invoice No : ${no}</p><p>Date : ${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}</p>
    <table><tr><th>S.No</th><th>Item Name</th><th>Qty</th><th>Rate</th><th>Amount</th></tr>
    <tr><td>1</td><td>FCM 3000 ML</td><td>22</td><td>${milk}.00</td><td>${22 * milk}.00</td></tr>
    <tr><td>2</td><td>Coffee Powder</td><td>2</td><td>900.00</td><td>1800.00</td></tr>
    <tr><td></td><td>Total</td><td></td><td></td><td>${22 * milk + 1800}.00</td></tr></table>`);
  await page.screenshot({ path: file });
  await page.close();
  return file;
}

async function check(page, name, { shot = true } = {}) {
  // hash routes do not fire a load event: wait for the screen's own "Loading…" to go
  await page.waitForTimeout(150);
  await page.locator("text=Loading…").first().waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(200);
  const err = await page.locator(".error").allInnerTexts();
  if (err.length) bad(`${name}: error on screen: ${err.join(" | ").slice(0, 200)}`);
  const screen = page.viewportSize().width;
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  if (wide > screen + 2) bad(`${name}: page is ${wide}px wide on a ${screen}px screen`);
  const loading = await page.locator("text=Loading…").count();
  if (loading) bad(`${name}: still loading after network went quiet`);
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length);
  if (broken) bad(`${name}: ${broken} image(s) failed to load`);
  if (shot) await page.screenshot({ path: path.join(OUT, `${name.replace(/[^a-z0-9]+/gi, "-")}.png`), fullPage: true });
  if (!err.length && wide <= screen + 2 && !loading) ok(`${name}: loads clean at ${screen}px`);
}
const visit = async (page, hash, name) => { await page.goto(`${APP}#/${hash}`); await check(page, name); };


/** Photo of the goods, name is filled in already, a drawn signature, then the last button. */
async function signNote(page, photo) {
  await page.locator('.signoff input[type="file"]').setInputFiles(photo);
  const pad = page.locator(".signpad canvas");
  await pad.scrollIntoViewIfNeeded();
  const b = await pad.boundingBox();
  await page.mouse.move(b.x + 40, b.y + 90); await page.mouse.down();
  for (const [x, y] of [[80, 40], [120, 110], [170, 50], [230, 100]]) await page.mouse.move(b.x + x, b.y + y, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Confirm received" }).click();
}
/** Waits for something to show and records it as a check. */
const says = async (loc, what, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => { ok(what); return true; }, () => { bad(what); return false; });
function finish(what) {
  console.log(`\n${what}: ${passed.length} passed, ${problems.length} problems`);
  if (problems.length) { console.log(problems.map((x) => ` - ${x}`).join("\n")); process.exit(1); }
}
module.exports = { chromium, APP, OUT, ok, bad, session, makeBill, check, visit, signNote, says, finish };
