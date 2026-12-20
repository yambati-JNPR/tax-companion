// Tax computation for a resident (or non-resident) individual for one tax year,
// under both regimes. Pure functions: no DOM, so it runs in the browser and in node tests.
// Every line of the result carries `cite` = the provision that produced it.
//
// Inside this file every amount is a whole number of paise and every rate is in basis points (see money.js), so no
// figure depends on floating-point rounding. What compute() returns is in rupees.

import { CII_DEFAULTS, TAX_YEAR, ratesFor, normaliseFinance } from "./rates.js";
import { toPaise, toRupees, rupees, wholeRupees, mulDiv, atRate, convert, percentOf, scaled, round10P, floor100P, pctText } from "./money.js";

const pos = (v) => Math.max(0, v);
const add = (arr, f = (x) => x) => arr.reduce((a, x) => a + f(x), 0);
const txt = (p) => `₹${wholeRupees(p)}`; // in labels
export const round10 = (v) => toRupees(round10P(toPaise(v))); // act:516, in rupees

// ---------- dates ----------
export function parseDate(s) {
  if (!s) return null;
  const d = new Date(s + "T00:00:00Z");
  return Number.isNaN(d.getTime()) ? null : d;
}
function addMonths(d, m) {
  const r = new Date(d.getTime());
  r.setUTCMonth(r.getUTCMonth() + m);
  return r;
}
export function taxYearOf(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return null;
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
export function taxYearBounds(ty = TAX_YEAR) {
  const start = Number(ty.slice(0, 4));
  return { start: `${start}-04-01`, end: `${start + 1}-03-31`, startYear: start };
}
// months "or part of a month" from start (inclusive) to end (inclusive): rules:269(b)
export function monthsPartFull(startStr, endStr) {
  const a = parseDate(startStr), b = parseDate(endStr);
  if (!a || !b || b < a) return 0;
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() >= a.getUTCDate()) m += 1;
  return m;
}
function nextDay(dateStr) {
  const d = parseDate(dateStr);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
export function dueDate(ty = TAX_YEAR) {
  const { startYear } = taxYearBounds(ty);
  return `${startYear + 1}-07-31`; // act:263(1)(c) Table Sl. 4
}

// ---------- age ----------
export function ageCategory(profile, ty = TAX_YEAR) {
  // act:2(100): senior citizen = resident, 60 or more at any time during the tax year
  const dob = parseDate(profile?.dob);
  if (!dob || profile?.residency === "NR") return "normal";
  // An age is reached on the day before the birthday, so someone born on 1 April reaches it on 31 March
  // (CBDT Circular 28/2016): count birthdays up to the day after the tax year ends.
  const end = parseDate(nextDay(taxYearBounds(ty).end));
  let age = end.getUTCFullYear() - dob.getUTCFullYear();
  const bd = new Date(Date.UTC(end.getUTCFullYear(), dob.getUTCMonth(), dob.getUTCDate()));
  if (bd > end) age -= 1;
  if (age >= 80) return "superSenior";
  if (age >= 60) return "senior";
  return "normal";
}

// ---------- slabs ----------
// slabs: [[up to (rupees; null = no limit), rate in basis points], …]
function slabTaxP(income, slabs) {
  let tax = 0, prev = 0;
  for (const [upto, rate] of slabs) {
    if (income <= prev) break;
    const top = upto == null ? Infinity : rupees(upto);
    tax += atRate(Math.min(income, top) - prev, rate);
    prev = top;
  }
  return tax;
}
export const slabTax = (income, slabs) => toRupees(slabTaxP(toPaise(income), slabs));
const basicExemption = (slabs) => (slabs[0][1] === 0 ? rupees(slabs[0][0]) : 0);

// ---------- holding period & classification ----------
const LISTED_12M = new Set(["listedEquity", "equityMF", "listedBond", "zcb", "uti"]);
export function classifyCg(t, ACT = ratesFor(TAX_YEAR).act) {
  const acq = parseDate(t.acquired), sold = parseDate(t.sold);
  const notes = [];
  if (t.assetType === "debtMF" && acq && acq >= parseDate(ACT.cg.specifiedMfDate.acquiredOnOrAfter)) {
    notes.push("Units of a Specified Mutual Fund acquired on/after 1-4-2023 are always short-term (s.76).");
    return { term: "ST", months: null, rule: "act:76(1),(2)(a)", notes };
  }
  if (t.assetType === "unlistedBond" && sold && sold >= parseDate("2024-07-23")) {
    return { term: "ST", months: null, rule: "act:76(2)(b)", notes };
  }
  const limit = LISTED_12M.has(t.assetType) && !t.foreign ? ACT.cg.holdingMonths.listedIndia : ACT.cg.holdingMonths.general;
  if (!acq || !sold) return { term: "ST", months: limit, rule: "act:2(101)", notes: ["Dates missing – treated as short-term."] };
  const term = sold <= addMonths(acq, limit) ? "ST" : "LT";
  return { term, months: limit, rule: `act:2(101)(${limit === 12 ? "b" : "a"}), 2(67)`, notes };
}

const isForeign = (t) => !!t.foreign || t.assetType === "foreignShares";
const ciiFor = (ty, cii) => cii?.[ty] ?? CII_DEFAULTS[ty] ?? null;

// What is left of each year's exemption limit. One object is shared by all sales of the year:
// act:85(2) – ₹50 lakh of bonds in all; act:82(7), 86(8) – ₹10 crore of new house.
export const exemptionLimits = (ACT = ratesFor(TAX_YEAR).act) => ({ 82: rupees(ACT.cg.residentialExemptionCap.amount), 85: rupees(ACT.cg.bondExemptionCap.amount), 86: rupees(ACT.cg.residentialExemptionCap.amount) });
const LIMIT_NOTE = { 82: "s.82: only ₹10 crore of the new house counts.", 85: "s.85 bond investment is capped at ₹50 lakh for the year, over all sales.", 86: "s.86: only ₹10 crore of the new house counts." };

function cgTxnP(t, ctx) {
  const ACT = ctx.act || ratesFor(TAX_YEAR).act;
  const p = (v) => toPaise(v, ctx.onBad);
  const c = classifyCg(t, ACT);
  const isVda = t.assetType === "vda";
  // foreign assets: sale at SBI TT buying rate of the last day of the month before transfer (rules:206 Table Sl. 6);
  // RSU cost = FMV taken as perquisite on vesting (act:73 Table Sl. 4)
  const sale = p(t.sale) || convert(t.saleFx, t.saleRate);
  // act:194(1) Table Sl. 4: nothing but the cost of acquisition is deductible for a virtual digital asset
  const expenses = isVda ? 0 : p(t.expenses) || convert(t.expensesFx, t.saleRate);
  const improvement = isVda ? 0 : p(t.improvement);
  let acquisition = p(t.cost) || convert(t.costFx, t.costRate);
  const notes = [...c.notes];
  if (isVda && (p(t.expenses) || p(t.improvement))) notes.push("Expenses are not deductible for virtual digital assets: only the cost of acquisition is (s.194).");
  const isEquity = t.assetType === "listedEquity" || t.assetType === "equityMF";
  const stt = isEquity && !t.foreign && t.sttPaid !== false;
  // act:90(7) grandfathering for pre-1-Feb-2018 equity under s.198
  if (c.term === "LT" && stt && parseDate(t.acquired) < parseDate(ACT.cg.grandfatherDate.acquiredBefore) && p(t.fmv2018) > 0) {
    const gf = Math.max(acquisition, Math.min(p(t.fmv2018), sale));
    if (gf !== acquisition) notes.push(`Cost stepped up to ${txt(gf)} under s.90(7) (FMV on 31-1-2018).`);
    acquisition = gf;
  }
  const cost = acquisition + improvement;
  let gain = sale - expenses - cost; // act:72(1)
  const category = isVda ? "vda" : c.term === "ST" ? (stt ? "stcg196" : "stcgSlab") : stt ? "ltcg198" : "ltcg197";

  let exemption = 0, exemptionCite = null;
  const section = t.exemption?.section, claimed = p(t.exemption?.amount);
  if (section && claimed > 0 && gain > 0) {
    exemptionCite = `act:${section}`;
    if (isVda) notes.push("No exemption is allowed on virtual digital assets (s.194).");
    else if (c.term !== "LT") notes.push("Exemptions under ss.82/85/86 apply only to long-term gains.");
    else if (section !== "86" && t.assetType !== "property") notes.push(`s.${section} applies only to ${section === "82" ? "the sale of a residential house" : "land or buildings"}: not allowed here.`);
    else {
      const left = ctx.limits || exemptionLimits(ACT);
      exemption = Math.min(claimed, gain, left[section] ?? 0);
      if (exemption < Math.min(claimed, gain)) notes.push(LIMIT_NOTE[section]);
      left[section] -= exemption;
    }
  }
  gain -= exemption;

  // act:197(3): land/building acquired before 23-7-2024 – resident individual may ignore excess over 20% indexed
  let indexation = null;
  if (category === "ltcg197" && t.assetType === "property" && ctx.resident &&
      parseDate(t.acquired) < parseDate(ACT.cg.ltcgIndexedRate.cutoff)) {
    const tyAcq = taxYearOf(t.acquired);
    const baseTy = tyAcq < "2001-02" ? "2001-02" : tyAcq;
    const ciiSale = ciiFor(taxYearOf(t.sold), ctx.cii), ciiAcq = ciiFor(baseTy, ctx.cii);
    if (ciiSale && ciiAcq) {
      const indexedCost = mulDiv(acquisition, scaled(ciiSale, 2), scaled(ciiAcq, 2));
      const ciiImp = t.improvementDate ? ciiFor(taxYearOf(t.improvementDate), ctx.cii) : null;
      const indexedImp = improvement && ciiImp ? mulDiv(improvement, scaled(ciiSale, 2), scaled(ciiImp, 2)) : improvement;
      const indexedGain = sale - expenses - indexedCost - indexedImp - exemption;
      const A = atRate(pos(gain), ACT.cg.ltcgGeneral.rate);
      const B = atRate(pos(indexedGain), ACT.cg.ltcgIndexedRate.rate);
      indexation = { indexedCost, indexedGain, taxA: A, taxB: B, excess: pos(A - B) };
      if (indexation.excess > 0) notes.push(`s.197(3): tax limited to 20% of indexed gain – saves ${txt(indexation.excess)}.`);
    } else {
      notes.push("s.197(3) indexation comparison needs the Cost Inflation Index for both years – add it in Settings.");
    }
  }
  return { id: t.id, description: t.description, term: c.term, category, gain, exemption, exemptionCite, notes,
           rule: c.rule, indexation, costUsed: cost, sale, expenses };
}
const cgInRupees = (r) => ({ ...r, gain: toRupees(r.gain), exemption: toRupees(r.exemption), costUsed: toRupees(r.costUsed), sale: toRupees(r.sale), expenses: toRupees(r.expenses),
  indexation: r.indexation && Object.fromEntries(Object.entries(r.indexation).map(([k, v]) => [k, toRupees(v)])) });
export const computeCgTxn = (t, ctx = {}) => cgInRupees(cgTxnP(t, ctx));

// ---------- which sales and foreign income belong in this return ----------
// → { sales, foreignIncome, outOfYear, undated, outOfScope }. Used by the engine and by the pages.
export function inScope(input, ty = input.profile?.taxYear || TAX_YEAR) {
  // act:5: income arising abroad is taxed only for a person who is resident and ordinarily resident, unless it is received in India
  const worldwide = (input.profile?.residency || "ROR") === "ROR";
  const abroadOnly = (x) => !worldwide && !x.receivedInIndia;
  const sales = [], outOfYear = [], undated = [], outOfScope = [];
  for (const t of input.capitalGains?.transactions || []) {
    const y = taxYearOf(t.sold);
    if (y && y !== ty) { outOfYear.push(t); continue; } // act:67: taxed in the year of transfer
    if (isForeign(t) && abroadOnly(t)) { outOfScope.push(t); continue; }
    if (!y) undated.push(t);
    sales.push(t);
  }
  const foreignIncome = [];
  for (const f of input.foreignIncome || []) (abroadOnly(f) ? outOfScope : foreignIncome).push(f);
  return { sales, foreignIncome, outOfYear, undated, outOfScope };
}

// ---------- capital gains set-off (act:108(2), 111) ----------
function setOffCg(txns, bf) {
  const buckets = { stcgSlab: 0, stcg196: 0, ltcg197: 0, ltcg198: 0, vda: 0 };
  let stcl = 0, ltcl = 0, vdaLoss = 0;
  for (const t of txns) {
    if (t.gain >= 0) buckets[t.category] += t.gain;
    else if (t.category === "vda") vdaLoss += -t.gain; // act:194 Table Sl.4(b): no set-off
    else if (t.term === "ST") stcl += -t.gain;
    else ltcl += -t.gain;
  }
  const log = [];
  const apply = (loss, order, label, cite) => {
    for (const k of order) {
      const used = Math.min(loss, buckets[k]);
      if (used > 0) { buckets[k] -= used; loss -= used; log.push({ label: `${label} set off against ${k}`, amount: used, cite }); }
    }
    return loss;
  };
  // Long-term loss only against long-term gains; short-term loss against any gain.
  ltcl = apply(ltcl, ["ltcg197", "ltcg198"], "Current-year long-term loss", "act:108(2)(b)");
  stcl = apply(stcl, ["stcgSlab", "stcg196", "ltcg197", "ltcg198"], "Current-year short-term loss", "act:108(2)(a)");
  const bfLt = apply(bf.ltcl, ["ltcg197", "ltcg198"], "Brought-forward long-term loss", "act:111(1)(a)(ii)");
  const bfSt = apply(bf.stcl, ["stcgSlab", "stcg196", "ltcg197", "ltcg198"], "Brought-forward short-term loss", "act:111(1)(a)(i)");
  return { buckets, log, carryForward: { stcl: stcl + bfSt, ltcl: ltcl + bfLt }, vdaLoss };
}

// ---------- surcharge with caps and marginal relief ----------
function surchargeRate(income, table) {
  let r = 0;
  for (const [thr, rate] of table) if (income > rupees(thr)) r = rate;
  return r;
}
// cappedTax: the part of the tax that falls on dividends + ss.196/197/198 gains (surcharge capped at 15%)
// otherIncome: total income without dividends and those gains – it decides whether the 25% / 37% rates apply
function surchargeFor({ totalIncome, tax, cappedTax, otherIncome }, regime, fin, atThreshold) {
  const table = fin.surcharge, cap = fin.surchargeCapSpecialIncome;
  const base = surchargeRate(totalIncome, table);
  if (base === 0) return { surcharge: 0, rate: 0, relief: 0 };
  let rate = base > cap ? Math.max(cap, surchargeRate(otherIncome, table)) : base;
  if (regime === "new") rate = Math.min(rate, fin.surchargeCapNewRegime);
  const surcharge = atRate(tax - cappedTax, rate) + atRate(cappedTax, Math.min(base, cap));
  // Marginal relief: tax + surcharge may not exceed the same at the threshold by more than the income above it
  let relief = 0;
  const thr = [...table].reverse().find(([t]) => totalIncome > rupees(t))?.[0];
  if (thr && atThreshold) {
    const at = atThreshold(rupees(thr));
    relief = pos(tax + surcharge - (at.tax + at.surcharge) - (totalIncome - rupees(thr)));
  }
  return { surcharge: pos(surcharge - relief), rate, relief };
}

// ---------- main (paise) ----------
function computeP(input, regime, opts = {}) {
  const ty = input.profile?.taxYear || TAX_YEAR;
  const { act: ACT, finance } = ratesFor(ty);
  const fin = normaliseFinance(input.settings?.finance, finance);
  const cii = { ...CII_DEFAULTS, ...(input.settings?.cii || {}) };
  const resident = (input.profile?.residency || "ROR") !== "NR";
  const age = ageCategory(input.profile, ty);
  const isNew = regime === "new";
  const lines = [];      // ordered computation lines
  const warnings = [];
  const unreadable = new Set();
  const n = (v) => toPaise(v, (x) => unreadable.add(String(x).slice(0, 30)));
  const L = (section, label, amount, cite, extra = {}) => { lines.push({ section, label, amount: wholeRupees(amount), cite, ...extra }); return amount; };

  // ===== Salaries (act:15-19) =====
  const emps = input.salary?.employers || [];
  let salaryGross = 0, basicDa = 0, hraReceived = 0, ptax = 0, employerNps = 0, employerRetire = 0, retirementExempt = 0;
  for (const e of emps) {
    salaryGross += add(["basic", "da", "hra", "lta", "bonus", "otherAllowances", "perquisites", "rsuPerquisite", "esppPerquisite", "leaveEncashment", "profitsInLieu"], (k) => n(e[k])) + (e.npsInPay ? 0 : n(e.employerNps)); // act:16(k): counted as salary once
    basicDa += n(e.basic) + n(e.da); hraReceived += n(e.hra);
    ptax += n(e.professionalTax); employerNps += n(e.employerNps); retirementExempt += n(e.exemptRetirement);
    employerRetire += n(e.employerPf) + n(e.employerNps) + n(e.employerSuperannuation);
  }
  const rsuTotal = add(emps, (e) => n(e.rsuPerquisite) + n(e.esppPerquisite));
  if (emps.length) {
    L("salary", "Gross salary (incl. perquisites)", salaryGross, "act:15, 16, 17");
    if (rsuTotal) L("salary", "  of which RSU/ESPP perquisite (FMV on vest/exercise less amount paid)", rsuTotal, "act:17(1)(d), 17(4)(h); rules:15(6)", { info: true });
  }
  const retireExcess = pos(employerRetire - rupees(ACT.salary.employerRetirementCap.amount));
  if (retireExcess) salaryGross += L("salary", "Employer PF+NPS+superannuation above ₹7.5 lakh (taxable perquisite)", retireExcess, ACT.salary.employerRetirementCap.cite);
  let exempt = 0;
  // act:19(1) Table Sl. 3-14 – available in both regimes: s.202(2)(a)(iv) switches off only Sl. 1
  if (retirementExempt) {
    exempt += Math.min(retirementExempt, salaryGross);
    L("salary", "Gratuity, commuted pension and leave encashment exempt", -exempt, "act:19(1) Table Sl. 3-14");
  }
  if (!isNew && emps.length) {
    // HRA – rules:279
    const r = input.salary?.rent || {};
    const months = scaled(r.months || 12, 2);
    const rentPaid = mulDiv(n(r.monthlyRent), months, 100);
    if (hraReceived > 0 && rentPaid > 0 && !r.ownsHouseThere) {
      const salaryPeriod = mulDiv(basicDa, months, 1200); // salary for the relevant period
      const hraPeriod = mulDiv(hraReceived, months, 1200);
      const pct = r.metro ? ACT.hra.metroPct : ACT.hra.otherPct;
      const overTen = rentPaid - atRate(salaryPeriod, ACT.hra.rentExcessPct), share = atRate(salaryPeriod, pct);
      const hraEx = pos(Math.min(hraPeriod, overTen, share));
      exempt += hraEx;
      L("salary", `HRA exempt: least of HRA ${txt(hraPeriod)}, rent − 10% salary ${txt(overTen)}, ${pctText(pct)} salary ${txt(share)}`, -hraEx, ACT.hra.cite);
    }
    const lta = Math.min(add(emps, (e) => n(e.exemptLta)), add(emps, (e) => n(e.lta)));
    if (lta) { exempt += lta; L("salary", "Leave travel concession exempt", -lta, "act:Schedule III Sl. 8; rules:278"); }
    const other = add(emps, (e) => n(e.exemptOther));
    if (other) { exempt += other; L("salary", "Other exempt allowances", -other, "act:Schedule III Sl. 12, 13; rules:280"); }
  } else if (isNew && emps.some((e) => n(e.hra) || n(e.exemptLta))) {
    L("salary", "HRA / LTA exemptions not available in the new regime", 0, "act:202(2)(a)(i)", { info: true });
  }
  const std = emps.length ? Math.min(rupees(isNew ? ACT.standardDeduction.new : ACT.standardDeduction.old), pos(salaryGross - exempt)) : 0;
  if (std) L("salary", "Standard deduction", -std, ACT.standardDeduction.cite);
  const pt = isNew ? 0 : ptax;
  if (pt) L("salary", "Professional tax (tax on employment)", -pt, "act:19(1) Table Sl. 1");
  if (isNew && ptax) L("salary", "Professional tax not deductible in the new regime", 0, "act:202(2)(a)(iv)", { info: true });
  const salaryIncome = pos(salaryGross - exempt - std - pt);
  if (emps.length) L("salary", "Income under the head Salaries", salaryIncome, "act:19", { total: true });

  // ===== House property (act:20-25) =====
  const HP = ACT.houseProperty;
  const props = input.houseProperties || [];
  let hpTotal = 0;
  const selfCount = props.filter((p) => p.use === "self").length;
  if (selfCount > HP.maxSelfOccupied.count)
    warnings.push({ msg: `Only two houses can be treated as self-occupied (s.21(7)(a)); you marked ${selfCount}. Mark the rest as "deemed let out".`, cite: "act:21(7)(a)" });
  const hpRows = [];
  for (const p of props) {
    const share = (x) => percentOf(x, p.share || 100);
    const inst = HP.preConstructionInstalments.count;
    const preInst = n(p.preConstructionInterest) && Number(p.preConstructionYearIndex || 1) <= inst ? mulDiv(n(p.preConstructionInterest), 1, inst) : 0;
    const interest = share(n(p.interest) + preInst);
    if (p.use === "self") {
      hpRows.push({ name: p.name, use: "self", av: 0, interest: isNew ? 0 : interest, rawInterest: interest, preInst: share(preInst), certified: p.loanForAcquisition !== false });
    } else {
      const gav = Math.max(n(p.annualRent), p.vacancyReducedRent ? 0 : n(p.fairRent)); // act:21(1),(2)
      const nav = share(pos(gav - n(p.municipalTax)));                                   // act:21(3)
      const sd = atRate(nav, HP.stdDeductionPct.rate);                                   // act:22(1)(a)
      const inc = nav - sd - interest;
      hpRows.push({ name: p.name, use: p.use, gav: share(gav), nav, sd, interest, inc, preInst: share(preInst) });
      hpTotal += inc;
    }
  }
  // act:22(2): ₹2 lakh for loans to buy or build (completed in five years, with certificate), ₹30,000 for any other loan;
  // act:22(5): ₹2 lakh for all self-occupied houses together
  const selfRows = hpRows.filter((r) => r.use === "self" && r.interest);
  const capRows = (rows, cap) => {
    const tot = add(rows, (r) => r.interest);
    if (tot <= cap) return;
    let left = cap;
    rows.forEach((r, i) => { r.interest = i === rows.length - 1 ? left : mulDiv(r.interest, cap, tot); left -= r.interest; });
  };
  if (selfRows.length) {
    const claimed = add(selfRows, (r) => r.interest);
    capRows(selfRows.filter((r) => !r.certified), rupees(HP.selfOccupiedInterestCapOther.amount));
    capRows(selfRows, rupees(HP.selfOccupiedInterestCap.amount));
    const allowed = add(selfRows, (r) => r.interest);
    if (allowed < claimed) L("hp", `Self-occupied interest ${txt(claimed)} is capped at ${txt(allowed)}`, 0, "act:22(2), 22(5)", { info: true });
    hpTotal -= allowed;
  }
  for (const r of hpRows) {
    if (r.use === "self") {
      L("hp", `${r.name || "House"} – self-occupied: annual value nil`, 0, "act:21(6)");
      if (isNew && r.rawInterest) L("hp", `  interest ${txt(r.rawInterest)} not deductible for a self-occupied house in the new regime`, 0, "act:202(2)(a)(v)", { info: true });
      else if (r.interest) L("hp", `  interest on borrowed capital allowed${r.preInst ? ` (incl. 1/5 pre-construction ${txt(r.preInst)})` : ""}`, -r.interest, "act:22(1)(b),(c), 22(2)");
    } else {
      L("hp", `${r.name || "House"} – ${r.use === "let" ? "let out" : "deemed let out"}: annual value after municipal tax`, r.nav, "act:21(1)-(3)");
      L("hp", "  30% standard deduction", -r.sd, "act:22(1)(a)");
      if (r.interest) L("hp", `  interest on borrowed capital${r.preInst ? " (incl. 1/5 pre-construction)" : ""}`, -r.interest, "act:22(1)(b),(c)");
    }
  }
  // brought-forward HP loss only against HP income – act:110(1)(a)
  const bf = input.capitalGains?.broughtForward || {};
  const bfHp = n(bf.hpLoss);
  let bfHpUsed = 0;
  if (bfHp && hpTotal > 0) { bfHpUsed = Math.min(bfHp, hpTotal); hpTotal -= bfHpUsed; L("hp", "Brought-forward house property loss set off", -bfHpUsed, "act:110(1)(a)"); }
  if (props.length) L("hp", "Income from house property", hpTotal, "act:20-22", { total: true });

  // ===== Capital gains (act:67-91, 108, 111) =====
  const scope = inScope(input, ty);
  const names = (list) => { const x = list.map((t) => t.description || (t.grossInr != null ? `${t.country || "foreign"} ${t.type || "income"}` : "a sale")); return x.slice(0, 3).join(", ") + (x.length > 3 ? ` and ${x.length - 3} more` : ""); };
  if (scope.outOfYear.length) warnings.push({ msg: `Left out of the tax: ${scope.outOfYear.length} sale${scope.outOfYear.length > 1 ? "s" : ""} dated outside tax year ${ty} (${names(scope.outOfYear)}). A gain is taxed in the year of sale: correct the date, or report it in that year's return.`, cite: "act:67" });
  if (scope.undated.length) warnings.push({ msg: `${scope.undated.length} sale${scope.undated.length > 1 ? "s have" : " has"} no sale date (${names(scope.undated)}). Counted in ${ty} as short-term until you add it.`, cite: "act:67" });
  if (scope.outOfScope.length) warnings.push({ msg: `Not taxed here: ${scope.outOfScope.length} foreign item${scope.outOfScope.length > 1 ? "s" : ""} (${names(scope.outOfScope)}), because income arising abroad is taxed only for a person who is resident and ordinarily resident. Tick "Received in India" on an item that was received here first, and check with a CA if a business run from India earned it.`, cite: "act:5" });
  const ctx = { resident, cii, act: ACT, limits: exemptionLimits(ACT), onBad: (x) => unreadable.add(String(x).slice(0, 30)) };
  const cgTx = scope.sales.map((t) => cgTxnP(t, ctx));
  const so = setOffCg(cgTx, { stcl: n(bf.stcl), ltcl: n(bf.ltcl) });
  // one line per asset and category: broker statements give one row per purchase lot
  const groups = new Map();
  for (const t of cgTx) {
    const name = (t.description || "Asset").replace(/\s*\([\d.,]+ (units|shares)\)$/, "");
    const key = `${name}|${t.category}|${t.term}`;
    const g = groups.get(key) || { name, t, gain: 0, exemption: 0, lots: 0, notes: new Set() };
    g.gain += t.gain; g.exemption += t.exemption || 0; g.lots++; (t.notes || []).forEach((x) => g.notes.add(x));
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    L("cg", `${g.name}${g.lots > 1 ? ` (${g.lots} lots)` : ""} – ${g.t.term === "ST" ? "short" : "long"}-term (${g.t.category})`, g.gain, g.t.rule, { notes: [...g.notes] });
    if (g.exemption) L("cg", "  exemption claimed", -g.exemption, g.t.exemptionCite, { info: true });
  }
  for (const s of so.log) L("cg", s.label, -s.amount, s.cite);
  const b = so.buckets;
  const ltcgFree = rupees(ACT.cg.ltcgEquitySTT.exemption);
  const ltcg198Exempt = Math.min(b.ltcg198, ltcgFree);
  if (b.ltcg198) L("cg", "Long-term gains on STT-paid equity: first ₹1.25 lakh not taxed", -ltcg198Exempt, "act:198(2)(a)", { info: true });
  const cgTotal = b.stcgSlab + b.stcg196 + b.ltcg197 + b.ltcg198 + b.vda;
  if (cgTx.length) L("cg", "Income from capital gains", cgTotal, "act:67", { total: true });
  if (so.vdaLoss) warnings.push({ msg: `Loss of ${txt(so.vdaLoss)} on virtual digital assets cannot be set off or carried forward.`, cite: "act:194 Table Sl. 4" });

  // ===== Other sources (act:92-95) =====
  const os = input.otherSources || {};
  const foreign = scope.foreignIncome;
  const fDiv = add(foreign.filter((f) => f.type === "dividend"), (f) => n(f.grossInr));
  const fOther = add(foreign.filter((f) => f.type !== "dividend"), (f) => n(f.grossInr));
  const dividends = n(os.dividendsIndia) + fDiv;
  const fp = n(os.familyPension), FP = ACT.familyPension;
  const fpDed = fp ? Math.min(mulDiv(fp, 1, FP.divisor), rupees(isNew ? FP.new : FP.old)) : 0;
  // act:92(2)(m)(ii)(B): stamp duty value > consideration by more than max(50k, 10%)
  let sdGap = 0;
  for (const p of props) {
    const pu = p.purchase || {}, price = n(pu.consideration), sdv = n(pu.stampDutyValue);
    if (pu.date && taxYearOf(pu.date) === ty && price > 0 && sdv - price > Math.max(rupees(ACT.stampDutyGap.minimum), atRate(price, ACT.stampDutyGap.pct))) sdGap += percentOf(sdv - price, p.share || 100);
  }
  const winnings = n(os.winnings) + n(os.onlineGames);
  const osNormal = n(os.savingsInterest) + n(os.depositInterest) + n(os.otherInterest) + dividends + fOther + (fp - fpDed) +
    n(os.gifts) + n(os.otherIncome) + n(os.interestOnRefund) + sdGap;
  if (n(os.savingsInterest)) L("os", "Savings bank interest", n(os.savingsInterest), "act:92(1)");
  if (n(os.depositInterest)) L("os", "Fixed/recurring deposit interest", n(os.depositInterest), "act:92(1)");
  if (n(os.otherInterest) + n(os.interestOnRefund)) L("os", "Other interest (incl. on income-tax refund)", n(os.otherInterest) + n(os.interestOnRefund), "act:92(1)");
  if (n(os.dividendsIndia)) L("os", "Dividends – Indian companies & mutual funds (no expense deduction)", n(os.dividendsIndia), "act:92(2)(a), 93(2)");
  if (fDiv) L("os", "Dividends – foreign companies (e.g. RSU shares)", fDiv, "act:92(2)(a); rules:206 Table Sl. 5");
  if (fOther) L("os", "Other foreign income", fOther, "act:92(1); rules:206");
  if (fp) L("os", "Family pension less deduction", fp - fpDed, FP.cite);
  if (n(os.gifts)) L("os", "Taxable gifts (above ₹50,000, not from relatives)", n(os.gifts), "act:92(2)(m), 92(3)");
  if (sdGap) L("os", "Stamp duty value exceeds price paid for property bought this year", sdGap, ACT.stampDutyGap.cite);
  if (n(os.otherIncome)) L("os", "Any other income", n(os.otherIncome), "act:92(1)");
  if (winnings) L("os", `Winnings from lottery/games/online games (taxed at ${pctText(ACT.flatTax.rate)})`, winnings, "act:194 Table Sl. 1, 5");
  const osTotal = osNormal + winnings;
  if (osTotal) L("os", "Income from other sources", osTotal, "act:92", { total: true });

  // ===== Inter-head set-off of HP loss (act:109(1)(b), 110; new regime act:202(2)(b)(ii)) =====
  let hpForGti = hpTotal, hpCarry = 0;
  if (hpTotal < 0) {
    const loss = -hpTotal;
    if (isNew) {
      hpForGti = 0;
      L("setoff", `House property loss ${txt(loss)} cannot be set off against other income in the new regime`, 0, "act:202(2)(b)(ii), 202(3)", { info: true });
    } else {
      const otherPositive = salaryIncome + osNormal + b.stcgSlab + b.stcg196 + b.ltcg197 + b.ltcg198;
      const used = Math.min(loss, rupees(HP.lossSetOffCap.amount), otherPositive);
      hpForGti = -used; hpCarry = loss - used;
      L("setoff", "House property loss set off against other heads (max ₹2 lakh)", -used, "act:109(1)(b)");
      if (hpCarry) L("setoff", "House property loss carried forward (8 years)", hpCarry, "act:110", { info: true });
    }
  }
  // HP loss set-off reduces normal income first (salary / other sources), then slab-rate gains
  let normalBeforeDed = salaryIncome + osNormal + b.stcgSlab + pos(hpForGti);
  let spillover = pos(-hpForGti);
  const take = (x) => { const u = Math.min(x, spillover); spillover -= u; return x - u; };
  normalBeforeDed = take(normalBeforeDed);
  const stcg196 = take(b.stcg196), ltcg197 = take(b.ltcg197), ltcg198 = take(b.ltcg198);

  const gti = normalBeforeDed + stcg196 + ltcg197 + ltcg198 + b.vda + winnings;
  L("gti", "Gross total income", gti, "act:122(10)", { total: true });

  // ===== Chapter VIII deductions =====
  const d = input.deductions || {}, DED = ACT.deductions;
  const ded = [];
  const D = (code, label, amount, cite) => { if (amount > 0) ded.push({ code, label, amount, cite }); };
  const empGovt = input.profile?.employerType === "govt";
  const NPS = ACT.salary.employerNpsPct, npsPct = isNew ? NPS.new : empGovt ? NPS.govt : NPS.old;
  D("124(1)", `Employer contribution to NPS (max ${pctText(npsPct)} of basic+DA)`, Math.min(employerNps, atRate(basicDa, npsPct)), NPS.cite);
  if (!isNew) {
    const s = d.s123 || {};
    const npsSelf = n(s.npsSelf);
    const nps1243 = Math.min(npsSelf, rupees(DED.s124_3.cap));
    const npsIn123 = Math.min(npsSelf - nps1243, atRate(basicDa, DED.s123NpsSalaryPct.rate));
    const items = add(["epf", "ppf", "elss", "lic", "principal", "stampDuty", "tuition", "sukanya", "nsc", "taxSaverFd", "other"], (k) => n(s[k])) + npsIn123;
    D("123", "Life insurance, PF, PPF, ELSS, home-loan principal, stamp duty, tuition etc. (max ₹1.5 lakh)", Math.min(items, rupees(DED.s123.cap)), DED.s123.cite);
    D("124(3)", "Own contribution to NPS (additional, max ₹50,000)", nps1243, DED.s124_3.cite);
    const h = d.s126 || {}, L126 = Object.fromEntries(Object.entries(DED.s126).map(([k, v]) => [k, typeof v === "number" ? rupees(v) : v]));
    // act:126(8)(b), 126(10): premium paid in a lump sum for several years – only the appropriate fraction each year
    const yrs = (k) => Math.max(1, Math.round(Number(h[k]) || 1));
    const selfPrem = mulDiv(n(h.selfPremium), 1, yrs("selfPremiumYears")), parPrem = mulDiv(n(h.parentsPremium), 1, yrs("parentsPremiumYears"));
    const selfPrev = Math.min(n(h.selfPreventive), L126.preventive), parPrev = Math.min(n(h.parentsPreventive), L126.preventive);
    const selfIns = Math.min(selfPrem + selfPrev, h.selfSenior ? L126.selfFamilySenior : L126.selfFamily);
    const selfMed = n(h.selfPremium) ? 0 : n(h.selfMedical);
    const parIns = Math.min(parPrem + parPrev, h.parentsSenior ? L126.parentsSenior : L126.parents);
    const parMed = n(h.parentsPremium) ? 0 : (h.parentsSenior ? n(h.parentsMedical) : 0);
    const s126 = Math.min(selfIns + selfMed, L126.groupCap) + Math.min(parIns + parMed, L126.groupCap) - pos(selfPrev + parPrev - L126.preventive);
    D("126", "Health insurance, preventive check-up, medical expenditure", s126, L126.cite);
    if (n(h.selfMedical) && !h.selfSenior)
      warnings.push({ msg: "s.126(2)(c) as printed does not limit medical expenditure to senior citizens; the 1961 Act did. Claim only with your CA's agreement.", cite: "act:126(2)(c), 126(7)" });
    if (d.s127) D("127", "Maintenance/medical treatment of dependant with disability", rupees(d.s127 === "severe" ? DED.s127.severe : DED.s127.normal), DED.s127.cite);
    if (n(d.s128)) D("128", "Medical treatment of specified diseases", Math.min(n(d.s128), rupees(d.s128Senior ? DED.s128.senior : DED.s128.normal)), DED.s128.cite);
    D("129", "Interest on education loan", n(d.s129), "act:129");
    // s.130 (loans of 2016-17) max ₹50,000; s.131 (loans of 2019-22) max ₹1,50,000. Older returns have no scheme: treat as s.131.
    const s13x = d.s130Scheme === "130" ? DED.s130 : DED.s131;
    if (n(d.s130)) D(d.s130Scheme === "130" ? "130" : "131", `Interest on first-home loan (special scheme, max ₹${s13x.cap.toLocaleString("en-IN")})`, Math.min(n(d.s130), rupees(s13x.cap)), s13x.cite);
    const disab = input.profile?.disability;
    if (disab && disab !== "none") D("154", "Person with disability", rupees(disab === "severe" ? DED.s154.severe : DED.s154.normal), DED.s154.cite);
    // s.153 interest on deposits
    const senior = age !== "normal";
    D("153", senior ? "Interest on deposits (senior citizen, max ₹50,000)" : "Interest on savings account (max ₹10,000)",
      senior ? Math.min(n(os.savingsInterest) + n(os.depositInterest), rupees(DED.s153.senior)) : Math.min(n(os.savingsInterest), rupees(DED.s153.normal)), DED.s153.cite);
  }
  // Deductions cannot be taken against special-rate gains or s.194 income – act:196(4), 197(5), 198(6)
  const eligibleGti = normalBeforeDed;
  if (!isNew) {
    const g = d.s133 || {};
    // act:133(2): what exceeds 10% of adjusted gross total income is ignored, and only then is 100% or 50% taken.
    // The Act gives no order between the two kinds; the 100% donations are counted first.
    const limit = atRate(pos(eligibleGti - add(ded, (x) => x.amount)), DED.s133.qualifyingLimitPct);
    const q100 = Math.min(n(g.fullLimited), limit), q50 = Math.min(n(g.halfLimited), limit - q100);
    D("133", "Donations", n(g.full) + mulDiv(n(g.half), 1, 2) + q100 + mulDiv(q50, 1, 2), DED.s133.cite);
    // s.134 rent paid when no HRA is received
    const r = input.salary?.rent || {};
    if (hraReceived === 0 && n(r.monthlyRent) > 0 && !r.ownsHouseThere) {
      const months = scaled(r.months || 12, 2);
      const before = pos(eligibleGti - add(ded, (x) => x.amount));
      const s134 = pos(Math.min(mulDiv(n(r.monthlyRent), months, 100) - atRate(before, DED.s134.pctOfIncome), mulDiv(rupees(DED.s134.monthlyCap), months, 100), atRate(before, DED.s134.pctCap)));
      D("134", "Rent paid (no HRA received)", s134, DED.s134.cite);
    }
  }
  let dedTotal = add(ded, (x) => x.amount);
  if (dedTotal > eligibleGti) { warnings.push({ msg: "Deductions are limited to gross total income excluding special-rate gains.", cite: "act:122(2), 196(4), 197(5), 198(6)" }); dedTotal = eligibleGti; }
  for (const x of ded) L("ded", `${x.code}: ${x.label}`, -x.amount, x.cite);
  if (isNew) L("ded", "Other Chapter VIII deductions are not available in the new regime", 0, "act:202(2)(a)(xii)", { info: true });

  const normalIncome = pos(normalBeforeDed - dedTotal);
  const special = stcg196 + ltcg197 + ltcg198;
  const totalIncomeRaw = normalIncome + special + b.vda + winnings;
  const totalIncome = round10P(totalIncomeRaw);
  L("ti", "Total income (rounded to nearest ₹10)", totalIncome, "act:516", { total: true });
  // the rounded figure is the total income for every purpose (act:516), so the few rupees go into the slab-rate part
  const slabIncome = normalIncome > 0 ? pos(normalIncome + totalIncome - totalIncomeRaw) : 0;

  // ===== Tax =====
  const slabs = isNew ? ACT.newRegimeSlabs.slabs : fin.oldRegimeSlabs[age];
  // unused basic exemption reduces special-rate gains for residents (act:196(2), 197(2), 198(3))
  let shortfall = resident ? pos(basicExemption(slabs) - slabIncome) : 0;
  const red = (x) => { const u = Math.min(x, shortfall); shortfall -= u; return x - u; };
  const sp196 = red(stcg196), sp197 = red(ltcg197);
  const ltcg198Taxable = pos(red(ltcg198) - ltcgFree);
  const flat = b.vda + winnings, R = ACT.cg;
  const indexExcess = add(cgTx.filter((t) => t.indexation), (t) => t.indexation.excess);
  // tax on each part, given how much of each there is
  const taxOn = (x) => {
    const p = { normal: slabTaxP(x.normal, slabs), t196: atRate(x.sp196, R.stcgEquitySTT.rate), t197gross: atRate(x.sp197, R.ltcgGeneral.rate), t198: atRate(x.sp198, R.ltcgEquitySTT.rate), flat: atRate(x.flat, ACT.flatTax.rate) };
    p.relief = Math.min(p.t197gross, indexExcess); // act:197(3)
    p.t197 = p.t197gross - p.relief;
    p.total = p.normal + p.t196 + p.t197 + p.t198 + p.flat;
    return p;
  };
  const tp = taxOn({ normal: slabIncome, sp196, sp197, sp198: ltcg198Taxable, flat });
  L("tax", `Tax on ${txt(slabIncome)} at slab rates (${isNew ? "new regime" : "old regime"})`, tp.normal, isNew ? "act:202(1)" : "finance:First Schedule Part I-B Para A");
  if (sp196) L("tax", `Tax on short-term equity gains ${txt(sp196)} @ ${pctText(R.stcgEquitySTT.rate)}`, tp.t196, "act:196(1)");
  if (sp197) L("tax", `Tax on long-term gains ${txt(sp197)} @ ${pctText(R.ltcgGeneral.rate)}`, tp.t197gross, "act:197(1)(b)");
  if (tp.relief) L("tax", "Excess over 20% indexed tax ignored (property bought before 23-7-2024)", -tp.relief, "act:197(3)");
  if (ltcg198Taxable) L("tax", `Tax on long-term equity gains above ₹1.25 lakh (${txt(ltcg198Taxable)}) @ ${pctText(R.ltcgEquitySTT.rate)}`, tp.t198, "act:198(2)");
  if (tp.flat) L("tax", `Tax on winnings / virtual digital assets @ ${pctText(ACT.flatTax.rate)}`, tp.flat, "act:194");
  const taxBefore = tp.total;

  // Rebate – act:156. Never against tax on s.198 gains (act:198(7)) or s.194 income. In the new regime it also can't
  // exceed the tax at the s.202(1) slab rates (act:156(3)), so it never covers ss.196/197 tax.
  let rebate = 0;
  if (resident) {
    const payable = tp.normal + tp.t196 + tp.t197, RB = ACT.rebate;
    if (isNew) {
      const limit = rupees(RB.new.incomeLimit);
      rebate = Math.min(tp.normal, totalIncome <= limit ? rupees(RB.new.max) : pos(payable - (totalIncome - limit))); // act:156(2)(a), (b)
    } else if (totalIncome <= rupees(RB.old.incomeLimit)) rebate = Math.min(payable, rupees(RB.old.max));
  }
  if (rebate) L("tax", "Rebate for resident individual", -rebate, isNew ? "act:156(2), 156(3)" : "act:156(1)");
  const taxAfterRebate = pos(taxBefore - rebate);

  // Surcharge – Finance Act, with the cap on dividends & ss.196-198 gains and marginal relief
  const dividendTax = (normal) => slabTaxP(normal, slabs) - slabTaxP(pos(normal - dividends), slabs);
  // the same person with the total income cut down to the threshold: slab-rate income goes first, then the gains
  const atThreshold = (thr) => {
    let cut = totalIncome - thr;
    const less = (x) => { const u = Math.min(x, cut); cut -= u; return x - u; };
    const normal = less(slabIncome), gains = less(special), gainsCut = special - gains;
    let g = gainsCut;
    const lessG = (x) => { const u = Math.min(x, g); g -= u; return x - u; };
    const x = { normal, sp198: lessG(ltcg198Taxable), sp197: lessG(sp197), sp196: lessG(sp196), flat: less(flat) };
    const t = taxOn(x);
    const s = surchargeFor({ totalIncome: thr, tax: t.total, cappedTax: dividendTax(normal) + t.t196 + t.t197 + t.t198, otherIncome: thr - Math.min(dividends, normal) - gains }, regime, fin, null);
    return { tax: t.total, surcharge: s.surcharge };
  };
  const cappedTax = Math.min(dividendTax(slabIncome) + tp.t196 + tp.t197 + tp.t198, taxAfterRebate);
  const sc = surchargeFor({ totalIncome, tax: taxAfterRebate, cappedTax, otherIncome: totalIncome - Math.min(dividends, slabIncome) - special }, regime, fin, atThreshold);
  if (sc.surcharge) L("tax", `Surcharge${sc.relief ? " (after marginal relief)" : ""}`, sc.surcharge, isNew ? "finance:3(4)(b) Table Sl. 10" : "finance:First Schedule Part I-B Para F");
  const cess = atRate(taxAfterRebate + sc.surcharge, fin.cess);
  if (cess) L("tax", `Health & Education Cess @ ${pctText(fin.cess)}`, cess, "finance:3(15)");
  const grossTax = taxAfterRebate + sc.surcharge + cess;
  L("tax", "Tax liability", grossTax, "act:4", { total: true });

  // Reliefs – act:157 (user-entered), foreign tax credit act:159/160 with rules:76
  const relief157 = n(input.taxesPaid?.relief157);
  if (relief157) L("relief", "Relief for salary arrears/advance", -relief157, "act:157");
  const atAverageRate = (x) => (totalIncome > 0 ? mulDiv(x, grossTax, totalIncome) : 0);
  let ftc = 0, foreignTaxTotal = 0;
  for (const f of foreign) {
    let foreignTax = n(f.foreignTaxInr);
    foreignTaxTotal += foreignTax;
    if (Number(f.dtaaRate) > 0) foreignTax = Math.min(foreignTax, percentOf(n(f.grossInr), f.dtaaRate)); // rules:76(7)(a)
    ftc += Math.min(atAverageRate(n(f.grossInr)), foreignTax);
  }
  scope.sales.forEach((t, i) => {
    const paid = isForeign(t) ? n(t.foreignTaxInr) : 0, r = cgTx[i];
    foreignTaxTotal += paid;
    if (!paid || r.gain <= 0) return;
    const withSurchargeAndCess = (x) => atRate(atRate(x, 10000 + sc.rate), 10000 + fin.cess);
    ftc += Math.min(r.category === "ltcg197" ? withSurchargeAndCess(atRate(r.gain, R.ltcgGeneral.rate)) : atAverageRate(r.gain), paid);
  });
  ftc = Math.min(ftc, pos(grossTax - relief157));
  if (ftc) L("relief", "Foreign tax credit (file Form No. 44 before the return)", -ftc, "act:159, 160; rules:76");
  if (foreignTaxTotal >= rupees(ACT.ftcAccountantThreshold.amount))
    warnings.push({ msg: "Foreign tax is ₹1 lakh or more: Form No. 44 must be verified by an accountant.", cite: "rules:76(16)" });
  const netTax = pos(grossTax - relief157 - ftc);
  L("relief", "Net tax after reliefs", netTax, "act:155-160", { total: true });

  // ===== Taxes paid =====
  const tp2 = input.taxesPaid || {};
  const tdsSalary = add(emps, (e) => n(e.tds));
  const tdsOther = n(tp2.tdsOther), tcs = n(tp2.tcs);
  const { startYear } = taxYearBounds(ty);
  const yearEnd = `${startYear + 1}-03-31`;
  const adv = (tp2.advance || []).filter((a) => n(a.amount));
  const paidBy = (date) => add(adv.filter((a) => !a.date || a.date <= date), (a) => n(a.amount));
  const advTotal = add(adv, (a) => n(a.amount)), advInYear = paidBy(yearEnd);
  const satPaid = add(tp2.selfAssessment || [], (a) => n(a.amount));
  const credits = tdsSalary + tdsOther + tcs;

  // ===== Interest & fee =====
  const IN = ACT.interest;
  const filingDate = input.filing?.plannedDate || dueDate(ty);
  const due = dueDate(ty);
  const assessed = pos(netTax - credits); // act:424(2)
  let i424 = 0, i425 = 0, i423 = 0;
  // act:403(3): a resident of 60 or more with no business income pays no advance tax (this tool covers no business income)
  const advanceTaxDue = assessed >= rupees(IN.advanceThreshold.amount) && !(resident && age !== "normal");
  if (advanceTaxDue && advInYear < atRate(assessed, IN.advanceShort.threshold)) {
    i424 = atRate(floor100P(assessed - advInYear), IN.advanceShort.ratePerMonth) * monthsPartFull(`${startYear + 1}-04-01`, filingDate);
  }
  if (advanceTaxDue && !opts.skipDeferment) {
    for (const inst of IN.deferment.instalments) {
      const instDate = inst.date === "03-15" ? `${startYear + 1}-03-15` : `${startYear}-${inst.date}`;
      const paid = paidBy(instDate);
      const later = (dt) => dt && dt > instDate;
      let dueOnReturned = assessed;
      // act:425(4): a shortfall caused by capital gains or dividends that came later is excused, but only if the tax on
      // them was then paid in full in the remaining instalments or by 31 March
      const trimmed = { ...input,
        capitalGains: { ...(input.capitalGains || {}), transactions: (input.capitalGains?.transactions || []).filter((t) => !later(t.sold)) },
        foreignIncome: (input.foreignIncome || []).filter((f) => !(f.type === "dividend" && later(f.date))),
        otherSources: n(os.dividendsIndia) && later(os.dividendsDate) ? { ...os, dividendsIndia: 0 } : input.otherSources };
      const sub = computeP(trimmed, regime, { skipDeferment: true }).summary;
      const without = pos(sub.netTax - sub.credits), lateTax = pos(assessed - without);
      const slack = rupees(IN.rounding.amountDownTo); // payments are in round figures
      if (lateTax && (advInYear >= assessed - slack || advInYear - paid >= lateTax - slack)) dueOnReturned = without;
      if (inst.safe && paid >= atRate(dueOnReturned, inst.safe)) continue; // act:425(2)
      i425 += atRate(floor100P(pos(atRate(dueOnReturned, inst.pct) - paid)), inst.rate);
    }
  }
  const belated = filingDate > due;
  if (belated) i423 = atRate(floor100P(pos(netTax - credits - advTotal - satPaid)), IN.late.ratePerMonth) * monthsPartFull(nextDay(due), filingDate);
  const LF = ACT.filing.lateFee;
  const fee = belated ? rupees(totalIncome <= rupees(LF.threshold) ? LF.small : LF.large) : 0;
  if (belated && !isNew) warnings.push({ msg: "The old regime is not available: it can be chosen only in a return filed by the due date.", cite: "act:202(4)(b); act:263(1)" });
  if (belated && (so.carryForward.stcl || so.carryForward.ltcl)) warnings.push({ msg: "Capital losses can't be carried forward from a return filed after the due date.", cite: "act:121" });
  if (i424) L("interest", "Interest: advance tax paid below 90% of assessed tax", i424, "act:424; rules:269");
  if (i425) L("interest", "Interest: deferment of advance tax instalments", i425, "act:425; rules:269");
  if (i423) L("interest", "Interest: return filed after due date", i423, "act:423; rules:269");
  if (fee) L("interest", "Fee for filing after due date", fee, "act:428(a)");
  const payable = round10P(netTax + i423 + i424 + i425 + fee - credits - advTotal - satPaid);
  L("paid", "TDS on salary", -tdsSalary, "act:392, 393");
  if (tdsOther) L("paid", "Other TDS (bank interest, dividends, rent…)", -tdsOther, "act:393");
  if (tcs) L("paid", "TCS (e.g. foreign remittance under LRS)", -tcs, "act:394");
  if (advTotal) L("paid", "Advance tax paid", -advTotal, "act:403-410");
  if (satPaid) L("paid", "Self-assessment tax paid", -satPaid, "act:266");
  L("paid", payable >= 0 ? "Balance tax payable (pay before filing)" : "Refund due", payable, "act:266, 516", { total: true });

  for (const x of unreadable) warnings.unshift({ msg: `"${x}" could not be read as an amount and was counted as ₹0. Correct it before you rely on these figures.`, cite: "" });

  return {
    regime, lines, warnings,
    summary: {
      salaryIncome, hp: hpTotal, hpCounted: hpForGti /* what reaches total income: a loss is limited by act:109(1)(b) and 202(2)(b)(ii) */, cg: cgTotal, os: osTotal, gti, deductions: dedTotal, totalIncome,
      normalIncome, taxBefore, rebate, surcharge: sc.surcharge, cess, grossTax, ftc, relief157, netTax,
      credits, advance: advTotal, selfAssessment: satPaid, interest: i423 + i424 + i425, fee, payable,
      i423, i424, i425, ltcg198Exempt, sp196, sp197, ltcg198Taxable, dividends, assessed,
      buckets: b, carryForward: { ...so.carryForward, hpLoss: hpCarry + pos(bfHp - bfHpUsed) },
      deductionsList: ded, hpRows, cgTx, ageCategory: age, filingDate, dueDate: due, belated, advanceTaxDue,
    },
  };
}

const MONEY_IN_ROWS = ["amount", "av", "interest", "rawInterest", "preInst", "gav", "nav", "sd", "inc"];
const rowInRupees = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, MONEY_IN_ROWS.includes(k) ? toRupees(v) : v]));
export function compute(input, regime, opts) {
  const res = computeP(input, regime, opts), s = res.summary;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (typeof v === "number") out[k] = toRupees(v);
    else if (k === "buckets" || k === "carryForward") out[k] = Object.fromEntries(Object.entries(v).map(([a, x]) => [a, toRupees(x)]));
    else if (k === "deductionsList" || k === "hpRows") out[k] = v.map(rowInRupees);
    else if (k === "cgTx") out[k] = v.map(cgInRupees);
    else out[k] = v;
  }
  out.effectiveRate = s.totalIncome ? s.netTax / s.totalIncome : 0; // a ratio for display
  return { regime, lines: res.lines, warnings: res.warnings, summary: out };
}

// oldAvailable: the old regime can be chosen only in a return filed by the due date (act:202(4)(b)).
// better: the regime to use – the cheaper one, or the new one when the old is not available.
// saving: how much less `better` costs than the other (0 when the old regime is cheaper but not available).
export function compareRegimes(input) {
  const oldR = compute(input, "old");
  const newR = compute(input, "new");
  const oldAvailable = !oldR.summary.belated;
  const better = !oldAvailable || newR.summary.netTax <= oldR.summary.netTax ? "new" : "old";
  const diff = oldR.summary.netTax - newR.summary.netTax;
  return { old: oldR, new: newR, better, oldAvailable, saving: Math.max(0, better === "new" ? diff : -diff) };
}
// The regime the return is computed in: the user's choice where the law allows it, else the better one.
export function regimeInUse(input, c = compareRegimes(input)) {
  const want = input.filing?.regime;
  return want === "new" || (want === "old" && c.oldAvailable) ? want : c.better;
}

// Employer NPS to add on top of the other pay figures: nothing when the person said those already include it.
export const npsOnTop = (e) => (e?.npsInPay ? 0 : Number(e?.employerNps) || 0);
