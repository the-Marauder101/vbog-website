// Several people and devices at once, and connections that fail: nobody is thrown out, blocked or overwritten.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const APP = "http://127.0.0.1:54321/", bad = []; 
(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
  const check = async (s, f) => { try { await f(); console.log("ok", s); } catch (e) { bad.push(s); console.log("NOT OK", s, "-", e.message.split("\n")[0]); } };
  const ctx = () => browser.newContext({ viewport: { width: 375, height: 740 }, serviceWorkers: "block", locale: "en-IN" });
  const open = async (c, user, pass) => { const p = await c.newPage(); p.setDefaultTimeout(9000); await p.goto(APP); if (user) { await p.fill("#username", user); await p.fill("#password", pass); await p.click(".btn.main"); await p.waitForSelector(".hero"); } return p; };
  const flag = (q) => fetch(`${APP}test/${q}`), OW = ["Owner_Admin", "owner-pass"], ST = ["staff@test", "staff-pass"];
  const c1 = await ctx(), c2 = await ctx(), c3 = await ctx(), a = await open(c1, ...OW), b = await open(c2, ...OW), s = await open(c3, ...ST);
  const voucher = async (p, who) => { await p.goto(`${APP}#newvoucher`); await p.fill("#paid-to", who); await p.fill("#amount", "100"); await p.fill("#purpose", "x"); await p.selectOption("#v-site", { label: "Site Two" }); await p.click(".save .main"); await p.waitForSelector(".voucher"); return p.innerText("h1"); };
  await check("three people save at the same moment, each voucher gets its own number", async () => { const n = await Promise.all([voucher(a, "A"), voucher(b, "B"), voucher(s, "C")]); assert.equal(new Set(n).size, 3, n.join()); });
  await check("twelve devices open the app together", async () => { await Promise.all(Array.from({ length: 12 }, async () => { const c = await ctx(); await open(c, ...ST); await c.close(); })); });
  await check("a second change to the same voucher is stopped, not overwritten", async () => {
    await a.goto(`${APP}#all`); await a.reload(); await a.click(".rows a >> nth=0"); const at = a.url(); await s.goto(at); await s.reload(); for (const p of [a, s]) await p.click("text=Edit or add photo");
    await a.fill("#purpose", "first"); await a.click(".save .main"); await a.waitForSelector(".voucher"); await s.fill("#purpose", "second"); await s.click(".save .main"); await s.waitForSelector("text=Somebody else changed this");
  });
  await check("signing out on one phone leaves the same login working on another", async () => { await a.goto(`${APP}#home`); await a.click(".tabs >> text=Account"); await a.click("text=Sign out"); await a.waitForSelector("#username"); await new Promise((r) => setTimeout(r, 2500)); await b.goto(`${APP}#home`); await b.reload(); await b.waitForSelector(".hero"); });
  await check("a busy database is tried again, with no error shown", async () => { const c = await ctx(), p = await open(c, ...ST); await p.evaluate(() => localStorage.removeItem("az-data")); await flag("busy?t=sites&n=" + (process.env.BUSY ?? 2)); await p.reload(); await p.waitForTimeout(600); if (process.env.BUSY) console.log((await p.innerText("body")).slice(0, 120)); await p.waitForSelector(".hero"); assert.ok(!(await p.isVisible(".error, .stale"))); await c.close(); });
  await check("a second tab opens while a frozen tab holds the sign-in", async () => { const t = await c3.newPage(); await t.goto(`${APP}config.js`); await t.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith("-auth-token")) navigator.locks.request(`lock:${k}`, () => new Promise(() => {})); }); const p = await open(c3); await p.waitForSelector(".hero"); await t.close(); await p.close(); });
  await check("with a connection that never answers, the last entries show", async () => { await flag("hang?on=1"); await s.goto(`${APP}#home`); await s.reload(); await s.waitForSelector(".rows a", { timeout: 24000 }); await flag("hang?on=0"); });
  await flag("hang?on=0"); await browser.close();
  if (bad.length) process.exit(1); console.log("MANY E2E PASSED");
})().catch((e) => { console.error(e.message); process.exit(1); });
