// Every number the engine uses lives here, with the provision it comes from.
// source: "act"      -> Income-tax Act, 2025 (as amended by Finance Act, 2026), text in public/data/act.json
//         "rules"    -> Income-tax Rules, 2026
//         "finance"  -> Finance Act, 2026 (Act 9 of 2026): s.3 and First Schedule Part I-B – checked against the Gazette text 17-12-2026
//         "notified" -> values notified by the Government (e.g. Cost Inflation Index): verify and edit in Settings

// Rates are whole basis points: 100 = 1%, 1250 = 12.5%. Amounts are rupees.
// The top slab has no upper limit, written null (JSON has no Infinity).
// A later year gets its own entry in RATES at the end of this file; the engine refuses a year that has none.

export const TAX_YEAR = "2026-27"; // Act s.3: 1 April 2026 – 31 March 2027

const ACT_2026_27 = {
  newRegimeSlabs: {
    cite: "act:202(1)",
    slabs: [
      [400000, 0], [800000, 500], [1200000, 1000], [1600000, 1500],
      [2000000, 2000], [2400000, 2500], [null, 3000],
    ],
  },
  standardDeduction: { new: 75000, old: 50000, cite: "act:19(1) Table Sl. 2" },
  rebate: {
    old: { incomeLimit: 500000, max: 12500, cite: "act:156(1)" },
    new: { incomeLimit: 1200000, max: 60000, marginal: true, cite: "act:156(2)" },
  },
  cg: {
    stcgEquitySTT: { rate: 2000, cite: "act:196(1)" },
    ltcgGeneral: { rate: 1250, cite: "act:197(1)" },
    ltcgIndexedRate: { rate: 2000, cutoff: "2024-07-23", cite: "act:197(3)" },
    ltcgEquitySTT: { rate: 1250, exemption: 125000, cite: "act:198(2)" },
    grandfatherDate: { acquiredBefore: "2018-02-01", cite: "act:90(7)" },
    holdingMonths: { general: 24, listedIndia: 12, cite: "act:2(101)" },
    specifiedMfDate: { acquiredOnOrAfter: "2023-04-01", cite: "act:76(2)(a)" },
    bondExemptionCap: { amount: 5000000, cite: "act:85" },
    residentialExemptionCap: { amount: 100000000, cite: "act:82(7),(8); act:86(8),(9)" },
  },
  houseProperty: {
    stdDeductionPct: { rate: 3000, cite: "act:22(1)(a)" },
    selfOccupiedInterestCap: { amount: 200000, cite: "act:22(2)(a), 22(5)" },
    selfOccupiedInterestCapOther: { amount: 30000, cite: "act:22(2)(b)" },
    maxSelfOccupied: { count: 2, cite: "act:21(7)(a)" },
    preConstructionInstalments: { count: 5, cite: "act:22(1)(c)" },
    lossSetOffCap: { amount: 200000, cite: "act:109(1)(b)" },
    carryForwardYears: { years: 8, cite: "act:110(2)" },
  },
  salary: {
    professionalTaxMax: { amount: 2500, cite: "act:19(1) Table Sl. 1" }, // the Act allows the entire amount; Constitution art. 276(2) caps the levy at ₹2,500 a year
    employerRetirementCap: { amount: 750000, cite: "act:17(1)(h)" },
    employerNpsPct: { new: 1400, old: 1000, govt: 1400, cite: "act:124(1),(2)" },
  },
  deductions: {
    s123: { cap: 150000, cite: "act:123; Schedule XV" },
    s123NpsSalaryPct: { rate: 1000, cite: "act:Schedule XV para 1(y)" },
    s124_3: { cap: 50000, cite: "act:124(3)" },
    s126: {
      selfFamily: 25000, selfFamilySenior: 50000, parents: 25000, parentsSenior: 50000,
      preventive: 5000, medicalExp: 50000, groupCap: 50000, cite: "act:126",
    },
    s127: { normal: 75000, severe: 125000, cite: "act:127" },
    s128: { normal: 40000, senior: 100000, cite: "act:128" },
    s130: { cap: 50000, cite: "act:130(2)" },   // loan sanctioned 1-4-2016 to 31-3-2017
    s131: { cap: 150000, cite: "act:131(1)" },  // loan sanctioned 1-4-2019 to 31-3-2022
    s133: { qualifyingLimitPct: 1000, cashLimit: 2000, cite: "act:133(2),(5)" },
    s134: { pctOfIncome: 1000, monthlyCap: 5000, pctCap: 2500, cite: "act:134(2)" },
    s153: { normal: 10000, senior: 50000, cite: "act:153(2)" },
    s154: { normal: 75000, severe: 125000, cite: "act:154" },
  },
  newRegimeAllowedDeductions: ["124(1)", "124(2)", "125(2)", "146"], // act:202(2)(a)(xii)
  hra: { metroPct: 5000, otherPct: 4000, rentExcessPct: 1000,
         metros: ["Mumbai", "Kolkata", "Delhi", "Chennai", "Hyderabad", "Pune", "Ahmedabad", "Bengaluru"],
         cite: "rules:279; act:Schedule III Sl. 11" },
  filing: {
    dueDate: { month: 7, day: 31, cite: "act:263(1)(c) Table Sl. 4" },
    belatedMonths: { months: 9, cite: "act:263(4)" },
    revisedMonths: { months: 12, cite: "act:263(5)" },
    updatedMonths: { months: 48, cite: "act:263(6)(a)" },
    updatedAdditionalTax: { bands: [[12, 2500], [24, 5000], [36, 6000], [48, 7000]], cite: "act:267(5)" },
    lateFee: { small: 1000, large: 5000, threshold: 500000, cite: "act:428(a)" },
    revisedLateFee: { small: 1000, large: 5000, threshold: 500000, afterMonths: 9, cite: "act:428(b)" },
  },
  interest: {
    late: { ratePerMonth: 100, cite: "act:423" },
    advanceShort: { ratePerMonth: 100, threshold: 9000, cite: "act:424" },
    advanceThreshold: { amount: 10000, cite: "act:404" },
    deferment: {
      cite: "act:425",
      instalments: [
        { date: "06-15", pct: 1500, safe: 1200, rate: 300 },
        { date: "09-15", pct: 4500, safe: 3600, rate: 300 },
        { date: "12-15", pct: 7500, safe: null, rate: 300 },
        { date: "03-15", pct: 10000, safe: null, rate: 100 },
      ],
    },
    rounding: { amountDownTo: 100, partMonthIsFull: true, cite: "rules:269" },
  },
  flatTax: { rate: 3000, cite: "act:194" },  // winnings, online games, virtual digital assets (Table Sl. 1, 4, 5)
  familyPension: { new: 25000, old: 15000, divisor: 3, cite: "act:93(1)(d)" },
  rounding: { nearest: 10, cite: "act:516" },
  propertyTds: { rate: 100, threshold: 5000000, cite: "act:393(1) Table Sl. 3(i)" },
  stampDutyGap: { minimum: 50000, pct: 1000, cite: "act:92(2)(m)(ii)(B)" },
  ftcAccountantThreshold: { amount: 100000, cite: "rules:76(16)" },
};

// Finance Act 2026, First Schedule. Not part of the three books: defaults below are the published
// rates believed unchanged for tax year 2026-27. The UI shows them as "verify" and lets you edit them.
const FINANCE_2026_27 = {
  unit: "bp",
  source: "Finance Act, 2026 – s.3(4), s.3(15), First Schedule Part I-B (checked against the Gazette text)",
  oldRegimeSlabs: {
    normal: [[250000, 0], [500000, 500], [1000000, 2000], [null, 3000]],
    senior: [[300000, 0], [500000, 500], [1000000, 2000], [null, 3000]],
    superSenior: [[500000, 0], [1000000, 2000], [null, 3000]],
  },
  surcharge: [
    [5000000, 1000], [10000000, 1500], [20000000, 2500], [50000000, 3700],
  ], // [threshold above which, rate]
  surchargeCapNewRegime: 2500,
  surchargeCapSpecialIncome: 1500, // dividends + capital gains under ss.196/197/198
  cess: 400,
};

// Cost Inflation Index, act:72(8)(a) – notified by the Central Government; verify in Settings.
export const CII_DEFAULTS = {
  "2001-02": 100, "2002-03": 105, "2003-04": 109, "2004-05": 113, "2005-06": 117,
  "2006-07": 122, "2007-08": 129, "2008-09": 137, "2009-10": 148, "2010-11": 167,
  "2011-12": 184, "2012-13": 200, "2013-14": 220, "2014-15": 240, "2015-16": 254,
  "2016-17": 264, "2017-18": 272, "2018-19": 280, "2019-20": 289, "2020-21": 301,
  "2021-22": 317, "2022-23": 331, "2023-24": 348, "2024-25": 363, "2025-26": 376,
  "2026-27": null,
};

// Rates by tax year. Add "2027-28" here, from that year's Act and Finance Act, before preparing a return for it.
export const RATES = {
  "2026-27": { act: ACT_2026_27, finance: FINANCE_2026_27 },
};
export const SUPPORTED_YEARS = Object.keys(RATES);
export function ratesFor(taxYear) {
  const r = Object.hasOwn(RATES, taxYear) ? RATES[taxYear] : null;
  if (!r) throw new Error(`This tool has no tax rates for ${taxYear || "this tax year"}. It has them for ${SUPPORTED_YEARS.join(", ")}.`);
  return r;
}
// The current year's tables, for the pages that show limits and rates.
export const ACT = RATES[TAX_YEAR].act;
export const FINANCE_DEFAULTS = RATES[TAX_YEAR].finance;

// Rates edited in Settings, in today's format. Returns saved by earlier versions hold fractions (0.04) and no `unit`.
export function normaliseFinance(saved, defaults = FINANCE_DEFAULTS) {
  if (!saved) return defaults;
  const conv = saved.unit === "bp" ? (x) => x : (x) => Math.round(x * 10000);
  const table = (t) => t.map(([upto, rate]) => [upto === Infinity ? null : upto, conv(rate)]);
  const f = { ...defaults, ...saved, unit: "bp" };
  f.oldRegimeSlabs = Object.fromEntries(Object.entries(defaults.oldRegimeSlabs).map(([k, d]) => [k, saved.oldRegimeSlabs?.[k] ? table(saved.oldRegimeSlabs[k]) : d]));
  f.surcharge = saved.surcharge ? table(saved.surcharge) : defaults.surcharge;
  for (const k of ["surchargeCapNewRegime", "surchargeCapSpecialIncome", "cess"]) f[k] = saved[k] == null ? defaults[k] : conv(saved[k]);
  return f;
}
