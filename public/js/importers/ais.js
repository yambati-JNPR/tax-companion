// Reader for the e-filing portal's AIS (Annual Information Statement) and TIS (Taxpayer Information Summary) PDFs,
// working on `pdftotext -layout` text. Both are password-protected: PAN in small letters + date of birth DDMMYYYY.
//
// Each information line carries a code (AIS: "TDS-192", "SFT-016"…) or a category name (TIS: "Salary",
// "Interest from savings bank"…), and the amount comes last on the line (TIS: reported, processed, accepted/derived –
// the last is used). The same income can be reported twice (bank interest under TDS-194A and SFT-016), so within a
// category the larger of the TDS / SFT / other groups is used, not their sum.
//
// This is a best-effort reader: the figures are shown for the user to check against the PDF and can be edited.

// key, label, line pattern. Order matters: the first match wins.
export const AIS_CATEGORIES = [
  ["refundInterest", "Interest on income-tax refund", /interest on (?:income[- ]?tax )?refund|TDS-244A/i],
  ["salary", "Salary (gross, all employers)", /TDS-192\b(?!A)|salary received|^\s*(?:\d+\s+)?salary\b|gross salary/i],
  ["dividends", "Dividends", /SFT-015|TDS-194\b(?![A-Z])|\bdividend/i],
  ["interest", "Interest (savings, deposits, others)", /SFT-016|SFT-005|TDS-194A|interest from (?:savings|deposit)|interest income|interest other than|interest from others/i],
  ["securitiesSale", "Sale of shares and mutual funds (sale value)", /SFT-017|SFT-018|SFT-019|sale of securities|sale of (?:shares|units)|redemption of units|off market debit/i],
  ["rent", "Rent received", /TDS-194I\b|TDS-194IB|rent received|receipt of rent/i],
  ["propertyPurchase", "Purchase of property (value)", /SFT-012|TDS-194IA|purchase of immovable property/i],
  ["propertySale", "Sale of land or building (value)", /sale of land or building|sale of immovable property/i],
  ["tcs", "Tax collected at source (TCS)", /TCS-206C|tax collected at source/i],
  ["taxPaid", "Advance and self-assessment tax paid", /advance tax|self[- ]?assessment tax/i],
];

// last amount on the line: Indian or Western grouping, optional decimals; not a year, not inside (…)
function lastAmount(line) {
  const clean = line.replace(/\([^)]*\)/g, " ");
  const nums = [...clean.matchAll(/(?<![\w-])(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+\.\d{1,2}|\d{4,})(?![\w-])/g)].map((m) => m[1]);
  // a bare 4-digit 1990–2100 is a year; "2,100" or "2100.00" is an amount
  const vals = nums.filter((n) => !(/^(199\d|20\d\d|2100)$/.test(n))).map((n) => Number(n.replace(/,/g, "")));
  return vals.length ? vals.at(-1) : null;
}
const groupOf = (line) => (/\bTDS-\d/i.test(line) ? "TDS" : /\bSFT-\d/i.test(line) ? "SFT" : /\bTCS-\d/i.test(line) ? "TCS" : "other");

export function parseAis(raw) {
  const t = raw.replace(/\r/g, "");
  const kind = /Taxpayer Information Summary/i.test(t) ? "TIS" : /Annual Information Statement/i.test(t) ? "AIS" : null;
  if (!kind) throw new Error("This does not look like an AIS or TIS from the e-filing portal.");
  const fy = (t.match(/Financial Year\s*:?\s*(20\d\d-\d\d)/i) || [])[1] || "";
  const groups = {}; // cat -> group -> { sum, lines }
  for (const line of t.split("\n")) {
    if (line.trim().length < 6) continue;
    const cat = AIS_CATEGORIES.find(([, , re]) => re.test(line));
    if (!cat) continue;
    const amt = lastAmount(line);
    if (amt == null || amt === 0) continue;
    const g = ((groups[cat[0]] ||= {})[groupOf(line)] ||= { sum: 0, lines: [] });
    g.sum += amt; g.lines.push(line.trim().replace(/\s{2,}/g, "  "));
  }
  const values = {}, lines = {};
  for (const [k, gs] of Object.entries(groups)) {
    const best = Object.values(gs).sort((a, b) => b.sum - a.sum)[0];
    values[k] = Math.round(best.sum * 100) / 100;
    lines[k] = best.lines;
  }
  return { kind, fy, values, lines };
}
