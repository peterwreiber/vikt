import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeAuth } from "../server/auth.js";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (payload, kid = "k1") => {
  const h = b64({ alg: "RS256", kid, typ: "JWT" }), p = b64(payload);
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
};
const now = Math.floor(Date.now() / 1000);
const good = { aud: ["AUD1"], email: "Anna@Example.se", exp: now + 600, iss: "https://team.cloudflareaccess.com" };
const auth = makeAuth({ team: "team.cloudflareaccess.com", aud: "AUD1", fetchKeys: async () => [jwk] });
const req = (tok) => ({ headers: tok ? { "cf-access-jwt-assertion": tok } : {} });

test("valid token gives lowercased email", async () => assert.equal(await auth(req(sign(good))), "anna@example.se"));
test("wrong aud, expired, wrong iss, bad sig, missing → null", async () => {
  assert.equal(await auth(req(sign({ ...good, aud: ["X"] }))), null);
  assert.equal(await auth(req(sign({ ...good, exp: now - 10 }))), null);
  assert.equal(await auth(req(sign({ ...good, iss: "https://evil" }))), null);
  assert.equal(await auth(req(sign(good).slice(0, -4) + "AAAA")), null);
  assert.equal(await auth(req(null)), null);
  assert.equal(await auth(req("garbage")), null);
});
test("devUser bypasses", async () => {
  const a = makeAuth({ devUser: "dev@local" });
  assert.equal(await a(req(null)), "dev@local");
});
