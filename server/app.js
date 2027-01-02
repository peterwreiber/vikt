import { makeWithings } from "./withings.js";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openDb } from "./db.js";
import { makeAuth } from "./auth.js";
import { daySummary, weekStart, plan, ACTIVITY, PACE } from "./points.js";
import { fetchOff, parseOff } from "./off.js";
import { makePlateAnalyzer, cleanPlate } from "./plate.js";

const MEALS = new Set(["frukost", "lunch", "middag", "mellanmal"]);
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png", ".json": "application/json" };
const SEC = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" };

const addDays = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// Dagens datum i Sverige (containern kör UTC)
const todaySE = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(now);
// Genvägar skickar ibland tal som text, med komma, enhet eller flera värden ("82,4 kg") – ta första talet
const loose = (v) => { if (typeof v === "number") return v; const m = String(v ?? "").replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/-?\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(",", ".")) : null; };
// Genvägar skickar en lista hälsoexempel som rader (eller array): första värdet resp. summan
const parts = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/\r?\n/) : [v]).filter((x) => x != null && String(x).trim() !== "");
const firstLoose = (v) => { const p = parts(v); return p.length ? loose(p[0]) : null; };
const sumLoose = (v) => { const n = parts(v).map(loose); return n.length && n.every((x) => x != null) ? n.reduce((a, b) => a + b, 0) : null; };
const csvCell = (v) => { const s = v == null ? "" : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = (rows) => "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
export const BADGES = [
  ["first", "🌱", "Första steget", "Loggade din första mat"],
  ["streak3", "🔥", "Tre i rad", "Loggade 3 dagar i rad"],
  ["streak7", "🔥", "En hel vecka", "Loggade 7 dagar i rad"],
  ["streak14", "🔥", "Två veckor", "Loggade 14 dagar i rad"],
  ["streak30", "🏆", "En månad", "Loggade 30 dagar i rad"],
  ["streak100", "👑", "Hundra dagar", "Loggade 100 dagar i rad"],
  ["week", "🏅", "Veckan höll", "En hel vecka där veckopotten räckte (minst 5 dagar loggade)"],
  ["kg1", "⚖️", "Första kilot", "1 kg ner från startvikten"],
  ["kg5", "💪", "Fem kilo", "5 kg ner från startvikten"],
  ["kg10", "🌟", "Tio kilo", "10 kg ner från startvikten"],
  ["steps10k", "👟", "10 000 steg", "En dag med minst 10 000 steg"],
  ["water7", "💧", "Vattenvecka", "Nådde vattenmålet 7 dagar i rad"],
  ["recipe", "🍲", "Kocken", "Skapade ditt första recept"],
  ["fast16", "⏳", "16 timmar", "Fastade minst 16 timmar"],
  ["cheer", "👏", "Peppare", "Peppade någon i familjen"],
];
const CHEERS = ["👏", "💪", "🔥", "❤️", "🎉"];
const memberId = (email) => crypto.createHash("sha256").update("vikt-familj:" + email).digest("hex").slice(0, 12);
// längsta och nuvarande svit (i dagar) ur sorterade datum; nuvarande räknas från idag eller igår
function streaks(dates, today) {
  let longest = 0, run = 0, prev = null;
  for (const d of dates) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; longest = Math.max(longest, run); prev = d; }
  const set = new Set(dates); let cur = 0, d = set.has(today) ? today : addDays(today, -1);
  while (set.has(d)) { cur++; d = addDays(d, -1); }
  return { current: cur, longest, today: set.has(today) };
}
const num = (v, min, max) => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

export function createApp({ db, auth, publicDir, offFetch = fetchOff, plate = null, plateLimit = 30, now = () => new Date(), withings: wconf = {}, publicUrl = null }) {
  const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SEC }); res.end(JSON.stringify(obj)); };
  const body = (req, max = 10000) => new Promise((ok, bad) => { let s = ""; req.on("data", (c) => { s += c; if (s.length > max) { bad(new Error("big")); req.destroy(); } });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });

  function day(email, date) {
    const prof = db.getProfile(email), ws = weekStart(date), all = db.entriesFor(email, ws, addDays(ws, 6));
    const per = (d) => all.filter((e) => e.date === d).reduce((s, e) => s + e.points, 0);
    const week = Array.from({ length: 7 }, (_, i) => { const d = addDays(ws, i); return { date: d, points: per(d) }; });
    const prior = week.filter((w) => w.date < date).map((w) => w.points);
    const y = addDays(date, -1), yEntries = y < ws ? db.entriesFor(email, y, y) : all.filter((e) => e.date === y);
    const yesterday = Object.fromEntries([...MEALS].map((k) => [k, yEntries.filter((e) => e.meal === k).map((e) => e.name)]).filter(([, v]) => v.length));
    return { date, profile: prof, entries: all.filter((e) => e.date === date), yesterday, daily: db.getDaily(email, date),
      summary: { ...daySummary(per(date), prof.daily, prior, prof.weekly), budget: prof.daily, weekly: prof.weekly }, week };
  }

  function weekSummary(email, date) {
    const prof = db.getProfile(email), ws = weekStart(date), we = addDays(ws, 6);
    const entries = db.entriesFor(email, ws, we), dailies = db.dailyRange(email, ws, we), weights = db.weights(email);
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i), es = entries.filter((e) => e.date === d), dl = dailies.find((x) => x.date === d);
      return { date: d, points: es.reduce((a, e) => a + e.points, 0), logged: es.length > 0, water: dl?.water ?? 0, steps: dl?.steps ?? null };
    });
    const logged = days.filter((d) => d.logged), total = days.reduce((a, d) => a + d.points, 0);
    const over = days.reduce((a, d) => a + Math.max(0, d.points - prof.daily), 0);
    const inWeek = weights.filter((w) => w.date >= ws && w.date <= we), before = weights.filter((w) => w.date < ws).pop();
    const endW = inWeek[inWeek.length - 1] ?? null, startW = before ?? inWeek[0] ?? null;
    const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const stepDays = days.filter((d) => d.steps != null);
    return { weekStart: ws, weekEnd: we, days, budget: prof.daily, weekly: prof.weekly, total, daysLogged: logged.length,
      daysWithin: logged.filter((d) => d.points <= prof.daily).length, weeklyUsed: Math.min(over, prof.weekly), weeklyOver: Math.max(0, over - prof.weekly),
      weight: endW ? { end: endW.kg, change: startW && startW !== endW ? Math.round((endW.kg - startW.kg) * 10) / 10 : null } : null,
      avgSteps: avg(stepDays.map((d) => d.steps)), stepsGoalDays: stepDays.filter((d) => d.steps >= prof.steps_goal).length,
      avgWater: days.some((d) => d.water) ? Math.round((days.reduce((a, d) => a + d.water, 0) / 7) * 10) / 10 : null, water_goal: prof.water_goal, steps_goal: prof.steps_goal };
  }

  function achievements(email, award = true) {
    const prof = db.getProfile(email), dates = db.loggedDates(email), s = streaks(dates, todaySE(now()));
    const keys = [];
    if (dates.length) keys.push("first");
    for (const n of [3, 7, 14, 30, 100]) if (s.longest >= n) keys.push("streak" + n);
    const curWs = weekStart(todaySE(now()));
    const weeks = [...new Set(dates.map((d) => weekStart(d)))].filter((w) => w < curWs);
    if (weeks.some((w) => { const x = weekSummary(email, w); return x.daysLogged >= 5 && x.weeklyOver === 0; })) keys.push("week");
    const ws = db.weights(email), start = prof.start_w ?? ws[0]?.kg;
    if (start && ws.length) { const lost = start - Math.min(...ws.map((w) => w.kg)); for (const n of [1, 5, 10]) if (lost >= n - 1e-9) keys.push("kg" + n); }
    const dl = db.dailyRange(email, "0000-01-01", "9999-12-31");
    if (dl.some((d) => d.steps >= 10000)) keys.push("steps10k");
    const wd = dl.filter((d) => d.water >= prof.water_goal).map((d) => d.date);
    if (streaks(wd, "0000-01-01").longest >= 7) keys.push("water7");
    if (db.hasRecipe(email)) keys.push("recipe");
    if (db.fasts(email, 500).some((f) => f.end - f.start >= 16 * 3600_000)) keys.push("fast16");
    if (db.cheersSent(email)) keys.push("cheer");
    const fresh = award ? db.awardBadges(email, keys) : [];
    const earned = new Map(db.badgeKeys(email).map((b) => [b.key, b.earned]));
    const show = ([key, emoji, title, desc]) => ({ key, emoji, title, desc, earned: earned.get(key) ?? null });
    return { streak: s.current, longest: s.longest, loggedToday: s.today, badges: BADGES.map(show), fresh: BADGES.filter((b) => fresh.includes(b[0])).map(show) };
  }

  // Plan-indata: validerat eller null
  function planInput(o) {
    const year = Number(todaySE(now()).slice(0, 4));
    const height = num(o.height, 120, 230), weight = num(o.weight, 30, 300), birthYear = num(o.birth_year ?? o.birthYear, 1920, year - 10);
    if (height == null || weight == null || birthYear == null) return null;
    const sex = ["k", "m"].includes(o.sex) ? o.sex : null, activity = ACTIVITY[o.activity] ? o.activity : "latt", pace = PACE[o.pace] ? o.pace : "normal";
    const goal = o.goal === undefined || o.goal === null || o.goal === "" ? null : num(o.goal, 30, 300);
    return { sex, birthYear, height, weight, activity, pace, goal, year };
  }
  // Räknar om dagspoängen efter senaste vikt när automatiken är på. Returnerar nya värdet om det ändrades.
  function autoDaily(email) {
    const p = db.getProfile(email); if (!p.auto_points || !p.height || !p.birth_year) return null;
    const ws = db.weights(email), w = ws[ws.length - 1]?.kg ?? p.start_w; if (!w) return null;
    const inp = planInput({ ...p, weight: w, goal: p.goal_w }); if (!inp) return null;
    const d = plan(inp).daily; if (d === p.daily) return null;
    db.setDailyBudget(email, d); return d;
  }

  const withings = makeWithings({ clientId: wconf.clientId, secret: wconf.secret, fetch: wconf.fetch, db, now, dateOf: todaySE, onWeights: (email) => autoDaily(email) });
  if (withings.enabled && wconf.intervalMs) setInterval(() => withings.syncAll(), wconf.intervalMs).unref();
  const withingsRedirect = (req) => (publicUrl || `https://${req.headers["x-forwarded-host"] || req.headers.host}`).replace(/\/$/, "") + "/api/hook/withings";

  function fastState(email) {
    const c = db.currentFast(email), t = now().getTime();
    return { now: t, current: c && { id: c.id, start: c.start, goal_h: c.goal_h, hours: Math.round(((t - c.start) / 3600_000) * 10) / 10 },
      history: db.fasts(email, 7).map((f) => ({ id: f.id, start: f.start, end: f.end, goal_h: f.goal_h, hours: Math.round(((f.end - f.start) / 3600_000) * 10) / 10, reached: f.end - f.start >= f.goal_h * 3600_000 })) };
  }

  function family(email) {
    const me = db.getProfile(email);
    if (!me.share) return { enabled: false, members: [], cheers: CHEERS };
    const members = db.sharers().map((p) => { const a = achievements(p.email, false);
      return { id: memberId(p.email), name: p.name || "Någon", me: p.email === email, streak: a.streak, loggedToday: a.loggedToday, badges: a.badges.filter((b) => b.earned).length }; });
    return { enabled: true, members, cheers: CHEERS };
  }

  // Svar till Genvägar: dagens läge + ev. påminnelse
  function hookToday(email) {
    const date = todaySE(now()), d = day(email, date), kcal = d.entries.reduce((a, e) => a + (e.kcal || 0), 0);
    const reminder = !d.entries.length ? "Du har inte loggat någon mat idag – glöm inte att fylla i Vikt." : "";
    return { date, logged: d.entries.length, used: d.summary.used, left: d.summary.left, budget: d.summary.budget, weeklyLeft: d.summary.weeklyLeft,
      kcal, water: d.daily.water, steps: d.daily.steps, reminder,
      text: `${d.summary.used} p idag, ${d.summary.left >= 0 ? d.summary.left + " kvar" : -d.summary.left + " över"} · veckopott ${d.summary.weeklyLeft}` };
  }

  async function hook(req, res, email, p) {
    const m = req.method;
    if (p === "/api/hook/today" && m === "GET") return send(res, 200, hookToday(email));
    if (p === "/api/hook/health" && m === "POST") {
      const b = await body(req);
      const date = b.date && DATE.test(String(b.date).slice(0, 10)) ? String(b.date).slice(0, 10) : todaySE(now());
      const saved = {};
      if (parts(b.weight).length) {
        let kg = firstLoose(b.weight);
        if (kg != null && kg > 400 && kg < 400000) kg = kg / 1000; // gram → kg
        if (kg == null || kg < 20 || kg > 400) return send(res, 400, { error: "weight" });
        db.saveWeight(email, date, Math.round(kg * 10) / 10); saved.weight = Math.round(kg * 10) / 10;
        const nd = autoDaily(email); if (nd) saved.daily = nd;
      }
      if (parts(b.steps).length) {
        const s = sumLoose(b.steps); if (s == null || s < 0 || s > 200000) return send(res, 400, { error: "steps" });
        db.setDaily(email, date, { steps: Math.round(s), src: "hälsa" }); saved.steps = Math.round(s);
      }
      return send(res, 200, { ok: true, saved, ...hookToday(email) });
    }
    return send(res, 404, { error: "not_found" });
  }

  async function api(req, res, email, p) {
    const m = req.method;
    if (p === "/api/extras" && m === "GET") {
      const a = achievements(email), prof = db.getProfile(email);
      return send(res, 200, { streak: a.streak, loggedToday: a.loggedToday, fresh: a.fresh, cheers: db.unseenCheers(email), fast: prof.fasting ? fastState(email) : null });
    }
    if (p === "/api/achievements" && m === "GET") return send(res, 200, achievements(email));
    if (p === "/api/plan" && m === "GET") {
      const inp = planInput(Object.fromEntries(new URL(req.url, "http://x").searchParams));
      return inp ? send(res, 200, plan(inp)) : send(res, 400, { error: "invalid" });
    }
    if (p === "/api/quick" && m === "POST") {
      const b = await body(req), pts = num(b.points, 0, 200), kcal = b.kcal === "" || b.kcal == null ? null : num(b.kcal, 0, 10000);
      if (!DATE.test(b.date || "") || !MEALS.has(b.meal) || pts == null || (b.kcal != null && b.kcal !== "" && kcal == null)) return send(res, 400, { error: "invalid" });
      return send(res, 201, db.addQuick(email, { date: b.date, meal: b.meal, name: b.name, points: pts, kcal }));
    }
    if (p === "/api/recipes" && m === "GET") return send(res, 200, db.recipes(email));
    let rm = p.match(/^\/api\/recipes(?:\/(\d+))?$/);
    if (rm && (m === "POST" || (m === "PUT" && rm[1]))) {
      const b = await body(req, 30000), name = String(b.name || "").trim(), portions = num(b.portions, 1, 100);
      if (!name || portions == null || !Array.isArray(b.items) || !b.items.length || b.items.length > 40) return send(res, 400, { error: "invalid" });
      const items = b.items.map((i) => ({ foodId: Number(i.foodId), grams: num(i.grams, 0.01, 10000) }));
      if (items.some((i) => i.grams == null)) return send(res, 400, { error: "grams" });
      const r = db.saveRecipe(email, { id: rm[1] ? Number(rm[1]) : null, name, portions, items });
      if (!r) return send(res, 400, { error: "food" });
      if (rm[1] && r.id !== Number(rm[1])) return send(res, 404, { error: "not_found" });
      return send(res, rm[1] ? 200 : 201, r);
    }
    if (rm && rm[1] && m === "DELETE") return db.deleteRecipe(email, Number(rm[1])) ? send(res, 200, { ok: true }) : send(res, 404, { error: "not_found" });
    if (p === "/api/fast" && m === "GET") return send(res, 200, fastState(email));
    if (p === "/api/fast/start" && m === "POST") {
      const b = await body(req), g = num(b.goal_h ?? 16, 1, 72); if (g == null) return send(res, 400, { error: "goal" });
      const hoursAgo = b.hoursAgo == null ? 0 : num(b.hoursAgo, 0, 24); if (hoursAgo == null) return send(res, 400, { error: "start" });
      db.startFast(email, g, now().getTime() - hoursAgo * 3600_000); return send(res, 200, fastState(email));
    }
    if (p === "/api/fast/stop" && m === "POST") { db.stopFast(email, now().getTime()); return send(res, 200, fastState(email)); }
    if ((rm = p.match(/^\/api\/fast\/(\d+)$/)) && m === "DELETE") return db.deleteFast(email, Number(rm[1])) ? send(res, 200, fastState(email)) : send(res, 404, { error: "not_found" });
    if (p === "/api/family" && m === "GET") return send(res, 200, family(email));
    if (p === "/api/family/cheer" && m === "POST") {
      const b = await body(req);
      if (!db.getProfile(email).share) return send(res, 403, { error: "not_sharing" });
      const to = db.sharers().find((s) => memberId(s.email) === b.to);
      if (!to || to.email === email || !CHEERS.includes(b.emoji)) return send(res, 400, { error: "invalid" });
      return db.cheer(email, to.email, b.emoji) ? send(res, 201, { ok: true }) : send(res, 429, { error: "limit" });
    }
    if (p === "/api/me" && m === "GET") return send(res, 200, { email, profile: db.getProfile(email), features: { photo: !!plate } });
    if (p === "/api/plate" && m === "POST") {
      if (!plate) return send(res, 404, { error: "not_enabled" });
      const since = Date.now() - 24 * 3600 * 1000;
      if (db.platesSince(email, since) >= plateLimit) return send(res, 429, { error: "limit" });
      const b = await body(req, 6_000_000);
      const mt = String(b.image || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!mt || mt[2].length < 1000) return send(res, 400, { error: "image" });
      db.logPlate(email);
      let raw; try { raw = await plate(mt[2], mt[1]); }
      catch (e) { console.error("plate", e.code || "", e.message); return send(res, e.code === "busy" ? 503 : 502, { error: e.code === "busy" ? "busy" : e.code === "blocked" ? "blocked" : "analyze_failed" }); }
      const r = cleanPlate(raw);
      const items = r.items.map((i) => { const mf = db.matchFoods(i.search || i.name, email, 4); return { ...i, candidates: mf.foods, exact: mf.exact }; });
      return send(res, 200, { items, note: r.note, left: Math.max(0, plateLimit - db.platesSince(email, since)) });
    }
    if (p === "/api/plate/entries" && m === "POST") {
      const b = await body(req, 20000);
      if (!DATE.test(b.date || "") || !MEALS.has(b.meal) || !Array.isArray(b.items) || !b.items.length || b.items.length > 12) return send(res, 400, { error: "invalid" });
      const rows = [];
      for (const it of b.items) {
        const grams = num(it.grams, 0.01, 5000); if (grams == null) return send(res, 400, { error: "grams" });
        const f = it.foodId ? db.getFood(Number(it.foodId), email) : it.estimate ? db.addPhotoFood(email, { name: it.name, ...it.estimate }) : null;
        if (!f) return send(res, 400, { error: "food" });
        rows.push({ f, grams });
      }
      return send(res, 201, rows.map(({ f, grams }) => db.addEntry(email, { date: b.date, meal: b.meal, foodId: f.id, grams })));
    }
    if (p === "/api/profile" && m === "PUT") {
      const b = await body(req);
      const daily = num(b.daily, 5, 80), weekly = num(b.weekly, 0, 200);
      if (daily == null || weekly == null) return send(res, 400, { error: "budget" });
      const w = (v) => (v === null || v === "" || v === undefined ? null : num(v, 20, 400));
      const opt = (v, min, max) => (v === null || v === "" || v === undefined ? undefined : num(v, min, max));
      const water_goal = opt(b.water_goal, 1, 30), steps_goal = opt(b.steps_goal, 500, 100000);
      if (water_goal === null || steps_goal === null) return send(res, 400, { error: "goals" });
      const flag = (v) => (v === undefined ? undefined : !!v);
      const year = Number(todaySE(now()).slice(0, 4));
      const body2 = { height: opt(b.height, 120, 230), birth_year: opt(b.birth_year, 1920, year - 10) };
      if (body2.height === null || body2.birth_year === null) return send(res, 400, { error: "body" });
      if (b.sex !== undefined && ![null, "", "k", "m"].includes(b.sex)) return send(res, 400, { error: "sex" });
      if (b.activity !== undefined && b.activity !== null && !ACTIVITY[b.activity]) return send(res, 400, { error: "activity" });
      if (b.pace !== undefined && b.pace !== null && !PACE[b.pace]) return send(res, 400, { error: "pace" });
      db.saveProfile(email, { name: b.name, daily: Math.round(daily), weekly: Math.round(weekly), start_w: w(b.start_w), goal_w: w(b.goal_w),
        water_goal: water_goal && Math.round(water_goal), steps_goal: steps_goal && Math.round(steps_goal), share: flag(b.share), fasting: flag(b.fasting),
        height: body2.height, birth_year: body2.birth_year && Math.round(body2.birth_year), sex: b.sex === undefined ? undefined : b.sex || null,
        activity: b.activity, pace: b.pace, auto_points: flag(b.auto_points) });
      autoDaily(email);
      return send(res, 200, db.getProfile(email));
    }
    if (p === "/api/foods" && m === "GET") return send(res, 200, db.searchFoods(new URL(req.url, "http://x").searchParams.get("q") || "", email));
    if (p === "/api/recent" && m === "GET") return send(res, 200, db.recentFoods(email, 12));
    if (p === "/api/custom-foods" && m === "POST") {
      const b = await body(req);
      if (!String(b.name || "").trim()) return send(res, 400, { error: "name" });
      if (b.points != null && b.points !== "" && num(b.points, 0, 100) == null) return send(res, 400, { error: "points" });
      return send(res, 201, db.addCustomFood(email, b));
    }
    let mm = p.match(/^\/api\/barcode\/([^/]+)$/);
    if (mm && m === "GET") {
      const code = mm[1]; if (!/^\d{8,14}$/.test(code)) return send(res, 400, { error: "barcode" });
      const have = db.findBarcode(code, email); if (have) return send(res, 200, have);
      let d; try { d = await offFetch(code); } catch (e) { console.error("OFF", e.message); return send(res, 502, { error: "lookup_failed" }); }
      const f = parseOff(d); if (!f) return send(res, 404, { error: "not_found" });
      return send(res, 200, db.addBarcodeFood(code, f));
    }
    mm = p.match(/^\/api\/day\/([\d-]+)$/);
    if (mm && m === "GET") return DATE.test(mm[1]) ? send(res, 200, day(email, mm[1])) : send(res, 400, { error: "date" });
    if (p === "/api/entries" && m === "POST") {
      const b = await body(req), grams = num(b.grams, 0.01, 5000);
      if (!DATE.test(b.date || "") || !MEALS.has(b.meal) || grams == null) return send(res, 400, { error: "invalid" });
      const e = db.addEntry(email, { date: b.date, meal: b.meal, foodId: Number(b.foodId), grams });
      return e ? send(res, 201, e) : send(res, 400, { error: "food" });
    }
    if ((mm = p.match(/^\/api\/entries\/(\d+)$/)) && m === "PUT") {
      const b = await body(req), quick = b.points !== undefined;
      const grams = quick ? 1 : num(b.grams, 0.01, 5000), pts = quick ? num(b.points, 0, 200) : null;
      const kcal = !quick || b.kcal === undefined ? undefined : b.kcal === "" || b.kcal === null ? null : num(b.kcal, 0, 10000);
      if (grams == null || !MEALS.has(b.meal) || (quick && (pts == null || kcal === null && b.kcal !== "" && b.kcal !== null))) return send(res, 400, { error: "invalid" });
      const e = db.updateEntry(email, Number(mm[1]), quick ? { meal: b.meal, points: pts, name: b.name, kcal } : { grams, meal: b.meal });
      return e ? send(res, 200, e) : send(res, 404, { error: "not_found" });
    }
    if ((mm = p.match(/^\/api\/food\/(\d+)$/)) && m === "GET") { const f = db.getFood(Number(mm[1]), email); return f ? send(res, 200, f) : send(res, 404, { error: "not_found" }); }
    if ((mm = p.match(/^\/api\/daily\/([\d-]+)$/)) && m === "PUT") {
      if (!DATE.test(mm[1])) return send(res, 400, { error: "date" });
      const b = await body(req), upd = {};
      if (b.water !== undefined) { const w = num(b.water, 0, 50); if (w == null) return send(res, 400, { error: "water" }); upd.water = Math.round(w); }
      if (b.steps !== undefined) { const s = b.steps === null || b.steps === "" ? null : num(b.steps, 0, 200000); if (s === null && b.steps !== null && b.steps !== "") return send(res, 400, { error: "steps" }); upd.steps = s == null ? null : Math.round(s); }
      return send(res, 200, db.setDaily(email, mm[1], upd));
    }
    if ((mm = p.match(/^\/api\/summary\/([\d-]+)$/)) && m === "GET") return DATE.test(mm[1]) ? send(res, 200, weekSummary(email, mm[1])) : send(res, 400, { error: "date" });
    if (p === "/api/withings" && m === "GET") return send(res, 200, withings.status(email));
    if (p === "/api/withings/connect" && m === "POST") { if (!withings.enabled) return send(res, 404, { error: "disabled" }); return send(res, 200, { url: withings.authUrl(email, withingsRedirect(req)) }); }
    if (p === "/api/withings/sync" && m === "POST") {
      if (!withings.status(email).connected) return send(res, 404, { error: "not_connected" });
      try { const r = await withings.sync(email); return send(res, 200, { saved: r.saved, daily: autoDaily(email), ...withings.status(email) }); }
      catch (e) { return send(res, 502, { error: "withings", ...withings.status(email) }); }
    }
    if (p === "/api/withings" && m === "DELETE") { withings.disconnect(email); return send(res, 200, withings.status(email)); }
    if (p === "/api/health-token" && m === "GET") return send(res, 200, { token: db.hookTokenInfo(email), shortcut: process.env.HEALTH_SHORTCUT_URL || null });
    if (p === "/api/health-token" && m === "POST") return send(res, 201, { token: db.createHookToken(email) });
    if (p === "/api/health-token" && m === "DELETE") { db.deleteHookToken(email); return send(res, 200, { ok: true }); }
    if ((p === "/api/export/dagbok.csv" || p === "/api/export/dagar.csv") && m === "GET") {
      let rows;
      if (p.endsWith("dagbok.csv")) rows = [["Datum", "Måltid", "Livsmedel", "Mängd", "Poäng", "kcal"], ...db.allEntries(email).map((e) => [e.date, e.meal, e.food_name, String(e.grams).replace(".", ","), e.points, e.kcal])];
      else {
        const es = db.allEntries(email), ws = db.weights(email), ds = db.dailyRange(email, "0000-01-01", "9999-12-31");
        const dates = [...new Set([...es.map((e) => e.date), ...ws.map((w) => w.date), ...ds.map((d) => d.date)])].sort();
        rows = [["Datum", "Poäng", "kcal", "Vatten (glas)", "Steg", "Vikt (kg)"], ...dates.map((d) => { const x = es.filter((e) => e.date === d), dl = ds.find((y) => y.date === d), w = ws.find((y) => y.date === d);
          return [d, x.reduce((a, e) => a + e.points, 0), x.reduce((a, e) => a + (e.kcal || 0), 0) || "", dl?.water || "", dl?.steps ?? "", w ? String(w.kg).replace(".", ",") : ""]; })];
      }
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="vikt-${p.split("/").pop()}"`, "Cache-Control": "no-store", ...SEC });
      return res.end(csv(rows));
    }
    if (p === "/api/entries/copy" && m === "POST") {
      const b = await body(req);
      if (!DATE.test(b.from || "") || !DATE.test(b.to || "") || !MEALS.has(b.meal)) return send(res, 400, { error: "invalid" });
      return send(res, 201, db.copyMeal(email, b.from, b.to, b.meal));
    }
    if (p === "/api/meals" && m === "GET") return send(res, 200, db.savedMeals(email));
    if (p === "/api/meals" && m === "POST") {
      const b = await body(req, 20000), name = String(b.name || "").trim();
      if (!name) return send(res, 400, { error: "name" });
      let items;
      if (b.date !== undefined || b.meal !== undefined) {
        if (!DATE.test(b.date || "") || !MEALS.has(b.meal)) return send(res, 400, { error: "invalid" });
        items = db.mealItemsFromDay(email, b.date, b.meal);
      } else {
        if (!Array.isArray(b.items)) return send(res, 400, { error: "invalid" });
        items = b.items.map((i) => ({ foodId: Number(i.foodId), grams: num(i.grams, 0.01, 5000) }));
        if (items.some((i) => i.grams == null)) return send(res, 400, { error: "grams" });
      }
      if (items.length > 30) return send(res, 400, { error: "invalid" });
      const saved = db.saveMeal(email, name, items);
      return saved ? send(res, 201, saved) : send(res, 400, { error: "empty" });
    }
    if ((mm = p.match(/^\/api\/meals\/(\d+)$/)) && m === "DELETE") return db.deleteSavedMeal(email, Number(mm[1])) ? send(res, 200, { ok: true }) : send(res, 404, { error: "not_found" });
    if ((mm = p.match(/^\/api\/meals\/(\d+)\/add$/)) && m === "POST") {
      const b = await body(req);
      if (!DATE.test(b.date || "") || !MEALS.has(b.meal)) return send(res, 400, { error: "invalid" });
      const out = db.addSavedMeal(email, Number(mm[1]), b.date, b.meal);
      return out ? send(res, 201, out) : send(res, 404, { error: "not_found" });
    }
    if ((mm = p.match(/^\/api\/entries\/(\d+)$/)) && m === "DELETE") return db.deleteEntry(email, Number(mm[1])) ? send(res, 200, { ok: true }) : send(res, 404, { error: "not_found" });
    if (p === "/api/weights" && m === "GET") return send(res, 200, db.weights(email));
    if (p === "/api/weights" && m === "POST") {
      const b = await body(req), kg = num(b.kg, 20, 400);
      if (!DATE.test(b.date || "") || kg == null) return send(res, 400, { error: "invalid" });
      db.saveWeight(email, b.date, Math.round(kg * 10) / 10); return send(res, 201, { ok: true, daily: autoDaily(email) });
    }
    if ((mm = p.match(/^\/api\/weights\/([\d-]+)$/)) && m === "DELETE") return db.deleteWeight(email, mm[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: "not_found" });
    return send(res, 404, { error: "not_found" });
  }

  function file(req, res, p) {
    const rel = p === "/" ? "/index.html" : p;
    const full = path.normalize(path.join(publicDir, rel));
    if (!full.startsWith(publicDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404, SEC); return res.end("Hittades inte"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(full)] || "application/octet-stream", "Cache-Control": /\.(html|js|css|webmanifest)$/.test(rel) ? "no-cache" : "public, max-age=300", ...SEC });
    fs.createReadStream(full).pipe(res);
  }

  return http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/healthz") return send(res, 200, { ok: true });
    if (p === "/api/hook/withings") { // OAuth-återanrop från Withings (ingen Access-inloggning här)
      const q = new URL(req.url, "http://x").searchParams;
      if (!q.get("code") || !q.get("state")) return send(res, 200, { ok: true });
      let to = "/#withings-fel";
      try { await withings.callback(q.get("code"), q.get("state")); to = "/#withings-ok"; } catch (e) { console.error("withings koppling", e.message); }
      res.writeHead(302, { Location: to, "Cache-Control": "no-store", ...SEC }); return res.end();
    }
    if (p.startsWith("/api/hook/")) {
      const t = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      const hookEmail = db.emailForHookToken(t);
      if (!hookEmail) return send(res, 401, { error: "unauthorized" });
      try { return await hook(req, res, hookEmail, p); } catch (e) { console.error(e); return send(res, 400, { error: "bad_request" }); }
    }
    const email = await auth(req);
    if (!email) return send(res, 401, { error: "unauthorized" });
    try {
      if (p.startsWith("/api/")) return await api(req, res, email, p);
      return file(req, res, p);
    } catch (e) { console.error(e); return send(res, 400, { error: "bad_request" }); }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = process.env.DATA_DIR || "/data";
  const foodsFile = new URL("../data/foods.json", import.meta.url).pathname;
  const db = openDb(path.join(dataDir, "vikt.db"), JSON.parse(fs.readFileSync(foodsFile, "utf8")));
  const auth = makeAuth({ team: process.env.CF_ACCESS_TEAM, aud: process.env.CF_ACCESS_AUD, devUser: process.env.DEV_USER });
  if (!process.env.DEV_USER && (!process.env.CF_ACCESS_TEAM || !process.env.CF_ACCESS_AUD)) throw new Error("CF_ACCESS_TEAM/CF_ACCESS_AUD saknas");
  setInterval(() => db.checkpoint(), 60 * 60 * 1000).unref();
  const port = Number(process.env.PORT || 8080);
  createApp({ db, auth, publicDir: path.resolve(new URL("../public", import.meta.url).pathname), plate: makePlateAnalyzer(process.env.GEMINI_API_KEY), plateLimit: Number(process.env.PLATE_LIMIT || 30),
    withings: { clientId: process.env.WITHINGS_CLIENT_ID, secret: process.env.WITHINGS_CLIENT_SECRET, intervalMs: 30 * 60 * 1000 }, publicUrl: process.env.PUBLIC_URL || null }).listen(port, () => console.log("vikt lyssnar på", port));
}
