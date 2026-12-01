// Select an itinerary on Google Flights and reach the "Booking options" page.
// Usage: node gf_select.js ORIG DEST DEP RET|- "outboundRegex" "returnRegex" tag
const { chromium } = require('playwright');
const fs = require('fs');
const [O, D, DEP, RET, obRe, rtRe, tag] = process.argv.slice(2);
const CUR = process.env.CUR || 'TND', GL = process.env.GL || 'TN';
const isRT = RET && RET !== '-';

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1100 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const q = `Flights from ${O} to ${D} on ${DEP}` + (isRT ? ` through ${RET} round trip` : ' one way') + ' economy';
  await p.goto(`https://www.google.com/travel/flights?hl=en&curr=${CUR}&gl=${GL}&q=` + encodeURIComponent(q), { waitUntil: 'domcontentloaded' });

  const pick = async (re, step) => {
    await p.waitForSelector('li div[aria-label^="From "]', { timeout: 45000 });
    await p.waitForTimeout(2500);
    const more = p.locator('button:has-text("more flights")');
    if (await more.count()) { await more.first().click().catch(() => {}); await p.waitForTimeout(2500); }
    const items = await p.$$eval('li div[aria-label^="From "]', els => els.map(e => e.getAttribute('aria-label')));
    const r = new RegExp(re || '.', 'i');
    let best = -1, bp = 1e9;
    items.forEach((t, i) => {
      const m = /From ([\d,]+)/.exec(t);
      const pr = m ? +m[1].split(',').join('') : 1e9;
      if (r.test(t) && pr < bp) { bp = pr; best = i; }
    });
    if (best < 0) throw new Error(step + ': no match for ' + re);
    console.log(`[${step}] ${items[best]}`);
    await p.locator('li div[aria-label^="From "]').nth(best).click();
    await p.waitForTimeout(4000);
  };

  await pick(obRe, 'outbound');
  if (isRT) await pick(rtRe, 'return');
  await p.waitForSelector('text=Booking options', { timeout: 45000 });
  await p.waitForTimeout(4000);
  for (const btn of await p.$$('button[aria-label*="flight details"]')) await btn.click().catch(() => {});
  await p.waitForTimeout(1500);

  const body = await p.innerText('body');
  const seg = body.split('Booking options').slice(1).join('Booking options') || body;
  const ts = new Date().toISOString();
  const stamp = ts.slice(0, 19).split(':').join('').split('-').join('');
  const shot = `screenshots/gf_${tag}_${stamp}.png`;
  await p.screenshot({ path: shot, fullPage: true });
  const fnRe = /\b(AZ|LH|AF|KL|TK|AT|TP|UX|IB|LA|G3|AD|QR|EK|ET|MS|LX|BA|TU|BJ|UA|AA|DL|AC|OS|SN|EW|VY|HV|TO|LG|EN|CL)\s?(\d{2,4})\b/g;
  const fn = [...new Set([...body.matchAll(fnRe)].map(m => m[1] + ' ' + m[2]))];
  const out = { tag, O, D, DEP, RET, url: p.url(), flight_numbers: fn, booking_text: seg.slice(0, 3000), shot, ts };
  fs.writeFileSync(`data/select_${tag}.json`, JSON.stringify(out, null, 1));
  console.log('URL', out.url);
  console.log('FN', fn.join(', '));
  console.log(seg.slice(0, 2000));
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
