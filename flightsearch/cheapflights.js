// Cheapflights (Kayak network) provider: drives the public results page with Playwright and
// reads the page's own poll responses. Usage: node cheapflights.js '[{"o":"TUN","d":"SAO","out":"2026-12-12","ret":"2026-12-26"}]'
const { chromium } = require('playwright');
const BASE = 'https://www.cheapflights.com';
const WAIT_MS = +(process.env.CF_WAIT_MS || 40000);

function parse(d, q) {
  const out = [];
  for (const r of d.results || []) {
    if (r.type !== 'core' || !r.bookingOptions?.length) continue;
    const legs = r.legs.map(l => l.segments.map(s => {
      const g = d.segments[s.id] || {};
      return { o: g.origin, d: g.destination, al: g.airline, fn: g.flightNumber, dep: g.departure, arr: g.arrival };
    }));
    const sellers = r.bookingOptions.map(b => ({ seller: b.providerCode, price: b.displayPrice?.price, cur: b.displayPrice?.currency,
      url: b.bookingUrl?.url ? (b.bookingUrl.urlType === 'relative' ? BASE + b.bookingUrl.url : b.bookingUrl.url) : '' }))
      .filter(s => s.price != null).sort((a, b) => a.price - b.price);
    if (!sellers.length) continue;
    out.push({ q, legs, sellers, hacker: !!r.hasHackerFares, share: r.shareableUrl ? BASE + r.shareableUrl : '' });
  }
  return out;
}

(async () => {
  const qs = JSON.parse(process.argv[2]);
  const b = await chromium.launch();
  const runs = qs.map(async q => {
    const ctx = await b.newContext({ locale: 'en-US', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' });
    const p = await ctx.newPage();
    let best = null, done;
    const finished = new Promise(r => (done = r));
    p.on('response', async r => {
      if (!r.url().includes('/flights/poll')) return;
      try {
        const d = await r.json();
        if ((d.results || []).length >= (best?.results?.length || 0)) best = d;
        if (d.status === 'complete') done();
      } catch (e) {}
    });
    const url = `${BASE}/flight-search/${q.o}-${q.d}/${q.out}${q.ret ? '/' + q.ret : ''}?sort=price_a`;
    try {
      await p.goto(url, { timeout: 30000 });
      await Promise.race([finished, p.waitForTimeout(WAIT_MS)]);
    } catch (e) { return { q, url, error: String(e).slice(0, 200), results: [] }; }
    await ctx.close();
    return { q, url, status: best?.status || 'no data', results: best ? parse(best, q) : [] };
  });
  console.log(JSON.stringify(await Promise.all(runs)));
  await b.close();
})();
