const { chromium } = require('playwright');
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PW = process.env.SEED_ADMIN_PASSWORD;
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function session(email) {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`${email}: ${e.message}`));
    page.on('response', r => { if (r.status() >= 500) errors.push(`${email}: ${r.status()} ${r.url()}`); });
    await page.goto(BASE + '/login');
    await page.fill('#email', email); await page.fill('#password', PW);
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login')), page.click('button:has-text("Sign in")')]);
    return page;
  }
  const admin = await session('admin@pls.local');
  const pages = ['/', '/transactions', '/email', '/email/inbox', '/documents/quotations', '/documents/purchase-orders', '/documents/sales-orders', '/reconciliation', '/approvals', '/reports', '/masters/customers', '/masters/products', '/users', '/audit', '/settings', '/notifications'];
  for (const p of pages) {
    const r = await admin.goto(BASE + p);
    const h1 = await admin.locator('h1').first().textContent().catch(() => '?');
    console.log(r.status(), p, '-', h1);
  }
  await admin.goto(BASE + '/');
  await admin.screenshot({ path: (process.env.E2E_OUT ?? '.') + '/dashboard.png', fullPage: true });
  await admin.goto(BASE + '/transactions');
  await admin.click('text=PLS-TXN-2026-00001');
  await admin.waitForLoadState('networkidle');
  await admin.screenshot({ path: (process.env.E2E_OUT ?? '.') + '/txn1.png', fullPage: true });
  const v = await admin.locator('a:has-text("View / verify")').first().getAttribute('href');
  await admin.goto(BASE + v);
  await admin.screenshot({ path: (process.env.E2E_OUT ?? '.') + '/docview.png', fullPage: true });
  console.log('ERRORS', errors);
  await browser.close();
})();
