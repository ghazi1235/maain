const { chromium } = require('playwright');
(async () => {
  const [q, shot] = [process.argv[2], process.argv[3]];
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1000 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const url = 'https://www.google.com/travel/flights?hl=en&curr=TND&gl=TN&q=' + encodeURIComponent(q);
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try { await p.click('button:has-text("Accept all")', { timeout: 4000 }); } catch {}
  await p.waitForSelector('li div[aria-label*="Tunisian dinars"], li div[aria-label*="TND"]', { timeout: 45000 }).catch(()=>{});
  await p.waitForTimeout(3000);
  const labels = await p.$$eval('li div[aria-label]', els => els.map(e => e.getAttribute('aria-label')).filter(t => /dinar|TND/.test(t)));
  console.log(p.url()); console.log(JSON.stringify(labels.slice(0, 15), null, 1));
  if (shot) await p.screenshot({ path: shot, fullPage: false });
  await b.close();
})();
