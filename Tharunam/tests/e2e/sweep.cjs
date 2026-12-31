// Opens every other office screen once as the owner, and the staff screens in Tamil and Hindi: each must load clean at phone width.
const { chromium, ok, bad, session, visit, finish } = require("./kit.cjs");
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const { page: p } = await session(browser, "owner", "482915");
  for (const [h, n] of [["money/dues", "owner-money-dues"], ["money/statements", "owner-money-statements"], ["prices/transfer", "owner-prices-transfer"],
    ["prices/purchase", "owner-prices-purchase"], ["prices/conflicts", "owner-prices-conflicts"], ["prices/drift", "owner-prices-drift"],
    ["menu/items", "owner-menu"], ["menu/unmapped", "owner-menu-unmapped"], ["sales/petpooja", "owner-sales-petpooja"], ["sales/orders", "owner-sales-orders"],
    ["sales/inbox", "owner-sales-inbox"], ["reports/food", "owner-reports-food"], ["reports/slippage", "owner-reports-slippage"], ["reports/pnl", "owner-reports-pnl"],
    ["reports/vendors", "owner-reports-vendors"], ["reports/missing", "owner-reports-missing"], ["reports/stock", "owner-reports-stock"],
    ["claims", "owner-claims"], ["goods/missing", "owner-goods-missing"], ["goods/all", "owner-goods-all"], ["money/paper", "owner-money-paper"], ["money/approvals", "owner-money-approvals"], ["money/files", "owner-money-files"], ["cash", "owner-cash"], ["cash/bank", "owner-cash-bank"], ["po", "owner-orders"], ["count", "owner-count"], ["send", "owner-send"], ["admin/shops", "owner-admin-shops"], ["admin/vendors", "owner-admin-vendors"],
    ["admin/expenses", "owner-admin-expenses"], ["admin/settings", "owner-admin-settings"], ["staff", "owner-staff"]]) await visit(p, h, n);
  // Tamil and Hindi words run longer: the shop's and godown's screens must still fit
  await Promise.all([["mchk", "739204", "ta"], ["mchk", "739204", "hi"], ["godown", "615380", "ta"]].map(async ([login, pin, lang]) => {
    const { page, ctx } = await session(browser, login, pin);
    await page.evaluate((l) => localStorage.setItem("th-lang", l), lang); await page.reload();
    for (const h of ["", "goods", "receive", "order", "po", "po/new", "wastage", "count", ...(login === "mchk" ? ["cash"] : ["send"])]) await visit(page, h, `${login}-${lang}-${h || "home"}`);
    await ctx.close();
  }));
  // the office works on a laptop: the panel replaces the bottom bar and lists are real tables
  await p.setViewportSize({ width: 1280, height: 800 });
  for (const h of ["", "bills", "money/dues", "cash", "reports/pnl", "salaries", "admin/items", "more"]) await visit(p, h, `laptop-${h || "board"}`);
  (await p.locator(".side").isVisible()) && !(await p.locator(".nav").isVisible()) ? ok("laptop: every section in the side panel, no bottom bar") : bad("laptop: side panel missing");
  await browser.close();
  finish("sweep");
})().catch((e) => { console.error(e); process.exit(1); });
