# Vikt

En enkel poäng- och viktdagbok för hela familjen, som du kör själv – utan prenumeration. Mobilanpassad webbapp (PWA) som går att lägga på hemskärmen.

## Funktioner

- **Personlig plan vid första start**: kön, födelseår, längd, vikt, aktivitet och takt ger BMI, förslag på målvikt (BMI 24,9, med delmål −10 %) och dagspoäng. Energibehov enligt Mifflin–St Jeor × aktivitetsfaktor, underskott 250/500 kcal (aldrig under BMR eller 1 200/1 500 kcal), omräknat till poäng (≈20 % 0-poängsmat, veckopotten avdragen, minst 23 p). Räknas om automatiskt vid invägning.
- **Poäng per dag + veckopott.** Poäng = (kcal + 4·socker + 4·mättat fett − 3·protein) / 33 per portion. Frukt, bär, grönsaker, baljväxter och ägg är 0 poäng. Standard 23 p/dag och 35 p i veckopott (ändras i profilen).
- **Drygt 2 600 livsmedel** från Livsmedelsverkets livsmedelsdatabas, plus egen mat (poäng per portion eller näringsvärde per 100 g).
- **Streckkodsskanning** med kameran (inbyggd BarcodeDetector, annars ZXing – fungerar även på iPhone). Produkter slås upp i Open Food Facts och delas inom familjen.
- **Fota tallriken** (valfritt): Google Gemini gissar vad som ligger på tallriken, matchas mot Livsmedelsverket och visas i en rättningslista innan något sparas.
- **Samma som igår**: tom måltid får en knapp som kopierar gårdagens.
- **Sparade måltider**: spara t.ex. "Vanlig frukost" och lägg in den med ett tryck.
- **Vikt** med graf, utjämnad trendlinje (glidande medel à la The Hacker's Diet), takt per vecka och prognos för när målvikten nås.
- **Vatten och steg** per dag med egna mål.
- **Veckosammanfattning**: poäng, veckopott, vikt, steg och vatten – bläddra bakåt vecka för vecka.
- **Ändra en post** (mängd eller måltid) direkt från dagen.
- **Export** till CSV (matdagbok och per dag).
- **Apple Hälsa och kvällspåminnelse** via iOS Genvägar: varje person skapar en egen nyckel under Profil. Genvägen skickar vikt och steg till appen, loggar dagens kalorier som "Energi i kosten" i Hälsa och visar en notis om inget är loggat. Instruktioner finns i appen.
- **Recept**: bygg en rätt av flera livsmedel, ange antal portioner och logga en portion. Näringen räknas om per 100 g.
- **Snabbregistrering**: bara namn och poäng (och ev. kcal) när du inte orkar söka.
- **Sviter och utmärkelser**: dagar i rad med loggad mat och 15 utmärkelser (sviter, viktmål, steg, vatten, recept, fasta).
- **Fastetimer** för periodisk fasta (12:12–20:4), påslagen under Profil.
- **Familjeläge** (frivilligt): de som valt att dela ser varandras namn, svit och antal utmärkelser – aldrig mat eller vikt – och kan peppa varandra.
- Flera personer: var och en ser bara sin egen data.

## Teknik

Node 22 (inbyggda `node:sqlite`), ren HTML/CSS/JS utan byggsteg och utan npm-beroenden. All data i en SQLite-fil.

**Inloggning** sköts av [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) framför appen: servern verifierar `Cf-Access-Jwt-Assertion` mot teamets nycklar och använder e-postadressen som användar-id. Appen ska alltså inte exponeras direkt mot internet utan Access (eller motsvarande) framför.

Undantag: `/api/hook/*` (Genvägar) autentiseras av appen själv med en personlig nyckel (`Authorization: Bearer vk_…`, bara SHA-256-hashen sparas). Lägg en Access-applikation med policyn *Bypass* på just den sökvägen, annars fastnar genvägen på inloggningen.

## Kom igång

```sh
docker build -t vikt .
docker run -d --name vikt --restart unless-stopped \
  -p 127.0.0.1:8090:8080 -v /sökväg/till/data:/data \
  -e CF_ACCESS_TEAM=<team>.cloudflareaccess.com -e CF_ACCESS_AUD=<Access-appens AUD-tagg> \
  vikt
```

Datamappen måste vara skrivbar för uid 1000.

| Variabel | Betydelse |
|---|---|
| `CF_ACCESS_TEAM` | Ditt Cloudflare Access-team, t.ex. `familjen.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | AUD-taggen för Access-applikationen |
| `GEMINI_API_KEY` | Valfri. Slår på "Fota tallriken" (gratisnivån räcker för en familj) |
| `PLATE_LIMIT` | Max antal foton per person och dygn (30) |
| `WITHINGS_CLIENT_ID`, `WITHINGS_CLIENT_SECRET` | Valfria. Slår på "Koppla Withings" så att vägningar hämtas direkt från vågen (var 30:e minut). Registrera en app på developer.withings.com med callback-URL `<PUBLIC_URL>/api/hook/withings` |
| `PUBLIC_URL` | Appens publika adress, används för Withings callback-URL (annars Host-headern) |
| `HEALTH_SHORTCUT_URL` | Valfri. iCloud-länk till en delad genväg för Apple Hälsa (med importfråga för nyckeln) – då visas en knapp i stället för byggguiden |
| `DEV_USER` | Endast lokal utveckling: hoppar över Access och loggar in som denna e-post |

**Lokalt:** `DEV_USER=du@test DATA_DIR=/tmp node server/app.js` och öppna http://localhost:8080.

**Tester:** `node --test test/*.test.js`

**Uppdatera livsmedel:** `node server/import-slv.js` hämtar om `data/foods.json` från Livsmedelsverkets API.

## Integritet

- Streckkodsuppslag skickar bara streckkoden till Open Food Facts.
- Med "Fota tallriken" påslaget skickas den (nedskalade) bilden till Google Gemini. Bilden sparas inte av appen.
- Inget annat lämnar servern.

## Källor och licenser

- Koden: MIT, se [LICENSE](LICENSE).
- Livsmedelsdata: © [Livsmedelsverket](https://www.livsmedelsverket.se/om-oss/psidata/livsmedelsdatabasen), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Streckkodsdata: [Open Food Facts](https://world.openfoodfacts.org/), [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- [ZXing-js](https://github.com/zxing-js/library) 0.21.3 (`public/vendor/zxing.min.js`): Apache-2.0.

Poängformeln är en egen förenkling och inte kopplad till något kommersiellt viktprogram.
