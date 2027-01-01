import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";

const seed = [{ id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50, sugar: 0, protein: 0.5 },
  { id: 588, name: "Äpple m. skal", group: "Frukt och bär", kcal: 48, satfat: 0, sugar: 9.9, protein: 0 }];
async function start() {
  const db = openDb(":memory:", seed);
  const auth = async (req) => req.headers["x-test-user"] || null;
  const server = createApp({ db, auth, publicDir: new URL("../public", import.meta.url).pathname }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, { user = "a@x.se", method = "GET", body } = {}) => fetch(base + path, { method,
    headers: { ...(user && { "x-test-user": user }), "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { server, call };
}

test("401 without identity", async () => {
  const { server, call } = await start();
  assert.equal((await call("/api/me", { user: null })).status, 401);
  server.close();
});
test("log food and get day summary with weekly pot", async () => {
  const { server, call } = await start();
  let r = await call("/api/entries", { method: "POST", body: { date: "2026-12-28", meal: "middag", foodId: 1, grams: 100 } });
  assert.equal(r.status, 201); // 740+200-1.5 /33 = 28 → 5 över budget
  r = await call("/api/entries", { method: "POST", body: { date: "2026-12-29", meal: "lunch", foodId: 588, grams: 200 } });
  const day = await (await call("/api/day/2026-12-29")).json();
  assert.equal(day.summary.used, 0);
  assert.equal(day.summary.left, 23);
  assert.equal(day.summary.weeklyLeft, 30);
  assert.equal(day.entries.length, 1);
  assert.equal(day.week.length, 7);
  assert.equal(day.week[0].points, 28);
  server.close();
});
test("another user's entry → 404 and stays", async () => {
  const { server, call } = await start();
  const e = await (await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "lunch", foodId: 1, grams: 10 } })).json();
  assert.equal((await call(`/api/entries/${e.id}`, { method: "DELETE", user: "b@x.se" })).status, 404);
  assert.equal((await (await call("/api/day/2027-01-01")).json()).entries.length, 1);
  assert.equal((await (await call("/api/day/2027-01-01", { user: "b@x.se" })).json()).entries.length, 0);
  server.close();
});
test("validation → 400", async () => {
  const { server, call } = await start();
  for (const g of [0, -5, "abc", 99999]) assert.equal((await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "lunch", foodId: 1, grams: g } })).status, 400);
  assert.equal((await call("/api/entries", { method: "POST", body: { date: "2027-13-01", meal: "lunch", foodId: 1, grams: 10 } })).status, 400);
  assert.equal((await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "fika2", foodId: 1, grams: 10 } })).status, 400);
  assert.equal((await call("/api/weights", { method: "POST", body: { date: "2027-01-01", kg: 5 } })).status, 400);
  assert.equal((await call("/api/day/../../etc")).status, 404);
  server.close();
});
test("profile, search, weights, recent", async () => {
  const { server, call } = await start();
  let p = await (await call("/api/profile", { method: "PUT", body: { name: "Anna", daily: 26, weekly: 30, start_w: 90, goal_w: 80 } })).json();
  assert.equal(p.daily, 26);
  assert.equal((await (await call("/api/me")).json()).profile.name, "Anna");
  assert.equal((await (await call("/api/foods?q=ÄPP")).json())[0].name, "Äpple m. skal");
  assert.equal((await call("/api/weights", { method: "POST", body: { date: "2027-01-01", kg: 89.5 } })).status, 201);
  assert.deepEqual(await (await call("/api/weights")).json(), [{ date: "2027-01-01", kg: 89.5 }]);
  const c = await (await call("/api/custom-foods", { method: "POST", body: { name: "Bulle", points: 4, portion_name: "st" } })).json();
  await call("/api/entries", { method: "POST", body: { date: "2027-01-01", meal: "mellanmal", foodId: c.id, grams: 2 } });
  assert.equal((await (await call("/api/recent")).json())[0].name, "Bulle");
  assert.equal((await (await call("/api/day/2027-01-01")).json()).summary.used, 8);
  server.close();
});
