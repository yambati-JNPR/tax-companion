// "What should I do?" – regime recommendation and tax-saving options.
// Every saving is computed by re-running the full computation with the change applied, so it already
// reflects slabs, surcharge (and marginal relief), cess and caps. Nothing here is investment advice.
import { forFiling } from "./calendar.js";
import { store } from "./store.js";
import { h, inr, card, citeChips, callout } from "./ui.js";
import { compareRegimes } from "./engine/compute.js";
import { ACT, FINANCE_DEFAULTS } from "./engine/rates.js";
import { regimeBars, whatIf } from "./interactive.js";

const n = (v) => Number(v) || 0;
const cost = (s) => s.netTax + s.interest;
const best = (c) => (c.oldAvailable ? Math.min(cost(c.old.summary), cost(c.new.summary)) : cost(c.new.summary));
const what = (c) => c.better;

function tryChange(r, base, apply) {
  const x = structuredClone(r);
  apply(x);
  const c = compareRegimes(forFiling(x));
  return { saving: Math.round(best(base) - best(c)), regime: what(c), c };
}

const ded = (res, code) => (res.summary.deductionsList || []).filter((d) => d.code === code).reduce((a, d) => a + d.amount, 0);
const lineAmt = (res, re) => res.lines.filter((l) => re.test(l.label)).reduce((a, l) => a + l.amount, 0);

export function regimeReasons(r, c) {
  const o = c.old.summary, w = c.new.summary;
  const hra = -lineAmt(c.old, /^HRA exempt/);
  const rows = [];
  if (hra) rows.push(["HRA exemption", hra, "old", "rules:279"]);
  const hpGap = o.hpCounted - w.hpCounted;
  if (hpGap < 0) rows.push(["Home-loan interest / house-property loss set off against salary", -hpGap, "old", "act:22(2); act:109(1)(b)"]);
  if (o.deductions - w.deductions > 0) rows.push(["Deductions (ss.123–154) beyond what the new regime allows", o.deductions - w.deductions, "old", "act:123-154"]);
  rows.push(["Higher standard deduction", ACT.standardDeduction.new - ACT.standardDeduction.old, "new", ACT.standardDeduction.cite]);
  rows.push(["Lower slab rates and a 25% surcharge cap", null, "new", "act:202(1); finance:3(4)(b) Table Sl. 10"]);
  // break-even: how much more deduction the old regime would need (or could lose) to tie
  const t = tryChange(r, c, (x) => { x.deductions.s133 = { ...(x.deductions.s133 || {}), full: n(x.deductions.s133?.full) + 100000 }; });
  const marg = (c.old.summary.netTax - t.c.old.summary.netTax) / 100000;
  const gap = c.new.summary.netTax - c.old.summary.netTax; // >0 → old cheaper
  return { rows, marg, gap, breakEven: marg > 0 ? Math.round(Math.abs(gap) / marg) : 0 };
}

export function levers(r, c) {
  const out = [];
  const ty = r.profile.taxYear, end = `31 March ${Number(ty.slice(0, 4)) + 1}`;
  const add = (o) => { if (o.saving >= 100 || o.always) out.push(o); };
  const emp = r.salary.employers[0];
  const basic = r.salary.employers.reduce((a, e) => a + n(e.basic) + n(e.da), 0);

  const s123 = ded(c.old, "123"), head123 = ACT.deductions.s123.cap - s123;
  if (head123 > 0) add({ ...tryChange(r, c, (x) => { x.deductions.s123.other = n(x.deductions.s123.other) + head123; }),
    title: `Fill section 123 – ₹${head123.toLocaleString("en-IN")} of room left`, regimeOnly: "old", by: end,
    how: "Counts: PPF, ELSS, life-insurance premium, EPF/VPF, children's tuition, home-loan principal, stamp duty and registration paid this year on your house, 5-year tax-saver deposit, NSC, Sukanya Samriddhi.", cite: "act:123; Schedule XV" });

  const nps = ded(c.old, "124(3)"), headNps = ACT.deductions.s124_3.cap - nps;
  if (headNps > 0) add({ ...tryChange(r, c, (x) => { x.deductions.s123.npsSelf = n(x.deductions.s123.npsSelf) + headNps; }),
    title: `Own NPS contribution – ₹${headNps.toLocaleString("en-IN")}`, regimeOnly: "old", by: end,
    how: "Over and above section 123. Money is locked until 60, with partial withdrawals allowed for set reasons.", cite: "act:124(3)" });

  if (emp && basic) {
    const curNps = r.salary.employers.reduce((a, e) => a + n(e.employerNps), 0);
    const npsPct = ACT.salary.employerNpsPct;
    const target = Math.round(basic * npsPct.new / 10000);
    if (target > curNps) add({ ...tryChange(r, c, (x) => { const e = x.salary.employers[0]; const d = target - curNps; e.employerNps = n(e.employerNps) + d; if (!e.npsInPay) e.otherAllowances = Math.max(0, n(e.otherAllowances) - d); }),
      title: `Ask your employer to route ₹${(target - curNps).toLocaleString("en-IN")} more of your pay into NPS`, by: "Next payroll window (usually start of the year)",
      how: `Same cost to the company: part of the special allowance becomes employer NPS. Deductible up to ${npsPct.new / 100}% of basic in the new regime and ${npsPct.old / 100}% in the old (today ${inr(curNps)}). Employer PF + NPS + superannuation over ₹7.5 lakh a year becomes taxable.`, cite: "act:124(1),(2); act:17(1)(h)" });
  }

  const d126 = r.deductions.s126 || {};
  if (!n(d126.selfPremium)) add({ ...tryChange(r, c, (x) => { x.deductions.s126 = { ...(x.deductions.s126 || {}), selfPremium: 25000, selfPremiumYears: 1 }; }),
    title: "Health insurance for yourself, spouse and children", regimeOnly: "old", by: end,
    how: "Up to ₹25,000 a year (₹50,000 if you or your spouse is 60+). Preventive check-ups up to ₹5,000 count within this.", cite: "act:126" });

  const s = c[what(c)].summary;
  if (s.i424 + s.i425 > 0) out.push({ saving: s.i424 + s.i425, title: "Avoid interest for paying tax late", by: `${end.replace("31", "15")} for the last advance-tax instalment`,
    how: "Give your employer the other income (capital gains, interest, dividends) so it is taxed in the remaining salary months, or pay advance tax. TDS deducted by 31 March counts in full.", cite: "act:392(4)(a)(iv); act:424; act:425", regime: what(c) });

  const ltcgLeft = Math.round(ACT.cg.ltcgEquitySTT.exemption - n(s.ltcg198Exempt));
  if ((r.capitalGains.transactions.length || r.situations?.indianInvest) && ltcgLeft >= 1000) out.push({ saving: Math.round(ltcgLeft * (ACT.cg.ltcgEquitySTT.rate / 1e4) * (1 + FINANCE_DEFAULTS.surchargeCapSpecialIncome / 1e4) * (1 + FINANCE_DEFAULTS.cess / 1e4)), upTo: true, title: `Use the ₹1.25 lakh tax-free long-term gain on equity – ₹${ltcgLeft.toLocaleString("en-IN")} unused`, by: end,
    how: "Equity shares and equity funds held over 12 months: the first ₹1.25 lakh of long-term gain each year is tax-free. Selling and buying back resets your cost higher, so later gains are smaller. Check exit loads and the time out of the market.", cite: "act:198(2); act:2(101)" });

  const ftc = (r.foreignIncome || []).reduce((a, f) => a + n(f.foreignTaxInr), 0);
  if (ftc) out.push({ saving: Math.round(ftc), always: true, title: "Keep the credit for US tax already withheld", by: "Before you file the return",
    how: "File Form No. 44 (earlier Form 67) on the e-filing portal before the return, otherwise the foreign tax credit can be refused.", cite: "rules:76" });

  const p = (r.houseProperties || []).find((x) => n(x.share) && n(x.share) < 100 && n(x.interest));
  if (p) out.push({ saving: 0, always: true, title: "The co-owner can claim their share of the home loan too", by: "Their own return",
    how: `You own ${p.share}%. A co-owner who is also a co-borrower and pays the EMI claims their share of interest and principal in their own return, under their own limits.`, cite: "act:22; act:123" });

  return out.sort((a, b) => b.saving - a.saving);
}

const PLACES = [
  ["PPF", "s.123 (old regime)", "Interest tax-free", "15 years; partial withdrawal from year 7", "act:123"],
  ["ELSS (tax-saver equity fund)", "s.123 (old regime)", "Gains over ₹1.25 lakh a year taxed at 12.5% (long-term)", "3 years", "act:123; act:198"],
  ["NPS (your own)", "s.124(3) ₹50k + s.123 (old regime)", "Grows untaxed; rules apply at withdrawal", "Until 60", "act:124"],
  ["NPS (through employer)", "s.124(1) – both regimes", "Same as above", "Until 60", "act:124(1),(2)"],
  ["Equity shares / equity funds", "None", "Held > 12 months: 12.5% on gains above ₹1.25 lakh; ≤ 12 months: 20%", "None", "act:2(101); act:196; act:198"],
  ["Debt funds, gold / silver / international fund of funds", "None", "Debt: taxed at slab rate. Gold / international held > 24 months: 12.5%", "None", "act:2(101); act:197"],
  ["Fixed deposits, savings interest", "5-year tax-saver FD under s.123 only", "Interest taxed at your slab rate", "5 years for tax-saver", "act:123; act:92"],
  ["Home-loan prepayment", "Principal counts in s.123 (old regime)", "Saves interest; interest above the ₹2 lakh self-occupied cap gives no tax benefit anyway", "—", "act:22(2)"],
  ["Health insurance", "s.126 (old regime)", "—", "—", "act:126"],
];

export function adviceView() {
  const r = store.ret;
  let c;
  try { c = compareRegimes(forFiling(r)); } catch { return h("div", {}, callout("warn", "Enter income first – then this page shows what to do.")); }
  const reg = what(c);
  const rr = regimeReasons(r, c);
  const lv = levers(r, c);
  const s = c[reg].summary;
  return h("div", {},
    h("div", { class: "page-head" }, h("h1", {}, "What to do"),
      h("p", { class: "sub" }, `Computed from ${store.person.name}'s figures. Each saving is worked out by re-running the full computation with that one change.`)),
    card(c.oldAvailable ? `Choose the ${reg} regime` : "The new regime applies", h("div", {},
      regimeBars(c, { key: "adv" }),
      h("p", { class: "lead" }, `Tax under the ${reg} regime is `, h("strong", {}, inr(c[reg].summary.netTax)), c.oldAvailable ? [`, which is `, h("strong", { class: "pos" }, inr(c.saving)), ` less than the ${reg === "old" ? "new" : "old"} regime.`] : ". The old regime can be chosen only in a return filed by the due date, and the filing date you entered is later."),
      h("table", { class: "kv" }, h("tr", { class: "th" }, h("td", {}, "What makes the difference"), h("td", { class: "num" }, "Amount"), h("td", {}, "Helps")),
        rr.rows.map(([label, amt, side, cite]) => h("tr", {}, h("td", {}, label, " ", citeChips(cite)), h("td", { class: "num" }, amt == null ? "—" : inr(amt)), h("td", {}, h("span", { class: `status ${side === reg ? "done" : "todo"}` }, side))))),
      rr.marg > 0 && c.oldAvailable ? h("p", { class: "muted" }, reg === "old"
        ? `The old regime stays better unless your old-regime deductions fall by about ${inr(rr.breakEven)} (each ₹1 lakh of deduction saves about ${inr(rr.marg * 100000)} at your rate).`
        : `The old regime would need about ${inr(rr.breakEven)} more deductions to win (each ₹1 lakh saves about ${inr(rr.marg * 100000)}).`) : null,
      reg === "old" ? callout("warn", h("strong", {}, "How to choose the old regime: "), `Salaried people choose it in the return itself. It must be a return filed by the due date (${s.dueDate ? new Date(s.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "31 July"}). A belated return goes to the new regime. Tell your employer too, so TDS is deducted on the old regime.`, citeChips("act:202(4)(b); act:263(1)")) : null)),
    whatIf(),
    card("Ways to pay less tax this year", lv.length ? h("div", { class: "doc-list" }, lv.map((o) => h("div", { class: "doc" },
      h("div", { class: "doc-main" },
        h("div", { class: "doc-title" }, o.title, " ", citeChips(o.cite)),
        h("div", { class: "doc-what" }, o.how),
        h("div", { class: "doc-where" }, h("span", { class: "muted" }, "By: "), o.by, o.regimeOnly ? h("span", { class: "muted" }, ` · only in the ${o.regimeOnly} regime`) : null,
          o.regime && o.regime !== reg ? h("span", { class: "warn-text" }, ` · with this, the ${o.regime} regime becomes better`) : null)),
      h("div", { class: "saving" }, o.saving > 0 ? h("div", {}, h("div", { class: "big-sm pos" }, `${o.upTo ? "up to " : ""}${inr(o.saving)}`), h("div", { class: "muted" }, o.always ? "credit kept" : "less tax")) : null)))) : h("p", {}, "Nothing obvious left – the figures already use the main options."),
      { sub: "Sorted by how much each saves. The savings don't simply add up: once you switch regime, the old-regime options stop counting." }),
    card("How the law taxes each place money can go", h("div", {},
      h("table", { class: "kv" }, h("tr", { class: "th" }, h("td", {}, "Where"), h("td", {}, "Deduction when you put money in"), h("td", {}, "Tax on growth / withdrawal"), h("td", {}, "Lock-in")),
        PLACES.map(([w, d, g, l, cite]) => h("tr", {}, h("td", {}, h("strong", {}, w), " ", citeChips(cite)), h("td", {}, d), h("td", {}, g), h("td", {}, l)))),
      callout("info", "This shows only the tax treatment. Which of these suits someone depends on their goals, time horizon and risk, which a tax calculation can't judge. This tool is not a licensed investment adviser; for personal investment advice, see a SEBI-registered investment adviser."))));
}
