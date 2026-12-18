import { test } from "node:test";
import assert from "node:assert/strict";
import { writeXlsx } from "../public/js/importers/xlsx-write.js";
import { readXlsx } from "../public/js/importers/xlsx.js";
import { toWorkbook, fromWorkbook, fromPdfText, mergeRows, parseDateCell, parseNumberCell, SHEET_KEYS } from "../public/js/sheets.js";

const noSrc = ({ _src, ...r }) => r;

const ret = {
  rsuVests: [{ id: "v1", date: "2026-05-15", symbol: "EXMP", shares: 40, fmvUsd: 21.5, ttbr: 84.2, perquisiteInr: 0, sharesWithheld: 13 }],
  houseProperties: [{ id: "h1", name: "Flat 22, B2", use: "let", share: 100, annualRent: 300000, interest: 500000, principalRepaid: 90000, loanForAcquisition: true, purchase: { date: "2025-02-10", form141Filed: true } }],
  capitalGains: { transactions: [
    { id: "c1", description: "INFY & co <ltd>", assetType: "listedEquity", acquired: "2024-05-10", sold: "2026-08-20", sale: 250000, cost: 180000, expenses: 350, sttPaid: true, foreign: false, exemption: { section: "", amount: 0 } },
    { id: "c2", description: "Gold ETF", assetType: "otherMF", acquired: "2023-01-02", sold: "2026-09-01", sale: 90000, cost: 70000, sttPaid: false, foreign: false, exemption: { section: "", amount: 0 } },
  ] },
  otherSources: { savingsInterest: 12000, dividendsIndia: 3000 },
  salary: { employers: [{ id: "e1", name: "EXMP", basic: 2400000, tds: 900000 }], rent: { monthlyRent: 40000, months: 12, metro: true } },
  deductions: { s123: { ppf: 50000 }, s126: {}, s133: {} },
  taxesPaid: { tdsOther: 500, tcs: 0, advance: [{ id: "t1", date: "2026-09-15", amount: 50000, challan: "123" }], selfAssessment: [] },
  foreignIncome: [{ id: "f1", country: "USA", type: "dividend", date: "2026-07-10", grossInr: 5000, foreignTaxInr: 1250, dtaaRate: 25 }],
  foreignAssets: [{ id: "a1", kind: "custodial", country: "USA", name: "Broker", closingValue: 900000 }],
};

test("workbook round trip: export → .xlsx bytes → read → same rows", async () => {
  const bytes = writeXlsx(toWorkbook(ret));
  const book = await readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.deepEqual(Object.keys(book), ["Read me", "Salary", "RSU vests", "House property", "Capital gains", "Foreign income", "Foreign assets", "Advance tax", "Self-assessment tax", "Interest & other income", "Rent paid", "Deductions", "TDS and TCS"]);
  const found = fromWorkbook(book, SHEET_KEYS);
  assert.equal(found.capitalGains.rows.length, 2);
  assert.equal(found.capitalGains.rows[0].description, "INFY & co <ltd>");
  assert.equal(found.capitalGains.rows[0].sold, "2026-08-20");
  assert.equal(found.capitalGains.rows[0].sttPaid, true);
  assert.equal(found.capitalGains.rows[1].assetType, "otherMF");
  assert.equal(found.houseProperties.rows[0].interest, 500000);
  assert.equal(found.houseProperties.rows[0].purchase.date, "2025-02-10");
  assert.equal(found.otherSources.values["otherSources.savingsInterest"], 12000);
  assert.equal(found.deductions.values["deductions.s123.ppf"], 50000);
  assert.equal(found.rent.values["salary.rent.metro"], true);
  assert.ok(found.capitalGains.synced);
  for (const f of Object.values(found)) assert.deepEqual(f.unknown || [], [], `${f.key}: every exported column is read back`);
  for (const f of Object.values(found)) assert.deepEqual(f.warnings, [], f.key);
});

test("synced import updates by id, adds new rows, removes deleted ones, keeps fields not in the sheet", () => {
  const imp = { synced: true, rows: [
    { id: "h1", interest: 700000, purchase: { date: "2025-02-10" } },
    { name: "New flat", use: "self", interest: 150000 },
  ] };
  const m = mergeRows("houseProperties", ret.houseProperties, imp);
  assert.equal(m.updated, 1); assert.equal(m.added, 1); assert.equal(m.removed, 0);
  assert.equal(m.list[0].interest, 700000);
  assert.equal(m.list[0].purchase.form141Filed, true, "field not in the sheet survives");
  assert.equal(m.list[1].share, 100, "new row gets defaults");
  assert.ok(m.list[1].id);
  const gone = mergeRows("capitalGains", ret.capitalGains.transactions, { synced: true, rows: [{ id: "c2", sale: 95000 }] });
  assert.equal(gone.removed, 1); assert.equal(gone.list.length, 1);
});

test("a broker's own sheet (CSV-like, other headings) is recognised and only adds rows", () => {
  const book = { "tax-pnl": [
    { row: 1, cells: { A: "Capital gains statement FY 2026-27" } },
    { row: 3, cells: { A: "Symbol", B: "Buy Date", C: "Sell Date", D: "Buy Value", E: "Sell Value", F: "Charges", G: "Remarks" } },
    { row: 4, cells: { A: "TCS", B: "12-Jan-2025", C: "31/07/2026", D: "1,00,000", E: "₹1,20,500.50", F: "40" } },
    { row: 5, cells: { A: "INFY", B: "45658", C: "2026-08-20", D: "50000", E: "(2,000)" } },
    { row: 6, cells: { A: "Total", D: "150000", E: "118500" } },
  ] };
  const f = fromWorkbook(book, ["capitalGains"], { single: true }).capitalGains;
  assert.equal(f.synced, false);
  assert.deepEqual(f.unknown, ["Remarks"]);
  assert.equal(f.rows.length, 2, "total row skipped");
  assert.equal(f.rows[0].acquired, "2025-01-12");
  assert.equal(f.rows[0].sold, "2026-07-31");
  assert.equal(f.rows[0].sale, 120500.5);
  assert.equal(f.rows[1].acquired, "2025-01-01", "Excel serial date");
  assert.equal(f.rows[1].sale, -2000);
  const m = mergeRows("capitalGains", ret.capitalGains.transactions, f);
  assert.equal(m.added, 2); assert.equal(m.list.length, 4);
  const again = mergeRows("capitalGains", m.list, f);
  assert.equal(again.added, 0); assert.equal(again.skipped, 2, "re-importing the same file does not duplicate");
});

test("cell parsers", () => {
  assert.equal(parseDateCell("2026-7-1"), "2026-07-01");
  assert.equal(parseDateCell("07/25/2026"), "2026-07-25"); // clearly US order
  assert.equal(parseDateCell("05/06/2026"), "2026-06-05"); // ambiguous → Indian day/month
  assert.equal(parseDateCell("Jul 4, 2026"), "2026-07-04");
  assert.equal(parseDateCell("15 Sept 2026"), "2026-09-15");
  assert.equal(parseDateCell("someday"), null);
  assert.equal(parseNumberCell("Rs. 1,23,456"), 123456);
  assert.equal(parseNumberCell("-"), 0);
  assert.equal(parseNumberCell("abc"), null);
});

// ---- PDF text, as `pdftotext -layout` prints it. Layouts modelled on common statements (not real documents).
test("PDF: one vest confirmation per page (label  value), US dates", () => {
  const page = (d, q, p, w) => `                         Stock Plan Release Confirmation
Release Date                 ${d}                     Award Number        R12345
Shares Released              ${q}                     Market Value Per Share     $${p}
Shares Withheld For Taxes    ${w}                     Company Symbol      EXMP
`;
  const f = fromPdfText(page("05-06-2026", "40", "21.5000", "13") + "\f" + page("08/15/2026", "40.000", "23.10", "13"), ["rsuVests"]).rsuVests;
  assert.equal(f.rows.length, 2);
  assert.match(f.rows[0]._src.fmvUsd, /Market Value Per Share/);
  assert.deepEqual(noSrc(f.rows[0]), { date: "2026-05-06", shares: 40, fmvUsd: 21.5, sharesWithheld: 13, symbol: "EXMP" });
  assert.equal(f.rows[1].date, "2026-08-15");
});

test("PDF: a table of releases, with a two-line heading", () => {
  const t = `Vesting history for 2026
  Vest           Quantity          Fair Market         Shares
  Date           Released          Value               Withheld
  15-May-2026    40                21.50               13
  15-Aug-2026    40                23.10               13
  Total          80
Page 1 of 1`;
  const f = fromPdfText(t, ["rsuVests"]).rsuVests;
  assert.equal(f.rows.length, 2, JSON.stringify(f));
  assert.match(f.rows[1]._src, /^line 5: 15-Aug-2026/);
  assert.deepEqual(noSrc(f.rows[1]), { date: "2026-08-15", shares: 40, fmvUsd: 23.1, sharesWithheld: 13 });
});

test("PDF: home-loan interest certificate (label : value)", () => {
  const t = `                    PROVISIONAL INTEREST CERTIFICATE
Loan Account Number : 1234567890
Property Address    : Flat 22, Test Towers, Hyderabad
Period : 01-04-2026 to 31-03-2027
  Principal Component                     Rs. 1,21,000.00
  Interest Component                      Rs. 6,12,345.00
  Pre EMI Interest                        0.00`;
  const f = fromPdfText(t, ["houseProperties"]).houseProperties;
  assert.equal(f.rows.length, 1);
  assert.equal(f.rows[0].interest, 612345);
  assert.equal(f.rows[0].principalRepaid, 121000);
  assert.match(f.rows[0].name, /Flat 22/);
  const list = [{ id: "h1", name: "My flat", use: "self", interest: 0, purchase: { date: "2025-01-01" } }];
  const m = mergeRows("houseProperties", list, f, { patchInto: 0 });
  assert.equal(m.list.length, 1); assert.equal(m.list[0].interest, 612345);
  assert.equal(m.list[0].name, "My flat", "existing name kept"); assert.equal(m.list[0].purchase.date, "2025-01-01");
});

test("PDF: broker capital-gains table and an investment declaration", () => {
  const cg = `Capital Gains Statement 01-04-2026 to 31-03-2027
Scrip Name           Purchase Date    Sale Date      Purchase Value     Sale Value     Charges
TCS LTD              12/01/2025       31/07/2026         1,00,000.00    1,20,500.50      40.00
INFY LTD             01/01/2025       20/08/2026            50,000        48,000          12
`;
  const f = fromPdfText(cg, ["capitalGains"]).capitalGains;
  assert.equal(f.rows.length, 2);
  assert.deepEqual([f.rows[0].acquired, f.rows[0].sold, f.rows[0].sale, f.rows[0].cost], ["2025-01-12", "2026-07-31", 120500.5, 100000]);
  const decl = `FORM NO. 12BB
  Public Provident Fund                 1,50,000
  Life Insurance Premium                  24,000
  Health insurance - parents              32,000
  Interest on education loan              18,500`;
  const d = fromPdfText(decl, ["deductions"]).deductions;
  assert.equal(d.values["deductions.s123.ppf"], 150000);
  assert.equal(d.values["deductions.s123.lic"], 24000);
  assert.equal(d.values["deductions.s126.parentsPremium"], 32000);
  assert.equal(d.values["deductions.s129"], 18500);
});

test("AIS / TIS reader: categories, last amount on the line, duplicates across TDS and SFT", async () => {
  const { parseAis } = await import("../public/js/importers/ais.js");
  const ais = `                         Annual Information Statement (AIS)
Financial Year : 2026-27
Part B1 - TDS/TCS Information
SR. NO.   INFORMATION CODE   INFORMATION DESCRIPTION                     INFORMATION SOURCE                          COUNT     AMOUNT
1         TDS-192            Salary received (Section 192)               EXAMPLE TECH PRIVATE LIMITED (BLRH12345E)     4         48,00,000.00
2         TDS-194A           Interest other than Interest on securities  HDFC BANK LIMITED (MUMH03189E)              4         18,500.00
Part B2 - SFT Information
3         SFT-016            Interest income                             HDFC BANK LIMITED (AAACX1111X.XY123)        1         18,500.00
4         SFT-016            Interest income                             SBI (AAACY2222Y.ZZ1)                        1         2,100.00
5         SFT-015            Dividend income                             INFOSYS LIMITED                             1         3,450.00
6         SFT-017            Sale of securities and units of mutual fund ZERODHA BROKING (AAACZ...)                  1         4,52,300.50
Part B7 - Interest on income tax refund   2025-26     8,342`;
  const a = parseAis(ais);
  assert.equal(a.kind, "AIS"); assert.equal(a.fy, "2026-27");
  assert.equal(a.values.salary, 4800000);
  assert.equal(a.values.interest, 20600, "SFT total 20,600 beats TDS-194A 18,500 (same interest reported twice)");
  assert.equal(a.values.dividends, 3450);
  assert.equal(a.values.securitiesSale, 452300.5);
  assert.equal(a.values.refundInterest, 8342, "year not taken as the amount");
  const tis = `Taxpayer Information Summary (TIS)
Financial Year 2026-27
SR. NO.  INFORMATION CATEGORY             PROCESSED VALUE     DERIVED VALUE
1        Salary                              48,00,000           48,00,000
2        Interest from savings bank              2,100               2,100
3        Interest from deposit                  18,500              18,000`;
  const t = parseAis(tis);
  assert.equal(t.kind, "TIS"); assert.equal(t.values.salary, 4800000); assert.equal(t.values.interest, 20100);
  assert.throws(() => parseAis("hello"), /AIS or TIS/);
});

test("PDF: payroll report with a column per month takes the full-year total, not April", () => {
  const t = `                 Cumulative Pay slip & Tax Projection 2026-2027
                                                                          Full
 Pay Elements        Actuals    Actuals    Actuals                        Year
                                                                          Total
Earnings              APR-26     MAY-26     MAR-27
Basic                100,000    100,000    120,000 1,240,000
House Rent Allowance  40,000     40,000     48,000   496,000
Total Earnings       140,000    140,000    168,000 1,736,000
Professional Tax         200        200        300     2,500
Income Tax            20,000     21,000     25,000   260,000`;
  const f = fromPdfText(t, ["employers"]).employers;
  assert.deepEqual(noSrc(f.rows[0]), { basic: 1240000, hra: 496000, professionalTax: 2500, tds: 260000 });
});
