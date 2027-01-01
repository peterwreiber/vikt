import { test } from "node:test";
import assert from "node:assert/strict";
import { plan } from "../server/points.js";

test("woman 40, 165 cm, 80 kg: overweight, goal at BMI 24.9, first goal -10 %", () => {
  const p = plan({ sex: "k", birthYear: 1987, height: 165, weight: 80, activity: "latt", pace: "normal", year: 2027 });
  assert.equal(p.bmi, 29.4);
  assert.equal(p.bmiClass, "övervikt");
  assert.deepEqual(p.healthy, [50.5, 68]);
  assert.equal(p.suggestedGoal, 68);
  assert.equal(p.firstGoal, 72);
  assert.equal(p.bmr, 1470); // 800 + 1031.25 − 200 − 161
  assert.equal(p.tdee, 2021);
  assert.equal(p.targetKcal, 1521);
  assert.equal(p.daily, 32); // 1521*0.8/33 = 36.9 → 37 − 5
  assert.ok(p.losing);
  assert.equal(p.weeksToGoal, Math.ceil((12 * 7700) / (500 * 7)));
});
test("sedentary: deficit never goes below BMR", () => {
  const p = plan({ sex: "k", birthYear: 1987, height: 165, weight: 80, activity: "stilla", year: 2027 });
  assert.equal(p.targetKcal, p.bmr);
  assert.equal(p.daily, 23 + 8); // 1470*0.8/33 = 35.6 → 36 − 5 = 31
});
test("man, calm pace, own goal; normal weight keeps weight; kcal floor", () => {
  const m = plan({ sex: "m", birthYear: 1982, height: 180, weight: 95, activity: "latt", pace: "lugn", goal: 85, year: 2027 });
  assert.equal(m.bmr, 1855); assert.equal(m.tdee, 2551); assert.equal(m.targetKcal, 2301); assert.equal(m.daily, 51);
  const n = plan({ sex: "k", birthYear: 1990, height: 170, weight: 62, year: 2027 });
  assert.equal(n.bmiClass, "normalvikt"); assert.equal(n.suggestedGoal, 62); assert.equal(n.losing, false); assert.equal(n.targetKcal, n.tdee);
  const s = plan({ sex: "k", birthYear: 1950, height: 150, weight: 52, activity: "stilla", goal: 48, year: 2027 });
  assert.equal(s.targetKcal, 1200); assert.equal(s.daily, 24); // golvet 1200 kcal
});
test("underweight and minors: no deficit", () => {
  const u = plan({ sex: "k", birthYear: 1995, height: 175, weight: 54, goal: 50, year: 2027 });
  assert.equal(u.bmiClass, "undervikt"); assert.equal(u.suggestedGoal, 56.5);
  const y = plan({ sex: "m", birthYear: 2012, height: 170, weight: 80, year: 2027 });
  assert.equal(y.minor, true); assert.equal(y.losing, false); assert.equal(y.targetKcal, y.tdee);
});

import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";
async function start() {
  const db = openDb(":memory:", []);
  const server = createApp({ db, auth: async (req) => req.headers["x-test-user"] || null, publicDir: new URL("../public", import.meta.url).pathname, now: () => new Date("2027-01-02T10:00:00Z") }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = "GET", body, headers = {} } = {}) => { const r = await fetch(base + path, { method, headers: { "x-test-user": "a@x.se", "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
  return { server, call };
}
test("API: plan preview, onboarding profile with auto points, recalculated on weigh-in", async () => {
  const { server, call } = await start();
  const pv = await call("/api/plan?sex=k&birth_year=1987&height=165&weight=80&activity=latt&pace=normal");
  assert.equal(pv.json.daily, 32); assert.equal(pv.json.suggestedGoal, 68);
  assert.equal((await call("/api/plan?height=165&weight=80")).status, 400);
  assert.equal((await call("/api/plan?height=90&weight=80&birth_year=1987")).status, 400);
  const p = await call("/api/profile", { method: "PUT", body: { name: "A", daily: 99 > 80 ? 30 : 30, weekly: 35, start_w: 80, goal_w: 68, height: 165, sex: "k", birth_year: 1987, activity: "latt", pace: "normal", auto_points: true } });
  assert.equal(p.status, 200);
  assert.equal(p.json.daily, 32); // automatiken skriver över det skickade värdet
  assert.equal(p.json.height, 165); assert.equal(p.json.auto_points, true);
  // invägning 76 kg → lägre behov → färre poäng
  const w = await call("/api/weights", { method: "POST", body: { date: "2027-01-02", kg: 76 } });
  assert.equal(w.json.daily, 31);
  assert.equal((await call("/api/me")).json.profile.daily, 31);
  // samma vikt igen → ingen ändring
  assert.equal((await call("/api/weights", { method: "POST", body: { date: "2027-01-02", kg: 76 } })).json.daily, null);
  // automatiken av → manuellt värde gäller
  const off = await call("/api/profile", { method: "PUT", body: { name: "A", daily: 26, weekly: 35, auto_points: false } });
  assert.equal(off.json.daily, 26); assert.equal(off.json.height, 165); // övriga fält behålls
  assert.equal((await call("/api/weights", { method: "POST", body: { date: "2027-01-03", kg: 70 } })).json.daily, null);
  for (const bad of [{ height: 50 }, { sex: "x" }, { activity: "soffa" }, { pace: "turbo" }, { birth_year: 2025 }])
    assert.equal((await call("/api/profile", { method: "PUT", body: { name: "A", daily: 26, weekly: 35, ...bad } })).status, 400);
  server.close();
});
