// Open a Gotogate selectionKey link, click "View trip" on the selected trip, capture next page (no personal data entered).
const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const [url, tag] = process.argv.slice(2); const b = await chromium.launch();
  const p = await (await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1300 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })).newPage();
  const stamp = () => new Date().toISOString().slice(0, 19).split(':').join('').split('-').join('');
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await p.waitForTimeout(30000);
  await p.click('button:has-text("Accept"), button:has-text("Accept all")', { timeout: 4000 }).catch(() => {});
  const s1 = `screenshots/gotogate_${tag}_results_${stamp()}.png`; await p.screenshot({ path: s1 });
  const vt = p.getByText('View trip', { exact: true }).first(); await vt.click({ timeout: 15000 }).catch(e => console.log('viewtrip err', e.message.slice(0, 80)));
  await p.waitForTimeout(8000);
  // a details drawer may open with a Select/Continue button
  for (const t of ['Select', 'Continue', 'Book']) { const btn = p.getByRole('button', { name: t, exact: true }).first(); if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click().catch(() => {}); console.log('clicked', t); await p.waitForTimeout(25000); break; } }
  const t = (await p.innerText('body')).replace(/\s+/g, ' '); const s2 = `screenshots/gotogate_${tag}_step2_${stamp()}.png`; await p.screenshot({ path: s2, fullPage: true });
  fs.writeFileSync(`data/gotogate_${tag}.json`, JSON.stringify({ url, step2_url: p.url(), text: t, shots: [s1, s2], ts: new Date().toISOString() }, null, 1));
  console.log('URL2', p.url()); console.log(t.slice(0, 3500)); await b.close(); })();
