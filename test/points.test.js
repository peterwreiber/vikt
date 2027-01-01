import { test } from "node:test";
import assert from "node:assert/strict";
import { calcPoints, weekStart, isZeroFood, daySummary } from "../server/points.js";

test("calcPoints per portion", () => {
  assert.equal(calcPoints({ kcal: 250, satfat: 10, sugar: 5, protein: 5 }, 100), 9);
  assert.equal(calcPoints({ kcal: 250, satfat: 10, sugar: 5, protein: 5 }, 50), 4);
  assert.equal(calcPoints({ kcal: 20, satfat: 0, sugar: 0, protein: 30 }, 100), 0);
  assert.equal(calcPoints({ kcal: 500, satfat: 5, sugar: 5, protein: 5, zero: true }, 100), 0);
  assert.equal(calcPoints({ points: 3 }, 1), 3); // egen mat med fasta poäng per portion
});
test("weekStart is Monday", () => {
  assert.equal(weekStart("2027-01-03"), "2026-12-28");
  assert.equal(weekStart("2027-01-04"), "2027-01-04");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
});
test("isZeroFood", () => {
  assert.equal(isZeroFood("Äpple m. skal", "Frukt och bär"), true);
  assert.equal(isZeroFood("Broccoli kokt", "Grönsaker och svamp"), true);
  assert.equal(isZeroFood("Aprikoser torkade", "Frukt och bär"), false);
  assert.equal(isZeroFood("Ägg kokt", "Ägg"), true);
  assert.equal(isZeroFood("Potatis kokt", "Potatis och stärkelserika rötter"), false);
  assert.equal(isZeroFood("Korv", "Korv"), false);
  assert.equal(isZeroFood("Linser röda kokta", "Baljväxter"), true);
  assert.equal(isZeroFood("Pommes frites", "Grönsaker, rotfrukter och svamp"), false);
});
test("daySummary draws overflow from weekly pot", () => {
  assert.deepEqual(daySummary(20, 23, [], 35), { used: 20, left: 3, weeklyLeft: 35 });
  assert.deepEqual(daySummary(30, 23, [25, 10], 35), { used: 30, left: -7, weeklyLeft: 26 });
});
