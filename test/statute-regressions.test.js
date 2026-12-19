// Regression cases from the tax review. Expected figures are worked by hand from the cited provision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, compareRegimes, round10 } from "../public/js/engine/compute.js";
import { FINANCE_DEFAULTS } from "../public/js/engine/rates.js";
import { mergeRows } from "../public/js/sheets.js";
import { combineRent } from "../public/js/importers/rent.js";

const base = (o = {}) => ({ profile: { residency: "ROR", dob: "1990-05-01", taxYear: "2026-27" }, salary: { employers: [], rent: {} }, houseProperties: [],
  capitalGains: { transactions: [], broughtForward: {} }, otherSources: {}, foreignIncome: [], deductions: {}, taxesPaid: {}, filing: { plannedDate: "2027-07-20" }, settings: {}, ...o });
const sal = (basic) => ({ employers: [{ name: "E", basic }], rent: {} });
const cg = (...transactions) => ({ transactions, broughtForward: {} });
const stcg = (gain) => ({ id: 1, assetType: "listedEquity", acquired: "2026-05-01", sold: "2026-10-01", sale: gain, cost: 0 });
const net = (i, r) => Math.round(compute(i, r).summary.netTax);

test("confirmed Finance Act rates survive a save and reload (JSON turns Infinity into null)", () => {
  const i = base({ salary: sal(2050000) });
  const before = net(i, "old");
  i.settings.finance = structuredClone(FINANCE_DEFAULTS);
  assert.equal(before, 429000); // 4,12,500 + 4%
  assert.equal(net(JSON.parse(JSON.stringify(i)), "old"), before);
});
test("s.156(3): new-regime rebate never exceeds tax at s.202(1) rates", () => {
  // 7L salary income (slab tax 15,000) + 3L STCG (60,000): rebate 15,000, tax 60,000 + 4%
  assert.equal(net(base({ salary: sal(775000), capitalGains: cg(stcg(300000)) }), "new"), 62400);
  // 12.1L total: 92,000 − 10,000 = 82,000, capped at slab tax 30,000 → 62,000 + 4%
  assert.equal(net(base({ salary: sal(975000), capitalGains: cg(stcg(310000)) }), "new"), 64480);
});
test("s.403(3): resident senior citizen pays no advance tax, so no s.424/425 interest", () => {
  const s = compute(base({ profile: { residency: "ROR", dob: "1960-01-01", taxYear: "2026-27" }, otherSources: { depositInterest: 2000000 } }), "new").summary;
  assert.equal(s.i424 + s.i425, 0);
});
test("s.133(2): the 10% limit applies to the donation, before the 50% rate", () => {
  const s = compute(base({ salary: sal(1050000), deductions: { s133: { halfLimited: 200000 } } }), "old").summary;
  assert.equal(s.deductions, 50000);
});
test("s.194(1) Sl. 4: only cost of acquisition is deductible for virtual digital assets", () => {
  const s = compute(base({ capitalGains: cg({ id: 1, assetType: "vda", acquired: "2025-05-01", sold: "2026-10-01", sale: 1000000, cost: 400000, expenses: 100000, improvement: 50000 }) }), "new").summary;
  assert.equal(s.buckets.vda, 600000);
});
test("s.5(2): foreign income of a non-resident is outside total income", () => {
  assert.equal(net(base({ profile: { residency: "NR", dob: "1990-05-01", taxYear: "2026-27" }, foreignIncome: [{ type: "interest", grossInr: 2000000 }] }), "new"), 0);
});
test("s.202(4)(b): a belated return cannot use the old regime", () => {
  const i = base({ salary: sal(2000000), houseProperties: [{ use: "self", interest: 200000 }], deductions: { s123: { ppf: 150000, npsSelf: 50000 }, s129: 400000 } });
  assert.equal(compareRegimes(i).better, "old");
  i.filing.plannedDate = "2027-10-15";
  assert.equal(compareRegimes(i).better, "new");
});
test("surcharge marginal relief when the income is all special-rate", () => {
  const s = compute(base({ capitalGains: cg({ id: 1, assetType: "property", acquired: "2024-08-01", sold: "2026-10-01", sale: 5050000, cost: 0 }) }), "new").summary;
  assert.equal(Math.round(s.taxBefore + s.surcharge), 625000); // 5,75,000 at ₹50L + 50,000
});
test("s.516: refunds round the same way as tax due", () => { assert.equal(round10(-15), -20); assert.equal(round10(15), 20); assert.equal(round10(14.99), 10); });
test("identical lots in one file are all kept; re-importing the file adds nothing", () => {
  const row = { description: "INFY", acquired: "2026-05-01", sold: "2026-10-01", sale: 150000, cost: 100000 };
  const a = mergeRows("capitalGains", [], { rows: [row, { ...row }, { ...row }] });
  assert.equal(a.added, 3);
  assert.equal(mergeRows("capitalGains", a.list, { rows: [row, { ...row }, { ...row }] }).added, 0);
});
test("the same rent receipt uploaded twice does not raise the rent", () => {
  const q = (from, to) => ({ amount: 90000, months: 3, from, to });
  assert.deepEqual(combineRent([q("2026-04", "2026-06"), q("2026-07", "2026-09"), q("2026-07", "2026-09")]), { total: 180000, months: 6, monthly: 30000 });
});
