import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";

const seed = [{ id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50, sugar: 0, protein: 0.5 },
  { id: 3, name: "Havregryn", group: "Gryn", kcal: 370, satfat: 1.2, sugar: 1, protein: 13 },
  { id: 4, name: "Mjölk", group: "Mjölk", kcal: 60, satfat: 2, sugar: 5, protein: 3.4 },
  { id: 588, name: "Äpple m. skal", group: "Frukt och bär", kcal: 48, satfat: 0, sugar: 9.9, protein: 0 }];
async function start(clock = { t: new Date("2027-01-03T10:00:00Z") }) {
  const db = openDb(":memory:", seed);
  const server = createApp({ db, auth: async (req) => req.headers["x-test-user"] || null, publicDir: new URL("../public", import.meta.url).pathname, now: () => clock.t }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user = "a@x.se", method = "GET", body } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(user && { "x-test-user": user }), "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const add = (date, foodId = 3, grams = 40, user = "a@x.se", meal = "frukost") => call("/api/entries", { method: "POST", user, body: { date, meal, foodId, grams } });
  return { server, call, add, clock };
}

test("recipe: per-100g nutrition, portion size, logging a portion, edit and delete", async () => {
  const { server, call } = await start();
  const r = await call("/api/recipes", { method: "POST", body: { name: "Gröt", portions: 2, items: [{ foodId: 3, grams: 100 }, { foodId: 4, grams: 300 }] } });
  assert.equal(r.status, 201);
  assert.equal(r.json.total_g, 400);
  assert.equal(r.json.portion_g, 200);
  assert.equal(r.json.food.kcal, 137.5); // (370 + 180) / 400 * 100
  assert.equal(r.json.food.group, "Recept");
  const portion = (await call("/api/entries", { method: "POST", body: { date: "2027-01-03", meal: "frukost", foodId: r.json.id, grams: 200 } })).json;
  assert.equal(portion.points, r.json.portionPoints);
  assert.equal(portion.kcal, 275);
  assert.equal((await call("/api/foods?q=gröt")).json[0].name, "Gröt");
  assert.equal((await call("/api/foods?q=gröt", { user: "b@x.se" })).json.length, 0);
  const u = await call(`/api/recipes/${r.json.id}`, { method: "PUT", body: { name: "Gröt stor", portions: 4, items: [{ foodId: 3, grams: 200 }, { foodId: 4, grams: 600 }] } });
  assert.equal(u.json.id, r.json.id); assert.equal(u.json.portion_g, 200); assert.equal(u.json.name, "Gröt stor");
  assert.equal((await call(`/api/recipes/${r.json.id}`, { method: "PUT", user: "b@x.se", body: { name: "x", portions: 1, items: [{ foodId: 3, grams: 1 }] } })).status, 404);
  assert.equal((await call("/api/recipes", { method: "POST", body: { name: "Tom", portions: 1, items: [] } })).status, 400);
  assert.equal((await call(`/api/recipes/${r.json.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await call("/api/recipes")).json.length, 0);
  assert.equal((await call("/api/foods?q=gröt")).json.length, 0);
  assert.equal((await call("/api/day/2027-01-03")).json.entries[0].name, "Gröt"); // gamla posten finns kvar
  server.close();
});

test("quick add: log, edit, copy to next day, save as meal, not in recent", async () => {
  const { server, call } = await start();
  const q = await call("/api/quick", { method: "POST", body: { date: "2027-01-02", meal: "lunch", name: "Lunch på jobbet", points: 9, kcal: 650 } });
  assert.equal(q.status, 201); assert.equal(q.json.quick, true);
  const e = await call(`/api/entries/${q.json.id}`, { method: "PUT", body: { meal: "middag", points: 11, name: "Restaurang", kcal: "" } });
  assert.deepEqual([e.json.meal, e.json.points, e.json.name, e.json.kcal, e.json.quick], ["middag", 11, "Restaurang", null, true]);
  assert.equal((await call("/api/day/2027-01-02")).json.summary.used, 11);
  const c = await call("/api/entries/copy", { method: "POST", body: { from: "2027-01-02", to: "2027-01-03", meal: "middag" } });
  assert.deepEqual(c.json.map((x) => [x.name, x.points, x.quick]), [["Restaurang", 11, true]]);
  const sm = await call("/api/meals", { method: "POST", body: { name: "Ute", date: "2027-01-02", meal: "middag" } });
  assert.equal(sm.json.points, 11);
  const added = await call(`/api/meals/${sm.json.id}/add`, { method: "POST", body: { date: "2027-01-04", meal: "lunch" } });
  assert.equal(added.json[0].name, "Restaurang");
  assert.equal((await call("/api/recent")).json.length, 0);
  for (const b of [{ points: -1 }, { points: "x" }, { points: 5, kcal: "abc" }]) assert.equal((await call("/api/quick", { method: "POST", body: { date: "2027-01-02", meal: "lunch", ...b } })).status, 400);
  server.close();
});

test("streaks and badges: awarded once, reported as fresh once", async () => {
  const { server, call, add } = await start();
  for (const d of ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]) await add(d);
  let x = (await call("/api/extras")).json;
  assert.equal(x.streak, 4); // idag (3 jan) inte loggad än → räknas från igår
  assert.equal(x.loggedToday, false);
  assert.deepEqual(x.fresh.map((b) => b.key).sort(), ["first", "streak3"]);
  await add("2027-01-03");
  x = (await call("/api/extras")).json;
  assert.equal(x.streak, 5); assert.deepEqual(x.fresh, []);
  await call("/api/daily/2027-01-03", { method: "PUT", body: { steps: 12000 } });
  await call("/api/weights", { method: "POST", body: { date: "2026-12-30", kg: 90 } });
  await call("/api/weights", { method: "POST", body: { date: "2027-01-03", kg: 88.9 } });
  assert.deepEqual((await call("/api/extras")).json.fresh.map((b) => b.key).sort(), ["kg1", "steps10k"]);
  const a = (await call("/api/achievements")).json;
  assert.equal(a.longest, 5);
  assert.equal(a.badges.find((b) => b.key === "streak7").earned, null);
  assert.ok(a.badges.find((b) => b.key === "first").earned);
  server.close();
});

test("week badge needs a completed week with 5+ days and pot not exceeded", async () => {
  const { server, call, add } = await start({ t: new Date("2027-01-05T10:00:00Z") });
  for (const d of ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]) await add(d);
  assert.ok((await call("/api/extras")).json.fresh.some((b) => b.key === "week"));
  server.close();
});

test("fasting: start, running hours, stop, history, badge", async () => {
  const clock = { t: new Date("2027-01-03T20:00:00Z") };
  const { server, call } = await start(clock);
  await call("/api/profile", { method: "PUT", body: { name: "A", daily: 23, weekly: 35, fasting: true } });
  let f = (await call("/api/fast/start", { method: "POST", body: { goal_h: 16, hoursAgo: 1 } })).json;
  assert.equal(f.current.hours, 1);
  assert.equal((await call("/api/fast/start", { method: "POST", body: { goal_h: 12 } })).json.current.goal_h, 16); // redan igång
  clock.t = new Date("2027-01-04T11:30:00Z");
  assert.equal((await call("/api/extras")).json.fast.current.hours, 16.5);
  f = (await call("/api/fast/stop", { method: "POST" })).json;
  assert.equal(f.current, null);
  assert.deepEqual([f.history[0].hours, f.history[0].reached], [16.5, true]);
  assert.ok((await call("/api/achievements")).json.badges.find((b) => b.key === "fast16").earned);
  assert.equal((await call("/api/fast/start", { method: "POST", body: { goal_h: 100 } })).status, 400);
  assert.equal((await call(`/api/fast/${f.history[0].id}`, { method: "DELETE", user: "b@x.se" })).status, 404);
  assert.equal((await call(`/api/fast/${f.history[0].id}`, { method: "DELETE" })).json.history.length, 0);
  server.close();
});

test("family: opt-in only, no emails or food exposed, cheers delivered once and rate limited", async () => {
  const { server, call, add } = await start();
  await call("/api/profile", { method: "PUT", user: "a@x.se", body: { name: "Anna", daily: 23, weekly: 35, share: true } });
  await call("/api/profile", { method: "PUT", user: "b@x.se", body: { name: "Bo", daily: 23, weekly: 35, share: true } });
  await call("/api/profile", { method: "PUT", user: "c@x.se", body: { name: "Cilla", daily: 23, weekly: 35 } }); // delar inte
  await add("2027-01-02", 3, 40, "b@x.se"); await add("2027-01-03", 3, 40, "b@x.se");
  assert.deepEqual((await call("/api/family", { user: "c@x.se" })).json.members, []);
  const fam = (await call("/api/family")).json;
  assert.deepEqual(fam.members.map((m) => [m.name, m.me, m.streak, m.loggedToday]), [["Anna", true, 0, false], ["Bo", false, 2, true]]);
  const raw = JSON.stringify(fam);
  assert.ok(!raw.includes("@") && !raw.includes("Havregryn"));
  const bo = fam.members.find((m) => m.name === "Bo");
  assert.equal((await call("/api/family/cheer", { method: "POST", user: "c@x.se", body: { to: bo.id, emoji: "👏" } })).status, 403);
  assert.equal((await call("/api/family/cheer", { method: "POST", body: { to: bo.id, emoji: "💩" } })).status, 400);
  assert.equal((await call("/api/family/cheer", { method: "POST", body: { to: fam.members[0].id, emoji: "👏" } })).status, 400); // sig själv
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/family/cheer", { method: "POST", body: { to: bo.id, emoji: "🔥" } })).status, 201);
  assert.equal((await call("/api/family/cheer", { method: "POST", body: { to: bo.id, emoji: "🔥" } })).status, 429);
  const x = (await call("/api/extras", { user: "b@x.se" })).json;
  assert.equal(x.cheers.length, 5); assert.equal(x.cheers[0].name, "Anna");
  assert.equal((await call("/api/extras", { user: "b@x.se" })).json.cheers.length, 0);
  assert.ok((await call("/api/achievements")).json.badges.find((b) => b.key === "cheer").earned);
  server.close();
});
