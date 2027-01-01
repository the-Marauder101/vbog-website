// A site from set-up to money received, by the owner and a site engineer, against the real database rules.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const APP = "http://127.0.0.1:54321/", PHOTO = process.argv[2], step = (s) => console.log("ok", s);
let last;
(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] }), problems = [];
  const open = async (user, pass) => {
    const p = await (await browser.newContext({ viewport: { width: 360, height: 740 }, serviceWorkers: "block", locale: "en-IN" })).newPage(); p.setDefaultTimeout(8000); last = p;
    p.on("pageerror", (e) => problems.push(`${user}: ${e.message}`)); p.on("response", (r) => { if (r.status() >= 400 && r.status() !== 404) problems.push(`${user}: ${r.status()} ${r.url()}`); });
    await p.goto(APP); await p.fill("#username", user); await p.fill("#password", pass); await p.click("text=Sign in >> nth=-1"); await p.waitForSelector(".hero"); return p;
  };
  const wide = async (p, what) => { const w = await p.evaluate(() => document.documentElement.scrollWidth); if (w > 360) problems.push(`${what} is ${w}px wide`); };
  const o = await open("Owner_Admin", "owner-pass");
  assert.ok(!(await o.innerText("body")).includes("To collect")); await o.goto(`${APP}#money`); await o.waitForSelector("text=This is in the full app"); await o.goto(`${APP}#home`); await o.click("text=Go to full app"); await o.waitForSelector("text=To collect from clients"); step("bills only is home; the full app is one button away");
  await o.goto(`${APP}#sites`); await o.click(".site-row >> text=Site One"); await o.click("text=Set up this site >> nth=-1");
  const start = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10);
  await o.fill("#p-client", "Test client"); await o.fill("#p-value", "1000000"); await o.fill("#p-start", start); await o.selectOption("#p-at", "1"); await o.fill("#p-got", "150000"); await o.click("text=Test Engineer"); await o.click(".btn.main >> text=Set up site");
  await o.waitForSelector(".status"); await wide(o, "progress"); await o.click(".subtabs >> text=Client"); assert.equal(await o.locator(".totals .due dd").innerText(), "₹50,000"); await wide(o, "client"); step("a running site is set up with what was already received");

  const e = await open("eng@test", "eng-pass"); assert.equal(await e.locator(".mysite").count(), 1); assert.ok(!(await e.innerText("body")).includes("₹"));
  await e.goto(`${APP}#money`); await e.waitForSelector("text=Not for your login"); await e.goto(`${APP}#home`);
  await e.click("text=Send today's report"); await e.setInputFiles("[data-testid=files]", PHOTO); await e.click(".field:has-text('Civil') >> text=Finished"); await e.fill("#crew", "5"); await wide(e, "report"); await e.click("text=Send report"); await e.waitForSelector(".report .photos img"); step("the engineer sees one site, no money, and sends a report with a photo");
  await e.click(".subtabs >> text=Work"); await e.click("text=Ask for material"); await e.fill("#t-what", "Ply"); await e.fill("#t-qty", "4"); await e.click(".btn.main >> text=Send to the office"); await e.waitForSelector(".rows >> text=Ply");
  await e.click("text=Work done"); await e.click("text=Report work done"); await e.fill("#t-who", "Mason team"); await e.fill("#t-what", "Plaster"); await e.fill("#t-qty", "200"); await e.setInputFiles("[data-testid=files]", PHOTO); await e.click(".btn.main >> text=Send to the office"); await e.waitForSelector("text=Sent to the office");

  await o.reload(); await o.goto(`${APP}#home`); await o.click(".todo .sign"); await o.waitForSelector(".report .photos img"); await o.click("text=Sign off"); await o.waitForSelector("text=signed off");
  await o.click(".facts >> text=Site work"); assert.equal(await o.locator(".totals .due dd").innerText(), "₹8,00,000");
  await o.click("text=Record money received"); await o.fill("#r-amount", "750000"); await o.click(".sheet .btn.main >> nth=-1"); await o.waitForSelector("text=Money recorded"); assert.equal(await o.locator(".totals .due dd").innerText(), "₹50,000"); step("sign-off makes the payment due and money received brings it down");
  await o.goto(`${APP}#home`); await o.click(".todo >> text=Plaster"); await o.fill("#t-rate", "40"); await o.click(".btn.main >> text=Approve"); await o.waitForSelector("text=₹8,000"); await o.goto(`${APP}#vendors`); await o.click("text=Mason team"); assert.equal(await o.locator(".totals .due dd").innerText(), "₹8,000"); step("approved contractor work is owed in the vendor ledger");
  await o.goto(`${APP}#home`); await o.click(".todo >> text=Ply"); await o.click(".btn.main >> text=Approve"); await o.waitForSelector("text=Has it reached the site?"); await o.setInputFiles("[data-testid=files]", PHOTO); await o.click("text=It is delivered"); await o.waitForSelector("text=Not matched yet"); step("material approved and delivered");
  await o.goto(`${APP}#sites`); await o.click(".site-row >> text=Site One"); await o.click(".subtabs >> text=Client"); await o.click("text=Change"); await o.click("text=Extra work"); await o.fill("#g-name-3", "Extra: loft"); await o.fill("#g-num-3", "20000"); await o.selectOption("#g-step-3", { label: "Paint" }); await o.click("text=Save stages"); await o.waitForSelector("text=Client has not agreed yet"); step("extra work waits for the client");
  await o.click(".subtabs >> text=Photos"); await o.setInputFiles("[data-testid=files] >> nth=0", PHOTO); await o.fill("#d-title", "Floor plan"); await o.click("text=Save drawing"); await o.waitForSelector("text=Drawing added"); await e.goto(`${APP}#home`); await e.reload(); await e.click(".mysite .top"); await e.click(".subtabs >> text=Photos"); await e.waitForSelector(".drawing img"); step("the engineer sees the latest drawing");
  await o.goto(`${APP}#home`); await o.click("text=Back to bills only"); await o.waitForSelector("text=Spent this month"); await o.reload(); await o.waitForSelector("text=Spent this month"); await o.click(".tabs >> text=Sites"); await o.click(".rows >> text=Site One"); await o.waitForSelector("text=Site ledger"); await o.click(".rows a >> nth=0"); await o.waitForSelector(".sum"); step("back to bills only, and it stays that way");
  await browser.close();
  if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
  console.log("SITES E2E PASSED");
})().catch(async (e) => { console.error(e.message, last && await last.locator(".error, .toast").allInnerTexts().catch(() => "")); process.exit(1); });
