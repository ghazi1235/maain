"""Unified async flight-search engine: providers -> one Flight schema -> SQLite -> ranking."""
from __future__ import annotations

import asyncio, hashlib, json, sqlite3, time, urllib.request
from dataclasses import dataclass, field, asdict
from datetime import date, datetime, timedelta
from pathlib import Path

DB = Path(__file__).with_name("flights.db")
TIMEOUT = 45  # per provider call, seconds
BR_AIRPORTS = {"GRU": "São Paulo Guarulhos", "VCP": "Campinas (São Paulo)", "GIG": "Rio de Janeiro",
               "REC": "Recife", "FOR": "Fortaleza", "SSA": "Salvador", "NAT": "Natal",
               "BSB": "Brasília", "CNF": "Belo Horizonte", "POA": "Porto Alegre"}
SAO_PAULO = {"GRU", "VCP", "CGH"}
SCHENGEN = set("CDG ORY FCO MXP LIN FRA MUC MAD BCN LIS OPO AMS BRU ZRH GVA VIE CPH ARN OSL HEL ATH WAW PRG BUD NCE MRS LYS DUS HAM BER TXL VCE BLQ NAP CIA BGY PMO CTA AGP VLC SVQ FLR TRN PSA".split())
VISA_TRANSIT = {  # airside transit for a Tunisian passport (conservative; NOT legal advice)
    "US": "US: no airside transit; US visa REQUIRED", "CA": "Canada: transit visa REQUIRED"}
US_CA = {"JFK": "US", "EWR": "US", "MIA": "US", "ATL": "US", "IAD": "US", "ORD": "US", "YYZ": "CA", "YUL": "CA"}


@dataclass
class Flight:
    provider: str
    origin: str
    destination: str
    out_date: str
    ret_date: str | None
    price: float
    currency: str
    airlines: str
    route: str               # e.g. TUN-FCO-GRU | GRU-FCO-TUN
    stops: int
    booking_url: str
    ticket: str = "single ticket (protected)"
    sellers: str = ""
    dep: str = ""            # first departure (local time)
    arr: str = ""            # last arrival (local time)
    detail: str = "[]"       # JSON list of segments [from, to, dep, arr, flight]
    verified: str = "live price from provider (not checkout-verified)"
    visa: str = ""
    eur: float = 0
    tnd: float = 0
    brl: float = 0
    ts: float = field(default_factory=time.time)

    def key(self):  # duplicate detection: same route/dates/carriers
        return hashlib.md5(f"{self.route}|{self.out_date}|{self.ret_date}|{self.airlines}".encode()).hexdigest()


# ---------- currency ----------
_FX: dict = {}
def fx() -> dict:
    if not _FX:
        try:
            d = json.load(urllib.request.urlopen("https://open.er-api.com/v6/latest/EUR", timeout=10))
            _FX.update(d["rates"]); _FX["_src"] = "open.er-api.com " + d.get("time_last_update_utc", "")
        except Exception as e:
            _FX.update({"EUR": 1, "_src": f"FX unavailable: {e}"})
    return _FX

def normalize(f: Flight) -> Flight:
    r = fx()
    eur = (f.price or float("nan")) / r.get(f.currency, float("nan"))
    f.eur, f.tnd, f.brl = round(eur, 2), round(eur * r.get("TND", float("nan")), 2), round(eur * r.get("BRL", float("nan")), 2)
    return f

def visa_note(route: str, ticket: str, schengen_visa: bool = False) -> str:
    hubs = [a for leg in route.split("|") for a in leg.strip().split("-")[1:-1] if a not in BR_AIRPORTS and a not in ("CGH", "SDU")]
    notes = []
    for h in hubs:
        if h in US_CA: notes.append(VISA_TRANSIT[US_CA[h]])
        elif h in SCHENGEN and (f"at {h}" in ticket or ticket == "self"):
            notes.append(f"{h}: self-transfer = enter Schengen & re-check bags — OK only with a VALID multi-entry Schengen visa covering these dates" if schengen_visa
                         else f"{h}: self-transfer in Schengen = landside entry, Schengen visa REQUIRED")
        elif h == "IST" and ("at IST" in ticket or ticket == "self"): notes.append("IST: self-transfer = enter Turkey (TN passport visa-free status UNVERIFIED)")
    if notes: return "; ".join(dict.fromkeys(notes))
    return ("airside transit via " + ",".join(dict.fromkeys(hubs)) + " — transit rules UNVERIFIED; Brazil entry for TN passport UNVERIFIED") if hubs else "nonstop — Brazil entry for TN passport UNVERIFIED"


# ---------- DB ----------
def db():
    c = sqlite3.connect(DB)
    c.execute("create table if not exists flights(k text primary key, data text, eur real)")
    c.execute("create table if not exists health(provider text primary key, status text, detail text, ts real)")
    return c

def save(flights: list[Flight]):
    c = db()
    for f in flights:
        old = c.execute("select eur from flights where k=?", (f.key(),)).fetchone()
        if old is None or f.eur < old[0]:
            c.execute("replace into flights values(?,?,?)", (f.key(), json.dumps(asdict(f)), f.eur))
    c.commit()

def health(provider, status, detail=""):
    c = db(); c.execute("replace into health values(?,?,?,?)", (provider, status, str(detail)[:300], time.time())); c.commit()


# ---------- providers ----------
def fli_oneway(o, d, day, cur="EUR"):
    from fli.mcp.server import _execute_flight_search, FlightSearchParams
    r = _execute_flight_search(FlightSearchParams(origin=o, destination=d, departure_date=day, currency=cur, top_n=8, show_all_results=True))
    if not r.get("success"): raise RuntimeError(r.get("error"))
    return r

def fli_dates(o, d, start, end, cur="EUR"):
    from fli.mcp.server import _execute_date_search, DateSearchParams
    r = _execute_date_search(DateSearchParams(origin=o, destination=d, start_date=start, end_date=end, currency=cur))
    if not r.get("success"): raise RuntimeError(r.get("error"))
    return r["dates"]

def fli_roundtrip(o, d, out, ret, cur="EUR"):
    from fli.mcp.server import _execute_flight_search, FlightSearchParams
    r = _execute_flight_search(FlightSearchParams(origin=o, destination=d, departure_date=out, return_date=ret, currency=cur, top_n=8, show_all_results=True))
    if not r.get("success"): raise RuntimeError(r.get("error"))
    return r

def ff_oneway(o, d, day, cur="EUR"):
    from fast_flights import create_query, get_flights, FlightQuery, Passengers
    q = create_query(flights=[FlightQuery(date=day, from_airport=o, to_airport=d)], trip="one-way", passengers=Passengers(adults=1), currency=cur)
    return q.url(), list(get_flights(q))


CF_SCHENGEN = [False]
CF_JS = Path(__file__).with_name("cheapflights.js")
OTA_SELLERS = {"EDREAMSAIR", "GOTOGATE", "MYTRIP", "OPODO", "TRIPAIR", "KIWI", "BUDGETAIR", "FLIGHTNETWORK", "TRIP", "TRAVELUP"}

async def cheapflights(queries, timeout=80):
    """Cheapflights.com (Kayak network) via Playwright; each query = dict(o,d,out,ret)."""
    name = "Cheapflights (Playwright)"
    if not queries: return []
    try:
        pr = await asyncio.create_subprocess_exec("node", str(CF_JS), json.dumps(queries), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        out, err = await asyncio.wait_for(pr.communicate(), timeout)
        runs = json.loads(out or b"[]")
    except Exception as e:
        health(name, "error", f"{type(e).__name__}: {e}"); return []
    fl = []
    for run in runs:
        q = run["q"]
        for x in run["results"]:
            legs = x["legs"]; s0 = x["sellers"][0]
            route = "-".join([legs[0][0]["o"]] + [sg["d"] for sg in legs[0]] + [sg["d"] for sg in legs[1]]) if len(legs) == 2 else "-".join([legs[0][0]["o"]] + [sg["d"] for sg in legs[0]])
            airlines = ",".join(dict.fromkeys(sg["al"] for l in legs for sg in l))
            ticket = ("HACKER FARE: separate tickets — connection NOT protected" if x["hacker"] else
                      "round-trip single itinerary" + (f" (sold by OTA {s0['seller']}: confirm protection on seller page)" if s0["seller"] in OTA_SELLERS else " (protected)"))
            f = Flight(f"Cheapflights → {s0['seller']}", q["o"], legs[0][-1]["d"], q["out"], q.get("ret"), float(s0["price"]), s0["cur"],
                       airlines, route, sum(len(l) - 1 for l in legs), s0["url"] or x["share"], ticket=ticket,
                       sellers="; ".join(f"{s['seller']} {s['price']} {s['cur']}" for s in x["sellers"][:6]),
                       detail=json.dumps([[sg["o"], sg["d"], sg["dep"], sg["arr"], f'{sg["al"]}{sg["fn"]}'] for l in legs for sg in l]))
            f.visa = visa_note(route, "self" if x["hacker"] else ticket, CF_SCHENGEN[0])
            fl.append(normalize(f))
        health(name, "ok" if run["results"] else "no results", f"{q['o']}-{q['d']} {q['out']}/{q.get('ret')}: {run.get('status')} {len(run['results'])} itineraries {run.get('error') or ''}")
    return fl


SCHENGEN_HUBS = ("FCO", "MXP", "CDG", "ORY", "MAD", "BCN", "LIS", "OPO", "FRA", "MUC", "AMS", "BRU", "IST")
_SEM = None

async def call(provider, fn, *a):
    global _SEM
    _SEM = _SEM or asyncio.Semaphore(10)
    try:
        async with _SEM:
            r = await asyncio.wait_for(asyncio.to_thread(fn, *a), TIMEOUT)
        return r
    except Exception as e:
        health(provider, "error", f"{type(e).__name__}: {e}")
        return None


def fli_to_flights(res, provider, out_date, ret_date=None):
    fl = []
    for f in (res or {}).get("flights", []):
        if not f.get("price"): continue  # unpriced rows are not real offers
        legs = f["legs"]
        route = "-".join([_code(legs[0], "departure")] + [_code(l, "arrival") for l in legs])
        fl.append(Flight(provider, route[:3], route[-3:], out_date, ret_date, f["price"], f["currency"],
                         ",".join(dict.fromkeys(l["airline_code"] for l in legs)), route, len(legs) - 1, f.get("booking_url") or res.get("booking_url", ""),
                         dep=str(legs[0].get("departure_time", "")), arr=str(legs[-1].get("arrival_time", "")),
                         detail=json.dumps([[_code(l, "departure"), _code(l, "arrival"), str(l.get("departure_time", "")), str(l.get("arrival_time", "")),
                                             f'{l.get("airline_code", "")}{l.get("flight_number", "")}'] for l in legs])))
    return fl

_NAME2IATA: dict = {}
def _code(leg, kind):
    for k in (f"{kind}_airport_code", f"{kind}_iata", f"{kind}_code"):
        if leg.get(k): return leg[k]
    name = leg.get(f"{kind}_airport", "")
    if not _NAME2IATA:
        try:
            from fli.models import Airport
            for a in Airport: _NAME2IATA[a.value.lower()] = a.name
        except Exception: pass
    return _NAME2IATA.get(name.lower(), name[:12])


def ff_to_flights(url_res, out_date, ret_date=None):
    if not url_res: return []
    url, res = url_res
    fl = []
    for f in res:
        segs = f.flights
        route = "-".join([segs[0].from_airport.code] + [s.to_airport.code for s in segs])
        fl.append(Flight("fast-flights (Google Flights)", route[:3], route[-3:], out_date, ret_date, float(f.price), "EUR",
                         ",".join(f.airlines), route, len(segs) - 1, url))
    return fl


# ---------- controller ----------
async def search(origin="TUN", dests=None, dep_from=None, dep_to=None, stay=(15, 20), hubs=None, schengen_visa=False, log=print):
    hubs = hubs or (SCHENGEN_HUBS if schengen_visa else ("FCO", "CDG", "MAD", "LIS", "IST"))
    dests = dests or list(BR_AIRPORTS)
    today = date.today()
    dep_from = dep_from or today + timedelta(days=5); dep_to = dep_to or today + timedelta(days=6)
    ret_from, ret_to = dep_from + timedelta(days=stay[0]), dep_to + timedelta(days=stay[1])
    fx(); health("FX open.er-api.com", "ok" if "TND" in _FX else "error", _FX.get("_src"))
    S = lambda d: d.isoformat()

    # 1) DISCOVERY: fli calendar (one-way both directions) for every Brazilian airport, in parallel
    log(f"Phase 1: date grids TUN<->{len(dests)} BR airports")
    out_t = [call("fli (Google Flights calendar)", fli_dates, origin, d, S(dep_from), S(dep_to)) for d in dests]
    ret_t = [call("fli (Google Flights calendar)", fli_dates, d, origin, S(ret_from), S(ret_to)) for d in dests]
    outs, rets = await asyncio.gather(asyncio.gather(*out_t), asyncio.gather(*ret_t))
    best_out = sorted([(x["price"], d, x["date"]) for d, r in zip(dests, outs) if r for x in r if x.get("price")])
    best_ret = sorted([(x["price"], d, x["date"]) for d, r in zip(dests, rets) if r for x in r if x.get("price")])
    if best_out: health("fli (Google Flights calendar)", "ok", f"{len(best_out)} out / {len(best_ret)} return date prices")
    log(f"cheapest outbound dates: {best_out[:5]}\ncheapest return dates: {best_ret[:5]}")

    # 2) COLLABORATION: cheapest discovered (airport,date) pairs are pushed to every itinerary provider
    out_pairs = list(dict.fromkeys((d, dt) for _, d, dt in best_out[:4])) or [("GRU", S(dep_from))]
    ret_pairs = list(dict.fromkeys((d, dt) for _, d, dt in best_ret[:4])) or [("GRU", S(ret_from))]
    tasks = []
    for d, dt in out_pairs:
        tasks += [("fli", "out", dt, None, call("fli (Google Flights)", fli_oneway, origin, d, dt)),
                  ("ff", "out", dt, None, call("fast-flights (Google Flights)", ff_oneway, origin, d, dt))]
    for d, dt in ret_pairs:
        tasks += [("fli", "ret", dt, None, call("fli (Google Flights)", fli_oneway, d, origin, dt)),
                  ("ff", "ret", dt, None, call("fast-flights (Google Flights)", ff_oneway, d, origin, dt))]
    # round-trip single-ticket attempts on the best airport/date combos
    for (d, o_dt), (d2, r_dt) in [(a, b) for a in out_pairs[:2] for b in ret_pairs[:2] if a[0] == b[0]][:3]:
        tasks.append(("fli", "rt", o_dt, r_dt, call("fli round-trip (Google Flights)", fli_roundtrip, origin, d, o_dt, r_dt)))
    # self-transfer via European/Turkish hubs (separate tickets), both directions; 2nd leg same day or next day
    bd, bdt = out_pairs[0]
    rd, rdt = next(((d, dt) for d, dt in ret_pairs if stay[0] <= (date.fromisoformat(dt) - date.fromisoformat(bdt)).days <= stay[1]), ret_pairs[0])
    nxt = lambda dt: S(date.fromisoformat(dt) + timedelta(days=1))
    for h in hubs:
        tasks.append(("fli", f"st:out1:{h}", bdt, None, call("fli (Google Flights)", fli_oneway, origin, h, bdt)))
        tasks.append(("fli", f"st:ret1:{h}", rdt, None, call("fli (Google Flights)", fli_oneway, rd, h, rdt)))
        for dt in (bdt, nxt(bdt)):
            for b in dict.fromkeys((bd, "GRU")):
                tasks.append(("fli", f"st:out2:{h}", dt, None, call("fli (Google Flights)", fli_oneway, h, b, dt)))
        for dt in (rdt, nxt(rdt)):
            tasks.append(("fli", f"st:ret2:{h}", dt, None, call("fli (Google Flights)", fli_oneway, h, origin, dt)))
    cf_q = []
    for city, codes in (("SAO", SAO_PAULO), ("RIO", {"GIG", "SDU"})):
        o = next((x for x in best_out if x[1] in codes), None)
        if not o and city == "SAO": o = (0, "GRU", S(dep_from))
        if not o: continue
        od = date.fromisoformat(o[2])
        rets_ok = [x for x in best_ret if x[1] in codes and stay[0] <= (date.fromisoformat(x[2]) - od).days <= stay[1]]
        for r in (list(dict.fromkeys(x[2] for x in rets_ok))[:2] if city == "SAO" else [x[2] for x in rets_ok][:1]) or [S(od + timedelta(days=stay[0]))]:
            cf_q.append(dict(o=origin, d=city, out=o[2], ret=r))
    log(f"Phase 2: {len(tasks)} Google queries + {len(cf_q)} Cheapflights browser searches in parallel {cf_q}")
    CF_SCHENGEN[0] = schengen_visa
    cf_task = asyncio.create_task(cheapflights(cf_q))
    results = await asyncio.gather(*[t[4] for t in tasks])
    cf_flights = await cf_task

    legs = {"out": [], "ret": [], "rt": []}; hub = {}
    for (prov, kind, dt, rdt, _), res in zip(tasks, results):
        fl = fli_to_flights(res, "fli (Google Flights)", dt, rdt) if prov == "fli" else ff_to_flights(res, dt)
        if res is not None:
            health("fli (Google Flights)" if prov == "fli" else "fast-flights (Google Flights)", "ok", f"live query {kind} {dt} -> {len(fl)} results")
        if kind.startswith("st:"):
            _, part, h = kind.split(":"); hub.setdefault(h, {}).setdefault(part, []).extend(fl); continue
        if kind == "rt" and res is not None and not fl:
            health("fli round-trip (Google Flights)", "no results", "Google returned 0 round-trip itineraries for this route/date")
        legs[kind] += fl
    for f in legs["out"] + legs["ret"] + legs["rt"]:
        normalize(f)

    # 3) COMBINE: round-trip singles + (one-way out + one-way back) + self-transfer via hubs
    combos: list[Flight] = []
    for f in legs["rt"]:
        f.ticket = "round-trip single ticket (protected)"; f.stops = max(0, f.stops - 1); f.visa = visa_note(f.route, f.ticket, schengen_visa); combos.append(f)
    # self-transfer one-ways: cheapest feasible pair per hub (3h..24h connection, separate tickets)
    def st_pairs(a, b, h):
        best = None
        for x in a:
            for y in b:
                try: gap = (datetime.fromisoformat(y.dep) - datetime.fromisoformat(x.arr)).total_seconds() / 3600
                except ValueError: continue
                if 3 <= gap <= 24 and (best is None or x.eur + y.eur < best[0].eur + best[1].eur): best = (x, y, gap)
        if not best: return None
        x, y, gap = best
        return normalize(Flight(f"{x.provider} x2", x.origin, y.destination, x.out_date, None, round(x.eur + y.eur, 2), "EUR",
                      f"{x.airlines}+{y.airlines}", f"{x.route}-{y.route[4:]}", x.stops + y.stops + 1, f"{x.booking_url} || {y.booking_url}",
                      ticket=f"SELF-TRANSFER at {h}: {gap:.1f}h connection, separate tickets, re-check bags, missed connection NOT covered",
                      dep=x.dep, arr=y.arr, detail=json.dumps(json.loads(x.detail) + json.loads(y.detail))))
    st_out, st_ret = [], []
    for h, parts in hub.items():
        for f in sum(parts.values(), []): normalize(f)
        if (o := st_pairs(parts.get("out1", []), parts.get("out2", []), h)): st_out.append(o)
        if (r := st_pairs(parts.get("ret1", []), parts.get("ret2", []), h)): st_ret.append(r)
    for f in legs["out"] + legs["ret"]:
        f.ticket = "one-way ticket (protected)"
    outs_s = sorted(legs["out"], key=lambda f: f.eur)[:6] + sorted(st_out, key=lambda f: f.eur)[:6]
    rets_s = sorted(legs["ret"], key=lambda f: f.eur)[:6] + sorted(st_ret, key=lambda f: f.eur)[:6]
    for o in outs_s:
        for r in rets_s:
            stay_d = (date.fromisoformat(r.out_date) - date.fromisoformat(o.out_date)).days
            if not (stay[0] <= stay_d <= stay[1]): continue
            selfx = [t for t in (o.ticket, r.ticket) if t.startswith("SELF")]
            ticket = (" + ".join(selfx) if selfx else "2 one-way tickets (each direction protected)") + ("" if o.destination == r.origin else f" — OPEN-JAW {o.destination}/{r.origin}")
            f = Flight(f"{o.provider} + {r.provider}", origin, o.destination, o.out_date, r.out_date, round(o.eur + r.eur, 2), "EUR",
                       f"{o.airlines} / {r.airlines}", f"{o.route} | {r.route}", o.stops + r.stops, f"{o.booking_url} || {r.booking_url}", ticket=ticket,
                       dep=o.dep, arr=r.arr, detail=json.dumps(json.loads(o.detail) + json.loads(r.detail)))
            f.visa = visa_note(f.route, ticket, schengen_visa); combos.append(normalize(f))

    combos += cf_flights
    # dedupe across providers + seller comparison + cross-verification
    uniq, seen = {}, {}
    for f in combos:
        k = f.key(); seen.setdefault(k, {})
        p = f.provider.split(" → ")[0].split(" + ")[0]
        seen[k][p] = min(seen[k].get(p, 1e9), f.eur)
        if k not in uniq or f.eur < uniq[k].eur: uniq[k] = f
    for k, f in uniq.items():
        if len(seen[k]) > 1:
            f.verified = "CROSS-CHECKED: " + ", ".join(f"{p} €{v:.0f}" for p, v in sorted(seen[k].items(), key=lambda kv: kv[1]))
    ranked = sorted(uniq.values(), key=lambda f: (f.eur, 0 if f.destination in SAO_PAULO else 1))
    save(ranked)
    log(f"Phase 3: {len(ranked)} unique round-trip combinations ranked")
    return ranked, legs


def provider_status():
    c = db(); return c.execute("select provider,status,detail,datetime(ts,'unixepoch') from health order by provider").fetchall()


STATIC_STATUS = [  # recorded from real probes in this environment
    ("LetsFG MCP (letsfg.co/mcp)", "requires authorization", "HTTP 401: OAuth or Developer API key required"),
    ("letsfg (pip)", "not installed", "dependency build failure (ratelimit wheel); MCP needs auth anyway"),
    ("Kiwi / Skypicker", "not integrated", "public API needs an API key; not bypassed"),
    ("Skyscanner, Kayak, Momondo, Expedia, Trip.com, eDreams, Decolar", "not integrated", "bot protection; browser automation not attempted in this build"),
    ("ITA Matrix, AZair, FlightConnections", "not integrated", "not attempted in this build"),
    ("OpenFlights", "reference data", "airport data via fli's bundled airport DB"),
]

if __name__ == "__main__":
    import sys
    ranked, _ = asyncio.run(search(schengen_visa="--schengen" in sys.argv))
    for f in ranked[:15]:
        print(f"{f.eur:8.0f} EUR {f.tnd:8.0f} TND {f.brl:8.0f} BRL | {f.out_date}->{f.ret_date} | {f.route} | {f.airlines} | {f.ticket} | {f.visa} | {f.verified} | {f.sellers[:80]}")
    for s in provider_status(): print(s)
