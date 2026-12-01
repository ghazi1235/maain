// Google Flights batch searcher. Usage: node gf_batch.js jobs.json [concurrency] [--force]
// jobs: [{origin,dest,dep,ret?}]  (ret omitted => one-way). Results cached in SQLite (skips done searches unless --force).
const { chromium } = require('playwright');
const fs = require('fs'); const db = require('./db');
const CUR = process.env.CUR || 'TND', GL = process.env.GL || 'TN';
const jobs = JSON.parse(fs.readFileSync(process.argv[2]));
const conc = +process.argv[3] || 4, force = process.argv.includes('--force');
const toMin = s => { const h = /(\d+) hr/.exec(s), m = /(\d+) min/.exec(s); return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0); };
function parse(l) {
  const o = { raw: l };
  let m = /From ([\d,]+) [^.]*?(round trip total|one way)?\./.exec(l); o.price = m ? +m[1].replace(/,/g, '') : null;
  m = /(Nonstop|(\d+) stops?) flight with (.+?)\. Leaves (.+?) at (.+?) on (.+?) and arrives at (.+?) at (.+?) on (.+?)\. Total duration (.+?)\./.exec(l);
  if (m) Object.assign(o, { stops: m[1] === 'Nonstop' ? 0 : +m[2], airlines: m[3], dep_time: m[5] + ' ' + m[6], arr_time: m[8], arr_date: m[9], duration: m[10], duration_min: toMin(m[10]) });
  o.layovers = [...l.matchAll(/Layover \(\d+ of \d+\) is an? (.+?) (?:overnight )?layover at (.+?)(?:\.|$)/g)].map(x => x[1] + ' @ ' + x[2]).join(' | ');
  const f = []; if (/[Ss]elf transfer|[Ss]eparate tickets/.test(l)) f.push('separate'); if (/[Cc]hange of airport|[Cc]hange airports|different airport/.test(l)) f.push('airportchange'); if (/[Oo]vernight/.test(l)) f.push('overnight'); if (/Business|First Class|Premium/.test(l)) f.push('notEconomy');
  o.flags = f.join(','); return o;
}
(async () => {
  const b = await chromium.launch();
  const getS = db.prepare('SELECT id,status FROM searches WHERE provider=? AND kind=? AND origin=? AND dest=? AND dep=? AND ret=? AND pos=? AND currency=?');
  const queue = jobs.filter(j => { const r = getS.get('google', j.ret ? 'rt' : 'ow', j.origin, j.dest, j.dep, j.ret || '', GL, CUR); return force || !r || r.status !== 'ok'; });
  console.error(`jobs ${jobs.length}, to run ${queue.length}`);
  let done = 0;
  async function worker() {
    const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 1000 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
    const p = await ctx.newPage();
    while (queue.length) {
      const j = queue.shift(); const kind = j.ret ? 'rt' : 'ow';
      const q = `Flights from ${j.origin} to ${j.dest} on ${j.dep}` + (j.ret ? ` through ${j.ret} round trip` : ' one way') + ' economy';
      const url = `https://www.google.com/travel/flights?hl=en&curr=${CUR}&gl=${GL}&q=` + encodeURIComponent(q);
      let status = 'ok', err = null, offers = [];
      try {
        await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await p.waitForSelector('li div[aria-label^="From "]', { timeout: 40000 });
        await p.waitForTimeout(2500);
        const labels = await p.$$eval('li div[aria-label^="From "]', els => [...new Set(els.map(e => e.getAttribute('aria-label')))]);
        offers = labels.map(parse).filter(o => o.price);
        if (!offers.length) status = 'empty';
      } catch (e) {
        const txt = await p.textContent('body').catch(() => '');
        if (/No results|no flights/i.test(txt || '')) status = 'empty'; else { status = 'error'; err = String(e.message).slice(0, 200); }
      }
      const ts = new Date().toISOString();
      db.prepare('DELETE FROM offers WHERE search_id IN (SELECT id FROM searches WHERE provider=? AND kind=? AND origin=? AND dest=? AND dep=? AND ret=? AND pos=? AND currency=?)').run('google', kind, j.origin, j.dest, j.dep, j.ret || '', GL, CUR);
      db.prepare('INSERT OR REPLACE INTO searches (provider,kind,origin,dest,dep,ret,pos,currency,url,status,n_results,error,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run('google', kind, j.origin, j.dest, j.dep, j.ret || '', GL, CUR, url, status, offers.length, err, ts);
      const sid = getS.get('google', kind, j.origin, j.dest, j.dep, j.ret || '', GL, CUR).id;
      const ins = db.prepare('INSERT INTO offers (search_id,provider,kind,origin,dest,dep,ret,price,currency,airlines,stops,dep_time,arr_time,arr_date,duration,duration_min,layovers,flags,raw,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const o of offers) ins.run(sid, 'google', kind, j.origin, j.dest, j.dep, j.ret || '', o.price, CUR, o.airlines || '', o.stops ?? -1, o.dep_time || '', o.arr_time || '', o.arr_date || '', o.duration || '', o.duration_min || 0, o.layovers, o.flags, o.raw, ts);
      const min = offers.length ? Math.min(...offers.map(o => o.price)) : '-';
      console.log(`${++done}\t${j.origin}-${j.dest}\t${j.dep}${j.ret ? '>' + j.ret : ''}\t${status}\t${offers.length}\tmin ${min}`);
    }
    await ctx.close();
  }
  await Promise.all(Array.from({ length: conc }, worker));
  await b.close();
})();
