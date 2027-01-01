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

// ---- Personlig plan: BMI, målvikt och dagspoäng utifrån kropp och mål ----
// Energibehov: Mifflin–St Jeor × aktivitetsfaktor. Underskott efter takt, aldrig under BMR eller ett golv.
// Kcal → poäng: halva energibehovet i poäng lämnar plats för 0-poängsmat, veckopotten och det man inte loggar.
// Ger budgetar i samma storleksordning som kommersiella poängprogram. Minst 23, högst 45 p.
export const KCAL_TO_POINTS = 0.5;
export const ACTIVITY = { stilla: 1.2, latt: 1.375, mattlig: 1.55, aktiv: 1.725 };
export const PACE = { lugn: 250, normal: 500 };
const half = (x) => Math.round(x * 2) / 2;
export function bmiClass(bmi) { return bmi < 18.5 ? "undervikt" : bmi < 25 ? "normalvikt" : bmi < 30 ? "övervikt" : "fetma"; }
export function plan({ sex, birthYear, height, weight, activity = "latt", pace = "normal", goal = null, year = new Date().getFullYear() }) {
  const h = height / 100, age = year - birthYear;
  const bmi = Math.round((weight / (h * h)) * 10) / 10;
  const healthy = [half(18.5 * h * h), half(24.9 * h * h)];
  const suggestedGoal = bmi >= 25 ? healthy[1] : bmi < 18.5 ? healthy[0] : half(weight);
  const firstGoal = suggestedGoal < weight * 0.9 ? half(weight * 0.9) : null;
  const bmr = Math.round(10 * weight + 6.25 * height - 5 * age + (sex === "m" ? 5 : sex === "k" ? -161 : -78));
  const tdee = Math.round(bmr * (ACTIVITY[activity] || ACTIVITY.latt));
  const g = goal ?? suggestedGoal;
  const minor = age < 18;
  const losing = !minor && g < weight - 0.05;
  const floor = Math.max(bmr, sex === "m" ? 1500 : sex === "k" ? 1200 : 1350);
  const targetKcal = losing ? Math.max(floor, tdee - (PACE[pace] || PACE.normal)) : tdee;
  const daily = Math.min(45, Math.max(23, Math.round((targetKcal * KCAL_TO_POINTS) / 33)));
  const weeksToGoal = losing ? Math.ceil(((weight - g) * 7700) / ((tdee - targetKcal) * 7)) : null;
  return { bmi, bmiClass: bmiClass(bmi), healthy, suggestedGoal, firstGoal, bmr, tdee, targetKcal, daily, weekly: 35, losing, minor, age, weeksToGoal };
}
