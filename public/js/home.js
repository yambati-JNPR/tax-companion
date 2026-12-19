// Home: what the year looks like today, what to do next, and the two regimes side by side.
import { store } from "./store.js";
import { h, inr, icon, chip, tip, fold, toast, citeChips } from "./ui.js";
import { regimeInUse } from "./engine/compute.js";
import { ACT, SUPPORTED_YEARS } from "./engine/rates.js";
import { results, advanceRows, deductionUse, dedupeWarnings, priorYearChecks, complianceWarnings, loadExample, fmtDate, hpNote } from "./views.js";
import { incomeMix, animNum } from "./interactive.js";
import { guideProgress } from "./guide.js";
import { docProgress } from "./documents.js";
import { today, yearStatus, deadlines, daysBetween, daysLeft, dayMonth, shortDate, dayMonthYear, addDays, yearLabel } from "./calendar.js";
import { returnForm } from "./form.js";
import { fileProgress, STEPS } from "./file.js";

const R = () => store.ret;
export const status = () => yearStatus(store.year, today(), R().filing);
export const hasFigures = (r = R()) => !!(r.salary.employers.length || r.houseProperties.length || r.capitalGains.transactions.length || (r.foreignIncome || []).length || Object.values(r.otherSources || {}).some(Boolean));

// "Auto" keeps following the cheaper regime if the figures change, so picking the cheaper one means auto.
export function chooseRegime(k, c) {
  if (k === "old" && !c.oldAvailable) return;
  const want = k === c.better ? "auto" : k;
  if (R().filing.regime === want) return;
  store.update((x) => { x.filing = { ...(x.filing || {}), regime: want }; }, "Regime chosen on Home");
  toast(k === c.better ? `Using the ${k} regime, the cheaper one.` : `Using the ${k} regime.`);
}
export function regimePicker(c, pick, note) {
  const one = (k) => {
    const s = c[k].summary, on = pick === k, off = k === "old" && !c.oldAvailable;
    return h("button", { class: `regime-pick${on ? " on" : ""}`, type: "button", "aria-pressed": String(on), disabled: off, onclick: () => chooseRegime(k, c) },
      h("span", { class: "rp-head" }, k === "new" ? "New Tax Regime" : "Old Tax Regime", h("span", { class: "rp-dot", "aria-hidden": "true" })),
      h("span", { class: "rp-lbl" }, "Tax for the year"), h("span", { class: "rp-val" }, animNum(`pick-${k}`, s.netTax)),
      h("span", { class: `rp-note ${off || s.payable > 0 ? "warn" : "good"}` }, off ? "Not allowed in a late return" : note(s)));
  };
  return h("div", { class: "regime-picks" }, one("new"), one("old"));
}
export function regimePill(c, pick) {
  if (!c.oldAvailable) return chip("quiet", "New regime only");
  if (!c.saving) return chip("quiet", "Both cost the same");
  const name = (k) => (k === "new" ? "New" : "Old");
  return pick === c.better ? chip("ok", `${name(c.better)} saves you ${inr(c.saving)}`) : chip("warn", `${name(c.better)} would save you ${inr(c.saving)}`);
}
const payNote = (st) => (s) => (s.payable < 0 ? `${st.early ? "About " : ""}${inr(-s.payable)} comes back to you` : s.payable === 0 ? "Nothing more to pay" : `${st.early ? "About " : ""}${inr(s.payable)} still to pay${s.interest || s.fee ? ", with interest" : ""}`);

function greeting() {
  const hr = new Date().getHours(), part = hr < 12 ? "morning" : hr < 17 ? "afternoon" : "evening";
  const name = (R().profile?.name || (store.person.name === "Me" ? "" : store.person.name)).trim().split(/\s+/)[0];
  const nice = name && name === name.toUpperCase() ? name[0] + name.slice(1).toLowerCase() : name;
  return `Good ${part}${nice ? `, ${nice}` : ""}`;
}
const maskPan = (p) => `${p.slice(0, 2).toUpperCase()}xxxxx${p.slice(-3).toUpperCase()}`;

// The big card: the one number that matters today.
function headline(st, s, regime) {
  const tax = s.netTax + s.interest + s.fee, paid = s.credits + s.advance + s.selfAssessment, back = s.payable < 0;
  const extra = [s.interest ? `${inr(s.interest)} interest` : "", s.fee ? `a ${inr(s.fee)} late fee` : ""].filter(Boolean).join(" and ");
  const next = s.advanceTaxDue ? advanceRows(s).find((i) => i.date >= st.now && i.due > 0) : null;
  let label, amount = Math.abs(s.payable), text;
  if (st.stage === "during" || st.stage === "before") {
    label = "Estimated tax for the year"; amount = s.netTax;
    text = !s.netTax ? "No tax on these figures." : back ? `The tax deducted covers this, with about ${inr(-s.payable)} coming back after you file.`
      : !s.payable ? "The tax deducted covers this exactly."
      : next ? `The tax deducted falls short. Pay ${inr(next.due)} advance tax by ${dayMonth(next.date)} to keep interest down.`
      : `About ${inr(s.payable)} will be left to pay when you file.`;
  } else if (st.stage === "filed") {
    label = back ? "Refund claimed" : s.payable ? "Tax still to pay" : "All tax paid";
    text = back ? "It goes to the bank account you validated on the portal, usually after you e-verify." : s.payable ? "Pay it now, then add the challan under Tax already paid." : "Your return and your payments match.";
  } else if (st.stage === "closed") {
    label = back ? "Refund not claimed" : "Tax still to pay";
    text = back ? "A refund can't be claimed in an updated return, which is all that is left for this year." : "You can still file an updated return, with extra tax.";
  } else {
    label = back ? "Estimated refund" : s.payable ? "Estimated tax still to pay" : "Nothing more to pay";
    text = back ? (st.stage === "prep" ? "Worked out from what you've entered. Check it again when Form 130 arrives." : s.fee ? `You can still claim this. It already allows for ${extra}.` : "You paid more than your tax for the year, so this comes back to your bank account.")
      : s.payable ? `Pay it before you file.${extra ? ` This includes ${extra}.` : ""}` : "The tax already paid covers this year's tax.";
  }
  const total = Math.max(tax, paid, 1), dark = 100 * Math.min(tax, paid) / total;
  const key = (cls, l, v) => h("span", {}, h("i", { class: `key ${cls}` }), `${l} `, h("b", {}, inr(v)));
  const good = back && !["during", "before", "closed"].includes(st.stage);
  return h("div", { class: "hero-main" },
    h("div", {}, h("span", { class: "hero-lbl" }, label), h("div", { class: `hero-amt${good ? " good" : ""}`, "aria-live": "polite" }, animNum("hero", amount)), h("p", { class: "hero-text" }, text)),
    h("div", {},
      h("div", { class: "split", role: "img", "aria-label": `Tax ${inr(tax)}, already paid ${inr(paid)}` }, h("span", { style: `width:${dark.toFixed(1)}%` }), dark < 99.9 ? h("span", { class: back ? "back" : st.early && st.stage !== "prep" ? "rest" : "due" }) : null),
      h("div", { class: "keys" }, back ? [key("", s.fee || s.interest ? "Tax, interest and fee" : "Tax for the year", tax), key("back", `Back, from ${inr(paid)} paid`, -s.payable)]
        : [key("", "Already paid or deducted", paid), key(st.early && st.stage !== "prep" ? "rest" : "due", "Still to pay", Math.max(0, s.payable))])),
    h("p", { class: "muted tiny hero-foot" }, `${regime === "new" ? "New" : "Old"} regime. ${st.stage === "filed" ? `Filed on ${dayMonthYear(st.filedOn)}.` : `Worked out as if you file on ${fmtDate(s.filingDate)}.`}`));
}

// The card beside it: what to do now.
function nextUp(st, s, form) {
  const gp = guideProgress(R()), dp = docProgress(R()), fp = fileProgress(R());
  const seg = (n, done, at = -1) => h("div", { class: "segs", role: "img", "aria-label": `${done} of ${n} done` }, Array.from({ length: n }, (_, i) => h("span", { class: i < done ? "done" : i === at ? "at" : "" })));
  const btn = (href, text) => h("a", { class: "btn btn-primary btn-lg", href }, text, icon("arrow", 18));
  const box = (title, tag, bar, text, act) => h("div", { class: "hero-next" }, h("div", {}, h("div", { class: "hero-next-head" }, h("h2", {}, title), tag), bar, h("p", {}, text)), act);
  const toFile = daysBetween(st.now, st.due);
  switch (st.stage) {
    case "before": return box("Not started yet", null, seg(12, 0), `Tax year ${st.taxYear} starts on ${dayMonthYear(st.start)}.`, null);
    case "during": {
      const d = daysBetween(st.now, st.end);
      return box("Year in progress", chip("warn", d ? `${d} day${d === 1 ? "" : "s"} to 31 March` : "Year ends today"), seg(12, st.monthsDone),
        `${st.monthsDone} of 12 months are over. Enter full-year figures and update them when your pay changes. You can file after ${dayMonthYear(st.end)}.`,
        gp.pct < 100 ? btn("#/guide", `Complete your details (${gp.pct}%)`) : btn("#/salary", "Update your pay"));
    }
    case "prep": return box("Get ready to file", chip("warn", `Due ${shortDate(st.due)}, ${daysLeft(toFile)}`), seg(dp.total, dp.have),
      `Tax year ${st.taxYear} is over. Your employer must give you Form 130 by ${dayMonth(st.form130)}. Gather the rest while you wait: ${dp.have} of ${dp.total} documents are in.`, btn("#/documents", "Collect your documents"));
    case "file": case "late": {
      const late = st.stage === "late", k = fp.next;
      return box(late ? "File your late return" : `Step ${k + 1} of 4: ${STEPS[k]}`, chip("warn", late ? `Closes ${shortDate(st.lastDay)}, ${daysLeft(daysBetween(st.now, st.lastDay))}` : `Due ${shortDate(st.due)}, ${daysLeft(toFile)}`),
        seg(4, fp.done.filter(Boolean).length, k),
        late ? `The due date was ${dayMonth(st.due)}. ${s.payable < 0 ? `After ${dayMonth(st.lastDay)} this refund can no longer be claimed.` : "Interest on unpaid tax grows every month."}` : fp.issues ? `The tax department's statement has ${fp.issues} amount${fp.issues > 1 ? "s" : ""} higher than yours. Check ${fp.issues > 1 ? "them" : "it"} before filing.` : "Check each step, then enter the figures on the e-filing portal.",
        btn("#/file", `Continue ${form} filing`));
    }
    case "filed": {
      const by = addDays(st.filedOn, 30), d = daysBetween(st.now, by);
      return st.verifiedOn ? box("Filed and e-verified", chip("ok", "Done"), seg(4, 4), `Filed on ${dayMonthYear(st.filedOn)}, verified on ${dayMonthYear(st.verifiedOn)}. Keep the ITR-V acknowledgment with your documents.`, h("a", { class: "btn btn-ghost", href: "#/file/4" }, "See the summary"))
        : box("E-verify your return", chip("warn", d >= 0 ? `By ${shortDate(by)}, ${daysLeft(d)}` : `Was due by ${shortDate(by)}`), seg(4, 3, 3), "A return that isn't verified doesn't count as filed. The portal has been allowing 30 days; check the limit there.", btn("#/file/4", "Mark as e-verified"));
    }
    default: return box("This year is closed", null, seg(4, 0), `The last day for a ${st.taxYear} return was ${dayMonthYear(st.lastDay)}. An updated return may still be possible, with extra tax, but not to claim a refund.`, h("a", { class: "btn btn-ghost", href: "#/law/act/263" }, "Read section 263(6)"));
  }
}

const DATE_CARD = (e, first, now) => h("li", {}, h("span", { class: "cal" }, h("b", {}, String(Number(e.date.slice(8)))), dayMonth(e.date).split(" ")[1].slice(0, 3)),
  h("span", {}, h("strong", {}, e.title), h("span", { class: "muted" }, e.note), first ? chip("warn", daysLeft(daysBetween(now, e.date))) : null));
export function meter(label, help, used, cap, foot) {
  const pct = cap ? Math.min(100, 100 * used / cap) : 0;
  return h("div", { class: "meter" }, h("div", { class: "meter-head" }, h("span", {}, label, " ", help), h("span", { class: "meter-fig" }, h("b", {}, inr(used)), ` of ${inr(cap)}`)),
    h("div", { class: "meter-bar", role: "img", "aria-label": `${label}: ${inr(used)} of ${inr(cap)}` }, h("span", { style: `width:${pct}%` })), h("span", { class: "muted tiny" }, foot));
}

function whyTable(c) {
  const o = c.old.summary, n = c.new.summary;
  const row = (label, f, cls = "") => h("tr", { class: cls }, h("th", { scope: "row" }, label), h("td", {}, inr(f(n))), h("td", {}, inr(f(o))));
  return h("div", {}, h("table", { class: "compare" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "What is counted"), h("th", { scope: "col" }, "New"), h("th", { scope: "col" }, "Old"))), h("tbody", {},
    row("Salary, after what is tax-free", (s) => s.salaryIncome), o.hp || n.hp ? row(o.hp < 0 || n.hp < 0 ? "House loss that counts" : "House property", (s) => s.hpCounted) : null, o.cg || n.cg ? row("Shares, funds and other gains", (s) => s.cg) : null, o.os || n.os ? row("Interest and other income", (s) => s.os) : null,
    row("Deductions", (s) => -s.deductions), row("Income that is taxed", (s) => s.totalIncome, "total"), row("Tax with cess", (s) => s.netTax, "total"))),
  h("a", { class: "btn btn-ghost btn-sm", href: "#/computation" }, "See every line"));
}

const pageTop = (st) => h("header", { class: "home-top" }, h("h1", {}, greeting()),
  h("p", {}, R().profile?.pan ? h("span", { class: "pan" }, "PAN ", maskPan(R().profile.pan), " · ") : null, `Tax year ${st.taxYear} · ${dayMonthYear(st.now)}`));

function empty(st) {
  const gp = guideProgress(R()), started = gp.items.some((x) => x.state !== "todo");
  const dl = deadlines(st).slice(0, 3);
  return h("div", { class: "home" }, pageTop(st),
    h("section", { class: "card hero" },
      h("div", { class: "hero-main" }, h("div", {}, h("span", { class: "hero-lbl" }, "Start with what you have"), h("div", { class: "hero-amt small" }, "Let's work out your tax"),
        h("p", { class: "hero-text" }, "Upload a payslip, Form 130 or a bank statement. The app reads it, shows you every figure before saving, and compares both regimes.")),
      h("p", { class: "muted tiny hero-foot" }, icon("lock", 14), " Everything stays on this computer.")),
      h("div", { class: "hero-next" }, h("a", { class: "btn btn-primary btn-lg", href: "#/guide" }, started ? `Continue setup (${gp.pct}%)` : "Start the guided setup", icon("arrow", 18)),
        h("a", { class: "btn btn-ghost", href: "#/salary" }, "Type the figures myself"),
        h("p", { class: "muted tiny" }, "Just looking? ", h("button", { class: "linklike", onclick: loadExample }, "Load a made-up example"), "."))),
    dl.length ? h("div", { class: "bento" }, h("section", { class: "card pad" }, h("h2", {}, "Upcoming deadlines"), h("ul", { class: "dates" }, dl.map((e, i) => DATE_CARD(e, i === 0, st.now))))) : null);
}

export function home() {
  const st = status();
  if (!hasFigures()) return empty(st);
  const r = R(), c = results(), pick = regimeInUse(r, c), s = c[pick].summary, rf = returnForm(r, s);
  const use = deductionUse(r), old = pick === "old", cap = ACT.deductions.s123.cap, health = Math.min(use.selfUsed, use.selfCap) + Math.min(use.parUsed, use.parCap), healthCap = use.selfCap + (Number(use.hi.parentsPremium) || Number(use.hi.parentsMedical) ? use.parCap : 0);
  const inst = s.advanceTaxDue ? advanceRows(s).map((i) => ({ ...i, text: `${inr(i.due)} by then, from your current figures.` })) : [];
  const dl = deadlines(st, { instalments: inst, oldRegime: old }).slice(0, 3);
  const warnings = dedupeWarnings([...priorYearChecks(), ...c[pick].warnings, ...complianceWarnings()]);
  const nextYear = yearLabel(Number(store.year.slice(0, 4)) + 1);
  const income = [["Salary", s.salaryIncome], ["House property", s.hpCounted], ["Shares and funds", s.cg], ["Interest and other", s.os]].filter(([l, v]) => v || (l === "House property" && s.hp));
  return h("div", { class: "home" }, pageTop(st),
    h("section", { class: "card hero", "aria-label": "Your return" }, headline(st, s, pick), nextUp(st, s, rf.form)),
    h("section", { class: "card pad", "aria-label": "Compare regimes" },
      h("div", { class: "card-top" }, h("h2", {}, "New or Old regime? ", tip("a tax regime", "Two sets of tax rates. New has lower rates and few deductions. Old has higher rates but lets you claim rent, investments and more.", true)), regimePill(c, pick)),
      regimePicker(c, pick, payNote(st)),
      fold({ id: "why", title: c.oldAvailable && c.saving ? `Why is ${c.better === "new" ? "New" : "Old"} lower for you?` : "How the two compare", body: () => whyTable(c) })),
    warnings.length ? h("section", { class: "card folds" }, fold({ id: "warnings", title: "Things to check", label: chip("warn", String(warnings.length)), sub: "Before you rely on these figures", body: () => h("ul", { class: "warnings" }, warnings.map((w) => h("li", {}, w.msg, " ", citeChips(w.cite)))) })) : null,
    h("div", { class: "bento" },
      h("section", { class: "card pad" }, h("div", { class: "card-top" }, h("h2", {}, "Your income"), h("a", { href: "#/file/2" }, "See all")),
        h("div", { class: "fig" }, inr(s.gti), h("span", { class: "muted" }, " before deductions")), incomeMix(s),
        h("ul", { class: "plain" }, income.map(([l, v]) => h("li", {}, h("span", {}, l), h("b", {}, inr(v))))), s.hp < 0 ? h("p", { class: "quiet-note" }, hpNote(s, pick)) : null),
      h("section", { class: "card pad" }, h("div", { class: "card-top" }, h("h2", {}, "Deductions used"), h("a", { href: "#/file/3" }, "See all")),
        meter("Investments", tip("section 123", "Called 80C before. Up to ₹1.5 lakh a year for EPF, PPF, ELSS funds, life insurance, school fees and home-loan principal."), Math.min(use.basket, 1e12), cap, `${use.basket >= cap ? "Limit reached" : `${inr(cap - use.basket)} unused`}. Section 123, was 80C`),
        meter("Health cover", tip("section 126", "Called 80D before. Health insurance for you and your family, with a separate limit for your parents."), health, healthCap, `${health >= healthCap ? "Limit reached" : `${inr(healthCap - health)} unused`}. Section 126, was 80D`),
        h("p", { class: "quiet-note" }, old ? (st.early && st.stage !== "prep" ? "These lower your tax. Payments count if you make them by 31 March." : "These lower your tax in the Old regime.") : c.oldAvailable ? `These lower your tax only in the Old regime.${c.better === "new" ? " You're better off in New, so there's nothing more to buy." : " Old is cheaper for you."}` : "These don't count in the New regime.")),
      h("section", { class: "card pad" }, h("h2", {}, "Upcoming deadlines"),
        dl.length ? h("ul", { class: "dates" }, dl.map((e, i) => DATE_CARD(e, i === 0, st.now))) : h("p", { class: "muted" }, st.stage === "filed" ? "Nothing left for this year." : "No dates left for this year."),
        ["filed", "closed"].includes(st.stage) && !SUPPORTED_YEARS.includes(nextYear) ? h("p", { class: "quiet-note" }, `Tax year ${nextYear} can be started here once its tax rates are added to the app.`) : null)));
}
