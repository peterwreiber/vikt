// Vikt – klient. Ingen byggsteg, bara moduler.
import { trend, rate, forecast } from "./trend.js";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 1) => Number(n).toLocaleString("sv-SE", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const ICON = {
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  barcode: '<svg viewBox="0 0 24 24"><path d="M4 7V5h3M17 5h3v2M20 17v2h-3M7 19H4v-2M8 9v6M11 9v6M14 9v6M17 9v6"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  repeat: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 3.5s6 6.4 6 10.7a6 6 0 0 1-12 0c0-4.3 6-10.7 6-10.7z"/></svg>',
  steps: '<svg viewBox="0 0 24 24"><path d="M8 3.5c1.7 0 2.5 2 2.5 4.5S9.6 12 8 12s-2.5-1.5-2.5-4S6.3 3.5 8 3.5zM6 14.5h4v1.8a2 2 0 0 1-4 0zM16 7.5c1.7 0 2.5 2 2.5 4.5S17.6 16 16 16s-2.5-1.5-2.5-4 .8-4.5 2.5-4.5zM14 18.5h4v.3a2 2 0 0 1-4 0z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V6a1 1 0 0 1 1-1h9"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 19h14"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg>',
  pot: '<svg viewBox="0 0 24 24"><path d="M4 10h16v3a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6zM2.5 10h19M9 6.5c0-1 1-1.2 1-2.2M13.5 6.5c0-1 1-1.2 1-2.2"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5M9.5 3h5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
};
const MEALS = [["frukost", "Frukost", "☀️"], ["lunch", "Lunch", "🥗"], ["middag", "Middag", "🍽️"], ["mellanmal", "Mellanmål", "🍎"]];
const mealName = (k) => (MEALS.find((m) => m[0] === k) || [, k])[1];

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const addDays = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayLabel = (d) => {
  const t = today();
  if (d === t) return "Idag"; if (d === addDays(t, -1)) return "Igår";
  return new Date(d + "T12:00:00").toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "short" });
};
const defaultMeal = () => { const h = new Date().getHours(); return h < 10 ? "frukost" : h < 14 ? "lunch" : h < 17 ? "mellanmal" : h < 21 ? "middag" : "mellanmal"; };

async function api(path, opt = {}) {
  const r = await fetch("api/" + path, { ...opt, headers: { "content-type": "application/json" }, body: opt.body && JSON.stringify(opt.body) });
  if (r.status === 401) { location.reload(); throw new Error("401"); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
  return r.json();
}

const TH = new URLSearchParams(location.search).get("theme"); if (TH === "dark" || TH === "light") document.documentElement.dataset.theme = TH;
const S = { tab: "idag", date: today(), me: null, day: null, weights: null };
const app = $("#app");

function toast(msg, action) {
  const t = $("#toast");
  t.innerHTML = esc(msg) + (action ? ` <button>${esc(action.label)}</button>` : "");
  if (action) t.querySelector("button").onclick = () => { t.classList.remove("show"); action.run(); };
  t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), action ? 5000 : 2200);
}

/* ---------------- IDAG ---------------- */
async function loadDay() {
  const [d, x, f] = await Promise.all([api("day/" + S.date), api("extras").catch(() => null), S.me?.profile?.share ? api("family").catch(() => null) : null]);
  S.day = d; if (x) { S.extras = x; notifyExtras(x); } S.family = f;
}
// Nya utmärkelser och pepp visas som notiser, en i taget
const toastQueue = [];
function notifyExtras(x) {
  for (const c of x.cheers || []) toastQueue.push(`${c.name} peppade dig ${c.emoji}`);
  for (const b of x.fresh || []) toastQueue.push(`${b.emoji} Ny utmärkelse: ${b.title}`);
  if (toastQueue.length && !notifyExtras.busy) { notifyExtras.busy = true; (function next() { const m = toastQueue.shift(); if (!m) { notifyExtras.busy = false; return; } toast(m); setTimeout(next, 2600); })(); }
}

function ring(left, budget) {
  const used = budget - left, C = 2 * Math.PI * 62, frac = Math.min(1, Math.max(0, used / budget));
  const over = left < 0;
  return `<div class="ring ${over ? "over" : ""}">
    <svg viewBox="0 0 150 150"><defs><linearGradient id="ringgrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--acc2)"/><stop offset="1" stop-color="var(--acc)"/></linearGradient></defs>
      <circle class="bgc" cx="75" cy="75" r="62"/>
      <circle class="fg" cx="75" cy="75" r="62" stroke-dasharray="${C}" stroke-dashoffset="${over ? 0 : C * (1 - frac)}" stroke-linecap="round"/></svg>
    <div class="c"><div class="big">${over ? "+" + -left : left}</div><div class="sub">${over ? "poäng över" : "poäng kvar"}<br>av ${budget}</div></div></div>`;
}

function renderIdag() {
  const d = S.day; if (!d) { app.innerHTML = `<div class="skel"></div>`; return; }
  const s = d.summary, name = d.profile.name;
  const weekUsedPct = s.weekly ? Math.max(0, Math.min(100, (s.weeklyLeft / s.weekly) * 100)) : 0;
  const maxW = Math.max(d.profile.daily * 1.3, ...d.week.map((w) => w.points));
  const wd = ["M", "T", "O", "T", "F", "L", "S"];
  app.innerHTML = `
  <div class="top">
    <div><div class="hello">${name ? "Hej " + esc(name) + " 👋" : "Hej 👋"}${S.extras?.streak >= 2 ? ` <span class="streak" title="Dagar i rad med loggad mat">🔥 ${S.extras.streak}</span>` : ""}</div><h1>${S.date === today() ? "Din dag" : esc(dayLabel(S.date))}</h1></div>
    <div class="datenav"><button id="prev" aria-label="Föregående dag">${ICON.left}</button><span class="lbl">${esc(dayLabel(S.date))}</span>
      <button id="next" aria-label="Nästa dag" ${S.date >= today() ? "disabled" : ""}>${ICON.right}</button></div>
  </div>
  <section class="card hero">
    ${ring(s.left, s.budget)}
    <div class="stats">
      <div class="stat"><span>Ätit idag</span><b>${s.used} p</b></div>
      <div class="stat"><span>Veckopott kvar</span><b style="color:var(--week)">${s.weeklyLeft} av ${s.weekly}</b><div class="bar"><i style="width:${weekUsedPct}%"></i></div></div>
    </div>
  </section>
  ${d.profile.name && !d.profile.height && !planDismissed() ? `<section class="card plancta"><button id="plancta"><span class="ai">⚖️</span><span><b>Räkna ut dina poäng</b><small>Utifrån längd, vikt och mål – och få ett förslag på målvikt.</small></span></button><button class="x" id="plannx" aria-label="Inte nu">${ICON.x}</button></section>` : ""}
  ${d.profile.fasting && S.extras?.fast ? fastCard(S.extras.fast) : ""}
  ${dailyCard(d)}
  <section class="card">
    <div class="meal-h" style="margin-bottom:12px"><h2>Veckan</h2><button class="linkbtn small" id="sumbtn">${d.week.reduce((a, w) => a + w.points, 0)} p · sammanfattning ›</button></div>
    <div class="week">${d.week.map((w, i) => `<button class="wd ${w.date === S.date ? "sel" : ""} ${w.points > d.profile.daily ? "over" : ""} ${w.date > today() ? "future" : ""}" data-date="${w.date}" ${w.date > today() ? "disabled" : ""} aria-label="${w.date}: ${w.points} poäng">
      <div class="col"><i style="height:${Math.round((w.points / maxW) * 100)}%"></i></div>${wd[i]}</button>`).join("")}</div>
  </section>
  ${MEALS.map(([k, label, ico]) => {
    const es = d.entries.filter((e) => e.meal === k), sum = es.reduce((a, e) => a + e.points, 0);
    return `<section class="card">
      <div class="meal-h"><div class="l"><span class="ico">${ico}</span><h2>${label}</h2></div><span class="pts">${es.length ? sum + " p" : ""}</span></div>
      ${es.length ? `<ul class="items">${es.map((e) => `<li><button class="nm" data-edit="${e.id}" aria-label="Ändra ${esc(e.name)}"><div>${esc(e.name)}</div><small>${e.quick ? "snabbregistrering" + (e.kcal ? " · " + e.kcal + " kcal" : "") : e.portion_name ? fmt(e.grams) + " " + esc(e.portion_name) : fmt(e.grams, 0) + " g"}</small></button>
        <span class="pill ${e.points ? "" : "zero"}">${e.points}</span><button class="del" data-del="${e.id}" aria-label="Ta bort ${esc(e.name)}">${ICON.x}</button></li>`).join("")}</ul>` : ""}
      ${!es.length && d.yesterday?.[k] ? `<button class="again" data-again="${k}"><span class="ai">${ICON.repeat}</span><span class="at"><b>Samma som ${S.date === today() ? "igår" : "dagen innan"}</b>
        <small>${esc(d.yesterday[k].join(", "))}</small></span></button>` : ""}
      <div class="mrow"><button class="add" data-add="${k}">${ICON.plus} Lägg till</button>${es.length ? `<button class="add savem" data-savem="${k}" aria-label="Spara ${label.toLowerCase()} som måltid">${ICON.star} Spara</button>` : ""}</div></section>`;
  }).join("")}
  ${familyCard()}
  <button class="fab" id="fab" aria-label="Lägg till mat">${ICON.plus}</button>`;
  $("#prev").onclick = () => go(addDays(S.date, -1));
  $("#next").onclick = () => go(addDays(S.date, 1));
  app.querySelectorAll(".wd").forEach((b) => (b.onclick = () => go(b.dataset.date)));
  app.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => openAdd(b.dataset.add)));
  $("#fab").onclick = () => openAdd(S.date === today() ? defaultMeal() : "middag");
  app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => removeEntry(Number(b.dataset.del))));
  app.querySelectorAll("[data-again]").forEach((b) => (b.onclick = () => copyYesterday(b.dataset.again, b)));
  app.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editEntry(Number(b.dataset.edit))));
  $("#sumbtn").onclick = () => openSummary(S.date);
  bindDaily(); bindFast(); bindFamily();
  if ($("#plancta")) { $("#plancta").onclick = () => openPlan(2); $("#plannx").onclick = () => { try { localStorage.setItem("vikt-plan-nx", "1"); } catch {} renderIdag(); }; }
  app.querySelectorAll("[data-savem]").forEach((b) => (b.onclick = () => openSaveMeal(b.dataset.savem)));
}
/* ---- vatten & steg ---- */
function dailyCard(d) {
  const p = d.profile, w = d.daily?.water ?? 0, st = d.daily?.steps, wg = p.water_goal || 8, sg = p.steps_goal || 8000;
  const glasses = Array.from({ length: Math.max(wg, w) }, (_, i) => `<i class="${i < w ? "on" : ""}"></i>`).join("");
  return `<section class="card daily">
    <div class="dl"><div class="dh"><span class="ai">${ICON.drop}</span><div><b>${w} av ${wg}</b><small>glas vatten</small></div></div>
      <div class="glasses" aria-hidden="true">${glasses}</div>
      <div class="wbtns"><button class="round" id="wminus" aria-label="Ett glas mindre" ${w ? "" : "disabled"}>−</button><button class="round on" id="wplus" aria-label="Ett glas till">+</button></div></div>
    <button class="dl dsteps" id="stepsbtn" aria-label="Steg idag, tryck för att ändra"><div class="dh"><span class="ai">${ICON.steps}</span><div><b>${st != null ? fmt(st, 0) : "–"}</b><small>steg${d.daily?.stepsFrom === "hälsa" ? " · från Apple Hälsa" : ""}</small></div></div>
      <div class="bar"><i style="width:${st ? Math.min(100, (st / sg) * 100) : 0}%"></i></div><small class="muted">mål ${fmt(sg, 0)}</small></button>
  </section>`;
}
function bindDaily() {
  const setW = async (delta) => {
    const w = Math.max(0, (S.day.daily?.water ?? 0) + delta);
    S.day.daily = { ...S.day.daily, water: w }; renderIdag();
    try { S.day.daily = await api("daily/" + S.date, { method: "PUT", body: { water: w } }); } catch { toast("Kunde inte spara"); await loadDay(); renderIdag(); }
  };
  $("#wplus").onclick = () => setW(1);
  $("#wminus").onclick = () => setW(-1);
  $("#stepsbtn").onclick = () => {
    const st = S.day.daily?.steps;
    openSheet(`<div class="ph"><h2 id="sheet-title">Steg ${esc(dayLabel(S.date).toLowerCase())}</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
      <label for="stv">Antal steg</label><input class="field" id="stv" inputmode="numeric" value="${st ?? ""}" placeholder="t.ex. 7500">
      <p class="small muted">Med Apple Hälsa-kopplingen (under Profil) fylls stegen i automatiskt.</p>
      <button class="btn" id="stsave" style="margin-top:14px">Spara</button>`);
    $("#stsave").onclick = async () => {
      const v = $("#stv").value.replace(/\s/g, "");
      try { S.day.daily = await api("daily/" + S.date, { method: "PUT", body: { steps: v === "" ? null : Number(v) } }); closeSheet(); renderIdag(); }
      catch { toast("Skriv antal steg som en siffra"); }
    };
    setTimeout(() => $("#stv").focus(), 250);
  };
}

/* ---- fasta ---- */
const hm = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };
const clockTime = (t) => new Date(t).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
function fastCard(f) {
  const c = f.current;
  if (!c) return `<section class="card fast"><div class="meal-h"><div class="l"><span class="ai" style="margin-right:10px">${ICON.clock}</span><h2>Fasta</h2></div>
      ${f.history[0] ? `<span class="small muted">senast ${fmt(f.history[0].hours)} h${f.history[0].reached ? " ✓" : ""}</span>` : ""}</div>
    <div class="chips" id="fgoal">${[12, 14, 16, 18, 20].map((h) => `<button class="chip ${h === 16 ? "on" : ""}" data-h="${h}">${h}:${24 - h}</button>`).join("")}</div>
    <div class="row" style="margin-top:12px"><button class="btn" id="fstart">Starta nu</button><button class="btn ghost" id="fstart1">Började för 1 h sedan</button></div></section>`;
  const el = Date.now() - c.start, goal = c.goal_h * 3600_000, pct = Math.min(100, (el / goal) * 100), done = el >= goal;
  return `<section class="card fast on"><div class="meal-h"><div class="l"><span class="ai" style="margin-right:10px">${ICON.clock}</span><h2>${done ? "Målet nått! 🎉" : "Du fastar"}</h2></div>
      <span class="small muted">mål ${fmt(c.goal_h)} h</span></div>
    <div class="fastbig" id="fastel">${hm(el)}</div>
    <div class="bar fbar"><i style="width:${pct}%"></i></div>
    <p class="small muted" style="margin:8px 0 12px">Började ${clockTime(c.start)} · ${done ? "klar sedan" : "klar"} ${clockTime(c.start + goal)}</p>
    <button class="btn ${done ? "" : "ghost"}" id="fstop">Avsluta fastan</button></section>`;
}
let fastTick;
function bindFast() {
  clearInterval(fastTick);
  if (!$("#fstart") && !$("#fstop")) return;
  let goal = 16;
  panelChips("#fgoal", (h) => (goal = Number(h)));
  const go = async (path, body) => { try { S.extras.fast = await api(path, { method: "POST", body }); renderIdag(); if (path.endsWith("stop")) { await loadDay(); renderIdag(); } } catch { toast("Kunde inte spara"); } };
  if ($("#fstart")) { $("#fstart").onclick = () => go("fast/start", { goal_h: goal }); $("#fstart1").onclick = () => go("fast/start", { goal_h: goal, hoursAgo: 1 }); }
  if ($("#fstop")) { $("#fstop").onclick = () => confirm("Avsluta fastan nu?") && go("fast/stop"); fastTick = setInterval(() => { const c = S.extras?.fast?.current; if (c && $("#fastel")) $("#fastel").textContent = hm(Date.now() - c.start); }, 30000); }
}
function panelChips(sel, on) {
  document.querySelectorAll(sel + " .chip").forEach((c) => (c.onclick = () => { document.querySelectorAll(sel + " .chip").forEach((x) => x.classList.toggle("on", x === c)); on(c.dataset.h ?? c.dataset.m ?? c.dataset.e); }));
}

/* ---- familjen ---- */
function familyCard() {
  const f = S.family; if (!f?.enabled || f.members.length < 2) return "";
  return `<section class="card"><div class="meal-h" style="margin-bottom:6px"><h2>Familjen</h2><span class="small muted">sviter</span></div>
    <ul class="items fam">${f.members.map((m) => `<li><div class="nm"><div>${esc(m.name)}${m.me ? ' <span class="muted small">(du)</span>' : ""}</div>
      <small>${m.loggedToday ? "✓ loggat idag" : "inte loggat idag än"} · ${m.badges} utmärkelser</small></div>
      <span class="pill ${m.streak ? "" : "zero"}">🔥 ${m.streak}</span>
      ${m.me ? '<span style="width:38px"></span>' : `<button class="round on" data-cheer="${m.id}" aria-label="Peppa ${esc(m.name)}">👏</button>`}</li>`).join("")}</ul></section>`;
}
function bindFamily() {
  app.querySelectorAll("[data-cheer]").forEach((b) => (b.onclick = () => {
    const m = S.family.members.find((x) => x.id === b.dataset.cheer);
    openSheet(`<div class="ph"><h2 id="sheet-title">Peppa ${esc(m.name)}</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
      <p class="small muted" style="margin-top:0">${esc(m.name)} får se det nästa gång appen öppnas.</p>
      <div class="cheers">${S.family.cheers.map((e) => `<button data-e="${e}">${e}</button>`).join("")}</div>`);
    panel.querySelectorAll("[data-e]").forEach((x) => (x.onclick = async () => {
      try { await api("family/cheer", { method: "POST", body: { to: m.id, emoji: x.dataset.e } }); closeSheet(); toast(`Skickat ${x.dataset.e} till ${m.name}`); loadDay().then(renderIdag); }
      catch (e) { toast(String(e.message) === "limit" ? "Nu har du peppat mycket – vänta en stund" : "Kunde inte skicka"); }
    }));
  }));
}

/* ---- snabbregistrering ---- */
function openQuick(meal, entry = null) {
  let m = meal;
  openSheet(`<div class="ph"><h2 id="sheet-title">${entry ? "Ändra snabbregistrering" : "Snabbregistrering"}</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <p class="small muted" style="margin-top:0">När du inte orkar söka – skriv bara in poängen.</p>
    <label for="qn">Vad åt du?</label><input class="field" id="qn" maxlength="60" placeholder="t.ex. Lunch på restaurang" value="${esc(entry?.name ?? "")}">
    <div class="row"><div><label for="qp">Poäng</label><input class="field" id="qp" inputmode="numeric" placeholder="8" value="${entry?.points ?? ""}"></div>
      <div><label for="qk">kcal (valfritt)</label><input class="field" id="qk" inputmode="numeric" placeholder="–" value="${entry?.kcal ?? ""}"></div></div>
    <label>Måltid</label><div class="chips" id="qm">${MEALS.map(([k, l]) => `<button class="chip ${k === m ? "on" : ""}" data-m="${k}">${l}</button>`).join("")}</div>
    <button class="btn" id="qsave" style="margin-top:20px">${entry ? "Spara ändring" : "Lägg till"}</button>
    ${entry ? `<button class="btn ghost" id="qdel" style="margin-top:10px">Ta bort</button>` : ""}`);
  panelChips("#qm", (k) => (m = k));
  $("#qsave").onclick = async () => {
    const pts = Number($("#qp").value.replace(",", ".")), kc = $("#qk").value.trim();
    if ($("#qp").value.trim() === "" || !(pts >= 0 && pts <= 200)) { $("#qp").focus(); return toast("Skriv antal poäng"); }
    const body = { meal: m, name: $("#qn").value.trim(), points: pts, kcal: kc === "" ? "" : Number(kc) };
    try {
      const e = entry ? await api("entries/" + entry.id, { method: "PUT", body }) : await api("quick", { method: "POST", body: { ...body, date: S.date } });
      closeSheet(); await loadDay(); renderIdag(); toast(entry ? "Ändrat" : `+${e.points} p · ${e.name}`);
    } catch { toast("Kontrollera värdena"); }
  };
  if (entry) $("#qdel").onclick = () => { closeSheet(); removeEntry(entry.id); };
  setTimeout(() => (entry ? $("#qp") : $("#qn")).focus(), 250);
}

/* ---- recept ---- */
async function openRecipe(meal, recipe = null) {
  const items = recipe ? recipe.items.map((i) => ({ ...i })) : [];
  const foods = new Map();
  if (recipe) for (const i of items) foods.set(i.foodId, await api("food/" + i.foodId).catch(() => null));
  let portions = recipe?.portions ?? 4;
  openSheet(`<div class="ph"><button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button><h2 id="sheet-title">${recipe ? "Ändra recept" : "Nytt recept"}</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <label for="rn">Namn</label><input class="field" id="rn" maxlength="80" placeholder="t.ex. Köttfärssås" value="${esc(recipe?.name ?? "")}">
    <label for="rp">Antal portioner</label><div class="stepper"><button id="rminus" aria-label="Färre">−</button><input class="field" id="rp" inputmode="numeric" value="${portions}"><button id="rplus" aria-label="Fler">+</button></div>
    <label>Ingredienser</label><ul class="items ring-list" id="ri"></ul>
    <div class="search" style="margin-top:8px"><input class="field" id="rq" type="search" placeholder="Lägg till ingrediens…" autocomplete="off"></div>
    <ul class="results" id="rr"></ul>
    <div class="rsum" id="rsum"></div>
    <button class="btn" id="rsave" style="margin-top:16px">Spara recept</button>
    ${recipe ? `<button class="btn ghost" id="rdel" style="margin-top:10px">Ta bort receptet</button>` : ""}`);
  const draw = () => {
    $("#ri").innerHTML = items.length ? items.map((i, n) => `<li><div class="nm"><div>${esc(i.name)}</div></div>
      <input class="field gin" data-g="${n}" inputmode="decimal" value="${fmt(i.grams)}" aria-label="Gram ${esc(i.name)}"><span class="small muted">${foods.get(i.foodId)?.points != null ? esc(foods.get(i.foodId).portion_name || "st") : "g"}</span>
      <button class="del" data-rx="${n}" aria-label="Ta bort ${esc(i.name)}">${ICON.x}</button></li>`).join("") : `<li class="muted small" style="border:0">Sök och lägg till det som ingår, med mängden för hela satsen.</li>`;
    drawSum();
    // bara summan uppdateras vid ändrad mängd (listan ritas inte om mitt i en blur)
    $("#ri").querySelectorAll("[data-g]").forEach((inp) => (inp.onchange = () => { const v = parseFloat(inp.value.replace(",", ".")); if (v > 0) items[inp.dataset.g].grams = v; else inp.value = fmt(items[inp.dataset.g].grams); drawSum(); }));
    $("#ri").querySelectorAll("[data-rx]").forEach((b) => (b.onclick = () => { items.splice(Number(b.dataset.rx), 1); draw(); }));
  };
  const drawSum = () => {
    const tot = items.reduce((a, i) => a + (foods.get(i.foodId) ? ptsOf(foods.get(i.foodId), i.grams) : 0), 0);
    const g = items.reduce((a, i) => a + i.grams, 0);
    $("#rsum").innerHTML = items.length ? `Hela satsen ca ${tot} p · <b>${Math.round(tot / Math.max(1, portions))} p per portion</b> (ca ${fmt(g / Math.max(1, portions), 0)} g)` : "";
  };
  draw();
  const setP = (v) => { portions = Math.max(1, Math.min(100, Math.round(v) || 1)); $("#rp").value = portions; draw(); };
  $("#rminus").onclick = () => setP(portions - 1); $("#rplus").onclick = () => setP(portions + 1); $("#rp").onchange = () => setP(Number($("#rp").value));
  let t;
  $("#rq").oninput = () => { clearTimeout(t); t = setTimeout(async () => {
    const s = $("#rq").value.trim(); if (!s) { $("#rr").innerHTML = ""; return; }
    const list = (await api("foods?q=" + encodeURIComponent(s))).filter((f) => f.id !== recipe?.id).slice(0, 8);
    $("#rr").innerHTML = list.map((f) => foodRow(f)).join("");
    $("#rr").querySelectorAll("[data-food]").forEach((b) => (b.onclick = () => {
      const f = list.find((x) => x.id == b.dataset.food); foods.set(f.id, f);
      items.push({ foodId: f.id, name: f.name, grams: f.points != null ? 1 : Math.round(f.portion_g || 100) });
      $("#rq").value = ""; $("#rr").innerHTML = ""; draw(); $("#rq").focus();
    }));
  }, 180); };
  $("#back").onclick = () => openAdd(meal);
  $("#rsave").onclick = async () => {
    const name = $("#rn").value.trim(); if (!name) { $("#rn").focus(); return toast("Ge receptet ett namn"); }
    if (!items.length) return toast("Lägg till minst en ingrediens");
    try {
      const r = await api(recipe ? "recipes/" + recipe.id : "recipes", { method: recipe ? "PUT" : "POST", body: { name, portions, items: items.map((i) => ({ foodId: i.foodId, grams: i.grams })) } });
      toast(`Sparat: ${r.name} (${r.portionPoints} p/portion)`); openDetail({ ...r.food, lastGrams: r.portion_g }, meal);
    } catch { toast("Kunde inte spara receptet"); }
  };
  if (recipe) $("#rdel").onclick = async () => {
    if (!confirm(`Ta bort receptet ”${recipe.name}”? Det du redan loggat finns kvar.`)) return;
    await api("recipes/" + recipe.id, { method: "DELETE" }); toast("Receptet borttaget"); openAdd(meal);
  };
  if (!recipe) setTimeout(() => $("#rn").focus(), 250);
}

/* ---- ändra post ---- */
async function editEntry(id) {
  const e = S.day.entries.find((x) => x.id === id); if (!e) return;
  if (e.quick) return openQuick(e.meal, e);
  try { const f = await api("food/" + e.foodId); openDetail(f, e.meal, e); } catch { toast("Kunde inte öppna"); }
}

/* ---- veckosammanfattning ---- */
async function openSummary(date) {
  openSheet(`<div class="ph"><h2 id="sheet-title">Veckan</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div><div id="sumb"><div class="skel" style="height:200px"></div></div>`);
  let s; try { s = await api("summary/" + date); } catch { $("#sumb").innerHTML = `<div class="empty">Kunde inte hämta sammanfattningen.</div>`; return; }
  const dl = (d) => new Date(d + "T12:00:00").toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
  const wd = ["M", "T", "O", "T", "F", "L", "S"], maxP = Math.max(s.budget * 1.3, ...s.days.map((d) => d.points));
  const isNow = s.weekStart <= today() && today() <= s.weekEnd;
  const lines = [];
  if (s.daysLogged) lines.push(`Du loggade ${s.daysLogged} av 7 dagar och höll dig inom dagspoängen ${s.daysWithin} av dem.`);
  else lines.push("Ingen mat loggad den här veckan.");
  if (s.weeklyUsed || s.weeklyOver) lines.push(s.weeklyOver ? `Veckopotten tog slut – ${s.weeklyOver} p över.` : `Du använde ${s.weeklyUsed} av ${s.weekly} p i veckopotten.`);
  else if (s.daysLogged) lines.push("Veckopotten behövde inte användas. 💪");
  if (s.weight?.change != null) lines.push(s.weight.change < 0 ? `Vikten gick ner ${fmt(-s.weight.change)} kg. 🎉` : s.weight.change > 0 ? `Vikten gick upp ${fmt(s.weight.change)} kg.` : "Vikten låg still.");
  $("#sumb").innerHTML = `
    <div class="sumnav"><button class="x" id="sprev" aria-label="Föregående vecka">${ICON.left}</button><b>${dl(s.weekStart)} – ${dl(s.weekEnd)}</b>
      <button class="x" id="snext" aria-label="Nästa vecka" ${isNow ? "disabled" : ""}>${ICON.right}</button></div>
    <div class="week" style="margin:14px 0 6px">${s.days.map((d, i) => `<div class="wd ${d.points > s.budget ? "over" : ""}"><div class="col"><i style="height:${Math.round((d.points / maxP) * 100)}%"></i></div>${wd[i]}</div>`).join("")}</div>
    <div class="kpis sumk"><div><span>Poäng totalt</span><b>${s.total}</b></div><div><span>Vikt</span><b>${s.weight ? fmt(s.weight.end) + " kg" : "–"}</b></div>
      <div><span>Steg/dag</span><b>${s.avgSteps != null ? fmt(s.avgSteps, 0) : "–"}</b></div><div><span>Vatten/dag</span><b>${s.avgWater != null ? fmt(s.avgWater) + " glas" : "–"}</b></div></div>
    <ul class="sumlines">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
  $("#sprev").onclick = () => openSummary(addDays(s.weekStart, -7));
  if (!isNow) $("#snext").onclick = () => openSummary(addDays(s.weekStart, 7));
}

// Lägger till flera poster på en gång och visar en gemensam Ångra
async function addedMany(list, what) {
  await loadDay(); renderIdag();
  const p = list.reduce((a, e) => a + e.points, 0);
  toast(`+${p} p · ${what}`, { label: "Ångra", run: async () => { for (const e of list) await api("entries/" + e.id, { method: "DELETE" }).catch(() => {}); await loadDay(); renderIdag(); } });
}
async function copyYesterday(meal, btn) {
  btn.disabled = true;
  try { const list = await api("entries/copy", { method: "POST", body: { from: addDays(S.date, -1), to: S.date, meal } });
    await addedMany(list, `${mealName(meal)} som igår`);
  } catch { btn.disabled = false; toast("Kunde inte kopiera, försök igen"); }
}
function openSaveMeal(meal) {
  const es = S.day.entries.filter((e) => e.meal === meal), sum = es.reduce((a, e) => a + e.points, 0);
  const sugg = { frukost: "Vanlig frukost", lunch: "Vanlig lunch", middag: "Vanlig middag", mellanmal: "Vanligt mellanmål" }[meal];
  openSheet(`<div class="ph"><h2 id="sheet-title">Spara som måltid</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <p class="small muted" style="margin-top:0">Sparade måltider ligger överst när du trycker på Lägg till, och läggs in med ett tryck.</p>
    <label for="mn">Namn</label><input class="field" id="mn" value="${esc(sugg)}" maxlength="40">
    <ul class="items">${es.map((e) => `<li><div class="nm"><div>${esc(e.name)}</div><small>${e.portion_name ? fmt(e.grams) + " " + esc(e.portion_name) : fmt(e.grams, 0) + " g"}</small></div><span class="pill ${e.points ? "" : "zero"}">${e.points}</span></li>`).join("")}</ul>
    <p class="small muted" style="text-align:right">Totalt ${sum} p</p>
    <button class="btn" id="msave">Spara måltiden</button>`);
  $("#msave").onclick = async () => {
    const name = $("#mn").value.trim(); if (!name) { $("#mn").focus(); return toast("Skriv ett namn"); }
    $("#msave").disabled = true;
    try { await api("meals", { method: "POST", body: { name, date: S.date, meal } }); closeSheet(); toast(`Sparad: ${name}`); }
    catch { $("#msave").disabled = false; toast("Kunde inte spara, försök igen"); }
  };
  setTimeout(() => $("#mn").select(), 250);
}
async function go(date) { S.date = date; await loadDay(); renderIdag(); }
async function removeEntry(id) {
  const e = S.day.entries.find((x) => x.id === id);
  await api("entries/" + id, { method: "DELETE" });
  await loadDay(); renderIdag();
  toast(`${e.name} borttagen`, { label: "Ångra", run: async () => { await api("entries", { method: "POST", body: { date: e.date, meal: e.meal, foodId: e.foodId, grams: e.grams } }); await loadDay(); renderIdag(); } });
}

/* ---------------- LÄGG TILL (sheet) ---------------- */
const sheet = $("#sheet"), panel = $(".panel", sheet);
function openSheet(html) {
  if (stopScan) stopScan();
  panel.innerHTML = `<div class="grab"></div>` + html; sheet.hidden = false; document.body.style.overflow = "hidden";
  panel.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeSheet));
}
function closeSheet() { if (stopScan) stopScan(); sheet.hidden = true; document.body.style.overflow = ""; }
sheet.querySelector(".scrim").onclick = closeSheet;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

const foodRow = (f, extra = "") => {
  const p = f.points != null ? f.points : f.zero ? 0 : Math.max(0, Math.round((f.kcal + 4 * f.satfat + 4 * f.sugar - 3 * f.protein) / 33));
  const unit = f.points != null ? `per ${esc(f.portion_name || "portion")}` : `per 100 g · ${fmt(f.kcal, 0)} kcal`;
  return `<li><button data-food="${f.id}"><div class="nm"><div>${esc(f.name)}</div><small>${unit}${extra}</small></div><span class="pill ${p ? "" : "zero"}">${p}</span></button></li>`;
};

async function openAdd(meal) {
  let cache = {};
  openSheet(`<div class="ph"><h2 id="sheet-title">Lägg till i ${esc(mealName(meal).toLowerCase())}</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <div class="search"><input class="field" id="q" type="search" placeholder="Sök livsmedel, t.ex. havregryn" autocomplete="off" enterkeyhint="search">${S.me?.features?.photo ? `<button class="scanbtn" id="photo" aria-label="Fota tallriken">${ICON.camera}</button>` : ""}<button class="scanbtn" id="scan" aria-label="Skanna streckkod">${ICON.barcode}</button></div>
    <div class="qrow"><button class="chip" id="quick">${ICON.bolt} Snabb</button><button class="chip" id="newrec">${ICON.pot} Nytt recept</button></div>
    <div id="res"><div class="skel" style="height:80px"></div></div>
    <p class="small muted" style="text-align:center;margin-top:16px">Hittar du inte? <button class="linkbtn" id="own">Skapa egen mat</button></p>`);
  $("#quick").onclick = () => openQuick(meal);
  $("#newrec").onclick = () => openRecipe(meal);
  const res = $("#res"), q = $("#q");
  const bind = (list) => res.querySelectorAll("[data-food]").forEach((b) => (b.onclick = () => openDetail(list.find((f) => f.id == b.dataset.food), meal)));
  let [recent, meals, recipes] = await Promise.all([api("recent"), api("meals").catch(() => []), api("recipes").catch(() => [])]);
  const recRow = (r) => `<li class="smeal"><button data-rfood="${r.id}"><span class="ai">${ICON.pot}</span><div class="nm"><div>${esc(r.name)}</div>
    <small>${fmt(r.portions)} portioner · ca ${fmt(r.portion_g, 0)} g/portion</small></div><span class="pill ${r.portionPoints ? "" : "zero"}">${r.portionPoints}</span></button>
    <button class="del" data-redit="${r.id}" aria-label="Ändra ${esc(r.name)}">${ICON.pot}</button></li>`;
  const mealRow = (sm) => `<li class="smeal"><button data-meal="${sm.id}"><span class="ai">${ICON.star}</span><div class="nm"><div>${esc(sm.name)}</div>
    <small>${esc(sm.items.map((i) => i.name).join(", "))}</small></div><span class="pill ${sm.points ? "" : "zero"}">${sm.points}</span></button>
    <button class="del" data-mdel="${sm.id}" aria-label="Ta bort ${esc(sm.name)}">${ICON.trash}</button></li>`;
  const showRecent = () => {
    const m = (meals.length ? `<div class="sect">Dina måltider</div><ul class="results">${meals.map(mealRow).join("")}</ul>` : "")
      + (recipes.length ? `<div class="sect">Dina recept</div><ul class="results">${recipes.map(recRow).join("")}</ul>` : "");
    res.innerHTML = m + (recent.length ? `<div class="sect">Dina vanligaste</div><ul class="results">${recent.map((f) => foodRow(f)).join("")}</ul>`
      : `<div class="empty"><div class="e">🔍</div>Sök bland drygt 2 600 livsmedel från Livsmedelsverket.<br>Frukt, bär, grönsaker, baljväxter och ägg är 0 poäng.</div>`);
    bind(recent);
    res.querySelectorAll("[data-rfood]").forEach((b) => (b.onclick = () => { const r = recipes.find((x) => x.id == b.dataset.rfood); openDetail({ ...r.food, lastGrams: r.portion_g }, meal); }));
    res.querySelectorAll("[data-redit]").forEach((b) => (b.onclick = () => openRecipe(meal, recipes.find((x) => x.id == b.dataset.redit))));
    res.querySelectorAll("[data-meal]").forEach((b) => (b.onclick = async () => {
      const sm = meals.find((x) => x.id == b.dataset.meal); b.disabled = true;
      try { const list = await api(`meals/${sm.id}/add`, { method: "POST", body: { date: S.date, meal } }); closeSheet(); await addedMany(list, sm.name); }
      catch { b.disabled = false; toast("Kunde inte lägga till, försök igen"); }
    }));
    res.querySelectorAll("[data-mdel]").forEach((b) => (b.onclick = async () => {
      const sm = meals.find((x) => x.id == b.dataset.mdel);
      if (!confirm(`Ta bort den sparade måltiden ”${sm.name}”? Maten du redan loggat påverkas inte.`)) return;
      try { await api("meals/" + sm.id, { method: "DELETE" }); meals = meals.filter((x) => x !== sm); if (!q.value.trim()) showRecent(); toast("Borttagen"); }
      catch { toast("Kunde inte ta bort"); }
    }));
  };
  showRecent();
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
    const s = q.value.trim(); if (!s) return showRecent();
    const list = cache[s] || (cache[s] = await api("foods?q=" + encodeURIComponent(s)));
    if (q.value.trim() !== s) return;
    res.innerHTML = list.length ? `<ul class="results">${list.map((f) => foodRow(f)).join("")}</ul>` : `<div class="empty"><div class="e">🤔</div>Inget hittades för ”${esc(s)}”.</div>`;
    bind(list);
  }, 160); };
  $("#own").onclick = () => openCustom(meal, q.value.trim());
  $("#scan").onclick = () => openScan(meal);
  if ($("#photo")) $("#photo").onclick = () => openPhoto(meal);
  setTimeout(() => q.focus(), 250);
}

function openDetail(f, meal, entry = null) {
  const perPortion = f.points != null;
  let amount = entry ? entry.grams : perPortion ? 1 : f.lastGrams || 100, m = meal;
  const presets = perPortion ? [0.5, 1, 2, 3] : [...new Set([...(f.portion_g ? [Math.round(f.portion_g)] : []), 25, 50, 100, 150, 200, 300])].sort((a, b) => a - b);
  if (!entry && !perPortion && !f.lastGrams && f.portion_g) amount = Math.round(f.portion_g);
  const pts = () => perPortion ? Math.max(0, Math.round(f.points * amount)) : f.zero ? 0 : Math.max(0, Math.round((f.kcal + 4 * f.satfat + 4 * f.sugar - 3 * f.protein) * amount / 100 / 33));
  openSheet(`<div class="ph">${entry ? "<span></span>" : `<button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button>`}<button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <div class="detail">
      <h2 id="sheet-title" style="font-size:1.3rem">${esc(f.name)}</h2>
      <div class="small muted">${esc(f.group || "")}${f.zero ? ' · <span class="zero-badge">0 poäng</span>' : ""}</div>
      <div class="pts-big"><b id="pts">${pts()}</b><span>poäng</span></div>
      ${perPortion ? "" : `<div class="macros"><div><b>${fmt(f.kcal, 0)}</b><span>kcal</span></div><div><b>${fmt(f.protein)}</b><span>protein</span></div><div><b>${fmt(f.sugar)}</b><span>socker</span></div><div><b>${fmt(f.satfat)}</b><span>mättat fett</span></div></div>
        <p class="small muted" style="text-align:center;margin:-4px 0 6px">per 100 g</p>`}
      <label for="amt">${perPortion ? "Antal " + esc(f.portion_name || "portioner") : "Mängd i gram"}</label>
      <div class="stepper"><button id="minus" aria-label="Minska">−</button><input class="field" id="amt" inputmode="decimal" value="${amount}"><button id="plus" aria-label="Öka">+</button></div>
      <div class="chips" id="pre">${presets.map((p) => `<button class="chip ${p == amount ? "on" : ""}" data-p="${p}">${fmt(p)}${perPortion ? "" : " g"}${!perPortion && f.portion_g && p === Math.round(f.portion_g) ? " · portion" : ""}</button>`).join("")}</div>
      <label>Måltid</label>
      <div class="chips" id="meals">${MEALS.map(([k, l]) => `<button class="chip ${k === m ? "on" : ""}" data-m="${k}">${l}</button>`).join("")}</div>
      <button class="btn" id="save" style="margin-top:20px">${entry ? "Spara ändring" : "Lägg till"}</button>
      ${entry ? `<button class="btn ghost" id="edel" style="margin-top:10px">Ta bort</button>` : ""}
    </div>`);
  const amt = $("#amt"), step = perPortion ? 0.5 : (amount >= 100 ? 25 : 10);
  const upd = () => { const v = parseFloat(String(amt.value).replace(",", ".")); amount = v > 0 ? v : 0; $("#pts").textContent = amount ? pts() : "–";
    $("#save").disabled = !(amount > 0 && amount <= 5000); panel.querySelectorAll("#pre .chip").forEach((c) => c.classList.toggle("on", Number(c.dataset.p) === amount)); };
  amt.oninput = upd;
  $("#minus").onclick = () => { amt.value = Math.max(step, +(amount - step).toFixed(2)); upd(); };
  $("#plus").onclick = () => { amt.value = +(amount + step).toFixed(2); upd(); };
  panel.querySelectorAll("#pre .chip").forEach((c) => (c.onclick = () => { amt.value = c.dataset.p; upd(); }));
  panel.querySelectorAll("#meals .chip").forEach((c) => (c.onclick = () => { m = c.dataset.m; panel.querySelectorAll("#meals .chip").forEach((x) => x.classList.toggle("on", x === c)); }));
  if (entry) {
    $("#edel").onclick = () => { closeSheet(); removeEntry(entry.id); };
    $("#save").onclick = async () => {
      $("#save").disabled = true;
      try { const e = await api("entries/" + entry.id, { method: "PUT", body: { grams: amount, meal: m } }); closeSheet(); await loadDay(); renderIdag(); toast(`Ändrat · ${e.points} p`); }
      catch { $("#save").disabled = false; toast("Kunde inte spara, försök igen"); }
    };
    return;
  }
  $("#back").onclick = () => openAdd(m);
  $("#save").onclick = async () => {
    $("#save").disabled = true;
    try { const e = await api("entries", { method: "POST", body: { date: S.date, meal: m, foodId: f.id, grams: amount } });
      closeSheet(); await loadDay(); renderIdag(); toast(`+${e.points} p · ${e.name}`);
    } catch { $("#save").disabled = false; toast("Kunde inte spara, försök igen"); }
  };
}

function openCustom(meal, name = "", barcode = "") {
  let mode = "points";
  openSheet(`<div class="ph"><button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button><h2 id="sheet-title">Egen mat</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <label for="cn">Namn</label><input class="field" id="cn" value="${esc(name)}" placeholder="t.ex. Mormors kanelbulle" maxlength="80">
    <label>Ange som</label><div class="chips" id="mode"><button class="chip on" data-mode="points">Poäng per portion</button><button class="chip" data-mode="nutr">Näringsvärde per 100 g</button></div>
    <div id="mp"><div class="row"><div><label for="cp">Poäng</label><input class="field" id="cp" inputmode="decimal" placeholder="4"></div>
      <div><label for="cu">Portion</label><input class="field" id="cu" placeholder="st" value="st" maxlength="20"></div></div></div>
    <div id="mn" hidden><div class="row"><div><label for="ck">kcal</label><input class="field" id="ck" inputmode="decimal"></div><div><label for="cpr">Protein g</label><input class="field" id="cpr" inputmode="decimal"></div></div>
      <div class="row"><div><label for="cs">Socker g</label><input class="field" id="cs" inputmode="decimal"></div><div><label for="cf">Mättat fett g</label><input class="field" id="cf" inputmode="decimal"></div></div>
      <p class="small muted">Står på förpackningen under ”Näringsvärde per 100 g”.</p></div>
    ${barcode ? `<p class="small muted">Streckkod ${esc(barcode)} kopplas till maten, så hittar du den direkt nästa gång du skannar.</p>` : ""}
    <button class="btn" id="csave" style="margin-top:20px">Spara och välj</button>`);
  panel.querySelectorAll("#mode .chip").forEach((c) => (c.onclick = () => { mode = c.dataset.mode; panel.querySelectorAll("#mode .chip").forEach((x) => x.classList.toggle("on", x === c));
    $("#mp").hidden = mode !== "points"; $("#mn").hidden = mode === "points"; }));
  $("#back").onclick = () => openAdd(meal);
  const n = (id) => { const v = parseFloat(String($(id).value).replace(",", ".")); return Number.isFinite(v) ? v : 0; };
  $("#csave").onclick = async () => {
    const nm = $("#cn").value.trim(); if (!nm) { $("#cn").focus(); return toast("Skriv ett namn"); }
    const body = mode === "points" ? { name: nm, points: n("#cp"), portion_name: $("#cu").value.trim() || "portion" }
      : { name: nm, kcal: n("#ck"), protein: n("#cpr"), sugar: n("#cs"), satfat: n("#cf") };
    if (barcode) body.barcode = barcode;
    try { const f = await api("custom-foods", { method: "POST", body }); openDetail(f, meal); } catch { toast("Kunde inte spara"); }
  };
  setTimeout(() => $("#cn").focus(), 250);
}


/* ---------------- SKANNA STRECKKOD ---------------- */
let stopScan = null;
const loadZxing = () => window.ZXing ? Promise.resolve(window.ZXing) : new Promise((ok, bad) => {
  const s = document.createElement("script"); s.src = "vendor/zxing.min.js"; s.onload = () => ok(window.ZXing); s.onerror = bad; document.head.appendChild(s);
});
async function openScan(meal) {
  openSheet(`<div class="ph"><button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button><h2 id="sheet-title">Skanna streckkod</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <div class="scanbox"><video id="cam" playsinline muted autoplay></video><div class="frame"><i></i></div></div>
    <p class="small muted" id="scanst" style="text-align:center;margin:10px 0 4px">Startar kameran …</p>
    <label for="bc">Eller skriv in numret under streckkoden</label>
    <div class="row"><input class="field" id="bc" inputmode="numeric" placeholder="7310865004703" maxlength="14"><button class="btn" id="bcgo" style="flex:0 0 auto;width:auto">Sök</button></div>`);
  $("#back").onclick = () => openAdd(meal);
  const st = $("#scanst"), video = $("#cam");
  let done = false;
  const found = async (code) => {
    if (done) return; done = true; if (stopScan) stopScan(); navigator.vibrate?.(40);
    st.textContent = `Letar upp ${code} …`;
    try { const f = await api("barcode/" + code); openDetail(f, meal); }
    catch (e) {
      if (String(e.message) === "not_found") { openCustom(meal, "", code); toast("Produkten finns inte än – fyll i den en gång"); }
      else { done = false; st.textContent = "Kunde inte slå upp streckkoden just nu. Försök igen."; }
    }
  };
  $("#bcgo").onclick = () => { const c = $("#bc").value.replace(/\D/g, ""); if (c.length >= 8) found(c); else toast("Streckkoden har 8–13 siffror"); };
  $("#bc").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#bcgo").click(); });
  try {
    if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("ean_13")) {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
      video.srcObject = stream; await video.play();
      const det = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
      let on = true; stopScan = () => { on = false; stream.getTracks().forEach((t) => t.stop()); stopScan = null; };
      st.textContent = "Håll streckkoden inom ramen";
      const loop = async () => { if (!on) return; try { const r = await det.detect(video); if (r[0]) return found(r[0].rawValue); } catch {} setTimeout(loop, 180); };
      loop();
    } else {
      const Z = await loadZxing();
      const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]]]);
      const reader = new Z.BrowserMultiFormatReader(hints, 200);
      stopScan = () => { reader.reset(); stopScan = null; };
      st.textContent = "Håll streckkoden inom ramen";
      await reader.decodeFromConstraints({ video: { facingMode: "environment" }, audio: false }, video, (res) => { if (res) found(res.getText()); });
    }
  } catch (e) {
    st.textContent = e && e.name === "NotAllowedError" ? "Kameran är blockerad. Tillåt kamera för sidan, eller skriv in numret nedan." : "Kameran gick inte att starta. Skriv in numret nedan.";
  }
}

/* ---------------- FOTA TALLRIKEN ---------------- */
// Bilden krymps i telefonen (max 1280 px) innan den skickas. Den sparas inte någonstans.
async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
  return cv.toDataURL("image/jpeg", 0.82);
}
const kcalOf = (f, g) => (f.points != null ? null : (f.kcal * g) / 100);
const ptsOf = (f, g) => (f.points != null ? Math.max(0, Math.round(f.points * g)) : f.zero ? 0 : Math.max(0, Math.round(((f.kcal + 4 * (f.satfat || 0) + 4 * (f.sugar || 0) - 3 * (f.protein || 0)) * g) / 100 / 33)));

function openPhoto(meal) {
  const pick = document.createElement("input");
  pick.type = "file"; pick.accept = "image/*"; pick.capture = "environment";
  pick.onchange = async () => {
    const file = pick.files?.[0]; if (!file) return;
    openSheet(`<div class="ph"><button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button><h2 id="sheet-title">Fota tallriken</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
      <div class="platepic"><img id="pimg" alt="Din tallrik"><div class="scanline"></div></div>
      <p class="small muted" id="pst" style="text-align:center">Tittar på tallriken …</p>`);
    $("#back").onclick = () => openAdd(meal);
    let img;
    try { img = await shrink(file); $("#pimg").src = img; } catch { $("#pst").textContent = "Kunde inte läsa bilden. Prova en annan."; return; }
    try { const r = await api("plate", { method: "POST", body: { image: img } }); reviewPlate(r, img, meal); }
    catch (e) {
      const m = String(e.message);
      $("#pst").innerHTML = (m === "limit" ? "Du har fotat många tallrikar senaste dygnet. Försök igen senare, eller lägg till maten som vanligt."
        : m === "busy" ? "AI:n är upptagen just nu. Vänta en minut och försök igen."
        : "Det gick inte att analysera bilden just nu.") + ` <button class="linkbtn" id="again">Försök igen</button>`;
      $("#again").onclick = () => openPhoto(meal);
      document.querySelector(".platepic")?.classList.add("done");
    }
  };
  pick.click();
}

function reviewPlate(r, img, meal) {
  let m = meal;
  const rows = r.items.map((it) => ({ ...it, on: true, choice: it.exact && it.candidates[0] ? String(it.candidates[0].id) : "est" }));
  const foodFor = (row) => (row.choice === "est" ? { ...row.estimate, zero: false, points: null, name: row.name } : row.candidates.find((c) => String(c.id) === row.choice));
  const html = () => `<div class="ph"><button class="x" id="back" aria-label="Tillbaka">${ICON.left}</button><h2 id="sheet-title">Din tallrik</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <div class="platepic small"><img src="${img}" alt="Din tallrik"></div>
    ${rows.length ? `<div class="platesum"><div><b id="tkcal">–</b><span>kcal</span></div><div><b id="tpts">–</b><span>poäng</span></div></div>
    <p class="small muted" style="margin:4px 2px 10px">AI:ns gissning – rätta mängder och val innan du sparar. Dolt fett som stekfett syns sällan på bild.</p>
    <ul class="plist">${rows.map((row, i) => `<li class="${row.on ? "" : "off"}" data-i="${i}">
      <div class="prow1"><label class="chk"><input type="checkbox" ${row.on ? "checked" : ""} data-on="${i}" aria-label="Ta med ${esc(row.name)}"><span>${esc(row.name)}</span></label><span class="pill" id="pp${i}">–</span></div>
      <select class="field sel" data-sel="${i}" aria-label="Livsmedel för ${esc(row.name)}">
        ${row.candidates.map((c) => `<option value="${c.id}" ${row.choice === String(c.id) ? "selected" : ""}>${esc(c.name)}${c.points != null ? "" : ` · ${fmt(c.kcal, 0)} kcal/100 g`}</option>`).join("")}
        <option value="est" ${row.choice === "est" ? "selected" : ""}>AI:ns uppskattning · ${fmt(row.estimate.kcal, 0)} kcal/100 g</option></select>
      <div class="prow2"><div class="stepper sm"><button data-minus="${i}" aria-label="Minska">−</button><input class="field" data-g="${i}" inputmode="decimal" value="${row.grams}" aria-label="Gram"><button data-plus="${i}" aria-label="Öka">+</button></div>
        <span class="small muted" id="pk${i}"></span></div></li>`).join("")}</ul>`
      : `<div class="empty"><div class="e">🤔</div>Hittade ingen mat på bilden.</div>`}
    ${r.note ? `<p class="small muted" style="text-align:center">${esc(r.note)}</p>` : ""}
    ${rows.length ? `<label>Måltid</label><div class="chips" id="meals">${MEALS.map(([k, l]) => `<button class="chip ${k === m ? "on" : ""}" data-m="${k}">${l}</button>`).join("")}</div>
    <button class="btn" id="psave" style="margin-top:18px">Lägg till</button>` : `<button class="btn ghost" id="retry">Fota igen</button>`}`;
  openSheet(html());
  $("#back").onclick = () => openAdd(m);
  if (!rows.length) { $("#retry").onclick = () => openPhoto(m); return; }
  const upd = () => {
    let tk = 0, tp = 0, n = 0;
    rows.forEach((row, i) => {
      const f = foodFor(row), g = row.grams > 0 ? row.grams : 0, pts = f ? ptsOf(f, g) : 0, kc = f ? kcalOf(f, g) : null;
      $("#pp" + i).textContent = pts; $("#pp" + i).classList.toggle("zero", !pts);
      $("#pk" + i).textContent = kc != null ? `≈ ${fmt(kc, 0)} kcal` : "";
      panel.querySelector(`li[data-i="${i}"]`).classList.toggle("off", !row.on);
      if (row.on && g) { tp += pts; tk += kc || 0; n++; }
    });
    $("#tkcal").textContent = fmt(tk, 0); $("#tpts").textContent = tp;
    $("#psave").textContent = n ? `Lägg till ${n} ${n === 1 ? "sak" : "saker"} · ${tp} p` : "Välj minst en sak"; $("#psave").disabled = !n;
  };
  panel.querySelectorAll("[data-on]").forEach((c) => (c.onchange = () => { rows[c.dataset.on].on = c.checked; upd(); }));
  panel.querySelectorAll("[data-sel]").forEach((s) => (s.onchange = () => { rows[s.dataset.sel].choice = s.value; upd(); }));
  panel.querySelectorAll("[data-g]").forEach((inp) => (inp.oninput = () => { const v = parseFloat(String(inp.value).replace(",", ".")); rows[inp.dataset.g].grams = v > 0 && v <= 5000 ? v : 0; upd(); }));
  const bump = (i, d) => { const row = rows[i], step = row.grams >= 100 ? 25 : 10; row.grams = Math.max(step, Math.round(row.grams + d * step)); panel.querySelector(`[data-g="${i}"]`).value = row.grams; upd(); };
  panel.querySelectorAll("[data-minus]").forEach((b) => (b.onclick = () => bump(b.dataset.minus, -1)));
  panel.querySelectorAll("[data-plus]").forEach((b) => (b.onclick = () => bump(b.dataset.plus, 1)));
  panel.querySelectorAll("#meals .chip").forEach((c) => (c.onclick = () => { m = c.dataset.m; panel.querySelectorAll("#meals .chip").forEach((x) => x.classList.toggle("on", x === c)); }));
  $("#psave").onclick = async () => {
    const items = rows.filter((row) => row.on && row.grams > 0).map((row) => row.choice === "est" ? { name: row.name, estimate: row.estimate, grams: row.grams } : { foodId: Number(row.choice), grams: row.grams });
    $("#psave").disabled = true;
    try { const es = await api("plate/entries", { method: "POST", body: { date: S.date, meal: m, items } });
      closeSheet(); await loadDay(); renderIdag(); toast(`+${es.reduce((a, e) => a + e.points, 0)} p · tallriken tillagd (≈ ${$("#tkcal")?.textContent || ""} kcal)`.replace(" (≈  kcal)", ""));
    } catch { $("#psave").disabled = false; toast("Kunde inte spara, försök igen"); }
  };
  upd();
}

/* ---------------- VIKT ---------------- */
const RANGES = [["30", "1 mån"], ["90", "3 mån"], ["182", "6 mån"], ["all", "Allt"]];
const wRange = () => { try { return localStorage.getItem("vikt-wrange") || "90"; } catch { return "90"; } };
const DAYMS = 86400000, dms = (d) => new Date(d + "T12:00:00").getTime();
function chart(tr, goal, fc, range) {
  if (tr.length < 2) return `<div class="empty"><div class="e">📈</div>Grafen visas när du har loggat minst två vägningar.</div>`;
  const endT = dms(tr[tr.length - 1].date);
  let vis = range === "all" ? tr : tr.filter((w) => endT - dms(w.date) <= Number(range) * DAYMS);
  if (vis.length < 2) vis = tr.slice(-2);
  const W = 520, H = 250, P = { l: 58, r: 14, t: 14, b: 34 };
  const x0 = dms(vis[0].date); let x1 = endT;
  const span = Math.max(1, (x1 - x0) / DAYMS);
  const showFc = fc && !fc.reached && fc.days <= Math.max(30, span);
  if (showFc) x1 = dms(fc.date);
  const vals = vis.flatMap((w) => [w.kg, w.trend]);
  const useGoal = goal != null && (showFc || Math.abs(goal - vis[vis.length - 1].trend) <= (Math.max(...vals) - Math.min(...vals)) * 1.5 + 2);
  let lo = Math.min(...vals, useGoal ? goal : Infinity), hi = Math.max(...vals, useGoal ? goal : -Infinity); const pad = Math.max(0.5, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const X = (t) => P.l + ((t - x0) / (x1 - x0 || 1)) * (W - P.l - P.r), Y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const path = (k) => vis.map((w, i) => (i ? "L" : "M") + X(dms(w.date)).toFixed(1) + "," + Y(w[k]).toFixed(1)).join("");
  const tl = path("trend"), lastX = X(endT), lastY = Y(vis[vis.length - 1].trend);
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const lbl = (t) => new Date(t).toLocaleDateString("sv-SE", { day: "numeric", month: "short", ...(x1 - x0 > 300 * DAYMS ? { year: "2-digit" } : {}) });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Viktkurva med trendlinje">
    <defs><linearGradient id="wgrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".24"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
    ${ticks.map((t) => `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${P.l - 8}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join("")}
    ${useGoal ? `<line class="goal" x1="${P.l}" x2="${W - P.r}" y1="${Y(goal)}" y2="${Y(goal)}"/>` : ""}
    <path class="area" d="${tl}L${lastX},${H - P.b}L${X(x0)},${H - P.b}Z"/>
    <path class="raw" d="${path("kg")}" vector-effect="non-scaling-stroke"/>
    ${vis.length <= 120 ? vis.map((w) => `<circle class="rdot" cx="${X(dms(w.date)).toFixed(1)}" cy="${Y(w.kg).toFixed(1)}" r="2.6"/>`).join("") : ""}
    <path class="ln" d="${tl}" vector-effect="non-scaling-stroke"/>
    ${showFc ? `<path class="fc" d="M${lastX.toFixed(1)},${lastY.toFixed(1)}L${X(x1).toFixed(1)},${Y(goal).toFixed(1)}"/><circle class="fcdot" cx="${X(x1).toFixed(1)}" cy="${Y(goal).toFixed(1)}" r="5"/>` : ""}
    <circle class="dot" cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="5"/>
    <text x="${P.l}" y="${H - 8}">${lbl(x0)}</text><text x="${W - P.r}" y="${H - 8}" text-anchor="end">${lbl(x1)}</text></svg>
    <p class="small muted legend"><i class="k-t"></i>Trend (utjämnad) <i class="k-r"></i>Vägning${showFc ? " <i class=\"k-f\"></i>Prognos" : ""}</p>`;
}

async function renderVikt() {
  if (!S.weights) { app.innerHTML = `<div class="skel"></div>`; S.weights = await api("weights"); }
  const ws = S.weights, p = S.me.profile, last = ws[ws.length - 1], start = p.start_w ?? ws[0]?.kg, goal = p.goal_w;
  const lost = last && start ? start - last.kg : null, toGoal = last && goal ? last.kg - goal : null;
  const prog = start && goal && last && start !== goal ? Math.max(0, Math.min(100, ((start - last.kg) / (start - goal)) * 100)) : null;
  const todays = ws.find((w) => w.date === today());
  const tr = trend(ws), rt = rate(tr), fc = forecast(tr, goal, rt), now = tr[tr.length - 1], range = wRange();
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "±") + fmt(Math.abs(v));
  const when = fc?.date ? new Date(fc.date + "T12:00:00").toLocaleDateString("sv-SE", fc.days < 75 ? { day: "numeric", month: "short" } : { month: "long", year: "numeric" }) : null;
  app.innerHTML = `
  <div class="top"><div><div class="hello">Din resa</div><h1>Vikt</h1></div></div>
  <section class="card">
    ${last ? `<div class="wbig"><b>${fmt(last.kg)}</b><span class="muted">kg · ${esc(dayLabel(last.date).toLowerCase())}</span></div>
      <div class="kpis"><div><span>Sedan start</span><b style="color:${lost > 0 ? "var(--acc)" : "inherit"}">${lost != null ? (lost > 0 ? "−" : lost < 0 ? "+" : "") + fmt(Math.abs(lost)) + " kg" : "–"}</b></div>
        <div><span>Kvar till mål</span><b>${toGoal != null ? (toGoal <= 0 ? "Nått! 🎉" : fmt(toGoal) + " kg") : "–"}</b></div>
        <div><span>Mål</span><b>${goal ? fmt(goal) + " kg" : "–"}</b></div></div>
      ${prog != null ? `<div class="goalbar" aria-label="${Math.round(prog)} % av målet"><i style="width:${prog}%"></i></div><p class="small muted" style="margin:6px 0 0">${Math.round(prog)} % av vägen till målet</p>` : ""}`
      : `<div class="empty"><div class="e">⚖️</div>Logga din första vägning nedan.${goal ? "" : "<br>Sätt gärna mål under Profil."}</div>`}
  </section>
  <section class="card">
    <h2>${todays ? "Ändra dagens vägning" : "Logga vikt"}</h2>
    <div class="row" style="margin-top:10px;align-items:end">
      <div><label for="wkg">Kg</label><input class="field" id="wkg" inputmode="decimal" placeholder="${last ? fmt(last.kg) : "80,0"}" value="${todays ? fmt(todays.kg) : ""}"></div>
      <div><label for="wd">Datum</label><input class="field" id="wd" type="date" value="${today()}" max="${today()}"></div>
    </div>
    <button class="btn" id="wsave" style="margin-top:14px">Spara</button>
  </section>
  <section class="card"><div class="chead"><h2>Utveckling</h2>${tr.length >= 2 ? `<div class="chips seg" id="wrange">${RANGES.map(([k, l]) => `<button class="chip ${k === range ? "on" : ""}" data-r="${k}">${l}</button>`).join("")}</div>` : ""}</div>
    ${chart(tr, goal, fc, range)}
    ${tr.length >= 2 ? `<div class="kpis trendk"><div><span>Trend</span><b>${fmt(now.trend)} kg</b></div>
      <div><span>Takt/vecka</span><b>${rt != null ? sgn(rt) + " kg" : "–"}</b></div>
      <div><span>Målet nås</span><b>${!goal ? "–" : fc?.reached || (toGoal != null && toGoal <= 0) ? "Nu 🎉" : when ? "ca " + esc(when) : "–"}</b></div></div>
      <p class="small muted" style="margin:4px 0 0">${rt == null ? "Takt och prognos visas när du har vägt dig under minst en vecka." : goal && !fc && toGoal > 0 ? "Med nuvarande takt närmar du dig inte målet – trenden står still eller går uppåt." : "Trenden dämpar vardagliga svängningar (vätska, salt, mage). Takten räknas på de senaste fyra veckorna."}</p>` : ""}</section>
  ${ws.length ? `<section class="card"><h2>Vägningar</h2><ul class="items wlist">${ws.slice().reverse().slice(0, 30).map((w, i, a) => {
    const prev = a[i + 1], diff = prev ? w.kg - prev.kg : null;
    return `<li><div class="nm"><div>${fmt(w.kg)} kg</div><small>${esc(new Date(w.date + "T12:00:00").toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "short", year: "numeric" }))}</small></div>
      ${diff != null ? `<span class="pill ${diff > 0 ? "zero" : ""}">${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${fmt(Math.abs(diff))}</span>` : ""}
      <button class="del" data-wdel="${w.date}" aria-label="Ta bort vägning">${ICON.x}</button></li>`; }).join("")}</ul></section>` : ""}`;
  $("#wsave").onclick = async () => {
    const kg = parseFloat($("#wkg").value.replace(",", "."));
    if (!(kg >= 20 && kg <= 400)) { $("#wkg").focus(); return toast("Skriv vikten i kg, t.ex. 82,4"); }
    const r = await api("weights", { method: "POST", body: { date: $("#wd").value || today(), kg } });
    if (r.daily) { S.me.profile.daily = r.daily; S.day = null; }
    S.weights = await api("weights"); renderVikt(); toast(r.daily ? `Vägning sparad · dina dagspoäng är nu ${r.daily}` : "Vägning sparad");
  };
  app.querySelectorAll("#wrange .chip").forEach((b) => (b.onclick = () => { try { localStorage.setItem("vikt-wrange", b.dataset.r); } catch {} renderVikt(); }));
  app.querySelectorAll("[data-wdel]").forEach((b) => (b.onclick = async () => { await api("weights/" + b.dataset.wdel, { method: "DELETE" }); S.weights = await api("weights"); renderVikt(); }));
}

/* ---------------- PROFIL ---------------- */
function renderProfil() {
  const p = S.me.profile;
  app.innerHTML = `
  <div class="top"><div><div class="hello">${esc(S.me.email)}</div><h1>Profil</h1></div></div>
  <section class="card">
    <label for="pn" style="margin-top:0">Namn</label><input class="field" id="pn" value="${esc(p.name)}" placeholder="Vad ska vi kalla dig?" maxlength="40">
    <div class="row"><div><label for="pd">Poäng per dag</label><input class="field" id="pd" inputmode="numeric" value="${p.daily}" ${p.auto_points ? 'readonly title="Räknas automatiskt"' : ""}>${p.auto_points ? '<small class="muted">räknas automatiskt</small>' : ""}</div>
      <div><label for="pw">Veckopott</label><input class="field" id="pw" inputmode="numeric" value="${p.weekly}"></div></div>
    <div class="row"><div><label for="ps">Startvikt kg</label><input class="field" id="ps" inputmode="decimal" value="${p.start_w != null ? fmt(p.start_w) : ""}"></div>
      <div><label for="pg">Målvikt kg</label><input class="field" id="pg" inputmode="decimal" value="${p.goal_w != null ? fmt(p.goal_w) : ""}"></div></div>
    <div class="row"><div><label for="pwg">Vatten, glas/dag</label><input class="field" id="pwg" inputmode="numeric" value="${p.water_goal ?? 8}"></div>
      <div><label for="psg">Steg/dag</label><input class="field" id="psg" inputmode="numeric" value="${p.steps_goal ?? 8000}"></div></div>
    <label class="toggle"><input type="checkbox" id="pfast" ${p.fasting ? "checked" : ""}><span><b>Fastetimer</b><small>Visa en timer för periodisk fasta på Idag</small></span></label>
    <label class="toggle"><input type="checkbox" id="pshare" ${p.share ? "checked" : ""}><span><b>Dela min svit med familjen</b><small>De ser ditt namn, hur många dagar i rad du loggat och antal utmärkelser – aldrig vad du äter eller väger</small></span></label>
    <button class="btn" id="psave" style="margin-top:18px">Spara</button>
  </section>
  <section class="card"><div class="meal-h"><div class="l"><span class="ai" style="margin-right:10px">⚖️</span><h2>Kropp och mål</h2></div></div>
    <div id="bodyinfo" class="small muted" style="margin:8px 0 12px">${p.height ? "…" : "Fyll i längd, vikt och mål så räknar appen ut dina dagspoäng och föreslår en målvikt."}</div>
    ${p.height ? `<label class="toggle" style="margin:0 0 14px"><input type="checkbox" id="pauto" ${p.auto_points ? "checked" : ""}><span><b>Räkna om poängen automatiskt</b><small>När du väger in dig justeras dagspoängen efter din nya vikt</small></span></label>` : ""}
    <button class="btn ${p.height ? "ghost" : ""}" id="planbtn">${p.height ? "Ändra uppgifter och räkna om" : "Räkna ut mina poäng"}</button>
  </section>
  <section class="card"><div class="meal-h"><h2>Utmärkelser</h2><span class="small muted" id="blong"></span></div><div class="badges" id="badges"><div class="skel" style="height:90px"></div></div></section>
  <section class="card">
    <div class="meal-h"><div class="l"><span class="ai" style="margin-right:10px">${ICON.heart}</span><h2>Apple Hälsa och påminnelse</h2></div></div>
    <p class="small muted">En genväg på iPhone skickar vikt och steg från Hälsa hit varje kväll och påminner dig om du inte har loggat något.</p>
    <button class="btn ghost" id="health">Koppla Apple Hälsa</button>
  </section>
  <section class="card" id="wcard" hidden></section>
  <section class="card">
    <h2>Exportera</h2>
    <p class="small muted">Ladda ner din data som CSV (öppnas i Excel eller Numbers).</p>
    <div class="row"><a class="btn ghost dl-btn" href="api/export/dagbok.csv" download>${ICON.down} Matdagbok</a><a class="btn ghost dl-btn" href="api/export/dagar.csv" download>${ICON.down} Per dag</a></div>
  </section>
  <section class="card">
    <h2>Så räknas poängen</h2>
    <p class="small muted">Poängen bygger på kalorier, och blir högre av socker och mättat fett men lägre av protein:</p>
    <p class="small" style="background:var(--bg2);padding:10px 12px;border-radius:12px;font-weight:600">(kcal + 4 × socker + 4 × mättat fett − 3 × protein) ÷ 33</p>
    <p class="small muted">Frukt, bär, grönsaker, baljväxter och ägg är 0 poäng (inte torkat, friterat, juice eller sylt). Går du över dagens poäng tas resten från veckopotten, som börjar om varje måndag.</p>
    <p class="small muted">Livsmedelsdata: Livsmedelsverkets livsmedelsdatabas.</p>
  </section>`;
  const n = (id) => { const v = $(id).value.trim().replace(",", "."); return v === "" ? null : Number(v); };
  $("#psave").onclick = async () => {
    try { S.me.profile = await api("profile", { method: "PUT", body: { name: $("#pn").value.trim(), daily: n("#pd"), weekly: n("#pw"), start_w: n("#ps"), goal_w: n("#pg"), water_goal: n("#pwg"), steps_goal: n("#psg"), share: $("#pshare").checked, fasting: $("#pfast").checked } });
      S.day = null; S.family = null; toast("Sparat ✓"); } catch { toast("Kontrollera värdena (poäng 5–80, vatten 1–30 glas, steg 500–100 000)"); }
  };
  $("#health").onclick = () => openHealth();
  drawWithings();
  $("#planbtn").onclick = () => openPlan(2);
  if ($("#pauto")) $("#pauto").onchange = async () => {
    try { S.me.profile = await api("profile", { method: "PUT", body: { ...S.me.profile, auto_points: $("#pauto").checked } }); S.day = null; renderProfil(); toast($("#pauto")?.checked ?? S.me.profile.auto_points ? "Automatisk omräkning på" : "Automatisk omräkning av"); }
    catch { toast("Kunde inte spara"); }
  };
  if (p.height) (async () => {
    const ws = S.weights || (S.weights = await api("weights").catch(() => []));
    const w = ws[ws.length - 1]?.kg ?? p.start_w; if (!w || !$("#bodyinfo")) return;
    const pl = await api(`plan?${new URLSearchParams({ height: p.height, weight: w, birth_year: p.birth_year, sex: p.sex || "", activity: p.activity || "latt", pace: p.pace || "normal", goal: p.goal_w ?? "" })}`).catch(() => null);
    if (pl && $("#bodyinfo")) $("#bodyinfo").innerHTML = `${fmt(p.height, 0)} cm · ${fmt(w)} kg · <b>BMI ${fmt(pl.bmi)}</b> (${pl.bmiClass})<br>Energibehov ca ${fmt(pl.tdee, 0)} kcal/dag${pl.losing ? ` · för att gå ner ca ${fmt(pl.targetKcal, 0)} kcal` : ""} · förslag ${pl.daily} p/dag`;
  })();
  api("achievements").then((a) => {
    if (!$("#badges")) return;
    $("#blong").textContent = a.longest ? `längsta svit ${a.longest} dagar` : "";
    const got = a.badges.filter((b) => b.earned).length;
    $("#badges").innerHTML = `<p class="small muted" style="grid-column:1/-1;margin:0 0 4px">${got} av ${a.badges.length}</p>` + a.badges.map((b) => `<div class="badge ${b.earned ? "on" : ""}" title="${esc(b.desc)}"><span>${b.emoji}</span><b>${esc(b.title)}</b><small>${esc(b.desc)}</small></div>`).join("");
  }).catch(() => { if ($("#badges")) $("#badges").innerHTML = ""; });
}

/* ---- Apple Hälsa via Genvägar ---- */
async function openHealth(newToken = null) {
  const res = await api("health-token").catch(() => ({ token: null, shortcut: null }));
  const info = newToken ? null : res.token, link = res.shortcut;
  const url = new URL("api/hook/health", location.href).href;
  const when = (t) => new Date(t).toLocaleString("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const copyRow = (label, val, id) => `<label>${label}</label><div class="copyrow"><code id="${id}">${esc(val)}</code><button class="scanbtn" data-copy="${id}" aria-label="Kopiera ${label.toLowerCase()}">${ICON.copy}</button></div>`;
  const auto = `<li>Öppna <b>Genvägar</b> → fliken <b>Automation</b> → <b>+</b> → <i>Tid på dagen</i>, t.ex. 21:00 dagligen → välj <i>Vikt</i> → <i>Kör direkt</i>.</li>`;
  const easy = link ? `<ol class="easy">
      <li>${newToken ? "Kopiera nyckeln ovan." : info ? "Skapa en ny nyckel (knappen ovan) och kopiera den." : "Tryck <b>Skapa nyckel</b> och kopiera den."}</li>
      <li><a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Hämta genvägen</a> Tryck <b>Lägg till genväg</b> och klistra in nyckeln när den frågar.</li>
      <li>Kör genvägen en gång och tillåt Hälsa.</li>${auto}</ol>` : "";
  openSheet(`<div class="ph"><h2 id="sheet-title">Apple Hälsa</h2><button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <p class="small muted" style="margin-top:0">Skickar din senaste vikt och dagens steg från Hälsa till Vikt, automatiskt varje kväll.</p>
    ${newToken ? `<div class="notice">Kopiera nyckeln nu – den visas bara den här gången.</div>${copyRow("Nyckel", newToken, "ht")}`
      : info ? `<p class="small">✅ Kopplad sedan ${when(info.created)}${info.lastUsed ? ` · senast använd ${when(info.lastUsed)}` : " · inte använd än"}.</p>
        <div class="row"><button class="btn ghost" id="hnew">Ny nyckel</button><button class="btn ghost" id="hdel">Koppla från</button></div>`
      : `<button class="btn" id="hnew">Skapa nyckel</button>`}
    ${easy}
    <details class="howto" ${newToken && !link ? "open" : ""}><summary>${link ? "Bygga genvägen själv" : "Så bygger du genvägen (5 steg)"}</summary><ol>
      <li>Öppna <b>Genvägar</b> → <b>+</b>, döp den till <i>Vikt</i>. Lägg till <b>Text</b> och klistra in nyckeln.</li>
      <li><b>Hitta hälsoexempel</b>: typ <i>Vikt</i>, sortera <i>Startdatum</i> <i>Senaste först</i>, begränsa till <i>1</i>.</li>
      <li><b>Hitta hälsoexempel</b>: typ <i>Steg</i>, <i>Startdatum är idag</i> (inget mer behövs – Vikt summerar).</li>
      <li><b>Hämta innehåll i URL</b>: adress <code>${esc(url)}</code>, metod <i>POST</i>. Rubrik <i>Authorization</i> = variabeln <i>Text</i>. Brödtext <i>JSON</i> med två <i>Text</i>-fält: <i>weight</i> = Hälsoexempel (vikt), <i>steps</i> = Hälsoexempel (steg).</li>
      <li><b>Hämta ordboksvärde</b> <i>text</i> → <b>Visa notis</b>.</li>${auto}
    </ol>
    <p class="small muted"><b>Dela med familjen:</b> tryck ⓘ i genvägen → <i>Importfrågor</i> → lägg till en fråga för Text-fältet (“Klistra in din nyckel från Vikt”) och ta bort din nyckel ur fältet. Sedan <i>Dela</i> → <i>Kopiera iCloud-länk</i>. Med länken inlagd i Vikt får alla en knapp här.</p>
    <p class="small muted">Hälsa är låst när telefonen är låst – körs automationen då hämtas inget den gången.</p></details>`);
  panel.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
    try { await navigator.clipboard.writeText($("#" + b.dataset.copy).textContent); toast("Kopierat"); }
    catch { const r = document.createRange(); r.selectNodeContents($("#" + b.dataset.copy)); getSelection().removeAllRanges(); getSelection().addRange(r); toast("Markerat – kopiera med Kopiera"); }
  }));
  if ($("#hnew")) $("#hnew").onclick = async () => {
    if (info && !confirm("Skapa en ny nyckel? Den gamla slutar fungera och du behöver byta nyckel i genvägen.")) return;
    try { const r = await api("health-token", { method: "POST" }); openHealth(r.token); } catch { toast("Kunde inte skapa nyckel"); }
  };
  if ($("#hdel")) $("#hdel").onclick = async () => {
    if (!confirm("Koppla från Apple Hälsa? Genvägen slutar fungera.")) return;
    await api("health-token", { method: "DELETE" }); openHealth(); toast("Frånkopplad");
  };
}

/* ---- guide: kropp, BMI, målvikt och poäng ---- */
const planDismissed = () => { try { return localStorage.getItem("vikt-plan-nx") === "1"; } catch { return false; } };
const ACT = [["stilla", "Stillasittande", "Kontor, lite rörelse"], ["latt", "Lätt aktiv", "Promenader, tränar 1–2 ggr/v"], ["mattlig", "Måttligt aktiv", "Tränar 3–4 ggr/v eller rörligt jobb"], ["aktiv", "Mycket aktiv", "Tränar nästan dagligen eller fysiskt jobb"]];
async function openPlan(step = 1) {
  const p = S.me.profile, ws = S.weights || (S.weights = await api("weights").catch(() => []));
  const st = { name: p.name || "", sex: p.sex || "", birth_year: p.birth_year || "", height: p.height || "", weight: ws[ws.length - 1]?.kg ?? p.start_w ?? "",
    activity: p.activity || "latt", pace: p.pace || "normal", goal: p.goal_w ?? null, auto: p.height ? p.auto_points : true, plan: null, goalTouched: p.goal_w != null };
  const first = step === 1;
  const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
  const dots = (n) => `<div class="steps">${[1, 2, 3, 4].filter((i) => first || i > 1).map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div>`;
  const shell = (n, title, body, next = "Nästa") => openSheet(`<div class="ph">${n > (first ? 1 : 2) ? `<button class="x" id="pback" aria-label="Tillbaka">${ICON.left}</button>` : "<span></span>"}${dots(n)}<button class="x" data-close aria-label="Stäng">${ICON.x}</button></div>
    <h2 id="sheet-title" style="font-size:1.35rem;margin:4px 0 6px">${title}</h2>${body}<button class="btn" id="pnext" style="margin-top:22px">${next}</button>`);
  const go = (n) => [null, s1, s2, s3, s4][n]();
  function s1() {
    shell(1, "Välkommen till Vikt 👋", `<p class="muted small" style="margin-top:0">Poäng- och viktdagbok för familjen. Först några frågor så att poängen passar just dig – det tar en minut.</p>
      <label for="on">Vad heter du?</label><input class="field" id="on" maxlength="40" value="${esc(st.name)}" placeholder="Förnamn">`);
    $("#pnext").onclick = () => { st.name = $("#on").value.trim(); if (!st.name) { $("#on").focus(); return toast("Skriv ditt namn"); } go(2); };
    setTimeout(() => $("#on").focus(), 250);
  }
  function s2() {
    shell(2, "Om dig", `<p class="muted small" style="margin-top:0">Används bara för att räkna ut ditt energibehov och BMI. Ingen annan ser det.</p>
      <label>Kön</label><div class="chips" id="osex">${[["k", "Kvinna"], ["m", "Man"], ["", "Vill inte ange"]].map(([k, l]) => `<button class="chip ${st.sex === k ? "on" : ""}" data-m="${k}">${l}</button>`).join("")}</div>
      <div class="row"><div><label for="oby">Födelseår</label><input class="field" id="oby" inputmode="numeric" maxlength="4" placeholder="1985" value="${st.birth_year}"></div>
        <div><label for="oh">Längd (cm)</label><input class="field" id="oh" inputmode="numeric" placeholder="170" value="${st.height}"></div></div>
      <label for="ow">Vikt i dag (kg)</label><input class="field" id="ow" inputmode="decimal" placeholder="80,0" value="${st.weight !== "" ? fmt(st.weight) : ""}">`);
    panelChips("#osex", (k) => (st.sex = k));
    if ($("#pback")) $("#pback").onclick = () => go(1);
    $("#pnext").onclick = () => {
      const y = num($("#oby").value), h = num($("#oh").value), w = num($("#ow").value), yr = Number(today().slice(0, 4));
      if (!(y >= 1920 && y <= yr - 10)) { $("#oby").focus(); return toast("Skriv födelseår, t.ex. 1985"); }
      if (!(h >= 120 && h <= 230)) { $("#oh").focus(); return toast("Skriv längden i cm, t.ex. 172"); }
      if (!(w >= 30 && w <= 300)) { $("#ow").focus(); return toast("Skriv vikten i kg, t.ex. 82,4"); }
      if (w !== st.weight && !st.goalTouched) st.goal = null;
      Object.assign(st, { birth_year: y, height: h, weight: w }); go(3);
    };
  }
  function s3() {
    shell(3, "Din vardag", `<label style="margin-top:0">Hur aktiv är du?</label><div class="opts" id="oact">${ACT.map(([k, l, d]) => `<button class="opt ${st.activity === k ? "on" : ""}" data-m="${k}"><b>${l}</b><small>${d}</small></button>`).join("")}</div>
      <label>Hur snabbt vill du gå ner?</label><div class="opts two" id="opace"><button class="opt ${st.pace === "lugn" ? "on" : ""}" data-m="lugn"><b>Lugnt</b><small>ca 0,25 kg/vecka</small></button><button class="opt ${st.pace === "normal" ? "on" : ""}" data-m="normal"><b>Normalt</b><small>ca 0,5 kg/vecka</small></button></div>`);
    const pick = (sel, key) => panel.querySelectorAll(sel + " .opt").forEach((b) => (b.onclick = () => { st[key] = b.dataset.m; panel.querySelectorAll(sel + " .opt").forEach((x) => x.classList.toggle("on", x === b)); }));
    pick("#oact", "activity"); pick("#opace", "pace");
    $("#pback").onclick = () => go(2); $("#pnext").onclick = () => go(4);
  }
  async function s4() {
    const q = () => new URLSearchParams({ height: st.height, weight: st.weight, birth_year: st.birth_year, sex: st.sex, activity: st.activity, pace: st.pace, goal: st.goal ?? "" });
    try { st.plan = await api("plan?" + q()); } catch { return toast("Kunde inte räkna, kontrollera uppgifterna"); }
    if (st.goal == null) st.goal = st.plan.suggestedGoal;
    const pl = st.plan, pos = (b) => Math.max(0, Math.min(100, ((b - 15) / 25) * 100));
    shell(4, "Ditt förslag", `
      <div class="bmi"><div><span class="muted small">BMI</span><b>${fmt(pl.bmi)}</b><span class="bmic ${pl.bmiClass}">${pl.bmiClass}</span></div>
        <div class="bmiscale"><i class="seg u"></i><i class="seg n"></i><i class="seg o"></i><i class="seg f"></i><em style="left:${pos(pl.bmi)}%"></em></div>
        <div class="bmilbl"><span>18,5</span><span>25</span><span>30</span></div></div>
      <p class="small muted">Normalvikt för din längd är ${fmt(pl.healthy[0])}–${fmt(pl.healthy[1])} kg.${pl.minor ? " Du är under 18 – appen räknar då inte med något underskott. Prata med skolsköterska eller vårdcentral om du vill gå ner i vikt." : pl.bmiClass === "undervikt" ? " Ditt BMI är lågt – appen räknar därför inte med att du ska gå ner." : ""}</p>
      <label for="og">Målvikt (kg)</label>
      <div class="stepper"><button id="ogm" aria-label="Minska">−</button><input class="field" id="og" inputmode="decimal" value="${fmt(st.goal)}"><button id="ogp" aria-label="Öka">+</button></div>
      <div class="chips">${pl.suggestedGoal !== st.weight ? `<button class="chip" data-g="${pl.suggestedGoal}">Förslag: ${fmt(pl.suggestedGoal)} kg (BMI 24,9)</button>` : ""}${pl.firstGoal ? `<button class="chip" data-g="${pl.firstGoal}">Första delmål: ${fmt(pl.firstGoal)} kg (−10 %)</button>` : ""}</div>
      <div class="planres" id="pres"></div>
      <label class="toggle"><input type="checkbox" id="oauto" ${st.auto ? "checked" : ""}><span><b>Räkna om automatiskt</b><small>Dagspoängen justeras när du väger in dig</small></span></label>
      <p class="small muted">Beräkningen är en uppskattning (Mifflin–St Jeor) och inte medicinsk rådgivning. Du kan alltid ändra poängen under Profil.</p>`, first ? "Kom igång" : "Spara");
    const res = () => { const x = st.plan;
      $("#pres").innerHTML = `<div><b>${x.daily}</b><span>poäng/dag</span></div><div><b>${x.weekly}</b><span>veckopott</span></div><div><b>${fmt(x.targetKcal, 0)}</b><span>kcal/dag</span></div>
        <p>${x.losing ? `Energibehov ca ${fmt(x.tdee, 0)} kcal – med underskott når du ${fmt(st.goal)} kg på ungefär ${x.weeksToGoal} veckor.` : "Du håller vikten på den här nivån."}</p>`; };
    res();
    let t; const upd = async (v) => { st.goal = v; st.goalTouched = true; clearTimeout(t); t = setTimeout(async () => { try { st.plan = await api("plan?" + q()); res(); } catch {} }, 200); };
    $("#og").oninput = () => { const v = num($("#og").value); if (v >= 30 && v <= 300) upd(v); };
    $("#ogm").onclick = () => { $("#og").value = fmt(st.goal - 0.5); upd(st.goal - 0.5); };
    $("#ogp").onclick = () => { $("#og").value = fmt(st.goal + 0.5); upd(st.goal + 0.5); };
    panel.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => { $("#og").value = fmt(Number(b.dataset.g)); upd(Number(b.dataset.g)); }));
    $("#pback").onclick = () => go(3);
    $("#pnext").onclick = async () => {
      $("#pnext").disabled = true;
      try {
        const prof = await api("profile", { method: "PUT", body: { ...S.me.profile, name: st.name, daily: st.plan.daily, start_w: S.me.profile.start_w ?? st.weight, goal_w: st.goal,
          height: st.height, sex: st.sex || null, birth_year: st.birth_year, activity: st.activity, pace: st.pace, auto_points: $("#oauto").checked } });
        const last = S.weights[S.weights.length - 1];
        if (!last || last.date !== today() || last.kg !== st.weight) await api("weights", { method: "POST", body: { date: today(), kg: st.weight } });
        S.me.profile = await api("me").then((m) => m.profile).catch(() => prof); S.weights = null; S.day = null;
        closeSheet(); await show(S.tab === "profil" && !first ? "profil" : "idag");
        toast(`Klart! Du har ${S.me.profile.daily} poäng per dag${first ? " – lycka till!" : ""}`);
      } catch { $("#pnext").disabled = false; toast("Kunde inte spara, försök igen"); }
    };
  }
  go(step);
}

/* ---- Withings-våg ---- */
async function drawWithings(st = null) {
  const el = $("#wcard"); if (!el) return;
  st = st || (await api("withings").catch(() => null));
  if (!st || !st.enabled) { el.hidden = true; return; }
  const when = (t) => new Date(t).toLocaleString("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  el.hidden = false;
  el.innerHTML = `<div class="meal-h"><div class="l"><span class="ai" style="margin-right:10px">⚖️</span><h2>Våg (Withings)</h2></div></div>
    ${st.connected ? `<p class="small">✅ Kopplad${st.lastSync ? " · hämtat " + when(st.lastSync) : ""}</p>
        ${st.error ? `<p class="small" style="color:var(--warn)">Senaste hämtningen misslyckades. Försök igen, eller koppla om vågen om det inte hjälper.</p>` : ""}
        <p class="small muted">Nya vägningar hämtas automatiskt varje halvtimme. Väger du dig flera gånger samma dag sparas den senaste.</p>
        <div class="row"><button class="btn ghost" id="wsync">Hämta nu</button><button class="btn ghost" id="wdisc">Koppla från</button></div>`
      : `<p class="small muted">Har du en Withings-våg? Koppla ditt Withings-konto så kommer vikten in automatiskt – ett alternativ till Apple Hälsa, ingen genväg behövs. Vägningar från de senaste 30 dagarna hämtas direkt.</p>
        <button class="btn ghost" id="wconn">Koppla Withings</button>`}`;
  if ($("#wconn")) $("#wconn").onclick = async () => {
    try { const r = await api("withings/connect", { method: "POST" }); location.href = r.url; } catch { toast("Kunde inte starta kopplingen"); }
  };
  if ($("#wsync")) $("#wsync").onclick = async () => {
    $("#wsync").disabled = true;
    try {
      const r = await api("withings/sync", { method: "POST" });
      S.weights = null; if (r.daily) { S.me.profile.daily = r.daily; S.day = null; }
      toast(r.saved.length ? `${r.saved.length === 1 ? "1 ny vägning" : r.saved.length + " nya vägningar"} hämtade${r.daily ? " · dagspoäng " + r.daily : ""}` : "Inga nya vägningar");
      drawWithings(r);
    } catch { toast("Kunde inte nå Withings just nu"); drawWithings(); }
  };
  if ($("#wdisc")) $("#wdisc").onclick = async () => {
    if (!confirm("Koppla från Withings? Vägningar som redan hämtats ligger kvar.")) return;
    drawWithings(await api("withings", { method: "DELETE" }));
  };
}

/* ---------------- start ---------------- */
async function show(tab) {
  S.tab = tab; if (location.hash.slice(1) !== tab) history.replaceState(null, "", "#" + tab);
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  window.scrollTo(0, 0);
  if (tab === "idag") { renderIdag(); if (!S.day || S.day.date !== S.date) { await loadDay(); } renderIdag(); }
  if (tab === "vikt") await renderVikt();
  if (tab === "profil") renderProfil();
}
document.querySelectorAll(".tabbar button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
window.addEventListener("hashchange", () => { const h = location.hash.slice(1); if (S.me && ["idag", "vikt", "profil"].includes(h) && h !== S.tab) { closeSheet(); show(h); } });
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.tab === "idag" && S.date < today() && S.day && S.day.date === S.date && S.date === addDays(today(), -1)) go(today()); });

(async () => {
  try { S.me = await api("me"); } catch { app.innerHTML = `<div class="empty"><div class="e">😕</div>Kunde inte ansluta. Försök igen om en stund.</div>`; return; }
  const h = location.hash.slice(1);
  if (h.startsWith("withings-")) { // tillbaka från Withings
    await show("profil");
    toast(h === "withings-ok" ? "Withings kopplad – vägningarna hämtas" : "Kopplingen till Withings misslyckades, försök igen");
    S.weights = null;
    return void ("serviceWorker" in navigator && navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  await show(["idag", "vikt", "profil"].includes(h) ? h : "idag");
  if (h === "add" && S.me.profile.name) openAdd(defaultMeal());
  if (!S.me.profile.name) openPlan(1);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
