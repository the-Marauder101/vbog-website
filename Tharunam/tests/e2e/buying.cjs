// Buying, one login handing over to the next: the godown orders from a vendor and signs the delivery, Nawaz sends the note
// back and then approves it, the accountant is held without the paper bill, gets an approval, pays, and files the paper.
const { APP, chromium, ok, bad, session, makeBill, check, visit, signNote, says, finish } = require("./kit.cjs");

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  // milk at the usual price: the rise to 250 is what drive.cjs checks, at the same time
  const BILL = await makeBill(browser, "90202", 210);
  const [god, naw, acc] = await Promise.all([session(browser, "godown", "615380"), session(browser, "nawaz", "284617"), session(browser, "accounts", "530971")]);
  const [g, n, a] = [god, naw, acc].map((x) => x.page);
  for (const x of [g, n, a]) x.on("dialog", (d) => d.accept("Because the test says so"));
  await Promise.all([check(g, "godown-home"), check(n, "nawaz-home"), check(a, "accounts-home")]);
  await n.goto(`${APP}#/more`); await check(n, "nawaz-more");
  (await a.locator(".tile", { hasText: "Wastage" }).count()) === 0 && (await a.locator(".tile", { hasText: "Paper bills" }).count()) === 1 ? ok("accountant: sees only bills and payments") : bad("accountant: wrong tiles");
  (await n.locator(".tile", { hasText: "Dashboard" }).count()) === 1 && (await n.locator(".tile", { hasText: "Set-up" }).count()) === 1 ? ok("nawaz: has the admin screens") : bad("nawaz: admin screens missing");

  // ---------- godown: order from a vendor at known prices ----------
  await visit(g, "po/new", "godown-order-new");
  await g.locator("select").last().selectOption({ label: "Vethaa Foods" });
  await g.locator(".count li").first().waitFor({ timeout: 10000 });
  await g.locator(".count li input").first().fill("4");
  await check(g, "godown-order-lines");
  await g.getByRole("button", { name: "Make the order" }).click();
  await g.waitForURL(/#\/po\/[0-9a-f-]{36}/, { timeout: 10000 }).then(() => ok("order: made at the known price"), () => bad("order: not made"));
  await check(g, "godown-order");
  const poText = await g.locator('a[href*="wa.me"], a[href*="whatsapp"]').first().getAttribute("href").catch(() => "");
  /Order%20|Order\+/.test(poText ?? "") ? ok("order: WhatsApp message carries the order") : bad(`order: WhatsApp link is ${String(poText).slice(0, 80)}`);

  // ---------- the delivery against it, signed ----------
  await g.getByRole("button", { name: /It came/ }).click();
  await g.waitForURL(/#\/receive\/po\//);
  await check(g, "godown-receive-order");
  await g.locator('input[type="file"]').first().setInputFiles(BILL);
  await g.getByRole("button", { name: /Next: check what came/ }).click();
  await g.waitForURL(/#\/receive\/[0-9a-f-]{36}/, { timeout: 90000 });
  await g.locator(".lines > li").first().waitFor({ timeout: 15000 });
  (await g.getByRole("button", { name: "Confirm received" }).isDisabled()) ? ok("sign: cannot confirm without photo and signature") : bad("sign: confirm is open without a signature");
  await signNote(g, BILL);
  await g.locator(".done").waitFor({ timeout: 15000 });
  const note = (await g.locator(".done").innerText()).match(/note (\d+)/i)?.[1];
  note ? ok(`note: delivery note ${note} is signed`) : bad("note: no number shown");
  await g.getByRole("button", { name: "See the delivery note" }).click();
  await g.waitForURL(/#\/note\//); await check(g, "godown-note");
  const noteUrl = g.url();
  (await g.locator(".signature img").count()) === 1 && (await g.locator(".photos button").count()) >= 2 ? ok("note: shows the signature, the bill photo and the goods photo") : bad("note: signature or photos missing");

  // ---------- Nawaz sends it back, the godown signs again, Nawaz approves ----------
  await visit(n, "goods", "nawaz-goods");
  await n.locator(".card.link", { hasText: `Note ${note}` }).click();
  await n.waitForURL(/#\/note\//); await check(n, "nawaz-note");
  await n.getByRole("button", { name: "Send back" }).click();
  await n.getByLabel("What is wrong?").fill("Count the milk again");
  await check(n, "nawaz-note-send-back");
  await n.getByRole("dialog").getByRole("button", { name: "Send back" }).click();
  await says(n.getByText("Count the milk again"), "nawaz: sends the note back with a reason");
  await visit(g, "goods", "godown-goods-sent-back");
  await g.locator(".card.link", { hasText: "Sent back" }).first().click();
  await g.getByRole("button", { name: "Check again and sign" }).click();
  await g.waitForURL(/\/redo$/);
  await g.locator(".lines > li").nth(1).getByRole("radio").nth(1).click();       // the coffee came short after all
  await g.locator(".lines > li").nth(1).locator("input").first().fill("1");
  await check(g, "godown-redo");
  await signNote(g, BILL);
  await g.waitForURL(/#\/note\//, { timeout: 15000 });
  await says(g.getByText(/Signed again/), "note: signed again under the same number");
  (await g.locator("h1").innerText()).includes(note) ? ok("note: keeps its number") : bad("note: number changed");
  await visit(n, "goods", "nawaz-goods-again");
  await n.locator(".card.link", { hasText: `Note ${note}` }).click();
  await n.getByRole("button", { name: "Approve", exact: true }).click();
  await says(n.locator(".issue-meta").getByText("Approved"), "nawaz: approves the note");
  await check(n, "nawaz-note-approved");

  // ---------- the accountant: held without the paper bill, approved, paid ----------
  await visit(a, "money/dues", "accounts-dues");
  await a.locator(".rec.open", { hasText: "Vethaa" }).first().click();
  await a.waitForURL(/#\/ledger\//);
  await a.getByRole("button", { name: "Pay" }).click();
  const pay = a.getByRole("dialog");
  await pay.locator(".pay-bills li", { hasText: "90202" }).locator("input").check();
  await says(pay.getByText("This payment is held"), "pay: held without the paper bill");
  (await pay.locator(".flagchips", { hasText: "Paper bill not received" }).count()) > 0 ? ok("pay: says the paper bill is missing") : bad("pay: reason not shown");
  await check(a, "accounts-pay-held");
  await pay.getByRole("button", { name: "Ask for approval" }).click();
  await pay.waitFor({ state: "detached", timeout: 10000 }).then(() => ok("pay: asks for approval"), () => bad("pay: did not ask"));
  await visit(n, "money/approvals", "nawaz-approvals");
  await n.getByRole("button", { name: "Approve", exact: true }).first().click();
  await n.getByLabel(/Why/).fill("Vendor is waiting, paper follows");
  await n.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await says(n.getByText("Approved, not paid yet"), "nawaz: approves the held payment with a reason");
  await visit(a, "money/approvals", "accounts-approvals");
  await a.getByRole("button", { name: /Paid: enter it/ }).first().click();
  await a.getByLabel(/Reference/).fill("UTR-E2E");
  await a.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await a.getByRole("dialog").waitFor({ state: "detached", timeout: 10000 }).catch(() => bad("pay: the approved payment was not recorded"));
  await visit(a, "money/payments", "accounts-payments");
  await says(a.locator(".ledger li", { hasText: "UTR-E2E" }).getByText(/Authorised/), "ledger: the payment shows who allowed it and why");
  // the paper turns up
  await visit(a, "money/paper", "accounts-paper");
  const row = a.locator(".paper li", { hasText: "90202" });
  await row.locator("input").check();
  await check(a, "accounts-paper-ticked");
  await a.getByRole("button", { name: /Paper received/ }).click();
  await row.waitFor({ state: "detached", timeout: 10000 }).then(() => ok("paper: ticked off when it is in hand"), () => bad("paper: still listed as missing"));
  await a.getByRole("radio", { name: "Received", exact: true }).click();
  await says(row, "paper: moves to the received list");
  await visit(a, "money/files", "accounts-files");
  const dl = a.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await a.locator(".list li", { hasText: "Payments" }).getByRole("button").click();
  (await dl) ? ok("downloads: payments CSV") : bad("downloads: nothing came");

  await browser.close();
  finish("buying");
})().catch((e) => { console.error(e); process.exit(1); });
