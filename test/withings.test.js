import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const seed = [{ id: 1, name: "Äpple", group: "Frukt", kcal: 52 }];

// Falsk Withings: svarar på token- och mätanrop och loggar vad som skickades.
function fakeWithings(groups) {
  const calls = [];
  let n = 0;
  const f = async (url, opt) => {
    const p = Object.fromEntries(new URLSearchParams(opt.body));
    calls.push({ url, p, auth: opt.headers.Authorization });
    if (url.endsWith("/v2/oauth2")) {
      if (p.grant_type === "authorization_code" && p.code !== "bra") return { json: async () => ({ status: 503, error: "invalid code" }) };
      n++;
      return { json: async () => ({ status: 0, body: { userid: 42, access_token: "acc" + n, refresh_token: "ref" + n, expires_in: 10800 } }) };
    }
    if (url.endsWith("/measure")) return { json: async () => ({ status: 0, body: { measuregrps: groups(p), more: 0 } }) };
    throw new Error("okänd url " + url);
  };
  return { f, calls };
}

async function start(fake, nowRef) {
  const db = openDb(":memory:", seed);
  const server = createApp({ db, auth: async (req) => req.headers["x-test-user"] || null, publicDir: "/nonexistent", now: () => new Date(nowRef.t),
    withings: { clientId: "cid", secret: "sec", fetch: fake.f }, publicUrl: "https://vikt.example.se" }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user = "a@x.se", method = "GET", body } = {}) => {
    const r = await fetch(base + path, { method, redirect: "manual", headers: { ...(user && { "x-test-user": user }), "content-type": "application/json" }, body: body && JSON.stringify(body) });
    const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = null; }
    return { status: r.status, json, location: r.headers.get("location") };
  };
  return { server, call, db };
}

const ts = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const grp = (iso, kg) => ({ date: ts(iso), measures: [{ type: 1, value: Math.round(kg * 1000), unit: -3 }] });

test("withings: connect via OAuth, first sync imports 30 days without overwriting, later sync takes the latest per day", async () => {
  const nowRef = { t: "2027-01-02T08:00:00Z" };
  let groups = () => [grp("2026-12-30T06:00:00Z", 80.4), grp("2026-12-31T06:00:00Z", 80.1), grp("2027-01-02T05:30:00Z", 79.9), grp("2027-01-02T07:00:00Z", 79.7)];
  const fake = fakeWithings((p) => groups(p));
  const { server, call, db } = await start(fake, nowRef);
  assert.deepEqual((await call("/api/withings")).json, { enabled: true, connected: false, lastSync: null, error: null, since: null });
  await call("/api/weights", { method: "POST", body: { date: "2026-12-31", kg: 81 } }); // manuell vägning finns redan

  const url = new URL((await call("/api/withings/connect", { method: "POST" })).json.url);
  assert.equal(url.origin + url.pathname, "https://account.withings.com/oauth2_user/authorize2");
  assert.equal(url.searchParams.get("redirect_uri"), "https://vikt.example.se/api/hook/withings");
  assert.equal(url.searchParams.get("scope"), "user.metrics");
  const state = url.searchParams.get("state");

  // fel state eller fel kod → tillbaka med fel, ingen koppling
  assert.equal((await call("/api/hook/withings?code=bra&state=fel", { user: null })).location, "/#withings-fel");
  // återanropet kräver ingen Access-inloggning
  const cb = await call(`/api/hook/withings?code=bra&state=${state}`, { user: null });
  assert.equal(cb.status, 302); assert.equal(cb.location, "/#withings-ok");
  // state är engångs
  assert.equal((await call(`/api/hook/withings?code=bra&state=${state}`, { user: null })).location, "/#withings-fel");

  const tok = fake.calls.find((c) => c.p.grant_type === "authorization_code");
  assert.deepEqual([tok.p.client_id, tok.p.client_secret, tok.p.redirect_uri], ["cid", "sec", "https://vikt.example.se/api/hook/withings"]);
  const m1 = fake.calls.find((c) => c.url.endsWith("/measure"));
  assert.equal(m1.auth, "Bearer acc1"); assert.equal(m1.p.meastype, "1"); assert.ok(m1.p.startdate && !m1.p.lastupdate);
  assert.deepEqual(db.weights("a@x.se"), [{ date: "2026-12-30", kg: 80.4 }, { date: "2026-12-31", kg: 81 }, { date: "2027-01-02", kg: 79.7 }]);
  const st = (await call("/api/withings")).json;
  assert.equal(st.connected, true); assert.equal(st.error, null); assert.ok(st.lastSync);

  // senare synk: lastupdate, skriver över samma dag
  groups = () => [grp("2027-01-02T09:00:00Z", 79.5)];
  nowRef.t = "2027-01-02T10:00:00Z";
  const r = (await call("/api/withings/sync", { method: "POST" })).json;
  assert.deepEqual(r.saved, [{ date: "2027-01-02", kg: 79.5 }]);
  assert.ok(fake.calls.at(-1).p.lastupdate);

  // token går ut → förnyas med refresh token
  nowRef.t = "2027-01-02T14:00:00Z";
  groups = () => [];
  await call("/api/withings/sync", { method: "POST" });
  const ref = fake.calls.find((c) => c.p.grant_type === "refresh_token");
  assert.equal(ref.p.refresh_token, "ref1"); assert.equal(fake.calls.at(-1).auth, "Bearer acc2");

  // koppla från
  assert.equal((await call("/api/withings", { method: "DELETE" })).json.connected, false);
  assert.equal((await call("/api/withings/sync", { method: "POST" })).status, 404);
  server.close();
});

test("withings: errors are stored and shown, disabled without credentials, the callback needs no login", async () => {
  const nowRef = { t: "2027-01-02T08:00:00Z" };
  const fake = fakeWithings(() => { throw new Error("nere"); });
  const { server, call, db } = await start(fake, nowRef);
  const state = new URL((await call("/api/withings/connect", { method: "POST" })).json.url).searchParams.get("state");
  assert.equal((await call(`/api/hook/withings?code=bra&state=${state}`, { user: null })).location, "/#withings-ok"); // koppling lyckas trots att synken faller
  const r = await call("/api/withings/sync", { method: "POST" });
  assert.equal(r.status, 502); assert.match(r.json.error, /withings/); assert.match(db.withingsGet("a@x.se").last_error, /withings/); assert.match((await call("/api/withings")).json.error, /withings/);
  assert.equal((await call("/api/hook/withings", { user: null })).status, 200); // Withings test-anrop utan parametrar
  server.close();

  const db2 = openDb(":memory:", seed);
  const s2 = createApp({ db: db2, auth: async () => "a@x.se", publicDir: "/nonexistent" }).listen(0);
  await new Promise((r) => s2.once("listening", r));
  const b = `http://127.0.0.1:${s2.address().port}`;
  assert.equal((await (await fetch(b + "/api/withings")).json()).enabled, false);
  assert.equal((await fetch(b + "/api/withings/connect", { method: "POST" })).status, 404);
  s2.close();
});
