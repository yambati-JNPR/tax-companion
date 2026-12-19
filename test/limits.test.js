// Cases the first suite left out: seniors, non-residents, crypto, donations, exemption limits, foreign tax credit,
// surcharge bands, late returns, interest on late gains, exact arithmetic. Expected figures are worked by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, compareRegimes, regimeInUse, ageCategory, inScope } from "../public/js/engine/compute.js";
import { scaled, mulDiv, parseAmount, round10P, percentOf } from "../public/js/engine/money.js";
import { normaliseFinance, FINANCE_DEFAULTS } from "../public/js/engine/rates.js";

const base = (o = {}) => ({ profile: { residency: "ROR", dob: "1990-05-01", taxYear: "2026-27" }, salary: { employers: [], rent: {} }, houseProperties: [],
  capitalGains: { transactions: [], broughtForward: {} }, otherSources: {}, foreignIncome: [], deductions: {}, taxesPaid: {}, filing: { plannedDate: "2027-07-20" }, settings: {}, ...o });
const who = (dob, residency = "ROR") => ({ profile: { residency, dob, taxYear: "2026-27" } });
const sal = (basic, more = {}) => ({ employers: [{ name: "E", basic, ...more }], rent: {} });
const cg = (...transactions) => ({ transactions, broughtForward: {} });
const gold = (gain, sold = "2026-10-01") => ({ id: "g" + gain + sold, description: "Gold", assetType: "gold", acquired: "2020-05-01", sold, sale: gain, cost: 0 });
const S = (i, r) => compute(i, r).summary;

test("senior: s.153 deduction ₹50,000, old-regime slabs from ₹3L, rebate s.156(1)", () => {
  const s = S(base({ ...who("1960-01-01"), otherSources: { depositInterest: 500000 } }), "old");
  assert.equal(s.totalIncome, 450000); assert.equal(s.taxBefore, 7500); assert.equal(s.netTax, 0);
});
test("80 and over: nothing up to ₹5L in the old regime", () => {
  // 12,00,000 − 50,000 = 11,50,000 → 1,00,000 + 45,000 = 1,45,000 + 4%
  assert.equal(S(base({ ...who("1940-01-01"), otherSources: { depositInterest: 1200000 } }), "old").netTax, 150800);
});
test("age is reached on the day before the birthday (CBDT Circular 28/2016)", () => {
  assert.equal(ageCategory({ dob: "1967-04-01" }), "senior"); assert.equal(ageCategory({ dob: "1967-04-02" }), "normal");
  assert.equal(ageCategory({ dob: "1947-04-01" }), "superSenior"); assert.equal(ageCategory({ dob: "1947-04-02" }), "senior");
});
test("non-resident: no rebate, no senior slabs; foreign income and gains only if received in India (s.5)", () => {
  assert.equal(S(base({ ...who("1950-01-01", "NR"), otherSources: { depositInterest: 700000 } }), "new").netTax, 15600);
  const shares = { id: "f", assetType: "foreignShares", foreign: true, acquired: "2020-05-01", sold: "2026-10-01", sale: 1000000, cost: 0 };
  for (const r of ["NR", "RNOR"]) {
    const i = base({ ...who("1990-01-01", r), capitalGains: cg({ ...shares }), foreignIncome: [{ type: "dividend", grossInr: 500000 }] });
    const res = compute(i, "new");
    assert.equal(res.summary.totalIncome, 0, r); assert.match(res.warnings[0].msg, /^Not taxed here: 2 foreign items/);
    i.capitalGains.transactions[0].receivedInIndia = true;
    assert.equal(S(i, "new").totalIncome, 1000000, r);
  }
  assert.equal(S(base({ capitalGains: cg(shares), foreignIncome: [{ type: "dividend", grossInr: 500000 }] }), "new").totalIncome, 1500000);
});
test("crypto: 30%, a loss on one coin doesn't reduce another, no basic exemption, no s.86 exemption", () => {
  const t = (id, sale, cost) => ({ id, assetType: "vda", acquired: "2023-05-01", sold: "2026-10-01", sale, cost, exemption: { section: "86", amount: 100000 } });
  const r = compute(base({ capitalGains: cg(t(1, 1000000, 400000), t(2, 100000, 300000)) }), "new");
  assert.equal(r.summary.netTax, 187200); // 6,00,000 × 30% + 4%
  assert.ok(r.warnings.some((w) => /₹200000 on virtual digital assets/.test(w.msg)));
});
test("donations: both kinds share one 10% limit; the 100% kind is counted first", () => {
  // limit 1,00,000: 60,000 in full, then 40,000 at half = 80,000; plus 10,000 + 5,000 with no limit
  assert.equal(S(base({ salary: sal(1050000), deductions: { s133: { full: 10000, half: 10000, fullLimited: 60000, halfLimited: 100000 } } }), "old").deductions, 95000);
});
test("exemption limits are for the year, over all sales; ss.82 and 85 only for property", () => {
  const p = (id, sale, section, amount, assetType = "property") => ({ id, assetType, acquired: "2010-01-01", sold: "2026-10-01", sale, cost: 0, exemption: { section, amount } });
  const ex = (...t) => S(base({ capitalGains: cg(...t) }), "new").cgTx.map((x) => x.exemption);
  assert.deepEqual(ex(p(1, 8000000, "85", 4000000), p(2, 8000000, "85", 4000000)), [4000000, 1000000]);
  assert.deepEqual(ex(p(1, 200000000, "82", 150000000)), [100000000]);
  assert.deepEqual(ex(p(1, 120000000, "86", 80000000, "gold"), p(2, 60000000, "86", 60000000, "gold")), [80000000, 20000000]);
  assert.deepEqual(ex(p(1, 900000, "85", 900000, "gold"), p(2, 900000, "82", 900000, "unlistedShares")), [0, 0]);
});
test("foreign tax credit: the lower of Indian tax at the average rate and the foreign tax, capped at the treaty rate", () => {
  // 24L + 1L dividend: 3,00,000 + 30,000 = 3,30,000 + 4% = 3,43,200 = 13.728% of 25L
  const i = (dtaaRate) => base({ salary: sal(2475000), foreignIncome: [{ type: "dividend", date: "2026-05-01", grossInr: 100000, foreignTaxInr: 25000, dtaaRate }] });
  assert.equal(S(i(25), "new").ftc, 13728); assert.equal(S(i(25), "new").netTax, 329472);
  assert.equal(S(i(10), "new").ftc, 10000);
  const t = { id: "f", assetType: "foreignShares", foreign: true, acquired: "2020-05-01", sold: "2026-10-01", sale: 200000, cost: 100000, foreignTaxInr: 50000 };
  assert.equal(S(base({ salary: sal(2475000), capitalGains: cg(t) }), "new").ftc, 13000); // 12.5% + 4% cess on 1,00,000
});
test("surcharge bands: 15% above ₹1 crore, 25% cap in the new regime, 37% in the old, 15% on gains", () => {
  assert.equal(S(base({ salary: sal(15075000) }), "new").netTax, 4879680);  // 40,80,000 + 15% + 4%
  assert.equal(S(base({ salary: sal(60075000) }), "new").netTax, 22854000); // 1,75,80,000 + 25% + 4%
  assert.equal(S(base({ salary: sal(60050000) }), "old").netTax, 25379250); // 1,78,12,500 + 37% + 4%
  assert.equal(S(base({ salary: sal(1075000), capitalGains: cg(gold(30000000)) }), "new").netTax, 4532840); // 40,000 + 37,50,000, all at 15%
});
test("the 25% surcharge test leaves out the whole of the s.198 gain, not only its taxed part", () => {
  const eq = { id: 1, assetType: "listedEquity", acquired: "2024-05-01", sold: "2026-10-01", sale: 200000, cost: 0 };
  const s = S(base({ salary: sal(19995000 + 75000), capitalGains: cg(eq) }), "new");
  assert.equal(s.totalIncome, 20195000); assert.equal(s.surcharge, 838181.25); assert.equal(s.netTax, 6683098.5);
});
test("a gain late in the year is excused from s.425 interest only if its tax is paid by 31 March", () => {
  const i = (advance) => base({ salary: sal(2000000, { tds: 200000 }), capitalGains: cg(gold(5000000, "2027-03-20")), taxesPaid: { advance } });
  const none = S(i([]), "new");
  assert.equal(none.assessed, 726640); assert.equal(none.i425, 3267 + 9807 + 16347 + 7266);
  assert.equal(S(i([{ date: "2027-03-28", amount: 726640 }]), "new").i425, 0);
  assert.equal(S(i([{ date: "2027-04-10", amount: 726640 }]), "new").i425, none.i425, "paid after 31 March is too late");
});
test("self-occupied loans: ₹30,000 for a loan without the certificate, ₹2L for all together", () => {
  const hp = (...h) => S(base({ salary: sal(3000000), houseProperties: h.map(([interest, ok]) => ({ use: "self", interest, loanForAcquisition: ok })) }), "old").hp;
  assert.equal(hp([200000, true], [10000, false]), -200000);
  assert.equal(hp([150000, true], [40000, false]), -180000);
  assert.equal(hp([100000, false]), -30000);
});
test("sales outside the tax year are left out and named; undated ones are counted with a warning", () => {
  const i = base({ capitalGains: cg({ ...gold(600000, "2025-10-01"), description: "Old coin" }, { ...gold(100000), sold: "" }) });
  const r = compute(i, "new");
  assert.equal(r.summary.cg, 100000);
  assert.ok(r.warnings.some((w) => /Left out of the tax: 1 sale .*Old coin/.test(w.msg))); assert.ok(r.warnings.some((w) => /no sale date/.test(w.msg)));
  assert.equal(inScope(i).outOfYear.length, 1);
});
test("gratuity and leave encashment exemption counts in both regimes (s.19(1) Table Sl. 3-14)", () => {
  const i = base({ salary: sal(2000000, { exemptRetirement: 500000 }) });
  assert.equal(S(i, "new").salaryIncome, 1425000); assert.equal(S(i, "old").salaryIncome, 1450000);
});
test("late return: a chosen old regime is not used, and the saving is never negative", () => {
  const i = base({ salary: sal(2000000), houseProperties: [{ use: "self", interest: 200000 }], deductions: { s123: { ppf: 150000, npsSelf: 50000 }, s129: 400000 }, filing: { regime: "old", plannedDate: "2027-07-31" } });
  assert.equal(regimeInUse(i), "old");
  i.filing.plannedDate = "2027-08-01";
  const c = compareRegimes(i);
  assert.equal(regimeInUse(i, c), "new"); assert.equal(c.saving, 0); assert.ok(c.old.warnings.some((w) => /old regime is not available/.test(w.msg)));
});
test("a year without rates is refused", () => { const i = base(); i.profile.taxYear = "2027-28"; assert.throws(() => compute(i, "new"), /no tax rates for 2027-28/); });
test("an amount that can't be read is reported, not silently 0", () => {
  const r = compute(base({ otherSources: { depositInterest: "12 lakh", savingsInterest: "₹1,20,000" } }), "new");
  assert.equal(r.summary.os, 120000); assert.match(r.warnings[0].msg, /"12 lakh" could not be read/);
});
test("rates saved by earlier versions (fractions, no unit) read the same as today's", () => {
  const old = { oldRegimeSlabs: { normal: [[250000, 0], [500000, 0.05], [1000000, 0.2], [null, 0.3]], senior: [[300000, 0], [500000, 0.05], [1000000, 0.2], [null, 0.3]], superSenior: [[500000, 0], [1000000, 0.2], [null, 0.3]] },
    surcharge: [[5000000, 0.1], [10000000, 0.15], [20000000, 0.25], [50000000, 0.37]], surchargeCapNewRegime: 0.25, surchargeCapSpecialIncome: 0.15, cess: 0.04 };
  const { source, ...want } = FINANCE_DEFAULTS, { source: _s, ...got } = normaliseFinance(old);
  assert.deepEqual(got, want);
});
test("exact arithmetic", () => {
  assert.equal(scaled(1.005, 2), 101); assert.equal(scaled("1,23,456.785", 2), 12345679); assert.equal(scaled(-0.1, 2), -10);
  assert.equal(mulDiv(9007199254740991, 3700, 10000), 3332663724254167); assert.equal(mulDiv(-5, 1, 2), -3); assert.equal(percentOf(10000, 33.3333), 3333);
  assert.equal(parseAmount("12 lakh"), null); assert.equal(parseAmount("12,00,000"), 1200000); assert.equal(parseAmount(""), 0); assert.equal(parseAmount(NaN), null);
  assert.equal(round10P(1499), 1000); assert.equal(round10P(1500), 2000); assert.equal(round10P(-1500), -2000);
  // twenty thousand sums of three paise amounts: total income is exactly what whole-number arithmetic gives
  let x = 11; const rnd = () => (x = (x * 48271) % 2147483647) % 10000000;
  for (let i = 0; i < 20000; i++) {
    const a = rnd(), b = rnd(), c = rnd(), r = Math.floor((a + b + c) / 100);
    assert.equal(S(base({ otherSources: { savingsInterest: a / 100, depositInterest: b / 100, otherInterest: c / 100 } }), "new").totalIncome, Math.floor((r + 5) / 10) * 10);
  }
});
test("labels show whole rates", () => {
  const l = compute(base({ salary: sal(1000000, { employerNps: 100000 }) }), "new").lines.find((x) => /124\(1\)/.test(x.label));
  assert.match(l.label, /max 14% of/);
});
