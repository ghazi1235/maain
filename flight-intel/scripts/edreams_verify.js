// Open an eDreams deep link (from Kayak), read the chosen deal's prices (member vs standard),
// click Select/Continue to the next booking step, capture the price summary. Stops before entering any personal data.
// Usage: node edreams_verify.js <tag>   (reads data/kselect_<tag>.json for landing URL)
const { chromium } = require('playwright');
const fs = require('fs');
const db = require('./db');
const tag = process.argv[2];
const sel = JSON.parse(fs.readFileSync(`data/kselect_${tag}.json`));
const stamp = () => new Date().toISOString().slice(0, 19).split(':').join('').split('-').join('');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1300 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const failed = {}; ctx.on('requestfailed', r => { try { const h = new URL(r.url()).host; failed[h] = (failed[h] || 0) + 1; } catch {} });
  await p.goto(sel.landing, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForTimeout(20000);
  await p.click('button:has-text("Accept"), button:has-text("Agree")', { timeout: 4000 }).catch(() => {});
  const chosen = p.locator('text=This is the deal you chose').first();
  let card = chosen.locator('xpath=ancestor::*[contains(., "RETURN")][1]');
  let cardText = await card.innerText().catch(() => '');
  if (!cardText) cardText = (await p.innerText('body')).split('This is the deal you chose')[1]?.slice(0, 1500) || '';
  console.log('CHOSEN', cardText.replace(/\s+/g, ' ').slice(0, 1500));
  const s1 = `screenshots/edreams_${tag}_results_${stamp()}.png`;
  await p.screenshot({ path: s1 });
  // click Select inside chosen card
  const cands = await p.$$eval('button, a, [role=button]', els => els.map((e, i) => [i, (e.innerText || '').trim().slice(0, 40)]).filter(x => /select|continue|book|view/i.test(x[1])));
  console.log('BUTTONS', JSON.stringify(cands.slice(0, 15)));
  // click the price block of the chosen deal (first itinerary card)
  const priceEls = p.getByText('Non-discounted Price', { exact: true });
  const n = await priceEls.count(); let clicked = false;
  for (let i = 0; i < n && !clicked; i++) { const el = priceEls.nth(i); if (await el.isVisible()) { const bb = await el.boundingBox(); await p.mouse.click(bb.x + 150, bb.y + 20); clicked = true; } }
  console.log('clicked non-member price box:', clicked);
  await p.waitForTimeout(4000);
  const sb = p.locator('button:has-text("Select"), button:has-text("Continue"), a:has-text("Select")').first();
  if (await sb.count()) await sb.click({ timeout: 10000 }).catch(e => console.log('select err', e.message.slice(0, 100)));
  for (let i = 0; i < 20; i++) { await p.waitForTimeout(4000); const t = await p.innerText('body').catch(() => ''); if (/Passenger|Traveler|Total|Contact/i.test(t)) break; }
  await p.waitForTimeout(5000);
  console.log('FAILED', JSON.stringify(failed));
  const t2 = (await p.innerText('body')).replace(/\s+/g, ' ');
  const s2 = `screenshots/edreams_${tag}_step2_${stamp()}.png`;
  await p.screenshot({ path: s2, fullPage: true });
  console.log('STEP2 URL', p.url());
  console.log('STEP2', t2.slice(0, 3500));
  // step 3: continue to bags & extras (no personal data entered), read totals, then stop
  let t3 = '', s3 = null, url3 = null;
  const cont = p.getByText('Continue to bags and extras', { exact: false });
  const basic = p.getByText('Basic', { exact: true });
  for (let i = 0; i < await basic.count(); i++) { if (await basic.nth(i).isVisible()) { await basic.nth(i).click().catch(() => {}); console.log('clicked Basic'); break; } }
  await p.waitForTimeout(3000);
  if (await cont.count()) {
    for (let i = 0; i < await cont.count(); i++) { if (await cont.nth(i).isVisible()) { await cont.nth(i).click().catch(() => {}); break; } }
    await p.waitForTimeout(15000);
    t3 = (await p.innerText('body')).replace(/\s+/g, ' ');
    url3 = p.url(); s3 = `screenshots/edreams_${tag}_step3_${stamp()}.png`;
    await p.screenshot({ path: s3, fullPage: true });
    console.log('STEP3 URL', url3); console.log('STEP3', t3.slice(0, 3000));
  }
  const ts = new Date().toISOString();
  fs.writeFileSync(`data/edreams_${tag}.json`, JSON.stringify({ tag, landing: sel.landing, chosen: cardText, step2_url: p.url(), step2: t2.slice(0, 8000), step3_url: url3, step3: t3.slice(0, 8000), shots: [s1, s2, s3], ts }, null, 1));
  db.prepare('INSERT INTO verifications (candidate,provider,stage,price,currency,itinerary,flight_numbers,baggage,fees,url,screenshot,status,notes,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(tag, 'edreams', 'booking-step2', null, 'USD', sel.card.replace(/\n/g, ' | '), sel.flight_numbers.join(', '), '', '', p.url(), [s1, s2].join(';'), 'reached', 'chosen: ' + cardText.replace(/\s+/g, ' ').slice(0, 400), ts);
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
