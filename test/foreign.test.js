// SBI dollar rates, the Merrill trade confirmation, and matching sold shares to vests. All figures are invented.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { monthEnds, monthBefore, rateFor, setRates, clearRates, missingMonths, fillForeign, sharesLeft, needsFill } from "../public/js/foreign.js";
import { isMerrillTrade, parseMerrillTrade } from "../public/js/importers/merrill-sale.js";
import { fromMerrillTrade, applyChanges } from "../public/js/proposals.js";
import { blankReturn } from "../public/js/store.js";
import { computeCgTxn } from "../public/js/engine/compute.js";
import { diffReturn } from "../public/js/audit.js";

beforeEach(() => { clearRates(); setRates({ "2026-04": ["2026-04-30", 90], "2026-05": ["2026-05-29", 91], "2026-07": ["2026-07-31", 92], "2026-12": ["2026-12-31", 93] }); });
const vest = (id, date, shares, fmvUsd, sharesWithheld, more) => ({ id, date, symbol: "EXMP", shares, fmvUsd, sharesWithheld, ttbr: 0, perquisiteInr: 0, ...more });
const ret = (...vests) => { const r = blankReturn("2026-27"); r.rsuVests = vests; return fillForeign(r); };
const page = ({ date = "08/11/2026", act = "Sold", qty = "30", price = "40.00", amt = "1,200.00", net = "1,199.50", settle = "08/12/2026" } = {}) => `
11/12/2026, 10:00                                        MyMerrill
       Trade Date                Action                  Quantity        Price            Amount

       ${date}                ${act}                           ${qty}       ${price}            ${amt}

        Security Description      EXAMPLE CO                                      Processing Fee
                                  SSO10000000001
                                  ORDERS MAY BE ROUTED TO A MERRILL LYNCH         Transaction Fee
                                                                                  0.50
                                  DETAILS                                         Net Amount

        Security                  EXMP                                            ${net}

        CUSIP                     000000000                                       Settlement Date
        FA Number                 0000                                            ${settle}
`;
const sell = (r, o) => { const p = fromMerrillTrade(parseMerrillTrade(page(o)), r); applyChanges(r, p.changes.filter((c) => c.t !== "note")); fillForeign(r); return p; };
const tx = (r) => r.capitalGains.transactions;

test("month ends: last card of each finished month; unusable cards and the running month are left out", () => {
  const csv = `DATE,PDF FILE,TT BUY,TT SELL,BILL BUY
2026-05-28 09:00,x,91.10,91.95,0
2026-05-30 09:00,x,0.00,0.00,91
2026-05-29 09:00,x,91.00,91.85,0
2026-06-10 09:00,x,92.00,92.85,0
2026-07-31 09:00,x,93.00,93.85,0
2026-08-03 09:00,x,94.00,94.85,0`;
  assert.deepEqual(monthEnds(csv), { "2026-05": ["2026-05-29", 91], "2026-07": ["2026-07-31", 93] }); // June's last card is 20 days early: a hole
  assert.throws(() => monthEnds("a,b\n1,2"), /layout/);
});
test("the rate is for the month before, across a year end too", () => {
  assert.equal(monthBefore("2027-01-15"), "2026-12");
  assert.deepEqual(rateFor("2027-01-15"), ["2026-12-31", 93]);
  assert.deepEqual(rateFor("2026-05-01"), ["2026-04-30", 90]);
});
test("the table that ships with the app is complete and plausible", () => {
  const { months } = JSON.parse(fs.readFileSync(new URL("../public/data/sbi-usd.json", import.meta.url)));
  assert.ok(Object.keys(months).length >= 80);
  for (const [m, [day, r]] of Object.entries(months)) { assert.ok(day.startsWith(m)); assert.ok(r > 65 && r < 130, `${m}: ${r}`); }
});
test("rates fill blanks, follow a corrected date, and never replace a typed one", () => {
  const r = ret(vest("a", "2026-05-18", 40, 25, 13), vest("b", "2026-05-18", 10, 25, 3, { ttbr: 88.5 }));
  assert.deepEqual(r.rsuVests.map((v) => v.ttbr), [90, 88.5]);
  r.rsuVests[0].date = "2026-06-02"; r.rsuVests[1].date = "2026-06-02"; fillForeign(r);
  assert.deepEqual(r.rsuVests.map((v) => v.ttbr), [91, 88.5]);
  r.rsuVests[0].date = "2026-07-02"; fillForeign(r); // June isn't in the table
  assert.equal(r.rsuVests[0].ttbr, 0);
  assert.equal(needsFill(r), false);
});
test("only finished months that are really needed are downloaded", () => {
  const r = ret(vest("a", "2026-07-02", 40, 25, 13), vest("b", "2026-05-18", 40, 25, 13));
  assert.deepEqual(missingMonths(r, "2026-08-01"), ["2026-06"]);
  assert.deepEqual(missingMonths(r, "2026-06-30"), []);
  assert.deepEqual(missingMonths(blankReturn("2026-27"), "2026-08-01"), []);
});
test("trade confirmation: US date, quantity, price and all fees", () => {
  assert.equal(isMerrillTrade(page()), true);
  const { warnings, ...t } = parseMerrillTrade(page());
  assert.deepEqual(t, { action: "sold", sold: "2026-08-11", qty: 30, price: 40, gross: 1200, fees: 0.5, symbol: "EXMP", name: "EXAMPLE CO", ref: "SSO10000000001" });
  assert.deepEqual(warnings, []);
  assert.match(parseMerrillTrade(page({ amt: "1,300.00", net: "1,299.50" })).warnings.join(), /does not come to/);
  assert.match(parseMerrillTrade(page({ settle: "11/08/2026" })).warnings.join(), /month\/day/);
});
test("a sale takes its date and cost from the earliest vest, and only the rise is gain", () => {
  const r = ret(vest("late", "2026-06-02", 50, 30, 10), vest("early", "2026-05-18", 60, 25, 20));
  sell(r);
  assert.equal(tx(r).length, 1);
  assert.deepEqual([tx(r)[0].lot, tx(r)[0].acquired, tx(r)[0].costFx, tx(r)[0].costRate, tx(r)[0].saleRate], ["early", "2026-05-18", 750, 90, 92]);
  const g = computeCgTxn(tx(r)[0]); // 1200×92 − 0.50×92 − 750×90 = 110400 − 46 − 67500
  assert.deepEqual([g.gain, g.term], [42854, "ST"]);
  assert.equal(sharesLeft(r).get("early"), 10);
});
test("one sale over two vests becomes two rows that add up", () => {
  const r = ret(vest("a", "2026-05-18", 30, 25, 10), vest("b", "2026-06-02", 50, 30, 10));
  sell(r);
  assert.deepEqual(tx(r).map((t) => [t.lot, t.qty]), [["a", 20], ["b", 10]]);
  assert.equal(tx(r).reduce((s, t) => s + t.saleFx, 0), 1200);
  assert.equal(Number(tx(r).reduce((s, t) => s + t.expensesFx, 0).toFixed(2)), 0.5);
  assert.equal(new Set(tx(r).map((t) => t.id)).size, 2);
});
test("the sale can be uploaded before the vests: the cost is filled in when they arrive", () => {
  const r = ret();
  const p = sell(r);
  assert.match(p.notes.join(), /no matching vest/);
  assert.equal(tx(r)[0].lot, undefined);
  r.rsuVests.push(vest("a", "2026-05-18", 60, 25, 20)); fillForeign(r);
  assert.deepEqual([tx(r)[0].lot, tx(r)[0].costFx], ["a", 750]);
});
test("vests after the sale, or of another company, are not used", () => {
  const r = ret(vest("after", "2026-08-12", 60, 25, 20), vest("other", "2026-05-18", 60, 25, 20, { symbol: "ELSE" }));
  sell(r);
  assert.equal(tx(r)[0].lot, undefined);
});
test("the same confirmation twice adds one sale; a purchase adds none", () => {
  const r = ret(vest("a", "2026-05-18", 60, 25, 20));
  sell(r); const again = sell(r);
  assert.equal(tx(r).length, 1);
  assert.match(again.notes.join(), /already/);
  assert.match(sell(r, { act: "Bought" }).notes.join(), /not sold/);
  assert.equal(tx(r).length, 1);
});
test("a corrected vest corrects the sale; the employer's own value is used when given", () => {
  const r = ret(vest("a", "2026-05-18", 60, 25, 20));
  sell(r);
  r.rsuVests[0].ttbr = 89; fillForeign(r);
  assert.equal(tx(r)[0].costRate, 89);
  r.rsuVests[0].perquisiteInr = 132000; fillForeign(r); // ₹2,200 a share
  assert.equal(computeCgTxn(tx(r)[0]).costUsed, 66000);
});
test("choosing other shares, or removing the vest, leaves the sale to be edited by hand", () => {
  const r = ret(vest("a", "2026-05-18", 60, 25, 20));
  sell(r);
  Object.assign(tx(r)[0], { lot: "", autoLot: false, acquired: "", costFx: 0, costRate: 0 }); fillForeign(r);
  assert.equal(tx(r)[0].lot, "");
  Object.assign(tx(r)[0], { lot: "a" }); fillForeign(r);
  r.rsuVests = []; fillForeign(r);
  assert.deepEqual([tx(r)[0].lot, tx(r)[0].costFx], [undefined, 750]);
});
test("a filled-in rate shows once in the history, without its bookkeeping", () => {
  const r = ret(), after = structuredClone(r);
  after.rsuVests.push(vest("a", "2026-05-18", 60, 25, 20)); fillForeign(after);
  const before = structuredClone(after); before.rsuVests[0].ttbr = 0; delete before.rsuVests[0].fx;
  assert.deepEqual(diffReturn(before, after).map((c) => c.field.split(".").at(-1)), ["ttbr"]);
});
test("Indian sales are left exactly as they were", () => {
  const r = ret(); tx(r).push({ id: "x", assetType: "listedEquity", acquired: "2024-01-01", sold: "2026-08-01", sale: 100, cost: 50 });
  const was = JSON.stringify(r); fillForeign(r);
  assert.equal(JSON.stringify(r), was);
});
