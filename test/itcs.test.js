// Payroll's Income Tax Computation Statement. The layout is a real payroll's; names and figures are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isItcs, parseItcs } from "../public/js/importers/itcs.js";
import { parseNps } from "../public/js/importers/nps.js";
import { fromItcs, fromNps, applyChanges } from "../public/js/proposals.js";
import { blankReturn } from "../public/js/store.js";
import { compareRegimes } from "../public/js/engine/compute.js";

const statement = ({ gross = "3,390,000.00", extra = "", year = "2026-2027", rsu = "500,000.00" } = {}) => `
                              EXAMPLE INDIA PRIVATE LIMITED
                              12 Example Road
Income Tax Computation Statement
 Employee Code         1                 Employee Name         A Person
 Employee PAN          AAAPA0000A        Gender                F              Company TAN       BLRA00000B
 Date of Joining       03-JUL-2023       Financial Year        ${year}      Month             November-2026
 Regime Type           New Regime
Heads of Income                                           Actual                Projected                  Total
Income from Salary
Basic                                                 800,000.00               400,000.00           1,200,000.00
House Rent Allowance Old                              200,000.00                     0.00             200,000.00
Additional House Rent Allowanc                        200,000.00               200,000.00             400,000.00
Nps                                                    80,000.00                40,000.00             120,000.00
Leave Travel Concession Old                            10,000.00                     0.00              10,000.00
Other Bonus                                           150,000.00                     0.00             150,000.00
Personal Pay                                          500,000.00               250,000.00             750,000.00
On Call Allowance                                      10,000.00                     0.00              10,000.00
${extra}
Perquisites                                                                                           550,000.00
 Profits in lieu of salary                                                                                  0.00
 Previous Employer Income                                                                                   0.00
Gross Salary                                        1,950,000.00               890,000.00           ${gross}
 Less Exemption U/s 10                                                                                      0.00
Net Salary                                                                                          3,390,000.00
 Tax on Employment                                                                                          0.00
 Less Deduction U/s Chapter VIII                                                                      120,000.00
 Total Tax Payable(Rounded Off)                                                                       580,000.00
 Total Tax Deducted                                                                                   400,000.00
 Balance Tax Payable for the remaining 4 months                                                       180,000.00
 Monthly tax (Balance tax/ Remaining Months)                                                           45,000.00
       Exemption U/s 10                     Amount                                  Perquisites                         Amount
                                                                                    Rsu                                                        ${rsu}
                                                                                    Car                                                         50,000.00
                                                                                    Total                                                      550,000.00
      Total                                                                  0.00
     Deduction under Chapter VIII                                                                 Declared                      Actual
     SEC124_80CCD2
      National Pension Scheme                                                                         0.00                  120,000.00
`;
const read = (o) => parseItcs(statement(o));
const apply = (r, o) => { const p = fromItcs(read(o), r, "2026-27"); applyChanges(r, p.changes); return p; };

test("every pay line lands in a box and the total matches the statement", () => {
  assert.equal(isItcs(statement()), true);
  const p = read();
  assert.deepEqual(p.pay, { basic: 1200000, da: 0, hra: 600000, lta: 10000, bonus: 150000, otherAllowances: 760000, perquisites: 50000, rsuPerquisite: 500000, esppPerquisite: 0, employerNps: 120000, leaveEncashment: 0, profitsInLieu: 0 });
  assert.deepEqual([p.employer, p.tan, p.taxYear, p.month, p.tds, p.tdsSoFar, p.nps, p.warnings], ["EXAMPLE INDIA PRIVATE LIMITED", "BLRA00000B", "2026-27", "November 2026", 580000, 400000, 120000, []]);
});
test("a total that doesn't match, or perquisites that can't be split, is reported", () => {
  assert.match(read({ gross: "3,400,000.00" }).warnings.join(), /gross salary is ₹34,00,000/);
  const p = read({ rsu: "400,000.00" });
  assert.match(p.warnings.join(), /could not be split/);
  assert.equal(p.pay.perquisites, 550000);
});
test("an unknown pay line counts as an allowance instead of disappearing", () => {
  const p = read({ extra: "Moon Allowance                                         20,000.00                     0.00              20,000.00", gross: "3,410,000.00" });
  assert.equal(p.pay.otherAllowances, 780000);
  assert.deepEqual(p.warnings, []);
});
test("the app's salary is the statement's gross less the standard deduction", () => {
  const r = blankReturn("2026-27"); apply(r);
  const s = compareRegimes(r).new.summary;
  assert.equal(s.salaryIncome, 3390000 - 75000);
  assert.equal(s.totalIncome, 3390000 - 75000 - 120000);
});
test("it corrects a half-read employer instead of adding a second one, and repeats change nothing", () => {
  const r = blankReturn("2026-27");
  r.salary.employers = [{ id: "e", name: "", basic: 1200000, otherAllowances: 750000, perquisites: 550000, tds: 400000, npsInPay: true, employerNps: 80000 }];
  apply(r);
  const e = r.salary.employers;
  assert.equal(e.length, 1);
  assert.deepEqual([e[0].name, e[0].hra, e[0].perquisites, e[0].rsuPerquisite, e[0].employerNps, e[0].npsInPay, e[0].tds], ["EXAMPLE INDIA PRIVATE LIMITED", 600000, 50000, 500000, 120000, false, 580000]);
  assert.deepEqual(fromItcs(read(), r, "2026-27").changes, []);
});
test("another employer's entry is kept, with a warning about counting pay twice", () => {
  const r = blankReturn("2026-27"); r.salary.employers = [{ id: "e", name: "Other Co", basic: 1 }];
  assert.match(apply(r).notes.join(), /counts twice/);
  assert.equal(r.salary.employers.length, 2);
});
test("a difference from the vest letters is explained; another year is refused", () => {
  const r = blankReturn("2026-27"); r.rsuVests = [{ id: "v", date: "2026-05-18", shares: 100, fmvUsd: 50, ttbr: 95 }];
  assert.match(apply(r).notes.join(), /₹5,00,000; your vest letters and SBI's rates give ₹4,75,000.*₹100\.00 a dollar/);
  const p = fromItcs(read({ year: "2025-2026" }), blankReturn("2026-27"), "2026-27");
  assert.equal(p.changes.length, 0); assert.match(p.notes.join(), /2025-26/);
});
test("an NPS statement to date doesn't lower payroll's full-year figure", () => {
  const r = blankReturn("2026-27"); apply(r);
  const nps = parseNps(`NPS TRANSACTION STATEMENT\nApril 01, 2026 to December 20, 2026\nContribution/Redemption Details during the selected period\n13-May-2026 For April, 2026    Bank     0.00   10,000.00   10,000.00\n`);
  const p = fromNps(nps, r, "2026-27"); applyChanges(r, p.changes);
  assert.equal(r.salary.employers[0].employerNps, 120000);
  assert.match(p.notes.join(), /isn't ticked/);
});
