import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";

const seed = [{ id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50, sugar: 0, protein: 0.5 },
  { id: 588, name: "Äpple m. skal", group: "Frukt och bär", kcal: 48, satfat: 0, sugar: 9.9, protein: 0 },
  { id: 3, name: "Havregryn", group: "Gryn", kcal: 370, satfat: 1.2, sugar: 1, protein: 13 }];
async function start() {
  const db = openDb(":memory:", seed);
  const server = createApp({ db, auth: async (req) => req.headers["x-test-user"] || null, publicDir: new URL("../public", import.meta.url).pathname }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user = "a@x.se", method = "GET", body } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(user && { "x-test-user": user }), "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const add = (date, meal, foodId, grams, user) => call("/api/entries", { method: "POST", user, body: { date, meal, foodId, grams } });
  return { server, call, add };
}

test("day shows yesterday's meals (also across week boundary) and copy copies only that meal", async () => {
  const { server, call, add } = await start();
  await add("2026-12-27", "frukost", 3, 40); // söndag – veckan innan måndag 28
  await add("2026-12-27", "frukost", 588, 150);
  await add("2026-12-27", "lunch", 1, 10);
  await add("2026-12-27", "frukost", 1, 5, "b@x.se");
  const d = (await call("/api/day/2026-12-28")).json;
  assert.deepEqual(d.yesterday, { frukost: ["Havregryn", "Äpple m. skal"], lunch: ["Smör"] });
  const c = await call("/api/entries/copy", { method: "POST", body: { from: "2026-12-27", to: "2026-12-28", meal: "frukost" } });
  assert.equal(c.status, 201);
  assert.deepEqual(c.json.map((e) => [e.name, e.grams, e.meal, e.date]), [["Havregryn", 40, "frukost", "2026-12-28"], ["Äpple m. skal", 150, "frukost", "2026-12-28"]]);
  const d2 = (await call("/api/day/2026-12-28")).json;
  assert.equal(d2.entries.length, 2);
  assert.equal(d2.summary.used, c.json.reduce((a, e) => a + e.points, 0));
  // inom samma vecka
  assert.deepEqual((await call("/api/day/2026-12-29")).json.yesterday, { frukost: ["Havregryn", "Äpple m. skal"] });
  // b ser inte a:s
  assert.deepEqual((await call("/api/day/2026-12-28", { user: "b@x.se" })).json.yesterday, { frukost: ["Smör"] });
  assert.equal((await call("/api/entries/copy", { method: "POST", body: { from: "x", to: "2026-12-28", meal: "frukost" } })).status, 400);
  assert.equal((await call("/api/entries/copy", { method: "POST", body: { from: "2026-12-27", to: "2026-12-28", meal: "fika" } })).status, 400);
  server.close();
});

test("saved meals: save from a day, list, add to another day, delete; private per person", async () => {
  const { server, call, add } = await start();
  await add("2027-01-01", "frukost", 3, 40);
  await add("2027-01-01", "frukost", 588, 150);
  const s = await call("/api/meals", { method: "POST", body: { name: "Vanlig frukost", date: "2027-01-01", meal: "frukost" } });
  assert.equal(s.status, 201);
  assert.equal(s.json.name, "Vanlig frukost");
  assert.deepEqual(s.json.items.map((i) => [i.name, i.grams]), [["Havregryn", 40], ["Äpple m. skal", 150]]);
  assert.equal(s.json.points, s.json.items.reduce((a, i) => a + i.points, 0));
  assert.equal((await call("/api/meals")).json.length, 1);
  assert.equal((await call("/api/meals", { user: "b@x.se" })).json.length, 0);
  assert.equal((await call(`/api/meals/${s.json.id}/add`, { method: "POST", user: "b@x.se", body: { date: "2027-01-02", meal: "lunch" } })).status, 404);
  const a = await call(`/api/meals/${s.json.id}/add`, { method: "POST", body: { date: "2027-01-02", meal: "lunch" } });
  assert.equal(a.status, 201);
  assert.deepEqual(a.json.map((e) => [e.name, e.meal]), [["Havregryn", "lunch"], ["Äpple m. skal", "lunch"]]);
  assert.equal((await call(`/api/meals/${s.json.id}`, { method: "DELETE", user: "b@x.se" })).status, 404);
  assert.equal((await call(`/api/meals/${s.json.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await call("/api/meals")).json.length, 0);
  server.close();
});

test("saved meals validation: empty meal, no name, someone else's custom food", async () => {
  const { server, call } = await start();
  assert.equal((await call("/api/meals", { method: "POST", body: { name: "Tom", date: "2027-01-01", meal: "middag" } })).status, 400);
  assert.equal((await call("/api/meals", { method: "POST", body: { name: " ", items: [{ foodId: 1, grams: 10 }] } })).status, 400);
  assert.equal((await call("/api/meals", { method: "POST", body: { name: "X", items: [{ foodId: 1, grams: 0 }] } })).status, 400);
  const bf = (await call("/api/custom-foods", { method: "POST", user: "b@x.se", body: { name: "Bs bulle", points: 4 } })).json;
  const r = await call("/api/meals", { method: "POST", body: { name: "Mix", items: [{ foodId: bf.id, grams: 1 }, { foodId: 1, grams: 10 }] } });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.items.map((i) => i.name), ["Smör"]);
  assert.equal((await call("/api/meals", { method: "POST", body: { name: "Bara B", items: [{ foodId: bf.id, grams: 1 }] } })).status, 400);
  server.close();
});
