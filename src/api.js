const crypto = require("crypto");
const express = require("express");
const { pool } = require("./db");
const STATES = require("./states");
const power = require("./power");
const { rateLimit } = require("./rateLimit");

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---- who is calling: an anonymous random id kept on the phone, stored only as a salted hash ----
function deviceHash(req) {
  const raw = String(req.get("X-Device") || "");
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(raw)) return null;
  return crypto.createHash("sha256").update(process.env.DEVICE_SALT + raw).digest("hex");
}
function needDevice(req, res, next) {
  const d = deviceHash(req);
  if (!d) return res.status(400).json({ error: "Missing device id. Reload the app and try again." });
  req.device = d;
  next();
}

const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const keyOf = (state, city, name) => [state, city, name].map((x) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).join("|");
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

async function recentReports(areaId, days) {
  const { rows } = await pool.query(
    `SELECT device, status, source, created_at FROM lw_reports
     WHERE area_id = $1 AND created_at > now() - ($2 || ' days')::interval
     ORDER BY created_at`,
    [areaId, String(days)]
  );
  return rows;
}

async function areaSummary(area) {
  const reports = await recentReports(area.id, 1);
  const live = power.liveStatus(reports);
  const since24 = reports.filter((r) => Date.now() - +new Date(r.created_at) < 24 * 3600 * 1000).length;
  return { id: area.id, state: area.state, city: area.city, name: area.name, ...live, reports24h: since24 };
}

router.get("/health", (req, res) => res.json({ ok: true }));
router.get("/states", (req, res) => res.json({ states: STATES }));

// ---- areas ----
router.get("/areas", wrap(async (req, res) => {
  const state = clean(req.query.state, 40);
  const q = clean(req.query.q, 60).toLowerCase();
  const params = [];
  let where = "TRUE";
  if (state) { params.push(state); where += ` AND state = $${params.length}`; }
  if (q) { params.push("%" + q + "%"); where += ` AND (lower(name) LIKE $${params.length} OR lower(city) LIKE $${params.length})`; }
  const { rows } = await pool.query(`SELECT * FROM lw_areas WHERE ${where} ORDER BY city, name LIMIT 40`, params);
  const out = [];
  for (const a of rows) out.push(await areaSummary(a));
  res.json({ areas: out });
}));

router.post("/areas", needDevice, rateLimit({ windowMs: 60 * 60 * 1000, max: 20, message: "You are adding areas too fast. Try again later." }), wrap(async (req, res) => {
  const state = clean(req.body.state, 40);
  const city = titleCase(clean(req.body.city, 60));
  const name = titleCase(clean(req.body.name, 80));
  if (!STATES.includes(state)) return res.status(400).json({ error: "Choose a state from the list." });
  if (city.length < 2 || name.length < 2) return res.status(400).json({ error: "Enter the town or city and the area or street name." });
  const key = keyOf(state, city, name);
  const { rows } = await pool.query(
    `INSERT INTO lw_areas (state, city, name, key) VALUES ($1,$2,$3,$4)
     ON CONFLICT (key) DO UPDATE SET key = EXCLUDED.key RETURNING *`,
    [state, city, name, key]
  );
  await pool.query("INSERT INTO lw_follows (device, area_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.device, rows[0].id]);
  res.status(201).json({ area: await areaSummary(rows[0]) });
}));

// ---- turn GPS coordinates into a state, town and area name (OpenStreetMap), so nobody has to type them ----
const geoCache = new Map();
const pick = (a, keys) => { for (const k of keys) if (a[k]) return String(a[k]); return ""; };
router.get("/geo", needDevice, rateLimit({ windowMs: 10 * 60 * 1000, max: 30, message: "Too many location lookups. Try again soon." }), wrap(async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: "Missing location." });
  if (lat < 4 || lat > 14 || lon < 2.6 || lon > 15) return res.status(400).json({ error: "LightWatch covers Nigeria only for now." });
  // Only about 100 m of precision is ever sent on, and nothing about the phone.
  const la = lat.toFixed(3), lo = lon.toFixed(3);
  const key = la + "," + lo;
  if (geoCache.has(key)) return res.json(geoCache.get(key));
  let j;
  try {
    const r = await fetch(`${process.env.GEO_URL || "https://nominatim.openstreetmap.org/reverse"}?format=jsonv2&addressdetails=1&zoom=16&accept-language=en&lat=${la}&lon=${lo}`, {
      headers: { "User-Agent": "LightWatch/1.0 (+https://github.com/Chinonso-Nweke/lightwatch)" },
      signal: AbortSignal.timeout(8000),
    });
    j = await r.json();
  } catch { return res.status(502).json({ error: "Could not work out your area right now. Pick it from the list instead." }); }
  const a = (j && j.address) || {};
  let state = pick(a, ["state"]).replace(/\s+State$/i, "").trim();
  if (/federal capital territory|abuja/i.test(state + " " + pick(a, ["city"]))) state = "FCT Abuja";
  const city = pick(a, ["city", "town", "municipality", "county", "state_district", "village"]);
  const name = pick(a, ["suburb", "neighbourhood", "quarter", "residential", "city_district", "hamlet", "village", "road"]) || city;
  const out = { state: STATES.includes(state) ? state : "", city, name };
  if (geoCache.size > 2000) geoCache.clear();
  geoCache.set(key, out);
  res.json(out);
}));

async function getArea(id) {
  const { rows } = await pool.query("SELECT * FROM lw_areas WHERE id = $1", [Number(id) || 0]);
  return rows[0];
}

// ---- power quality report: cuts, longest outage, worst hours (for the proof sheet) ----
router.get("/areas/:id/quality", wrap(async (req, res) => {
  const area = await getArea(req.params.id);
  if (!area) return res.status(404).json({ error: "Area not found." });
  const days = [7, 14, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const reports = await recentReports(area.id, days + 1);
  const spans = power.timeline(reports);
  const list = power.quality(spans, days);
  const pattern = power.hourlyPattern(spans, days);
  const worst = pattern.map((p, h) => ({ h, p })).filter((x) => x.p !== null).sort((a, b) => a.p - b.p).slice(0, 3).filter((x) => x.p < 70).map((x) => x.h);
  const devices = new Set(reports.map((r) => r.device)).size;
  res.json({
    area: { id: area.id, state: area.state, city: area.city, name: area.name },
    days, list, worstHours: worst, devices, generatedAt: new Date().toISOString(),
  });
}));

router.get("/areas/:id", wrap(async (req, res) => {
  const area = await getArea(req.params.id);
  if (!area) return res.status(404).json({ error: "Area not found." });
  const reports = await recentReports(area.id, 14);
  const spans = power.timeline(reports);
  const live = power.liveStatus(reports);
  const week = power.dailyHours(spans, 7);
  const known = week.reduce((a, d) => a + d.knownHours, 0);
  const light = week.reduce((a, d) => a + d.lightHours, 0);
  const pattern = power.hourlyPattern(spans, 14);
  const nowHour = new Date(Date.now() + 3600000).getUTCHours();
  const events = spans.slice(-12).reverse().map((s) => ({
    status: s.status, from: new Date(s.from).toISOString(), to: new Date(s.to).toISOString(),
    minutes: Math.round((s.to - s.from) / 60000),
  }));
  res.json({
    area: { id: area.id, state: area.state, city: area.city, name: area.name },
    live,
    week,
    avgLightHoursPerDay: known >= 24 ? Math.round((light / known) * 24 * 10) / 10 : null,
    pattern,
    chanceNow: pattern[nowHour],
    events,
  });
}));

router.post("/areas/:id/report", needDevice,
  rateLimit({ windowMs: 10 * 60 * 1000, max: 60, message: "Too many reports from this connection. Wait a few minutes." }),
  wrap(async (req, res) => {
    const area = await getArea(req.params.id);
    if (!area) return res.status(404).json({ error: "Area not found." });
    const status = req.body.status === "on" ? "on" : req.body.status === "off" ? "off" : null;
    if (!status) return res.status(400).json({ error: "Say whether the light is on or off." });
    // One report per phone per area every 90 seconds, so nobody can flood a street.
    const { rows: recent } = await pool.query(
      "SELECT status, created_at FROM lw_reports WHERE area_id=$1 AND device=$2 ORDER BY created_at DESC LIMIT 1",
      [area.id, req.device]
    );
    if (recent[0]) {
      const age = Date.now() - +new Date(recent[0].created_at);
      if (age < 90 * 1000) return res.status(429).json({ error: "Thanks! Your last report was just now. You can report again in a minute." });
    }
    await pool.query("INSERT INTO lw_reports (area_id, device, status) VALUES ($1,$2,$3)", [area.id, req.device, status]);
    await pool.query("INSERT INTO lw_follows (device, area_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.device, area.id]);
    res.status(201).json({ ok: true, area: await areaSummary(area) });
  }));


// ---- automatic sensor: a phone left plugged in tells us whether mains power is there ----
router.post("/areas/:id/beat", needDevice,
  rateLimit({ windowMs: 10 * 60 * 1000, max: 120, message: "Too many updates. Wait a few minutes." }),
  wrap(async (req, res) => {
    const area = await getArea(req.params.id);
    if (!area) return res.status(404).json({ error: "Area not found." });
    if (typeof req.body.charging !== "boolean") return res.status(400).json({ error: "Missing charging state." });
    const status = req.body.charging ? "on" : "off";
    // The Android app can send the moment a change really happened (for example when the phone was offline).
    const at = Number(req.body.at);
    const now = Date.now();
    const when = Number.isFinite(at) && at <= now + 5000 && at > now - 6 * 3600 * 1000 ? Math.min(at, now) : now;
    const { rows } = await pool.query(
      "SELECT status, created_at FROM lw_reports WHERE area_id=$1 AND device=$2 AND source='auto' ORDER BY created_at DESC LIMIT 1",
      [area.id, req.device]);
    const last = rows[0];
    const lastAt = last ? +new Date(last.created_at) : null;
    const age = lastAt === null ? Infinity : when - lastAt;
    // Store a change straight away, otherwise a refresh every ~5 minutes keeps the vote alive.
    const changed = !last || last.status !== status;
    if (age > 0 && ((changed && age > 3 * 1000) || (!changed && age > 4 * 60 * 1000))) {
      await pool.query("INSERT INTO lw_reports (area_id, device, status, source, created_at) VALUES ($1,$2,$3,'auto',$4)", [area.id, req.device, status, new Date(when)]);
    }
    await pool.query("INSERT INTO lw_follows (device, area_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.device, area.id]);
    res.json({ ok: true, area: await areaSummary(area) });
  }));

// ---- my areas ----
router.get("/me", needDevice, wrap(async (req, res) => {
  const { rows } = await pool.query(
    "SELECT a.* FROM lw_follows f JOIN lw_areas a ON a.id = f.area_id WHERE f.device = $1 ORDER BY f.created_at", [req.device]);
  const areas = [];
  for (const a of rows) areas.push(await areaSummary(a));
  res.json({ areas });
}));
router.post("/follow/:id", needDevice, wrap(async (req, res) => {
  const area = await getArea(req.params.id);
  if (!area) return res.status(404).json({ error: "Area not found." });
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM lw_follows WHERE device=$1", [req.device]);
  if (rows[0].n >= 10) return res.status(400).json({ error: "You can follow up to 10 areas." });
  await pool.query("INSERT INTO lw_follows (device, area_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.device, area.id]);
  res.json({ ok: true });
}));
router.delete("/follow/:id", needDevice, wrap(async (req, res) => {
  await pool.query("DELETE FROM lw_follows WHERE device=$1 AND area_id=$2", [req.device, Number(req.params.id) || 0]);
  res.json({ ok: true });
}));

// ---- which areas in a city keep the lights on the most ----
router.get("/leaderboard", wrap(async (req, res) => {
  const state = clean(req.query.state, 40);
  const city = clean(req.query.city, 60);
  const params = [];
  let where = "TRUE";
  if (state) { params.push(state); where += ` AND state = $${params.length}`; }
  if (city) { params.push(city.toLowerCase()); where += ` AND lower(city) = $${params.length}`; }
  const { rows } = await pool.query(`SELECT * FROM lw_areas WHERE ${where} LIMIT 100`, params);
  const board = [];
  for (const a of rows) {
    const spans = power.timeline(await recentReports(a.id, 7));
    const week = power.dailyHours(spans, 7);
    const known = week.reduce((s, d) => s + d.knownHours, 0);
    const light = week.reduce((s, d) => s + d.lightHours, 0);
    if (known >= 24) board.push({ id: a.id, name: a.name, city: a.city, state: a.state, hoursPerDay: Math.round((light / known) * 24 * 10) / 10 });
  }
  board.sort((x, y) => y.hoursPerDay - x.hoursPerDay);
  res.json({ board: board.slice(0, 20) });
}));

// ---- generator cost log ----
router.get("/generator", needDevice, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, to_char(day,'YYYY-MM-DD') AS day, hours::float, litres::float, price_per_litre::float
     FROM lw_gen_logs WHERE device=$1 ORDER BY day DESC, id DESC LIMIT 200`, [req.device]);
  const months = {};
  for (const r of rows) {
    const m = r.day.slice(0, 7);
    months[m] = months[m] || { month: m, litres: 0, cost: 0, hours: 0 };
    months[m].litres += r.litres; months[m].hours += r.hours; months[m].cost += r.litres * r.price_per_litre;
  }
  const list = Object.values(months).sort((a, b) => b.month.localeCompare(a.month)).map((m) => ({
    ...m, litres: Math.round(m.litres * 10) / 10, hours: Math.round(m.hours * 10) / 10, cost: Math.round(m.cost),
  }));
  res.json({ entries: rows.map((r) => ({ ...r, cost: Math.round(r.litres * r.price_per_litre) })), months: list });
}));
router.post("/generator", needDevice, wrap(async (req, res) => {
  const day = String(req.body.day || "");
  const hours = Number(req.body.hours), litres = Number(req.body.litres), price = Number(req.body.price_per_litre);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return res.status(400).json({ error: "Pick a date." });
  if (!(hours >= 0 && hours <= 24)) return res.status(400).json({ error: "Hours must be between 0 and 24." });
  if (!(litres >= 0 && litres <= 500)) return res.status(400).json({ error: "Litres must be between 0 and 500." });
  if (!(price >= 0 && price <= 100000)) return res.status(400).json({ error: "Enter the price per litre in naira." });
  const { rows } = await pool.query(
    "INSERT INTO lw_gen_logs (device, day, hours, litres, price_per_litre) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [req.device, day, hours, litres, price]);
  res.status(201).json({ id: rows[0].id });
}));
router.delete("/generator/:id", needDevice, wrap(async (req, res) => {
  await pool.query("DELETE FROM lw_gen_logs WHERE id=$1 AND device=$2", [Number(req.params.id) || 0, req.device]);
  res.json({ ok: true });
}));

// Remove everything tied to this phone.
router.delete("/me", needDevice, wrap(async (req, res) => {
  await pool.query("DELETE FROM lw_follows WHERE device=$1", [req.device]);
  await pool.query("DELETE FROM lw_gen_logs WHERE device=$1", [req.device]);
  await pool.query("DELETE FROM lw_reports WHERE device=$1", [req.device]);
  res.json({ ok: true });
}));

module.exports = { router };
