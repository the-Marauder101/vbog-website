// Opens every other office screen once as the owner: each must load clean at phone width.
const { chromium, session, visit, finish } = require("./kit.cjs");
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
  await browser.close();
  finish("sweep");
})().catch((e) => { console.error(e); process.exit(1); });
