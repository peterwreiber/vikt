import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { cleanPlate, makePlateAnalyzer } from "../server/plate.js";

const FOODS = [
  { id: 1, name: "Pasta kokt u. salt", group: "Pasta", kcal: 128, protein: 4.6, sugar: 0.5, satfat: 0.1 },
  { id: 2, name: "Pasta okokt", group: "Pasta", kcal: 358, protein: 12 },
  { id: 3, name: "Köttfärssås nöt", group: "Rätter", kcal: 116, protein: 9, satfat: 2, sugar: 2 },
  { id: 4, name: "Kyckling mage rå", group: "Kött", kcal: 111 },
  { id: 5, name: "Köttfärssås Vivaldi nöt m. squash rödlök", group: "Rätter", kcal: 108 },
];
const IMG = "data:image/jpeg;base64," + "A".repeat(2000);
const RAW = { note: "", items: [
  { name: "Pasta, kokt", search: "pasta kokt", grams: 200, kcal_100g: 138, protein_100g: 4.5, sugar_100g: 0.5, satfat_100g: 0.1 },
  { name: "Köttfärssås", search: "köttfärssås", grams: 150, kcal_100g: 110, protein_100g: 7, sugar_100g: 2.5, satfat_100g: 2 },
  { name: "Kycklingfilé, stekt", search: "kycklingfilé stekt", grams: 120, kcal_100g: 160, protein_100g: 30, sugar_100g: 0, satfat_100g: 1 },
] };

async function start({ plate, plateLimit } = {}) {
  const db = openDb(":memory:", FOODS);
  const auth = async (req) => req.headers["x-test-user"] || null;
  const server = createApp({ db, auth, publicDir: "/nonexistent", plate, plateLimit }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, { user = "a@x.se", method = "GET", body } = {}) => fetch(base + path, { method,
    headers: { "x-test-user": user, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { server, call, db };
}

test("matchFoods: word start only, exact flag, fallback", () => {
  const db = openDb(":memory:", FOODS);
  const a = db.matchFoods("pasta kokt", "x");
  assert.equal(a.exact, true);
  assert.deepEqual(a.foods.map((f) => f.id), [1]); // inte "okokt"
  assert.equal(db.matchFoods("kycklingfilé stekt", "x").exact, false);
  assert.equal(db.matchFoods("rödlök", "x").exact, false); // träff mitt i en rätt räknas inte som säker
  assert.deepEqual(db.matchFoods("xyzzy", "x"), { foods: [], exact: false });
});

test("cleanPlate clamps and trims", () => {
  const r = cleanPlate({ items: [{ name: " Ost ", search: "ost", grams: 99999, kcal_100g: -5, protein_100g: "x" }], note: "n" });
  assert.deepEqual(r.items[0], { name: "Ost", search: "ost", grams: 2000, estimate: { kcal: 0, protein: 0, sugar: 0, satfat: 0 } });
  assert.deepEqual(cleanPlate(null), { items: [], note: "" });
});

test("photo feature off without key", async () => {
  assert.equal(makePlateAnalyzer(""), null);
  const { server, call } = await start();
  assert.equal((await (await call("/api/me")).json()).features.photo, false);
  assert.equal((await call("/api/plate", { method: "POST", body: { image: IMG } })).status, 404);
  server.close();
});

test("plate analyze → candidates, save entries incl. AI estimate (deduped)", async () => {
  let seen;
  const { server, call } = await start({ plate: async (b64, mt) => { seen = [b64.length, mt]; return RAW; } });
  assert.equal((await (await call("/api/me")).json()).features.photo, true);
  assert.equal((await call("/api/plate", { method: "POST", body: { image: "data:text/html;base64,AAAA" } })).status, 400);
  const r = await (await call("/api/plate", { method: "POST", body: { image: IMG } })).json();
  assert.deepEqual(seen, [2000, "image/jpeg"]);
  assert.equal(r.items.length, 3);
  assert.equal(r.items[0].exact, true); assert.equal(r.items[0].candidates[0].id, 1);
  assert.equal(r.items[2].exact, false);
  assert.equal(r.left, 29);
  const body = { date: "2027-01-01", meal: "middag", items: [
    { foodId: 1, grams: 200 }, { foodId: 3, grams: 150 },
    { name: "Kycklingfilé, stekt", estimate: r.items[2].estimate, grams: 120 }] };
  const e = await (await call("/api/plate/entries", { method: "POST", body })).json();
  assert.equal(e.length, 3);
  assert.equal(e[2].name, "Kycklingfilé, stekt");
  assert.equal(e[2].points, Math.round((160 + 4 * 1 - 3 * 30) * 1.2 / 33));
  const e2 = await (await call("/api/plate/entries", { method: "POST", body })).json();
  assert.equal(e2[2].foodId, e[2].foodId); // samma uppskattning → samma livsmedel
  const day = await (await call("/api/day/2027-01-01")).json();
  assert.equal(day.entries.length, 6);
  // andra användare ser inte foto-maten
  assert.equal((await call("/api/plate/entries", { user: "b@x.se", method: "POST", body: { ...body, items: [{ foodId: e[2].foodId, grams: 1 }] } })).status, 400);
  server.close();
});

test("plate: daily limit and upstream errors", async () => {
  let mode = "ok";
  const { server, call } = await start({ plateLimit: 2, plate: async () => {
    if (mode === "busy") { const x = new Error("busy"); x.code = "busy"; throw x; }
    if (mode === "fail") throw new Error("boom");
    return { items: [], note: "Ingen mat" };
  } });
  assert.equal((await (await call("/api/plate", { method: "POST", body: { image: IMG } })).json()).note, "Ingen mat");
  mode = "busy";
  assert.equal((await call("/api/plate", { method: "POST", body: { image: IMG } })).status, 503);
  mode = "ok";
  assert.equal((await call("/api/plate", { method: "POST", body: { image: IMG } })).status, 429);
  assert.equal((await call("/api/plate", { user: "b@x.se", method: "POST", body: { image: IMG } })).status, 200);
  mode = "fail";
  assert.equal((await call("/api/plate", { user: "b@x.se", method: "POST", body: { image: IMG } })).status, 502);
  server.close();
});

test("gemini request shape and error mapping", async () => {
  let req;
  const ok = (obj, status = 200) => ({ ok: status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj) });
  const a = makePlateAnalyzer("KEY", async (url, opt) => { req = { url, opt }; return ok({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"items":[],"note":"x"}' }] } }] }); });
  assert.deepEqual(await a("QUJD", "image/jpeg"), { items: [], note: "x" });
  assert.match(req.url, /gemini-2\.5-flash:generateContent$/);
  assert.equal(req.opt.headers["x-goog-api-key"], "KEY");
  const b = JSON.parse(req.opt.body);
  assert.equal(b.contents[0].parts[0].inline_data.data, "QUJD");
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  const busy = makePlateAnalyzer("K", async () => ok({}, 429));
  await assert.rejects(busy("x", "image/jpeg"), (e) => e.code === "busy");
  let n = 0;
  const fallback = makePlateAnalyzer("K", async (url) => (n++ === 0 ? ok({}, 404) : ok({ candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }] })));
  assert.deepEqual(await fallback("x", "image/jpeg"), { items: [] });
  assert.equal(n, 2);
});
