// Rebuild public/data/sbi-usd.json from a copy of the archive's CSV:
//   node tools/update-sbi-rates.mjs SBI_REFERENCE_RATES_USD.csv
// Archive of SBI's daily "Forex Card Rates" PDFs: https://github.com/sahilgupta/sbi-fx-ratekeeper (MIT licence).
// The app downloads newer months by itself, so this is only to refresh the copy that ships with it.
import fs from "node:fs";
import { monthEnds } from "../public/js/foreign.js";

const months = monthEnds(fs.readFileSync(process.argv[2], "utf8"));
const rows = Object.entries(months).sort().map(([m, v]) => `    ${JSON.stringify(m)}: ${JSON.stringify(v)}`);
fs.writeFileSync(new URL("../public/data/sbi-usd.json", import.meta.url), `{
  "about": "SBI TT buying rate for 1 US dollar, from the last daily card of each month: month → [card date, rate]",
  "source": "https://github.com/sahilgupta/sbi-fx-ratekeeper (MIT licence)",
  "months": {\n${rows.join(",\n")}\n  }\n}\n`);
console.log(`${rows.length} months, ${rows[0].trim()} to ${rows.at(-1).trim()}`);
