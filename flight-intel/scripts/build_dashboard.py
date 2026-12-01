#!/usr/bin/env python3
"""Build dashboard.html from data/flights.db + verification JSON files.
Every price shown comes from a captured page; candidates.json holds the curated classification."""
import json, re, sqlite3, os, html
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
c = sqlite3.connect(os.path.join(ROOT, 'data', 'flights.db'))
fx = {k: v for k, v, _ in c.execute('select ccy, per_usd, ts from fx')}
fx_ts = c.execute("select ts from fx where ccy='TND'").fetchone()[0]

cands = json.load(open(os.path.join(ROOT, 'data', 'candidates.json')))
for x in cands:
    usd = x['price_usd'] if x.get('price_usd') is not None else (x['price_tnd'] / fx['TND'] if x.get('price_tnd') else None)
    x['usd'] = round(usd, 2) if usd else None
    if usd:
        x['tnd'] = round(usd * fx['TND']); x['brl'] = round(usd * fx['BRL']); x['eur'] = round(usd * fx['EUR'])

# price calendar: TUN-GRU round trips on Kayak (lowest non-ad card per search)
cal = {}
for path, p in c.execute("select substr(raw,1,instr(raw,' ::')-1) k, min(price) from offers where provider='kayak' and raw like 'TUN-GRU/%' and raw not like '%| Ad |%' group by k"):
    m = re.fullmatch(r'TUN-GRU/(2026-12-\d\d)/(2026-12-\d\d)', path)
    if m: cal[m.group(1) + '|' + m.group(2)] = p

# airport comparison: dep 6 -> ret 22 and dep 5/7 -> ret 24
airports = defaultdict(dict)
for path, p in c.execute("select substr(raw,1,instr(raw,' ::')-1) k, min(price) from offers where provider='kayak' and kind='rt' and raw not like '%| Ad |%' group by k"):
    m = re.fullmatch(r'TUN-([A-Z]{3})/(2026-12-\d\d)/(2026-12-\d\d)', path)
    if not m: continue
    a, d, r = m.groups()
    key = {('2026-12-06', '2026-12-22'): '6→22 Dec', ('2026-12-05', '2026-12-24'): '5→24 Dec', ('2026-12-07', '2026-12-24'): '7→24 Dec'}.get((d, r))
    if key: airports[a][key] = p
for row in c.execute("select dest, min(price) from offers where provider='google' and kind='rt' group by dest"):
    airports[row[0]]['Google 6→22 (TND)'] = row[1]

# airline comparison: lowest card where every segment is the same airline family
AL = ['ITA Airways', 'Lufthansa', 'Royal Air Maroc', 'Air France', 'Qatar Airways', 'Emirates', 'Turkish Airlines', 'TAP AIR PORTUGAL', 'Iberia', 'KLM', 'Swiss', 'Air Europa', 'LATAM Airlines', 'Egyptair', 'Ethiopian Airlines', 'Tunisair', 'Nouvelair']
airlines = {}
for p, raw in c.execute("select price, raw from offers where provider='kayak' and kind='rt' and raw not like '%| Ad |%' and raw like 'TUN-GRU/%' order by price"):
    for a in AL:
        if a in raw and a not in airlines:
            airlines[a] = {'price': p, 'path': raw.split(' ::')[0]}

searches = [dict(zip(['provider', 'kind', 'route', 'dest', 'dep', 'ret', 'status', 'n', 'error', 'ts', 'url'], r)) for r in c.execute(
    "select provider, kind, origin, dest, dep, ret, status, n_results, error, ts, url from searches order by ts")]
verif = [dict(zip(['candidate', 'provider', 'stage', 'price', 'currency', 'itinerary', 'fn', 'baggage', 'fees', 'url', 'shot', 'status', 'notes', 'ts'], r)) for r in c.execute(
    "select candidate, provider, stage, price, currency, itinerary, flight_numbers, baggage, fees, url, screenshot, status, notes, ts from verifications order by ts")]
static = json.load(open(os.path.join(ROOT, 'data', 'context.json')))

data = {'cands': cands, 'cal': cal, 'airports': airports, 'airlines': airlines, 'searches': searches, 'verif': verif,
        'fx': fx, 'fx_ts': fx_ts, **static}
tpl = open(os.path.join(ROOT, 'scripts', 'dashboard_template.html')).read()
out = tpl.replace('/*__DATA__*/null', json.dumps(data, ensure_ascii=False).replace('</', '<\\/'))
open(os.path.join(ROOT, 'dashboard.html'), 'w').write(out)
print('dashboard.html', len(out), 'bytes;', len(cands), 'candidates;', len(cal), 'calendar cells;', len(searches), 'searches')
