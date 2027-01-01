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
const num = (v, min, max) => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

export function createApp({ db, auth, publicDir, offFetch = fetchOff, plate = null, plateLimit = 30 }) {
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
    return { date, profile: prof, entries: all.filter((e) => e.date === date), yesterday,
      summary: { ...daySummary(per(date), prof.daily, prior, prof.weekly), budget: prof.daily, weekly: prof.weekly }, week };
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
      return send(res, 200, db.saveProfile(email, { name: b.name, daily: Math.round(daily), weekly: Math.round(weekly), start_w: w(b.start_w), goal_w: w(b.goal_w) }));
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
