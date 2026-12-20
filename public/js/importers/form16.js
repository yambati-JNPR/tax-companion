// Readers for two PDFs, working on the text that `pdftotext -layout` produces (server /api/pdf-text):
//  • Form 16 (Income-tax Act, 1961) and its successor Form No. 130 (Income-tax Rules, 2026) – salary certificate.
//  • A filed ITR-1/ITR-2 PDF (acknowledgement-numbered "Form_pdf_….pdf" from the e-filing portal).
// Both match on printed labels rather than positions, so minor layout changes between years still work.
// Nothing here leaves the browser.

const num = (s) => (s == null ? 0 : Number(String(s).replace(/[,\s]/g, "")) || 0);
const AMT = String.raw`(-?[\d,]+(?:\.\d{1,2})?)`;
const clean = (t) => t.replace(/\r/g, "").replace(/[ \t]+/g, " ");

// Amount on the same line as the label, or on one of the next few lines (labels often wrap).
function amountAfter(text, re, { lines = 3, last = false } = {}) {
  const L = text.split("\n");
  for (let i = 0; i < L.length; i++) {
    if (!re.test(L[i])) continue;
    for (let j = i; j <= Math.min(L.length - 1, i + lines); j++) {
      const seg = j === i ? L[j].slice(L[j].search(re)) : L[j];
      const m = [...seg.matchAll(new RegExp(`(?<![\\w/(.-])${AMT}(?![\\w/)%-])`, "g"))].map((x) => x[1]).filter((x) => /[.,]/.test(x) || x.length > 2 || x === "0");
      if (m.length) return num(last ? m[m.length - 1] : m[0]);
    }
  }
  return 0;
}

// ------------------------------------------------------------------ Form 16 / Form No. 130
export function parseForm16(raw) {
  const t = clean(raw);
  if (!/FORM NO\.?\s*(16|130)\b/i.test(t)) throw new Error("This does not look like a Form 16 / Form No. 130.");
  const ay = (t.match(/Assessment Year\D{0,80}?(20\d\d-\d\d)/s) || [])[1];
  const ty = (t.match(/Tax Year\D{0,80}?(20\d\d-\d\d)/s) || [])[1];
  const period = t.match(/(\d{2}-[A-Za-z]{3}-\d{4})\s+(\d{2}-[A-Za-z]{3}-\d{4})/);
  const tan = (t.match(/\b([A-Z]{4}\d{5}[A-Z])\b/) || [])[1] || "";
  // employer name: first line after the "Name and address of the Employer" header
  const nameLine = (t.split("\n").slice(t.split("\n").findIndex((l) => /Name and address of the Employer/i.test(l)) + 1).find((l) => l.trim()) || "").trim();
  const employer = nameLine.split(/ {2,}/)[0].replace(/\s+$/, "");
  const partA = t.match(/Total \(Rs\.\)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)/);
  const s = {
    salary17_1: amountAfter(t, /Salary as per provisions contained in section (17\(1\)|15)/i),
    perquisites: amountAfter(t, /Value of perquisites under section/i, { lines: 2 }),
    profitsInLieu: amountAfter(t, /Profits in lieu of salary under section/i, { lines: 2 }),
    grossTotal: amountAfter(t, /^\s*\(d\)\s+Total\b/im),
    otherEmployer: amountAfter(t, /Reported total amount of salary received from other employer/i),
    exLta: amountAfter(t, /Travel concession or assistance/i),
    exGratuity: amountAfter(t, /Death-cum-retirement gratuity/i),
    exPension: amountAfter(t, /Commuted value of pension/i),
    exLeave: amountAfter(t, /Cash equivalent of leave salary encashment/i, { lines: 2 }),
    exHra: amountAfter(t, /House rent allowance under section/i),
    exSpecial: amountAfter(t, /Other special allowances under section/i),
    exOther: amountAfter(t, /Total amount of any other exemption under section/i),
    standardDeduction: amountAfter(t, /Standard deduction under section/i),
    entertainment: amountAfter(t, /Entertainment allowance under section/i),
    professionalTax: amountAfter(t, /Tax on employment under section/i),
    salaryIncome: amountAfter(t, /Income chargeable under the head "?Salaries"?/i),
    employerNps: amountAfter(t, /contribution by Employer to pension\s*$|scheme under section 80CCD ?\(2\)|employer.{0,40}pension scheme/i, { last: true }),
    totalIncome: amountAfter(t, /Total taxable income/i),
    taxPayable: amountAfter(t, /Net tax payable/i),
    tds: partA ? num(partA[2]) : amountAfter(t, /Tax deducted from salary of the employee/i),
  };
  // stock-option / RSU perquisite from Form 12BA (or Form No. 131-equivalent annexure)
  const stock = t.match(/Stock options \(non-qualified options\)[^\n]*?([\d,]+\.\d\d)/i);
  s.stockPerquisite = stock ? num(stock[1]) : 0;
  const optOut = t.match(/opting out of taxation[^\n]*?\b(Yes|No)\b/i);
  s.employerRegime = optOut ? (optOut[1].toLowerCase() === "yes" ? "old" : "new") : "";
  const quarters = [...t.matchAll(/^\s*(Q[1-4])\s+\S+\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)/gm)].map((m) => ({ q: m[1], paid: num(m[2]), deducted: num(m[3]) }));
  const taxYear = ty || (ay ? `${Number(ay.slice(0, 4)) - 1}-${ay.slice(2, 4)}` : "");
  return {
    kind: "form16", employer, tan, assessmentYear: ay || "", taxYear,
    from: period?.[1] || "", to: period?.[2] || "", quarters, ...s,
  };
}

// Turn a parsed Form 16 into this tool's employer record. Form 16 does not split basic / HRA, so those stay
// for the user to add from a payslip (only needed for the old-regime HRA exemption).
// Form 16 is the final word on the total: if the split already entered (say, projected from a payslip) adds up to more
// than its salary figure, every part is scaled down so the total matches. form16Excess() says by how much it was over.
const PARTS = ["basic", "da", "hra", "lta", "bonus", "leaveEncashment"];
const partsOf = (e) => PARTS.reduce((a, k) => a + (Number(e[k]) || 0), 0);
const splitTotal = (f) => Math.max(0, f.salary17_1 - f.employerNps); // salary 17(1) includes employer NPS; that is kept separately
export const form16Excess = (f, existing = {}) => Math.max(0, Math.round((partsOf(existing) - splitTotal(f)) * 100) / 100);
function fitParts(f, existing) {
  const total = splitTotal(f), known = partsOf(existing);
  if (!known || known <= total) return {};
  const out = {};
  let left = total;
  const used = PARTS.filter((k) => Number(existing[k]));
  used.forEach((k, i) => { out[k] = i === used.length - 1 ? Math.round(left * 100) / 100 : Math.round(existing[k] * total / known); left -= out[k]; });
  return out;
}
export function form16ToEmployer(f, existing = {}) {
  const otherPerq = Math.max(0, f.perquisites - f.stockPerquisite);
  return {
    ...existing, ...fitParts(f, existing),
    name: f.employer || existing.name || "Employer",
    tan: f.tan || existing.tan || "",
    otherAllowances: Math.max(0, Math.round((splitTotal(f) - partsOf(existing)) * 100) / 100),
    perquisites: otherPerq,
    rsuPerquisite: f.stockPerquisite,
    profitsInLieu: f.profitsInLieu,
    employerNps: f.employerNps, npsInPay: false, // splitTotal() takes it out of the pay
    professionalTax: f.professionalTax,
    exemptLta: f.exLta,
    exemptOther: f.exSpecial + f.exOther,
    exemptRetirement: (f.exGratuity || 0) + (f.exPension || 0) + (f.exLeave || 0), // act:19(1) Table Sl. 3-14, both regimes
    tds: f.tds,
    source: `Form 16 ${f.assessmentYear ? "AY " + f.assessmentYear : f.taxYear}`,
  };
}

// ------------------------------------------------------------------ Filed ITR (ITR-1 / ITR-2)
export function parseItr(raw) {
  const t = clean(raw);
  if (!/INDIAN INCOME TAX RETURN|ITR-[1-4]\b/.test(t)) throw new Error("This does not look like a filed ITR PDF.");
  const form = (t.match(/\bITR-([1-4])\b/) || [])[1];
  const ay = (t.match(/Assessment Year\s*\n?.*?(20\d\d-\d\d)/s) || [])[1] || "";
  const ack = (t.match(/Acknowledgement Number\s*:\s*(\d+)/) || [])[1] || "";
  const filed = (t.match(/Date of Filing\s*:\s*([\d]{2}-[A-Za-z]{3}-\d{4})/) || [])[1] || "";
  const A = (re, o) => amountAfter(t, re, { last: true, ...o });
  // Schedule CFL row "Total loss carried forward to future years": HP, STCL, LTCL, race horses
  // read: false = the row was not found, so nothing is known about the losses (not the same as no losses)
  let cfl = { hpLoss: 0, stcl: 0, ltcl: 0, read: false };
  const cf = t.match(/Total loss carried\s*\n?\s*xii\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)/) || t.match(/xii\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+[\d,]+\s*\n?\s*forward to future/);
  if (cf) cfl = { hpLoss: num(cf[1]), stcl: num(cf[2]), ltcl: num(cf[3]), read: true };
  // Schedule FA: rows start with a serial number and a country code like "2-United States" / "2 - UNITED STATES"
  const faStart = t.search(/SCHEDULE FA/i), faEnd = t.search(/SCHEDULE 5A|SCHEDULE AL|Schedule of Assets and Liabilities/i);
  const faText = faStart >= 0 ? t.slice(faStart, faEnd > faStart ? faEnd : faStart + 8000) : "";
  const faRows = (faText.match(/^\s*\d+\s+\d{1,3}\s*-\s*[A-Z][A-Za-z ]+/gm) || []).length;
  const hpStart = t.search(/SCHEDULE HP/i);
  const hpText = hpStart >= 0 ? t.slice(hpStart, t.search(/SCHEDULE CG/i)) : "";
  const property = hpText ? {
    address: (hpText.match(/Address of Property 1[^\n]*\n([^\n]+)/) || [])[1]?.split(/ {2,}/)[0]?.trim() || "",
    letOut: /Let Out\s*\n[\s\S]{0,400}?\n\s*1\s+[A-Z]/.test(hpText) && A(/Gross rent received or receivable/i) > 0,
    share: num((hpText.match(/\b(?:YES|NO)\s+(\d{1,3})\b/) || [])[1] || 100),
    rent: A(/Gross rent received or receivable/i, { last: false }),
    interest: A(/Total Interest on borrowed capital/i),
    income: A(/Income from House Property 1 \(1f - 1i/i),
  } : null;
  const s80 = {
    c: A(/^\s*a\s+[\d,]+\s*$|Total Deduction u\/s 80C\b/im),
    d: A(/Total Deduction u\/s 80D|^\s*f\s+[\d,]+\s*$/im),
  };
  // Part A – General: the line after each label holds the values, in the same columns
  const lines = t.split("\n");
  const after = (re) => { const i = lines.findIndex((l) => re.test(l)); return i >= 0 ? lines.slice(i + 1, i + 3).find((l) => l.trim()) || "" : ""; };
  const nameParts = after(/\(A1\)\s*First Name/).trim().split(/\s{2,}/);
  const person = {
    name: nameParts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim(),
    pan: (after(/\(A4\)\s*PAN/).match(/\b[A-Z]{5}\d{4}[A-Z]\b/) || [])[0] || "",
    dob: ((d) => (d ? `${d[3]}-${d[2]}-${d[1]}` : ""))(after(/\(A14\)\s*Date of Birth/).match(/(\d{2})\/(\d{2})\/(\d{4})/)),
    city: (after(/\(A10a\)/).trim().split(/\s{2,}/)[0] || "").split(",")[0].trim(),
  };
  const res = {
    kind: "itr", form: form ? `ITR-${form}` : "", assessmentYear: ay, ack, filed, person,
    taxYear: ay ? `${Number(ay.slice(0, 4)) - 1}-${ay.slice(2, 4)}` : "",
    regime: A(/Deductions under Chapter VI-A \[/i) > 0 || A(/Losses of current year set off against 5/i) > 0 ? "old" : "new",
    salaries: A(/Salaries \((?:6|7) of Schedule S\)/i),
    hpIncome: A(/Income from house property \(3 of Schedule-HP\)/i),
    capitalGains: A(/Total Capital Gains \(3c\+3d\)/i),
    otherSources: A(/Total \(4a \+ 4b \+ 4c\)/i),
    grossTotal: A(/^\s*9\s+Gross Total income/im),
    chapterVIA: A(/Deductions under Chapter VI-A \[/i),
    totalIncome: A(/^\s*12\s+Total income \(9 - 11\)/im),
    netTax: A(/Net tax liability \(10-11d\)/i),
    taxesPaid: A(/Total Taxes Paid \(15a/i),
    tds: A(/TDS \(total of column 5 of 20B/i),
    refund: A(/^\s*17\s+Refund \(If/im),
    payable: A(/Amount payable \(Enter if 14/i),
    deduction80C: s80.c, deduction80D: s80.d,
    carryForward: cfl, faRows, scheduleFaEmpty: faStart >= 0 && faRows === 0, property,
    foreignTaxCredit: A(/Section 90\/90A \(2 of Schedule TR\)/i),
  };
  return res;
}

// ------------------------------------------------------------------ Monthly payslip (two-column Earnings | Deductions layout)
// Reads "label  amount  YTD" pairs. Recurring pay is projected to March (YTD + this month × months left);
// one-off items (bonus, awards, arrears) stay at YTD.
const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const ONE_OFF = /bonus|award|exgratia|ex-gratia|incentive|commission|arrear|on call|holiday|joining|retention|referral|making a difference|leave encash/i;
const IGNORE = /tax receipt|\bRSU\b|\bRSA\b|ESPP|reimburs|recovery|perquisite/i;
export function parsePayslip(raw) {
  const t = raw.replace(/\r/g, "");
  const mm = t.match(/(?:month of|for)\s+([A-Za-z]+)[\s,-]+(20\d\d)/i);
  if (!mm || !/earnings/i.test(t)) throw new Error("This does not look like a payslip (no month or Earnings table found).");
  const month = MONTHS.indexOf(mm[1].toUpperCase()) + 1, year = Number(mm[2]);
  if (!month) throw new Error(`Unknown month "${mm[1]}".`);
  const fyIdx = month >= 4 ? month - 3 : month + 9; // Apr = 1 … Mar = 12
  const monthsLeft = 12 - fyIdx;
  const lines = t.split("\n");
  const head = lines.findIndex((l) => /Earnings/i.test(l) && /Deductions/i.test(l));
  const dedCol = head >= 0 ? lines[head].search(/Deductions/i) : 1e9;
  const earn = [], ded = [];
  for (let i = head + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/Total Earnings|Net Pay/i.test(l)) break;
    for (const m of l.matchAll(/([A-Za-z][A-Za-z0-9 &.\/()'’-]*?)\s+(-?[\d,]+\.\d{1,2})\s+(-?[\d,]+\.\d{1,2})/g)) {
      const row = { label: m[1].trim(), amount: num(m[2]), ytd: num(m[3]) };
      (m.index >= dedCol - 2 ? ded : earn).push(row);
    }
  }
  const regime = (t.match(/Regime Type\s+(New|Old)/i) || [])[1]?.toLowerCase() || "";
  const proj = (r) => (ONE_OFF.test(r.label) ? r.ytd : r.ytd + r.amount * monthsLeft);
  const sumE = (re) => earn.filter((r) => re.test(r.label) && !IGNORE.test(r.label)).reduce((a, r) => a + proj(r), 0);
  const sumD = (re) => ded.filter((r) => re.test(r.label)).reduce((a, r) => a + r.ytd + r.amount * monthsLeft, 0);
  const basic = sumE(/^basic/i), hra = sumE(/house rent/i), lta = sumE(/leave travel/i);
  const bonus = earn.filter((r) => ONE_OFF.test(r.label) && !IGNORE.test(r.label)).reduce((a, r) => a + r.ytd, 0);
  const other = earn.filter((r) => !IGNORE.test(r.label) && !ONE_OFF.test(r.label) && !/^basic|house rent|leave travel/i.test(r.label)).reduce((a, r) => a + proj(r), 0);
  return {
    kind: "payslip", month, year, monthsLeft, regime, earnings: earn, deductions: ded,
    employer: (t.split("\n").find((l) => l.trim()) || "").trim().split(/ {2,}/)[0],
    projected: { basic, hra, lta, bonus, otherAllowances: other },
    epf: sumD(/provident fun[a-z]?|^PF\b|^EPF/i), vpf: sumD(/VPF|voluntary/i),
    professionalTax: sumD(/professional tax|prof\.? tax/i),
    healthPremiumYtd: ded.filter((r) => /medical insurance|mediclaim|health insurance/i.test(r.label)).reduce((a, r) => a + r.ytd, 0),
    esppYtd: ded.filter((r) => /ESPP/i.test(r.label)).reduce((a, r) => a + r.ytd, 0),
    tdsYtd: ded.filter((r) => /income tax|^TDS/i.test(r.label)).reduce((a, r) => a + r.ytd, 0),
  };
}
