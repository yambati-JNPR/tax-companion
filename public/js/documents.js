// Documents needed to prepare a return, driven by a short "what applies to you" questionnaire.
// Each document says what it is, where to get it, and which page of this tool it feeds.
import { store } from "./store.js";
import { h, card, citeChips, toast, inr, callout } from "./ui.js";
import { importButtons, priorYearChecks } from "./views.js";

export const SITUATIONS = [
  ["salary", "I earn a salary", true],
  ["switchedJob", "I changed jobs during the year"],
  ["rent", "I pay rent for the home I live in"],
  ["rsu", "My employer gives RSUs / ESPP / stock options"],
  ["foreignStocks", "I hold US / foreign shares through an app or broker (INDmoney, Vested…)"],
  ["indianInvest", "I sold Indian shares or mutual funds"],
  ["property", "I own a house or flat"],
  ["homeLoan", "I have a home loan"],
  ["boughtProperty", "I bought a property worth ₹50 lakh or more"],
  ["letOut", "I rent out a property"],
  ["soldProperty", "I sold land or a building"],
  ["deductions", "I pay insurance / PPF / ELSS / NPS / tuition / donations"],
  ["interest", "I have savings-account or deposit interest", true],
  ["taxPaid", "I paid advance tax or self-assessment tax"],
  ["losses", "I have losses carried forward from earlier years"],
  ["crypto", "I have crypto / virtual digital assets"],
];

const ALWAYS = null;
export const DOCS = [
  // group, id, title, what it gives, where to get it, page, needed when (situation keys; null = always), cite
  ["Basics", "pan", "PAN, Aadhaar (linked) and a pre-validated bank account", "Identity; refunds go only to a pre-validated account", "e-filing portal → Profile", "profile", ALWAYS, "act:262"],
  ["Basics", "ais", "AIS and Form 26AS / TIS", "Everything reported about you: salary TDS, interest, dividends, share sales, property TDS", "e-filing portal → Annual Information Statement", "taxes", ALWAYS, "rules:245"],
  ["Basics", "prevReturn", "Last year's return and computation", "Regime used, losses carried forward, refunds", "e-filing portal → Filed returns", "checklist", ALWAYS, "act:108-121"],

  ["Salary", "form130", "Form No. 130 (old Form 16) – Part A and Part B – import the PDF on the Salary page", "Salary, perquisites, exemptions, TDS deducted", "Employer (by 15 June)", "salary", ["salary"], "rules:215"],
  ["Salary", "itcs", "Latest payslip / income-tax computation statement", "Year-to-date and projected salary while the year is running", "Employer payroll portal", "salary", ["salary"], "act:392"],
  ["Salary", "revision", "Salary revision and bonus letters", "Increments and bonuses still to come this year", "Employer HR portal", "salary", ["salary"], "act:15"],
  ["Salary", "prevEmployer", "Form No. 130 from the previous employer", "Salary and TDS from the earlier job", "Previous employer", "salary", ["switchedJob"], "rules:215"],
  ["Salary", "rentReceipts", "Rent receipts / rent agreement (landlord PAN if rent > ₹1 lakh a year)", "HRA exemption – old regime only", "Landlord", "salary", ["rent"], "rules:279"],

  ["Stock awards", "vestConfirms", "Vest / release confirmation for every vest", "Shares vested, fair market value, shares withheld for tax", "Stock-plan site (Merrill, E*Trade, Fidelity, Schwab)", "salary", ["rsu"], "act:17(1)(d); rules:15(6)"],
  ["Stock awards", "planStatement", "Annual award / plan statement (calendar year)", "Grants, vests and unvested balance", "Stock-plan site", "other", ["rsu"], "act:263(2)(b)(ii)"],
  ["Stock awards", "brokerStatements", "Brokerage statements – every month or quarter of the year", "Sales, dividends, foreign tax withheld, peak and 31-Dec values", "Stock-plan broker", "cg", ["rsu"], "rules:206"],
  ["Stock awards", "ttbr", "SBI TT buying rates for the needed dates", "USD → INR conversion (last day of the month before each event)", "SBI forex card rates archive", "cg", ["rsu", "foreignStocks"], "rules:206"],

  ["Foreign shares", "fsTaxReport", "Broker's tax report (capital gains, dividends, Schedule FA sheet)", "Sales, dividends, US tax withheld, foreign-asset details", "INDmoney / Vested / other app → Tax reports", "other", ["foreignStocks"], "act:263(2)(b)(ii)"],
  ["Foreign shares", "fsHoldings", "Holdings statement as of 31 December", "Closing values for the foreign-asset schedule", "Same app → Statements", "other", ["foreignStocks", "rsu"], "act:263(2)(b)(ii)"],
  ["Foreign shares", "form44", "Form No. 44 (old Form 67) – file before the return", "Needed to claim credit for US tax withheld", "You file it on the e-filing portal", "checklist", ["foreignStocks", "rsu"], "rules:76"],

  ["Indian investments", "taxPnl", "Broker tax P&L / capital-gains statement", "Every sale with buy and sell dates and values", "Zerodha / Groww / Upstox console → Tax P&L", "cg", ["indianInvest"], "act:67"],
  ["Indian investments", "cas", "Mutual-fund Consolidated Account Statement (CAMS / KFintech) with capital gains", "Funds bought outside your broker", "camsonline.com / kfintech.com", "cg", ["indianInvest"], "act:67"],
  ["Indian investments", "dividends", "Dividend statement", "Indian dividends (taxable at slab rates)", "Broker / registrar / AIS", "other", ["indianInvest"], "act:92(2)(a)"],

  ["Property and home loan", "saleDeed", "Agreement for sale and registered sale deed", "Price, stamp-duty value, agreement and registration dates, co-owners' shares", "Your documents / sub-registrar", "property", ["property", "boughtProperty", "soldProperty"], "act:92(4)(a)"],
  ["Property and home loan", "propertyReceipts", "Builder receipts, GST invoices, stamp duty and registration receipts", "Cost of acquisition; stamp duty also counts under s.123 (old regime)", "Builder / registration office", "property", ["boughtProperty"], "act:72(1)(b)"],
  ["Property and home loan", "form141", "Form No. 141 challans and Form No. 132 issued to the seller", "Proof that 1% TDS on the purchase was deposited", "TIN-NSDL / e-filing portal", "property", ["boughtProperty"], "act:393; rules:218"],
  ["Property and home loan", "possession", "Possession letter / completion or occupancy certificate", "Decides when pre-construction interest starts", "Builder", "property", ["homeLoan", "boughtProperty"], "act:22(1)(c)"],
  ["Property and home loan", "loanCert", "Home-loan interest certificate and loan account statement", "Interest and principal by year, pre-construction interest, co-borrowers", "Lender's customer portal", "property", ["homeLoan"], "act:22"],
  ["Property and home loan", "rentIncome", "Rent agreement, rent received, municipal tax receipts", "Income from a let-out house", "Your records", "property", ["letOut"], "act:21"],
  ["Property and home loan", "soldPropertyDocs", "Sale deed, purchase and improvement bills, reinvestment proofs", "Capital gain on the sale and exemptions (ss.82 / 85 / 86)", "Your records", "cg", ["soldProperty"], "act:82"],

  ["Deductions (old regime)", "healthIns", "Health-insurance premium receipts (self, family, parents) with policy period", "s.126 – multi-year policies are spread across the years", "Insurer", "deductions", ["deductions"], "act:126"],
  ["Deductions (old regime)", "s123docs", "PPF, ELSS, life insurance, tuition fees, principal repaid statements", "s.123 – up to ₹1.5 lakh", "Bank / AMC / insurer / school", "deductions", ["deductions", "homeLoan"], "act:123"],
  ["Salary", "nps", "NPS transaction statement, if you have NPS", "Your employer's contributions (both regimes) and your own (old regime)", "NPS site (Protean / KFintech / CAMS)", "salary", ["deductions", "salary"], "act:124"],
  ["Deductions (old regime)", "donations", "Donation receipts (Form No. 10BE)", "s.133 donations", "The charity", "deductions", ["deductions"], "act:133"],

  ["Other income and taxes", "interestCerts", "Bank interest certificates (savings and deposits)", "Interest income; bank TDS", "Bank net-banking", "other", ["interest"], "act:92(1)"],
  ["Other income and taxes", "challans", "Advance-tax and self-assessment challans (CIN)", "Taxes you paid yourself", "Bank / e-filing portal → e-Pay tax", "taxes", ["taxPaid"], "act:404"],
  ["Other income and taxes", "otherTds", "Form No. 131 and other TDS certificates", "TDS on interest, rent, etc.", "Bank / payer", "taxes", ["interest"], "rules:215"],
  ["Other income and taxes", "crypto", "Crypto exchange statements", "VDA gains (30%, no set-off)", "Exchange → Tax report", "cg", ["crypto"], "act:194"],
];

const PAGE_NAMES = { profile: "About the person", salary: "Salary & RSUs", property: "House property", cg: "Capital gains", other: "Other & foreign income", deductions: "Deductions", taxes: "Taxes paid", checklist: "Checklist" };

export function situationsOf(r) {
  const s = { ...(r.situations || {}) };
  for (const [k, , def] of SITUATIONS) if (s[k] === undefined && def) s[k] = true;
  // infer from data already entered
  if (r.salary.employers.length) s.salary = s.salary ?? true;
  if (r.rsuVests.length) s.rsu = s.rsu ?? true;
  if (r.houseProperties.length) s.property = s.property ?? true;
  if (r.houseProperties.some((p) => p.interest || p.preConstructionInterest)) s.homeLoan = s.homeLoan ?? true;
  if (r.houseProperties.some((p) => p.purchase?.consideration >= 5000000)) s.boughtProperty = s.boughtProperty ?? true;
  if (r.capitalGains.transactions.some((t) => !t.foreign)) s.indianInvest = s.indianInvest ?? true;
  if (r.salary.rent?.monthlyRent) s.rent = s.rent ?? true;
  return s;
}

export const neededDocs = (r) => {
  const s = situationsOf(r);
  return DOCS.filter((d) => !d[6] || d[6].some((k) => s[k]));
};

export function docProgress(r) {
  const need = neededDocs(r);
  const st = r.documents || {};
  const have = need.filter((d) => st[d[1]] === "have" || st[d[1]] === "na").length;
  return { have, total: need.length };
}

export function situationsCard() {
  const r = store.ret, s = situationsOf(r);
  return card("What applies to this person?", h("div", { class: "situations" },
    SITUATIONS.map(([k, label]) => h("label", { class: `pill ${s[k] ? "on" : ""}` },
      h("input", { type: "checkbox", checked: !!s[k], onchange: (e) => store.update((x) => { x.situations = { ...(x.situations || {}), [k]: e.target.checked }; }) }),
      label))),
    { sub: "Tick everything that applies. The document list and the pages you need follow from this." });
}

export function documentsView() {
  const r = store.ret, st = r.documents || {};
  const need = neededDocs(r);
  const { have, total } = docProgress(r);
  const groups = [...new Set(need.map((d) => d[0]))];
  const set = (id, v) => store.update((x) => { x.documents = { ...(x.documents || {}), [id]: x.documents?.[id] === v ? undefined : v }; });
  const asText = () => groups.map((g) => `${g}\n` + need.filter((d) => d[0] === g).map((d) => `  [${st[d[1]] === "have" ? "x" : st[d[1]] === "na" ? "-" : " "}] ${d[2]} – from: ${d[4]}`).join("\n")).join("\n\n");
  return h("div", {},
    h("div", { class: "page-head" }, h("h1", {}, "Documents"),
      h("p", { class: "sub" }, `Everything needed to work out ${store.person.name}'s return for tax year ${store.year}. Mark each one as you collect it.`)),
    situationsCard(),
    lastYearCard(r),
    h("div", { class: "progress-row" },
      h("div", { class: "progress" }, h("div", { class: "progress-bar", style: `width:${total ? (100 * have / total).toFixed(0) : 0}%` })),
      h("span", {}, h("strong", {}, `${have} of ${total}`), " ready"),
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => window.print() }, "Print list"),
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => navigator.clipboard.writeText(asText()).then(() => toast("Checklist copied – paste it in a message")) }, "Copy as text")),
    groups.map((g) => card(g, h("div", { class: "doc-list" }, need.filter((d) => d[0] === g).map(([, id, title, what, where, page, , cite]) =>
      h("div", { class: `doc ${st[id] || ""}` },
        h("div", { class: "doc-main" },
          h("div", { class: "doc-title" }, title, " ", citeChips(cite)),
          h("div", { class: "doc-what" }, what),
          h("div", { class: "doc-where" }, h("span", { class: "muted" }, "Where: "), where, h("span", { class: "muted" }, " · Used on: "), h("a", { href: `#/${page}` }, PAGE_NAMES[page] || page))),
        h("div", { class: "doc-actions" },
          h("button", { class: `btn btn-sm ${st[id] === "have" ? "btn-primary" : "btn-ghost"}`, onclick: () => set(id, "have") }, st[id] === "have" ? "✓ Have it" : "Have it"),
          h("button", { class: `btn btn-sm ${st[id] === "na" ? "btn-secondary" : "btn-ghost"}`, onclick: () => set(id, "na") }, "Not needed"))))))));
}

function lastYearCard(r) {
  const py = r.priorYear || {}, i = py.itr, f = py.form16;
  const checks = priorYearChecks(r);
  return card("Last year's return", h("div", {},
    h("p", { class: "muted" }, "Import last year's filed ITR, and its Form 16 too. The tool copies losses carried forward and checks last year against this year (foreign assets, property, regime)."),
    h("div", { class: "row" }, importButtons.itr(), importButtons.form16()),
    i ? h("table", { class: "kv", style: "margin-top:.8rem" },
      [["Form / year", `${i.form} · AY ${i.assessmentYear} · filed ${i.filed}`], ["Regime used", i.regime], ["Gross total income", inr(i.grossTotal)], ["Total income", inr(i.totalIncome)],
       ["Tax", inr(i.netTax)], [i.refund ? "Refund" : "Paid with return", inr(i.refund || i.payable)],
       ["Losses carried forward", `House property ${inr(i.carryForward.hpLoss)} · short-term ${inr(i.carryForward.stcl)} · long-term ${inr(i.carryForward.ltcl)}`],
       ["Schedule FA (foreign assets)", i.scheduleFaEmpty ? "Empty" : `${i.faRows} entries`]].map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", { class: "num" }, v)))) : null,
    f ? h("p", { class: "muted" }, `Form 16 for ${f.taxYear}: salary ${inr(f.salary17_1)}, perquisites ${inr(f.perquisites)}, employer NPS ${inr(f.employerNps)}, TDS ${inr(f.tds)}.`) : null,
    checks.map((w) => callout(w.level === "bad" ? "warn" : w.level === "warn" ? "warn" : "info", w.msg, " ", citeChips(w.cite)))));
}
