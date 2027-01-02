// Withings-våg: OAuth per person + hämtning av vägningar (meastype 1 = vikt).
// Återanropet ligger under /api/hook/ så att det inte behöver passera Cloudflare Access;
// personen identifieras via en engångs-state som skapades när hen var inloggad.
import crypto from "node:crypto";

const AUTH = "https://account.withings.com/oauth2_user/authorize2";
const TOKEN = "https://wbsapi.withings.net/v2/oauth2";
const MEASURE = "https://wbsapi.withings.net/measure";
const STATE_TTL = 15 * 60 * 1000;

export function makeWithings({ clientId, secret, db, fetch: f = fetch, now = () => new Date(), dateOf, onWeights = () => {} }) {
  const enabled = !!(clientId && secret);
  const states = new Map(); // state → { email, redirect, ts }
  const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));

  async function post(url, params, token) {
    const r = await f(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(token && { Authorization: "Bearer " + token }) }, body: form(params).toString() });
    const j = await r.json().catch(() => ({}));
    if (j.status !== 0) { const e = new Error("withings " + (j.status ?? r.status) + (j.error ? ": " + j.error : "")); e.code = j.status; throw e; }
    return j.body;
  }

  function authUrl(email, redirect) {
    const t = now().getTime();
    for (const [k, v] of states) if (t - v.ts > STATE_TTL) states.delete(k);
    const state = crypto.randomBytes(18).toString("base64url");
    states.set(state, { email, redirect, ts: t });
    return `${AUTH}?${form({ response_type: "code", client_id: clientId, scope: "user.metrics", redirect_uri: redirect, state })}`;
  }

  function saveTokens(email, b, extra = {}) {
    db.withingsSave(email, { userid: String(b.userid ?? extra.userid ?? ""), access: b.access_token, refresh: b.refresh_token,
      expires: now().getTime() + (Number(b.expires_in) || 10800) * 1000, ...extra });
  }

  // Returnerar e-post vid lyckad koppling, annars kastar.
  async function callback(code, state) {
    const s = states.get(state); states.delete(state);
    if (!s || now().getTime() - s.ts > STATE_TTL) throw new Error("state");
    const b = await post(TOKEN, { action: "requesttoken", grant_type: "authorization_code", client_id: clientId, client_secret: secret, code, redirect_uri: s.redirect });
    saveTokens(s.email, b, { connected: now().getTime(), last_update: null });
    await sync(s.email).catch((e) => console.error("withings första synk", e.message));
    return s.email;
  }

  async function access(email) {
    const w = db.withingsGet(email); if (!w) return null;
    if (w.expires - now().getTime() > 60000) return w.access;
    const b = await post(TOKEN, { action: "requesttoken", grant_type: "refresh_token", client_id: clientId, client_secret: secret, refresh_token: w.refresh });
    saveTokens(email, b, { userid: w.userid });
    return b.access_token;
  }

  // Hämtar nya vägningar. Första gången: senaste 30 dagarna, utan att skriva över dagar som redan har en vägning.
  async function sync(email) {
    const w = db.withingsGet(email); if (!w) return null;
    try {
      const token = await access(email);
      const first = w.last_update == null;
      const params = { action: "getmeas", meastype: 1, category: 1 };
      if (first) params.startdate = Math.floor(now().getTime() / 1000) - 30 * 86400; else params.lastupdate = w.last_update;
      const have = first ? new Set(db.weights(email).map((x) => x.date)) : null;
      const perDay = new Map(); let more = true, offset, pages = 0;
      let body;
      while (more && pages++ < 10) {
        body = await post(MEASURE, { ...params, ...(offset != null && { offset }) }, token);
        for (const g of body.measuregrps || []) {
          const m = (g.measures || []).find((x) => x.type === 1); if (!m) continue;
          const kg = m.value * Math.pow(10, m.unit);
          if (!(kg >= 20 && kg <= 400)) continue;
          const d = dateOf(new Date(g.date * 1000)), prev = perDay.get(d);
          if (!prev || g.date > prev.ts) perDay.set(d, { ts: g.date, kg: Math.round(kg * 10) / 10 });
        }
        more = !!body.more; offset = body.offset;
      }
      const saved = [];
      for (const [date, v] of [...perDay].sort()) { if (have && have.has(date)) continue; db.saveWeight(email, date, v.kg); saved.push({ date, kg: v.kg }); }
      db.withingsSave(email, { last_update: Math.floor(now().getTime() / 1000) - 60, last_sync: now().getTime(), last_error: null });
      if (saved.length) onWeights(email, saved);
      return { saved };
    } catch (e) {
      db.withingsSave(email, { last_sync: now().getTime(), last_error: String(e.message).slice(0, 200) });
      throw e;
    }
  }

  async function syncAll() {
    for (const email of db.withingsEmails()) await sync(email).catch((e) => console.error("withings synk", e.message));
  }

  function status(email) {
    const w = db.withingsGet(email);
    return { enabled, connected: !!w, lastSync: w?.last_sync ?? null, error: w?.last_error ?? null, since: w?.connected ?? null };
  }

  return { enabled, authUrl, callback, sync, syncAll, status, disconnect: (email) => db.withingsDelete(email) };
}
