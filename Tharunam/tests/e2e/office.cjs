// The accountant's salaries through to the P&L, who may see them, and recipes in grams with an open question. Invented people only.
const { chromium, session, visit, check, says, ok, bad, finish } = require("./kit.cjs");
const PIN = { accounts: "530971", owner: "482915", nawaz: "284617" };
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const [{ page: a }, { page: o }, { page: n }] = await Promise.all([session(browser, "accounts", PIN.accounts), session(browser, "owner", PIN.owner), session(browser, "nawaz", PIN.nawaz)]);

  await visit(a, "salaries", "salaries-empty");
  const add = async (name, monthly, days, more = {}) => {
    await a.getByRole("button", { name: "Person" }).click();
    const d = a.getByRole("dialog");
    await d.getByLabel("Name", { exact: true }).fill(name);
    await d.getByLabel("Shop").selectOption({ label: "Gun Momo Avenue" });
    await d.getByLabel("Monthly salary ₹").fill(monthly);
    await d.getByLabel(/Days present/).fill(days);
    for (const [k, v] of Object.entries(more)) await d.getByLabel(k === "Extra ₹" ? /^Extra ₹/ : k, { exact: true }).fill(v);
    if (name === "Test Cook") await check(a, "salaries-person");
    await d.getByRole("button", { name: "Save" }).click();
    await d.waitFor({ state: "detached", timeout: 10000 }).catch(() => bad(`salaries: ${name} was not saved`));
  };
  await add("Test Cook", "15000", "15", { "Advance taken ₹": "1000" });
  await add("Test Helper", "9000", "0", { "Extra ₹": "3000", Note: "covered two nights" });
  await says(a.locator(".rec", { hasText: "Test Cook" }).getByText("−₹1,000"), "salaries: the advance is taken off what is left to pay");
  await check(a, "salaries-list");
  const total = (await a.locator(".stat", { hasText: "Salary cost" }).locator("strong").innerText()).replace(/[^\d]/g, "");
  // one person, then not after all, then the shop with one person unticked
  const cook = a.locator(".rec", { hasText: "Test Cook" }), helper = a.locator(".rec", { hasText: "Test Helper" }), dlg = a.getByRole("dialog");
  await a.getByRole("button", { name: "Mark paid: Test Cook" }).click();
  await check(a, "salaries-pay-one");
  await dlg.getByRole("button", { name: /^Mark paid/ }).click();
  await says(cook.getByText(/^paid \d/), "salaries: one person is marked paid");
  await says(helper.getByText("to pay", { exact: true }), "salaries: the other person is still to be paid");
  await check(a, "salaries-one-paid");
  await a.getByRole("radio", { name: /Paid 1/ }).click();
  (await helper.count()) === 0 && (await cook.count()) === 1 ? ok("salaries: the Paid filter shows only who is paid") : bad("salaries: the Paid filter is wrong");
  await a.getByRole("radio", { name: /Everyone/ }).click();
  await a.getByRole("button", { name: "Test Cook", exact: true }).click();
  await dlg.getByRole("button", { name: "Not paid after all" }).click();
  await says(cook.getByText("to pay", { exact: true }), "salaries: a mistake is put back to be paid");
  await says(a.getByRole("button", { name: /Mark several paid: 2/ }), "salaries: a person with only an extra amount is paid too");
  await a.getByRole("button", { name: /Mark several paid/ }).click();
  await dlg.getByLabel("Test Helper").uncheck();
  await check(a, "salaries-pay-several");
  await dlg.getByRole("button", { name: /^Mark paid: 1/ }).click();
  await says(cook.getByText(/^paid \d/), "salaries: the ticked person is paid");
  await says(helper.getByText("to pay", { exact: true }), "salaries: the unticked person is not");
  await a.getByRole("button", { name: "Mark paid: Test Helper" }).click(); await dlg.getByRole("button", { name: /^Mark paid/ }).click();
  await says(a.locator(".rec", { hasText: "Test Cook" }).getByText(/^paid \d/), "salaries: marked paid");
  await says(a.locator(".rec", { hasText: "Test Helper" }).getByText(/^paid \d/), "salaries: both are marked paid");
  await a.getByLabel("Month").fill(await a.evaluate(() => { const d = new Date(Date.now() - 5 * 3600e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }));
  await a.getByRole("button", { name: /Copy the people/ }).click();
  await says(a.locator(".rec", { hasText: "Test Helper" }), "salaries: the next month starts from the last one");

  const month = await a.evaluate(() => { const d = new Date(Date.now() - 5 * 3600e3); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  await visit(o, "reports/pnl", "pnl-before");
  await o.getByLabel("Month").fill(month);
  await check(o, "pnl-with-salaries");
  const row = (await o.locator("table.pnl tr", { hasText: /^Salary/ }).innerText()).replace(/[^\d\s]/g, "");
  row.split(/\s+/).includes(total) && Number(total) > 0 ? ok(`pnl: the salary line is the same ₹${total}, before the advance`) : bad(`pnl: salary line ${row} is not ${total}`);

  await visit(n, "salaries", "nawaz-salaries");
  await says(n.getByText("Only the owner and the accountant"), "salaries: an admin is kept out");
  (await n.getByText("Test Cook").count()) ? bad("salaries: an admin saw a name") : ok("salaries: an admin sees no names");

  await visit(o, "menu/items", "menu-items");
  await o.getByLabel("Brand").selectOption({ label: "Juice World" });
  const shake = o.locator(".rec", { hasText: "E2E Shake" });
  await says(shake.getByText("check"), "recipes: an open question is marked in the list");
  await says(shake.getByText(/₹\d.*%/), "recipes: the list shows what one sale costs and its share of the price");
  await shake.getByRole("button").first().click();
  const d = o.getByRole("dialog");
  await says(d.getByText("is it 25 g of crush?"), "recipes: the question is shown in the recipe");
  const crush = d.getByLabel(/MALAS Strawberry Crush/);
  (await crush.inputValue()) === "25" ? ok("recipes: a bottle is shown as 25 g") : bad(`recipes: crush shows ${await crush.inputValue()}`);
  (await d.getByLabel("Sugar", { exact: true }).inputValue()) === "20" ? ok("recipes: 0.02 kg is shown as 20 g") : bad("recipes: sugar is not in grams");
  await check(o, "recipe-editor");
  await crush.fill("30");
  await d.getByRole("button", { name: "Save as new version" }).click();
  await d.waitFor({ state: "detached", timeout: 10000 }).catch(() => bad("recipes: not saved"));
  await says(shake.getByText("✓"), "recipes: a corrected recipe is no longer a question");
  await shake.getByRole("button").first().click();
  await crush.waitFor();
  (await crush.inputValue()) === "30" ? ok("recipes: the new amount is kept, in grams") : bad(`recipes: crush came back as ${await crush.inputValue()}`);

  // ---------- Petpooja's day report: one file, a till shared by three shops ----------
  await visit(a, "sales/upload", "sales-upload");
  const file = a.getByLabel("Petpooja report"), report = require("path").join(__dirname, "day-report.xlsx");
  await file.setInputFiles(report);
  await says(a.getByText("₹1,780"), "day report: the Excel file is read and adds up");
  await a.getByLabel("E2E Momos: which shop").selectOption({ label: "Gun Momo Avenue" });
  await a.getByLabel("E2E Visitor: which shop").selectOption({ label: "Leave out" });
  await a.getByLabel("E2E Court: which shop").selectOption({ label: "Several shops share this till" });
  (await a.getByRole("button", { name: /Pick a shop for the rest/ }).isDisabled()) ? ok("day report: not saved while a category has no shop") : bad("day report: could be saved half done");
  for (const [c, shop] of [["Juice-JW", "Juice World Avenue"], ["Chaats-M", "Mansukh Avenue"], ["Filter Coffee", "MCH Avenue"]]) await a.getByLabel(`E2E Court › ${c}`).selectOption({ label: shop });
  await check(a, "sales-upload-split");
  await a.getByRole("button", { name: "Save sales for 20 Nov" }).click();
  await says(a.getByText("20 Nov: 4 shops saved"), "day report: saved to each shop");
  await file.setInputFiles(report);
  await a.getByRole("button", { name: "Save sales for 20 Nov" }).waitFor({ timeout: 8000 }).then(() => ok("day report: the next file needs no questions"), () => bad("day report: the choices were not remembered"));

  // ---------- the day-wise report: how it was paid, same button ----------
  const H = "Restaurants,Date,Total no. of bills,My Amount,Total Discount,Total Tax,Total Sales,Not Paid,Cash,Card,Due Payment,Other,Wallet,UPI,Online";
  const csv = ["Date:,2026-11-19 to 2026-11-20", "Name:,All Restaurant Report: Day Wise", "", "", H, "Total,,12,1700,0,85,1785,0,785,200,0,0,0,800,0",
    "E2E Court,2026-11-20,5,600,0,30,630,0,230,0,0,0,0,400,0", "E2E Momos,2026-11-19,3,400,0,20,420,0,220,0,0,0,0,200,0", ",2026-11-20,3,600,0,30,630,0,230,200,0,0,0,200,0", "Sub Total,,6,1000", "E2E Visitor,2026-11-20,1,100,0,5,105,0,105,0,0,0,0,0,0"].join("\n");
  await file.setInputFiles({ name: "day-wise.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await says(a.getByText("₹1,680").first(), "day wise: read, without the outlet that is left out");
  await says(a.getByText("Several shops share this till, so its cash"), "day wise: a shared till is not given to one shop");
  await check(a, "sales-upload-paid");
  await a.getByRole("button", { name: "Save payments for 2 days" }).click();
  await says(a.getByText("3 days of payments saved"), "day wise: saved");
  await visit(a, "cash/days", "cash-days");
  const dates = a.locator('input[type="date"]');
  await dates.nth(0).fill("2026-11-18"); await dates.nth(1).fill("2026-11-21");
  await says(a.getByText("Tills shared by several shops"), "cash: the shared till has its own line");
  await says(a.getByText("E2E Court").first(), "cash: under the name Petpooja uses");
  await check(a, "cash-shared-till");

  // ---------- every bill, several days in one file: what was sold and how it was paid, then bought against needed ----------
  await visit(a, "sales/upload", "sales-upload");
  const BH = "restaurant_name,invoice_no,date,payment_type,status,area,customer_name,my_amount,total_tax,discount,total,item_name,category_name,item_quantity,item_total";
  const one = (n, at, pay, amt, item, cat, out = "E2E Court") => `${out},${n},${at},${pay},Success,,Some Body,${amt},0,0,${amt},${item},${cat},1,${amt}`;
  const bills = [BH, one(1, "2026-11-24 10:00:00", "Cash", 100, "E2E Shake", "Juice-JW"), one(2, "2026-11-25 01:00:00", "UPI", 200, "E2E Shake", "Juice-JW"), one(3, "2026-11-25 11:00:00", "CARD", 300, "E2E Cake", "Cakes"), one(1, "2026-11-25 12:00:00", "Cash", 50, "Roll", "X", "E2E Visitor")].join("\n");
  const sent = [];
  a.on("request", (r) => r.url().includes("import_petpooja_bills") && sent.push(r.postData()));
  await file.setInputFiles({ name: "bills.csv", mimeType: "text/csv", buffer: Buffer.from(bills) });
  await says(a.getByText("24 Nov – 25 Nov"), "bills: several days read from one file");
  await says(a.getByText("The file ends at midnight"), "bills: told that the last night is not complete");
  await a.getByLabel("E2E Court › Cakes").selectOption({ label: "Milkyway Avenue" });
  await check(a, "sales-upload-bills");
  await a.getByRole("button", { name: "Save sales for 24 Nov – 25 Nov" }).click();
  await says(a.getByText("24 Nov – 25 Nov: 2 shops saved"), "bills: every day saved");
  sent.length === 2 && !sent.join().includes("Some Body") ? ok("bills: sent day by day, without customer names") : bad(`bills: ${sent.length} requests, names sent: ${sent.join().includes("Some Body")}`);
  await visit(a, "board", "board");
  const jb = await a.evaluate(() => [...document.querySelectorAll("a[href^='#/shop/']")].find((x) => x.textContent.includes("Jalape") && x.textContent.includes("Avenue"))?.getAttribute("href"));
  if (!jb) bad("bought: no Jalapeño Bros Avenue on the dashboard");
  else {
    await visit(a, jb.replace("#/", ""), "shop-bought");
    await a.getByRole("radio", { name: "Dates" }).click();
    const ds = a.locator('input[type="date"]');
    await ds.nth(0).fill("2026-10-01"); await ds.nth(1).fill("2026-10-31");
    await says(a.getByText("Bought, against what the sales should have used"), "bought: old bills are shown without any count");
    await says(a.getByText("This is not slippage yet"), "bought: it says what it is not");
    await check(a, "shop-bought");
  }

  await browser.close();
  finish("office");
})().catch((e) => { console.error(e); process.exit(1); });
