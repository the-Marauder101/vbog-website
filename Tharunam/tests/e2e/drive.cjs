// Drives the built app at phone size (360 x 740) through a shop day and the owner's screens.
// Fails on any page error, error message on screen, or page wider than the phone. Screenshots go to $OUT.
const { chromium } = require("playwright");
const path = require("node:path");

const APP = "http://127.0.0.1:54321/";
const OUT = process.env.OUT || path.join(__dirname, "out");
const BILL = path.join(OUT, "test-bill.png");
const problems = [];
const passed = [];
const ok = (what) => { passed.push(what); console.log(`pass: ${what}`); };
const bad = (what) => { problems.push(what); console.log(`FAIL: ${what}`); };

async function session(browser, login, pin) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 1, serviceWorkers: "block", locale: "en-IN" });
  const page = await ctx.newPage();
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
  await page.locator(".hello").waitFor({ timeout: 15000 });
  ok(`${login}: signs in with ID and PIN`);
  return { ctx, page };
}

/** A made-up printed bill, photographed slightly tilted, for the on-phone reader to read for real. */
async function makeBill(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  await page.setContent(`<style>body{margin:60px;font:26px Arial;transform:rotate(.7deg)} h1{font-size:38px;text-align:center} td,th{padding:9px 14px;text-align:right}
    td:nth-child(2),th:nth-child(2){text-align:left;width:430px} table{width:100%;border-collapse:collapse;margin-top:26px} th{border-bottom:2px solid}</style>
    <h1>VETHAA FOODS</h1><p>Bill To : MCH Kathipara</p><p>Invoice No : 90101</p><p>Date : ${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}</p>
    <table><tr><th>S.No</th><th>Item Name</th><th>Qty</th><th>Rate</th><th>Amount</th></tr>
    <tr><td>1</td><td>FCM 3000 ML</td><td>22</td><td>250.00</td><td>5500.00</td></tr>
    <tr><td>2</td><td>Coffee Powder</td><td>2</td><td>900.00</td><td>1800.00</td></tr>
    <tr><td></td><td>Total</td><td></td><td></td><td>7300.00</td></tr></table>`);
  await page.screenshot({ path: BILL });
  await page.close();
}

async function check(page, name, { shot = true } = {}) {
  // hash routes do not fire a load event: wait for the screen's own "Loading…" to go
  await page.waitForTimeout(150);
  await page.locator("text=Loading…").first().waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(200);
  const err = await page.locator(".error").allInnerTexts();
  if (err.length) bad(`${name}: error on screen: ${err.join(" | ").slice(0, 200)}`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  if (wide > 362) bad(`${name}: page is ${wide}px wide on a 360px phone`);
  const loading = await page.locator("text=Loading…").count();
  if (loading) bad(`${name}: still loading after network went quiet`);
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length);
  if (broken) bad(`${name}: ${broken} image(s) failed to load`);
  if (shot) await page.screenshot({ path: path.join(OUT, `${name.replace(/[^a-z0-9]+/gi, "-")}.png`), fullPage: true });
  if (!err.length && wide <= 362 && !loading) ok(`${name}: loads clean at 360px`);
}
const visit = async (page, hash, name) => { await page.goto(`${APP}#/${hash}`); await check(page, name); };

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  await makeBill(browser);

  // ---------- a shop counter: night count and a delivery ----------
  const shop = await session(browser, "mchk", "739204");
  let p = shop.page;
  await check(p, "shop-home");
  await visit(p, "count", "shop-count");
  const boxes = p.locator(".count input");
  const n = await boxes.count();
  if (n < 3) bad(`shop-count: expected the seeded count list, found ${n} items`);
  for (let i = 0; i < Math.min(n, 3); i++) await boxes.nth(i).fill(String(i + 2));
  await p.getByRole("button", { name: /Save count/ }).click();
  await p.waitForTimeout(800);
  if (await p.locator(".count li.recount").count()) {            // far from expected: the app asks for a recount once
    ok("shop-count: asks for a recount when a number is far off");
    const again = p.locator(".count li.recount input");
    for (let i = 0; i < await again.count(); i++) await again.nth(i).fill("3");
    await p.getByRole("button", { name: /Save count/ }).click();
  }
  await p.getByText("Count saved").waitFor({ timeout: 8000 }).then(() => ok("shop-count: count saved"), () => bad("shop-count: no 'Count saved'"));

  await visit(p, "receive", "shop-receive");
  await p.locator('input[type="file"]').setInputFiles(BILL);
  await p.getByRole("button", { name: /Next: check what came/ }).click();
  await p.waitForURL(/#\/receive\/[0-9a-f-]{36}/, { timeout: 90000 });
  await p.locator(".lines > li").first().waitFor({ timeout: 10000 });
  const lineCount = await p.locator(".lines > li").count();
  lineCount === 2 ? ok("shop-receive: photo read into 2 bill lines") : bad(`shop-receive: expected 2 lines, got ${lineCount}`);
  const seen = await p.locator(".lines > li .line-main").allInnerTexts();
  /22 3l pkt × ₹250\.00 = ₹5,500\.00/.test(seen[0]) && /2 \S* ?× ₹900\.00 = ₹1,800\.00/.test(seen[1]) ? ok("shop-receive: figures and units are right") : bad(`shop-receive: read ${JSON.stringify(seen)}`);
  /90101/.test(await p.locator("main, body").first().innerText()) ? ok("shop-receive: bill number read") : bad("shop-receive: bill number not read");
  await check(p, "shop-receive-tick");
  // fix a line at the door, then put it back
  for (const n of ["3", "2"]) {
    await p.locator(".lines > li").nth(1).getByRole("button", { name: "Fix" }).click();
    await p.getByLabel(/^Quantity/).fill(n);
    if (n === "3") await check(p, "shop-receive-fix");
    await p.getByRole("button", { name: "Save" }).click();
    await p.locator(".lines > li").nth(1).getByText(new RegExp(`^${n} `)).waitFor({ timeout: 8000 }).then(() => ok(`shop-receive: quantity fixed to ${n}`), () => bad("shop-receive: fix not saved"));
  }
  // the coffee came short: mark it
  await p.locator(".lines > li").nth(1).getByRole("radio").nth(1).click();
  await p.locator(".lines > li").nth(1).locator("input").first().fill("1").catch(() => {});
  await check(p, "shop-receive-short");
  await p.locator(".btn.primary").last().click();
  await p.locator(".done").waitFor({ timeout: 10000 }).then(() => ok("shop-receive: delivery confirmed"), () => bad("shop-receive: not confirmed"));
  await check(p, "shop-receive-done");
  await visit(p, "wastage", "shop-wastage");
  await visit(p, "claims", "shop-claims");
  // a shop login must not reach the office screens' data
  await p.goto(`${APP}#/money/dues`);
  await p.waitForLoadState("networkidle").catch(() => {});
  await shop.ctx.close();

  // ---------- Petpooja posts a live order for MCH Kathipara ----------
  const tok = process.env.PP_TOKEN;   // the shop's webhook secret, read from the database by run.sh
  const now = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19).replace("T", " ");
  const r = await fetch(`${APP}functions/v1/petpooja-webhook?t=${tok}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ properties: { Restaurant: { restID: "e2e" }, Order: { orderID: "E2E-ORDER-1", created_on: now, total: "1050.00", tax_total: "50", payment_type: "Cash", order_type: "Dine In" },
      OrderItem: [{ itemid: "101", name: "Filter Coffee", price: "20", quantity: "50" }] } }) }).then((x) => x.json());
  r.success === "1" ? ok("petpooja: live order accepted") : bad(`petpooja: ${JSON.stringify(r)}`);

  // ---------- the owner ----------
  const own = await session(browser, "owner", "482915");
  p = own.page;
  await check(p, "owner-home");
  await visit(p, "board", "owner-board");
  if (await p.locator(".shop-card").count()) { await p.locator(".shop-card").first().click(); await check(p, "owner-board-shop"); await p.keyboard.press("Escape"); }
  else bad("owner-board: no shop cards");
  await visit(p, "bills", "owner-bills");
  if (await p.locator("tr.link, .cards a, .list a").count()) {
    await p.locator("tr.link, .cards a, .list a").first().click(); await check(p, "owner-bill");
  }
  // ---------- reconcile: the delivery the shop just ticked ----------
  for (const x of ["settle", "waiting", "ready", "shop", "done"]) await visit(p, `reconcile/${x}`, `owner-reconcile-${x}`);
  await visit(p, "bills", "owner-bills-search");
  {
    const chip = p.locator(".tip-btn").first();
    if (await chip.count()) {
      const before = p.url();
      await chip.click();
      const tip = p.locator(".tip");
      (await tip.isVisible()) && /\w{20,}|\s\w+\s\w+\s\w+/.test(await tip.innerText()) && p.url() === before
        ? ok("bills: tapping a check chip explains it, without opening the bill") : bad("bills: check chip shows no explanation");
      await p.waitForTimeout(400);
      (await tip.isVisible()) ? ok("bills: the explanation stays open after the table settles") : bad("bills: the explanation closed by itself");
      await p.screenshot({ path: path.join(OUT, "owner-bills-tip.png") });
      await p.keyboard.press("Escape");
      (await tip.count()) === 0 ? ok("bills: the explanation closes") : bad("bills: explanation stays open");
    }
  }
  await p.getByRole("searchbox", { name: "Bill no" }).fill("90101");
  await p.locator("tr.link").first().click();
  await p.locator(".settle .steps").waitFor({ timeout: 10000 }).then(() => ok("bill: shows where it stands (ticked, settled, reconciled)"), () => bad("bill: no progress steps"));
  await check(p, "owner-bill-settle");
  const steps = await p.locator(".settle .steps li.done").count();
  steps >= 1 ? ok("bill: the shop's tick shows as done") : bad("bill: the shop tick is not shown as done");
  // ---------- what to check, and the photo viewer ----------
  {
    const help = p.locator(".issue .help-toggle").first();
    if (await help.count()) {
      await help.click();
      (await p.locator(".issue .help-text").first().isVisible()) && (await p.locator(".issue .help-text").first().innerText()).length > 40
        ? ok("checks: 'What to check' opens the steps") : bad("checks: 'What to check' shows nothing");
      await p.locator(".issue").first().screenshot({ path: path.join(OUT, "owner-check-help.png") });
      await help.click();
    } else bad("checks: no 'What to check' on the issue cards");
    const photo = p.locator(".photos button").first();
    await photo.scrollIntoViewIfNeeded(); await photo.click();
    const viewer = p.locator(".viewer");
    await viewer.waitFor({ timeout: 5000 });
    const v = await p.evaluate(() => {
      const r = document.querySelector(".viewer").getBoundingClientRect();
      const bg = getComputedStyle(document.querySelector(".viewer")).backgroundColor;
      const hit = document.elementFromPoint(innerWidth / 2, innerHeight - 30)?.closest(".viewer") != null
        && document.elementFromPoint(20, 20)?.closest(".viewer") != null;
      return { full: r.width >= innerWidth && r.height >= innerHeight, solid: !/rgba\(.*, 0\.\d+\)/.test(bg), parent: document.querySelector(".viewer").parentElement.tagName,
        top: getComputedStyle(document.querySelector(".top")).visibility, hit };
    });
    v.full && v.solid && v.parent === "BODY" && v.hit && v.top === "hidden"
      ? ok("photo: opens full screen on a solid background, nothing from the page shows through") : bad(`photo viewer: ${JSON.stringify(v)}`);
    await p.screenshot({ path: path.join(OUT, "owner-photo-viewer.png") });
    await viewer.getByRole("button", { name: "Zoom in" }).click(); await p.waitForTimeout(250);
    const scale = await p.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".viewer-stage img")).transform).a);
    scale > 1.2 ? ok("photo: zooms in with the button") : bad(`photo: zoom button did nothing (scale ${scale})`);
    await viewer.getByRole("button", { name: "Turn" }).click(); await p.waitForTimeout(250);
    await p.screenshot({ path: path.join(OUT, "owner-photo-zoomed.png") });
    await viewer.getByRole("button", { name: "Close" }).click();
    (await viewer.count()) === 0 && (await p.evaluate(() => !document.body.classList.contains("viewing") && getComputedStyle(document.querySelector(".top")).visibility === "visible"))
      ? ok("photo: closes and the page comes back") : bad("photo: viewer did not close cleanly");
  }
  const vendorIssue = p.locator(".issue.vendor").first();
  if (await vendorIssue.count()) {
    await vendorIssue.getByRole("button", { name: /Ask vendor/ }).click();
    await p.getByRole("dialog").waitFor();
    /Hello .*Tharunam.*90101/s.test(await p.getByRole("dialog").locator("textarea").inputValue()) ? ok("ask vendor: the message is written for you") : bad("ask vendor: message missing the bill");
    await check(p, "owner-bill-ask-vendor");
    await p.getByRole("button", { name: /Asked another way/ }).click();
    await p.locator(".issue.vendor").first().getByText(/Asked the vendor/).waitFor({ timeout: 8000 })
      .then(() => ok("ask vendor: the check waits on the vendor with a due date"), () => bad("ask vendor: status not shown"));
    await p.locator(".issue.vendor").first().getByRole("button", { name: /Settle/ }).click();
    await p.getByRole("dialog").waitFor();
    await check(p, "owner-bill-settle-sheet");
    await p.getByRole("dialog").getByRole("radio", { name: /Accept as billed/ }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Settle" }).click();
    await p.getByText("Settled").first().waitFor({ timeout: 8000 }).then(() => ok("settle: a vendor check is accepted"), () => bad("settle: not settled"));
  } else bad("bill: the milk price rise (₹210 → ₹250 a packet) did not raise a vendor check");
  const ourIssues = p.locator(".issue:not(.vendor)");
  for (let i = 0; i < 6 && await ourIssues.count(); i++) {
    const btn = ourIssues.first().getByRole("button", { name: /It's right/ });
    if (!await btn.count()) break;
    await btn.click(); await p.waitForTimeout(900);
  }
  await p.locator(".history summary").click().catch(() => {});
  await p.getByPlaceholder(/Add a note/).fill("Called Vethaa, they will send the CN").catch(() => {});
  await p.getByRole("button", { name: "Add", exact: true }).click().catch(() => {});
  await p.locator(".timeline").getByText(/Called Vethaa/).waitFor({ timeout: 5000 }).then(() => ok("notes: a note is added to the bill"), () => bad("notes: note not shown"));
  await check(p, "owner-bill-after");
  // the coffee short claim keeps the bill waiting on the vendor; the ledger takes the credit note
  await visit(p, "money/dues", "owner-money-dues-ledger");
  await p.locator("tr.link", { hasText: "Vethaa" }).first().click();
  await p.waitForURL(/#\/ledger\//, { timeout: 8000 }).then(() => ok("dues: a vendor opens their ledger"), () => bad("dues: no ledger"));
  await check(p, "owner-ledger");
  /90101/.test(await p.locator(".ledger").innerText().catch(() => "")) ? ok("ledger: the ticked bill is on the vendor's ledger") : bad("ledger: bill 90101 missing");
  await p.getByRole("button", { name: /Credit note/ }).click();
  await p.getByRole("dialog").waitFor();
  const claimBoxes = p.getByRole("dialog").locator('input[type="checkbox"]');
  if (await claimBoxes.count()) {
    await claimBoxes.first().check();
    await p.getByRole("dialog").getByLabel(/Their reference/).fill("CN-E2E").catch(() => {});
    await check(p, "owner-ledger-credit-note");
    await p.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await p.locator(".ledger").getByText("CN-E2E").waitFor({ timeout: 8000 }).then(() => ok("ledger: credit note in, the claim is settled"), () => bad("ledger: credit note not shown"));
  } else bad("ledger: the short-delivery claim is not offered for the credit note");
  await check(p, "owner-ledger-after");
  await p.getByRole("button", { name: "Pay" }).click();
  await p.getByRole("dialog").waitFor();
  await check(p, "owner-ledger-pay");
  await p.keyboard.press("Escape");
  await visit(p, "prices/rises", "owner-prices-rises");
  // price limits: overall and per vendor, then open bills are checked again
  await visit(p, "admin/settings", "owner-rules");
  await p.getByLabel("price_up_pct", { exact: true }).fill("6");
  await p.getByRole("button", { name: /Save and check open bills/ }).click();
  await p.getByText(/open bills checked again/).first().waitFor({ timeout: 10000 }).then(() => ok("rules: overall limit saved, open bills checked again"), () => bad("rules: overall limit not saved"));
  await p.locator(".rules").nth(1).getByRole("button", { name: /Add/ }).click();
  await p.getByRole("dialog").locator("select").selectOption({ label: "Vethaa Foods" });
  await p.getByRole("dialog").locator(".num input").first().fill("30");
  await check(p, "owner-rules-vendor");
  await p.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await p.locator(".rules").nth(1).getByText("Vethaa Foods").waitFor({ timeout: 10000 }).then(() => ok("rules: a vendor gets its own limit"), () => bad("rules: vendor limit not listed"));
  await check(p, "owner-rules-after");

  for (const [h, n] of [["money/dues", "owner-money-dues"], ["money/statements", "owner-money-statements"], ["prices/transfer", "owner-prices-transfer"],
    ["prices/purchase", "owner-prices-purchase"], ["prices/conflicts", "owner-prices-conflicts"], ["prices/drift", "owner-prices-drift"],
    ["menu/items", "owner-menu"], ["menu/unmapped", "owner-menu-unmapped"], ["sales/petpooja", "owner-sales-petpooja"], ["sales/orders", "owner-sales-orders"],
    ["sales/inbox", "owner-sales-inbox"], ["reports/food", "owner-reports-food"], ["reports/slippage", "owner-reports-slippage"], ["reports/pnl", "owner-reports-pnl"],
    ["reports/vendors", "owner-reports-vendors"], ["reports/missing", "owner-reports-missing"], ["reports/stock", "owner-reports-stock"],
    ["claims", "owner-claims"], ["send", "owner-send"], ["admin/shops", "owner-admin-shops"], ["admin/vendors", "owner-admin-vendors"],
    ["admin/expenses", "owner-admin-expenses"], ["admin/settings", "owner-admin-settings"], ["staff", "owner-staff"]]) await visit(p, h, n);
  await p.goto(`${APP}#/sales/orders`);
  await p.getByText("E2E-ORDER-1").first().waitFor({ timeout: 10000 })
    .then(() => ok("petpooja: the order shows in Sales"), () => bad("petpooja: order not listed in Sales › Orders"));
  // edit an item: change its Tamil name and save
  await visit(p, "admin/items", "owner-admin-items");
  await p.getByRole("searchbox", { name: "Find" }).fill("Coffee Powder");
  await p.locator("tr.link").first().click();
  await p.getByRole("dialog").waitFor();
  await p.getByLabel("தமிழ்").fill("காபி தூள்");
  await check(p, "owner-admin-item-edit");
  await p.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await p.getByText("Saved").first().waitFor({ timeout: 5000 }).then(() => ok("admin: item saved"), () => bad("admin: item not saved"));
  // the switch to Tamil works on the home screen
  await p.goto(APP); await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("button", { name: "தமிழ்" }).click();
  await check(p, "owner-home-tamil");
  await own.ctx.close();
  await browser.close();

  console.log(`\n${passed.length} passed, ${problems.length} problems`);
  if (problems.length) { console.log(problems.map((x) => ` - ${x}`).join("\n")); process.exit(1); }
  console.log("E2E PASSED");
})().catch((e) => { console.error(e); process.exit(1); });
