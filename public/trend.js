// Viktrend i stil med "The Hacker's Diet": exponentiellt glidande medel per dag.
// Dagliga svängningar (vätska, salt, mage) dämpas så att riktningen syns.
const DAY = 86400000;
const t = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// ws: [{date:"YYYY-MM-DD", kg}] sorterad. alpha 0.1 = ca 10 dagars minne.
export function trend(ws, alpha = 0.1) {
  const out = [];
  let prev = null, val = null;
  for (const w of ws) {
    if (val == null) val = w.kg;
    else {
      const gap = Math.max(1, Math.round((t(w.date) - prev) / DAY));
      val += (1 - Math.pow(1 - alpha, gap)) * (w.kg - val); // luckor räknas som flera dagar
    }
    prev = t(w.date);
    out.push({ date: w.date, kg: w.kg, trend: Math.round(val * 100) / 100 });
  }
  return out;
}

// Takt i kg/vecka: linjär regression på trenden de senaste `days` dagarna (minst 2 punkter över minst 7 dagar).
export function rate(tr, days = 28) {
  if (tr.length < 2) return null;
  const end = t(tr[tr.length - 1].date), pts = tr.filter((p) => end - t(p.date) <= days * DAY);
  if (pts.length < 2 || end - t(pts[0].date) < 7 * DAY) return null;
  const xs = pts.map((p) => (t(p.date) - end) / DAY), ys = pts.map((p) => p.trend);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return den ? Math.round((num / den) * 7 * 100) / 100 : null;
}

// Prognos för målet utifrån nuvarande takt. null om målet saknas, redan är nått eller takten går åt fel håll.
export function forecast(tr, goal, perWeek, maxDays = 3 * 365) {
  if (!tr.length || goal == null || perWeek == null) return null;
  const last = tr[tr.length - 1], left = last.trend - goal;
  if (Math.abs(left) < 0.05) return { reached: true };
  if (left > 0 ? perWeek > -0.05 : perWeek < 0.05) return null; // står still eller går fel håll
  const days = Math.ceil((left / -perWeek) * 7);
  if (days > maxDays) return null;
  return { reached: false, days, date: iso(t(last.date) + days * DAY) };
}
