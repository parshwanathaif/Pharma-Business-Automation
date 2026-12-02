const { chromium } = require('playwright');
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000', PW = 'ChangeMe!2026';
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function session(email) {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    const page = await ctx.newPage();
    page.on('response', r => { if (r.status() >= 500) errors.push(`${email}: ${r.status()} ${r.url()}`); });
    await page.goto(BASE + '/login');
    await page.fill('#email', email); await page.fill('#password', PW);
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login')), page.click('button:has-text("Sign in")')]);
    return page;
  }
  const msg = async (p) => { await p.waitForTimeout(1500); return (await p.locator('.bg-red-50, .bg-emerald-50').allTextContents()).map(s => s.trim()).filter(Boolean).slice(-1)[0]; };
  // viewer is denied admin pages and actions
  const viewer = await session('viewer@pls.local');
  await viewer.goto(BASE + '/users'); console.log('viewer /users ->', new URL(viewer.url()).pathname);
  const r = await viewer.request.get(BASE + '/api/reports/x/pdf'); console.log('viewer report nonexistent ->', r.status());

  const admin = await session('admin@pls.local');
  await admin.goto(BASE + '/transactions?q=00002'); await Promise.all([admin.waitForURL(/transactions\/c/), admin.click('a:has-text("PLS-TXN-2026-00002")')]);
  const txnUrl = admin.url(); console.log('txn2', txnUrl);

  const v2 = await session('verifier2@pls.local');
  await v2.goto(txnUrl);
  await v2.check('input[name=attest]'); await v2.click('button:has-text("Approve")');
  console.log('V2 approve first ->', await msg(v2));

  const v1 = await session('verifier1@pls.local');
  await v1.goto(txnUrl);
  await v1.check('input[name=attest]'); await v1.click('button:has-text("Approve")');
  console.log('V1 approve w/ open discrepancies ->', await msg(v1));
  // resolve the open discrepancies as verifier 1
  await v1.goto(txnUrl);
  let n = await v1.locator('summary:has-text("Resolve…")').count(); console.log('open to resolve', n);
  while ((await v1.locator('summary:has-text("Resolve…")').count()) > 0) {
    const s = v1.locator('summary:has-text("Resolve…")').first(); await s.click();
    const form = s.locator('xpath=..').locator('form');
    await form.locator('textarea[name=note]').fill('Metformin HCl = Metformin Hydrochloride (same CAS 1115-70-4); 0.5 MT = 500 KG verified');
    await form.locator('button:has-text("Record")').click(); await v1.waitForTimeout(1500); await v1.reload();
  }
  await v1.check('input[name=attest]'); await v1.click('button:has-text("Approve")');
  console.log('V1 approve ->', await msg(v1));
  await v2.reload(); await v2.check('input[name=attest]'); await v2.click('button:has-text("Approve")');
  console.log('V2 approve ->', await msg(v2));
  const v3 = await session('verifier3@pls.local');
  await v3.goto(txnUrl); await v3.check('input[name=attest]'); await v3.click('button:has-text("Approve")');
  console.log('V3 approve ->', await msg(v3));
  await v3.reload();
  console.log('status ->', await v3.locator('h1 + div span').first().textContent());
  await v3.screenshot({ path: (process.env.E2E_OUT ?? '.') + '/final.png', fullPage: false });
  // reports
  for (const f of ['pdf', 'xlsx']) { const res = await admin.request.get(txnUrl.replace('/transactions/', '/api/reports/') + '/' + f); const b = await res.body(); console.log(f, res.status(), b.length, b.slice(0, 4).toString()); require('fs').writeFileSync((process.env.E2E_OUT ?? '.') + '/report.' + f, b); }
  // employee corrects the SO -> approvals invalidated
  const emp = await session('employee@pls.local');
  await emp.goto(txnUrl);
  const soLink = await emp.locator('section:has(h3:has-text("4. Sales Order")) a:has-text("View / verify")').first().getAttribute('href');
  await emp.goto(BASE + soLink);
  const row = emp.locator('tr:has(td:text-is("Payment terms"))');
  await row.locator('summary:has-text("Correct…")').click();
  await row.locator('input[name=text]').fill('45 days credit from invoice date');
  await row.locator('input[name=note]').fill('SO typo corrected');
  await row.locator('button:has-text("Save correction")').click();
  console.log('correction ->', await msg(emp));
  await emp.goto(txnUrl);
  console.log('after change status ->', await emp.locator('h1 + div span').first().textContent());
  console.log('stale banner ->', await emp.locator('text=Reconciliation is out of date').count());
  await emp.click('button:has-text("Re-run reconciliation")'); console.log('rerun ->', await msg(emp));
  await emp.reload();
  const pay = emp.locator('tr:has(td:has-text("Payment terms"))').first();
  console.log('matrix payment row ->', (await pay.textContent()).replace(/\s+/g, ' ').slice(0, 200));
  console.log('ERRORS', errors);
  await browser.close();
})();
