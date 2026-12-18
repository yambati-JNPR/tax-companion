import { test } from "node:test";
import assert from "node:assert/strict";
import { blankReturn } from "../public/js/store.js";
import { fromFound, fromRent, applyChanges, summarise } from "../public/js/proposals.js";
import { fromPdfText, fromWorkbook, toWorkbook } from "../public/js/sheets.js";
import { parseRentReceipt, combineRent } from "../public/js/importers/rent.js";

const receipt = (from, to, amt = "90000") => `Date: 07/01/2024\nRENT RECEIPT\nI, Mrs. Asha K (Name of the owner of the accommodation) hereby\nacknowledge the receipt of Rs.${amt}/- (Rupees Only)\nfrom Mr. Test Person (Name of the employee),\nresiding at Plot 1, Road 5, Hyderabad, 500054,\ntowards house rent for the month of ${from} to ${to}\nOwner’s PAN No.  ABCPK1234Q (Mandatory for rent above Rs. 8333/- per month).`;

test("rent receipts: amount, period, landlord, metro; months counted once", () => {
  const a = parseRentReceipt(receipt("April 2026", "June 2026"));
  assert.equal(a.amount, 90000); assert.equal(a.months, 3); assert.equal(a.monthly, 30000);
  assert.equal(a.from, "2026-04"); assert.equal(a.to, "2026-06");
  assert.equal(a.landlord, "Mrs. Asha K"); assert.equal(a.landlordPan, "ABCPK1234Q"); assert.equal(a.metro, true);
  const b = parseRentReceipt(receipt("July 2026", "September 2026"));
  const dup = parseRentReceipt(receipt("July 2026", "September 2026"));
  assert.deepEqual(combineRent([a, b]), { total: 180000, months: 6, monthly: 30000 });
  assert.equal(combineRent([a, b, dup]).months, 6); // the same months uploaded twice are not counted twice
  assert.throws(() => parseRentReceipt("Salary slip for March"), /rent receipt/);
});

test("rent proposal: shows old and new values; nothing changes until applied", () => {
  const ret = blankReturn("2026-27");
  const rs = [parseRentReceipt(receipt("April 2026", "March 2027", "360000"))];
  const p = fromRent(combineRent(rs), rs, ret);
  const rent = p.changes.find((c) => c.path === "salary.rent.monthlyRent");
  assert.equal(rent.old, 0); assert.equal(rent.value, 30000); assert.match(rent.src, /1 receipt/);
  assert.equal(ret.salary.rent.monthlyRent, 0);
  p.changes.find((c) => c.path === "salary.rent.metro").include = false; // reviewer unticks one
  applyChanges(ret, p.changes);
  assert.equal(ret.salary.rent.monthlyRent, 30000); assert.equal(ret.salary.rent.metro, false);
});

test("loan certificate PDF: proposes changes to the existing house, with the source line", () => {
  const ret = blankReturn("2026-27");
  ret.houseProperties.push({ id: "h1", name: "Flat 22, Test Towers", use: "self", share: 100, interest: 0, principalRepaid: 0 });
  const txt = `PROVISIONAL INTEREST CERTIFICATE\nProperty Address    : Flat 22, Test Towers, Hyderabad\nInterest Paid       : Rs. 6,12,345\nPrincipal Repaid    : Rs. 1,21,000`;
  const ch = fromFound(fromPdfText(txt, ["houseProperties"]), ret);
  const int = ch.find((c) => c.path === "houseProperties.0.interest");
  assert.equal(int.value, 612345); assert.equal(int.old, 0); assert.match(int.src, /Interest Paid/);
  assert.ok(!ch.some((c) => c.t === "add"));
  applyChanges(ret, ch);
  assert.equal(ret.houseProperties.length, 1); assert.equal(ret.houseProperties[0].principalRepaid, 121000);
});

test("vest PDF: each vest is a new row with its source; already-entered vests are skipped", () => {
  const ret = blankReturn("2026-27");
  const txt = "Vest Date   Shares   FMV (USD)   Withheld\n15-May-2026   40   21.50   13\n15-Aug-2026   40   23.10   13\n";
  const ch = fromFound(fromPdfText(txt, ["rsuVests"]), ret);
  const adds = ch.filter((c) => c.t === "add");
  assert.equal(adds.length, 2);
  assert.match(adds[0].src, /15-May-2026/);
  assert.match(summarise(adds[0]), /40 shares × \$21.5/);
  assert.ok(!("_src" in adds[0].item) && !("__src" in adds[0].item));
  applyChanges(ret, ch);
  assert.equal(ret.rsuVests.length, 2);
  const again = fromFound(fromPdfText(txt, ["rsuVests"]), ret);
  assert.equal(again.filter((c) => c.t === "add").length, 0);
});

test("this app's own Excel file: a synced list is one 'replace' change; unchanged values are not proposed", () => {
  const ret = blankReturn("2026-27");
  ret.rsuVests = [{ id: "v1", date: "2026-05-15", shares: 40, fmvUsd: 21.5, ttbr: 85, sharesWithheld: 13 }];
  ret.otherSources.savingsInterest = 5000;
  const book = toWorkbook(ret, ["rsuVests", "otherSources"]);
  const ch = fromFound(fromWorkbook(Object.fromEntries(book.map((s) => [s.name, s.rows.map((cells, i) => ({ row: i + 1, cells }))])), ["rsuVests", "otherSources"]), ret);
  assert.ok(!ch.some((c) => c.t === "set" && c.path === "otherSources.savingsInterest"));
  const rep = ch.find((c) => c.t === "replace");
  assert.deepEqual(rep.count, { added: 0, updated: 0, removed: 0 });
});

test("OCR spacing: a figure glued to the next column's label is split", () => {
  const txt = "Salary statement\nBasic   1,300,000.00 Provident Fund   150,000.00\nHouse Rent Allowance   250,000.00 Professional Tax   1,600.00\n";
  const row = fromPdfText(txt, ["employers"]).employers.rows[0];
  assert.equal(row.hra, 250000); assert.equal(row.basic, 1300000); assert.equal(row.professionalTax, 1600);
});

test("OCR spacing: a label glued to its value is split", () => {
  const txt = "RELEASE CONFIRMATION\nRelease Date        15-May-2026\nShares Released     40\nMarket Value Per Share $21.50\nShares Withheld For Taxes   13\n";
  const row = fromPdfText(txt, ["rsuVests"]).rsuVests.rows[0];
  assert.equal(row.fmvUsd, 21.5); assert.equal(row.shares, 40); assert.equal(row.sharesWithheld, 13);
});

test("empty list entries are recognised (so they can be removed in one click)", async () => {
  const { isEmptyItem } = await import("../public/js/ui.js");
  const blank = { kind: "equity", country: "USA", name: "", peakValue: 0, closingValue: 0, purchase: {} };
  assert.equal(isEmptyItem({ id: "a1", ...blank }, blank), true);
  assert.equal(isEmptyItem({ id: "a2", ...blank, kind: "custodial" }, blank), false);
  assert.equal(isEmptyItem({ id: "a3", ...blank, closingValue: 120000 }, blank), false);
  assert.equal(isEmptyItem({ id: "a4", ...blank, name: "Schwab" }, blank), false);
});
