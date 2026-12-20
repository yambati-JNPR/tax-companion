// Payroll's "Income Tax Computation Statement" (the monthly tax projection), from `pdftotext -layout` text.
// Every pay line has three figures: paid so far, still to come, and the year. The year's figure is used, and every line must
// land somewhere: the total is checked against the "Gross Salary" the statement prints, so nothing can be dropped quietly.
const A = String.raw`(\(?-?[\d,]+\.\d{2}\)?)`;
const num = (s) => { const v = Number(String(s).replace(/[(),-]/g, "")); return /^[(-]/.test(s) ? -v : v; };
const r2 = (v) => Math.round(v * 100) / 100;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export const isItcs = (t) => /Income Tax Computation Statement/i.test(t) && /Heads of Income/i.test(t) && /Gross Salary/i.test(t);

// Where each pay line belongs. The first match wins; anything else is an allowance, which is taxed the same way.
const PAY = [
  ["basic", /^basic\b/i], ["da", /^dearness|^d\.?a\.?$/i], ["hra", /house rent|^h\.?r\.?a\b/i], ["lta", /leave travel|^lt[ac]\b/i],
  ["employerNps", /^nps\b|national pension|80ccd ?\(?2|124 ?\(1/i], ["leaveEncashment", /leave (?:encash|salary)/i],
  ["bonus", /bonus|ex.?gratia|incentive|variable pay|commission|\baward\b/i],
];
const PERK = [["rsuPerquisite", /\brsus?\b|\besops?\b|stock|restricted/i], ["esppPerquisite", /\bespp\b|employee stock purchase|employee share purchase/i]];

// → { employer, tan, taxYear, month, regime, pay: {…}, lines: [{ label, total, to }], gross, tds, tdsSoFar, tax, nps, deductions, warnings }
export function parseItcs(raw) {
  const t = raw.replace(/\r/g, ""), warnings = [], lines = [];
  const start = t.search(/^\s*Income from Salary\b/mi), stop = t.search(/^\s*Gross Salary\b/mi);
  if (start < 0 || stop < start) throw new Error("the list of pay lines was not found");
  const pay = { basic: 0, da: 0, hra: 0, lta: 0, bonus: 0, otherAllowances: 0, perquisites: 0, rsuPerquisite: 0, esppPerquisite: 0, employerNps: 0, leaveEncashment: 0, profitsInLieu: 0 };
  const put = (to, label, total) => { pay[to] = r2(pay[to] + total); lines.push({ label, total, to }); };
  const one = (re) => { const m = t.match(new RegExp(String.raw`^\s*${re}\s+(?:.*\s)?${A}\s*$`, "mi")); return m ? num(m[1]) : null; };

  for (const l of t.slice(start, stop).split("\n")) {
    const m = l.match(new RegExp(String.raw`^\s*(\S.*?)\s{2,}${A}\s+${A}\s+${A}\s*$`));
    if (!m) continue;
    const label = m[1].trim(), [act, proj, total] = [num(m[2]), num(m[3]), num(m[4])];
    if (Math.abs(act + proj - total) > 0.05) warnings.push(`"${label}": paid so far and still to come don't add up to its total. Check this line.`);
    if (total) put(PAY.find(([, re]) => re.test(label))?.[0] || "otherAllowances", label, total);
  }
  const perks = one("Perquisites") || 0, lieu = one("Profits in lieu of salary") || 0, previous = one("Previous Employer Income") || 0;
  if (lieu) put("profitsInLieu", "Profits in lieu of salary", lieu);
  // the second page splits the perquisites: RSU, ESPP and the rest go to different boxes
  if (perks) {
    const at = t.search(/Exemption U\/s 10\s+Amount\s+Perquisites\s+Amount/i), part = at < 0 ? "" : t.slice(at).split(/Deduction under Chapter/i)[0];
    const items = part.split("\n").slice(1).flatMap((l) => { const m = l.match(new RegExp(String.raw`^\s{30,}(\S.*?)\s{2,}${A}\s*$`)); return m && !/^total$/i.test(m[1].trim()) ? [[m[1].trim(), num(m[2])]] : []; }).filter(([, v]) => v);
    if (Math.abs(items.reduce((a, [, v]) => a + v, 0) - perks) < 0.05) for (const [label, v] of items) put(PERK.find(([, re]) => re.test(label))?.[0] || "perquisites", label, v);
    else { put("perquisites", "Perquisites", perks); warnings.push("The perquisites could not be split into RSU and others, so all of them are under Perks. If they include RSU, move that part by hand."); }
  }
  const gross = one("Gross Salary"), read = r2(Object.values(pay).reduce((a, v) => a + v, 0) + previous);
  if (gross == null || Math.abs(read - gross) > 0.5) warnings.push(`The lines read add up to ₹${read.toLocaleString("en-IN")}, but the statement's gross salary is ₹${(gross ?? 0).toLocaleString("en-IN")}. Compare each line before saving.`);
  if (previous) warnings.push(`It includes ₹${previous.toLocaleString("en-IN")} from a previous employer, which isn't added here. Add that employer from its own Form 16.`);

  const so = one("Total Tax Deducted"), rest = one("Balance Tax Payable for the remaining \\d+ months?");
  const fy = t.match(/Financial Year\s+(\d{4})\s*-\s*(\d{2,4})/i), mo = t.match(/\bMonth\s+([A-Za-z]+)\s*-\s*(\d{4})/i);
  const npsAt = t.search(/80CCD ?\(?2/i), nps = npsAt < 0 ? 0 : num(t.slice(npsAt).match(new RegExp(String.raw`National Pension Scheme.*?\s${A}\s*$`, "mi"))?.[1] || 0);
  return {
    employer: t.split("\n").map((x) => x.trim()).find(Boolean) || "", tan: t.match(/Company TAN\s+([A-Z]{4}\d{5}[A-Z])/i)?.[1] || "",
    taxYear: fy ? `${fy[1]}-${fy[2].slice(-2)}` : null, month: mo && MONTHS.includes(mo[1].toLowerCase()) ? `${mo[1]} ${mo[2]}` : "",
    regime: /Regime Type\s+New/i.test(t) ? "new" : /Regime Type\s+Old/i.test(t) ? "old" : null,
    pay, lines, gross, warnings, professionalTax: one("Tax on Employment") || 0, exempt: one("Less Exemption U/s 10") || 0,
    tdsSoFar: so, tds: so == null ? null : r2(so + Math.max(0, rest || 0)), tax: one("Total Tax Payable\\(Rounded Off\\)"), nps, deductions: one("Less Deduction U/s Chapter VIII") || 0,
  };
}
