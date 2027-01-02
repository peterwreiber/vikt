import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { calcPoints, isZeroFood } from "./points.js";

// Vardagsord som heter annat i Livsmedelsverkets databas
const ALIASES = { "knäckebröd": "hårt bröd", "knäcke": "hårt bröd", "hårdbröd": "hårt bröd", "mjölk": "mjölk", "kaffe": "kaffe", "läsk": "läsk" };
const lc = (s) => (s || "").toLocaleLowerCase("sv-SE");

export function openDb(path, seedFoods = []) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS foods(id INTEGER PRIMARY KEY, name TEXT, name_lc TEXT, grp TEXT, kcal REAL, satfat REAL, sugar REAL, protein REAL,
      fat REAL, carbs REAL, fiber REAL, zero INTEGER DEFAULT 0, owner TEXT, points REAL, portion_g REAL, portion_name TEXT);
    CREATE INDEX IF NOT EXISTS foods_owner ON foods(owner);
    CREATE TABLE IF NOT EXISTS profiles(email TEXT PRIMARY KEY, name TEXT, daily INTEGER, weekly INTEGER, start_w REAL, goal_w REAL);
    CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, date TEXT, meal TEXT, food_id INTEGER, food_name TEXT,
      grams REAL, points INTEGER, created INTEGER);
    CREATE INDEX IF NOT EXISTS entries_ud ON entries(email, date);
    CREATE TABLE IF NOT EXISTS barcodes(code TEXT, owner TEXT, food_id INTEGER, PRIMARY KEY(code, owner));
    CREATE TABLE IF NOT EXISTS weights(email TEXT, date TEXT, kg REAL, PRIMARY KEY(email, date));
    CREATE TABLE IF NOT EXISTS plate_log(email TEXT, ts INTEGER);
    CREATE INDEX IF NOT EXISTS plate_log_e ON plate_log(email, ts);
    CREATE TABLE IF NOT EXISTS saved_meals(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, name TEXT, items TEXT, created INTEGER);
    CREATE INDEX IF NOT EXISTS saved_meals_e ON saved_meals(email);
    CREATE TABLE IF NOT EXISTS daily(email TEXT, date TEXT, water INTEGER DEFAULT 0, steps INTEGER, steps_src TEXT, PRIMARY KEY(email, date));
    CREATE TABLE IF NOT EXISTS withings(email TEXT PRIMARY KEY, userid TEXT, access TEXT, refresh TEXT, expires INTEGER, connected INTEGER, last_update INTEGER, last_sync INTEGER, last_error TEXT);
    CREATE TABLE IF NOT EXISTS hook_tokens(hash TEXT PRIMARY KEY, email TEXT UNIQUE, created INTEGER, last_used INTEGER);
    CREATE TABLE IF NOT EXISTS recipes(food_id INTEGER PRIMARY KEY, email TEXT, items TEXT, portions REAL, total_g REAL);
    CREATE TABLE IF NOT EXISTS badges(email TEXT, key TEXT, earned INTEGER, PRIMARY KEY(email, key));
    CREATE TABLE IF NOT EXISTS fasts(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, start INTEGER, end INTEGER, goal_h REAL);
    CREATE INDEX IF NOT EXISTS fasts_e ON fasts(email, start);
    CREATE TABLE IF NOT EXISTS cheers(id INTEGER PRIMARY KEY AUTOINCREMENT, from_email TEXT, to_email TEXT, emoji TEXT, ts INTEGER, seen INTEGER DEFAULT 0);
  `);
  // Kolumner som tillkommit efter 1.0 (SQLite saknar ADD COLUMN IF NOT EXISTS)
  const addCol = (t, c, def) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
  addCol("profiles", "water_goal", "INTEGER");
  addCol("profiles", "steps_goal", "INTEGER");
  addCol("profiles", "share", "INTEGER DEFAULT 0");
  addCol("profiles", "fasting", "INTEGER DEFAULT 0");
  for (const [c, t] of [["height", "REAL"], ["sex", "TEXT"], ["birth_year", "INTEGER"], ["activity", "TEXT"], ["pace", "TEXT"], ["auto_points", "INTEGER DEFAULT 0"]]) addCol("profiles", c, t);
  // Livsmedelsverkets livsmedel (owner NULL) uppdateras vid varje start
  const up = db.prepare(`INSERT INTO foods(id,name,name_lc,grp,kcal,satfat,sugar,protein,fat,carbs,fiber,zero) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,name_lc=excluded.name_lc,grp=excluded.grp,kcal=excluded.kcal,satfat=excluded.satfat,
    sugar=excluded.sugar,protein=excluded.protein,fat=excluded.fat,carbs=excluded.carbs,fiber=excluded.fiber,zero=excluded.zero WHERE owner IS NULL`);
  db.exec("BEGIN");
  for (const f of seedFoods) up.run(f.id, f.name.trim(), lc(f.name.trim()), f.group || "", f.kcal || 0, f.satfat || 0, f.sugar || 0, f.protein || 0,
    f.fat || 0, f.carbs || 0, f.fiber || 0, isZeroFood(f.name, f.group) ? 1 : 0);
  db.exec("COMMIT");
  // kcal per post (1.4.0) – fylls i för gamla poster efter att livsmedlen lästs in
  if (!db.prepare("PRAGMA table_info(entries)").all().some((r) => r.name === "kcal")) {
    db.exec("ALTER TABLE entries ADD COLUMN kcal REAL");
    db.exec("UPDATE entries SET kcal = (SELECT CASE WHEN f.points IS NULL THEN ROUND(f.kcal * entries.grams / 100) END FROM foods f WHERE f.id = entries.food_id)");
  }

  const toFood = (r) => r && ({ id: r.id, name: r.name, group: r.grp, kcal: r.kcal, satfat: r.satfat, sugar: r.sugar, protein: r.protein,
    fat: r.fat, carbs: r.carbs, fiber: r.fiber, zero: !!r.zero, custom: !!r.owner, points: r.points, portion_g: r.portion_g, portion_name: r.portion_name });
  const nextId = () => Math.max(999999, db.prepare("SELECT MAX(id) m FROM foods").get().m || 0) + 1;
  const entryKcal = (f, grams) => (f.points == null && f.kcal ? Math.round((f.kcal * grams) / 100) : null);
  const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
  const getFood = (id, email) => toFood(db.prepare("SELECT * FROM foods WHERE id=? AND (owner IS NULL OR owner=?)").get(id, email));

  // Skriv in WAL i huvudfilen så att en vanlig filkopia av vikt.db blir komplett
  const checkpoint = () => { try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch {} };
  checkpoint();

  return {
    checkpoint,
    raw: db,
    getFood,
    searchFoods(q, email, limit = 40) {
      const s = lc(q).trim().replace(/\s+/g, " "); if (!s) return [];
      const alt = Object.entries(ALIASES).find(([k]) => s.startsWith(k))?.[1] || s;
      const rows = db.prepare(`SELECT * FROM foods WHERE (owner IS NULL OR owner=?) AND (instr(name_lc, ?) > 0 OR instr(name_lc, ?) > 0)
        ORDER BY (owner IS NOT NULL) DESC, (name_lc = ?) DESC, (substr(name_lc,1,length(?)+1) = ? || ' ') DESC, (substr(name_lc,1,length(?))=?) DESC,
        (instr(name_lc, ' ' || ?) > 0) DESC, length(name) LIMIT ?`).all(email, s, alt, s, s, s, s, s, s, limit);
      return rows.map(toFood);
    },
    // För foto-analysen: alla ord ska finnas i namnet (i valfri ordning); hittas inget släpps ett ord i taget från slutet,
    // sedan provas varje ord för sig (längst först, även avkortat).
    // Returnerar { foods, exact } där exact = alla sökord hittades.
    matchFoods(q, email, limit = 5) {
      const words = lc(q).replace(/[^\p{L}\d ]/gu, " ").split(/\s+/).filter((w) => w.length >= 3).slice(0, 4);
      const run = (ws) => {
        if (!ws.length) return [];
        const cond = ws.map(() => "instr(' ' || name_lc, ' ' || ?) > 0").join(" AND ");
        return db.prepare(`SELECT * FROM foods WHERE (owner IS NULL OR owner=?) AND ${cond}
          ORDER BY (substr(name_lc,1,length(?))=?) DESC, length(name) LIMIT ?`).all(email, ...ws, ws[0], ws[0], limit).map(toFood);
      };
      for (let n = words.length; n >= 1; n--) { const r = run(words.slice(0, n)); if (r.length) return { foods: r, exact: n === words.length && words.some((w) => lc(r[0].name).startsWith(w)) }; }
      for (const w of [...words].sort((a, b) => b.length - a.length)) {
        for (const stem of [w.length > 6 ? w.slice(0, -2) : null, w.length > 8 ? w.slice(0, 6) : null].filter(Boolean)) {
          const r = run([stem]); if (r.length) return { foods: r, exact: false };
        }
      }
      return { foods: [], exact: false };
    },
    addCustomFood(email, f) {
      const id = nextId();
      const name = String(f.name || "").trim().slice(0, 80);
      db.prepare(`INSERT INTO foods(id,name,name_lc,grp,kcal,satfat,sugar,protein,fat,carbs,fiber,zero,owner,points,portion_g,portion_name)
        VALUES(?,?,?,?,?,?,?,?,0,0,0,?,?,?,?,?)`).run(id, name, lc(name), "Egen", Number(f.kcal) || 0, Number(f.satfat) || 0, Number(f.sugar) || 0,
        Number(f.protein) || 0, f.zero ? 1 : 0, email, f.points != null && f.points !== "" ? Number(f.points) : null, Number(f.portion_g) || null, f.portion_name || null);
      if (/^\d{8,14}$/.test(String(f.barcode || ""))) db.prepare("INSERT OR REPLACE INTO barcodes(code,owner,food_id) VALUES(?,?,?)").run(String(f.barcode), email, id);
      return getFood(id, email);
    },
    findBarcode(code, email) {
      const r = db.prepare("SELECT food_id FROM barcodes WHERE code=? AND owner IN (?, '') ORDER BY owner='' LIMIT 1").get(code, email);
      return r ? getFood(r.food_id, email) : null;
    },
    addBarcodeFood(code, f) {
      const id = nextId(), name = String(f.name).slice(0, 100);
      db.prepare(`INSERT INTO foods(id,name,name_lc,grp,kcal,satfat,sugar,protein,fat,carbs,fiber,zero,owner,points,portion_g,portion_name)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,0,NULL,NULL,?,NULL)`).run(id, name, lc(name), "Streckkod", f.kcal, f.satfat, f.sugar, f.protein, f.fat, f.carbs, f.fiber, f.portion_g);
      db.prepare("INSERT OR REPLACE INTO barcodes(code,owner,food_id) VALUES(?,'',?)").run(code, id);
      return getFood(id, "");
    },
    addEntry(email, { date, meal, foodId, grams }) {
      const f = getFood(foodId, email); if (!f) return null;
      const points = calcPoints(f, grams);
      const r = db.prepare("INSERT INTO entries(email,date,meal,food_id,food_name,grams,points,created,kcal) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(email, date, meal, f.id, f.name, grams, points, Date.now(), entryKcal(f, grams));
      return { id: Number(r.lastInsertRowid), date, meal, foodId: f.id, name: f.name, grams, points, kcal: entryKcal(f, grams), custom: f.custom, portion_name: f.portion_name };
    },
    // Snabbregistrering: bara namn + poäng (+ ev. kcal), inget livsmedel
    addQuick(email, { date, meal, name, points, kcal }) {
      const nm = String(name || "").trim().slice(0, 60) || "Snabbregistrering", p = Math.round(points), k = kcal == null ? null : Math.round(kcal);
      const r = db.prepare("INSERT INTO entries(email,date,meal,food_id,food_name,grams,points,created,kcal) VALUES(?,?,?,NULL,?,1,?,?,?)").run(email, date, meal, nm, p, Date.now(), k);
      return { id: Number(r.lastInsertRowid), date, meal, foodId: null, name: nm, grams: 1, points: p, kcal: k, quick: true };
    },
    // Lägger till flera poster i en transaktion (poängen räknas om med dagens näringsvärden)
    addEntries(email, date, meal, items) {
      db.exec("BEGIN");
      try { const out = items.map((i) => i.quick ? this.addQuick(email, { date, meal, ...i }) : this.addEntry(email, { date, meal, foodId: i.foodId, grams: i.grams })).filter(Boolean); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    mealItemsFromDay(email, date, meal) {
      return db.prepare("SELECT food_id, grams, food_name, points, kcal FROM entries WHERE email=? AND date=? AND meal=? ORDER BY created, id").all(email, date, meal)
        .map((r) => r.food_id == null ? { quick: true, name: r.food_name, points: r.points, kcal: r.kcal } : { foodId: r.food_id, grams: r.grams });
    },
    copyMeal(email, from, to, meal) { return this.addEntries(email, to, meal, this.mealItemsFromDay(email, from, meal)); },
    savedMeals(email) {
      return db.prepare("SELECT * FROM saved_meals WHERE email=? ORDER BY name COLLATE NOCASE, id").all(email).map((r) => {
        const items = JSON.parse(r.items).map((i) => { if (i.quick) return { quick: true, name: i.name, points: i.points, kcal: i.kcal ?? null };
          const f = getFood(i.foodId, email); return f && { foodId: f.id, name: f.name, grams: i.grams, portion_name: f.portion_name, points: calcPoints(f, i.grams) }; }).filter(Boolean);
        return { id: r.id, name: r.name, items, points: items.reduce((a, i) => a + i.points, 0) };
      });
    },
    // items = [{ foodId, grams }]; okända/andras livsmedel hoppas över. null om inget giltigt finns kvar.
    saveMeal(email, name, items) {
      const ok = items.filter((i) => i.quick || getFood(Number(i.foodId), email)).map((i) => i.quick ? { quick: true, name: String(i.name).slice(0, 60), points: i.points, kcal: i.kcal ?? null } : { foodId: Number(i.foodId), grams: i.grams });
      if (!ok.length) return null;
      const r = db.prepare("INSERT INTO saved_meals(email,name,items,created) VALUES(?,?,?,?)").run(email, String(name).trim().slice(0, 40), JSON.stringify(ok), Date.now());
      return this.savedMeals(email).find((m) => m.id === Number(r.lastInsertRowid));
    },
    deleteSavedMeal(email, id) { return db.prepare("DELETE FROM saved_meals WHERE id=? AND email=?").run(id, email).changes > 0; },
    addSavedMeal(email, id, date, meal) {
      const m = this.savedMeals(email).find((x) => x.id === id);
      return m ? this.addEntries(email, date, meal, m.items) : null;
    },
    updateEntry(email, id, { grams, meal, points, name, kcal }) {
      const e = db.prepare("SELECT * FROM entries WHERE id=? AND email=?").get(id, email); if (!e) return null;
      if (e.food_id == null) {
        db.prepare("UPDATE entries SET meal=?, points=?, food_name=?, kcal=? WHERE id=?").run(meal, points != null ? Math.round(points) : e.points,
          name ? String(name).trim().slice(0, 60) : e.food_name, kcal !== undefined ? (kcal == null ? null : Math.round(kcal)) : e.kcal, id);
        return this.entriesFor(email, e.date, e.date).find((x) => x.id === id);
      }
      const f = getFood(e.food_id, email); if (!f || grams == null) return null;
      db.prepare("UPDATE entries SET grams=?, meal=?, points=?, kcal=? WHERE id=?").run(grams, meal, calcPoints(f, grams), entryKcal(f, grams), id);
      return this.entriesFor(email, e.date, e.date).find((x) => x.id === id);
    },
    getDaily(email, date) {
      const r = db.prepare("SELECT water, steps, steps_src FROM daily WHERE email=? AND date=?").get(email, date);
      return { water: r?.water ?? 0, steps: r?.steps ?? null, stepsFrom: r?.steps_src ?? null };
    },
    // Sätter de fält som skickas (water/steps), övriga lämnas orörda
    setDaily(email, date, { water, steps, src = "manuell" }) {
      const cur = this.getDaily(email, date);
      const w = water ?? cur.water, s = steps !== undefined ? steps : cur.steps, ss = steps !== undefined ? (steps == null ? null : src) : cur.stepsFrom;
      db.prepare(`INSERT INTO daily(email,date,water,steps,steps_src) VALUES(?,?,?,?,?) ON CONFLICT(email,date) DO UPDATE SET
        water=excluded.water, steps=excluded.steps, steps_src=excluded.steps_src`).run(email, date, w, s, ss);
      return this.getDaily(email, date);
    },
    dailyRange(email, from, to) { return db.prepare("SELECT date, water, steps FROM daily WHERE email=? AND date BETWEEN ? AND ? ORDER BY date").all(email, from, to); },
    // Personlig nyckel för Genvägar/Apple Hälsa. Bara hashen sparas; nyckeln visas en gång.
    createHookToken(email) {
      const t = "vk_" + crypto.randomBytes(24).toString("base64url");
      db.prepare("DELETE FROM hook_tokens WHERE email=?").run(email);
      db.prepare("INSERT INTO hook_tokens(hash,email,created) VALUES(?,?,?)").run(sha(t), email, Date.now());
      return t;
    },
    hookTokenInfo(email) { const r = db.prepare("SELECT created, last_used FROM hook_tokens WHERE email=?").get(email); return r ? { created: r.created, lastUsed: r.last_used } : null; },
    deleteHookToken(email) { return db.prepare("DELETE FROM hook_tokens WHERE email=?").run(email).changes > 0; },
    emailForHookToken(t) {
      if (typeof t !== "string" || !/^vk_[A-Za-z0-9_-]{32}$/.test(t)) return null;
      const r = db.prepare("SELECT email FROM hook_tokens WHERE hash=?").get(sha(t)); if (!r) return null;
      db.prepare("UPDATE hook_tokens SET last_used=? WHERE hash=?").run(Date.now(), sha(t));
      return r.email;
    },
    // ---- recept: sparas som egen mat (näring per 100 g) + ingredienslista
    saveRecipe(email, { id, name, portions, items }) {
      const ing = items.map((i) => ({ f: getFood(Number(i.foodId), email), grams: i.grams })).filter((x) => x.f);
      if (!ing.length) return null;
      const total = ing.reduce((a, x) => a + x.grams, 0);
      const sum = (k) => ing.reduce((a, x) => a + (x.f.points != null ? 0 : (x.f[k] || 0) * x.grams / 100), 0);
      // ingredienser med poäng per portion (egen mat) räknas om till "poäng" via ekvivalent kcal
      const extraPts = ing.reduce((a, x) => a + (x.f.points != null ? x.f.points * x.grams : 0), 0);
      const per100 = (v) => Math.round((v / total) * 1000) / 10;
      const kcal = per100(sum("kcal") + extraPts * 33), nm = String(name).trim().slice(0, 80), zero = ing.every((x) => x.f.zero) ? 1 : 0;
      const vals = [nm, lc(nm), kcal, per100(sum("satfat")), per100(sum("sugar")), per100(sum("protein")), per100(sum("fat")), per100(sum("carbs")), per100(sum("fiber")), zero, Math.round(total / portions)];
      let fid = id && db.prepare("SELECT food_id FROM recipes WHERE food_id=? AND email=?").get(id, email)?.food_id;
      if (fid) db.prepare("UPDATE foods SET name=?,name_lc=?,kcal=?,satfat=?,sugar=?,protein=?,fat=?,carbs=?,fiber=?,zero=?,portion_g=? WHERE id=? AND owner=?").run(...vals, fid, email);
      else { fid = nextId(); db.prepare(`INSERT INTO foods(name,name_lc,kcal,satfat,sugar,protein,fat,carbs,fiber,zero,portion_g,id,grp,owner,points,portion_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'Recept',?,NULL,NULL)`).run(...vals, fid, email); }
      db.prepare("INSERT OR REPLACE INTO recipes(food_id,email,items,portions,total_g) VALUES(?,?,?,?,?)").run(fid, email, JSON.stringify(ing.map((x) => ({ foodId: x.f.id, grams: x.grams }))), portions, total);
      return this.recipes(email).find((r) => r.id === fid);
    },
    recipes(email) {
      return db.prepare("SELECT r.*, f.name FROM recipes r JOIN foods f ON f.id=r.food_id WHERE r.email=? ORDER BY f.name COLLATE NOCASE").all(email).map((r) => {
        const f = getFood(r.food_id, email);
        const items = JSON.parse(r.items).map((i) => { const g = getFood(i.foodId, email); return g && { foodId: g.id, name: g.name, grams: i.grams, points: calcPoints(g, i.grams), portion_name: g.portion_name }; }).filter(Boolean);
        return { id: r.food_id, name: r.name, portions: r.portions, total_g: r.total_g, portion_g: f.portion_g, portionPoints: calcPoints(f, f.portion_g), items, food: f };
      });
    },
    deleteRecipe(email, id) {
      const ok = db.prepare("DELETE FROM recipes WHERE food_id=? AND email=?").run(id, email).changes > 0;
      // maten finns kvar (gamla poster pekar på den) men döljs ur sökningen
      if (ok) db.prepare("UPDATE foods SET grp='Recept (borttaget)', name_lc='' WHERE id=? AND owner=?").run(id, email);
      return ok;
    },
    // ---- sviter och utmärkelser
    loggedDates(email) { return db.prepare("SELECT DISTINCT date FROM entries WHERE email=? ORDER BY date").all(email).map((r) => r.date); },
    badgeKeys(email) { return db.prepare("SELECT key, earned FROM badges WHERE email=? ORDER BY earned").all(email); },
    awardBadges(email, keys) {
      const have = new Set(this.badgeKeys(email).map((b) => b.key)), now = Date.now(), fresh = keys.filter((k) => !have.has(k));
      for (const k of fresh) db.prepare("INSERT OR IGNORE INTO badges(email,key,earned) VALUES(?,?,?)").run(email, k, now);
      return fresh;
    },
    // ---- fasta
    currentFast(email) { return db.prepare("SELECT * FROM fasts WHERE email=? AND end IS NULL ORDER BY start DESC LIMIT 1").get(email) || null; },
    startFast(email, goal_h, start = Date.now()) {
      if (this.currentFast(email)) return this.currentFast(email);
      db.prepare("INSERT INTO fasts(email,start,end,goal_h) VALUES(?,?,NULL,?)").run(email, start, goal_h); return this.currentFast(email);
    },
    stopFast(email, end = Date.now()) {
      const f = this.currentFast(email); if (!f) return null;
      db.prepare("UPDATE fasts SET end=? WHERE id=?").run(Math.max(end, f.start), f.id); return db.prepare("SELECT * FROM fasts WHERE id=?").get(f.id);
    },
    fasts(email, n = 10) { return db.prepare("SELECT * FROM fasts WHERE email=? AND end IS NOT NULL ORDER BY start DESC LIMIT ?").all(email, n); },
    deleteFast(email, id) { return db.prepare("DELETE FROM fasts WHERE id=? AND email=?").run(id, email).changes > 0; },
    cheersSent(email) { return db.prepare("SELECT COUNT(*) n FROM cheers WHERE from_email=?").get(email).n; },
    hasRecipe(email) { return !!db.prepare("SELECT 1 FROM recipes WHERE email=? LIMIT 1").get(email); },
    // ---- familjen (bara de som själva valt att dela)
    sharers() { return db.prepare("SELECT email, name FROM profiles WHERE share=1 ORDER BY name COLLATE NOCASE").all(); },
    cheer(from, to, emoji) {
      const recent = db.prepare("SELECT COUNT(*) n FROM cheers WHERE from_email=? AND to_email=? AND ts>?").get(from, to, Date.now() - 3600_000).n;
      if (recent >= 5) return false;
      db.prepare("INSERT INTO cheers(from_email,to_email,emoji,ts) VALUES(?,?,?,?)").run(from, to, emoji, Date.now()); return true;
    },
    unseenCheers(email) {
      const rows = db.prepare("SELECT c.id, c.emoji, c.ts, COALESCE(NULLIF(p.name,''), 'Någon') name FROM cheers c LEFT JOIN profiles p ON p.email=c.from_email WHERE c.to_email=? AND c.seen=0 ORDER BY c.ts").all(email);
      if (rows.length) db.prepare("UPDATE cheers SET seen=1 WHERE to_email=? AND seen=0").run(email);
      return rows.map((r) => ({ emoji: r.emoji, name: r.name, ts: r.ts }));
    },
    allEntries(email) { return db.prepare("SELECT date, meal, food_name, grams, points, kcal FROM entries WHERE email=? ORDER BY date, created, id").all(email); },
    deleteEntry(email, id) { return db.prepare("DELETE FROM entries WHERE id=? AND email=?").run(id, email).changes > 0; },
    entriesFor(email, from, to) {
      return db.prepare("SELECT e.*, f.portion_name, f.owner FROM entries e LEFT JOIN foods f ON f.id=e.food_id WHERE e.email=? AND e.date BETWEEN ? AND ? ORDER BY e.date, e.created")
        .all(email, from, to).map((r) => ({ id: r.id, date: r.date, meal: r.meal, foodId: r.food_id, name: r.food_name, grams: r.grams, points: r.points, kcal: r.kcal, quick: r.food_id == null,
          custom: !!r.owner, portion_name: r.portion_name }));
    },
    recentFoods(email, n = 12) {
      return db.prepare(`SELECT food_id, COUNT(*) c, MAX(created) last, (SELECT grams FROM entries x WHERE x.email=e.email AND x.food_id=e.food_id ORDER BY created DESC LIMIT 1) g
        FROM entries e WHERE email=? GROUP BY food_id ORDER BY c DESC, last DESC LIMIT ?`).all(email, n)
        .map((r) => { const f = getFood(r.food_id, email); return f && { ...f, lastGrams: r.g }; }).filter(Boolean);
    },
    getProfile(email) {
      const r = db.prepare("SELECT * FROM profiles WHERE email=?").get(email);
      return r ? { email, name: r.name || "", daily: r.daily, weekly: r.weekly, start_w: r.start_w, goal_w: r.goal_w, water_goal: r.water_goal ?? 8, steps_goal: r.steps_goal ?? 8000, share: !!r.share, fasting: !!r.fasting,
          height: r.height ?? null, sex: r.sex ?? null, birth_year: r.birth_year ?? null, activity: r.activity ?? null, pace: r.pace ?? null, auto_points: !!r.auto_points }
        : { email, name: "", daily: 23, weekly: 35, start_w: null, goal_w: null, water_goal: 8, steps_goal: 8000, share: false, fasting: false,
          height: null, sex: null, birth_year: null, activity: null, pace: null, auto_points: false };
    },
    saveProfile(email, p) {
      const cur = this.getProfile(email);
      db.prepare(`INSERT INTO profiles(email,name,daily,weekly,start_w,goal_w,water_goal,steps_goal,share,fasting) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET
        name=excluded.name,daily=excluded.daily,weekly=excluded.weekly,start_w=excluded.start_w,goal_w=excluded.goal_w,water_goal=excluded.water_goal,steps_goal=excluded.steps_goal,
        share=excluded.share,fasting=excluded.fasting`)
        .run(email, String(p.name || "").slice(0, 40), p.daily, p.weekly, p.start_w ?? null, p.goal_w ?? null, p.water_goal ?? cur.water_goal, p.steps_goal ?? cur.steps_goal,
          (p.share ?? cur.share) ? 1 : 0, (p.fasting ?? cur.fasting) ? 1 : 0);
      const keep = (k) => (p[k] !== undefined ? p[k] : cur[k]);
      db.prepare("UPDATE profiles SET height=?, sex=?, birth_year=?, activity=?, pace=?, auto_points=? WHERE email=?")
        .run(keep("height"), keep("sex"), keep("birth_year"), keep("activity"), keep("pace"), keep("auto_points") ? 1 : 0, email);
      return this.getProfile(email);
    },
    setDailyBudget(email, daily) { db.prepare("UPDATE profiles SET daily=? WHERE email=?").run(daily, email); },
    withingsGet(email) { return db.prepare("SELECT * FROM withings WHERE email=?").get(email) || null; },
    withingsSave(email, o) {
      const cols = ["userid", "access", "refresh", "expires", "connected", "last_update", "last_sync", "last_error"].filter((c) => c in o);
      db.prepare("INSERT INTO withings(email) VALUES(?) ON CONFLICT(email) DO NOTHING").run(email);
      if (cols.length) db.prepare(`UPDATE withings SET ${cols.map((c) => c + "=?").join(",")} WHERE email=?`).run(...cols.map((c) => o[c] ?? null), email);
    },
    withingsDelete(email) { return db.prepare("DELETE FROM withings WHERE email=?").run(email).changes > 0; },
    withingsEmails() { return db.prepare("SELECT email FROM withings WHERE refresh IS NOT NULL").all().map((r) => r.email); },
    weights(email) { return db.prepare("SELECT date, kg FROM weights WHERE email=? ORDER BY date").all(email).map((r) => ({ date: r.date, kg: r.kg })); },
    saveWeight(email, date, kg) { db.prepare("INSERT INTO weights(email,date,kg) VALUES(?,?,?) ON CONFLICT(email,date) DO UPDATE SET kg=excluded.kg").run(email, date, kg); },
    deleteWeight(email, date) { return db.prepare("DELETE FROM weights WHERE email=? AND date=?").run(email, date).changes > 0; },
    platesSince(email, ts) { return db.prepare("SELECT COUNT(*) n FROM plate_log WHERE email=? AND ts>=?").get(email, ts).n; },
    logPlate(email) { db.prepare("INSERT INTO plate_log(email,ts) VALUES(?,?)").run(email, Date.now()); },
    // AI-uppskattat livsmedel från ett foto: egen mat i gruppen "Foto", återanvänds om samma namn och näring redan finns
    addPhotoFood(email, f) {
      const name = String(f.name || "").trim().slice(0, 80) || "Okänt";
      const v = (x, max) => Math.min(max, Math.max(0, Math.round((Number(x) || 0) * 10) / 10));
      const kcal = v(f.kcal, 900), satfat = v(f.satfat, 100), sugar = v(f.sugar, 100), protein = v(f.protein, 100);
      const have = db.prepare("SELECT id FROM foods WHERE owner=? AND grp='Foto' AND name_lc=? AND kcal=? AND satfat=? AND sugar=? AND protein=?")
        .get(email, lc(name), kcal, satfat, sugar, protein);
      if (have) return getFood(have.id, email);
      const id = nextId();
      db.prepare(`INSERT INTO foods(id,name,name_lc,grp,kcal,satfat,sugar,protein,fat,carbs,fiber,zero,owner,points,portion_g,portion_name)
        VALUES(?,?,?,'Foto',?,?,?,?,0,0,0,0,?,NULL,NULL,NULL)`).run(id, name, lc(name), kcal, satfat, sugar, protein, email);
      return getFood(id, email);
    },
  };
}
