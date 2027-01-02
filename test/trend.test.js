import { test } from "node:test";
import assert from "node:assert/strict";
import { trend, rate, forecast } from "../public/trend.js";

const days = (start, kgs) => kgs.map((kg, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + start + i)).toISOString().slice(0, 10), kg }));

test("trend: starts at the first weighing and dampens swings", () => {
  const tr = trend(days(0, [80, 82, 80, 82, 80]));
  assert.equal(tr[0].trend, 80);
  assert.ok(tr.every((p) => p.trend >= 80 && p.trend < 80.5));
});

test("trend: a gap counts as several days", () => {
  const one = trend([{ date: "2026-01-01", kg: 80 }, { date: "2026-01-02", kg: 70 }]).at(-1).trend;
  const ten = trend([{ date: "2026-01-01", kg: 80 }, { date: "2026-01-11", kg: 70 }]).at(-1).trend;
  assert.equal(one, 79);
  assert.ok(ten < 74 && ten > 73);
});

test("rate and forecast: steady loss of 0.5 kg/week reaches the goal", () => {
  const ws = Array.from({ length: 60 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), kg: 90 - (0.5 / 7) * i }));
  const tr = trend(ws), r = rate(tr);
  assert.ok(Math.abs(r + 0.5) < 0.03, "rate " + r);
  const fc = forecast(tr, 85, r);
  assert.equal(fc.reached, false);
  const left = tr.at(-1).trend - 85;
  assert.ok(Math.abs(fc.days - (left / 0.5) * 7) < 3);
  assert.match(fc.date, /^2026-\d\d-\d\d$/);
});

test("forecast: none when not moving toward the goal, when data is too short, or when far away", () => {
  const flat = trend(days(0, Array(30).fill(80)));
  assert.equal(rate(flat), 0);
  assert.equal(forecast(flat, 75, rate(flat)), null);
  assert.equal(rate(trend(days(0, [80, 79, 78]))), null); // under en vecka
  assert.equal(forecast(flat, 75, -0.01), null); // praktiskt taget stilla
  assert.equal(forecast(flat, 20, -0.1), null); // över tre år bort
  assert.deepEqual(forecast(flat, 80, -0.5), { reached: true });
  // upp mot ett högre mål (viktuppgång)
  const fc = forecast(flat, 82, 0.5);
  assert.equal(fc.days, 28);
});
