// What people type: amounts, impossible numbers and dates that don't fit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAmount } from "../public/js/engine/money.js";

test("amounts as people write them, and numbers that can't be right", async () => {
  for (const [typed, want] of [["₹ 12,00,000", 1200000], ["5000/-", 5000], ["Rs. 5,000/-", 5000], ["Rs 5000", 5000], ["INR 750.50", 750.5], ["1,200,000", 1200000]]) assert.equal(parseAmount(typed), want, typed);
  for (const bad of ["12 lakh", "5k", "Rs", "Rs.", "/-", "1/2", "5000/-/-", "--5"]) assert.equal(parseAmount(bad), null, bad);
  const { impossible, dateNote } = await import("../public/js/ui.js");
  assert.equal(impossible("salary.rent.months", 12), ""); assert.match(impossible("salary.rent.months", 15), /1 to 12/); assert.match(impossible("houseProperties.0.share", 150), /percentage/);
  assert.match(impossible("salary.employers.0.basic", -1), /negative/); assert.equal(impossible("salary.employers.0.basic", 900000), ""); assert.equal(impossible("houseProperties.0.share", ""), "");
  const ret = { profile: { taxYear: "2026-27" }, capitalGains: { transactions: [{ acquired: "2027-01-10", sold: "2026-09-12" }, { acquired: "2024-01-10", sold: "2026-09-12" }] } };
  assert.match(dateNote("capitalGains.transactions.0.sold", "2026-09-12", ret), /before the purchase/); assert.equal(dateNote("capitalGains.transactions.1.sold", "2026-09-12", ret), "");
  assert.equal(dateNote("taxesPaid.advance.0.date", "2027-03-31", ret), ""); assert.match(dateNote("taxesPaid.advance.0.date", "2027-04-01", ret), /self-assessment/); assert.match(dateNote("taxesPaid.selfAssessment.0.date", "2026-12-01", ret), /advance tax/);
  assert.match(dateNote("rsuVests.0.date", "2026-03-31", ret), /outside the tax year/); assert.equal(dateNote("profile.dob", "1992-08-12", ret), "");
});
