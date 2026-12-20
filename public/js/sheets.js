// Excel / CSV / PDF round trip for every input section.
//   toWorkbook(ret, keys)        → sheets for writeXlsx() (and for the printable PDF)
//   fromWorkbook(book, keys, …)  → rows/values from readXlsx() output, matched to fields by column name
//   fromPdfText(text, keys, …)   → the same, from `pdftotext -layout` text: tables (a heading row, then rows)
//                                  and "Label  value" / "Label: value" lines
//   mergeRows(key, list, imp, …) → the list after the import
// Two kinds of sheet: LIST (one row per item: vests, houses, sales…) and KV (Item | Value: interest, deductions…).
// No DOM and no store here, so it is easy to test in Node.

import { getPath, setPath, uid } from "./store.js";
import { isMerrillVest, parseMerrillVests } from "./importers/merrill.js";

const ID_HEADER = "Row ID (keep as is)";

// ------------------------------------------------------------------ list sheets
// type: text | money | number | date | bool | enum. aliases: other column names seen in broker / bank / payroll files.
// need: at least one of these must be filled for a row read from a PDF table to count.
const LISTS = [
  {
    key: "employers", path: "salary.employers", name: "Salary", aliases: ["salary", "employers", "employer", "form 16", "salary details"], need: ["basic", "tds", "name", "bonus"],
    blank: { name: "", basic: 0, da: 0, hra: 0, lta: 0, bonus: 0, otherAllowances: 0, perquisites: 0, rsuPerquisite: 0, esppPerquisite: 0, employerPf: 0, employerNps: 0, npsInPay: false, employerSuperannuation: 0, professionalTax: 0, tds: 0, exemptLta: 0, exemptOther: 0, exemptRetirement: 0 },
    cols: [
      { key: "name", header: "Employer", type: "text", aliases: ["employer name", "company", "name of employer"] },
      { key: "tan", header: "Employer TAN", type: "text", aliases: ["tan", "tan of employer"] },
      { key: "basic", header: "Basic salary", type: "money", aliases: ["basic", "basic pay"] },
      { key: "da", header: "Dearness allowance", type: "money", aliases: ["da"] },
      { key: "hra", header: "HRA received", type: "money", aliases: ["hra", "house rent allowance"] },
      { key: "lta", header: "LTA received", type: "money", aliases: ["lta", "leave travel allowance", "leave travel concession"] },
      { key: "bonus", header: "Bonus / variable pay", type: "money", aliases: ["bonus", "variable pay", "performance bonus", "company performance bonus", "commission"] },
      { key: "otherAllowances", header: "Other allowances", type: "money", aliases: ["special allowance", "other allowance", "personal pay", "allowances"] },
      { key: "perquisites", header: "Other perquisites", type: "money", aliases: ["perquisites", "value of perquisites"] },
      { key: "rsuPerquisite", header: "RSU / ESOP perquisite", type: "money", aliases: ["rsu", "rsu perquisite", "esop perquisite", "stock perquisite"] },
      { key: "esppPerquisite", header: "ESPP perquisite", type: "money", aliases: ["espp", "espp perquisite"] },
      { key: "leaveEncashment", header: "Leave encashment (taxable)", type: "money", aliases: ["leave encashment"] },
      { key: "profitsInLieu", header: "Profits in lieu of salary", type: "money", aliases: ["profits in lieu of salary", "joining bonus", "severance"] },
      { key: "employerNps", header: "Employer NPS contribution", type: "money", aliases: ["employer nps", "nps employer contribution", "nps amount", "80ccd 2"] },
      { key: "npsInPay", header: "Employer NPS already inside the pay figures (yes/no)", type: "bool", aliases: [] },
      { key: "employerPf", header: "Employer PF contribution", type: "money", aliases: ["employer pf", "employer provident fund", "pf employer contribution"] },
      { key: "employerSuperannuation", header: "Employer superannuation", type: "money", aliases: ["superannuation"] },
      { key: "professionalTax", header: "Professional tax", type: "money", aliases: ["prof tax", "pt", "tax on employment"] },
      { key: "tds", header: "TDS (income tax deducted)", type: "money", aliases: ["tds", "income tax", "tax deducted", "total tax deducted"] },
      { key: "exemptLta", header: "LTA exempt", type: "money", aliases: ["lta exempt", "lta exemption"] },
      { key: "exemptOther", header: "Other exempt allowances", type: "money", aliases: ["other exemptions", "exempt allowances"] },
      { key: "exemptRetirement", header: "Gratuity, pension and leave encashment exempt", type: "money", aliases: ["gratuity exempt", "retirement exemptions"] },
    ],
  },
  {
    key: "rsuVests", path: "rsuVests", name: "RSU vests", aliases: ["rsu", "vests", "releases", "rsu releases", "stock vests", "release confirmation", "vest confirmation"], need: ["date"], usDates: true,
    blank: { date: "", symbol: "", shares: 0, fmvUsd: 0, ttbr: 0, perquisiteInr: 0, sharesWithheld: 0 },
    cols: [
      { key: "date", header: "Vest date", type: "date", aliases: ["release date", "vesting date", "vest dt", "date", "settlement date", "vest date"] },
      { key: "symbol", header: "Symbol", type: "text", aliases: ["ticker", "stock", "security", "company symbol"] },
      { key: "shares", header: "Shares vested", type: "number", aliases: ["shares", "quantity", "qty", "units", "quantity released", "shares released", "total shares released", "gross shares", "shares vested", "number of shares released", "release quantity"] },
      { key: "fmvUsd", header: "FMV per share (USD)", type: "number", aliases: ["fmv", "fmv usd", "fair market value", "fair market value per share", "market value per share", "fmv per share", "release price", "vest price", "vest fmv", "price", "release fmv"] },
      { key: "ttbr", header: "SBI TT buying rate (INR per USD)", type: "number", aliases: ["tt rate", "ttbr", "sbi rate", "exchange rate", "conversion rate", "usd inr"] },
      { key: "perquisiteInr", header: "Perquisite (INR, overrides calculation)", type: "money", aliases: ["perquisite", "perquisite inr", "taxable value", "taxable value inr", "perquisite value"] },
      { key: "sharesWithheld", header: "Shares withheld for tax", type: "number", aliases: ["withheld", "shares withheld", "shares sold for tax", "sell to cover", "tax shares", "shares sold", "shares traded", "shares sold to cover taxes", "shares withheld for taxes"] },
    ],
  },
  {
    key: "houseProperties", path: "houseProperties", name: "House property", aliases: ["property", "house", "home loan", "housing loan", "properties", "interest certificate"], need: ["interest", "principalRepaid", "name", "annualRent", "preConstructionInterest"],
    blank: { name: "", use: "self", share: 100, annualRent: 0, fairRent: 0, municipalTax: 0, interest: 0, preConstructionInterest: 0, preConstructionYearIndex: 1, loanForAcquisition: true, purchase: {} },
    cols: [
      { key: "name", header: "Name / address", type: "text", aliases: ["property", "address", "property address", "name", "address of the property", "address of property", "property details"] },
      { key: "use", header: "Use (self / let / deemed)", type: "enum", options: [["self", "Self-occupied"], ["let", "Let out"], ["deemed", "Deemed let out"]], aliases: ["use", "usage", "occupancy"] },
      { key: "share", header: "Your share (%)", type: "number", aliases: ["share", "ownership", "ownership share", "share %"] },
      { key: "annualRent", header: "Rent received in the year", type: "money", aliases: ["rent", "rent received", "annual rent", "gross rent"] },
      { key: "fairRent", header: "Market rent for the year", type: "money", aliases: ["fair rent", "market rent", "reasonable rent"] },
      { key: "municipalTax", header: "Municipal tax paid", type: "money", aliases: ["property tax", "municipal tax", "house tax"] },
      { key: "interest", header: "Home-loan interest for the year", type: "money", aliases: ["interest", "interest paid", "interest payable", "interest component", "interest amount", "loan interest", "housing loan interest", "total interest", "interest charged", "interest due", "interest on housing loan"] },
      { key: "principalRepaid", header: "Home-loan principal repaid", type: "money", aliases: ["principal", "principal repaid", "principal component", "principal paid", "principal amount", "total principal", "principal repayment"] },
      { key: "preConstructionInterest", header: "Pre-construction interest (total)", type: "money", aliases: ["pre construction interest", "pre-emi interest", "pre emi interest", "pre emi"] },
      { key: "preConstructionYearIndex", header: "Pre-construction instalment number (1-5)", type: "number", aliases: ["instalment", "year index"] },
      { key: "loanForAcquisition", header: "Loan to buy/build with certificate (yes/no)", type: "bool", aliases: ["loan for acquisition", "acquisition loan"] },
      { key: "purchase.agreementDate", header: "Agreement date", type: "date", aliases: ["date of agreement"] },
      { key: "purchase.date", header: "Registration date", type: "date", aliases: ["sale deed date", "purchase date", "date of registration"] },
      { key: "purchase.consideration", header: "Price of the whole flat (excl. GST)", type: "money", aliases: ["consideration", "purchase price", "total consideration"] },
      { key: "purchase.stampDutyValue", header: "Stamp duty value of the whole flat", type: "money", aliases: ["stamp duty value", "circle rate value", "guideline value"] },
      { key: "purchase.gst", header: "GST paid", type: "money", aliases: ["gst"] },
      { key: "purchase.stampDuty", header: "Stamp duty + registration paid", type: "money", aliases: ["stamp duty", "registration charges", "stamp duty and registration"] },
      { key: "purchase.otherCosts", header: "Other purchase costs", type: "money", aliases: ["other costs"] },
      { key: "purchase.tdsDeducted", header: "TDS deducted on purchase (1%)", type: "money", aliases: ["tds on property", "tds deducted"] },
    ],
  },
  {
    key: "capitalGains", path: "capitalGains.transactions", name: "Capital gains", aliases: ["cg", "capital gain", "sales", "tradewise exits", "realised", "realized", "p&l", "tax p&l", "capital gains statement"], need: ["sale", "sold"],
    blank: { description: "", assetType: "listedEquity", acquired: "", sold: "", sale: 0, cost: 0, expenses: 0, improvement: 0, fmv2018: 0, sttPaid: true, foreign: false, saleFx: 0, saleRate: 0, costFx: 0, costRate: 0, foreignTaxInr: 0, receivedInIndia: false, exemption: { section: "", amount: 0 } },
    cols: [
      { key: "description", header: "Description", type: "text", aliases: ["symbol", "scrip", "security", "name", "fund", "scheme", "stock", "scheme name", "security name"] },
      { key: "assetType", header: "Asset type", type: "enum", aliases: ["asset", "type", "category"], options: [
        ["listedEquity", "Listed Indian shares"], ["equityMF", "Equity mutual fund"], ["foreignShares", "Foreign shares"], ["debtMF", "Debt mutual fund"],
        ["unlistedShares", "Unlisted shares"], ["property", "Land / building"], ["otherMF", "Other mutual fund"], ["gold", "Gold / other"],
        ["listedBond", "Listed bond"], ["unlistedBond", "Unlisted bond"], ["vda", "Crypto / VDA"]] },
      { key: "acquired", header: "Date acquired", type: "date", aliases: ["buy date", "purchase date", "entry date", "acquisition date", "date of acquisition", "date acquired", "date of purchase"] },
      { key: "sold", header: "Date sold", type: "date", aliases: ["sell date", "sale date", "exit date", "redemption date", "date of transfer", "transfer date", "date sold", "date of sale"] },
      { key: "sale", header: "Sale value (INR)", type: "money", aliases: ["sell value", "sale value", "sale consideration", "proceeds", "redemption value", "full value of consideration", "sale amount"] },
      { key: "cost", header: "Cost (INR)", type: "money", aliases: ["buy value", "purchase value", "cost of acquisition", "cost", "acquisition cost", "purchase amount"] },
      { key: "expenses", header: "Transfer expenses (INR)", type: "money", aliases: ["expenses", "charges", "brokerage", "transfer expenses"] },
      { key: "improvement", header: "Cost of improvement (INR)", type: "money", aliases: ["improvement"] },
      { key: "fmv2018", header: "FMV on 31-1-2018", type: "money", aliases: ["fair market value", "fmv 31 jan 2018", "fmv", "grandfathered value"] },
      { key: "sttPaid", header: "STT paid (yes/no)", type: "bool", aliases: ["stt", "stt paid"] },
      { key: "foreign", header: "Foreign asset (yes/no)", type: "bool", aliases: ["foreign"] },
      { key: "saleFx", header: "Sale value (USD)", type: "number", aliases: ["sale usd", "proceeds usd"] },
      { key: "saleRate", header: "TT rate for sale", type: "number", aliases: ["sale rate"] },
      { key: "costFx", header: "Cost (USD)", type: "number", aliases: ["cost usd"] },
      { key: "costRate", header: "TT rate for cost", type: "number", aliases: ["cost rate"] },
      { key: "foreignTaxInr", header: "Foreign tax paid (INR)", type: "money", aliases: ["foreign tax"] },
      { key: "receivedInIndia", header: "Received in India (yes/no)", type: "bool", aliases: [] },
      { key: "exemption.section", header: "Exemption section (82 / 85 / 86)", type: "enum", options: [["", "None"], ["82", "82"], ["85", "85"], ["86", "86"]], aliases: ["exemption section"] },
      { key: "exemption.amount", header: "Exempt amount", type: "money", aliases: ["exemption", "exempt amount"] },
      { key: "isin", header: "ISIN", type: "text", aliases: [] },
      { key: "qty", header: "Shares sold (foreign shares)", type: "number", aliases: [] },
      { key: "expensesFx", header: "Transfer expenses (USD)", type: "number", aliases: ["expenses usd"] },
    ],
  },
  {
    key: "foreignIncome", path: "foreignIncome", name: "Foreign income", aliases: ["foreign dividends", "dividends", "1042-s", "foreign source income"], need: ["grossInr"], usDates: true,
    blank: { country: "USA", type: "dividend", date: "", grossInr: 0, foreignTaxInr: 0, dtaaRate: 25, receivedInIndia: false },
    cols: [
      { key: "country", header: "Country", type: "text", aliases: [] },
      { key: "type", header: "Type (dividend / interest / other)", type: "enum", options: [["dividend", "Dividend"], ["interest", "Interest"], ["other", "Other"]], aliases: ["type", "income type"] },
      { key: "date", header: "Date received", type: "date", aliases: ["date", "pay date", "payment date"] },
      { key: "grossInr", header: "Gross amount (INR)", type: "money", aliases: ["gross", "gross inr", "amount", "gross amount", "income", "gross income"] },
      { key: "foreignTaxInr", header: "Foreign tax withheld (INR)", type: "money", aliases: ["tax withheld", "withholding", "foreign tax", "tax", "federal tax withheld"] },
      { key: "dtaaRate", header: "Treaty rate (%)", type: "number", aliases: ["dtaa rate", "treaty rate"] },
      { key: "receivedInIndia", header: "Received in India (yes/no)", type: "bool", aliases: [] },
    ],
  },
  {
    key: "foreignAssets", path: "foreignAssets", name: "Foreign assets", aliases: ["schedule fa", "fa", "foreign accounts"], need: ["closingValue", "peakValue", "name"],
    blank: { kind: "equity", country: "USA", name: "", address: "", accountNo: "", acquired: "", initialValue: 0, peakValue: 0, closingValue: 0, income: 0, saleProceeds: 0 },
    cols: [
      { key: "kind", header: "Kind", type: "enum", aliases: ["type", "asset type"], options: [["equity", "Shares / equity"], ["custodial", "Custodial / brokerage account"], ["depository", "Bank account"], ["insurance", "Insurance / annuity"], ["immovable", "Immovable property"], ["other", "Other"]] },
      { key: "country", header: "Country", type: "text", aliases: [] },
      { key: "name", header: "Entity / institution", type: "text", aliases: ["entity", "institution", "name", "broker", "bank"] },
      { key: "address", header: "Address", type: "text", aliases: [] },
      { key: "accountNo", header: "Account number", type: "text", aliases: ["account", "account no"] },
      { key: "acquired", header: "Date acquired / opened", type: "date", aliases: ["acquired", "opened", "date opened"] },
      { key: "initialValue", header: "Initial value (INR)", type: "money", aliases: ["initial value", "cost"] },
      { key: "peakValue", header: "Peak value (INR)", type: "money", aliases: ["peak", "peak value", "maximum value"] },
      { key: "closingValue", header: "Closing value (INR)", type: "money", aliases: ["closing", "closing value", "year end value", "closing balance"] },
      { key: "income", header: "Income credited (INR)", type: "money", aliases: ["income", "gross income"] },
      { key: "saleProceeds", header: "Sale proceeds (INR)", type: "money", aliases: ["sale proceeds", "proceeds"] },
    ],
  },
  {
    key: "advanceTax", path: "taxesPaid.advance", name: "Advance tax", aliases: ["advance tax", "advance tax challans"], need: ["amount"],
    blank: { date: "", amount: 0, challan: "" },
    cols: [
      { key: "date", header: "Date paid", type: "date", aliases: ["date", "date of deposit", "payment date", "tender date"] },
      { key: "amount", header: "Amount", type: "money", aliases: ["amount", "tax", "total", "amount paid", "total amount"] },
      { key: "challan", header: "Challan / CIN", type: "text", aliases: ["cin", "challan no", "challan number", "challan serial no", "bsr code"] },
    ],
  },
  {
    key: "selfAssessmentTax", path: "taxesPaid.selfAssessment", name: "Self-assessment tax", aliases: ["self assessment", "self-assessment tax"], need: ["amount"],
    blank: { date: "", amount: 0, challan: "" },
    cols: [
      { key: "date", header: "Date paid", type: "date", aliases: ["date", "date of deposit", "payment date", "tender date"] },
      { key: "amount", header: "Amount", type: "money", aliases: ["amount", "tax", "total", "amount paid", "total amount"] },
      { key: "challan", header: "Challan / CIN", type: "text", aliases: ["cin", "challan no", "challan number", "challan serial no", "bsr code"] },
    ],
  },
];

// ------------------------------------------------------------------ item | value sheets
// items: [path from the return root, label, type = "money", aliases = []]
const KV = [
  {
    key: "otherSources", root: "otherSources", name: "Interest & other income", aliases: ["other income", "interest", "other sources", "interest certificate"],
    items: [
      ["otherSources.savingsInterest", "Savings bank interest", "money", ["savings interest", "interest on savings account", "interest on savings bank account", "savings account interest", "sb interest"]],
      ["otherSources.depositInterest", "Fixed / recurring deposit interest", "money", ["fd interest", "interest on fixed deposit", "interest on deposits", "deposit interest", "term deposit interest", "interest on term deposit", "rd interest"]],
      ["otherSources.otherInterest", "Other interest (bonds, P2P)", "money", ["bond interest", "other interest"]],
      ["otherSources.interestOnRefund", "Interest on income-tax refund", "money", ["interest on refund", "interest on it refund"]],
      ["otherSources.dividendsIndia", "Dividends from Indian shares / MFs", "money", ["dividend", "dividends", "dividend income", "total dividend"]],
      ["otherSources.familyPension", "Family pension", "money", []],
      ["otherSources.gifts", "Taxable gifts", "money", []],
      ["otherSources.winnings", "Lottery / game winnings", "money", ["winnings"]],
      ["otherSources.onlineGames", "Net online-game winnings", "money", ["online games"]],
      ["otherSources.otherIncome", "Any other income", "money", ["other income"]],
    ],
  },
  {
    key: "rent", root: "salary.rent", name: "Rent paid", aliases: ["rent", "rent paid", "rent receipts"],
    items: [
      ["salary.rent.monthlyRent", "Monthly rent paid", "money", ["monthly rent", "rent per month", "rent amount", "rent"]],
      ["salary.rent.months", "Months rented", "number", ["months", "number of months"]],
      ["salary.rent.metro", "Metro city (yes/no)", "bool", ["metro"]],
      ["salary.rent.ownsHouseThere", "Own the house I live in (yes/no)", "bool", []],
    ],
  },
  {
    key: "deductions", root: "deductions", name: "Deductions", aliases: ["deductions", "investments", "investment declaration", "form 12bb", "chapter vi a", "tax saving"],
    items: [
      ["deductions.s123.epf", "EPF / VPF (your contribution)", "money", ["epf", "vpf", "provident fund", "employee pf", "pf contribution", "employee provident fund"]],
      ["deductions.s123.ppf", "PPF", "money", ["public provident fund"]],
      ["deductions.s123.elss", "ELSS mutual funds", "money", ["elss", "equity linked savings scheme", "tax saving mutual fund"]],
      ["deductions.s123.lic", "Life insurance premium", "money", ["lic", "life insurance", "life insurance premium", "lic premium"]],
      ["deductions.s123.principal", "Home-loan principal repaid", "money", ["housing loan principal", "principal repayment", "home loan principal"]],
      ["deductions.s123.stampDuty", "Stamp duty & registration", "money", ["stamp duty"]],
      ["deductions.s123.tuition", "Children's tuition fees", "money", ["tuition fees", "tuition fee", "children education fees"]],
      ["deductions.s123.sukanya", "Sukanya Samriddhi", "money", ["ssy", "sukanya samriddhi yojana"]],
      ["deductions.s123.nsc", "NSC", "money", ["national savings certificate"]],
      ["deductions.s123.taxSaverFd", "5-year tax-saver FD", "money", ["tax saver fd", "tax saving fd", "tax saver fixed deposit"]],
      ["deductions.s123.other", "Other 80C items", "money", ["other 80c"]],
      ["deductions.s123.npsSelf", "Your own NPS contribution", "money", ["nps", "80ccd 1b", "nps self", "national pension system", "own nps"]],
      ["deductions.s126.selfPremium", "Health insurance – self / family", "money", ["mediclaim self", "health insurance self", "medical insurance self", "80d self"]],
      ["deductions.s126.selfPremiumYears", "Years that premium covers – self", "number", []],
      ["deductions.s126.selfSenior", "You or spouse 60+ (yes/no)", "bool", []],
      ["deductions.s126.selfPreventive", "Preventive check-up – self / family", "money", ["preventive health check up", "preventive check up"]],
      ["deductions.s126.selfMedical", "Medical expenditure – self / family", "money", []],
      ["deductions.s126.parentsPremium", "Health insurance – parents", "money", ["mediclaim parents", "health insurance parents", "medical insurance parents", "80d parents"]],
      ["deductions.s126.parentsPremiumYears", "Years that premium covers – parents", "number", []],
      ["deductions.s126.parentsSenior", "A parent is 60+ (yes/no)", "bool", []],
      ["deductions.s126.parentsPreventive", "Preventive check-up – parents", "money", []],
      ["deductions.s126.parentsMedical", "Medical expenditure – senior parents", "money", []],
      ["deductions.s129", "Education-loan interest", "money", ["80e", "education loan interest", "interest on education loan"]],
      ["deductions.s130", "First-home loan interest (80EE / 80EEA)", "money", ["80ee", "80eea"]],
      ["deductions.s128", "Treatment of specified diseases (80DDB)", "money", ["80ddb"]],
      ["deductions.s133.full", "Donations – 100%, no limit", "money", []],
      ["deductions.s133.half", "Donations – 50%, no limit", "money", []],
      ["deductions.s133.fullLimited", "Donations – 100%, within 10% limit", "money", []],
      ["deductions.s133.halfLimited", "Donations – 50%, within 10% limit", "money", ["donations", "80g"]],
    ],
  },
  {
    key: "taxesPaid", root: "taxesPaid", name: "TDS and TCS", aliases: ["taxes paid", "tds", "tds tcs", "26as"],
    items: [
      ["taxesPaid.tdsOther", "TDS other than salary", "money", ["tds on interest", "tds other", "tds other than salary", "other tds"]],
      ["taxesPaid.tcs", "TCS", "money", ["tax collected at source", "tcs on foreign remittance"]],
      ["taxesPaid.relief157", "Relief for salary arrears (89)", "money", ["relief u s 89", "relief 89", "relief"]],
    ],
  },
];

export const SHEET_KEYS = [...LISTS.map((s) => s.key), ...KV.map((s) => s.key)];
const specOf = (key) => LISTS.find((s) => s.key === key) || KV.find((s) => s.key === key);
export const sheetName = (key) => specOf(key)?.name;
export const pathOf = (key) => { const s = specOf(key); return s.path || s.root; };
export const isList = (key) => !!LISTS.find((s) => s.key === key);
// Field labels for the review screen: list sheets → [{ key, label, type }], item | value sheets → [{ key: path, label, type }]
export function fieldsOf(key) {
  const l = LISTS.find((s) => s.key === key);
  if (l) return l.cols.map((c) => ({ key: c.key, label: c.header, type: c.type, options: c.options }));
  const kv = KV.find((s) => s.key === key);
  return kv ? kv.items.map(([p, label, type = "money"]) => ({ key: p, label, type })) : [];
}
export const blankOf = (key) => JSON.parse(JSON.stringify(LISTS.find((s) => s.key === key)?.blank || {}));
const norm = (s) => String(s ?? "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9%]+/g, " ").trim();
// keeps the words in brackets, so "Sale value (USD)" and "Sale value (INR)" stay different
const normFull = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

// ------------------------------------------------------------------ export
function cellOut(type, v) {
  if (type === "bool") return v ? "yes" : "no";
  if (type === "enum") return v ?? "";
  if (type === "money" || type === "number") return Number(v) || (v === 0 ? 0 : null);
  return v ?? "";
}

export function toWorkbook(ret, keys = SHEET_KEYS, { withReadme = true } = {}) {
  const out = [];
  for (const key of keys) {
    const kv = KV.find((s) => s.key === key);
    if (kv) {
      out.push({ key, name: kv.name, widths: [44, 16], rows: [["Item", "Value"], ...kv.items.map(([p, label, type = "money"]) => [label, cellOut(type, getPath(ret, p)) ?? 0])] });
      continue;
    }
    const s = LISTS.find((x) => x.key === key);
    const list = getPath(ret, s.path) || [];
    out.push({
      key, name: s.name,
      widths: [...s.cols.map((c) => Math.min(34, Math.max(12, c.header.length + 2))), 14],
      rows: [[...s.cols.map((c) => c.header), ID_HEADER], ...list.map((it) => [...s.cols.map((c) => cellOut(c.type, getPath(it, c.key))), it.id || ""])],
    });
  }
  if (withReadme) out.unshift(readme(keys));
  return out;
}

function readme(keys) {
  const rows = [["How to use this workbook", ""],
    ["Edit the rows, add new rows at the bottom, or delete rows, then use 'Upload Excel or PDF' in ITR Companion.", ""],
    ["Keep the column headings. Leave 'Row ID' as it is on existing rows and empty on new rows.", ""],
    ["A list sheet you import replaces that list in the app: rows you deleted here are deleted there.", ""],
    ["Item | Value sheets (interest, deductions, rent, TDS): only the items with a value in the file are changed.", ""],
    ["Dates: 2026-07-31, 31-07-2026, 31/07/2026 or an Excel date. Amounts: plain numbers (commas and ₹ are fine).", ""],
    ["Sheets you leave out are not touched. A broker's, bank's or employer's own sheet also works: columns with similar names are recognised, and its rows are added (not replaced).", ""],
    ["", ""], ["Sheet / column", "Allowed values"]];
  for (const key of keys) {
    const s = LISTS.find((x) => x.key === key);
    if (!s) continue;
    for (const c of s.cols) {
      if (c.type === "enum") rows.push([`${s.name} → ${c.header}`, c.options.filter(([v]) => v).map(([v, l]) => `${v} (${l})`).join(", ")]);
      else if (c.type === "bool") rows.push([`${s.name} → ${c.header}`, "yes / no"]);
    }
  }
  return { key: "readme", name: "Read me", widths: [70, 90], rows };
}

// ------------------------------------------------------------------ cell parsing
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y < 100 ? 2000 + y : y}-${pad(m)}-${pad(d)}` : null);

// us: when the day/month order is ambiguous (05/06/2026), read it as month/day (US stock-plan statements).
export function parseDateCell(raw, { us = false } = {}) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel serial date (1900 system)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    let [d, mo] = [+m[1], +m[2]];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d]; // clearly month/day
    else if (us && d <= 12 && mo <= 12) [d, mo] = [mo, d];
    return ymd(+m[3], mo, d);
  }
  if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/))) return ymd(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) return ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  return null;
}
export function parseNumberCell(raw) {
  let s = String(raw ?? "").trim();
  if (!s || s === "-" || s === "–") return 0;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDr\b/i.test(s);
  s = s.replace(/[₹$,\s()]|INR|USD|Rs\.?|Dr|Cr|\/-$/gi, "").replace(/^-/, "");
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
const parseBool = (raw) => /^(yes|y|true|1|✓|✔|x)$/i.test(String(raw ?? "").trim());
function parseEnum(c, raw) {
  const s = norm(raw);
  if (!s) return c.options[0][0];
  const hit = c.options.find(([v, l]) => norm(v) === s || norm(l) === s) || c.options.find(([v, l]) => v && (norm(l).startsWith(s) || s.startsWith(norm(l)) || s.startsWith(norm(v))));
  return hit ? hit[0] : undefined;
}
function parseCell(type, raw, c, opts) {
  if (type === "date") return parseDateCell(raw, opts);
  if (type === "money" || type === "number") return parseNumberCell(raw);
  if (type === "bool") return parseBool(raw);
  if (type === "enum") return parseEnum(c, raw);
  return String(raw).trim();
}

// ------------------------------------------------------------------ import from a workbook
function matchSheet(book, spec, fallbackSingle) {
  const names = Object.keys(book);
  const want = [spec.name, ...spec.aliases].map(norm);
  const exact = names.find((n) => want.includes(norm(n)));
  if (exact) return exact;
  const loose = names.find((n) => want.some((w) => w.length > 3 && norm(n).includes(w)));
  if (loose) return loose;
  const data = names.filter((n) => norm(n) !== "read me");
  return fallbackSingle && data.length === 1 ? data[0] : null;
}

function lookup(spec) {
  const byFull = new Map(spec.cols.map((c) => [normFull(c.header), c])), byName = new Map();
  for (const c of spec.cols) for (const n of [c.header, ...c.aliases]) if (!byName.has(norm(n))) byName.set(norm(n), c);
  return (text) => byFull.get(normFull(text)) || byName.get(norm(text));
}

// Find the header row (first row in the top 15 where at least two cells name a known column) and map letters → column spec.
function headerMap(rows, spec) {
  const find = lookup(spec);
  for (const r of rows.slice(0, 15)) {
    const map = {}, unknown = [];
    let idCol = null;
    for (const [L, v] of Object.entries(r.cells)) {
      const n = norm(v);
      if (n === norm(ID_HEADER) || n === "row id") { idCol = L; continue; }
      const c = find(v);
      if (c && !Object.values(map).includes(c)) map[L] = c; else if (n) unknown.push(String(v));
    }
    if (Object.keys(map).length >= Math.min(2, spec.cols.length)) return { headerRow: r.row, map, idCol, unknown };
  }
  return null;
}

function kvFind(spec) {
  const m = new Map();
  for (const it of spec.items) for (const n of [it[1], it[0].split(".").pop(), ...(it[3] || [])]) if (!m.has(norm(n))) m.set(norm(n), it);
  return (label) => m.get(norm(label));
}

// book: readXlsx() result. keys: which sections to look for. single: if the file has one sheet, use it for keys[0].
export function fromWorkbook(book, keys = SHEET_KEYS, { single = false, us } = {}) {
  const found = {};
  for (const key of keys) {
    const kv = KV.find((s) => s.key === key);
    if (kv) {
      const name = matchSheet(book, kv, single && keys.length === 1);
      if (!name) continue;
      const find = kvFind(kv), values = {}, warnings = [], src = {};
      for (const r of book[name]) {
        const cells = Object.values(r.cells);
        const it = find(cells[0]);
        if (!it || cells[1] == null) continue;
        const v = parseCell(it[2] || "money", cells[1], null, {});
        if (v == null) warnings.push(`${name} row ${r.row}: "${cells[1]}" is not understood`); else { values[it[0]] = v; src[it[0]] = `${name}, row ${r.row}: ${cells[0]} = ${cells[1]}`; }
      }
      found[key] = { key, sheet: name, values, src, warnings };
      continue;
    }
    const spec = LISTS.find((s) => s.key === key);
    const name = matchSheet(book, spec, single && keys.length === 1);
    if (!name) continue;
    const hm = headerMap(book[name], spec);
    if (!hm) { found[key] = { key, sheet: name, rows: [], warnings: [`${name}: no column headings found that match ${spec.name} (e.g. ${spec.cols.slice(0, 3).map((c) => `"${c.header}"`).join(", ")}).`], unknown: [] }; continue; }
    const opts = { us: us ?? false };
    const rows = [], warnings = [];
    for (const r of book[name]) {
      if (r.row <= hm.headerRow) continue;
      const first = Object.values(r.cells)[0];
      if (/^\s*(grand\s+)?total\b/i.test(first || "")) continue;
      const o = {};
      let filled = 0;
      for (const [L, c] of Object.entries(hm.map)) {
        const raw = r.cells[L];
        if (raw == null || String(raw).trim() === "") continue;
        const v = parseCell(c.type, raw, c, opts);
        if (v == null) { warnings.push(`${name} row ${r.row}, "${c.header}": "${raw}" was not understood and was left empty`); continue; }
        setPath(o, c.key, v); filled++;
      }
      if (!filled) continue;
      if (hm.idCol && r.cells[hm.idCol]) o.id = String(r.cells[hm.idCol]).trim();
      o._src = r.text ? `line ${r.row}: ${r.text.trim().replace(/\s{2,}/g, "  ")}` : `${name}, row ${r.row}`;
      rows.push(o);
    }
    found[key] = { key, sheet: name, rows, warnings, unknown: hm.unknown, synced: !!hm.idCol };
  }
  return found;
}

// ------------------------------------------------------------------ import from PDF text
// Segments of a `pdftotext -layout` line: runs of text separated by 2+ spaces, with their columns.
function segments(line) {
  const out = [];
  for (const m of line.matchAll(/\S+(?: \S+)*/g)) {
    // "200,000 2,400,000": numbers in adjacent columns with only one space between them
    if (/^[-(]?[\d,]+(?:\.\d+)?\)?(?: [-(]?[\d,]+(?:\.\d+)?\)?)+$/.test(m[0])) {
      for (const t of m[0].matchAll(/\S+/g)) out.push({ text: t[0], start: m.index + t.index, end: m.index + t.index + t[0].length });
    } else out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return out;
}
const looksNumeric = (t) => /^[-(₹$]?\s*(?:Rs\.?\s*)?[\d,]+(?:\.\d+)?\)?(?:\s*(?:INR|USD))?$/i.test(t.trim());
const looksDate = (t) => parseDateCell(t) != null && parseDateCell(t) !== "";
const letter = (i) => String.fromCharCode(65 + i);

// Headings may sit on two lines ("Release" / "Date"): join a line with the next where their segments overlap.
function joinHeader(a, b) {
  const used = new Set();
  const out = a.map((s) => {
    const j = b.findIndex((t, k) => !used.has(k) && t.start < s.end + 2 && t.end > s.start - 2);
    if (j < 0) return s;
    used.add(j);
    const t = b[j];
    return { text: `${s.text} ${t.text}`, start: Math.min(s.start, t.start), end: Math.max(s.end, t.end) };
  });
  b.forEach((t, k) => { if (!used.has(k)) out.push(t); });
  return out.sort((x, y) => x.start - y.start);
}

function pdfTables(lines, spec) {
  const find = lookup(spec), minHits = Math.min(3, spec.cols.length);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    const a = segments(lines[i]);
    if (a.length < 2) continue;
    let head = a, hits = a.filter((s) => find(s.text)).length, used = 1;
    if (i + 1 < lines.length) {
      const j = joinHeader(a, segments(lines[i + 1]));
      const jh = j.filter((s) => find(s.text)).length;
      if (jh > hits) { head = j; hits = jh; used = 2; }
    }
    if (hits < minHits) continue;
    const cols = head.map((s) => ({ ...s, spec: find(s.text) }));
    const rows = [];
    let misses = 0, k = i + used;
    for (; k < lines.length && misses < 4; k++) {
      const segs = segments(lines[k]);
      if (!segs.length) { misses++; continue; }
      if (segs.filter((s) => find(s.text)).length >= minHits) break; // next table
      const cells = {};
      for (const s of segs) {
        // the heading this text sits under: most overlap, else the nearest centre
        let best = -1, score = -Infinity;
        cols.forEach((c, ci) => {
          const ov = Math.min(c.end, s.end) - Math.max(c.start, s.start);
          const sc = ov > 0 ? ov : -Math.abs((c.start + c.end) / 2 - (s.start + s.end) / 2);
          if (sc > score) { score = sc; best = ci; }
        });
        const L = letter(best);
        cells[L] = cells[L] ? `${cells[L]} ${s.text}` : s.text;
      }
      const vals = Object.entries(cells).filter(([L]) => cols[L.charCodeAt(0) - 65].spec);
      const needOk = vals.some(([L]) => (spec.need || []).includes(cols[L.charCodeAt(0) - 65].spec.key));
      const valueLike = vals.filter(([, v]) => looksNumeric(v) || looksDate(v)).length;
      if (vals.length >= 2 && needOk && valueLike >= 1) { rows.push({ row: k + 1, cells, text: lines[k] }); misses = 0; } else misses++;
    }
    if (rows.length) {
      tables.push({ header: { row: i + 1, cells: Object.fromEntries(cols.map((c, ci) => [letter(ci), c.text])) }, rows });
      i = k - 1;
    }
  }
  return tables;
}

// Centre column of the nearest "Total" / "Full year" / "YTD" heading above line i (wide payroll reports).
function totalColumn(lines, i) {
  for (let k = i - 1; k >= Math.max(0, i - 40); k--) {
    // a heading, not a row label such as "Total Earnings" at the left edge
    const hit = segments(lines[k]).filter((t) => t.start > 15 && /\b(full\s*year|total|annual|ytd|year\s*to\s*date|cumulative)\b/i.test(t.text));
    if (hit.length) return (hit[0].start + hit[0].end) / 2;
  }
  return null;
}
// "Label   value", "Label: value", or the label on one line and the value under it.
function pdfPairs(lines, labelOf) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const segs = segments(lines[i]);
    for (let s = 0; s < segs.length; s++) {
      let label = segs[s].text, value = null;
      const colon = label.match(/^(.+?)\s*[:\-–]\s+(.+)$/) || label.match(/^(.+?):(.+)$/);
      const target = labelOf(label.replace(/\s*[:\-–]\s*$/, ""));
      if (target) {
        const after = segs.slice(s + 1);
        if (after.filter((t) => looksNumeric(t.text)).length > 2) {
          // a row with a figure per month/column: take the one under a "Total" / "Full year" / "YTD" heading, or none
          const col = totalColumn(lines, i);
          const pick = col && after.filter((t) => looksNumeric(t.text)).sort((x, y) => Math.abs((x.start + x.end) / 2 - col) - Math.abs((y.start + y.end) / 2 - col))[0];
          if (pick) out.push({ target, value: pick.text, line: i + 1, label: `${label} (total column)` });
          continue;
        }
        value = after[0]?.text?.replace(/^[:\-–]\s*/, "") || null; // "Label    : value"
        if (value == null) { // value on the next line, under the label
          const nxt = segments(lines[i + 1] || "").find((t) => t.start < segs[s].end + 4 && t.end > segs[s].start - 4);
          value = nxt?.text ?? null;
        }
        out.push({ target, value, line: i + 1, label });
      } else if (colon && labelOf(colon[1])) {
        out.push({ target: labelOf(colon[1]), value: colon[2], line: i + 1, label: colon[1] });
      }
    }
  }
  return out;
}

export function fromPdfText(text, keys = SHEET_KEYS, { us } = {}) {
  const found = {};
  // Merrill's vest letter has its own reader; nothing else in it belongs to any other section
  if (isMerrillVest(text)) {
    if (!keys.includes("rsuVests")) return found;
    const { rows, warnings } = parseMerrillVests(text);
    if (rows.length || warnings.length) found.rsuVests = { key: "rsuVests", sheet: "Merrill vest confirmation", rows, warnings, unknown: [], synced: false, fromPdf: true };
    return found;
  }
  // OCR can return a figure and the next column's label as one piece: "250,000.00 Professional Tax"
  text = text.replace(/(\d[\d,]*\.\d{1,2}|\d{1,3}(?:,\d{2,3})+) (?=[A-Za-z(])/g, "$1  ");
  // …and a label glued to its value: "Market Value Per Share $21.50", "Interest Component Rs. 6,12,345.00"
  text = text.replace(/([A-Za-z)]) (?=(?:\$|₹|Rs\.?|INR|USD) ?\d|\d[\d,]*\.\d{1,4}\b)/g, "$1  ");
  const isUs = us ?? /\$|\bUSD\b|Morgan Stanley|E\*TRADE|Fidelity|Schwab|Shareworks|Computershare|Equate/i.test(text);
  const pages = text.split("\f").map((p) => p.replace(/\r/g, "").split("\n"));
  const all = pages.flat();
  for (const key of keys) {
    const kv = KV.find((s) => s.key === key);
    if (kv) {
      const find = kvFind(kv), values = {}, warnings = [], lines = [], src = {};
      for (const p of pdfPairs(all, find)) {
        if (p.target[0] in values || p.value == null) continue;
        const v = parseCell(p.target[2] || "money", p.value, null, {});
        if (v == null || v === "" || (typeof v === "number" && !v && (p.target[2] || "money") === "money")) continue;
        values[p.target[0]] = v; lines.push(`line ${p.line}: ${p.label} → ${p.value}`); src[p.target[0]] = `line ${p.line}: ${all[p.line - 1].trim().replace(/\s{2,}/g, "  ")}`;
      }
      if (Object.keys(values).length) found[key] = { key, sheet: "PDF", values, src, warnings, fromPdf: true, lines };
      continue;
    }
    const spec = LISTS.find((s) => s.key === key);
    const opts = { us: isUs && !!spec.usDates };
    const tables = pdfTables(all, spec);
    if (tables.length) {
      // run each table through the workbook reader, so conversions and warnings are the same
      const merged = { rows: [], warnings: [], unknown: [] };
      for (const t of tables) {
        const f = fromWorkbook({ PDF: [t.header, ...t.rows] }, [key], { single: true, us: opts.us })[key];
        if (f) { merged.rows.push(...f.rows); merged.warnings.push(...f.warnings); merged.unknown.push(...f.unknown); }
      }
      if (merged.rows.length) { found[key] = { key, sheet: "PDF table", ...merged, unknown: [...new Set(merged.unknown)], synced: false, fromPdf: true }; continue; }
    }
    // one record per page (e.g. a vest confirmation or a loan-interest certificate on each page)
    const find = lookup(spec), rows = [], warnings = [];
    for (const pg of pages) {
      const o = {}, srcs = {};
      let filled = 0;
      for (const p of pdfPairs(pg, find)) {
        if (getPath(o, p.target.key) !== undefined || p.value == null) continue;
        const v = parseCell(p.target.type, p.value, p.target, opts);
        if (v == null || v === "") continue;
        setPath(o, p.target.key, v); filled++; srcs[p.target.key] = pg[p.line - 1].trim().replace(/\s{2,}/g, "  ");
      }
      o._src = srcs;
      if (filled >= 1 && (spec.need || []).some((k) => getPath(o, k) !== undefined && getPath(o, k) !== 0)) rows.push(o);
    }
    if (rows.length) found[key] = { key, sheet: "PDF", rows, warnings, unknown: [], synced: false, fromPdf: true };
  }
  return found;
}

// ------------------------------------------------------------------ merge
const deepClone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
function merge(base, patch) {
  const out = deepClone(base);
  for (const [k, v] of Object.entries(patch)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k] || {}, v) : v;
  return out;
}
// two rows are the same when every column is; a column an older row doesn't have counts as its usual blank value
// a vest is the same vest once its exchange rate or shares withheld have been filled in, so those don't count
const SAME = { rsuVests: ["date", "shares", "fmvUsd"] };
const sig = (o, spec) => (SAME[spec.key] ? spec.cols.filter((c) => SAME[spec.key].includes(c.key)) : spec.cols).map((c) => String(getPath(o, c.key) ?? getPath(spec.blank, c.key) ?? "")).join("|");

// A sheet that came from this app (has the Row ID column) replaces the list: rows update by id, new rows are added,
// missing rows are removed. Any other file only adds rows, skipping ones already present.
// patchInto: index of an existing item to update with the first row instead (e.g. a loan certificate for one house).
export function mergeRows(key, list, imp0, { patchInto } = {}) {
  const spec = LISTS.find((s) => s.key === key);
  const imp = { ...imp0, rows: imp0.rows.map(({ _src, ...r }) => r) }; // sources are for the review screen only
  const old = list || [];
  const byId = new Map(old.map((it) => [it.id, it]));
  const out = [];
  let updated = 0, added = 0, skipped = 0;
  if (patchInto != null && old[patchInto] && imp.rows.length) {
    const next = old.map((it, i) => (i === patchInto ? merge(it, Object.fromEntries(Object.entries(imp.rows[0]).filter(([k, v]) => !(k === "name" && it.name) && v !== "")) ) : it));
    return { list: next, updated: 1, added: 0, removed: 0, skipped: imp.rows.length - 1 };
  }
  if (imp.synced) {
    for (const r of imp.rows) {
      const prev = r.id && byId.get(r.id);
      if (prev) { const m = merge(prev, r); out.push(m); if (JSON.stringify(m) !== JSON.stringify(prev)) updated++; } else { out.push(merge({ ...deepClone(spec.blank), id: uid() }, { ...r, id: undefined })); added++; }
    }
    for (const it of out) if (it.id === undefined) it.id = uid();
    const kept = new Set(out.map((it) => it.id));
    return { list: out, updated, added, removed: old.filter((it) => !kept.has(it.id)).length, skipped };
  }
  out.push(...old);
  const left = new Map();
  for (const it of old) left.set(sig(it, spec), (left.get(sig(it, spec)) || 0) + 1);
  for (const r of imp.rows) {
    const it = merge({ ...deepClone(spec.blank) }, r);
    it.id = uid();
    const k = sig(it, spec);
    if (left.get(k) > 0) { left.set(k, left.get(k) - 1); skipped++; continue; }
    out.push(it); added++;
  }
  return { list: out, updated, added, removed: 0, skipped };
}
