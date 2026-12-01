// Open a Kayak search, select the cheapest card matching a regex, read booking options + flight numbers,
// then follow the cheapest provider deal and record where it lands. Never enters payment.
// Usage: node kayak_select.js "TUN-GRU/2026-12-05/2026-12-24" "cardRegex" tag
const { chromium } = require('playwright');
const fs = require('fs');
const db = require('./db');
const [path, re, tag] = process.argv.slice(2);
const stamp = () => new Date().toISOString().slice(0, 19).split(':').join('').split('-').join('');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1200 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const failed = {};
  ctx.on('requestfailed', r => { try { const h = new URL(r.url()).host; failed[h] = (failed[h] || 0) + 1; } catch {} });
  const url = `https://www.kayak.com/flights/${path}?sort=price_a` + (process.env.EXTRA || "");
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 20; i++) { await p.waitForTimeout(3000); const t = await p.innerText('body').catch(() => ''); if (!/\d+% complete/.test(t) && /Cheapest/.test(t)) break; }
  const cards = p.locator('.Fxw9-result-item-container');
  const texts = await cards.allInnerTexts();
  const r = new RegExp(re, 's');
  let best = -1, bp = 1e9;
  texts.forEach((t, i) => { if (/\bAd\b/.test(t)) return; const m = /\$([\d,]+)/.exec(t); const pr = m ? +m[1].split(',').join('') : 1e9; if (r.test(t) && pr < bp) { bp = pr; best = i; } });
  if (best < 0) throw new Error('no card matched ' + re);
  const card = cards.nth(best);
  console.log('CARD', texts[best].replace(/\n/g, ' | '));
  // open details (click on card body, not the Select button)
  await card.locator('text=/layover/').first().click().catch(() => card.click());
  await p.waitForTimeout(5000);
  const detail = await card.innerText();
  const fn = [...new Set([...detail.matchAll(/\b(Lufthansa|ITA Airways|Air France|KLM|Royal Air Maroc|Turkish Airlines|TAP Air Portugal|Iberia|Tunisair|LATAM|Air Europa|Swiss|Qatar Airways|Emirates|Ethiopian|EgyptAir|Austrian)\s+(\d{2,4})\b/g)].map(m => m[1] + ' ' + m[2]))];
  console.log('FN', fn.join(', '));
  // booking options inside the card (provider list)
  const providers = [...detail.matchAll(/\n([A-Za-z0-9 .'&-]{2,40})\n\$([\d,]+)\n/g)].map(m => ({ provider: m[1].trim(), price: +m[2].split(',').join('') }));
  console.log('PROVIDERS', JSON.stringify(providers));
  const shot1 = `screenshots/kayak_${tag}_detail_${stamp()}.png`;
  await card.screenshot({ path: shot1 }).catch(() => p.screenshot({ path: shot1 }));
  // follow the cheapest deal
  let landing = null, landShot = null, landText = '';
  const btn = card.locator('a:has-text("View Deal"), a:has-text("Select"), button:has-text("View Deal"), button:has-text("Select")').first();
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null), btn.click().catch(e => console.log('click err', e.message))]);
  let lp = popup || p;
  let dealsText = '';
  if (!popup) {
    // "N deals from $X" dialog: read sellers, then open the cheapest
    await p.waitForTimeout(6000);
    const dlg = p.locator('[role=dialog]').last();
    if (process.env.FARE_DETAILS) {
      const fd = dlg.getByText('Show fare details').first();
      await fd.click().catch(e => console.log('fd err', e.message.slice(0, 80)));
      await p.waitForTimeout(4000);
      // scroll fare carousel to reveal all fares
      for (let i = 0; i < 3; i++) { await dlg.locator('button[aria-label*="Next"], button[aria-label*="next"]').first().click().catch(() => {}); await p.waitForTimeout(800); }
    }
    if (process.env.FARE_NAME) {
      const fn2 = dlg.getByText(process.env.FARE_NAME, { exact: true }).first();
      await fn2.scrollIntoViewIfNeeded().catch(() => {});
      await fn2.click({ force: true }).catch(e => console.log('fare click err', e.message.slice(0, 80)));
      await p.waitForTimeout(8000);
    }
    dealsText = await dlg.innerText().catch(() => '');
    console.log('DEALS', dealsText.replace(/\n/g, ' | ').slice(0, 2500));
    const dshot = `screenshots/kayak_${tag}_deals_${stamp()}.png`;
    await p.screenshot({ path: dshot });
    const vd = process.env.DEAL_TEXT ? dlg.locator(`text="${process.env.DEAL_TEXT}" >> visible=true`).first() : dlg.locator('a:has-text("Book"), button:has-text("Book"), [role=link]:has-text("Book")').nth(process.env.DEAL_IDX ? +process.env.DEAL_IDX : 1);
    const [pop2] = await Promise.all([ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null), vd.click().catch(e => console.log('deal click err', e.message))]);
    lp = pop2 || p;
  }
  await lp.waitForTimeout(+(process.env.LAND_WAIT || 25000));
  landing = lp.url();
  landText = (await lp.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 2500);
  landShot = `screenshots/kayak_${tag}_landing_${stamp()}.png`;
  await lp.screenshot({ path: landShot, fullPage: false }).catch(() => {});
  const ts = new Date().toISOString();
  const out = { tag, search_url: url, card: texts[best], price_usd: bp, detail, flight_numbers: fn, providers, dealsText, landing, landText, failed, shots: [shot1, landShot], ts };
  fs.writeFileSync(`data/kselect_${tag}.json`, JSON.stringify(out, null, 1));
  db.prepare('INSERT INTO verifications (candidate,provider,stage,price,currency,itinerary,flight_numbers,baggage,fees,url,screenshot,status,notes,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(tag, 'kayak', 'live-selection', bp, 'USD', texts[best].replace(/\n/g, ' | '), fn.join(', '), '', '', landing || url, [shot1, landShot].join(';'), 'selected', 'landing: ' + landText.slice(0, 300), ts);
  console.log('LANDING', landing); console.log(landText.slice(0, 1500)); console.log('FAILED', JSON.stringify(failed));
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
