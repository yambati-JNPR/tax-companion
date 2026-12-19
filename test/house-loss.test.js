// A loss on a let-out house: worked out in full, but only ₹2 lakh may reduce other income (act:109(1)(b)), and nothing in
// the new regime (act:202(2)(b)(ii)). What is shown on screen must be the part that counts. Expected tax worked by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute } from "../public/js/engine/compute.js";
import { hpNote } from "../public/js/views.js";

const ret = (house) => ({ profile: { residency: "ROR", dob: "1992-08-12", taxYear: "2026-27" }, salary: { employers: [{ name: "E", basic: 4000000 }], rent: {} }, houseProperties: house ? [{ id: "h", share: 100, loanForAcquisition: true, certified: true, ...house }] : [],
  capitalGains: { transactions: [], broughtForward: {} }, otherSources: {}, foreignIncome: [], deductions: {}, taxesPaid: {}, filing: { plannedDate: "2027-07-20" } });
const S = (house, regime) => compute(ret(house), regime).summary;
const let18 = { use: "let", annualRent: 400000, interest: 1793655 }; // 4,00,000 − 1,20,000 − 17,93,655 = −15,13,655

test("old regime: a ₹15.1 lakh loss takes only ₹2 lakh off other income; the rest is carried forward", () => {
  const s = S(let18, "old");
  assert.equal(s.hp, -1513655); assert.equal(s.hpCounted, -200000); assert.equal(s.carryForward.hpLoss, 1313655);
  assert.equal(s.totalIncome, 3750000); // 40,00,000 − 50,000 − 2,00,000
  assert.equal(s.netTax, 975000);       // (1,12,500 + 30% of 27,50,000) + 4%
  assert.equal(s.salaryIncome + s.hpCounted + s.cg + s.os, s.gti);
});
test("new regime: none of it counts and the tax is the same as with no house", () => {
  const s = S(let18, "new"), none = S(null, "new");
  assert.equal(s.hp, -1513655); assert.equal(s.hpCounted, 0); assert.equal(s.netTax, none.netTax); assert.equal(s.totalIncome, none.totalIncome); assert.equal(s.carryForward.hpLoss, 0);
});
test("a home you live in: at most ₹2 lakh of interest in the old regime, nothing in the new", () => {
  const self = { use: "self", interest: 1793655 };
  assert.equal(S(self, "old").hp, -200000); assert.equal(S(self, "old").hpCounted, -200000); assert.equal(S(self, "old").carryForward.hpLoss, 0); assert.equal(S(self, "new").hp, 0);
});
test("a small loss counts in full, and a profit is simply income", () => {
  const small = S({ use: "let", annualRent: 400000, interest: 400000 }, "old"); assert.equal(small.hp, -120000); assert.equal(small.hpCounted, -120000); assert.equal(small.carryForward.hpLoss, 0);
  for (const r of ["old", "new"]) { const p = S({ use: "let", annualRent: 400000, interest: 0 }, r); assert.equal(p.hp, 280000); assert.equal(p.hpCounted, 280000); }
});
test("the words on screen match", () => {
  assert.match(hpNote(S(let18, "old"), "old"), /₹15,13,655\. Only ₹2,00,000 .*other ₹13,13,655 is carried forward/); assert.match(hpNote(S(let18, "new"), "new"), /none of it reduces/); assert.equal(hpNote(S(null, "old"), "old"), "");
});
