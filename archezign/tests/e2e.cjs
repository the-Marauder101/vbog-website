const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const APP = "http://127.0.0.1:54321/", OUT = process.env.OUT, PHOTO = process.argv[2];
(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
  const problems = [];
  const open = async (who) => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, serviceWorkers: "block", locale: "en-IN" });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => problems.push(`${who}: ${e.message}`));
    p.on("response", (r) => { if (r.status() >= 400 && r.status() !== 404) problems.push(`${who}: ${r.status()} ${r.url()}`); });
    await p.goto(APP);
    await p.fill("#username", who === "owner" ? " Owner_Admin" : `${who}@test`); await p.fill("#password", `${who}-pass`); await p.click("text=Sign in >> nth=-1");
    return p;
  };
  const shot = async (p, name) => {
    await p.waitForTimeout(150); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    const wide = await p.evaluate(() => document.documentElement.scrollWidth); if (wide > 360) problems.push(`${name} is ${wide}px wide`);
  };
  const due = (p) => p.locator(".totals .due dd").innerText();
  const step = (s) => console.log("ok", s);

  const x = await open("stranger"); await x.waitForSelector("text=No access yet"); step("a login outside the team sees nothing");

  const p = await open("staff"); await p.waitForSelector(".hero"); await shot(p, "1-home");
  await p.setInputFiles("[data-testid=files]", PHOTO); await p.waitForSelector(".pick"); await shot(p, "2-which-site");
  await p.click(".pick >> text=Site One");
  await p.waitForFunction(() => !document.querySelector(".reading"), null, { timeout: 60000 }); await shot(p, "3-check");
  assert.equal(await p.inputValue("#total"), "41890");
  await p.click(".save .main"); await p.waitForSelector("text=Added to both ledgers"); await shot(p, "4-saved");
  await p.click(".rows a >> nth=0"); assert.equal(await due(p), "₹41,890"); await shot(p, "5-site-ledger");
  await p.click(".rows a >> nth=0"); await p.waitForSelector(".photos img"); await shot(p, "6-bill"); step("photo read, saved, on the site ledger, photo kept");

  await p.goto(`${APP}#home`); await p.setInputFiles("[data-testid=files]", PHOTO); await p.click(".pick >> text=Site Two");
  await p.waitForSelector(".twin", { timeout: 60000 }); assert.match(await p.innerText(".twin"), /photo looks the same.*0912.*Site One/s); await p.waitForSelector(".twin .photos img"); assert.ok(await p.isDisabled(".save .main")); await shot(p, "7-duplicate"); step("the same bill again is stopped");
  await p.fill("#bill-no", "OTHER-9"); await p.fill("#total", "10000"); await p.click("text=UPI"); await p.waitForTimeout(100);
  assert.ok(!(await p.isVisible(".twin")), "another number and another amount make it another bill");
  await p.click(".save .main"); await p.waitForSelector("text=Added to both ledgers");
  await p.click(".rows a >> nth=1"); assert.equal(await due(p), "₹41,890"); assert.equal(await p.locator(".split li:not(.all)").count(), 2); await shot(p, "8-vendor-ledger"); step("vendor ledger covers both sites; the paid one leaves nothing owing");

  await p.goto(`${APP}#newvoucher`); await p.fill("#paid-to", "naksh"); await p.click(".hits button"); await p.fill("#amount", "20000");
  await p.selectOption("#v-site", { label: "Site One" }); await shot(p, "9-voucher-form"); await p.click(".save .main");
  await p.waitForSelector(".voucher"); await shot(p, "10-voucher"); await p.click("text=/ledger/ >> nth=0"); assert.equal(await due(p), "₹21,890"); step("cash voucher brings down what the vendor is owed");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("text=Excel")]); await dl.saveAs(`${OUT}/ledger.csv`);
  await p.goBack(); const [png] = await Promise.all([p.waitForEvent("download"), p.click(".acts >> text=Share")]); await png.saveAs(`${OUT}/voucher.png`); step("ledger and voucher come out as files");

  await p.goto(`${APP}#newvoucher`); await p.context().setOffline(true);
  await p.fill("#paid-to", "Helper"); await p.fill("#amount", "500"); await p.fill("#purpose", "Debris"); await p.selectOption("#v-site", { label: "Site Two" }); await p.click(".save .main");
  await p.waitForSelector("text=waiting for signal"); await shot(p, "11-no-signal"); await p.context().setOffline(false);
  await p.waitForSelector(".notice", { state: "detached", timeout: 10000 }); await p.goto(`${APP}#all`); await p.waitForSelector("text=Helper"); await shot(p, "12-entries"); step("saved without signal, sent by itself when back");
  await p.goto(`${APP}#sites`); await shot(p, "13-sites");

  const o = await open("owner"); await o.waitForSelector(".hero"); await o.goto(`${APP}#all`); await o.fill("#search", "0912"); await o.click(".rows a");
  await o.click("text=Cancel this bill"); await o.fill("#why", "Test"); await o.click(".sheet .danger"); await o.waitForSelector("text=Cancelled: Test");
  await o.click(".facts a >> nth=1"); assert.equal(await due(o), "₹20,000"); assert.ok(await o.isVisible("text=Paid without bill")); await shot(o, "14-after-cancel"); step("owner cancels a bill and the ledgers follow");
  await browser.close();
  if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
  console.log("E2E PASSED");
})().catch((e) => { console.error(e); process.exit(1); });
