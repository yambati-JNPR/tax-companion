// Merrill (Benefits OnLine) "Restricted Unit Vest" confirmation, from `pdftotext -layout` text.
// The general PDF reader can't follow it: labels sit side by side with their values on the line below
// ("Vest Date:   Grant Price:" / "07/20/2026   $0.000000"), and "- 44  Units Withheld for Taxes" puts the value first.
// Every figure is checked against the document's own arithmetic; a mismatch becomes a warning, never a silent guess.

const num = (s) => Number(String(s).replace(/,/g, ""));
const MONEY = String.raw`\$\s*([\d,]+\.\d+)`;

export const isMerrillVest = (text) => /Restricted\s+Unit\s+Vest/i.test(text) && /Vest\s+Detail/i.test(text) && /Units\s+Vested/i.test(text);

// Merrill's yearly "Restricted award balance" statement: balances and the next scheduled vest, but no actual vests.
export const isMerrillBalance = (text) => /RESTRICTED AWARD BALANCE/i.test(text) && /Next[\s\S]{0,400}Vest Date/i.test(text);
export const BALANCE_HELP = "This is a yearly balance statement. It shows the next scheduled vest, not the vests that happened or their price. Upload the \"Restricted Unit Vest\" letter for each vest instead (mybenefits.ml.com).";

// Dates on these letters are MM/DD/YYYY, as they say at the foot.
function isoUs(m, d, y) {
  const iso = `${y}-${m}-${d}`, t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

// → { rows: [{ date, symbol, shares, fmvUsd, sharesWithheld, _src }], warnings }
export function parseMerrillVests(text) {
  const rows = [], warnings = [];
  // one letter per vest; several may be combined in one PDF
  const letters = text.replace(/\r/g, "").split(/^(?=[ \t]*Award\s+Info\b)/mi).slice(1);
  for (const t of letters) {
    const src = {}, row = {};
    const take = (key, re, conv) => {
      const m = t.match(re);
      if (!m) return undefined;
      const v = conv(m);
      if (v == null || Number.isNaN(v)) return undefined;
      src[key] = m[0].trim().replace(/\s+/g, " ");
      return (row[key] = v);
    };
    take("date", /Vest Date:[^\n]*\n\s*(\d{2})\/(\d{2})\/(\d{4})/i, (m) => isoUs(m[1], m[2], m[3]));
    take("symbol", /Symbol:[^\n]*\n\s*\d{2}\/\d{2}\/\d{4}\s+\S+\s+([A-Z][A-Z.]*)\b/i, (m) => m[1].toUpperCase());
    const value = t.match(new RegExp(`${MONEY}\\s*X\\s*([\\d,]+(?:\\.\\d+)?)\\s*=\\s*${MONEY}`));
    if (value) {
      row.fmvUsd = num(value[1]); row.shares = num(value[2]);
      src.fmvUsd = src.shares = value[0].replace(/\s+/g, " ");
    }
    if (!row.date || !(row.shares > 0) || !(row.fmvUsd > 0)) {
      warnings.push(`A vest${row.date ? ` dated ${row.date}` : ""} in this letter could not be read in full, so it was left out. Type it in from the document.`);
      continue;
    }
    const withheld = take("sharesWithheld", /-\s*([\d,]+(?:\.\d+)?)\s+Units Withheld for Taxes/i, (m) => num(m[1])) ?? 0;
    const net = t.match(/^\s*([\d,]+(?:\.\d+)?)\s+Net Units/mi), fraction = t.match(/([\d,]*\.\d+)\s+Fractional Units/i);
    if (Math.abs(row.shares * row.fmvUsd - num(value[3])) > 0.02) warnings.push(`Vest ${row.date}: ${row.shares} units × $${row.fmvUsd} does not come to the $${value[3]} printed on the letter. Check both figures.`);
    if (net && Math.abs(row.shares - withheld - num(net[1])) > (fraction ? num(fraction[1]) : 0) + 1e-6) warnings.push(`Vest ${row.date}: ${row.shares} vested less ${withheld} withheld does not leave the ${net[1]} net units printed on the letter. Check the units withheld.`);
    row._src = src;
    rows.push(row);
  }
  return { rows, warnings };
}
