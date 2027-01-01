// Hämtar alla livsmedel från Livsmedelsverkets öppna API → data/foods.json (per 100 g).
// Körs en gång: node server/import-slv.js [utfil]
import fs from "node:fs";
const BASE = "https://dataportal.livsmedelsverket.se/livsmedel/api/v1";
const out = process.argv[2] || new URL("../data/foods.json", import.meta.url).pathname;
const get = async (path, tries = 4) => {
  for (let i = 0; ; i++) {
    try { const r = await fetch(BASE + path); if (!r.ok) throw new Error(r.status); return await r.json(); }
    catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 1000 * (i + 1))); }
  }
};
const val = (rows, ...codes) => { for (const c of codes) { const r = rows.find((x) => x.euroFIRkod === c && (c !== "ENERC" || x.enhet === "kcal")); if (r && r.varde != null) return Number(r.varde); } return 0; };
const list = [];
for (let off = 0; ; off += 500) {
  const d = await get(`/livsmedel?offset=${off}&limit=500&sprak=1`);
  list.push(...d.livsmedel);
  if (list.length >= d._meta.totalRecords || !d.livsmedel.length) break;
}
console.log("livsmedel:", list.length);
const foods = []; let i = 0;
async function worker() {
  while (i < list.length) {
    const f = list[i++];
    const [nv, kl] = await Promise.all([get(`/livsmedel/${f.nummer}/naringsvarden?sprak=1`), get(`/livsmedel/${f.nummer}/klassificeringar?sprak=1`).catch(() => [])]);
    const group = (kl.find((k) => k.fasett && k.fasett.startsWith("A ")) || {}).namn || "";
    foods.push({ id: f.nummer, name: f.namn, group, kcal: val(nv, "ENERC"), satfat: val(nv, "FASAT", "FASATS"), sugar: val(nv, "SUGAR", "MNSAC"), protein: val(nv, "PROT"), fat: val(nv, "FAT"), carbs: val(nv, "CHO"), fiber: val(nv, "FIBT") });
    if (foods.length % 250 === 0) console.log(foods.length);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
foods.sort((a, b) => a.id - b.id);
fs.writeFileSync(out, JSON.stringify(foods));
console.log("klart", foods.length, "→", out);
