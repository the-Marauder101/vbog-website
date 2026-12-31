// A shop's day with the godown and the bank: order, sign what came with an item short, chase it, count the cash and bank it;
// then Nawaz confirms the deposit and reads the dashboard down to one item's movements and prices.
const { chromium, ok, bad, session, makeBill, check, visit, signNote, says, finish } = require("./kit.cjs");

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const BILL = await makeBill(browser, "90303");
  const [god, shop, naw] = await Promise.all([session(browser, "godown", "615380"), session(browser, "mchk", "739204"), session(browser, "nawaz", "284617")]);
  const [g, s, n] = [god, shop, naw].map((x) => x.page);

  // ---------- shop orders from the godown ----------
  await visit(s, "order", "shop-order");
  await s.getByPlaceholder(/Add an item/).fill("sugar");
  await s.locator(".picker-list button").first().click();
  await s.locator(".count li input").first().fill("5");
  await check(s, "shop-order-lines");
  await s.getByRole("button", { name: /Send order/ }).click();
  await says(s.locator(".card", { hasText: "Waiting" }), "shop: the order is with the godown");
  await visit(g, "send", "godown-send-orders");
  await g.getByRole("button", { name: "Pack and send" }).first().click();
  await check(g, "godown-send-order");
  await g.getByRole("button", { name: "Send", exact: true }).click();
  await says(g.locator(".big"), "godown: sends the shop's order at the fixed price");
  await visit(s, "goods", "shop-goods");
  await s.locator('.card.link[href*="incoming/"]').first().click();
  await s.waitForURL(/#\/incoming\/[0-9a-f-]{36}/);
  await s.locator(".lines input").first().fill("4");
  await check(s, "shop-incoming");
  await signNote(s, BILL);
  await s.waitForURL(/#\/note\//, { timeout: 15000 }).then(() => ok("shop: signs the godown delivery, one item short"), () => bad("shop: transfer not signed"));
  await check(s, "shop-note");
  // chase what is missing
  await visit(s, "goods", "shop-goods-after");
  await s.locator(".section", { hasText: "Did not come" }).locator(".card").first().click();
  await check(s, "shop-claim");
  await s.getByRole("button", { name: "Note what they said" }).click();
  await s.getByLabel("What did they say?").fill("Comes with the evening van");
  await s.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await says(s.getByRole("dialog").getByText("Comes with the evening van"), "missing item: a promise is written down");
  await s.getByRole("button", { name: "It came later" }).click();
  await s.getByRole("button", { name: "Add to stock" }).click();
  await s.getByRole("dialog").waitFor({ state: "detached", timeout: 10000 }).then(() => ok("missing item: came later, back in stock"), () => bad("missing item: not booked"));

  // ---------- cash ----------
  await visit(s, "cash", "shop-cash");
  await s.getByLabel("₹500").fill("4"); await s.getByLabel("₹100").fill("3");
  await s.getByLabel(/Left in the drawer/).fill("300");
  await check(s, "shop-cash-counted");
  await s.getByRole("button", { name: "Save cash count" }).click();
  await says(s.locator(".hint-box", { hasText: "2,300" }), "cash: the drawer is counted");
  await s.getByRole("button", { name: /Cash went to/ }).click();
  await s.getByRole("dialog").locator('input[type="file"]').setInputFiles(BILL);
  (await s.getByLabel("Amount ₹").inputValue()) === "2000" ? ok("cash: the deposit starts at what is to be banked") : bad("cash: wrong deposit amount");
  await check(s, "shop-cash-deposit");
  await s.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await says(s.getByText("Office to check"), "cash: bank slip saved for the office");
  await visit(n, "cash/bank", "nawaz-cash-bank");
  await n.getByRole("button", { name: "Check", exact: true }).first().click();
  await check(n, "nawaz-cash-check");
  await n.getByRole("button", { name: "It is in the bank" }).click();
  await says(n.getByText("Office saw it"), "cash: the office confirms the deposit");

  // ---------- the dashboard ----------
  await visit(n, "board", "nawaz-board");
  (await n.locator(".head-num").count()) === 3 ? ok("dashboard: starts with money in, ideal food and slippage") : bad("dashboard: headline numbers missing");
  // yesterday at MCH Avenue is in e2e_fixtures.sql: 5 l of milk slipped, the drawer was Rs 200 short
  const heads = await n.locator(".takings").innerText();
  /₹4,000/.test(heads) && /₹1,400/.test(heads) && /₹350/.test(heads) ? ok("dashboard: money in ₹4,000, food that should have gone ₹1,400, slippage ₹350") : bad(`dashboard: ${heads.replace(/\n/g, " | ")}`);
  /short ₹200/.test(await n.locator(".shop-card", { hasText: "MCH Avenue" }).innerText()) ? ok("dashboard: the short drawer is on the shop") : bad("dashboard: short cash not shown");
  await n.locator(".shop-card").first().getByText("MCH Avenue").waitFor({ timeout: 3000 }).then(() => ok("dashboard: worst shop first"), () => bad("dashboard: worst shop is not first"));
  await n.locator(".shop-card", { hasText: "MCH Avenue" }).click();
  await n.waitForURL(/#\/shop\//); await check(n, "nawaz-shop-avenue");
  await says(n.locator(".card.link", { hasText: "FCM 3000 ML" }).getByText("Gone 5 l"), "shop: milk is the item that went, 5 l");
  await n.locator(".card.link", { hasText: "FCM 3000 ML" }).click();
  await n.waitForURL(/#\/shop\/[^/]+\/./); await check(n, "nawaz-item-trail");
  const trail = await n.locator("main").innerText();
  /Used, by the counts\s*25 l/.test(trail) && /Sales should have used\s*20 l/.test(trail) && (await n.locator(".ledger li").count()) >= 3 ? ok("item: the counts and sales behind the number are listed") : bad(`item: ${trail.slice(0, 300)}`);
  await visit(n, "cash", "nawaz-cash");
  await n.locator(".rec.open", { hasText: "MCH Avenue" }).first().click();
  await says(n.getByRole("dialog").getByText("−₹200.00"), "cash: the count opens with its sum");
  await check(n, "nawaz-cash-day");
  await visit(n, "board", "nawaz-board-back");
  await n.getByRole("radio", { name: "Today" }).click(); await check(n, "nawaz-board-today");
  await n.getByRole("radio", { name: "Brands" }).click(); await check(n, "nawaz-board-brands");
  await n.getByRole("radio", { name: "Shops", exact: true }).click();
  await n.locator(".shop-card", { hasText: "MCH Kathipara" }).click();
  await n.waitForURL(/#\/shop\//); await check(n, "nawaz-shop");
  await visit(n, "prices/purchase", "nawaz-prices");
  await n.locator('a[href*="#/item/"]').first().click(); await n.waitForURL(/#\/item\//); await check(n, "nawaz-item-ledger");
  (await n.locator(".ledger li").count()) > 0 ? ok("item: every old and new price is listed") : bad("item: no prices");
  await browser.close();
  finish("shopday");
})().catch((e) => { console.error(e); process.exit(1); });
