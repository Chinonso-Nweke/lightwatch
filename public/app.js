(() => {
  const API = String(window.LIGHTWATCH_API || "").replace(/\/$/, "") + "/api";
  const API_ROOT = String(window.LIGHTWATCH_API || "").replace(/\/$/, "");
  // Inside the Android app, a background service watches the charger even when the app is closed.
  const NATIVE = !!(window.Capacitor && typeof Capacitor.isNativePlatform === "function" && Capacitor.isNativePlatform());
  const PW = NATIVE ? Capacitor.registerPlugin("PowerWatch") : null;
  const app = document.getElementById("app");
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const naira = (n) => "₦" + Math.round(n).toLocaleString("en-NG");
  const BOLT = '<svg class="bolt" viewBox="0 0 512 512"><path d="M290 40 140 292h104l-30 180 158-262H264z"/></svg>';
  const ICON = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>',
    find: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
    board: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 20V10M12 20V4M18 20v-7"/></svg>',
    gen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8h13v10H4zM17 11h3v4h-3M8 5h5M7 18v2M14 18v2"/></svg>',
    me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
  };

  // ---- anonymous device id, kept only on this phone ----
  function deviceId() {
    let id = localStorage.getItem("lw_device");
    if (!id) {
      const b = new Uint8Array(24);
      crypto.getRandomValues(b);
      id = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
      localStorage.setItem("lw_device", id);
    }
    return id;
  }
  async function api(path, opts = {}) {
    let r;
    try {
      r = await fetch(API + path, {
        method: opts.method || "GET",
        headers: { "Content-Type": "application/json", "X-Device": deviceId() },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch {
      throw new Error("No connection. Check your data and try again.");
    }
    let j = {};
    try { j = await r.json(); } catch {}
    if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
    return j;
  }

  // ---- theme ----
  const THEMES = ["auto", "dark", "light"];
  function applyTheme() {
    const t = localStorage.getItem("lw_theme") || "auto";
    const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = dark ? "#0d1514" : "#f3f7f6";
  }
  applyTheme();

  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  const ago = (iso) => {
    if (!iso) return "";
    const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    const h = Math.floor(m / 60);
    if (h < 24) return h + "h " + (m % 60 ? (m % 60) + "m " : "") + "ago";
    return Math.floor(h / 24) + " day" + (h >= 48 ? "s" : "") + " ago";
  };
  const dur = (min) => (min >= 60 ? Math.floor(min / 60) + "h " + (min % 60 ? (min % 60) + "m" : "") : min + " min").trim();
  const clock = (iso) => new Date(iso).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", hour12: true });
  const word = { on: "Light is ON", off: "No light", unknown: "No recent reports" };
  const conf = { high: "High confidence", medium: "Medium confidence", low: "Low confidence: 1 neighbour reported", none: "" };

  function shell(inner, tab) {
    const link = (h, id, label) => `<a href="${h}" class="${tab === id ? "on" : ""}">${ICON[id]}${label}</a>`;
    app.innerHTML = `<div class="wrap">
      <header class="bar"><a class="brand" href="#/"><svg viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0d1514"/><path d="M290 64 150 288h98l-26 160 140-224h-98z" fill="#ffd54a"/></svg>LightWatch</a>
      <span class="grow"></span></header>${inner}</div>
      <nav class="tabs">${link("#/", "home", "My areas")}${link("#/find", "find", "Find")}${link("#/board", "board", "Ranking")}${link("#/gen", "gen", "Generator")}${link("#/me", "me", "Settings")}</nav>`;
  }
  const areaCard = (a) => `<div class="card area ${a.status}" data-go="#/area/${a.id}"><span class="dot"></span><div class="grow"><b>${esc(a.name)}</b><span class="muted small">${esc(a.city)}, ${esc(a.state)}${a.lastReportAt ? " · updated " + ago(a.lastReportAt) : ""}</span></div><span class="pill ${a.status}">${a.status === "on" ? "ON" : a.status === "off" ? "OFF" : "?"}</span></div>`;
  function bindGo() { app.querySelectorAll("[data-go]").forEach((el) => (el.onclick = () => (location.hash = el.dataset.go))); }

  // ---- views ----
  async function viewHome() {
    shell('<p class="muted">Loading…</p>', "home");
    const { areas } = await api("/me");
    watch(areas);
    if (!areas.length) {
      shell(`<div class="card empty-state"><div class="big">⚡</div><h1>Is there light?</h1>
        <p class="muted">Tell your neighbours when the light goes or comes back, and see what they say. It takes one tap.</p>
        <p><button class="primary" data-go="#/find">Find or add my area</button></p></div>`, "home");
      return bindGo();
    }
    shell(`<h1>My areas</h1>${areas.map(areaCard).join("")}<button class="ghost" data-go="#/find">+ Add another area</button>`, "home");
    bindGo();
  }

  async function viewArea(id) {
    shell('<p class="muted">Loading…</p>', "home");
    const [d, me] = await Promise.all([api("/areas/" + id), api("/me")]);
    const following = me.areas.some((a) => a.id === Number(id));
    const L = d.live;
    const max = Math.max(12, ...d.week.map((x) => x.lightHours));
    const bars = d.week.map((x) => {
      const day = new Date(x.date + "T12:00:00").toLocaleDateString("en-NG", { weekday: "short" });
      const enough = x.knownHours >= 4;
      return `<div class="col"><span class="val">${enough ? x.lightHours : ""}</span><div class="bar ${enough ? "" : "empty"}" style="height:${enough ? Math.max(3, (x.lightHours / max) * 78) : 3}px"></div><span class="lbl">${day}</span></div>`;
    }).join("");
    const heat = d.pattern.map((p, h) => {
      const bg = p === null ? "var(--line)" : `color-mix(in srgb, var(--on) ${p}%, var(--off))`;
      return `<i title="${h}:00, light ${p === null ? "unknown" : p + "% of the time"}" style="background:${bg}"></i>`;
    }).join("");
    const events = d.events.length ? d.events.map((e) => `<div class="event"><span><b style="color:var(--${e.status === "on" ? "on" : "off"})">${e.status === "on" ? "Light on" : "No light"}</b> <span class="muted">from ${clock(e.from)}</span></span><span class="muted">${dur(e.minutes)}</span></div>`).join("") : '<p class="muted small">No history yet. It builds up as people report.</p>';
    shell(`
      <p class="muted small"><a href="#/" class="muted">‹ My areas</a></p>
      <div class="card hero ${L.status}">${BOLT}<div class="state">${word[L.status]}</div>
        <div class="muted">${esc(d.area.name)}, ${esc(d.area.city)}</div>
        <div class="muted small">${L.since ? "Since " + clock(L.since) + " (" + ago(L.since) + ")" : "Be the first to report."}${conf[L.confidence] ? " · " + conf[L.confidence] : ""}</div></div>
      <div class="card"><h2>What is it like right now?</h2>
        <div class="report"><button class="b-on" id="ron">💡 Light is ON</button><button class="b-off" id="roff">🌑 Light is OFF</button></div>
        <p class="muted small" style="margin:10px 0 0">Anonymous. One report per minute per phone.</p></div>
      <div class="card"><h2>This street</h2><div class="stats">
        <div class="stat"><b>${d.avgLightHoursPerDay ?? "–"}${d.avgLightHoursPerDay !== null ? " h" : ""}</b><span class="muted small">average light per day (7 days)</span></div>
        <div class="stat"><b>${d.chanceNow === null ? "–" : d.chanceNow + "%"}</b><span class="muted small">chance of light at this hour</span></div></div></div>
      <div class="card"><h2>Hours of light, last 7 days</h2><div class="bars">${bars}</div></div>
      <div class="card"><h2>When the light usually comes</h2><div class="heat">${heat}</div>
        <div class="heat-lbl"><span>12am</span><span>6am</span><span>12pm</span><span>6pm</span><span>11pm</span></div>
        <p class="muted small" style="margin:8px 0 0">Green means light is usually on, red means usually off, grey means not enough reports yet.</p></div>
      <div class="card"><h2>Recent changes</h2>${events}</div>
      <div class="card"><h2>Is your DisCo keeping its promise?</h2><p class="muted small" style="margin-top:0">Cuts per day, longest outage and hours against your Band, with a sheet you can print or share.</p><a href="#/report/${id}"><button class="primary">Open the power report</button></a></div>
      ${sensorCard(id)}
      <p><button class="ghost ${following ? "danger" : ""}" id="fol">${following ? "Stop following this area" : "Follow this area"}</button></p>`, "home");
    const rep = async (status) => {
      try { await api(`/areas/${id}/report`, { method: "POST", body: { status } }); toast("Thanks! Your report helps your neighbours."); viewArea(id); }
      catch (e) { toast(e.message); }
    };
    $("#ron").onclick = () => rep("on");
    $("#roff").onclick = () => rep("off");
    const son = $("#sens-on"), soff = $("#sens-off");
    if (son) son.onclick = async () => {
      if (NATIVE) {
        try { await nativeEnable(id, d.area.name); toast("Automatic mode is on."); } catch (e) { toast("Could not start: " + (e.message || e)); }
        return viewArea(id);
      }
      localStorage.setItem("lw_sensor", String(id)); stopSensorLoop(); await startSensor(); toast("Automatic mode is on. Keep this phone plugged in."); viewArea(id);
    };
    const pws = $("#pw-status");
    if (pws && NATIVE) {
      PW.status().then((st) => {
        const el = $("#pw-status"); if (!el) return;
        const bits = [st.charging ? "Charging now, so the light is on." : "On battery now, so the light is off."];
        bits.push(st.lastOk ? "Last update sent " + ago(st.lastOk) + "." : "No update sent yet.");
        if (st.pending) bits.push(st.pending + " change(s) waiting for a connection.");
        if (!st.unrestricted) bits.push("Tap Keep it running so Android does not put it to sleep.");
        el.textContent = bits.join(" ");
      }).catch(() => {});
      $("#pw-bg").onclick = () => PW.allowBackground();
    }
    if (soff) soff.onclick = () => { stopSensor(); toast("Automatic mode is off."); viewArea(id); };
    $("#fol").onclick = async () => { try { await api("/follow/" + id, { method: following ? "DELETE" : "POST" }); viewArea(id); } catch (e) { toast(e.message); } };
  }

  async function viewFind() {
    const states = (await api("/states")).states;
    const saved = localStorage.getItem("lw_state") || "Enugu";
    shell(`<h1>Find your area</h1>
      <div class="card"><h2>Do not want to type?</h2><p class="muted small" style="margin-top:0">LightWatch can work out your area from your location. Only a rough spot is used and it is not saved.</p>
        <button class="primary" id="gps">📍 Use my location</button><p class="muted small" id="gpsmsg" style="margin:8px 0 0"></p></div>
      <div class="card"><label>State</label><select id="state">${states.map((s) => `<option ${s === saved ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
      <label>Search by area, street or town</label><input id="q" placeholder="e.g. Ifo Layout" autocomplete="off">
      <div id="results" style="margin-top:12px"></div></div>
      <div class="card"><h2>Not listed? Add it</h2>
        <label>Town or city</label><input id="city" placeholder="e.g. Enugu">
        <label>Area, estate or street</label><input id="name" placeholder="e.g. Ifo Layout, Abakpa Nike">
        <p class="err" id="err"></p><button class="primary" id="add">Add my area</button></div>`, "find");
    const run = async () => {
      if (!$("#state")) return; // the person has already moved to another screen
      const st = $("#state").value; localStorage.setItem("lw_state", st);
      const { areas } = await api(`/areas?state=${encodeURIComponent(st)}&q=${encodeURIComponent($("#q").value)}`);
      if (!$("#results")) return;
      $("#results").innerHTML = areas.length ? areas.map(areaCard).join("") : '<p class="muted small">Nothing yet. Add your area below.</p>';
      bindGo();
    };
    let tm; $("#q").oninput = () => { clearTimeout(tm); tm = setTimeout(run, 250); };
    $("#state").onchange = run; run();
    $("#gps").onclick = () => {
      const msg = (t) => { const m = $("#gpsmsg"); if (m) m.textContent = t; };
      if (!navigator.geolocation) return msg("This phone cannot share its location here. Pick your area from the list.");
      msg("Finding you…");
      navigator.geolocation.getCurrentPosition(async (pos) => {
        try {
          const g = await api(`/geo?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`);
          if (!$("#state")) return;
          if (g.state) { $("#state").value = g.state; localStorage.setItem("lw_state", g.state); }
          $("#city").value = g.city || ""; $("#name").value = g.name || "";
          $("#q").value = ""; run();
          msg(g.state && g.city ? `You seem to be in ${g.name || g.city}, ${g.city}, ${g.state}. If an area below matches, tap it. Otherwise check the boxes and tap Add my area.` : "We could not tell the exact area. Please fill in the boxes below.");
          $("#add").scrollIntoView({ behavior: "smooth", block: "center" });
        } catch (e) { msg(e.message); }
      }, (err) => msg(err && err.code === 1 ? "Location is turned off for LightWatch. Allow it in your phone settings, or pick your area from the list." : "Could not get your location. Pick your area from the list."),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
    };
    $("#add").onclick = async () => {
      $("#err").textContent = "";
      try {
        const { area } = await api("/areas", { method: "POST", body: { state: $("#state").value, city: $("#city").value, name: $("#name").value } });
        location.hash = "#/area/" + area.id;
      } catch (e) { $("#err").textContent = e.message; }
    };
  }

  // ---- power report and proof sheet ----
  const BANDS = { A: 20, B: 16, C: 12, D: 8, E: 4 };
  const hh = (h) => (h === 0 ? "12am" : h < 12 ? h + "am" : h === 12 ? "12pm" : h - 12 + "pm");
  async function viewReport(id) {
    shell('<p class="muted">Loading…</p>', "home");
    const days = [7, 14, 30].includes(Number(localStorage.getItem("lw_rdays"))) ? Number(localStorage.getItem("lw_rdays")) : 7;
    const band = BANDS[localStorage.getItem("lw_band")] ? localStorage.getItem("lw_band") : "C";
    const q = await api(`/areas/${id}/quality?days=${days}`);
    const promise = BANDS[band];
    // a day counts only when most of it is known, and its light is scaled to 24 hours
    const rows = q.list.map((d) => {
      const enough = d.knownHours >= 12;
      const light = enough ? Math.round((d.lightHours / d.knownHours) * 24 * 10) / 10 : null;
      return { ...d, enough, light, gap: light === null ? null : Math.round((promise - light) * 10) / 10 };
    });
    const good = rows.filter((r) => r.enough);
    const avg = good.length ? Math.round((good.reduce((a, r) => a + r.light, 0) / good.length) * 10) / 10 : null;
    const missed = good.filter((r) => r.light < promise).length;
    const cuts = good.reduce((a, r) => a + r.cuts, 0);
    const longest = good.reduce((a, r) => Math.max(a, r.longestOffMin), 0);
    const worst = q.worstHours.length ? q.worstHours.map(hh).join(", ") : "not enough data yet";
    const a = q.area;
    const verdict = avg === null ? "Not enough data yet. A phone left on the charger fills this in within a day or two."
      : avg >= promise ? `Over ${good.length} day${good.length > 1 ? "s" : ""} the light averaged ${avg} hours a day, which meets Band ${band} (${promise} hours).`
      : `Over ${good.length} day${good.length > 1 ? "s" : ""} the light averaged ${avg} hours a day. Band ${band} promises ${promise}. That is ${Math.round((promise - avg) * 10) / 10} hours a day short, and ${missed} of ${good.length} days fell below the promise.`;
    const day = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" });
    shell(`
      <p class="muted small noprint"><a href="#/area/${id}" class="muted">‹ Back to ${esc(a.name)}</a></p>
      <div id="sheet"><h1>Power report: ${esc(a.name)}, ${esc(a.city)}, ${esc(a.state)}</h1>
      <p class="muted small">Last ${days} days. Made ${new Date(q.generatedAt).toLocaleString("en-NG")} from ${q.devices} phone${q.devices === 1 ? "" : "s"} reporting. Days with less than 12 hours of data are left out.</p>
      <div class="card noprint"><label>Which Band does your DisCo say your feeder is on?</label>
        <select id="band">${Object.keys(BANDS).map((b) => `<option value="${b}" ${b === band ? "selected" : ""}>Band ${b}: at least ${BANDS[b]} hours a day</option>`).join("")}</select>
        <label>Period</label><select id="rdays">${[7, 14, 30].map((n) => `<option value="${n}" ${n === days ? "selected" : ""}>Last ${n} days</option>`).join("")}</select></div>
      <div class="card"><p style="margin:0;font-size:1.05rem"><b>${esc(verdict)}</b></p></div>
      <div class="card"><div class="stats">
        <div class="stat"><b>${avg === null ? "–" : avg + " h"}</b><span class="muted small">average light per day</span></div>
        <div class="stat"><b>${good.length ? cuts : "–"}</b><span class="muted small">separate cuts</span></div>
        <div class="stat"><b>${good.length ? dur(longest) : "–"}</b><span class="muted small">longest outage</span></div></div>
        <p class="muted small" style="margin:10px 0 0">Light usually fails around: ${esc(worst)}.</p></div>
      <div class="card"><h2>Day by day</h2><div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Day</th><th>Light</th><th>vs Band ${band}</th><th>Cuts</th><th>Longest outage</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${esc(day(r.date))}</td>${r.enough ? `<td>${r.light} h</td><td style="color:var(--${r.gap > 0 ? "off" : "on"})">${r.gap > 0 ? "-" + r.gap + " h" : "met"}</td><td>${r.cuts}${r.shortCuts ? ` <span class="muted">(${r.shortCuts} brief)</span>` : ""}</td><td>${dur(r.longestOffMin)}</td>` : '<td colspan="4" class="muted">not enough data</td>'}</tr>`).join("")}
      </tbody></table></div>
      <p class="muted small" style="margin:10px 0 0">Brief cuts are under 5 minutes. A flicker of a minute or two is counted as part of the same cut. Light hours come from phones left on a charger and from neighbours' reports, so they are an estimate, not a meter reading.</p></div></div>
      <div class="card noprint"><div class="report"><button class="primary" id="print">Print or save as PDF</button><button class="ghost" id="csv">Download spreadsheet</button></div></div>`, "home");
    $("#band").onchange = (e) => { localStorage.setItem("lw_band", e.target.value); viewReport(id); };
    $("#rdays").onchange = (e) => { localStorage.setItem("lw_rdays", e.target.value); viewReport(id); };
    $("#print").onclick = () => window.print();
    $("#csv").onclick = () => {
      const lines = [["Day", "Light hours (scaled to 24h)", "Band " + band + " promise", "Shortfall hours", "Cuts", "Brief cuts", "Longest outage minutes"].join(",")]
        .concat(good.map((r) => [r.date, r.light, promise, Math.max(0, r.gap), r.cuts, r.shortCuts, r.longestOffMin].join(",")));
      const a2 = document.createElement("a");
      a2.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
      a2.download = `lightwatch-${a.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${days}days.csv`;
      document.body.appendChild(a2); a2.click(); a2.remove();
    };
  }

  async function viewBoard() {
    const me = await api("/me");
    const base = me.areas[0];
    const state = base ? base.state : localStorage.getItem("lw_state") || "Enugu";
    const city = base ? base.city : "";
    shell('<p class="muted">Loading…</p>', "board");
    const { board } = await api(`/leaderboard?state=${encodeURIComponent(state)}&city=${encodeURIComponent(city)}`);
    shell(`<h1>Who gets the most light?</h1><p class="muted">${esc(city ? city + ", " : "")}${esc(state)}: average hours of light per day over the last week. Areas need a day of reports to appear.</p>
      <div class="card">${board.length ? board.map((b, i) => `<div class="list-item" data-go="#/area/${b.id}" style="cursor:pointer"><span class="row"><span class="rank">${i + 1}</span><span><b>${esc(b.name)}</b><br><span class="muted small">${esc(b.city)}</span></span></span><b>${b.hoursPerDay} h</b></div>`).join("") : '<p class="muted">No rankings yet. Report the light in your area to get this started.</p>'}</div>`, "board");
    bindGo();
  }

  async function viewGen() {
    shell('<p class="muted">Loading…</p>', "gen");
    const d = await api("/generator");
    const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    const last = d.entries[0];
    shell(`<h1>Generator costs</h1><p class="muted">Write down what you burn on fuel to see what power cuts really cost you.</p>
      ${d.months.length ? `<div class="card"><h2>By month</h2>${d.months.map((m) => `<div class="list-item"><span><b>${new Date(m.month + "-02").toLocaleDateString("en-NG", { month: "long", year: "numeric" })}</b><br><span class="muted small">${m.litres} litres · ${m.hours} hours</span></span><b>${naira(m.cost)}</b></div>`).join("")}</div>` : ""}
      <div class="card"><h2>Add a day</h2>
        <label>Date</label><input type="date" id="g-day" value="${today}" max="${today}">
        <label>Hours the generator ran</label><input type="number" id="g-hours" inputmode="decimal" min="0" max="24" step="0.5" placeholder="e.g. 5">
        <label>Litres of fuel used</label><input type="number" id="g-litres" inputmode="decimal" min="0" step="0.1" placeholder="e.g. 4">
        <label>Price per litre (₦)</label><input type="number" id="g-price" inputmode="decimal" min="0" value="${last ? last.price_per_litre : ""}" placeholder="e.g. 1100">
        <p class="err" id="g-err"></p><button class="primary" id="g-add">Save</button></div>
      ${d.entries.length ? `<div class="card"><h2>Recent entries</h2>${d.entries.slice(0, 15).map((e) => `<div class="list-item"><span><b>${new Date(e.day + "T12:00:00").toLocaleDateString("en-NG", { day: "numeric", month: "short" })}</b><br><span class="muted small">${e.hours} h · ${e.litres} L at ${naira(e.price_per_litre)}</span></span><span class="row"><b>${naira(e.cost)}</b><button class="ghost danger" data-del="${e.id}" aria-label="Delete">✕</button></span></div>`).join("")}</div>` : ""}`, "gen");
    $("#g-add").onclick = async () => {
      $("#g-err").textContent = "";
      try {
        await api("/generator", { method: "POST", body: { day: $("#g-day").value, hours: $("#g-hours").value, litres: $("#g-litres").value, price_per_litre: $("#g-price").value } });
        toast("Saved."); viewGen();
      } catch (e) { $("#g-err").textContent = e.message; }
    };
    app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => { if (confirm("Delete this entry?")) { await api("/generator/" + b.dataset.del, { method: "DELETE" }); viewGen(); } }));
  }

  function viewMe() {
    const theme = localStorage.getItem("lw_theme") || "auto";
    const notif = "Notification" in window ? Notification.permission : "unsupported";
    shell(`<h1>Settings</h1>
      <div class="card"><h2>Look</h2><div class="row">${THEMES.map((t) => `<button class="${t === theme ? "primary" : ""}" data-theme="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</div></div>
      <div class="card"><h2>Alerts</h2>
        <p class="muted small">Get a notification when the light changes in an area you follow. Works while LightWatch is open on your phone.</p>
        ${notif === "unsupported" ? '<p class="muted small">Your browser does not support alerts.</p>' : notif === "granted" ? '<p class="small">Alerts are on.</p>' : '<button id="notif">Turn on alerts</button>'}</div>
      <div class="card"><h2>Privacy</h2><p class="muted small">There is no sign-up. Your phone has a random code that is only stored as a scrambled hash. Reports are anonymous.</p>
        <button class="ghost danger" id="wipe">Delete everything I have reported and saved</button></div>
      <p class="muted small" style="text-align:center">LightWatch v0.1</p>`, "me");
    app.querySelectorAll("[data-theme]").forEach((b) => (b.onclick = () => { localStorage.setItem("lw_theme", b.dataset.theme); applyTheme(); viewMe(); }));
    const n = $("#notif"); if (n) n.onclick = async () => { await Notification.requestPermission(); viewMe(); };
    $("#wipe").onclick = async () => { if (confirm("Delete your reports, followed areas and generator log? This cannot be undone.")) { await api("/me", { method: "DELETE" }); toast("Deleted."); location.hash = "#/"; viewHome(); } };
  }


  // ---- light sensor mode: a phone left on the charger reports power automatically ----
  const canSense = "getBattery" in navigator;
  let sensorOn = false, sensorBattery = null, sensorTimer = null, wakeLock = null;
  async function sendBeat() {
    const id = localStorage.getItem("lw_sensor");
    if (!id || !sensorBattery) return;
    try { await api(`/areas/${id}/beat`, { method: "POST", body: { charging: sensorBattery.charging } }); localStorage.setItem("lw_sensor_last", String(Date.now())); } catch {}
  }
  async function nativeEnable(id, name) {
    await PW.enable({ api: API_ROOT, device: deviceId(), areaId: Number(id), areaName: name || "" });
    localStorage.setItem("lw_sensor", String(id));
  }
  async function startSensor() {
    if (NATIVE) {
      // Make sure the background watcher is running if this phone is already set up.
      const id = localStorage.getItem("lw_sensor");
      if (id) { try { const st = await PW.status(); if (!st.enabled) await nativeEnable(id, ""); } catch {} }
      return;
    }
    if (sensorOn || !canSense || !localStorage.getItem("lw_sensor")) return;
    try { sensorBattery = await navigator.getBattery(); } catch { return; }
    sensorOn = true;
    sensorBattery.addEventListener("chargingchange", sendBeat);
    sendBeat();
    sensorTimer = setInterval(sendBeat, 5 * 60 * 1000);
    try { wakeLock = await navigator.wakeLock.request("screen"); } catch {}
    document.addEventListener("visibilitychange", async () => {
      if (document.visibilityState === "visible" && localStorage.getItem("lw_sensor")) { sendBeat(); try { wakeLock = await navigator.wakeLock.request("screen"); } catch {} }
    });
  }
  function stopSensorLoop() { clearInterval(sensorTimer); sensorOn = false; if (sensorBattery) sensorBattery.removeEventListener("chargingchange", sendBeat); }
  function stopSensor() {
    localStorage.removeItem("lw_sensor");
    if (NATIVE) { try { PW.disable(); } catch {} return; }
    clearInterval(sensorTimer); sensorOn = false;
    if (sensorBattery) sensorBattery.removeEventListener("chargingchange", sendBeat);
    try { wakeLock && wakeLock.release(); } catch {}
  }
  function sensorCard(areaId) {
    const mine = localStorage.getItem("lw_sensor");
    if (NATIVE) {
      if (mine === String(areaId)) {
        return `<div class="card"><h2>Automatic mode is ON</h2><p class="small">This phone reports by itself when the charger is plugged in or removed, even when the app is closed.</p>
          <p class="muted small" id="pw-status">Checking…</p><button class="ghost" id="pw-bg" style="margin-right:8px">Keep it running</button><button class="ghost danger" id="sens-off">Turn off</button></div>`;
      }
      return `<div class="card"><h2>Automatic mode</h2><p class="muted small">Nobody has to tap anything. When you plug in or unplug this phone, LightWatch tells your area the light came or went, even when the app is closed.</p>
        ${mine ? '<p class="muted small">This phone is already watching another area. Turning this on moves it here.</p>' : ""}<button class="primary" id="sens-on">Turn on automatic mode</button></div>`;
    }
    if (!canSense) return `<div class="card"><h2>Automatic mode</h2><p class="muted small">Use Chrome on an Android phone to turn a phone left on the charger into a light sensor. iPhones do not allow this in the browser yet.</p></div>`;
    if (mine === String(areaId)) {
      const charging = sensorBattery ? sensorBattery.charging : null;
      return `<div class="card"><h2>Automatic mode is ON</h2><p class="small">This phone is the light sensor for this area. ${charging === null ? "" : charging ? "It is charging, so the light is on." : "It is on battery, so the light is off."}</p>
        <p class="muted small">Leave it plugged in and keep LightWatch open on this screen. It sends an update every few minutes and when you plug or unplug it.</p><button class="ghost danger" id="sens-off">Turn off</button></div>`;
    }
    return `<div class="card"><h2>Automatic mode</h2><p class="muted small">Do not want to tap? Leave a phone plugged in at home with LightWatch open and it tells your neighbours when the light goes and comes back, with no effort from you.</p>
      ${mine ? '<p class="muted small">This phone is already the sensor for another area. Turning this on moves it here.</p>' : ""}<button class="primary" id="sens-on">Use this phone as the light sensor</button></div>`;
  }

  // ---- alerts while the app is open ----
  let known = {}, timer;
  function watch(areas) {
    for (const a of areas) known[a.id] = a.status;
    clearInterval(timer);
    if (!areas.length) return;
    timer = setInterval(async () => {
      try {
        const { areas: now } = await api("/me");
        for (const a of now) {
          const before = known[a.id];
          if (before && before !== a.status && a.status !== "unknown" && "Notification" in window && Notification.permission === "granted") {
            new Notification(a.status === "on" ? "💡 Light is back in " + a.name : "🌑 Light has gone in " + a.name, { body: a.city + ", " + a.state, icon: "/icon.svg" });
          }
          known[a.id] = a.status;
        }
      } catch {}
    }, 60000);
  }

  // ---- router ----
  async function route() {
    const h = location.hash || "#/";
    try {
      let m;
      if ((m = h.match(/^#\/area\/(\d+)$/))) await viewArea(m[1]);
      else if ((m = h.match(/^#\/report\/(\d+)$/))) await viewReport(m[1]);
      else if (h === "#/find") await viewFind();
      else if (h === "#/board") await viewBoard();
      else if (h === "#/gen") await viewGen();
      else if (h === "#/me") viewMe();
      else await viewHome();
    } catch (e) {
      shell(`<div class="card empty-state"><p class="err">${esc(e.message)}</p><button id="retry">Try again</button></div>`, "home");
      $("#retry").onclick = route;
    }
    bindGo();
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  startSensor();
  route();
})();
