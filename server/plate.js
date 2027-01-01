// Fota tallriken: Google Gemini tittar på bilden och gissar vad som ligger där och hur mycket.
// Skickar bara bilden, inget om användaren. Bilden sparas inte.
// Obs: samma nyckel (gratisnivå) som Home Assistants LLM Vision, så kvoten delas.
export const MODELS = ["gemini-2.5-flash", "gemini-flash-lite-latest"];

const num = { type: "NUMBER" };
const SCHEMA = {
  type: "OBJECT", required: ["items", "note"], propertyOrdering: ["items", "note"],
  properties: {
    items: { type: "ARRAY", items: {
      type: "OBJECT", required: ["name", "search", "grams", "kcal_100g", "protein_100g", "sugar_100g", "satfat_100g"],
      propertyOrdering: ["name", "search", "grams", "kcal_100g", "protein_100g", "sugar_100g", "satfat_100g"],
      properties: {
        name: { type: "STRING", description: "Vad det är, på svenska, t.ex. 'Spaghetti, kokt'" },
        search: { type: "STRING", description: "1–3 ord för sökning i Livsmedelsverkets databas, huvudordet först: 'pasta kokt' (inte spaghetti), 'köttfärssås', 'parmesan', 'kyckling bröstfilé stekt', 'ris kokt', 'potatis kokt', 'lax'" },
        grams: { type: "NUMBER", description: "Uppskattad mängd i gram på tallriken" },
        kcal_100g: num, protein_100g: num, sugar_100g: num, satfat_100g: num,
      } } },
    note: { type: "STRING", description: "Kort kommentar på svenska, t.ex. om något var svårt att se. Tom sträng om inget." },
  },
};

const PROMPT = `Det här är ett foto av en måltid som någon ska logga i en svensk matdagbok.
Lista varje livsmedel du ser som en egen rad (dela upp rätter i sina delar, t.ex. pasta, sås och ost var för sig).
Uppskatta mängden i gram utifrån tallrikens storlek, bestick och andra ledtrådar. Räkna med tillagad vikt (kokt pasta, stekt kött).
Ta med sådant som brukar finnas men inte syns, som stekfett eller dressing, bara om det är troligt, och skriv i så fall "(trolig)" i namnet.
Ge näringsvärden per 100 g för varje rad. Om bilden inte visar mat: tom lista och förklara kort i note.`;

const clamp = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : lo);

export function cleanPlate(raw) {
  const items = (Array.isArray(raw?.items) ? raw.items : []).slice(0, 12).map((i) => ({
    name: String(i.name || "").trim().slice(0, 80) || "Okänt",
    search: String(i.search || i.name || "").trim().slice(0, 40),
    grams: Math.round(clamp(i.grams, 1, 2000)),
    estimate: { kcal: clamp(i.kcal_100g, 0, 900), protein: clamp(i.protein_100g, 0, 100), sugar: clamp(i.sugar_100g, 0, 100), satfat: clamp(i.satfat_100g, 0, 100) },
  }));
  return { items, note: String(raw?.note || "").slice(0, 300) };
}

export class PlateError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

export function makePlateAnalyzer(apiKey, fetchImpl = fetch) {
  if (!apiKey) return null;
  const call = async (model, base64, mediaType) => {
    const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(45_000),
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mediaType, data: base64 } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0.2, maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 1024 } },
      }),
    });
    if (r.status === 429) throw new PlateError("busy");
    if (r.status === 404) throw new PlateError("model");
    if (!r.ok) throw new PlateError("upstream", "gemini " + r.status + " " + (await r.text()).slice(0, 200));
    const d = await r.json();
    const c = d.candidates?.[0];
    if (!c || d.promptFeedback?.blockReason) throw new PlateError("blocked");
    if (c.finishReason === "MAX_TOKENS") throw new PlateError("upstream", "max_tokens");
    const text = (c.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    if (!text) throw new PlateError("upstream", "empty " + c.finishReason);
    console.log("plate", model, "in", d.usageMetadata?.promptTokenCount, "out", d.usageMetadata?.candidatesTokenCount);
    return JSON.parse(text);
  };
  return async (base64, mediaType) => {
    let last;
    for (const m of MODELS) {
      try { return await call(m, base64, mediaType); } catch (e) { last = e; if (e.code !== "model") throw e; }
    }
    throw last;
  };
}
