// NPS transaction statement. The layout is the NPS site's; names and figures are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isNpsStatement, parseNps } from "../public/js/importers/nps.js";
import { fromNps, applyChanges } from "../public/js/proposals.js";
import { blankReturn } from "../public/js/store.js";
import { compareRegimes } from "../public/js/engine/compute.js";

const statement = ({ tier = "I", emp2 = "5,000.00", from = "April 01, 2026", extra = "", invested = "3,000.00" } = {}) => `
                         NPS TRANSACTION STATEMENT
                  ${from} to August 20, 2026
NPS Transaction Statement for
Tier ${tier} Account
   Address                            CBO Name                 EXAMPLE INDIA PVT LTD
            Changes made during the selected period
   Date        Tier Type      Transaction Type
   03-Jul-2026   Tier-1       Change in Non-Core Details
                Contribution/Redemption Details during the selected period
    Date       Particulars              Uploaded By                      Employee Employer's  Total
13-May-2026 For April, 2026             Some Bank Limited (5000000),         0.00     5,000.00    5,000.00
  21-Jun- For May, 2026                 Some Bank Limited (5000000),         0.00     ${emp2} ${emp2}
    2026
01-Jul-2026 By Voluntary Contributions  Other Bank Limited (5000001),    1,000.00         0.00    1,000.00
${extra}
                              Transaction Details
                     SOME PENSION FUND SCHEME E - TIER I
    Date          Description                     Amount (in ₹)       NAV             Units
01-Apr-2026   Opening balance                                                         4,268.2009
04-Apr-2026   Billing for Q4, 2025-2026                 (21.11)     50.3256           (0.4194)
13-May-2026   By Contribution for April,2026           5,000.00     52.1497            95.8778
21-Jun-2026   By Contribution for May,2026             2,000.00     52.1497            38.3511
01-Jul-2026   By Voluntary Contributions               1,000.00     53.8051            18.5856
20-Aug-2026   Closing Balance                                                         4,420.5960
                     SOME PENSION FUND SCHEME G - TIER I
21-Jun-2026   By Contribution for May,2026             ${invested}     28.5334           105.1400
`;
const read = (o) => parseNps(statement(o));
const withPay = (e) => { const r = blankReturn("2026-27"); r.salary.employers = [{ id: "e", name: "Example India", basic: 1200000, otherAllowances: 1800000, ...e }]; return r; };
const tax = (r) => { const c = compareRegimes(r); return { new: c.new.summary.netTax, old: c.old.summary.netTax, income: c.new.summary.totalIncome }; };
const save = (r, o, pick) => { const p = fromNps(read(o), r, "2026-27"); if (pick) p.changes.find((c) => c.path?.endsWith("npsInPay")).value = true; applyChanges(r, p.changes); return p; };

test("reads each contribution, whose it was, and a date wrapped over two lines", () => {
  const p = read();
  assert.equal(isNpsStatement(statement()), true);
  assert.deepEqual(p.rows.map((r) => [r.date, r.own, r.employer]), [["2026-05-13", 0, 5000], ["2026-06-21", 0, 5000], ["2026-07-01", 1000, 0]]);
  assert.deepEqual([p.tier, p.employer, p.from, p.to, p.warnings], [1, "EXAMPLE INDIA PVT LTD", "2026-04-01", "2026-08-20", []]);
});
test("figures that don't match the scheme tables, or rows that can't be read, are reported", () => {
  assert.match(read({ invested: "900.00" }).warnings.join(), /differ from the amounts invested/);
  assert.match(read({ extra: "15-Aug-2026 For July, 2026   Some Bank   garbled" }).warnings.join(), /1 row/);
});
test("employer's and own contributions go to their own places", () => {
  const r = withPay(); save(r);
  assert.equal(r.salary.employers[0].employerNps, 10000);
  assert.equal(r.deductions.s123.npsSelf, 1000);
});
test("added on top of pay, employer NPS changes no tax; already inside pay, it lowers tax", () => {
  const none = tax(withPay());
  const top = withPay(); save(top);
  assert.equal(tax(top).new, none.new);
  const inside = withPay(); save(inside, {}, true);
  assert.equal(tax(inside).income, none.income - 10000);
  assert.ok(tax(inside).new < none.new);
});
test("a newer statement replaces the total and keeps the answer; the same one changes nothing", () => {
  const r = withPay(); save(r, {}, true);
  assert.deepEqual(fromNps(read(), r, "2026-27").changes, []);
  save(r, { emp2: "7,000.00", invested: "5,000.00" });
  assert.deepEqual([r.salary.employers[0].employerNps, r.salary.employers[0].npsInPay], [12000, true]);
});
test("Tier II, another tax year, and a late start date are explained", () => {
  assert.match(fromNps(read({ tier: "II" }), withPay(), "2026-27").notes.join(), /Tier II/);
  const other = fromNps(read(), withPay(), "2027-28");
  assert.equal(other.changes.length, 0); assert.match(other.notes.join(), /2027-28/);
  assert.match(fromNps(read({ from: "June 01, 2026" }), withPay(), "2026-27").notes.join(), /missing/);
});
test("without basic pay the person is told that nothing can be deducted", () => {
  assert.match(fromNps(read(), withPay({ basic: 0 }), "2026-27").notes.join(), /enter your basic pay/);
});
