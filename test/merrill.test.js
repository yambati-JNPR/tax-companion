// Merrill's "Restricted Unit Vest" letter. The layout is Merrill's; the name, dates and figures are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromPdfText, mergeRows } from "../public/js/sheets.js";
import { isMerrillBalance } from "../public/js/importers/merrill.js";
import { fromFound } from "../public/js/proposals.js";
import { blankReturn } from "../public/js/store.js";

const letter = ({ date = "05/18/2026", units = "40.0000", price = "25.500000", value = "1,020.00", held = "13", net = "27" } = {}) => `
A Person                                                          EXMP Stock Plan
                                                                  Restricted Unit Vest
Award Info
Grant Date:             Grant Code:           Symbol:              Units Granted: DEU's Accumulated:
05/18/2024              RSU                   EXMP                              120                  0.0000

Vest Detail
Vest Date:                       Grant Price:
${date}                          $0.000000
                               Fair Mkt Price:            Units Vested:
                                  $${price} X                 ${units} = $${value} (Fair Mkt Value)

Tax Detail Tax Code: IND
                                           Taxable Compensation: $${value}
Proceeds
                  40          Total Whole Units Vested                       0.0000    Fractional Units
${held ? `                  - ${held}        Units Withheld for Taxes                 X $${price}    Fair Mkt Price\n` : ""}                  ${net}          Net Units                                       $0.00    Net Cash Proceeds
All dates are in a MM/DD/YYYY format.
`;
const read = (t, keys) => fromPdfText(t, keys).rsuVests;
const bare = ({ _src, ...r }) => r;
const want = { date: "2026-05-18", symbol: "EXMP", fmvUsd: 25.5, shares: 40, sharesWithheld: 13 };

test("Merrill vest letter: date, symbol, units, price and units withheld", () => {
  const r = read(letter());
  assert.deepEqual(r.rows.map(bare), [want]);
  assert.deepEqual(r.warnings, []);
});
test("the vest date is read, not the grant date or the $0 grant price", () => {
  const [v] = read(letter({ date: "03/04/2027" })).rows;
  assert.equal(v.date, "2027-03-04"); // MM/DD: 4 March, not 3 April
  assert.equal(v.fmvUsd, 25.5);
});
test("same result when the text has no column spacing", () => {
  assert.deepEqual(read(letter().replace(/[ \t]+/g, " ")).rows.map(bare), [want]);
});
test("several letters in one PDF give one vest each; nothing withheld is fine", () => {
  const r = read(`${letter()}\f${letter({ date: "08/18/2026", held: "", net: "40" })}`);
  assert.deepEqual(r.rows.map((v) => [v.date, v.sharesWithheld]), [["2026-05-18", 13], ["2026-08-18", undefined]]);
  assert.deepEqual(r.warnings, []);
});
test("figures that disagree with the letter's own arithmetic are questioned", () => {
  assert.match(read(letter({ value: "1,200.00" })).warnings.join(), /does not come to/);
  assert.match(read(letter({ held: "3" })).warnings.join(), /net units/);
});
test("a letter that can't be read in full is reported, not half-filled", () => {
  const r = read(letter({ date: "13/45/2026" }));
  assert.equal(r.rows.length, 0);
  assert.match(r.warnings.join(), /left out/);
});
test("uploaded for another section, it fills nothing there", () => {
  assert.deepEqual(fromPdfText(letter(), ["houseProperties", "deductions"]), {});
});
test("uploading again after adding the rate does not count the vest twice", () => {
  const first = mergeRows("rsuVests", [], read(letter())).list;
  const again = mergeRows("rsuVests", first.map((v) => ({ ...v, ttbr: 90 })), read(letter()));
  assert.equal(again.list.length, 1);
  assert.equal(again.list[0].ttbr, 90);
  assert.equal(again.skipped, 1);
});
test("the review says which day's SBI rate is missing", () => {
  const notes = (d) => fromFound(fromPdfText(letter({ date: d })), blankReturn("2026-27")).filter((c) => c.t === "note").map((c) => c.text).join();
  assert.match(notes("05/18/2026"), /30 April 2026/);
  assert.match(notes("01/05/2027"), /31 December 2026/);
});
test("the yearly balance statement is recognised and fills nothing", () => {
  const t = `RESTRICTED AWARD BALANCE\n                         Next\n   Potential Market Restriction\nSymbol Grant Date  Value  Vest Date\nEXMP   05/18/2024  $5,000.00 05/18/2027   40.0000\n`;
  assert.equal(isMerrillBalance(t), true);
  assert.equal(isMerrillBalance(letter()), false);
  assert.deepEqual(fromPdfText(t, ["rsuVests"]), {});
});
