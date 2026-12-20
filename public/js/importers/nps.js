// NPS transaction statement (CRA: Protean / KFintech / CAMS), from `pdftotext -layout` text.
// Only the "Contribution/Redemption Details" table is used: date, what it was for, own, employer's and total amount.
// The scheme tables that follow are the same money split by fund, so they serve as the check.
const MON = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
const AMT = String.raw`(\(?-?[\d,]+\.\d{2}\)?)`;
const num = (s) => { const v = Number(s.replace(/[(),-]/g, "")); return /^[(-]/.test(s) ? -v : v; };
const iso = (d, m, y) => (MON[m.toLowerCase()] ? `${y}-${MON[m.toLowerCase()]}-${d}` : null);
const r2 = (v) => Math.round(v * 100) / 100;

export const isNpsStatement = (t) => /NPS\s*TRANSACTION\s*STATEMENT|NPS Transaction Statement for/i.test(t) && /Contribution\s*\/\s*Redemption Details/i.test(t);

// → { tier, employer, from, to, rows: [{ date, what, own, employer, total }], warnings }
export function parseNps(raw) {
  const t = raw.replace(/\r/g, "").replace(/\f/g, "\n"), warnings = [];
  const tier = /for\s+Tier\s*II\s+Account/i.test(t) ? 2 : 1;
  const from = t.indexOf(t.match(/Contribution\s*\/\s*Redemption Details/i)?.[0]);
  const rest = t.slice(from), end = rest.search(/^\s*Transaction Details/mi);
  if (from < 0) throw new Error("the contribution table was not found");
  const lines = (end > 0 ? rest.slice(0, end) : rest).split("\n"), rows = [];
  const ROW = new RegExp(String.raw`^\s*(\d{2})-([A-Za-z]{3})-(\d{4})?\s+(.*?)\s+${AMT}\s+${AMT}\s+${AMT}\s*$`);
  let unread = 0;
  lines.forEach((l, i) => {
    const m = l.match(ROW);
    if (!m) { if (/^\s*\d{2}-[A-Za-z]{3}-/.test(l)) unread++; return; }
    // a long row wraps its date: "21-Sep-" with "2026" on the line below
    const y = m[3] || lines.slice(i + 1, i + 3).join(" ").match(/^\s*(\d{4})\b/)?.[1], date = y && iso(m[1], m[2], y);
    if (!date) { unread++; return; }
    const [own, employer, total] = [num(m[5]), num(m[6]), num(m[7])];
    if (Math.abs(own + employer - total) > 0.01) warnings.push(`${date}: own ${own} and employer's ${employer} don't add up to the total of ${total} printed. Check this row.`);
    rows.push({ date, what: m[4].split(/\s{2,}/)[0].trim(), own, employer, total });
  });
  if (unread) warnings.push(`${unread} row${unread > 1 ? "s" : ""} of the contribution table could not be read. Compare the totals with the statement.`);
  if (!rows.length && !unread) warnings.push("The statement lists no contributions in this period.");
  if (end > 0) {
    let split = 0;
    for (const m of rest.slice(end).matchAll(new RegExp(String.raw`^\s*\d{2}-[A-Za-z]{3}-\d{4}\s+By\s+(?:Voluntary\s+)?Contributions?\b.*?\s${AMT}\s`, "gmi"))) split += num(m[1]);
    const sum = rows.filter((r) => r.total > 0).reduce((a, r) => a + r.total, 0);
    if (split && Math.abs(split - sum) > 1) warnings.push(`The contributions read (₹${r2(sum)}) differ from the amounts invested in the schemes (₹${r2(split)}). Check them against the statement.`);
  }
  const P = t.match(/([A-Z][a-z]+) (\d{1,2}),\s*(\d{4})\s+to\s+([A-Z][a-z]+) (\d{1,2}),\s*(\d{4})/);
  const day = (mo, d, y) => iso(d.padStart(2, "0"), mo.slice(0, 3), y);
  return { tier, employer: t.match(/CBO Name\s{1,}(\S.*?)(?:\s{2,}|\n)/i)?.[1]?.trim() || "", from: P ? day(P[1], P[2], P[3]) : null, to: P ? day(P[4], P[5], P[6]) : null, rows, warnings };
}
