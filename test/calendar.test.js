// What the app shows on a given day, and which form fits. Dates are fixed, so these don't depend on when they run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { yearStatus, forFiling, deadlines, runningYear, daysBetween, addDays, daysLeft, today } from "../public/js/calendar.js";
import { returnForm } from "../public/js/form.js";
import { compareRegimes } from "../public/js/engine/compute.js";

const ret = (o = {}) => ({ profile: { residency: "ROR", dob: "1993-08-12", taxYear: "2026-27" }, salary: { employers: [{ name: "E", basic: 900000, hra: 360000, bonus: 60000, otherAllowances: 540000, professionalTax: 2500, tds: 194160 }], rent: { monthlyRent: 28000, months: 12, metro: true } },
  houseProperties: [{ id: "h", use: "self", share: 100, interest: 132000, loanForAcquisition: true, certified: true }], capitalGains: { transactions: [], broughtForward: {} }, otherSources: { savingsInterest: 8400, depositInterest: 21600 }, foreignIncome: [], foreignAssets: [], rsuVests: [],
  deductions: { s123: { epf: 108000, elss: 24000, principal: 12000 }, s126: { selfPremium: 18500 } }, taxesPaid: {}, filing: { plannedDate: "", regime: "auto" }, ...o });
const on = (day, r = ret()) => compareRegimes(forFiling(r, day));
const form = (o) => { const r = ret(o); return returnForm(r, compareRegimes(r).new.summary); };

test("stage of tax year 2026-27 on the days it changes", () => {
  const want = { "2026-03-31": "before", "2026-04-01": "during", "2027-03-31": "during", "2027-04-01": "prep", "2027-06-15": "prep", "2027-06-16": "file", "2027-07-31": "file", "2027-08-01": "late", "2027-12-31": "late", "2028-01-01": "closed" };
  for (const [day, stage] of Object.entries(want)) assert.equal(yearStatus("2026-27", day).stage, stage, day);
  assert.equal(yearStatus("2026-27", "2027-08-10", { filedOn: "2027-07-24" }).stage, "filed");
});
test("months that are over, and the tax year running on a day", () => {
  const months = (d) => yearStatus("2026-27", d).monthsDone;
  assert.deepEqual(["2026-04-30", "2026-05-01", "2026-12-20", "2027-01-01", "2027-03-31", "2027-04-01"].map(months), [0, 1, 8, 9, 11, 12]);
  assert.deepEqual(["2027-03-31", "2027-04-01", "2100-01-01"].map((d) => runningYear(d)), ["2026-27", "2027-28", "2099-00"]);
});
test("day counts cross months, leap years and year ends", () => {
  assert.equal(daysBetween("2026-12-20", "2027-03-31"), 101); assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2);
  assert.equal(addDays("2027-07-31", 30), "2027-08-30"); assert.equal(daysLeft(0), "last day today"); assert.equal(daysLeft(1), "1 day left");
  assert.match(today(), /^\d{4}-\d\d-\d\d$/);
});
test("once the due date has gone by, the late fee applies and the old regime closes by itself", () => {
  const before = on("2027-07-31"), after = on("2027-08-01");
  assert.equal(before.new.summary.payable, -24640); assert.equal(before.oldAvailable, true);
  assert.equal(after.new.summary.payable, -19640); assert.equal(after.new.summary.fee, 5000); assert.equal(after.oldAvailable, false); assert.equal(after.better, "new");
});
test("a filed return keeps its own date: no late fee appears later", () => {
  const r = ret({ filing: { regime: "auto", filedOn: "2027-07-24" } }), s = on("2027-11-05", r);
  assert.equal(s.new.summary.fee, 0); assert.equal(s.new.summary.payable, -24640); assert.equal(s.oldAvailable, true);
  assert.equal(on("2027-11-05", ret({ filing: { regime: "auto", filedOn: "2027-09-02" } })).new.summary.fee, 5000);
});
test("a planned date in the past moves to today; one in the future stays", () => {
  assert.equal(forFiling(ret({ filing: { plannedDate: "2027-06-20" } }), "2027-07-05").filing.plannedDate, "2027-07-05");
  assert.equal(forFiling(ret({ filing: { plannedDate: "2027-07-20" } }), "2027-07-05").filing.plannedDate, "2027-07-20");
  const r = ret(); assert.equal(forFiling(r, "2026-12-20"), r, "unchanged before the due date");
});
test("deadlines: soonest first, only those still ahead, and instalments only where money is due", () => {
  const t = (day, opts) => deadlines(yearStatus("2026-27", day), opts).map((e) => `${e.date} ${e.title}`);
  assert.deepEqual(t("2026-12-20"), ["2027-03-31 Tax year 2026-27 ends", "2027-06-15 Form 130 from your employer", "2027-07-31 File your return"]);
  assert.equal(t("2026-12-20", { instalments: [{ date: "2026-12-15", due: 9, name: "3rd instalment" }, { date: "2027-03-15", due: 5000, name: "last instalment" }] })[0], "2027-03-15 Advance tax, last instalment");
  assert.deepEqual(t("2027-09-20"), ["2027-12-31 Last day for a late return"]); assert.deepEqual(t("2028-01-01"), []);
  assert.deepEqual(deadlines(yearStatus("2026-27", "2027-07-25", { filedOn: "2027-07-24" })), []);
});
test("rule 164: ITR-1 for salary, interest, up to two houses and small long-term share gains", () => {
  const sale = (o) => ({ capitalGains: { transactions: [{ id: "t", description: "Fund", assetType: "equityMF", acquired: "2024-01-10", sold: "2026-09-12", sale: 220000, cost: 100000, sttPaid: true, ...o }], broughtForward: {} } });
  assert.equal(form({}).form, "ITR-1"); assert.equal(form(sale({})).form, "ITR-1", "₹1.2 lakh long-term");
  assert.equal(form(sale({ sale: 230000 })).form, "ITR-2", "₹1.3 lakh long-term"); assert.equal(form(sale({ acquired: "2026-05-10" })).form, "ITR-2", "short-term");
  assert.equal(form(sale({ acquired: "2026-05-10", sale: 90000 })).form, "ITR-2", "short-term loss"); assert.equal(form({ rsuVests: [{ id: "v", date: "2026-05-15", shares: 1, fmvUsd: 1, ttbr: 80 }] }).form, "ITR-2");
  assert.equal(form({ profile: { residency: "NR", taxYear: "2026-27" } }).form, "ITR-2"); assert.equal(form({ otherSources: { winnings: 20000 } }).form, "ITR-2");
  const h = (id) => ({ id, use: "self", share: 100 }); assert.equal(form({ houseProperties: [h("a"), h("b")] }).form, "ITR-1"); assert.equal(form({ houseProperties: [h("a"), h("b"), h("c")] }).form, "ITR-2");
  const rich = form({ salary: { employers: [{ name: "E", basic: 6000000 }], rent: {} } }); assert.equal(rich.form, "ITR-2"); assert.deepEqual(rich.why, ["your income is above ₹50 lakh"]);
});
test("a birth date needs a full year that is not in the future", async () => {
  const { dobError } = await import("../public/js/ui.js");
  assert.equal(dobError("1992-08-12"), ""); assert.equal(dobError(""), "");
  for (const half of ["0001-08-12", "0019-08-12", "0199-08-12"]) assert.match(dobError(half), /all four digits/, half);
  assert.match(dobError("2999-01-01"), /future/);
});
