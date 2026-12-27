// API test. Needs the server running (npm start) with a throwaway database.
const base = process.env.BASE || "http://localhost:3200";
const { Pool } = require("pg");
require("dotenv").config();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let fails = 0;
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) fails++; };
const dev = (n) => "test-device-" + String(n).padStart(10, "0") + "abcdefghij";
async function call(method, path, device, body) {
  const r = await fetch(base + "/api" + path, { method, headers: { "Content-Type": "application/json", ...(device ? { "X-Device": device } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { s: r.status, j };
}
(async () => {
  await pool.query("TRUNCATE lw_reports, lw_follows, lw_gen_logs, lw_areas RESTART IDENTITY CASCADE");
  ok((await call("GET", "/health")).j.ok, "health");
  ok((await call("GET", "/states")).j.states.length === 37, "37 states incl. FCT");

  let r = await call("POST", "/areas", null, { state: "Enugu", city: "enugu", name: "ifo layout" });
  ok(r.s === 400, "creating an area without a device id is refused");
  r = await call("POST", "/areas", dev(1), { state: "Nowhere", city: "x", name: "y" });
  ok(r.s === 400, "unknown state refused");
  r = await call("POST", "/areas", dev(1), { state: "Enugu", city: "enugu", name: "ifo layout" });
  ok(r.s === 201 && r.j.area.name === "Ifo Layout" && r.j.area.city === "Enugu", "area created with tidy names");
  const id = r.j.area.id;
  ok(r.j.area.status === "unknown" && r.j.area.confidence === "none", "new area starts unknown");
  r = await call("POST", "/areas", dev(2), { state: "Enugu", city: "ENUGU", name: "Ifo  Layout" });
  ok(r.j.area.id === id, "same area typed differently is not duplicated");

  r = await call("POST", `/areas/${id}/report`, dev(1), { status: "maybe" });
  ok(r.s === 400, "bad status refused");
  r = await call("POST", `/areas/${id}/report`, dev(1), { status: "off" });
  ok(r.s === 201 && r.j.area.status === "off" && r.j.area.confidence === "low", "one report: off, low confidence");
  r = await call("POST", `/areas/${id}/report`, dev(1), { status: "on" });
  ok(r.s === 429, "same phone cannot report again within 90 seconds");
  r = await call("POST", `/areas/${id}/report`, dev(2), { status: "off" });
  ok(r.j.area.status === "off" && r.j.area.confidence === "medium", "two phones agree: medium confidence");
  for (const n of [3, 4]) await call("POST", `/areas/${id}/report`, dev(n), { status: "off" });
  r = await call("GET", `/areas/${id}`);
  ok(r.j.live.status === "off" && r.j.live.confidence === "high" && r.j.live.devices === 4, "four phones: high confidence");

  // Backdate history: light on for a day, then off, to test stats.
  await pool.query("TRUNCATE lw_reports");
  const insert = (area, d, s, minAgo) => pool.query("INSERT INTO lw_reports (area_id, device, status, created_at) VALUES ($1,$2,$3, now() - ($4||' minutes')::interval)", [area, d, s, String(minAgo)]);
  for (const [dv, st, ago] of [["h1","on",600],["h1","on",500],["h1","on",400],["h1","on",300],["h1","off",200],["h1","off",150],["h2","off",140],["h1","on",30],["h2","on",20]]) await insert(id, dv, st, ago);
  r = await call("GET", `/areas/${id}`);
  ok(r.j.live.status === "on", "live status follows the newest agreement");
  ok(r.j.events.length >= 3 && r.j.events[0].status === "on", "event list is newest first");
  ok(r.j.week.length === 7 && r.j.week.some((d) => d.lightHours > 0), "7-day chart has light hours");
  ok(r.j.pattern.length === 24, "24-hour pattern present");

  r = await call("GET", "/areas?state=Enugu&q=ifo");
  ok(r.j.areas.length === 1, "search finds the area");
  r = await call("POST", `/follow/${id}`, dev(9));
  r = await call("GET", "/me", dev(9));
  ok(r.j.areas.length === 1, "follow shows in my areas");
  await call("DELETE", `/follow/${id}`, dev(9));
  ok((await call("GET", "/me", dev(9))).j.areas.length === 0, "unfollow works");

  r = await call("POST", "/generator", dev(1), { day: "2026-12-20", hours: 5, litres: 4, price_per_litre: 1100 });
  ok(r.s === 201, "generator entry saved");
  await call("POST", "/generator", dev(1), { day: "2026-12-21", hours: 3, litres: 2.5, price_per_litre: 1100 });
  r = await call("POST", "/generator", dev(1), { day: "2026-12-22", hours: 30, litres: 1, price_per_litre: 1 });
  ok(r.s === 400, "30 hours in a day refused");
  r = await call("GET", "/generator", dev(1));
  ok(r.j.months[0].cost === 7150 && r.j.months[0].litres === 6.5, "monthly cost adds up (6.5 L x N1,100 = N7,150)");
  ok((await call("GET", "/generator", dev(2))).j.entries.length === 0, "another phone cannot see my generator log");
  await call("DELETE", `/generator/${r.j.entries[0].id}`, dev(2));
  ok((await call("GET", "/generator", dev(1))).j.entries.length === 2, "another phone cannot delete my entries");
  await call("DELETE", `/generator/${r.j.entries[0].id}`, dev(1));
  ok((await call("GET", "/generator", dev(1))).j.entries.length === 1, "I can delete my own entry");

  // automatic sensor
  await pool.query("TRUNCATE lw_reports");
  r = await call("POST", `/areas/${id}/beat`, dev(5), { charging: "yes" });
  ok(r.s === 400, "beat needs a true/false charging state");
  r = await call("POST", `/areas/${id}/beat`, dev(5), { charging: true });
  ok(r.s === 200 && r.j.area.status === "on" && r.j.area.confidence === "medium", "one sensor phone charging: light on, medium confidence");
  await call("POST", `/areas/${id}/beat`, dev(5), { charging: true });
  let n = (await pool.query("SELECT count(*)::int n FROM lw_reports WHERE source='auto'")).rows[0].n;
  ok(n === 1, "repeat beats within minutes do not pile up rows");
  await pool.query("UPDATE lw_reports SET created_at = now() - interval '2 minutes'");
  r = await call("POST", `/areas/${id}/beat`, dev(5), { charging: false });
  ok(r.j.area.status === "off", "unplugged: light is off straight away");
  n = (await pool.query("SELECT count(*)::int n FROM lw_reports WHERE source='auto'")).rows[0].n;
  ok(n === 2, "a change is stored");

  r = await call("GET", "/leaderboard?state=Enugu&city=Enugu");
  ok(Array.isArray(r.j.board), "leaderboard responds");
  r = await call("DELETE", "/me", dev(1));
  ok((await call("GET", "/generator", dev(1))).j.entries.length === 0, "delete my data removes generator log");
  await pool.end();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
  process.exit(fails ? 1 : 0);
})();
