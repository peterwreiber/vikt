import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";

const seed = [
  { id: 588, name: "Äpple m. skal", group: "Frukt och bär", kcal: 48, satfat: 0, sugar: 9.9, protein: 0 },
  { id: 1, name: "Smör", group: "Smör", kcal: 740, satfat: 50, sugar: 0, protein: 0.5 },
  { id: 2, name: "Äppelpaj", group: "Dessert", kcal: 250, satfat: 5, sugar: 20, protein: 3 },
];
const mk = () => openDb(":memory:", seed);

test("search is case-insensitive with å/ä/ö and prefix first", () => {
  const db = mk();
  const a = db.searchFoods("äpple", "a@x.se").map((f) => f.name);
  assert.deepEqual(db.searchFoods("ÄPPLE", "a@x.se").map((f) => f.name), a);
  assert.equal(a[0], "Äpple m. skal");
  assert.ok(a.includes("Äppelpaj") === false); // "äpple" finns inte i "äppelpaj"
  assert.equal(db.searchFoods("äpple", "a@x.se")[0].zero, true);
});
test("custom foods are private", () => {
  const db = mk();
  const f = db.addCustomFood("a@x.se", { name: "Mormors bulle", points: 4, portion_name: "st" });
  assert.ok(f.id >= 1000000);
  assert.equal(db.searchFoods("bulle", "a@x.se").length, 1);
  assert.equal(db.searchFoods("bulle", "b@x.se").length, 0);
});
test("entries are scoped per user", () => {
  const db = mk();
  const e = db.addEntry("a@x.se", { date: "2027-01-01", meal: "lunch", foodId: 1, grams: 10 });
  assert.equal(e.points, 3);
  assert.equal(db.deleteEntry("b@x.se", e.id), false);
  assert.equal(db.entriesFor("a@x.se", "2027-01-01", "2027-01-01").length, 1);
  assert.equal(db.deleteEntry("a@x.se", e.id), true);
  assert.equal(db.entriesFor("a@x.se", "2027-01-01", "2027-01-01").length, 0);
});
test("recent foods and profile defaults and weights", () => {
  const db = mk();
  db.addEntry("a@x.se", { date: "2027-01-01", meal: "frukost", foodId: 588, grams: 150 });
  assert.equal(db.recentFoods("a@x.se", 5)[0].name, "Äpple m. skal");
  assert.equal(db.recentFoods("a@x.se", 5)[0].lastGrams, 150);
  assert.deepEqual(db.getProfile("a@x.se"), { email: "a@x.se", name: "", daily: 23, weekly: 35, start_w: null, goal_w: null, water_goal: 8, steps_goal: 8000, share: false, fasting: false, height: null, sex: null, birth_year: null, activity: null, pace: null, auto_points: false });
  db.saveProfile("a@x.se", { name: "Anna", daily: 26, weekly: 35, start_w: 90, goal_w: 80 });
  assert.equal(db.getProfile("a@x.se").daily, 26);
  db.saveWeight("a@x.se", "2027-01-01", 89.4); db.saveWeight("a@x.se", "2027-01-01", 89.2);
  assert.deepEqual(db.weights("a@x.se"), [{ date: "2027-01-01", kg: 89.2 }]);
  assert.equal(db.weights("b@x.se").length, 0);
});
test("exact word ranks before compound, alias knäckebröd", () => {
  const db = openDb(":memory:", [{ id: 10, name: "Äggröra", group: "Äggrätter", kcal: 150 }, { id: 11, name: "Ägg kokt", group: "Ägg", kcal: 140 },
    { id: 12, name: "Hårt bröd fullkorn råg", group: "Bröd", kcal: 330 }]);
  assert.equal(db.searchFoods("ägg", "a@x.se")[0].name, "Ägg kokt");
  assert.equal(db.searchFoods("knäckebröd", "a@x.se")[0].name, "Hårt bröd fullkorn råg");
});

test("checkpoint: data lands in the main file so a plain copy is complete", async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vikt-")), file = path.join(dir, "v.db");
  const db = openDb(file, [{ id: 1, name: "Äpple", group: "Frukt", kcal: 52 }]);
  db.saveWeight("a@x.se", "2027-01-01", 80);
  db.checkpoint();
  fs.copyFileSync(file, path.join(dir, "kopia.db"));
  const c = new DatabaseSync(path.join(dir, "kopia.db"), { readOnly: true });
  assert.equal(c.prepare("SELECT kg FROM weights").get().kg, 80);
  fs.rmSync(dir, { recursive: true, force: true });
});
