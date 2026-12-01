const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'flights.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS searches (id INTEGER PRIMARY KEY, provider TEXT, kind TEXT, origin TEXT, dest TEXT, dep TEXT, ret TEXT, pos TEXT, currency TEXT, url TEXT, status TEXT, n_results INTEGER, error TEXT, ts TEXT, UNIQUE(provider,kind,origin,dest,dep,ret,pos,currency));
CREATE TABLE IF NOT EXISTS offers (id INTEGER PRIMARY KEY, search_id INTEGER, provider TEXT, kind TEXT, origin TEXT, dest TEXT, dep TEXT, ret TEXT, price REAL, currency TEXT, airlines TEXT, stops INTEGER, dep_time TEXT, arr_time TEXT, arr_date TEXT, duration TEXT, duration_min INTEGER, layovers TEXT, flags TEXT, raw TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS verifications (id INTEGER PRIMARY KEY, candidate TEXT, provider TEXT, stage TEXT, price REAL, currency TEXT, itinerary TEXT, flight_numbers TEXT, baggage TEXT, fees TEXT, url TEXT, screenshot TEXT, status TEXT, notes TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS fx (ccy TEXT PRIMARY KEY, per_usd REAL, ts TEXT);
CREATE TABLE IF NOT EXISTS visa (place TEXT PRIMARY KEY, kind TEXT, class TEXT, note TEXT, source TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS agencies (name TEXT PRIMARY KEY, reliability TEXT, note TEXT, ts TEXT);
`);
module.exports = db;
