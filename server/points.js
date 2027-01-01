// Poängregler. Egen formel (inte WW:s): (kcal + 4·mättat fett + 4·socker − 3·protein) / 33 per portion.
export function calcPoints(f, grams) {
  if (f.points != null) return Math.max(0, Math.round(f.points * grams)); // egen mat: poäng per portion × antal
  if (f.zero) return 0;
  const k = grams / 100;
  const raw = (f.kcal + 4 * (f.satfat || 0) + 4 * (f.sugar || 0) - 3 * (f.protein || 0)) * k / 33;
  return Math.max(0, Math.round(raw));
}

const ZERO_GROUPS = /^(frukt och bär|grönsaker och svamp|grönsaker, rotfrukter och svamp|baljväxter|ägg)$/i;
const NOT_ZERO = /torka|sylt|juice|stekt|friter|sirap|kander|chips|pommes|olja|socker|potatis|konserv|rostad|saltad|mos|pulver|nektar|smör|grädd/i;
export function isZeroFood(name, group) {
  return ZERO_GROUPS.test((group || "").trim()) && !NOT_ZERO.test(name || "");
}

export function weekStart(dateStr) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// used = dagens poäng, priorDays = poäng per tidigare dag samma vecka
export function daySummary(used, budget, priorDays, weeklyBudget) {
  const over = (p) => Math.max(0, p - budget);
  const weeklyLeft = weeklyBudget - priorDays.reduce((s, p) => s + over(p), 0) - over(used);
  return { used, left: budget - used, weeklyLeft };
}
