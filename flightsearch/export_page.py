"""Build a shareable, self-contained HTML page from the latest search in flights.db.
Usage: python3 export_page.py [out.html]"""
import json, sqlite3, sys
from datetime import datetime
from pathlib import Path
import engine as E

AIRLINES = {"AZ": "ITA Airways", "LH": "Lufthansa", "TP": "TAP Air Portugal", "AF": "Air France", "AV": "Avianca", "G3": "Gol",
            "TK": "Turkish Airlines", "BJ": "Nouvelair", "TU": "Tunisair", "LA": "LATAM", "AM": "Aeromexico", "IB": "Iberia",
            "UX": "Air Europa", "KL": "KLM", "LX": "Swiss", "OS": "Austrian", "SN": "Brussels Airlines", "AD": "Azul", "EK": "Emirates",
            "QR": "Qatar Airways", "ET": "Ethiopian", "AT": "Royal Air Maroc", "VY": "Vueling", "FR": "Ryanair", "U2": "easyJet", "LX ": "Swiss"}
CITY = {"TUN": "Tunis", "GRU": "São Paulo", "VCP": "Campinas", "CGH": "São Paulo", "GIG": "Rio de Janeiro", "SDU": "Rio de Janeiro",
        "FCO": "Rome", "MXP": "Milan", "CDG": "Paris", "ORY": "Paris", "MAD": "Madrid", "BCN": "Barcelona", "LIS": "Lisbon",
        "OPO": "Porto", "FRA": "Frankfurt", "MUC": "Munich", "AMS": "Amsterdam", "BRU": "Brussels", "IST": "Istanbul", "BOG": "Bogotá",
        "MEX": "Mexico City", "VIX": "Vitória", "REC": "Recife", "FOR": "Fortaleza", "SSA": "Salvador", "ZRH": "Zurich", "VIE": "Vienna"}
BR = set(E.BR_AIRPORTS) | {"CGH", "SDU"}


def t(s):
    return datetime.fromisoformat(s.replace("T", " ")[:16]) if s else None


def shape(f):
    segs = json.loads(f.get("detail") or "[]")
    out, ret, cur = [], [], None
    cur = out
    for i, s in enumerate(segs):
        if i and segs[i - 1][1] in BR and s[0] in BR:
            cur = ret
        cur.append(s)
    def leg(ss):
        if not ss: return None
        lays = []
        for a, b in zip(ss, ss[1:]):
            if t(a[3]) and t(b[2]):
                lays.append({"at": a[1], "city": CITY.get(a[1], a[1]), "h": round((t(b[2]) - t(a[3])).total_seconds() / 3600, 1)})
        return {"from": ss[0][0], "to": ss[-1][1], "dep": ss[0][2].replace("T", " ")[:16], "arr": ss[-1][3].replace("T", " ")[:16],
                "stops": [s[1] for s in ss[:-1]], "flights": [s[4] for s in ss], "lay": lays}
    codes = [c for c in dict.fromkeys(x.strip() for x in f["airlines"].replace("/", ",").replace("+", ",").split(",")) if c]
    tk = f["ticket"]
    if tk.startswith("SELF"): kind, plain = "self", "Separate tickets with a self-transfer: she collects her bag and checks in again. If the first flight is late, the second airline will not wait or refund."
    elif tk.startswith("HACKER"): kind, plain = "self", "Separate tickets: connection not protected."
    elif "OTA" in tk: kind, plain = "ota", f"One booking through an online agency ({f['provider'].split('→')[-1].strip()}). Usually protected, but confirm on their page before paying."
    elif tk.startswith("2 one-way"): kind, plain = "two", "Two one-way tickets (one each direction). Each direction is protected." + (" Arrives in one city, leaves from another." if "OPEN-JAW" in tk else "")
    else: kind, plain = "safe", "One ticket for the whole trip. If a flight is late, the airline must rebook her."
    if f["provider"].startswith("Cheapflights"):
        city = "SAO" if f["destination"] in E.SAO_PAULO else "RIO" if f["destination"] in {"GIG", "SDU"} else f["destination"]
        url = f"https://www.cheapflights.com/flight-search/TUN-{city}/{f['out_date']}/{f['ret_date']}?sort=price_a"
        where = "Cheapflights (compares " + str(len(f["sellers"].split(";"))) + "+ sellers)"
    else:
        url = f["booking_url"].split(" || ")[0]; where = "Google Flights"
    return {"eur": round(f["eur"]), "tnd": round(f["tnd"]), "brl": round(f["brl"]), "out": leg(out), "ret": leg(ret),
            "air": [AIRLINES.get(c, c) for c in codes], "kind": kind, "plain": plain, "url": url, "where": where,
            "links": f["booking_url"].split(" || ") if kind in ("self", "two") and not f["provider"].startswith("Cheapflights") else [],
            "check": f["verified"].replace("CROSS-CHECKED: ", "Same flights seen at: ").replace("fli (Google Flights)", "Google Flights") if f["verified"].startswith("CROSS") else "",
            "dest": CITY.get(out[-1][1], out[-1][1]) if out else CITY.get(f["destination"], f["destination"])}


def pick(rows):
    chosen, seen = [], set()
    def add(f):
        k = (f["route"], f["out_date"], f["ret_date"])
        if f and k not in seen and len(chosen) < 9: seen.add(k); chosen.append(f)
    by = lambda pred: [f for f in rows if pred(f)]
    safe = by(lambda f: f["ticket"].startswith("round-trip single ticket"))
    routes = set()
    for f in safe:
        if f["route"] not in routes and len(routes) < 4: routes.add(f["route"]); add(f)
    for pred in (lambda f: "Cheapflights" in f["provider"] and f["destination"] in E.SAO_PAULO,
                 lambda f: "Cheapflights" in f["provider"] and f["destination"] in {"GIG", "SDU"},
                 lambda f: f["ticket"].startswith("2 one-way"),
                 lambda f: f["ticket"].startswith("SELF")):
        m = by(pred)
        if m: add(m[0])
    return sorted(chosen, key=lambda f: f["eur"])


def main(out="share/index.html"):
    rows = [json.loads(r[0]) for r in E.db().execute("select data from flights order by eur")]
    opts = [shape(f) for f in pick(rows)]
    fxr = E.fx()
    data = {"opts": opts, "when": datetime.now().strftime("%d %b %Y, %H:%M UTC"), "fx": f"1 EUR = {fxr.get('TND', 0):.3f} TND = {fxr.get('BRL', 0):.2f} BRL",
            "n": len(rows)}
    html = Path(__file__).with_name("share_template.html").read_text().replace("__DATA__", json.dumps(data).replace("</", "<\\/"))
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    Path(out).write_text(html)
    print(out, len(opts), "options")


if __name__ == "__main__":
    main(*sys.argv[1:])
