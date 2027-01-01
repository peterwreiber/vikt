// Open Food Facts: produktdata via streckkod. Skickar bara streckkoden, inget om användaren.
const FIELDS = "product_name,product_name_sv,brands,nutriments,serving_quantity";
export async function fetchOff(code) {
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}?fields=${FIELDS}`, {
    headers: { "User-Agent": "Vikt/1.0 (self-hosted family food diary)" }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return { status: 0 };
  if (!r.ok) throw new Error("off " + r.status);
  return r.json();
}
export function parseOff(d) {
  const p = d && d.status === 1 && d.product; if (!p) return null;
  const n = p.nutriments || {}, v = (k) => (Number.isFinite(Number(n[k])) ? Number(n[k]) : null);
  let kcal = v("energy-kcal_100g"); if (kcal == null && v("energy_100g") != null) kcal = Math.round((v("energy_100g") / 4.184) * 10) / 10;
  if (kcal == null) return null;
  const name = String(p.product_name_sv || p.product_name || "").trim() || "Okänd produkt";
  const brand = String(p.brands || "").split(",")[0].trim();
  const portion = Number(p.serving_quantity);
  return { name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name, kcal,
    satfat: v("saturated-fat_100g") ?? 0, sugar: v("sugars_100g") ?? 0, protein: v("proteins_100g") ?? 0,
    fat: v("fat_100g") ?? 0, carbs: v("carbohydrates_100g") ?? 0, fiber: v("fiber_100g") ?? 0, portion_g: portion > 0 && portion < 2000 ? portion : null };
}
