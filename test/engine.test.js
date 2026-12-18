// Hand-worked cases. Each expected figure is computed by hand from the cited provision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, compareRegimes, classifyCg, computeCgTxn, monthsPartFull, slabTax, round10 } from "../public/js/engine/compute.js";
import { ACT } from "../public/js/engine/rates.js";

const base = (over = {}) => ({
  profile: { residency: "ROR", dob: "1990-05-01", taxYear: "2026-27" },
  salary: { employers: [], rent: {} }, houseProperties: [], capitalGains: { transactions: [], broughtForward: {} },
  otherSources: {}, foreignIncome: [], deductions: {}, taxesPaid: {}, filing: { plannedDate: "2027-07-20" }, settings: {},
  ...over,
});
const emp = (o) => ({ name: "Employer", basic: 0, ...o });

test("s.202 slabs", () => {
  assert.equal(slabTax(1200000, ACT.newRegimeSlabs.slabs), 60000);
  assert.equal(slabTax(2400000, ACT.newRegimeSlabs.slabs), 300000);
});

test("new regime: ₹12.75L salary → ₹12L total income, full rebate s.156(2)(a)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 1275000 })] } }), "new");
  assert.equal(r.summary.totalIncome, 1200000);
  assert.equal(r.summary.rebate, 60000);
  assert.equal(r.summary.netTax, 0);
});

test("new regime: marginal relief on rebate just above ₹12L, s.156(2)(b)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 1285000 })] } }), "new");
  assert.equal(r.summary.totalIncome, 1210000);
  assert.equal(Math.round(r.summary.taxAfterRebate ?? r.summary.taxBefore - r.summary.rebate), 10000);
  assert.equal(Math.round(r.summary.netTax), 10400); // 10,000 + 4% cess
});

test("new regime: ₹13L total income – no rebate (tax exceeds excess)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 1375000 })] } }), "new");
  assert.equal(r.summary.rebate, 0);
  assert.equal(Math.round(r.summary.netTax), 78000);
});

test("old regime: std deduction ₹50k, s.123 ₹1.5L, slabs, cess", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 1050000 })] }, deductions: { s123: { ppf: 200000 } } }), "old");
  assert.equal(r.summary.totalIncome, 850000);
  assert.equal(Math.round(r.summary.netTax), 85800);
});

test("HRA least-of three limits, rules:279", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 600000, hra: 300000 })], rent: { monthlyRent: 25000, months: 12, metro: true } } }), "old");
  const hra = r.lines.find((l) => l.label.startsWith("HRA exempt"));
  assert.equal(hra.amount, -240000);
});

test("let-out loss: ₹2L set-off cap, rest carried forward (ss.22, 109, 110)", () => {
  const r = compute(base({
    salary: { employers: [emp({ basic: 2000000 })] },
    houseProperties: [{ name: "Flat", use: "let", annualRent: 480000, municipalTax: 20000, interest: 600000 }],
  }), "old");
  assert.equal(Math.round(r.summary.hp), -278000);
  assert.equal(Math.round(r.summary.carryForward.hpLoss), 78000);
  assert.equal(r.summary.gti, 2000000 - 50000 - 200000);
});

test("new regime: self-occupied interest disallowed, s.202(2)(a)(v)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 2000000 })] }, houseProperties: [{ name: "Home", use: "self", interest: 300000 }] }), "new");
  assert.equal(r.summary.hp, 0);
  const o = compute(base({ salary: { employers: [emp({ basic: 2000000 })] }, houseProperties: [{ name: "Home", use: "self", interest: 300000 }] }), "old");
  assert.equal(o.summary.hp, -200000); // capped at ₹2L, s.22(2)
});

test("pre-construction interest: 1/5 each year, s.22(1)(c)", () => {
  const o = compute(base({ salary: { employers: [emp({ basic: 3000000 })] }, houseProperties: [{ name: "Home", use: "self", interest: 100000, preConstructionInterest: 250000, preConstructionYearIndex: 1 }] }), "old");
  assert.equal(o.summary.hp, -150000);
});

test("holding period: listed equity 12 months, foreign shares 24 months (s.2(101))", () => {
  assert.equal(classifyCg({ assetType: "listedEquity", acquired: "2025-04-10", sold: "2026-04-10" }).term, "ST");
  assert.equal(classifyCg({ assetType: "listedEquity", acquired: "2025-04-10", sold: "2026-04-11" }).term, "LT");
  assert.equal(classifyCg({ assetType: "foreignShares", foreign: true, acquired: "2025-01-10", sold: "2026-09-10" }).term, "ST");
  assert.equal(classifyCg({ assetType: "foreignShares", foreign: true, acquired: "2024-01-10", sold: "2026-09-10" }).term, "LT");
  assert.equal(classifyCg({ assetType: "debtMF", acquired: "2023-05-01", sold: "2026-09-10" }).term, "ST"); // s.76
});

test("capital gains rates: 20% STCG s.196, 12.5% LTCG above ₹1.25L s.198, slab for foreign STCG", () => {
  const r = compute(base({
    salary: { employers: [emp({ basic: 2075000 })] },
    capitalGains: { transactions: [
      { id: 1, assetType: "listedEquity", acquired: "2026-05-01", sold: "2026-10-01", sale: 300000, cost: 200000 },
      { id: 2, assetType: "listedEquity", acquired: "2024-05-01", sold: "2026-10-01", sale: 800000, cost: 500000 },
      { id: 3, assetType: "foreignShares", foreign: true, acquired: "2025-06-01", sold: "2026-10-01", sale: 500000, cost: 300000 },
    ], broughtForward: {} },
  }), "new");
  const t196 = r.lines.find((l) => l.cite === "act:196(1)");
  assert.equal(t196.amount, 20000);
  const t198 = r.lines.find((l) => l.cite === "act:198(2)");
  assert.equal(t198.amount, 21875); // (3,00,000 − 1,25,000) × 12.5%
  assert.equal(r.summary.normalIncome, 2000000 + 200000); // foreign STCG at slab
});

test("losses: LT loss only against LT gains; ST loss against any gain (s.108(2))", () => {
  const r = compute(base({
    salary: { employers: [emp({ basic: 1500000 })] },
    capitalGains: { transactions: [
      { id: 1, assetType: "listedEquity", acquired: "2026-05-01", sold: "2026-10-01", sale: 100000, cost: 200000 }, // STCL 1L
      { id: 2, assetType: "listedEquity", acquired: "2020-05-01", sold: "2026-10-01", sale: 450000, cost: 200000 }, // LTCG 2.5L
    ], broughtForward: {} },
  }), "new");
  assert.equal(r.summary.buckets.ltcg198, 150000);
});

test("surcharge 10% with marginal relief just above ₹50L (new regime)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 5085000 })] } }), "new");
  assert.equal(r.summary.totalIncome, 5010000);
  assert.equal(Math.round(r.summary.surcharge), 7000);
  const r2 = compute(base({ salary: { employers: [emp({ basic: 6075000 })] } }), "new");
  assert.equal(Math.round(r2.summary.surcharge), 138000);
});

test("interest s.423: part of a month counts as a month (rules:269)", () => {
  assert.equal(monthsPartFull("2027-08-01", "2027-10-15"), 3);
  assert.equal(monthsPartFull("2027-08-01", "2027-08-01"), 1);
  const r = compute(base({ salary: { employers: [emp({ basic: 3075000, tds: 400000 })] }, filing: { plannedDate: "2027-10-15" } }), "new");
  // tax on ₹30L: 3,00,000 + 6L×30% = 4,80,000 + cess 19,200 = 4,99,200; unpaid 99,200 → 99,200 ×1%×3
  assert.equal(Math.round(r.summary.netTax), 499200);
  assert.equal(Math.round(r.summary.i423), 2976);
  assert.equal(r.summary.fee, 5000);
});

test("stamp duty value gap taxed under s.92(2)(m)(ii)(B)", () => {
  const r = compute(base({ salary: { employers: [emp({ basic: 1000000 })] },
    houseProperties: [{ name: "Flat", use: "self", purchase: { date: "2026-06-01", consideration: 10000000, stampDutyValue: 11500000 } }] }), "new");
  assert.ok(r.lines.some((l) => l.cite === ACT.stampDutyGap.cite && l.amount === 1500000));
  const r2 = compute(base({ salary: { employers: [emp({ basic: 1000000 })] },
    houseProperties: [{ name: "Flat", use: "self", purchase: { date: "2026-06-01", consideration: 10000000, stampDutyValue: 10900000 } }] }), "new");
  assert.ok(!r2.lines.some((l) => l.cite === ACT.stampDutyGap.cite)); // within 10%
});

test("compareRegimes picks the lower tax", () => {
  const c = compareRegimes(base({ salary: { employers: [emp({ basic: 1500000 })] } }));
  assert.equal(c.better, "new");
  assert.equal(round10(14), 10);
});

test("gold/silver FoF (otherMF): 24-month rule, slab-rate short-term gain", () => {
  const t = { assetType: "otherMF", acquired: "2026-01-07", sold: "2026-08-12", sale: 224990.01, cost: 199990.02, sttPaid: false };
  const r = computeCgTxn(t, { resident: true, cii: {} });
  assert.equal(r.term, "ST");
  assert.equal(r.category, "stcgSlab");
  const t2 = { ...t, acquired: "2024-08-11" }; // > 24 months
  assert.equal(computeCgTxn(t2, { resident: true, cii: {} }).category, "ltcg197");
});

test("foreign RSU shares sold within 24 months: slab rate, INR gain from rule 206 rates", () => {
  const t = { assetType: "foreignShares", foreign: true, sttPaid: false, acquired: "2026-07-20", sold: "2026-10-06",
    saleFx: 5325, saleRate: 95.42, expenses: 10, cost: Math.round(75 * 44.56 * 93.95) };
  const r = computeCgTxn(t, { resident: true, cii: {} });
  assert.equal(r.category, "stcgSlab");
  assert.equal(Math.round(r.gain), Math.round(5325 * 95.42 - 10 - 313981));
});

test("s.126(8)(b): lump-sum multi-year premium for senior parents – 1/3 a year, capped at ₹50,000 (old regime)", () => {
  const base = { profile: { taxYear: "2026-27", residency: "ROR", dob: "1992-01-11" }, salary: { employers: [{ basic: 3000000 }] },
    deductions: { s126: { parentsPremium: 350000, parentsPremiumYears: 3, parentsSenior: true } } };
  const old = compute(base, "old", {});
  assert.equal(old.summary.deductionsList.find((d) => d.code === "126").amount, 50000);
  const small = structuredClone(base); small.deductions.s126.parentsPremium = 120000;
  assert.equal(compute(small, "old", {}).summary.deductionsList.find((d) => d.code === "126").amount, 40000);
});
