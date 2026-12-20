// File ITR: four steps from your details to a filed return. The forms inside each section are the same ones the single
// pages use, so a figure typed in either place is the same figure. The app does not submit anything: the last step
// hands over to the e-filing portal and records the date.
import { store } from "./store.js";
import { h, inr, icon, chip, tip, fold, field, grid, card, toast, callout, citeChips, dobError } from "./ui.js";
import { compareRegimes, regimeInUse, npsOnTop } from "./engine/compute.js";
import { ACT } from "./engine/rates.js";
import * as V from "./views.js";
import { situationsCard } from "./documents.js";
import { missingIn } from "./guide.js";
import { today, previewDate, yearStatus, forFiling, daysBetween, daysLeft, dayMonth, shortDate, dayMonthYear } from "./calendar.js";
import { returnForm } from "./form.js";
import { regimePill, regimePicker, hasFigures } from "./home.js";

export const STEPS = ["Your details", "Income and Form 130", "Deductions", "Summary and filing"];
const R = () => store.ret;
const num = (v) => Number(v) || 0;
const sum = (a, f) => (a || []).reduce((t, x) => t + num(f(x)), 0);

// How far the return is. A step counts as done when nothing it needs is missing and the person has moved past it.
export function fileProgress(r = R()) {
  const past = r.guide?.fileStep || 0, filed = !!r.filing?.filedOn, issues = V.aisRows(r).filter((x) => x.open).length;
  const missing = [missingIn("about", r), hasFigures(r) ? ["salary", "rsu", "property", "foreign"].flatMap((k) => missingIn(k, r)) : [{ label: "Add your income" }], [], []];
  const done = [filed || (!missing[0].length && past >= 1), filed || (!missing[1].length && !issues && past >= 2), filed || past >= 3, filed];
  return { done, missing, issues, next: Math.max(0, done.findIndex((d) => !d)) };
}

// ------------------------------------------------------------------ step 1
function details(form) {
  return [intro("Check your details", "They decide your tax slabs, your limits and which form you use."),
    card(null, grid(
      field({ path: "profile.name", label: "Name as on PAN", type: "text", required: true }),
      field({ path: "profile.pan", label: "PAN", type: "text", placeholder: "ABCDE1234F", help: "Stays on this computer. It also opens your tax statement PDF.", required: V.panError }),
      field({ path: "profile.dob", label: "Date of birth", type: "date", required: dobError }),
      field({ path: "profile.city", label: "City you live in", type: "text", required: true }))),
    h("section", { class: "card pad" }, h("div", { class: "card-top" }, h("h2", {}, "Your form"), chip("quiet", form.form)),
      h("p", {}, form.form === "ITR-1" ? "ITR-1 is the simplest form, made for salaried people with income up to ₹50 lakh." : `ITR-2, because ${form.why.join("; ")}.`),
      h("p", { class: "muted" }, form.form === "ITR-1" ? "Use ITR-2 instead if you are a company director, held unlisted shares or have a bank account abroad. " : "", "Freelance or business income needs ITR-3 or ITR-4. This app doesn't cover those yet.", citeChips("rules:164"))),
    folds(fold({ id: "f-more", title: "Residence, employer and disability", sub: "Change these only if they apply", body: () => grid(
      field({ path: "profile.residency", label: "Residential status", type: "select", options: [["ROR", "Resident and ordinarily resident"], ["RNOR", "Resident but not ordinarily resident"], ["NR", "Non-resident"]], cite: "act:6" }),
      field({ path: "profile.employerType", label: "Employer type", type: "select", options: [["private", "Private / other"], ["govt", "Central or State Government"]] }),
      field({ path: "profile.disability", label: "Disability (self)", type: "select", options: [["none", "None"], ["normal", "Disability (40%+)"], ["severe", "Severe disability (80%+)"]], cite: "act:154" })) }),
    fold({ id: "f-sit", title: "What applies to you", sub: "Decides which documents and sections you see", body: () => situationsCard() }))];
}

// ------------------------------------------------------------------ step 2
function sourceCards(r, st, rows) {
  const docs = r.documents || {}, issues = rows.filter((x) => x.open).length, pay = sum(r.salary.employers, (e) => num(e.basic) + num(e.da) + num(e.hra) + num(e.lta) + num(e.bonus) + num(e.otherAllowances) + num(e.perquisites) + num(e.rsuPerquisite) + num(e.esppPerquisite) + num(e.leaveEncashment) + num(e.profitsInLieu) + npsOnTop(e));
  const interest = num(r.otherSources.savingsInterest) + num(r.otherSources.depositInterest) + num(r.otherSources.otherInterest);
  const has130 = docs.form130 === "have", has168 = !!r.ais?.kind, hasInt = docs.interestCerts === "have";
  const one = (title, status, text, foot, act) => h("article", { class: "card pad source" }, h("div", { class: "card-top" }, h("h3", {}, title), status), h("p", { class: "muted" }, text), h("div", { class: "source-foot" }, foot ? h("span", { class: "muted tiny" }, foot) : null, act));
  return h("div", { class: "bento" },
    one("Form 130", has130 ? chip("ok", "Added") : st.early ? chip("quiet", `Due by ${shortDate(st.form130)}`) : chip("warn", "Not added"), "Salary and the tax taken from it, from your employer. Was Form 16.",
      pay ? `${inr(pay)} salary${has130 ? "" : ", as typed or from payslips"}` : "No salary yet", V.importButtons.form16(has130 ? "Upload again" : "Upload Form 130")),
    one(["Form 168 ", tip("Form 168", "Annual Information Statement. It lists the tax paid in your name and what banks, employers and brokers reported about you. It replaces AIS and Form 26AS.")],
      has168 ? (issues ? chip("warn", `${issues} to review`) : chip("ok", "Matches")) : st.stage === "during" || st.stage === "before" ? chip("quiet", "Filling up") : chip("warn", "Not added"),
      "Tax paid and income others reported about you. Was AIS and Form 26AS.", has168 ? `Read on ${V.fmtDate(r.ais.at)}` : st.early ? "Complete around June" : "Download it from the e-filing portal", V.importButtons.ais(has168 ? "Upload again" : "Upload Form 168 / AIS")),
    one("Interest certificates", hasInt ? chip("ok", "Added") : st.stage === "during" || st.stage === "before" ? chip("quiet", "After 31 March") : chip("warn", "Not added"), "What your banks say they paid you on savings and deposits.",
      interest ? `${inr(interest)} interest entered` : "No interest entered", V.uploadInto(["otherSources"], "Upload a certificate")));
}
// Taking the department's figure. Interest goes to "other interest", because the statement doesn't say which account it is from.
const TAKE = {
  interest: (x, row) => { x.otherSources.otherInterest = num(x.otherSources.otherInterest) + row.theirs - row.mine; },
  dividends: (x, row) => { x.otherSources.dividendsIndia = row.theirs; },
  refundInterest: (x, row) => { x.otherSources.interestOnRefund = row.theirs; },
  tcs: (x, row) => { x.taxesPaid.tcs = row.theirs; },
};
function mismatches(r, rows) {
  const open = rows.filter((x) => x.open);
  if (!open.length) return null;
  const tax = (ret) => { const c = compareRegimes(forFiling(ret)); return c[regimeInUse(ret, c)].summary; }, now = tax(r);
  return h("section", { class: "card mismatch", "aria-label": "Mismatches" }, h("h2", {}, "Which amount is right?"),
    h("p", { class: "muted" }, "The tax department has more than you entered. Unexplained gaps are the most common reason for a notice."),
    open.map((x) => {
      let effect = "";
      if (TAKE[x.k]) { const t = structuredClone(r); TAKE[x.k](t, x); const d = Math.round(tax(t).payable - now.payable); effect = d > 0 ? `${inr(d)} more tax` : d < 0 ? `${inr(-d)} less to pay` : "No change in tax"; }
      const take = () => { store.update((y) => TAKE[x.k](y, x), "Form 168 figure used"); toast(x.k === "interest" ? `Added ${inr(x.theirs - x.mine)} under Other interest.` : `${x.label} is now ${inr(x.theirs)}.`); };
      const keep = () => { store.update((y) => { y.ais = { ...y.ais, kept: { ...(y.ais.kept || {}), [x.k]: x.theirs } }; }, "Own figure kept over Form 168"); toast("Kept yours. If Form 168 is wrong, give feedback on the portal before filing."); };
      return h("div", { class: "mis" }, h("div", { class: "mis-head" }, h("b", {}, x.label), h("span", { class: "muted" }, effect)),
        h("div", { class: "mis-opts" },
          TAKE[x.k] ? h("button", { class: "opt", onclick: take }, h("span", {}, "Use the tax department's (Form 168)"), h("b", {}, inr(x.theirs)))
            : h("a", { class: "opt", href: `#/${x.page}` }, h("span", {}, "Tax department says. Add what's missing"), h("b", {}, inr(x.theirs))),
          h("button", { class: "opt", onclick: keep }, h("span", {}, "Keep yours"), h("b", {}, inr(x.mine)))));
    }));
}
const hpNoteShort = (s, pick) => (pick === "new" ? `Loss of ${inr(-s.hp)}: none counts in the New regime` : -s.hpCounted < -s.hp ? `Loss of ${inr(-s.hp)}: ${inr(-s.hpCounted)} counts this year` : `Loss of ${inr(-s.hp)}: all of it counts`);
function income(r, st, s, pick) {
  const rows = V.aisRows(r), n = r.salary.employers.length, houses = r.houseProperties.length, sales = r.capitalGains.transactions.length, paid = s.credits + s.advance + s.selfAssessment;
  const open = rows.filter((x) => x.open).length, plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  return [intro("Your income", st.early ? "Estimates for now. Real documents replace them as they arrive." : open ? `${plural(open, "amount needs", "amounts need")} a quick look.` : "Upload your documents, or open a section and type."),
    sourceCards(r, st, rows), mismatches(r, rows),
    folds(
      fold({ id: "i-salary", title: "Salary", sub: n ? plural(n, "employer", "employers") : "Not added yet", value: inr(s.salaryIncome), body: () => embed(V.salary()) }),
      fold({ id: "i-other", title: "Interest, dividends and other income", sub: "Banks, funds, family pension, income from abroad", value: inr(s.os), body: () => embed(V.otherIncome()) }),
      fold({ id: "i-house", title: "House and home loan", sub: !houses ? "None" : s.hp < 0 ? hpNoteShort(s, pick) : plural(houses, "home", "homes"), value: inr(s.hpCounted), body: () => embed(V.property()) }),
      fold({ id: "i-cg", title: "Shares, funds and other sales", sub: sales ? plural(sales, "sale", "sales") : "Nothing sold", value: inr(s.cg), body: () => embed(V.capitalGains()) }),
      fold({ id: "i-paid", title: "Tax already paid", sub: "TDS, TCS, advance tax and challans", value: inr(paid), body: () => embed(V.taxesPaid()) }))];
}

// ------------------------------------------------------------------ step 3
function deductions(r, c, pick) {
  const u = V.deductionUse(r), d = r.deductions || {}, k = V.deductionCards(r), rent = r.salary.rent || {}, old = pick === "old", only = () => (old ? null : chip("quiet", "Old regime only"));
  const left = (used, cap) => (used >= cap ? "the limit is reached" : `${inr(cap - used)} of ${inr(cap)} is unused`);
  const nps = sum(r.salary.employers, (e) => e.employerNps), health = u.selfUsed + u.parUsed;
  const given = sum(Object.values(d.s133 || {}), (v) => v), other = num(d.s129) + num(d.s130) + num(d.s128) + (d.s127 ? ACT.deductions.s127[d.s127] : 0);
  return [intro("Your deductions", old ? "You're on the Old regime, so these lower your tax." : c.oldAvailable ? "You're on the New regime, so most of these don't change your tax. They are kept to check which regime is cheaper." : "A late return must use the New regime, so most of these don't count."),
    folds(
      fold({ id: "d-invest", title: "Savings and investments", label: only(), sub: `Section 123, was 80C: ${left(u.basket, ACT.deductions.s123.cap)}`, value: inr(u.basket), startOpen: old, body: () => k.invest() }),
      fold({ id: "d-health", title: "Health insurance", label: only(), sub: "Section 126, was 80D: you and family, and parents", value: inr(health), body: () => k.health() }),
      fold({ id: "d-rent", title: "Rent you pay", label: only(), sub: num(rent.monthlyRent) ? `${inr(rent.monthlyRent)} a month, ${num(rent.months || 12)} months` : "HRA, or section 134 (was 80GG) without HRA", value: inr(num(rent.monthlyRent) * num(rent.months || 12)), body: () => V.rentCard(r) }),
      fold({ id: "d-nps", title: "Pension (NPS) from your employer", label: chip("ok", "Both regimes"), sub: "Section 124, was 80CCD(2). Change it under Salary", value: inr(nps), body: () => h("p", {}, "Your employer's NPS contribution is entered with your salary. ", h("a", { href: "#/salary" }, "Open Salary")) }),
      fold({ id: "d-other", title: "Education loan, illness and disability", label: only(), sub: "Sections 127 to 131", value: inr(other), body: () => k.other() }),
      fold({ id: "d-give", title: "Donations", label: only(), sub: "Section 133, was 80G", value: inr(given), body: () => k.donations() }))];
}

// ------------------------------------------------------------------ step 4
function slabRows(s, pick) {
  if (pick !== "new") return null;
  let from = 0, rest = s.normalIncome; const out = [];
  for (const [upto, bp] of ACT.newRegimeSlabs.slabs) {
    const width = upto === null ? Infinity : upto - from, part = Math.max(0, Math.min(rest, width));
    if (part > 0) out.push([upto === null ? `Above ${inr(from)} at ${bp / 100}%` : `${inr(from)} to ${inr(upto)} at ${bp / 100}%`, part * bp / 10000]);
    rest -= part; from = upto;
  }
  return out;
}
const line = (l, v, cls = "") => h("div", { class: `line ${cls}` }, h("span", {}, l), h("b", {}, v));
function summary(r, st, c, pick, s, form, fp) {
  const back = s.payable < 0, missing = fp.missing.flat(), slabs = slabRows(s, pick), preview = !!previewDate();
  const result = h("section", { class: "card hero" },
    h("div", { class: "hero-main" }, h("div", {}, h("span", { class: "hero-lbl" }, back ? "Refund" : s.payable ? "Tax to pay before filing" : "Nothing more to pay"), h("div", { class: `hero-amt${back ? " good" : ""}` }, inr(Math.abs(s.payable)))), h("div", {}, regimePill(c, pick))),
    h("div", { class: "lines" }, line("Income that is taxed", inr(s.totalIncome)), line("Tax before cess", inr(s.netTax - s.cess + s.ftc + s.relief157)), line("Health and education cess", inr(s.cess)),
      s.ftc + s.relief157 ? line("Foreign tax credit and relief", inr(-(s.ftc + s.relief157))) : null, line("Tax for the year", inr(s.netTax), "strong"),
      s.interest ? line("Interest", inr(s.interest)) : null, s.fee ? line("Late filing fee", inr(s.fee)) : null, line("Already paid or deducted", inr(-(s.credits + s.advance + s.selfAssessment)), "good")));
  const more = folds(
    fold({ id: "s-regime", title: "Change the regime", sub: `You're on ${pick === "new" ? "New" : "Old"}`, body: () => regimePicker(c, pick, (x) => (x.payable < 0 ? `${inr(-x.payable)} comes back` : `${inr(x.payable)} to pay`)) }),
    slabs?.length ? fold({ id: "s-slabs", title: "See the tax on each slab", sub: `New regime rates, tax year ${store.year}. Gains taxed at special rates are not included`, body: () => h("div", { class: "lines" }, slabs.map(([l, v]) => line(l, inr(v)))) }) : null,
    fold({ id: "s-lines", title: "Every line of the calculation", sub: "With the section behind each figure", body: () => h("a", { class: "btn btn-ghost", href: "#/computation" }, "Open both regimes, line by line") }));
  return [st.stage === "filed" ? null : intro("Check and file", "This app doesn't send anything. You enter the figures on the e-filing portal, then note the date here."),
    missing.length && st.stage !== "filed" ? callout("warn", h("strong", {}, `Still needed (${missing.length}): `), missing.slice(0, 6).map((m) => m.label).join(", "), missing.length > 6 ? "…" : "") : null,
    result, more, filing(r, st, s, form, missing, preview)];
}
const todayBox = (id, value, min) => h("input", { id, type: "date", value, min, max: today(), class: "date-box" });
function filing(r, st, s, form, missing, preview) {
  const save = (fn, why, msg) => { store.update((x) => { x.filing = { ...(x.filing || {}) }; fn(x.filing); }, why); toast(msg); };
  const read = (id, min) => { const v = document.getElementById(id)?.value || ""; if (!v || v < min || v > today()) { toast(`Enter a date from ${dayMonthYear(min)} to today.`); return ""; } return v; };
  if (st.stage === "filed") return h("section", { class: "card pad done-card", role: "status" }, h("span", { class: "done-mark" }, icon("check", 30)),
    h("h2", {}, st.verifiedOn ? "Return filed and e-verified" : "Return filed"), h("p", {}, `${form} filed on ${dayMonthYear(st.filedOn)}${st.verifiedOn ? `, verified on ${dayMonthYear(st.verifiedOn)}` : ""}.`),
    st.verifiedOn ? h("p", { class: "muted" }, "Keep the ITR-V acknowledgment with your documents.") : h("div", { class: "row wrap center" }, h("label", { for: "verified-on" }, "E-verified on"), todayBox("verified-on", today(), st.filedOn),
      h("button", { class: "btn btn-primary", disabled: preview, onclick: () => { const v = read("verified-on", st.filedOn); if (v) save((f) => { f.verifiedOn = v; }, "Marked as e-verified", "E-verified. All done."); } }, "Mark as e-verified")),
    h("button", { class: "linklike", onclick: () => save((f) => { delete f.filedOn; delete f.verifiedOn; }, "Filing date removed", "Back to not filed.") }, "Not filed yet? Undo this"));
  const steps = [
    s.payable > 0 ? ["Pay the tax first", `Pay ${inr(s.payable)} on the portal under e-Pay Tax as self-assessment tax. Then add the challan under Tax already paid in step 2.`] : null,
    ["Open the return worksheet", `It lists every figure in the order ${form} asks for them.`],
    ["File on the e-filing portal", `Log in at incometax.gov.in, choose ${form} for tax year ${store.year}, and compare its total with this page before you submit.`],
    ["E-verify", "With an Aadhaar OTP, net banking or a bank account code."]].filter(Boolean);
  const early = st.stage === "during" || st.stage === "before";
  return h("section", { class: "card pad" }, h("h2", {}, "File it on the portal"),
    h("ol", { class: "howto" }, steps.map(([t, d]) => h("li", {}, h("b", {}, t), h("span", { class: "muted" }, d)))),
    h("div", { class: "row wrap" }, h("a", { class: "btn btn-primary", href: "#/worksheet" }, "Open the return worksheet"), h("a", { class: "btn btn-ghost", href: "#/checklist" }, "Filing checklist")),
    h("div", { class: "mark-filed" }, early ? h("p", { class: "muted" }, `You can file after ${dayMonthYear(st.end)}. Come back here then to note the date.`)
      : st.stage === "closed" ? h("p", { class: "muted" }, `The last day for this return was ${dayMonthYear(st.lastDay)}. If you filed before then, enter the date.`) : null,
    early ? null : h("div", { class: "row wrap" }, h("label", { for: "filed-on" }, "Already filed? Date"), todayBox("filed-on", today(), `${st.end.slice(0, 4)}-04-01`),
      h("button", { class: "btn btn-secondary", disabled: preview, title: preview ? "Not while previewing another date" : null, onclick: () => { const v = read("filed-on", `${st.end.slice(0, 4)}-04-01`); if (v) save((f) => { f.filedOn = v; }, "Marked as filed", "Marked as filed. Now e-verify it."); } }, "Mark as filed"))));
}

// ------------------------------------------------------------------ the page
const intro = (title, text) => h("div", { class: "step-intro" }, h("h2", {}, title), h("p", {}, text));
const folds = (...x) => h("div", { class: "fold-list" }, x);
const embed = (page) => { page.querySelector(".page-head")?.remove(); return page; };

export function file(rest = []) {
  const r = R(), st = yearStatus(store.year, today(), r.filing), c = V.results(), pick = regimeInUse(r, c), s = c[pick].summary, form = returnForm(r, s), fp = fileProgress(r);
  const asked = Number(rest[0]), at = asked >= 1 && asked <= 4 ? asked - 1 : st.stage === "filed" ? 3 : fp.next;
  const go = (k) => { if (k > at) store.update((x) => { x.guide = { ...(x.guide || {}), fileStep: Math.max(x.guide?.fileStep || 0, at + 1) }; }); location.hash = `#/file/${k + 1}`; };
  const dueChip = { before: ["quiet", "Not started"], during: ["quiet", "Opens after 31 March"], filed: ["ok", `Filed ${shortDate(st.filedOn || st.now)}`], closed: ["warn", "Closed"],
    late: ["warn", `Late, closes ${shortDate(st.lastDay)}`] }[st.stage] || ["warn", `Due ${shortDate(st.due)}, ${daysLeft(daysBetween(st.now, st.due))}`];
  const note = st.stage === "during" ? `Tax year ${store.year} is still running, so these are full-year estimates. Fill in what you can now, and file after ${dayMonthYear(st.end)}.`
    : st.stage === "prep" && r.documents?.form130 !== "have" ? `Form 130 isn't here yet. Your employer must give it to you by ${dayMonth(st.form130)}. Until then, use your payslips.` : "";
  const body = [() => details(form), () => income(r, st, s, pick), () => deductions(r, c, pick), () => summary(r, st, c, pick, s, form.form, fp)][at]();
  return h("div", { class: "file" },
    h("header", { class: "file-top" }, h("h1", {}, `File ${form.form}`), h("span", {}, `Tax year ${store.year}`, chip(...dueChip))),
    h("nav", { "aria-label": "Filing steps" }, h("ol", { class: "stepper" }, STEPS.map((t, i) => h("li", { class: `${i === at ? "at" : ""} ${fp.done[i] ? "done" : ""}` },
      h("a", { href: `#/file/${i + 1}`, "aria-current": i === at ? "step" : null, "aria-label": `Step ${i + 1}: ${t}${fp.done[i] ? ", done" : ""}` }, h("span", { class: "bar", "aria-hidden": "true" }), h("span", { class: "step-name" }, fp.done[i] ? icon("check", 16) : null, `${i + 1}. ${t}`))))), h("p", { class: "step-now" }, `Step ${at + 1} of 4: ${STEPS[at]}`)),
    note ? h("p", { class: "note", role: "note" }, note) : null, body,
    h("footer", { class: "file-foot" }, h("span", {}, st.stage === "filed" ? (s.payable < 0 ? "Refund " : "Balance ") : s.payable < 0 ? "Estimated refund " : "Estimated to pay ", h("b", { class: s.payable < 0 ? "good" : "", "aria-live": "polite" }, inr(Math.abs(s.payable)))),
      h("span", { class: "row" }, at ? h("button", { class: "btn btn-ghost", onclick: () => go(at - 1) }, "Back") : null, at < 3 ? h("button", { class: "btn btn-primary", onclick: () => go(at + 1) }, "Continue", icon("arrow", 18)) : h("a", { class: "btn btn-primary", href: "#/" }, "Back to Home"))));
}
