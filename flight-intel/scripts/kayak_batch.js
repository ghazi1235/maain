// Kayak/Momondo batch searcher (real browser). Usage: node kayak_batch.js jobs.json [conc] [--force]
// job: {site:'kayak'|'momondo', path:'TUN-GRU/2026-12-06/2026-12-22', label}
// path supports Kayak syntax: multi-airport "TUN-GRU,GIG", flexible "2026-12-06-flexible-3days", one-way (omit return).
const { chromium } = require('playwright');
const fs = require('fs');
const db = require('./db');
const jobs = JSON.parse(fs.readFileSync(process.argv[2]));
const conc = +process.argv[3] || 2, force = process.argv.includes('--force');
const HOST = { kayak: 'www.kayak.com', momondo: 'www.momondo.com', kayakbr: 'www.kayak.com.br' };
const PATH = { kayak: 'flights', momondo: 'flight-search', kayakbr: 'flights' };

function parseCard(t) {
  const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
  const price = (() => { for (const l of lines) { const m = /^(?:\$|R\$|US\$)\s?([\d,.]+)$/.exec(l); if (m) return +m[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'); } return null; })();
  const times = lines.filter(l => /^\d{1,2}:\d{2}\s?(am|pm)?\s?[–-]\s?\d{1,2}:\d{2}/i.test(l));
  const stops = lines.filter(l => /^(nonstop|direct|\d+ stops?|\d+ parada|sem escalas)/i.test(l));
  const durs = lines.filter(l => /^\d+h \d+m$/.test(l));
  return { price, times, stops, durs, text: lines.join(' | ') };
}

(async () => {
  const b = await chromium.launch();
  const getS = db.prepare('SELECT id,status FROM searches WHERE provider=? AND kind=? AND origin=? AND dest=? AND dep=? AND ret=? AND pos=? AND currency=?');
  const queue = jobs.filter(j => { const r = getS.get(j.site, 'path', j.path + (j.extra || ''), '', '', '', j.site, ''); return force || !r || r.status !== 'ok'; });
  console.error(`jobs ${jobs.length}, to run ${queue.length}`);
  let done = 0;
  async function worker() {
    const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1100 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
    const p = await ctx.newPage();
    while (queue.length) {
      const j = queue.shift();
      const url = `https://${HOST[j.site]}/${PATH[j.site]}/${j.path}?sort=price_a` + (j.extra || '');
      let status = 'ok', err = null, cards = [], summary = '';
      try {
        await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        // wait for the progress to finish (up to ~60s)
        for (let i = 0; i < 20; i++) {
          await p.waitForTimeout(3000);
          const body = await p.innerText('body').catch(() => '');
          if (!/\d+% complete/.test(body) && /Cheapest|Mais barato/.test(body)) break;
        }
        const body = await p.innerText('body');
        if (/captcha|are you a robot|unusual traffic|bot/i.test(body.slice(0, 600))) throw new Error('bot-check');
        const m = /Cheapest\s*\n?\s*(\$[\d,]+)/.exec(body); summary = m ? m[1] : '';
        cards = await p.$$eval('[data-resultid], .Fxw9-result-item-container', els => els.map(e => e.innerText).filter(t => t && t.length > 40));
        cards = cards.map(parseCard).filter(c => c.price);
        if (!cards.length) status = 'empty';
        const ts0 = new Date().toISOString().slice(0, 19).split(':').join('').split('-').join('');
        if (j.shot) await p.screenshot({ path: `screenshots/${j.site}_${j.label || 'x'}_${ts0}.png` });
      } catch (e) { status = 'error'; err = String(e.message).slice(0, 200); }
      const ts = new Date().toISOString();
      db.prepare('DELETE FROM offers WHERE provider=? AND raw LIKE ?').run(j.site, `${j.path}${j.extra || ''} ::%`);
      db.prepare('INSERT OR REPLACE INTO searches (provider,kind,origin,dest,dep,ret,pos,currency,url,status,n_results,error,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(j.site, 'path', j.path + (j.extra || ''), '', '', '', j.site, '', url, status, cards.length, err, ts);
      const ins = db.prepare('INSERT INTO offers (search_id,provider,kind,origin,dest,dep,ret,price,currency,airlines,stops,dep_time,arr_time,arr_date,duration,duration_min,layovers,flags,raw,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      const [o, d1, d2] = j.path.split('/');
      for (const c of cards) ins.run(0, j.site, d2 ? 'rt' : 'ow', o.split('-')[0], o.split('-')[1], d1, d2 || '', c.price, j.site === 'kayakbr' ? 'BRL' : 'USD', '', -1, c.times.join(' ; '), '', '', c.durs.join(' ; '), 0, c.stops.join(' ; '), '', `${j.path}${j.extra || ''} :: ${c.text}`, ts);
      const min = cards.length ? Math.min(...cards.map(c => c.price)) : '-';
      console.log(`${++done}\t${j.site}\t${j.path}\t${status}\t${cards.length}\tmin ${min}\tsummary ${summary}\t${err || ''}`);
    }
    await ctx.close();
  }
  await Promise.all(Array.from({ length: conc }, worker));
  await b.close();
})();
