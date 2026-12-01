// Open a URL, wait, save full text + full-page screenshot. Usage: node page_text.js URL tag [waitMs]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const [url, tag, w] = process.argv.slice(2); const b = await chromium.launch();
  const p = await (await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1300 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })).newPage();
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await p.waitForTimeout(+w || 35000);
  const t = (await p.innerText('body')).replace(/\s+/g, ' '); const st = new Date().toISOString();
  const shot = `screenshots/${tag}_${st.slice(0, 19).split(':').join('').split('-').join('')}.png`;
  await p.screenshot({ path: shot, fullPage: true });
  fs.writeFileSync(`data/page_${tag}.json`, JSON.stringify({ url, final: p.url(), text: t, shot, ts: st }, null, 1));
  console.log(p.url()); console.log(shot); console.log(t.length); await b.close(); })();
