import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";

const seed = [{ id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50, sugar: 0, protein: 0.5 },
  { id: 3, name: "Havregryn", group: "Gryn", kcal: 370, satfat: 1.2, sugar: 1, protein: 13 }];
// Fast klocka: fredag 2027-01-01 20:30 svensk tid
async function start(nowIso = "2027-01-01T19:30:00Z") {
  const db = openDb(":memory:", seed);
  const server = createApp({ db, auth: async (req) => req.headers["x-test-user"] || null, publicDir: new URL("../public", import.meta.url).pathname, now: () => new Date(nowIso) }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user = "a@x.se", method = "GET", body, headers = {} } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(user && { "x-test-user": user }), "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
    const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = null; }
    return { status: r.status, json, txt, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition") };
  };
  return { server, call, db };
}

test("health token: create, use from Shortcuts without Access, rotate, delete", async () => {
  const { server, call } = await start();
  assert.deepEqual((await call("/api/health-token")).json, { token: null, shortcut: null });
  const t = (await call("/api/health-token", { method: "POST" })).json.token;
  assert.match(t, /^vk_[A-Za-z0-9_-]{32}$/);
  const H = { authorization: "Bearer " + t };
  // utan nyckel / fel nyckel → 401, även om Access-användare finns
  assert.equal((await call("/api/hook/today")).status, 401);
  assert.equal((await call("/api/hook/today", { user: null, headers: { authorization: "Bearer vk_" + "x".repeat(32) } })).status, 401);
  const r = await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { weight: "82,4 kg", steps: "6 250" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.saved, { weight: 82.4, steps: 6250 });
  // lista hälsoexempel från Genvägar: rader → första vikten, summa steg
  const rl = await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { weight: "82,4 kg\n83,0 kg", steps: "1 204 steg\n300 steg\n\n46 steg" } });
  assert.deepEqual(rl.json.saved, { weight: 82.4, steps: 1550 });
  assert.deepEqual((await call("/api/hook/health", { user: null, method: "POST", headers: { authorization: t }, body: { steps: [100, "200"] } })).json.saved, { steps: 300 });
  assert.equal((await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { steps: "12\nx" } })).status, 400);
  const r2 = await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { steps: 6250.7 } });
  assert.equal(r2.json.saved.steps, 6251);
  assert.equal(r2.json.date, "2027-01-01");
  assert.equal(r2.json.reminder.length > 0, true); // ingen mat loggad
  assert.deepEqual((await call("/api/weights")).json, [{ date: "2027-01-01", kg: 82.4 }]);
  const day = (await call("/api/day/2027-01-01")).json;
  assert.deepEqual(day.daily, { water: 0, steps: 6251, stepsFrom: "hälsa" });
  assert.ok((await call("/api/health-token")).json.token.lastUsed);
  // rotera: gamla slutar fungera
  const t2 = (await call("/api/health-token", { method: "POST" })).json.token;
  assert.equal((await call("/api/hook/today", { user: null, headers: H })).status, 401);
  assert.equal((await call("/api/hook/today", { user: null, headers: { authorization: "Bearer " + t2 } })).status, 200);
  await call("/api/health-token", { method: "DELETE" });
  assert.equal((await call("/api/hook/today", { user: null, headers: { authorization: "Bearer " + t2 } })).status, 401);
  server.close();
});

test("hook: weight validation, grams converted, today's kcal and no reminder once logged", async () => {
  const { server, call } = await start();
  const H = { authorization: "Bearer " + (await call("/api/health-token", { method: "POST" })).json.token };
  assert.equal((await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { weight: 5 } })).status, 400);
  assert.equal((await call("/api/hook/health", { user: null, method: "POST", headers: H, body: { weight: 81500 } })).json.saved.weight, 81.5);
  await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "frukost", foodId: 3, grams: 40 } });
  const c = await call("/api/custom-foods", { method: "POST", body: { name: "Bulle", points: 4, portion_name: "st" } });
  await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "mellanmal", foodId: c.json.id, grams: 1 } });
  const t = (await call("/api/hook/today", { user: null, headers: H })).json;
  assert.equal(t.kcal, 148); // 370*0.4; bullen (poäng per portion) saknar kcal
  assert.equal(t.logged, 2);
  assert.equal(t.reminder, "");
  assert.match(t.text, /p idag/);
  // b:s nyckel ser bara b
  const Hb = { authorization: "Bearer " + (await call("/api/health-token", { method: "POST", user: "b@x.se" })).json.token };
  assert.equal((await call("/api/hook/today", { user: null, headers: Hb })).json.logged, 0);
  server.close();
});

test("edit entry recalculates points; other users cannot edit", async () => {
  const { server, call } = await start();
  const e = (await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "frukost", foodId: 1, grams: 10 } })).json;
  const u = await call(`/api/entries/${e.id}`, { method: "PUT", body: { grams: 20, meal: "lunch" } });
  assert.equal(u.status, 200);
  assert.equal(u.json.meal, "lunch");
  assert.equal(u.json.grams, 20);
  assert.equal(u.json.points, 6); // (740+200-1.5)*0.2/33 = 5.7
  assert.equal(u.json.kcal, 148);
  assert.equal((await call(`/api/entries/${e.id}`, { method: "PUT", user: "b@x.se", body: { grams: 1, meal: "lunch" } })).status, 404);
  assert.equal((await call(`/api/entries/${e.id}`, { method: "PUT", body: { grams: 0, meal: "lunch" } })).status, 400);
  assert.equal((await call("/api/food/1")).json.name, "Smör");
  server.close();
});

test("water and steps per day, goals in profile", async () => {
  const { server, call } = await start();
  assert.deepEqual((await call("/api/daily/2027-01-01", { method: "PUT", body: { water: 3 } })).json, { water: 3, steps: null, stepsFrom: null });
  assert.deepEqual((await call("/api/daily/2027-01-01", { method: "PUT", body: { steps: 4000 } })).json, { water: 3, steps: 4000, stepsFrom: "manuell" });
  assert.equal((await call("/api/daily/2027-01-01", { method: "PUT", body: { water: -1 } })).status, 400);
  assert.equal((await call("/api/daily/2027-01-01", { method: "PUT", body: { steps: "abc" } })).status, 400);
  const p = (await call("/api/profile", { method: "PUT", body: { name: "A", daily: 23, weekly: 35, water_goal: 10, steps_goal: 10000 } })).json;
  assert.equal(p.water_goal, 10); assert.equal(p.steps_goal, 10000);
  const p2 = (await call("/api/profile", { method: "PUT", body: { name: "A", daily: 23, weekly: 35 } })).json;
  assert.equal(p2.water_goal, 10); // lämnas orört om det inte skickas
  assert.equal((await call("/api/profile", { method: "PUT", body: { name: "A", daily: 23, weekly: 35, steps_goal: 5 } })).status, 400);
  server.close();
});

test("week summary and CSV export", async () => {
  const { server, call } = await start();
  await call("/api/profile", { method: "PUT", body: { name: "A", daily: 10, weekly: 35, steps_goal: 5000 } });
  await call("/api/weights", { method: "POST", body: { date: "2026-12-26", kg: 90 } });
  await call("/api/weights", { method: "POST", body: { date: "2026-12-31", kg: 89.2 } });
  await call("/api/entries", { method: "POST", body: { date: "2026-12-28", meal: "middag", foodId: 1, grams: 50 } }); // 14 p
  await call("/api/entries", { method: "POST", body: { date: "2026-12-29", meal: "lunch", foodId: 3, grams: 40 } });
  await call("/api/daily/2026-12-28", { method: "PUT", body: { water: 6, steps: 7000 } });
  await call("/api/daily/2026-12-29", { method: "PUT", body: { steps: 3000 } });
  const s = (await call("/api/summary/2026-12-30")).json;
  assert.equal(s.weekStart, "2026-12-28");
  assert.equal(s.daysLogged, 2);
  assert.equal(s.daysWithin, 1);
  assert.equal(s.weeklyUsed, 4);
  assert.deepEqual(s.weight, { end: 89.2, change: -0.8 });
  assert.equal(s.avgSteps, 5000);
  assert.equal(s.stepsGoalDays, 1);
  const d = await call("/api/export/dagbok.csv");
  assert.match(d.type, /text\/csv/); assert.match(d.disp, /vikt-dagbok\.csv/);
  const lines = d.txt.replace(/^﻿/, "").trim().split("\r\n");
  assert.equal(lines[0], "Datum;Måltid;Livsmedel;Mängd;Poäng;kcal");
  assert.equal(lines[1], "2026-12-28;middag;Smör;50;14;370");
  const g = (await call("/api/export/dagar.csv")).txt.replace(/^﻿/, "").trim().split("\r\n");
  assert.equal(g[0], "Datum;Poäng;kcal;Vatten (glas);Steg;Vikt (kg)");
  assert.ok(g.includes("2026-12-31;0;;;;89,2"));
  assert.ok(g.includes("2026-12-28;14;370;6;7000;"));
  assert.equal((await call("/api/export/dagbok.csv", { user: "b@x.se" })).txt.trim().split("\r\n").length, 1);
  server.close();
});

test("existing database gets new columns and kcal backfilled", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vikt-")), "v.db");
  const old = new DatabaseSync(f);
  old.exec(`CREATE TABLE foods(id INTEGER PRIMARY KEY, name TEXT, name_lc TEXT, grp TEXT, kcal REAL, satfat REAL, sugar REAL, protein REAL, fat REAL, carbs REAL, fiber REAL, zero INTEGER DEFAULT 0, owner TEXT, points REAL, portion_g REAL, portion_name TEXT);
    CREATE TABLE profiles(email TEXT PRIMARY KEY, name TEXT, daily INTEGER, weekly INTEGER, start_w REAL, goal_w REAL);
    CREATE TABLE entries(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, date TEXT, meal TEXT, food_id INTEGER, food_name TEXT, grams REAL, points INTEGER, created INTEGER);
    INSERT INTO profiles VALUES('a@x.se','A',20,30,NULL,NULL);
    INSERT INTO entries(email,date,meal,food_id,food_name,grams,points,created) VALUES('a@x.se','2027-01-01','lunch',3,'Havregryn',100,10,1);`);
  old.close();
  const db = openDb(f, seed);
  assert.equal(db.entriesFor("a@x.se", "2027-01-01", "2027-01-01")[0].kcal, 370);
  assert.equal(db.getProfile("a@x.se").water_goal, 8);
  assert.equal(db.getProfile("a@x.se").daily, 20);
});
