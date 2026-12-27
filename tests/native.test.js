// Tests the web screens the way they run inside the Android app: a fake Capacitor + PowerWatch plugin and a fake GPS.
// Needs the server running on BASE (started with GEO_URL pointing at a mock) and the mock on port 3299.
const { chromium } = require("playwright");
const { Pool } = require("pg");
const http = require("http");
require("dotenv").config();
const base = process.env.BASE || "http://localhost:3200";
let fails = 0;
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) fails++; };
const mock = http.createServer((q, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ address: { state: "Enugu State", city: "Enugu", suburb: "Abakpa Nike" } })); }).listen(3299);
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query("TRUNCATE lw_reports, lw_follows, lw_gen_logs, lw_areas RESTART IDENTITY CASCADE");
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 6.4584, longitude: 7.5464 }, permissions: ["geolocation"] });
  await ctx.addInitScript(() => {
    window.__pw = { calls: [], state: { enabled: false, areaId: 0, charging: true, lastOk: 0, pending: 0, unrestricted: false } };
    window.Capacitor = {
      isNativePlatform: () => true,
      registerPlugin: () => ({
        enable: async (o) => { window.__pw.calls.push(["enable", o]); Object.assign(window.__pw.state, { enabled: true, areaId: o.areaId, lastOk: Date.now() }); return window.__pw.state; },
        disable: async () => { window.__pw.calls.push(["disable"]); window.__pw.state.enabled = false; return window.__pw.state; },
        status: async () => window.__pw.state,
        allowBackground: async () => { window.__pw.calls.push(["allowBackground"]); return { already: false }; },
      }),
    };
    // A real Android WebView has no battery API for the page to use; make sure the page does not rely on it.
    delete navigator.getBattery;
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(base);
  await page.click("text=Find or add my area");
  await page.waitForSelector("#gps");
  await page.click("#gps");
  await page.waitForFunction(() => document.querySelector("#city").value === "Enugu");
  ok((await page.inputValue("#name")) === "Abakpa Nike" && (await page.inputValue("#state")) === "Enugu", "GPS fills state, town and area");
  ok(/You seem to be in Abakpa Nike/.test(await page.textContent("#gpsmsg")), "shows what it found");
  await page.click("#add");
  await page.waitForSelector("text=What is it like right now?");
  ok(/Turn on automatic mode/.test(await page.textContent("body")), "app shows the background automatic mode card");
  ok(!/Chrome on an Android/.test(await page.textContent("body")), "no 'use Chrome' message inside the app");
  await page.click("#sens-on");
  await page.waitForSelector("#pw-status");
  const calls = await page.evaluate(() => window.__pw.calls);
  const en = calls.find((c) => c[0] === "enable");
  ok(en && en[1].areaId === 1 && /^https?:\/\//.test(en[1].api || "http://x") && typeof en[1].device === "string" && en[1].device.length >= 20, "enable is called with area, server address and device id");
  ok(en && en[1].areaName === "Abakpa Nike", "area name is passed for the notification");
  await page.waitForFunction(() => /Charging now/.test(document.querySelector("#pw-status").textContent));
  ok(/Keep it running/.test(await page.textContent("#pw-bg")), "offers the keep-it-running button when Android may sleep the app");
  await page.click("#pw-bg");
  ok((await page.evaluate(() => window.__pw.calls)).some((c) => c[0] === "allowBackground"), "keep-it-running asks Android");
  await page.click("#sens-off");
  await page.waitForSelector("#sens-on");
  ok((await page.evaluate(() => window.__pw.calls)).some((c) => c[0] === "disable"), "turning off stops the background watcher");
  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  await pool.end();
  mock.close();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
  process.exit(fails ? 1 : 0);
})();
