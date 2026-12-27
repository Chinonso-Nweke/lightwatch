// Seeds days of flickery power and checks the report numbers and page.
const { chromium } = require("playwright");
const { Pool } = require("pg");
require("dotenv").config();
const base = process.env.BASE || "http://localhost:3200";
let fails = 0;
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) fails++; };
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query("TRUNCATE lw_reports, lw_follows, lw_gen_logs, lw_areas RESTART IDENTITY CASCADE");
  const { rows: [a] } = await pool.query("INSERT INTO lw_areas (state,city,name,key) VALUES ('Enugu','Enugu','Ifo Layout','enugu|enugu|ifo layout') RETURNING id");
  const now = Date.now(), M = 60000;
  for (let t = now - 5 * 24 * 60 * M; t <= now; t += 5 * M) {
    const mod = Math.floor(((t + 60 * M) / M) % 1440); // local minute of day
    let on = !(mod >= 120 && mod < 420);              // a 5 hour cut every night
    if (mod >= 600 && mod < 610) on = false;          // and a 10 minute cut mid-morning
    await pool.query("INSERT INTO lw_reports (area_id,device,status,source,created_at) VALUES ($1,'d1',$2,'auto',$3)", [a.id, on ? "on" : "off", new Date(t)]);
  }
  const r = await (await fetch(`${base}/api/areas/${a.id}/quality?days=7`)).json();
  const full = r.list.filter((d) => d.knownHours >= 20);
  ok(full.length >= 3, "has several full days of data");
  ok(full.every((d) => d.cuts === 2), "two cuts per day, got " + full.map((d) => d.cuts));
  ok(full.every((d) => d.longestOffMin >= 290 && d.longestOffMin <= 320), "longest outage about 5 hours, got " + full.map((d) => d.longestOffMin));
  ok(r.devices === 1 && r.worstHours.length > 0, "worst hours listed");
  ok((await fetch(`${base}/api/areas/${a.id}/quality?days=999`)).status === 200, "odd day counts fall back to 7");
  ok((await fetch(`${base}/api/areas/9999/quality`)).status === 404, "unknown area is 404");

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true })).newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(base + "/#/report/" + a.id);
  await page.waitForSelector("text=Power report");
  ok(/meets Band C/.test(await page.textContent("body")), "about 19h of light meets Band C");
  await page.selectOption("#band", "A");
  await page.waitForFunction(() => /Band A promises 20/.test(document.body.textContent));
  ok(/short, and \d of \d days fell below/.test(await page.textContent("body")), "Band A: shows the shortfall");
    require("fs").mkdirSync("/tmp/lw-shots", { recursive: true });
  await page.screenshot({ path: "/tmp/lw-shots/report.png", fullPage: true });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#csv")]);
  const csv = require("fs").readFileSync(await dl.path(), "utf8");
  ok(/^Day,Light hours/.test(csv) && csv.split("\n").length > 3, "CSV downloads");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 392), "no sideways scrolling");
  ok(errors.length === 0, "no page errors " + errors.join("|"));
  await browser.close(); await pool.end();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); process.exit(fails ? 1 : 0);
})();
