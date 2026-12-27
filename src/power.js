// The maths of "is the light on?" Kept free of the database so it can be tested on its own.
const MIN = 60 * 1000;
const VOTE_WINDOW = 45 * MIN; // a report counts for this long
const STALE_AFTER = 3 * 60 * MIN; // with no report for this long, we say "unknown"

// Each device's latest report inside the window votes. Newer votes weigh more.
function vote(reports, at) {
  const latest = new Map();
  for (const r of reports) {
    const t = +new Date(r.created_at);
    if (t > at || at - t > VOTE_WINDOW) continue;
    const prev = latest.get(r.device);
    if (!prev || t > prev.t) latest.set(r.device, { t, status: r.status, auto: r.source === "auto" });
  }
  let on = 0, off = 0, devices = 0;
  for (const v of latest.values()) {
    // A phone left plugged in as a light sensor is steadier than a one-off tap, so it counts double.
    const k = v.auto ? 2 : 1;
    const w = k * Math.exp(-(at - v.t) / (VOTE_WINDOW / 2));
    devices += k;
    if (v.status === "on") on += w; else off += w;
  }
  return { on, off, devices };
}

function confidenceFor(devices) {
  if (devices >= 4) return "high";
  if (devices >= 2) return "medium";
  if (devices === 1) return "low";
  return "none";
}

// reports: array of { device, status, created_at } in any order. Returns the live picture.
function liveStatus(reports, now = Date.now()) {
  const sorted = [...reports].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  const last = sorted[sorted.length - 1];
  const lastAt = last ? +new Date(last.created_at) : 0;
  const v = vote(sorted, now);
  let status = "unknown";
  if (v.devices > 0 && v.on !== v.off) status = v.on > v.off ? "on" : "off";
  else if (last && now - lastAt <= STALE_AFTER) status = last.status;
  if (!last || now - lastAt > STALE_AFTER) status = "unknown";

  // Walk back to find when the current status began.
  const tl = timeline(sorted, now);
  const cur = tl.length ? tl[tl.length - 1] : null;
  const since = status !== "unknown" && cur && cur.status === status ? cur.from : null;
  return {
    status,
    confidence: status === "unknown" ? "none" : confidenceFor(v.devices),
    devices: v.devices,
    lastReportAt: last ? new Date(lastAt).toISOString() : null,
    since: since ? new Date(since).toISOString() : null,
  };
}

// Turn raw reports into spans of known state: [{status, from, to}], where "to" is the end
// of the span (the next flip, or the last report plus the staleness limit, or now).
function timeline(reports, now = Date.now()) {
  const sorted = [...reports].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  const spans = [];
  let state = null;
  let lastSeen = 0;
  for (let i = 0; i < sorted.length; i++) {
    const t = +new Date(sorted[i].created_at);
    // Close the current span if nobody reported for too long before this report.
    if (state && t - lastSeen > STALE_AFTER) {
      spans[spans.length - 1].to = lastSeen + STALE_AFTER;
      state = null;
    }
    const v = vote(sorted.slice(0, i + 1), t);
    const next = v.on === v.off ? (state || sorted[i].status) : v.on > v.off ? "on" : "off";
    if (next !== state) {
      if (state) spans[spans.length - 1].to = t;
      spans.push({ status: next, from: t, to: null });
      state = next;
    }
    lastSeen = t;
  }
  if (spans.length) {
    const open = spans[spans.length - 1];
    if (open.to === null) open.to = state ? Math.min(now, lastSeen + STALE_AFTER) : now;
  }
  return spans.filter((s) => s.to > s.from);
}

// Hours of light per local day (Nigeria is UTC+1, no daylight saving) for the last `days` days.
function dailyHours(spans, days, now = Date.now(), tzMin = 60) {
  const DAY = 24 * 60 * MIN;
  const startOfToday = Math.floor((now + tzMin * MIN) / DAY) * DAY - tzMin * MIN;
  const out = [];
  for (let d = days - 1; d >= 0; d--) {
    const from = startOfToday - d * DAY;
    const to = Math.min(from + DAY, now);
    let on = 0, known = 0;
    for (const s of spans) {
      const a = Math.max(s.from, from), b = Math.min(s.to, to);
      if (b > a) { known += b - a; if (s.status === "on") on += b - a; }
    }
    const date = new Date(from + tzMin * MIN).toISOString().slice(0, 10);
    out.push({ date, lightHours: round(on / 3600000), knownHours: round(known / 3600000) });
  }
  return out;
}

// For each hour of the day, how often was the light on (only counting time we know about)?
function hourlyPattern(spans, days, now = Date.now(), tzMin = 60) {
  const HOUR = 60 * MIN;
  const from = now - days * 24 * HOUR;
  const on = Array(24).fill(0), known = Array(24).fill(0);
  for (const s of spans) {
    let t = Math.max(s.from, from);
    const end = Math.min(s.to, now);
    while (t < end) {
      const hourEnd = Math.floor((t + tzMin * MIN) / HOUR) * HOUR + HOUR - tzMin * MIN;
      const seg = Math.min(hourEnd, end) - t;
      const h = new Date(t + tzMin * MIN).getUTCHours();
      known[h] += seg;
      if (s.status === "on") on[h] += seg;
      t += seg;
    }
  }
  // Fewer than 3 hours of knowledge for an hour of the day is too thin to quote.
  return on.map((o, h) => (known[h] >= 3 * HOUR ? Math.round((o / known[h]) * 100) : null));
}

// Cuts per local day. A brief "on" blip (under 2 minutes) between two outages is treated as the same outage,
// so a flickering supply is not counted as dozens of separate cuts.
function quality(spans, days, now = Date.now(), tzMin = 60) {
  const BLIP = 2 * MIN, SHORT = 5 * MIN, DAY = 24 * 60 * MIN;
  const merged = [];
  for (const s of spans) {
    const prev = merged[merged.length - 1];
    if (prev && prev.status === s.status) { prev.to = s.to; continue; }
    merged.push({ ...s });
  }
  // remove short "on" blips that sit between two "off" spans
  for (let i = 1; i < merged.length - 1; i++) {
    const m = merged[i];
    if (m.status === "on" && m.to - m.from < BLIP && merged[i - 1].status === "off" && merged[i + 1].status === "off") {
      merged[i - 1].to = merged[i + 1].to; merged.splice(i, 2); i--;
    }
  }
  const startOfToday = Math.floor((now + tzMin * MIN) / DAY) * DAY - tzMin * MIN;
  const hours = dailyHours(spans, days, now, tzMin);
  return hours.map((h, idx) => {
    const from = startOfToday - (days - 1 - idx) * DAY, to = Math.min(from + DAY, now);
    let cuts = 0, shortCuts = 0, longest = 0;
    for (const s of merged) {
      if (s.status !== "off") continue;
      if (s.from >= from && s.from < to) { cuts++; if (s.to - s.from < SHORT) shortCuts++; }
      const len = Math.min(s.to, to) - Math.max(s.from, from);
      if (len > longest) longest = len;
    }
    return { ...h, cuts, shortCuts, longestOffMin: Math.round(longest / MIN) };
  });
}

function round(n) { return Math.round(n * 10) / 10; }

module.exports = { liveStatus, timeline, dailyHours, hourlyPattern, quality, confidenceFor, VOTE_WINDOW, STALE_AFTER };
