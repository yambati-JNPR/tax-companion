// Example return to explore the tool. All figures are illustrative, except the flat, which uses the
// figures you described (₹1.86 crore, GST ₹8.6 lakh, TDS ₹1.6 lakh) – replace dates and values with your documents.
import { blankReturn, uid } from "./store.js";

export function sampleReturn(ty) {
  const r = blankReturn(ty);
  r.profile = { ...r.profile, name: "Example", dob: "1990-04-15", residency: "ROR", city: "Bengaluru" };
  r.salary.employers = [{
    id: uid(), name: "Example Tech India Pvt Ltd", tan: "BLRE00000E", basic: 2400000, da: 0, hra: 960000, lta: 60000, bonus: 400000,
    otherAllowances: 640000, perquisites: 0, rsuPerquisite: 1850000, esppPerquisite: 0, employerPf: 288000, employerNps: 240000,
    employerSuperannuation: 0, professionalTax: 2400, tds: 1900000, exemptLta: 0, exemptOther: 0,
  }];
  r.salary.rent = { monthlyRent: 0, months: 12, metro: true, ownsHouseThere: true };
  r.rsuVests = [
    { id: uid(), date: "2026-05-15", symbol: "EXMP", shares: 40, fmvUsd: 140, ttbr: 84.2, perquisiteInr: 0, sharesWithheld: 0 },
    { id: uid(), date: "2026-11-15", symbol: "EXMP", shares: 40, fmvUsd: 135, ttbr: 85.1, perquisiteInr: 0, sharesWithheld: 0 },
  ];
  r.houseProperties = [{
    id: uid(), name: "New flat (figures as you described – verify)", use: "self", share: 100, annualRent: 0, fairRent: 0, municipalTax: 0,
    interest: 1150000, preConstructionInterest: 0, preConstructionYearIndex: 1, loanForAcquisition: true, principalRepaid: 180000,
    purchase: { date: "2026-06-15", consideration: 17740000, stampDutyValue: 17740000, gst: 860000, stampDuty: 0, otherCosts: 0, tdsDeducted: 160000, form141Filed: true },
  }];
  r.capitalGains.transactions = [
    { id: uid(), description: "Nifty index fund units", assetType: "equityMF", acquired: "2023-02-10", sold: "2026-09-12", sale: 650000, cost: 420000, expenses: 0, sttPaid: true, foreign: false },
    { id: uid(), description: "Bank shares", assetType: "listedEquity", acquired: "2026-01-05", sold: "2026-08-20", sale: 210000, cost: 260000, expenses: 300, sttPaid: true, foreign: false },
    { id: uid(), description: "EXMP RSU vest 2024-05-15", assetType: "foreignShares", acquired: "2024-05-15", sold: "2026-12-10", saleFx: 6200, saleRate: 84.6, cost: 380000, expenses: 0, sttPaid: false, foreign: true, foreignTaxInr: 0 },
  ];
  r.otherSources = { savingsInterest: 18000, depositInterest: 45000, dividendsIndia: 12000 };
  r.foreignIncome = [{ id: uid(), country: "USA", type: "dividend", date: "2026-09-30", grossInr: 24000, foreignTaxInr: 6000, dtaaRate: 25 }];
  r.foreignAssets = [{ id: uid(), kind: "equity", country: "USA", name: "EXMP Inc. (held at a US broker)", address: "", accountNo: "", acquired: "2024-05-15", initialValue: 380000, peakValue: 1650000, closingValue: 1520000, income: 24000, saleProceeds: 524520 }];
  r.deductions.s123 = { epf: 288000, principal: 180000 };
  r.deductions.s126 = { selfPremium: 22000, parentsPremium: 38000, parentsSenior: true };
  r.taxesPaid.advance = [{ id: uid(), date: "2026-12-14", amount: 100000, challan: "" }];
  return r;
}
