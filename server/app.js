import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { openDb } from "./db.js";
import { makeAuth } from "./auth.js";
import { daySummary, weekStart } from "./points.js";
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
const loose = (v) => { if (typeof v === "number") return v; const m = String(v ?? "").match(/-?\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(",", ".")) : null; };
const csvCell = (v) => { const s = v == null ? "" : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = (rows) => "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
const num = (v, min, max) => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

export function createApp({ db, auth, publicDir, offFetch = fetchOff, plate = null, plateLimit = 30, now = () => new Date() }) {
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
      if (b.weight != null && b.weight !== "") {
        let kg = loose(b.weight);
        if (kg != null && kg > 400 && kg < 400000) kg = kg / 1000; // gram → kg
        if (kg == null || kg < 20 || kg > 400) return send(res, 400, { error: "weight" });
        db.saveWeight(email, date, Math.round(kg * 10) / 10); saved.weight = Math.round(kg * 10) / 10;
      }
      if (b.steps != null && b.steps !== "") {
        const s = loose(b.steps); if (s == null || s < 0 || s > 200000) return send(res, 400, { error: "steps" });
        db.setDaily(email, date, { steps: Math.round(s), src: "hälsa" }); saved.steps = Math.round(s);
      }
      return send(res, 200, { ok: true, saved, ...hookToday(email) });
    }
    return send(res, 404, { error: "not_found" });
  }

  async function api(req, res, email, p) {
    const m = req.method;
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
      return send(res, 200, db.saveProfile(email, { name: b.name, daily: Math.round(daily), weekly: Math.round(weekly), start_w: w(b.start_w), goal_w: w(b.goal_w),
        water_goal: water_goal && Math.round(water_goal), steps_goal: steps_goal && Math.round(steps_goal) }));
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
      const b = await body(req), grams = num(b.grams, 0.01, 5000);
      if (grams == null || !MEALS.has(b.meal)) return send(res, 400, { error: "invalid" });
      const e = db.updateEntry(email, Number(mm[1]), { grams, meal: b.meal });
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
    if (p === "/api/health-token" && m === "GET") return send(res, 200, { token: db.hookTokenInfo(email) });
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
      db.saveWeight(email, b.date, Math.round(kg * 10) / 10); return send(res, 201, { ok: true });
    }
    if ((mm = p.match(/^\/api\/weights\/([\d-]+)$/)) && m === "DELETE") return db.deleteWeight(email, mm[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: "not_found" });
    return send(res, 404, { error: "not_found" });
  }

  function file(req, res, p) {
    const rel = p === "/" ? "/index.html" : p;
    const full = path.normalize(path.join(publicDir, rel));
    if (!full.startsWith(publicDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404, SEC); return res.end("Hittades inte"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(full)] || "application/octet-stream", "Cache-Control": rel === "/sw.js" || rel === "/index.html" ? "no-cache" : "public, max-age=300", ...SEC });
    fs.createReadStream(full).pipe(res);
  }

  return http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/healthz") return send(res, 200, { ok: true });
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
  const port = Number(process.env.PORT || 8080);
  createApp({ db, auth, publicDir: path.resolve(new URL("../public", import.meta.url).pathname), plate: makePlateAnalyzer(process.env.GEMINI_API_KEY), plateLimit: Number(process.env.PLATE_LIMIT || 30) }).listen(port, () => console.log("vikt lyssnar på", port));
}
