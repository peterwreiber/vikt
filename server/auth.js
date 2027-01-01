// Identitet via Cloudflare Access: header Cf-Access-Jwt-Assertion (RS256) verifieras mot teamets publika nycklar.
import crypto from "node:crypto";

export function makeAuth({ team, aud, devUser, fetchKeys }) {
  if (devUser) return async () => devUser;
  let cache = { at: 0, keys: [] };
  const load = fetchKeys || (async () => (await (await fetch(`https://${team}/cdn-cgi/access/certs`)).json()).keys);
  async function keys(force) {
    if (force || Date.now() - cache.at > 3600_000) cache = { at: Date.now(), keys: await load() };
    return cache.keys;
  }
  return async function identify(req) {
    try {
      const tok = req.headers["cf-access-jwt-assertion"];
      if (!tok) return null;
      const [h, p, s] = tok.split(".");
      const head = JSON.parse(Buffer.from(h, "base64url")), pay = JSON.parse(Buffer.from(p, "base64url"));
      if (head.alg !== "RS256") return null;
      let jwk = (await keys()).find((k) => k.kid === head.kid);
      if (!jwk) jwk = (await keys(true)).find((k) => k.kid === head.kid);
      if (!jwk) return null;
      const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(s, "base64url"));
      if (!ok) return null;
      const auds = Array.isArray(pay.aud) ? pay.aud : [pay.aud];
      if (!auds.includes(aud) || !(pay.exp > Date.now() / 1000) || pay.iss !== `https://${team}` || !pay.email) return null;
      return String(pay.email).toLowerCase();
    } catch { return null; }
  };
}
