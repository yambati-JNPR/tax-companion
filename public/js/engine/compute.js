// Tax computation for a resident (or non-resident) individual for one tax year,
// under both regimes. Pure functions: no DOM, so it runs in the browser and in node tests.
// Every line of the result carries `cite` = the provision that produced it.

import { ACT, FINANCE_DEFAULTS, CII_DEFAULTS, TAX_YEAR } from "./rates.js";

const n = (v) => {
  const x = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const pos = (v) => Math.max(0, v);
const sum = (arr, f = (x) => x) => arr.reduce((a, x) => a + n(f(x)), 0);
export const round10 = (v) => Math.round(v / 10) * 10; // act:516
const floor100 = (v) => Math.floor(v / 100) * 100;     // rules:269(c)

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
  const end = parseDate(taxYearBounds(ty).end);
  let age = end.getUTCFullYear() - dob.getUTCFullYear();
  const bd = new Date(Date.UTC(end.getUTCFullYear(), dob.getUTCMonth(), dob.getUTCDate()));
  if (bd > end) age -= 1;
  if (age >= 80) return "superSenior";
  if (age >= 60) return "senior";
  return "normal";
}

// ---------- slabs ----------
export function slabTax(income, slabs) {
  let tax = 0, prev = 0;
  for (const [upto, rate] of slabs) {
    if (income <= prev) break;
    tax += (Math.min(income, upto) - prev) * rate;
    prev = upto;
  }
  return tax;
}
const basicExemption = (slabs) => slabs[0][1] === 0 ? slabs[0][0] : 0;

// ---------- holding period & classification ----------
const LISTED_12M = new Set(["listedEquity", "equityMF", "listedBond", "zcb", "uti"]);
export function classifyCg(t) {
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

function ciiFor(ty, cii) {
  return cii?.[ty] ?? CII_DEFAULTS[ty] ?? null;
}

export function computeCgTxn(t, ctx) {
  const c = classifyCg(t);
  // foreign assets: sale at SBI TT buying rate of the last day of the month before transfer (rules:206 Table Sl. 6);
  // RSU cost = FMV taken as perquisite on vesting (act:73 Table Sl. 4)
  const sale = n(t.sale) || n(t.saleFx) * n(t.saleRate);
  const expenses = n(t.expenses) || n(t.expensesFx) * n(t.saleRate);
  let cost = (n(t.cost) || n(t.costFx) * n(t.costRate)) + n(t.improvement);
  const notes = [...c.notes];
  const isEquity = t.assetType === "listedEquity" || t.assetType === "equityMF";
  const stt = isEquity && !t.foreign && t.sttPaid !== false;
  // act:90(7) grandfathering for pre-1-Feb-2018 equity under s.198
  if (c.term === "LT" && stt && parseDate(t.acquired) < parseDate(ACT.cg.grandfatherDate.acquiredBefore) && n(t.fmv2018) > 0) {
    const gf = Math.max(cost - n(t.improvement), Math.min(n(t.fmv2018), sale));
    if (gf !== cost - n(t.improvement)) notes.push(`Cost stepped up to ${gf} under s.90(7) (FMV on 31-1-2018).`);
    cost = gf + n(t.improvement);
  }
  let gain = sale - expenses - cost; // act:72(1)
  let category;
  if (t.assetType === "vda") category = "vda";
  else if (c.term === "ST") category = stt ? "stcg196" : "stcgSlab";
  else category = stt ? "ltcg198" : "ltcg197";

  let exemption = 0, exemptionCite = null;
  if (t.exemption && n(t.exemption.amount) > 0 && gain > 0) {
    exemption = Math.min(n(t.exemption.amount), gain);
    exemptionCite = `act:${t.exemption.section}`;
    if (t.exemption.section === "85" && exemption > ACT.cg.bondExemptionCap.amount) {
      exemption = ACT.cg.bondExemptionCap.amount;
      notes.push("s.85 bond investment capped at ₹50 lakh.");
    }
    if (c.term !== "LT") { notes.push("Exemptions under ss.82/85/86 apply only to long-term gains."); exemption = 0; }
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
      const indexedCost = (cost - n(t.improvement)) * ciiSale / ciiAcq;
      const impTy = t.improvementDate ? taxYearOf(t.improvementDate) : null;
      const indexedImp = n(t.improvement) && impTy && ciiFor(impTy, ctx.cii) ? n(t.improvement) * ciiSale / ciiFor(impTy, ctx.cii) : n(t.improvement);
      const indexedGain = sale - expenses - indexedCost - indexedImp - exemption;
      const A = pos(gain) * ACT.cg.ltcgGeneral.rate;
      const B = pos(indexedGain) * ACT.cg.ltcgIndexedRate.rate;
      indexation = { indexedCost: Math.round(indexedCost), indexedGain: Math.round(indexedGain), taxA: A, taxB: B, excess: pos(A - B) };
      if (indexation.excess > 0) notes.push(`s.197(3): tax limited to 20% of indexed gain – saves ₹${Math.round(indexation.excess)}.`);
    } else {
      notes.push("s.197(3) indexation comparison needs the Cost Inflation Index for both years – add it in Settings.");
    }
  }
  return { id: t.id, description: t.description, term: c.term, category, gain, exemption, exemptionCite, notes,
           rule: c.rule, indexation, costUsed: cost, sale, expenses };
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
  let bfLt = apply(n(bf?.ltcl), ["ltcg197", "ltcg198"], "Brought-forward long-term loss", "act:111(1)(a)(ii)");
  let bfSt = apply(n(bf?.stcl), ["stcgSlab", "stcg196", "ltcg197", "ltcg198"], "Brought-forward short-term loss", "act:111(1)(a)(i)");
  return { buckets, log, carryForward: { stcl: stcl + bfSt, ltcl: ltcl + bfLt }, vdaLoss };
}

// ---------- surcharge with caps and marginal relief ----------
function surchargeRate(income, table) {
  let r = 0;
  for (const [thr, rate] of table) if (income > thr) r = rate;
  return r;
}
export function surchargeFor({ totalIncome, taxBeforeSurcharge, cappedTax, dividends, specialCgIncome }, regime, fin, recompute) {
  // cappedTax: portion of tax on dividends + ss.196/197/198 gains (surcharge capped at 15%)
  const table = fin.surcharge;
  const base = surchargeRate(totalIncome, table);
  if (base === 0) return { surcharge: 0, rate: 0, relief: 0 };
  let rNormal = base, rCapped = Math.min(base, fin.surchargeCapSpecialIncome);
  if (base > fin.surchargeCapSpecialIncome) {
    const excl = totalIncome - dividends - specialCgIncome;
    rNormal = Math.max(fin.surchargeCapSpecialIncome, surchargeRate(excl, table));
  }
  if (regime === "new") rNormal = Math.min(rNormal, fin.surchargeCapNewRegime);
  const normalPart = taxBeforeSurcharge - cappedTax;
  let surcharge = normalPart * rNormal + cappedTax * rCapped;
  // Marginal relief: tax+surcharge may not exceed tax+surcharge at the threshold by more than the income above it
  let relief = 0;
  const thr = [...table].reverse().find(([t]) => totalIncome > t)?.[0];
  if (thr && recompute) {
    const atThr = recompute(thr);
    const excessIncome = totalIncome - thr;
    const over = (taxBeforeSurcharge + surcharge) - (atThr.tax + atThr.surcharge);
    if (over > excessIncome) relief = over - excessIncome;
  }
  return { surcharge: pos(surcharge - relief), rate: rNormal, relief };
}

// ---------- main ----------
export function compute(input, regime, opts = {}) {
  const fin = { ...FINANCE_DEFAULTS, ...(input.settings?.finance || {}) };
  const cii = { ...CII_DEFAULTS, ...(input.settings?.cii || {}) };
  const ty = input.profile?.taxYear || TAX_YEAR;
  const resident = (input.profile?.residency || "ROR") !== "NR";
  const age = ageCategory(input.profile, ty);
  const isNew = regime === "new";
  const lines = [];      // ordered computation lines
  const warnings = [];
  const L = (section, label, amount, cite, extra = {}) => { lines.push({ section, label, amount: Math.round(amount), cite, ...extra }); return amount; };

  // ===== Salaries (act:15-19) =====
  const emps = input.salary?.employers || [];
  let salaryGross = 0, basicDa = 0, hraReceived = 0, ptax = 0, employerNps = 0, employerRetire = 0;
  for (const e of emps) {
    const g = n(e.basic) + n(e.da) + n(e.hra) + n(e.lta) + n(e.bonus) + n(e.otherAllowances) +
      n(e.perquisites) + n(e.rsuPerquisite) + n(e.esppPerquisite) + n(e.employerNps) + n(e.leaveEncashment) + n(e.profitsInLieu);
    salaryGross += g; basicDa += n(e.basic) + n(e.da); hraReceived += n(e.hra);
    ptax += n(e.professionalTax); employerNps += n(e.employerNps);
    employerRetire += n(e.employerPf) + n(e.employerNps) + n(e.employerSuperannuation);
  }
  const rsuTotal = sum(emps, (e) => e.rsuPerquisite) + sum(emps, (e) => e.esppPerquisite);
  if (emps.length) {
    L("salary", "Gross salary (incl. perquisites)", salaryGross, "act:15, 16, 17");
    if (rsuTotal) L("salary", "  of which RSU/ESPP perquisite (FMV on vest/exercise less amount paid)", rsuTotal, "act:17(1)(d), 17(4)(h); rules:15(6)", { info: true });
  }
  const retireExcess = pos(employerRetire - ACT.salary.employerRetirementCap.amount);
  if (retireExcess) salaryGross += L("salary", "Employer PF+NPS+superannuation above ₹7.5 lakh (taxable perquisite)", retireExcess, ACT.salary.employerRetirementCap.cite);
  let exempt = 0;
  if (!isNew && emps.length) {
    // HRA – rules:279
    const r = input.salary?.rent || {};
    const rentPaid = n(r.monthlyRent) * n(r.months || 12);
    if (hraReceived > 0 && rentPaid > 0 && !r.ownsHouseThere) {
      const months = n(r.months || 12);
      const salaryPeriod = basicDa * months / 12; // salary for the relevant period
      const hraPeriod = hraReceived * months / 12;
      const pct = r.metro ? ACT.hra.metroPct : ACT.hra.otherPct;
      const hraEx = Math.max(0, Math.min(hraPeriod, rentPaid - ACT.hra.rentExcessPct * salaryPeriod, pct * salaryPeriod));
      exempt += L("salary", `HRA exempt: least of HRA ₹${Math.round(hraPeriod)}, rent − 10% salary ₹${Math.round(rentPaid - 0.1 * salaryPeriod)}, ${pct * 100}% salary ₹${Math.round(pct * salaryPeriod)}`, -hraEx, ACT.hra.cite) * -1;
    }
    const lta = Math.min(sum(emps, (e) => e.exemptLta), sum(emps, (e) => e.lta));
    if (lta) exempt += L("salary", "Leave travel concession exempt", -lta, "act:Schedule III Sl. 8; rules:278") * -1;
    const other = sum(emps, (e) => e.exemptOther);
    if (other) exempt += L("salary", "Other exempt allowances", -other, "act:Schedule III Sl. 12, 13; rules:280") * -1;
  } else if (isNew && emps.some((e) => n(e.hra) || n(e.exemptLta))) {
    L("salary", "HRA / LTA exemptions not available in the new regime", 0, "act:202(2)(a)(i)", { info: true });
  }
  const std = emps.length ? Math.min(isNew ? ACT.standardDeduction.new : ACT.standardDeduction.old, pos(salaryGross - exempt)) : 0;
  if (std) L("salary", "Standard deduction", -std, ACT.standardDeduction.cite);
  const pt = isNew ? 0 : ptax;
  if (pt) L("salary", "Professional tax (tax on employment)", -pt, "act:19(1) Table Sl. 1");
  if (isNew && ptax) L("salary", "Professional tax not deductible in the new regime", 0, "act:202(2)(a)(iv)", { info: true });
  const salaryIncome = pos(salaryGross - exempt - std - pt);
  if (emps.length) L("salary", "Income under the head Salaries", salaryIncome, "act:19", { total: true });

  // ===== House property (act:20-25) =====
  const props = input.houseProperties || [];
  let hpTotal = 0, soInterestTotal = 0;
  const selfCount = props.filter((p) => p.use === "self").length;
  if (selfCount > ACT.houseProperty.maxSelfOccupied.count)
    warnings.push({ msg: `Only two houses can be treated as self-occupied (s.21(7)(a)); you marked ${selfCount}. Mark the rest as "deemed let out".`, cite: "act:21(7)(a)" });
  const hpRows = [];
  for (const p of props) {
    const share = n(p.share || 100) / 100;
    const preInst = n(p.preConstructionInterest) && n(p.preConstructionYearIndex || 1) <= 5 ? n(p.preConstructionInterest) / 5 : 0;
    const interest = (n(p.interest) + preInst) * share;
    if (p.use === "self") {
      const allowed = isNew ? 0 : interest;
      soInterestTotal += allowed;
      hpRows.push({ name: p.name, use: "self", av: 0, interest: allowed, rawInterest: interest, preInst: preInst * share });
    } else {
      const gav = Math.max(n(p.annualRent), p.vacancyReducedRent ? 0 : n(p.fairRent)) ; // act:21(1),(2)
      const nav = pos(gav - n(p.municipalTax)) * share;                                     // act:21(3)
      const sd = nav * ACT.houseProperty.stdDeductionPct.rate;                               // act:22(1)(a)
      const inc = nav - sd - interest;
      hpRows.push({ name: p.name, use: p.use, gav: gav * share, nav, sd, interest, inc, preInst: preInst * share });
      hpTotal += inc;
    }
  }
  if (!isNew && soInterestTotal) {
    const cap = props.filter((p) => p.use === "self").every((p) => p.loanForAcquisition !== false)
      ? ACT.houseProperty.selfOccupiedInterestCap.amount : ACT.houseProperty.selfOccupiedInterestCapOther.amount;
    const allowed = Math.min(soInterestTotal, cap);
    if (allowed < soInterestTotal) {
      L("hp", `Self-occupied interest ₹${Math.round(soInterestTotal)} is capped at ₹${cap}`, 0, "act:22(2), 22(5)", { info: true });
      const f = allowed / soInterestTotal;
      for (const r of hpRows) if (r.use === "self") r.interest *= f;
    }
    hpTotal -= allowed;
  }
  for (const r of hpRows) {
    if (r.use === "self") {
      L("hp", `${r.name || "House"} – self-occupied: annual value nil`, 0, "act:21(6)");
      if (isNew && r.rawInterest) L("hp", `  interest ₹${Math.round(r.rawInterest)} not deductible for a self-occupied house in the new regime`, 0, "act:202(2)(a)(v)", { info: true });
      else if (r.interest) L("hp", `  interest on borrowed capital allowed${r.preInst ? ` (incl. 1/5 pre-construction ₹${Math.round(r.preInst)})` : ""}`, -r.interest, "act:22(1)(b),(c), 22(2)");
    } else {
      L("hp", `${r.name || "House"} – ${r.use === "let" ? "let out" : "deemed let out"}: annual value after municipal tax`, r.nav, "act:21(1)-(3)");
      L("hp", "  30% standard deduction", -r.sd, "act:22(1)(a)");
      if (r.interest) L("hp", `  interest on borrowed capital${r.preInst ? " (incl. 1/5 pre-construction)" : ""}`, -r.interest, "act:22(1)(b),(c)");
    }
  }
  // brought-forward HP loss only against HP income – act:110(1)(a)
  const bfHp = n(input.capitalGains?.broughtForward?.hpLoss);
  let bfHpUsed = 0;
  if (bfHp && hpTotal > 0) { bfHpUsed = Math.min(bfHp, hpTotal); hpTotal -= bfHpUsed; L("hp", "Brought-forward house property loss set off", -bfHpUsed, "act:110(1)(a)"); }
  if (props.length) L("hp", "Income from house property", hpTotal, "act:20-22", { total: true });

  // ===== Capital gains (act:67-91, 108, 111) =====
  const cgTx = (input.capitalGains?.transactions || []).map((t) => computeCgTxn(t, { resident, cii }));
  const so = setOffCg(cgTx, input.capitalGains?.broughtForward);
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
  const ltcg198Exempt = Math.min(b.ltcg198, ACT.cg.ltcgEquitySTT.exemption);
  if (b.ltcg198) L("cg", "Long-term gains on STT-paid equity: first ₹1.25 lakh not taxed", -ltcg198Exempt, "act:198(2)(a)", { info: true });
  const cgTotal = b.stcgSlab + b.stcg196 + b.ltcg197 + b.ltcg198 + b.vda;
  if (cgTx.length) L("cg", "Income from capital gains", cgTotal, "act:67", { total: true });
  if (so.vdaLoss) warnings.push({ msg: `Loss of ₹${Math.round(so.vdaLoss)} on virtual digital assets cannot be set off or carried forward.`, cite: "act:194 Table Sl. 4" });

  // ===== Other sources (act:92-95) =====
  const os = input.otherSources || {};
  const foreign = input.foreignIncome || [];
  const fDiv = sum(foreign.filter((f) => f.type === "dividend"), (f) => f.grossInr);
  const fOther = sum(foreign.filter((f) => f.type !== "dividend"), (f) => f.grossInr);
  const dividends = n(os.dividendsIndia) + fDiv;
  const fp = n(os.familyPension);
  const fpDed = fp ? Math.min(fp / 3, isNew ? 25000 : 15000) : 0;
  // act:92(2)(m)(ii)(B): stamp duty value > consideration by more than max(50k, 10%)
  let sdGap = 0;
  for (const p of props) {
    const pu = p.purchase || {};
    if (pu.date && taxYearOf(pu.date) === ty && n(pu.stampDutyValue) > n(pu.consideration) && n(pu.consideration) > 0) {
      const diff = n(pu.stampDutyValue) - n(pu.consideration);
      if (diff > Math.max(ACT.stampDutyGap.minimum, ACT.stampDutyGap.pct * n(pu.consideration))) sdGap += diff * n(p.share || 100) / 100;
    }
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
  if (fp) L("os", "Family pension less deduction", fp - fpDed, "act:93(1)(d)");
  if (n(os.gifts)) L("os", "Taxable gifts (above ₹50,000, not from relatives)", n(os.gifts), "act:92(2)(m), 92(3)");
  if (sdGap) L("os", "Stamp duty value exceeds price paid for property bought this year", sdGap, ACT.stampDutyGap.cite);
  if (n(os.otherIncome)) L("os", "Any other income", n(os.otherIncome), "act:92(1)");
  if (winnings) L("os", "Winnings from lottery/games/online games (taxed at 30%)", winnings, "act:194 Table Sl. 1, 5");
  const osTotal = osNormal + winnings;
  if (osTotal) L("os", "Income from other sources", osTotal, "act:92", { total: true });

  // ===== Inter-head set-off of HP loss (act:109(1)(b), 110; new regime act:202(2)(b)(ii)) =====
  let hpForGti = hpTotal, hpCarry = 0;
  if (hpTotal < 0) {
    const loss = -hpTotal;
    if (isNew) {
      hpForGti = 0;
      L("setoff", `House property loss ₹${Math.round(loss)} cannot be set off against other income in the new regime`, 0, "act:202(2)(b)(ii), 202(3)", { info: true });
    } else {
      const otherPositive = salaryIncome + osNormal + b.stcgSlab + b.stcg196 + b.ltcg197 + b.ltcg198;
      const used = Math.min(loss, ACT.houseProperty.lossSetOffCap.amount, otherPositive);
      hpForGti = -used; hpCarry = loss - used;
      L("setoff", "House property loss set off against other heads (max ₹2 lakh)", -used, "act:109(1)(b)");
      if (hpCarry) L("setoff", "House property loss carried forward (8 years)", hpCarry, "act:110", { info: true });
    }
  }
  // HP loss set-off reduces normal income first (salary / other sources), then slab-rate gains
  let normalBeforeDed = salaryIncome + osNormal + b.stcgSlab + (hpForGti > 0 ? hpForGti : 0);
  let spillover = hpForGti < 0 ? -hpForGti : 0;
  const take = (x) => { const u = Math.min(x, spillover); spillover -= u; return x - u; };
  normalBeforeDed = take(normalBeforeDed);
  const stcg196 = take(b.stcg196), ltcg197 = take(b.ltcg197), ltcg198 = take(b.ltcg198);

  const gti = normalBeforeDed + stcg196 + ltcg197 + ltcg198 + b.vda + winnings;
  L("gti", "Gross total income", gti, "act:122(10)", { total: true });

  // ===== Chapter VIII deductions =====
  const d = input.deductions || {};
  const ded = [];
  const D = (code, label, amount, cite) => { if (amount > 0) ded.push({ code, label, amount, cite }); };
  const empGovt = input.profile?.employerType === "govt";
  const npsPct = isNew || empGovt ? ACT.salary.employerNpsPct.new : ACT.salary.employerNpsPct.old;
  D("124(1)", `Employer contribution to NPS (max ${npsPct * 100}% of basic+DA)`, Math.min(employerNps, npsPct * basicDa), "act:124(1),(2)");
  if (!isNew) {
    const s = d.s123 || {};
    const npsSelf = n(s.npsSelf);
    const nps1243 = Math.min(npsSelf, ACT.deductions.s124_3.cap);
    const npsIn123 = Math.min(npsSelf - nps1243, ACT.deductions.s123NpsSalaryPct.rate * basicDa);
    const items = n(s.epf) + n(s.ppf) + n(s.elss) + n(s.lic) + n(s.principal) + n(s.stampDuty) + n(s.tuition) +
      n(s.sukanya) + n(s.nsc) + n(s.taxSaverFd) + n(s.other) + npsIn123;
    D("123", "Life insurance, PF, PPF, ELSS, home-loan principal, stamp duty, tuition etc. (max ₹1.5 lakh)", Math.min(items, ACT.deductions.s123.cap), ACT.deductions.s123.cite);
    D("124(3)", "Own contribution to NPS (additional, max ₹50,000)", nps1243, ACT.deductions.s124_3.cite);
    const h = d.s126 || {}, L126 = ACT.deductions.s126;
    // act:126(8)(b), 126(10): premium paid in a lump sum for several years – only the appropriate fraction each year
    const yrs = (k) => Math.max(1, Math.round(n(h[k]) || 1));
    const selfPrem = n(h.selfPremium) / yrs("selfPremiumYears"), parPrem = n(h.parentsPremium) / yrs("parentsPremiumYears");
    const selfIns = Math.min(selfPrem + Math.min(n(h.selfPreventive), L126.preventive), h.selfSenior ? L126.selfFamilySenior : L126.selfFamily);
    const selfMed = n(h.selfPremium) ? 0 : n(h.selfMedical);
    const parIns = Math.min(parPrem + Math.min(n(h.parentsPreventive), L126.preventive), h.parentsSenior ? L126.parentsSenior : L126.parents);
    const parMed = n(h.parentsPremium) ? 0 : (h.parentsSenior ? n(h.parentsMedical) : 0);
    const prevTotal = Math.min(n(h.selfPreventive) + n(h.parentsPreventive), L126.preventive);
    let s126 = Math.min(selfIns + selfMed, L126.groupCap) + Math.min(parIns + parMed, L126.groupCap);
    const prevOver = pos(Math.min(n(h.selfPreventive), L126.preventive) + Math.min(n(h.parentsPreventive), L126.preventive) - prevTotal);
    s126 -= prevOver;
    D("126", "Health insurance, preventive check-up, medical expenditure", s126, L126.cite);
    if (n(h.selfMedical) && !h.selfSenior)
      warnings.push({ msg: "s.126(2)(c) as printed does not limit medical expenditure to senior citizens; the 1961 Act did. Claim only with your CA's agreement.", cite: "act:126(2)(c), 126(7)" });
    if (d.s127) D("127", "Maintenance/medical treatment of dependant with disability", d.s127 === "severe" ? ACT.deductions.s127.severe : ACT.deductions.s127.normal, ACT.deductions.s127.cite);
    if (n(d.s128)) D("128", "Medical treatment of specified diseases", Math.min(n(d.s128), d.s128Senior ? ACT.deductions.s128.senior : ACT.deductions.s128.normal), ACT.deductions.s128.cite);
    D("129", "Interest on education loan", n(d.s129), "act:129");
    // s.130 (loans of 2016-17) max ₹50,000; s.131 (loans of 2019-22) max ₹1,50,000. Older returns have no scheme: treat as s.131.
    const s13x = d.s130Scheme === "130" ? ACT.deductions.s130 : ACT.deductions.s131;
    if (n(d.s130)) D(d.s130Scheme === "130" ? "130" : "131", `Interest on first-home loan (special scheme, max ₹${s13x.cap.toLocaleString("en-IN")})`, Math.min(n(d.s130), s13x.cap), s13x.cite);
    const disab = input.profile?.disability;
    if (disab && disab !== "none") D("154", "Person with disability", disab === "severe" ? ACT.deductions.s154.severe : ACT.deductions.s154.normal, ACT.deductions.s154.cite);
    // s.153 interest on deposits
    const senior = age !== "normal";
    D("153", senior ? "Interest on deposits (senior citizen, max ₹50,000)" : "Interest on savings account (max ₹10,000)",
      senior ? Math.min(n(os.savingsInterest) + n(os.depositInterest), ACT.deductions.s153.senior) : Math.min(n(os.savingsInterest), ACT.deductions.s153.normal), ACT.deductions.s153.cite);
  }
  // Deductions cannot be taken against special-rate gains or s.194 income – act:196(4), 197(5), 198(6)
  const eligibleGti = normalBeforeDed;
  let dedSoFar = sum(ded, (x) => x.amount);
  if (!isNew) {
    const g = d.s133 || {};
    const adjGti = pos(eligibleGti - dedSoFar);
    const limited = Math.min(n(g.fullLimited) + 0.5 * n(g.halfLimited), ACT.deductions.s133.qualifyingLimitPct * adjGti);
    const s133 = n(g.full) + 0.5 * n(g.half) + limited;
    D("133", "Donations", s133, ACT.deductions.s133.cite);
    dedSoFar = sum(ded, (x) => x.amount);
    // s.134 rent paid when no HRA is received
    const r = input.salary?.rent || {};
    if (hraReceived === 0 && n(r.monthlyRent) > 0 && !r.ownsHouseThere) {
      const rent = n(r.monthlyRent) * n(r.months || 12);
      const before = pos(eligibleGti - dedSoFar);
      const s134 = Math.max(0, Math.min(rent - ACT.deductions.s134.pctOfIncome * before, ACT.deductions.s134.monthlyCap * n(r.months || 12), ACT.deductions.s134.pctCap * before));
      D("134", "Rent paid (no HRA received)", s134, ACT.deductions.s134.cite);
    }
  }
  let dedTotal = sum(ded, (x) => x.amount);
  if (dedTotal > eligibleGti) { warnings.push({ msg: "Deductions are limited to gross total income excluding special-rate gains.", cite: "act:122(2), 196(4), 197(5), 198(6)" }); dedTotal = eligibleGti; }
  for (const x of ded) L("ded", `${x.code}: ${x.label}`, -x.amount, x.cite);
  if (isNew) L("ded", "Other Chapter VIII deductions are not available in the new regime", 0, "act:202(2)(a)(xii)", { info: true });

  const normalIncome = pos(normalBeforeDed - dedTotal);
  const totalIncomeRaw = normalIncome + stcg196 + ltcg197 + ltcg198 + b.vda + winnings;
  const totalIncome = round10(totalIncomeRaw);
  L("ti", "Total income (rounded to nearest ₹10)", totalIncome, "act:516", { total: true });

  // ===== Tax =====
  const slabs = isNew ? ACT.newRegimeSlabs.slabs : fin.oldRegimeSlabs[age];
  const bel = basicExemption(slabs);
  // unused basic exemption reduces special-rate gains for residents (act:196(2), 197(2), 198(3))
  let shortfall = resident ? pos(bel - normalIncome) : 0;
  const red = (x) => { const u = Math.min(x, shortfall); shortfall -= u; return x - u; };
  const sp196 = red(stcg196), sp197 = red(ltcg197);
  const ltcg198AfterBel = red(ltcg198);
  const ltcg198Taxable = pos(ltcg198AfterBel - ACT.cg.ltcgEquitySTT.exemption);

  const taxParts = (normal) => ({
    normalTax: slabTax(normal, slabs),
    t196: sp196 * ACT.cg.stcgEquitySTT.rate,
    t197: sp197 * ACT.cg.ltcgGeneral.rate,
    t198: ltcg198Taxable * ACT.cg.ltcgEquitySTT.rate,
    t194: (b.vda + winnings) * 0.30,
  });
  const tp = taxParts(normalIncome);
  const indexRelief = Math.min(tp.t197, sum(cgTx.filter((t) => t.indexation), (t) => t.indexation.excess));
  const t197 = tp.t197 - indexRelief;
  L("tax", `Tax on ₹${Math.round(normalIncome)} at slab rates (${isNew ? "new regime" : "old regime"})`, tp.normalTax, isNew ? "act:202(1)" : "finance:First Schedule Part I-B Para A");
  if (sp196) L("tax", `Tax on short-term equity gains ₹${Math.round(sp196)} @ 20%`, tp.t196, "act:196(1)");
  if (sp197) L("tax", `Tax on long-term gains ₹${Math.round(sp197)} @ 12.5%`, tp.t197, "act:197(1)(b)");
  if (indexRelief) L("tax", "Excess over 20% indexed tax ignored (property bought before 23-7-2024)", -indexRelief, "act:197(3)");
  if (ltcg198Taxable) L("tax", `Tax on long-term equity gains above ₹1.25 lakh (₹${Math.round(ltcg198Taxable)}) @ 12.5%`, tp.t198, "act:198(2)");
  if (tp.t194) L("tax", "Tax on winnings / virtual digital assets @ 30%", tp.t194, "act:194");
  const taxBefore = tp.normalTax + tp.t196 + t197 + tp.t198 + tp.t194;

  // Rebate – act:156; not against tax on s.198 gains (act:198(7)); s.194 income excluded
  let rebate = 0;
  if (resident) {
    const conservative = input.settings?.rebateMode === "conservative";
    const rebateBase = tp.normalTax + (conservative ? 0 : tp.t196 + t197);
    if (isNew) {
      if (totalIncome <= ACT.rebate.new.incomeLimit) rebate = Math.min(rebateBase, ACT.rebate.new.max);
      else {
        const excess = totalIncome - ACT.rebate.new.incomeLimit;
        if (rebateBase > excess) rebate = Math.min(rebateBase - excess, rebateBase); // marginal relief, act:156(2)(b)
      }
    } else if (totalIncome <= ACT.rebate.old.incomeLimit) rebate = Math.min(rebateBase, ACT.rebate.old.max);
  }
  if (rebate) L("tax", "Rebate for resident individual", -rebate, isNew ? "act:156(2)" : "act:156(1)");
  const taxAfterRebate = pos(taxBefore - rebate);

  // Surcharge – Finance Act (verify), caps on dividend & ss.196-198 gains, marginal relief
  const divTaxAt = (normal) => (normal > 0 ? slabTax(normal, slabs) - slabTax(pos(normal - dividends), slabs) : 0);
  const specialCgIncome = sp196 + sp197 + ltcg198Taxable;
  // marginal relief: tax at the threshold, keeping the special-rate gains and lowering normal income
  const recompute = (thr) => {
    const normalAt = pos(normalIncome - (totalIncome - thr));
    const t = taxParts(normalAt);
    const tb = t.normalTax + t.t196 + t197 + t.t198 + t.t194;
    const s = surchargeFor({ totalIncome: thr, taxBeforeSurcharge: tb, cappedTax: divTaxAt(normalAt) + t.t196 + t197 + t.t198,
      dividends: Math.min(dividends, normalAt), specialCgIncome }, regime, fin, null);
    return { tax: tb, surcharge: s.surcharge };
  };
  const cappedTax = divTaxAt(normalIncome) + tp.t196 + t197 + tp.t198;
  const sc = surchargeFor({ totalIncome, taxBeforeSurcharge: taxAfterRebate, cappedTax: Math.min(cappedTax, taxAfterRebate),
    dividends, specialCgIncome }, regime, fin, recompute);
  if (sc.surcharge) L("tax", `Surcharge${sc.relief ? " (after marginal relief)" : ""}`, sc.surcharge, isNew ? "finance:3(4)(b) Table Sl. 10" : "finance:First Schedule Part I-B Para F");
  const cess = (taxAfterRebate + sc.surcharge) * fin.cess;
  if (cess) L("tax", `Health & Education Cess @ ${fin.cess * 100}%`, cess, "finance:3(15)");
  const grossTax = taxAfterRebate + sc.surcharge + cess;
  L("tax", "Tax liability", grossTax, "act:4", { total: true });

  // Reliefs – act:157 (user-entered), foreign tax credit act:159/160 with rules:76
  const relief157 = n(input.taxesPaid?.relief157);
  if (relief157) L("relief", "Relief for salary arrears/advance", -relief157, "act:157");
  const avgRate = totalIncome > 0 ? grossTax / totalIncome : 0;
  let ftc = 0;
  for (const f of foreign) {
    const indianTaxOnIt = n(f.grossInr) * avgRate;
    let foreignTax = n(f.foreignTaxInr);
    if (n(f.dtaaRate) > 0) foreignTax = Math.min(foreignTax, n(f.grossInr) * n(f.dtaaRate) / 100); // rules:76(7)(a)
    ftc += Math.min(indianTaxOnIt, foreignTax);
  }
  for (const t of input.capitalGains?.transactions || []) {
    if (t.foreign && n(t.foreignTaxInr)) {
      const r = cgTx.find((x) => x.id === t.id);
      if (!r || r.gain <= 0) continue;
      const rate = r.category === "ltcg197" ? ACT.cg.ltcgGeneral.rate * (1 + sc.rate) * (1 + fin.cess) : avgRate;
      ftc += Math.min(r.gain * rate, n(t.foreignTaxInr));
    }
  }
  ftc = Math.min(ftc, pos(grossTax - relief157));
  if (ftc) L("relief", "Foreign tax credit (file Form No. 44 before the return)", -ftc, "act:159, 160; rules:76");
  const foreignTaxTotal = sum(foreign, (f) => f.foreignTaxInr) + sum(input.capitalGains?.transactions || [], (t) => t.foreignTaxInr);
  if (foreignTaxTotal >= ACT.ftcAccountantThreshold.amount)
    warnings.push({ msg: "Foreign tax is ₹1 lakh or more: Form No. 44 must be verified by an accountant.", cite: "rules:76(16)" });
  const netTax = pos(grossTax - relief157 - ftc);
  L("relief", "Net tax after reliefs", netTax, "act:155-160", { total: true });

  // ===== Taxes paid =====
  const tp2 = input.taxesPaid || {};
  const tdsSalary = sum(emps, (e) => e.tds);
  const tdsOther = n(tp2.tdsOther), tcs = n(tp2.tcs);
  const adv = (tp2.advance || []).filter((a) => n(a.amount));
  const advTotal = sum(adv, (a) => a.amount);
  const satPaid = sum(tp2.selfAssessment || [], (a) => a.amount);
  const credits = tdsSalary + tdsOther + tcs;

  // ===== Interest & fee =====
  const filingDate = input.filing?.plannedDate || dueDate(ty);
  const due = dueDate(ty);
  const assessed = pos(netTax - credits); // act:424(2)
  let i424 = 0, i425 = 0, i423 = 0;
  const { startYear } = taxYearBounds(ty);
  if (assessed >= ACT.interest.advanceThreshold.amount && advTotal < ACT.interest.advanceShort.threshold * assessed) {
    const m = monthsPartFull(`${startYear + 1}-04-01`, filingDate);
    i424 = floor100(assessed - advTotal) * 0.01 * m;
  }
  if (assessed >= ACT.interest.advanceThreshold.amount && !opts.skipDeferment) {
    for (const inst of ACT.interest.deferment.instalments) {
      const instDate = inst.date === "03-15" ? `${startYear + 1}-03-15` : `${startYear}-${inst.date}`;
      // act:425(4): capital gains / dividends arising later are excluded from earlier instalments
      const later = (dt) => dt && dt > instDate;
      const trimmed = structuredClone(input);
      trimmed.capitalGains = { ...(trimmed.capitalGains || {}), transactions: (trimmed.capitalGains?.transactions || []).filter((t) => !later(t.sold)) };
      trimmed.foreignIncome = (trimmed.foreignIncome || []).filter((f) => !(f.type === "dividend" && later(f.date)));
      if (trimmed.otherSources && n(trimmed.otherSources.dividendsIndia) && later(trimmed.otherSources.dividendsDate)) trimmed.otherSources.dividendsIndia = 0;
      const sub = compute(trimmed, regime, { skipDeferment: true });
      const dueOnReturned = pos(sub.summary.netTax - sub.summary.credits);
      const paid = sum(adv.filter((a) => a.date <= instDate), (a) => a.amount);
      if (inst.safe && paid >= inst.safe * dueOnReturned) continue; // act:425(2)
      const short = pos(inst.pct * dueOnReturned - paid);
      i425 += floor100(short) * inst.rate;
    }
  }
  if (filingDate > due) {
    const m = monthsPartFull(nextDay(due), filingDate);
    i423 = floor100(pos(netTax - credits - advTotal - satPaid)) * 0.01 * m;
  }
  const fee = filingDate > due ? (totalIncome <= ACT.filing.lateFee.threshold ? ACT.filing.lateFee.small : ACT.filing.lateFee.large) : 0;
  if (i424) L("interest", "Interest: advance tax paid below 90% of assessed tax", i424, "act:424; rules:269");
  if (i425) L("interest", "Interest: deferment of advance tax instalments", i425, "act:425; rules:269");
  if (i423) L("interest", "Interest: return filed after due date", i423, "act:423; rules:269");
  if (fee) L("interest", "Fee for filing after due date", fee, "act:428(a)");
  const payable = round10(netTax + i423 + i424 + i425 + fee - credits - advTotal - satPaid);
  L("paid", "TDS on salary", -tdsSalary, "act:392, 393");
  if (tdsOther) L("paid", "Other TDS (bank interest, dividends, rent…)", -tdsOther, "act:393");
  if (tcs) L("paid", "TCS (e.g. foreign remittance under LRS)", -tcs, "act:394");
  if (advTotal) L("paid", "Advance tax paid", -advTotal, "act:403-410");
  if (satPaid) L("paid", "Self-assessment tax paid", -satPaid, "act:266");
  L("paid", payable >= 0 ? "Balance tax payable (pay before filing)" : "Refund due", payable, "act:266, 516", { total: true });

  return {
    regime, lines, warnings,
    summary: {
      salaryIncome, hp: hpTotal, cg: cgTotal, os: osTotal, gti, deductions: dedTotal, totalIncome,
      normalIncome, taxBefore, rebate, surcharge: sc.surcharge, cess, grossTax, ftc, relief157, netTax,
      credits, advance: advTotal, selfAssessment: satPaid, interest: i423 + i424 + i425, fee, payable,
      i423, i424, i425, ageCategory: age, buckets: b, ltcg198Exempt, sp196, sp197, ltcg198Taxable,
      dividends, deductionsList: ded, carryForward: { ...so.carryForward, hpLoss: hpCarry + pos(bfHp - bfHpUsed) },
      cgTx, hpRows, assessed, filingDate, dueDate: due, effectiveRate: totalIncome ? netTax / totalIncome : 0,
    },
  };
}

export function compareRegimes(input) {
  const oldR = compute(input, "old");
  const newR = compute(input, "new");
  const better = newR.summary.netTax <= oldR.summary.netTax ? "new" : "old";
  return { old: oldR, new: newR, better, saving: Math.abs(oldR.summary.netTax - newR.summary.netTax) };
}
