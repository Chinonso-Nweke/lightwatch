// Browser test on a phone-sized screen. Needs the server running on BASE.
const { chromium } = require("playwright");
const { Pool } = require("pg");
require("dotenv").config();
const base = process.env.BASE || "http://localhost:3200";
const OUT = process.env.OUT || "/tmp/lw-shots";
require("fs").mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) fails++; };
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query("TRUNCATE lw_reports, lw_follows, lw_gen_logs, lw_areas RESTART IDENTITY CASCADE");
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  // Pretend to be an Android phone whose charger can be plugged and unplugged.
  await ctx.addInitScript(() => {
    const bat = new EventTarget(); bat.charging = true; window.__bat = bat;
    navigator.getBattery = () => Promise.resolve(bat);
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/429/.test(m.text())) errors.push(m.text()); });
  await page.goto(base);
  await page.waitForSelector("text=Find or add my area");
  ok(true, "first visit shows the welcome screen");
  await page.screenshot({ path: OUT + "/1-welcome.png" });

  await page.click("text=Find or add my area");
  await page.waitForSelector("#city");
  await page.fill("#city", "enugu");
  await page.fill("#name", "ifo layout, abakpa");
  await page.click("#add");
  await page.waitForSelector("text=What is it like right now?");
  ok(/Ifo Layout/.test(await page.textContent("body")), "area created and opened");
  ok(/No recent reports/.test(await page.textContent("body")), "new area shows no recent reports");

  await page.click("#roff");
  await page.waitForSelector("text=No light");
  ok(/No light/.test(await page.textContent(".hero")), "after reporting OFF the street shows no light");
  ok(/Low confidence/.test(await page.textContent(".hero")), "single report is low confidence");
  await page.click("#ron");
  await page.waitForSelector("text=You can report again");
  ok(true, "second report within a minute is politely refused");
  // Pretend neighbours reported a recent history.
  const { rows } = await pool.query("SELECT id FROM lw_areas");
  const id = rows[0].id;
  const hist = [["a","on",700],["b","on",650],["a","off",420],["b","off",400],["c","off",390],["a","on",200],["b","on",190],["c","on",185],["d","on",60],["a","off",20],["b","off",15],["c","off",10]];
  for (const [d, s, m] of hist) await pool.query("INSERT INTO lw_reports (area_id, device, status, created_at) VALUES ($1,$2,$3, now() - ($4||' minutes')::interval)", [id, d, s, String(m)]);
  await page.reload();
  await page.waitForSelector(".hero");
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + "/2-area-dark.png", fullPage: true });
  ok(/Recent changes/.test(await page.textContent("body")) && (await page.$$(".event")).length >= 3, "history shows several changes");
  ok((await page.$$(".heat i")).length === 24, "24-hour heat strip drawn");

  // automatic sensor mode
  await page.click("#sens-on");
  await page.waitForSelector("text=Automatic mode is ON");
  await page.waitForTimeout(800);
  let st = (await pool.query("SELECT status, source FROM lw_reports WHERE source='auto' ORDER BY created_at DESC LIMIT 1")).rows[0];
  ok(st && st.status === "on", "sensor phone on the charger reports light ON by itself");
  await page.waitForTimeout(3500);
  await page.evaluate(() => { __bat.charging = false; __bat.dispatchEvent(new Event("chargingchange")); });
  await page.waitForTimeout(800);
  st = (await pool.query("SELECT status FROM lw_reports WHERE source='auto' ORDER BY created_at DESC LIMIT 1")).rows[0];
  ok(st && st.status === "off", "unplugging reports light OFF by itself");
  await page.click(".tabs >> text=My areas");
  await page.waitForSelector(".area");
  ok(/Ifo Layout/.test(await page.textContent("body")), "area is in my areas");
  await page.screenshot({ path: OUT + "/3-home.png" });

  await page.click(".tabs >> text=Generator");
  await page.waitForSelector("#g-add");
  await page.fill("#g-hours", "5"); await page.fill("#g-litres", "4"); await page.fill("#g-price", "1100");
  await page.click("#g-add");
  await page.waitForSelector("text=By month");
  ok(/₦4,400/.test(await page.textContent("body")), "generator cost shows ₦4,400 for 4 L at ₦1,100");
  await page.screenshot({ path: OUT + "/4-generator.png", fullPage: true });

  await page.click(".tabs >> text=Find");
  await page.waitForSelector("#q");
  await page.fill("#q", "ifo");
  await page.waitForSelector("#results .area");
  ok(true, "search finds the area");

  await page.click(".tabs >> text=Ranking");
  await page.waitForSelector("h1");
  await page.screenshot({ path: OUT + "/5-ranking.png" });

  await page.click(".tabs >> text=Settings");
  await page.click("[data-theme=light]");
  await page.waitForTimeout(300);
  ok((await page.getAttribute("html", "data-theme")) === "light", "light theme switches on");
  await page.goto(base + "/#/area/" + id);
  await page.waitForSelector(".hero");
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + "/6-area-light.png", fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!overflow, "no sideways scrolling on a 390px phone");
  ok(errors.length === 0, "no browser errors " + errors.join(" | "));
  await browser.close(); await pool.end();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("CRASH", e.message); process.exit(1); });
