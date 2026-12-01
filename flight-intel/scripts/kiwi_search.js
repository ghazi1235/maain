// Kiwi.com search via its public results page (real browser); captures the itinerary JSON the page loads.
// Usage: node kiwi_search.js <destSlug e.g. brazil> <depRange 2026-12-04_2026-12-09> <retRange 2026-12-19_2026-12-29> [currency] [tag]
const { chromium } = require('playwright');
const fs = require('fs');
const db = require('./db');
const [dest, depR, retR, cur = 'tnd', tag = 'kiwi'] = process.argv.slice(2);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1100 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const payloads = [];
  p.on('response', async r => {
    const u = r.url();
    if (u.includes('graphql') && r.request().method() === 'POST') {
      try { const j = await r.json(); payloads.push({ u, j }); } catch {}
    }
  });
  const url = `https://www.kiwi.com/en/search/results/tunis-tunisia/${dest}/${depR}/${retR}?currency=${cur}&sortBy=price&adults=1`;
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForTimeout(6000); await p.click("button:has-text(\"Accept\")", { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(25000);
  const ts = new Date().toISOString();
  const stamp = ts.slice(0, 19).split(':').join('').split('-').join('');
  await p.screenshot({ path: `screenshots/kiwi_${tag}_${stamp}.png` });
  fs.writeFileSync(`data/kiwi_raw_${tag}.json`, JSON.stringify(payloads));
  // pull itineraries
  const its = [];
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (o.__typename && /Itinerary(Return|OneWay|MultiCity)/.test(o.__typename) && o.price) its.push(o);
    else for (const k in o) walk(o[k]);
  };
  payloads.forEach(x => walk(x.j));
  console.log('payloads', payloads.length, 'itineraries', its.length, 'url', url);
  const rows = its.map(it => {
    const legs = [it.outbound || it.sector, it.inbound].filter(Boolean);
    const segs = legs.map(l => (l.sectorSegments || []).map(s => s.segment).map(s => ({
      from: s.source?.station?.code, to: s.destination?.station?.code,
      dep: s.source?.localTime, arr: s.destination?.localTime,
      fn: (s.carrier?.code || '') + (s.code || ''), carrier: s.carrier?.name,
    })));
    return { id: it.id, price: +it.price?.amount, priceEur: +it.priceEur?.amount, bookingToken: it.bookingOptions?.edges?.[0]?.node?.token ? 'yes' : '', provider: it.provider?.name, segs };
  }).filter(r => r.price).sort((a, b) => a.price - b.price);
  fs.writeFileSync(`data/kiwi_${tag}.json`, JSON.stringify(rows, null, 1));
  const ins = db.prepare('INSERT INTO offers (search_id,provider,kind,origin,dest,dep,ret,price,currency,airlines,stops,dep_time,arr_time,arr_date,duration,duration_min,layovers,flags,raw,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const r of rows) {
    const out = r.segs[0] || [], inn = r.segs[1] || [];
    const route = r.segs.map(l => l.map(s => `${s.fn} ${s.from}-${s.to} ${s.dep}`).join(' / ')).join(' || ');
    ins.run(0, 'kiwi', 'rt', 'TUN', out.length ? out[out.length - 1].to : '', out[0]?.dep || '', inn[0]?.dep || '', r.price, cur.toUpperCase(),
      [...new Set(r.segs.flat().map(s => s.carrier))].join(', '), out.length - 1, out[0]?.dep || '', out.length ? out[out.length - 1].arr : '', '', '', 0,
      out.slice(0, -1).map(s => s.to).join(','), 'kiwi', route, ts);
  }
  rows.slice(0, 15).forEach(r => console.log(r.price, r.priceEur, '|', r.segs.map(l => l.map(s => `${s.fn} ${s.from}-${s.to} ${s.dep}`).join(' / ')).join(' || ')));
  if (!its.length) console.log((await p.innerText('body')).slice(0, 1500));
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
