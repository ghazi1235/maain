# flight-intel — TUN ⇄ Brazil fare search

Reusable Playwright + SQLite toolkit used to find the cheapest round trip Tunis → Brazil (depart 4–9 Dec 2026, 15–20 days).

## Result (checked 2026-12-01 ~21:00 UTC)

| | Fare | Seller | Stage reached | Visa |
|---|---|---|---|---|
| ITA AZ867/AZ678 7 Dec, AZ679/AZ866 24 Dec | **$877.50** (≈2,697 TND) | Orbitz via KAYAK checkout | traveler-details step | ORANGE (Rome airside) |
| same flights, 5 Dec → 24 Dec | $886.97 | eDreams (non-member price) | checkout bundle step | ORANGE |
| RAM AT573/AT215 8 Dec, AT214/AT572 25 Dec | $1,583, 2 checked bags | Gotogate (via KAYAK) | live selection | GREEN |
| LH via MUC→FCO 5 Dec → 24 Dec | $839.97 | eDreams | results | RED (Schengen entry) |

Full ranking, evidence and visa notes: `dashboard.html`.

## Layout

- `scripts/db.js` – SQLite schema (`data/flights.db`): searches, offers, verifications, fx, visa, agencies
- `scripts/gf_batch.js` – Google Flights batch searcher (cached; skips searches already done)
- `scripts/kayak_batch.js` – KAYAK/Momondo batch searcher (multi-airport, one-way, open-jaw, airline filter via `extra`)
- `scripts/kayak_select.js` – open a result card, read flight numbers + seller list, follow a seller (`DEAL_TEXT`, `DEAL_IDX`, `EXTRA`)
- `scripts/edreams_verify.js` – eDreams deep link → checkout, stops before personal data
- `scripts/page_text.js` – save text + screenshot of any page
- `scripts/build_dashboard.py` – builds `dashboard.html` from the DB, `data/candidates.json`, `data/context.json`

## Recheck

```
node scripts/kayak_batch.js data/jobs_recheck.json 1 --force && python3 scripts/build_dashboard.py
```

Nothing here books or pays. Sites with bot checks (kayak.com.br, Decolar, Expedia, ITA, Lufthansa, LATAM, GOL, Skyscanner) were not bypassed.
