// Zerodha Console "Tax P&L" (.xlsx) → capital-gains transactions.
// Uses the "Tradewise Exits" sheet for each lot, and the broker's own Equity/Others split on the
// "Mutual Funds" sheet to tell equity-oriented funds from others (gold/silver/international FoF, debt).
// Intraday (speculative business income) and buyback rows are reported back, not imported.

import { readXlsx } from "./xlsx.js";

const num = (v) => Number(String(v ?? "").replace(/,/g, "")) || 0;
const CHARGE_HEADERS = /brokerage|exchange transaction|ipft|sebi|cgst|sgst|igst|gst/i;

export async function importZerodhaTaxPnl(buf) {
  const book = await readXlsx(buf);
  const names = Object.keys(book);
  const trade = book[names.find((n) => /^tradewise exits/i.test(n))];
  if (!trade) throw new Error("This doesn't look like a Zerodha Tax P&L file (no 'Tradewise Exits' sheet).");
  const period = (trade.find((r) => /Tradewise Exits from/i.test(r.cells.B || "")) || {}).cells?.B || "";

  // fund name → "equity" | "other", from the Mutual Funds summary sheet sections
  const mfKind = {};
  const mfSheet = book[names.find((n) => /^mutual funds$/i.test(n))] || [];
  let sec = null;
  for (const r of mfSheet) {
    const b = r.cells.B || "";
    if (/^Equity (Short|Long) Term$/i.test(b)) sec = "equity";
    else if (/^Others? (Short|Long) Term$/i.test(b)) sec = "other";
    else if (/^Symbol$/i.test(b)) continue;
    else if (sec && r.cells.C && r.cells.F !== undefined) mfKind[b.trim()] = sec;
  }
  const debtLike = /liquid|overnight|money market|gilt|debt|bond|duration|corporate|banking & psu|credit risk|floater|treasury/i;

  const txns = [], skipped = [];
  let section = null, header = null;
  for (const r of trade) {
    const b = (r.cells.B || "").trim();
    if (/^(Equity - (Intraday|Short Term|Long Term|Buyback)|Mutual Funds|F&O|Currency|Commodity)$/i.test(b)) { section = b; header = null; continue; }
    if (b === "Symbol") { header = r.cells; continue; }
    if (!section || !header || !r.cells.D || !r.cells.E) continue;
    const col = (name) => Object.keys(header).find((k) => header[k].toLowerCase() === name.toLowerCase());
    const get = (name) => r.cells[col(name)];
    const charges = Object.keys(header).filter((k) => CHARGE_HEADERS.test(header[k])).reduce((a, k) => a + num(r.cells[k]), 0);
    const base = {
      description: `${b}${get("Quantity") ? ` (${num(get("Quantity"))} units)` : ""}`,
      acquired: String(get("Entry Date") || "").slice(0, 10), sold: String(get("Exit Date") || "").slice(0, 10),
      sale: Math.round(num(get("Sell Value")) * 100) / 100, cost: Math.round(num(get("Buy Value")) * 100) / 100,
      expenses: Math.round(charges * 100) / 100, fmv2018: num(get("Fair Market Value")),
      foreign: false, isin: get("ISIN") || "", source: "Zerodha Tax P&L",
    };
    if (/Mutual Funds/i.test(section)) {
      const kind = mfKind[b] || (debtLike.test(b) ? "debt" : /gold|silver|fund of fund|fof|international|nasdaq|s&p|global|overseas/i.test(b) ? "other" : "equity");
      const assetType = kind === "equity" ? "equityMF" : debtLike.test(b) ? "debtMF" : "otherMF";
      txns.push({ ...base, assetType, sttPaid: assetType === "equityMF" });
    } else if (/Short Term|Long Term/i.test(section)) {
      txns.push({ ...base, assetType: "listedEquity", sttPaid: true });
    } else {
      skipped.push(`${section}: ${b} (${base.sold}) – not imported: ${/Intraday/i.test(section) ? "intraday trading is speculative business income" : /Buyback/i.test(section) ? "buyback proceeds are taxed differently" : "derivatives are business income"}; see a CA.`);
    }
  }
  return { period, txns, skipped };
}
