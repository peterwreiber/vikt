import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { parseOff } from "../server/off.js";

const OFF_ARLA = { status: 1, product: { product_name: "Crème fraiche", brands: "Arla, Arla Foods", serving_quantity: 30,
  nutriments: { "energy-kcal_100g": 100, "saturated-fat_100g": 7.5, sugars_100g: 3.4, proteins_100g: 2.9, fat_100g: 12, carbohydrates_100g: 3.4 } } };

test("parseOff maps nutriments per 100 g, kJ fallback, rejects empty", () => {
  const f = parseOff(OFF_ARLA);
  assert.equal(f.name, "Crème fraiche (Arla)");
  assert.deepEqual([f.kcal, f.satfat, f.sugar, f.protein, f.portion_g], [100, 7.5, 3.4, 2.9, 30]);
  assert.equal(parseOff({ status: 1, product: { product_name: "X", nutriments: { energy_100g: 418.4 } } }).kcal, 100);
  assert.equal(parseOff({ status: 0 }), null);
  assert.equal(parseOff({ status: 1, product: { product_name: "Utan näring", nutriments: {} } }), null);
});

async function start(offFetch) {
  const db = openDb(":memory:", [{ id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50 }]);
  const auth = async (req) => req.headers["x-test-user"] || null;
  const server = createApp({ db, auth, publicDir: "/nonexistent", offFetch }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, { user = "a@x.se", method = "GET", body } = {}) => fetch(base + path, { method,
    headers: { "x-test-user": user, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { server, call };
}

test("barcode lookup: fetches once, then cached and shared", async () => {
  let n = 0;
  const { server, call } = await start(async (code) => { n++; assert.equal(code, "7310865004703"); return OFF_ARLA; });
  const r = await call("/api/barcode/7310865004703");
  assert.equal(r.status, 200);
  const f = await r.json();
  assert.equal(f.name, "Crème fraiche (Arla)");
  assert.equal(f.portion_g, 30);
  const r2 = await (await call("/api/barcode/7310865004703", { user: "b@x.se" })).json();
  assert.equal(r2.id, f.id);
  assert.equal(n, 1);
  assert.equal((await (await call("/api/foods?q=cr%C3%A8me")).json())[0].id, f.id);
  server.close();
});
test("barcode not found → 404; invalid → 400; OFF down → 502", async () => {
  const { server, call } = await start(async (code) => { if (code === "5000000000000") throw new Error("down"); return { status: 0 }; });
  assert.equal((await call("/api/barcode/7311111111111")).status, 404);
  assert.equal((await call("/api/barcode/abc")).status, 400);
  assert.equal((await call("/api/barcode/123")).status, 400);
  assert.equal((await call("/api/barcode/5000000000000")).status, 502);
  server.close();
});
test("custom food with barcode is remembered for that user only", async () => {
  const { server, call } = await start(async () => ({ status: 0 }));
  const c = await (await call("/api/custom-foods", { method: "POST", body: { name: "Lokal bulle", points: 5, portion_name: "st", barcode: "7311111111111" } })).json();
  assert.equal((await (await call("/api/barcode/7311111111111")).json()).id, c.id);
  assert.equal((await call("/api/barcode/7311111111111", { user: "b@x.se" })).status, 404);
  server.close();
});
