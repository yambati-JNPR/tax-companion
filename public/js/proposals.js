// What a document would change, before anything is saved: the guided setup shows these for review.
// A proposal is { file, kind, ocr, notes[], changes[] }. Change types:
//   set     { path, label, type, value, old, src }          one field
//   add     { list, listName, item, fields, src }           a new row in a list (vest, house, sale…)
//   replace { list, listName, items, count }                the whole list, from this app's own Excel sheet
//   object  { path, label, value, summary }                 a stored record (last year's ITR, AIS…)
//   drop    { list, listName, where, count, label }         remove rows from an earlier import of the same file type
// Each change has include: true/false (the reviewer's tick) and an id. applyChanges() writes the ticked ones.
// No DOM here, so it is easy to test in Node.

import { getPath, setPath, uid } from "./store.js";
import { fieldsOf, blankOf, mergeRows, sheetName, pathOf } from "./sheets.js";
import { fillForeign, monthBefore, monthEnd } from "./foreign.js";
import { form16ToEmployer, form16Excess } from "./importers/form16.js";

let seq = 0;
const cid = () => `c${++seq}`;
const empty = (v) => v == null || v === "" || v === 0 || v === false;
const same = (a, b) => (typeof a === "boolean" || typeof b === "boolean" ? !!a === !!b : typeof a === "number" || typeof b === "number" ? Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005 : String(a ?? "") === String(b ?? ""));
const labelOf = (key, field) => fieldsOf(key).find((f) => f.key === field) || { label: field, type: "money" };

function setChange(ret, path, value, label, type, src) {
  const old = getPath(ret, path);
  if (same(old, value)) return null;
  return { id: cid(), t: "set", path, label, type, value, old, src, include: true };
}
function addChange(key, item, src) {
  return { id: cid(), t: "add", list: pathOf(key), key, listName: sheetName(key), item: { ...blankOf(key), ...item, id: uid() }, fields: fieldsOf(key).filter((f) => !empty(getPath(item, f.key))), src, include: true };
}

// Vest documents never carry the rupee rate: say which day's rate is needed (rules:206 Table Sl. 1).
const longDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const note = (text) => ({ id: cid(), t: "note", text });
const missingRate = (dates, what) => [...new Set(dates.map((d) => monthEnd(monthBefore(d))))].sort()
  .map((d) => note(`Still to add: SBI's TT buying rate for ${longDay(d)} (or SBI's last rate before it). Until then ${what}.`));
const filledRate = (pairs) => [...new Map(pairs.map((p) => [p[0], p])).values()].sort().map(([d, r]) => note(`Dollar rate filled in: ₹${r}, SBI's TT buying rate on its ${longDay(d)} card.`));
function rateNotes(vests) {
  return [...filledRate(vests.filter((v) => v.fx?.ttbr).map((v) => v.fx.ttbr)),
    ...missingRate(vests.filter((v) => v.date && !Number(v.ttbr) && !Number(v.perquisiteInr)).map((v) => v.date), "these vests show as ₹0")];
}

// An NPS statement. Employer's contributions go to the Salary page (act:124(1), both regimes), own ones to Deductions
// (act:124(3), old regime). Totals replace what is there, so a newer statement can be uploaded over an older one.
export function fromNps(p, ret, taxYear) {
  if (p.tier === 2) return { changes: [], notes: ["This is a Tier II statement. Tier II contributions aren't tax-deductible, so nothing was added. Upload the Tier I statement."] };
  const y = Number(taxYear.slice(0, 4)), start = `${y}-04-01`, end = `${y + 1}-03-31`, rupee = (v) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const inYear = p.rows.filter((r) => r.date >= start && r.date <= end && r.total > 0), notes = [...p.warnings], changes = [];
  if (p.rows.length > 0 && !inYear.length) return { changes, notes: [...notes, `No contribution in this statement falls in tax year ${taxYear}. Choose the right year at the top, or download the statement from ${longDay(start)}.`] };
  if (p.from && p.from > start) notes.push(`The statement starts on ${longDay(p.from)}, so anything paid in before that is missing. Download it from ${longDay(start)}.`);
  const byEmployer = inYear.filter((r) => r.employer > 0), sum = (l, k) => Math.round(l.reduce((a, r) => a + r[k], 0) * 100) / 100;
  const emp = sum(byEmployer, "employer"), own = sum(inYear, "own");
  if (emp) {
    const src = `${byEmployer.length} contributions by the employer, ${byEmployer[0].date} to ${byEmployer.at(-1).date}`;
    const list = ret.salary?.employers || [], key = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 7);
    let i = list.length === 1 ? 0 : list.findIndex((e) => key(e.name) && key(e.name) === key(p.employer));
    if (i < 0 && list.length) { i = 0; notes.push(`It isn't clear which employer paid this, so it is shown under ${list[0].name || "the first employer"}.`); }
    if (i < 0) changes.push(addChange("employers", { name: p.employer || "Employer", employerNps: emp }, src));
    else {
      const e = list[i], name = e.name || "Employer", c = setChange(ret, `salary.employers.${i}.employerNps`, emp, `${name} – Employer's NPS contribution`, "money", src);
      if (c) {
        if (Number(e.employerNps) > emp && p.to && p.to < end) {
          // payroll's full-year figure is already there: a statement up to today would lower it
          changes.push({ ...c, include: false });
          notes.push(`Your return already has ${rupee(Number(e.employerNps))} of employer NPS, probably payroll's full-year figure. This statement shows ${rupee(emp)} paid in so far, so that line isn't ticked.`);
        } else changes.push(c, { id: cid(), t: "set", path: `salary.employers.${i}.npsInPay`, label: "Is it already inside the pay figures you entered?", type: "bool", value: !!e.npsInPay, old: !!e.npsInPay, src: "Not in the statement: you decide", include: true });
        if (changes.at(-1).type === "bool") notes.push("If this NPS was cut from your salary and the pay you entered is the amount before that cut, it is already inside your pay: answer Yes to that question. With No, it is added to your pay and then deducted, which changes nothing up to the limit.");
      }
    }
    const basic = list.reduce((a, e) => a + (Number(e.basic) || 0) + (Number(e.da) || 0), 0);
    if (!basic) notes.push("The deduction is limited to 14% of basic pay (10% in the old regime), so enter your basic pay on the Salary page. Without it nothing is deducted.");
    const monthly = byEmployer.at(-1).employer;
    if (byEmployer.length < 12 && p.to && p.to < end && byEmployer.every((r) => r.employer === monthly)) notes.push(`This is what has been paid in so far. At ${rupee(monthly)} a month, 12 months would come to ${rupee(monthly * 12)}. Upload a new statement after March to update it.`);
  }
  if (own) { const c = setChange(ret, "deductions.s123.npsSelf", own, "Your own NPS contribution (old regime only)", "money", `${inYear.filter((r) => r.own > 0).length} contribution(s) of your own`); if (c) changes.push(c); }
  if (changes.length) { if (ret.documents?.nps !== "have") changes.push(setChange(ret, "documents.nps", "have", "Documents: NPS statement", "text", "this file")); }
  else if (inYear.length) notes.push("Your return already has these amounts, so nothing changes.");
  return { changes, notes };
}

// A sale from a Merrill trade confirmation. The shares are matched to vests already entered, earliest first (foreign.js).
export function fromMerrillTrade(t, ret) {
  if (t.action !== "sold") return { changes: [], notes: [`This confirmation is for shares ${t.action}, not sold, so there is no gain to add.`] };
  const have = ret.capitalGains?.transactions || [];
  if (have.some((x) => (t.ref && x.ref === t.ref) || (x.sold === t.sold && x.symbol === t.symbol && Number(x.qty) === t.qty && Number(x.saleFx) === t.gross)))
    return { changes: [], notes: ["This sale is already in your return, so nothing was added."] };
  const base = { id: uid(), description: `${t.symbol || t.name || "Foreign shares"} shares sold`, symbol: t.symbol, assetType: "foreignShares", foreign: true, sttPaid: false, sold: t.sold, qty: t.qty, saleFx: t.gross, expensesFx: t.fees, ref: t.ref, autoLot: true };
  const trial = { rsuVests: structuredClone(ret.rsuVests || []), capitalGains: { transactions: [...structuredClone(have), base] } };
  fillForeign(trial);
  const rows = trial.capitalGains.transactions.slice(have.length);
  const src = `${t.sold}: sold ${t.qty} × $${t.price} = $${t.gross}, fees $${t.fees}`;
  const changes = rows.map((r) => addChange("capitalGains", r, src));
  const notes = [...t.warnings];
  const matched = rows.filter((r) => r.lot), loose = rows.filter((r) => !r.lot);
  if (matched.length) notes.push(`Matched to the earliest vest with shares left: ${matched.map((r) => `${r.qty} from ${longDay(r.acquired)}`).join(", ")}. The confirmation doesn't say which shares were sold, so check Merrill's realised gain/loss page. You can change the vest on the Capital gains page.`);
  if (loose.length) notes.push(`${loose.reduce((a, r) => a + Number(r.qty), 0)} of these shares have no matching vest here, so their cost is empty and the whole sale price counts as gain. Add the vest they came from, or type their date and cost on the Capital gains page.`);
  changes.push(...filledRate(rows.filter((r) => r.fx?.saleRate).map((r) => r.fx.saleRate)), ...missingRate(rows.filter((r) => !Number(r.saleRate)).map((r) => r.sold), "this sale shows as ₹0"));
  return { changes, notes };
}

// ------------------------------------------------------------------ from the generic readers (sheets.js)
// found: fromWorkbook / fromPdfText output. patchHouse: index of the house a loan certificate belongs to.
export function fromFound(found, ret, { patchHouse } = {}) {
  const changes = [];
  for (const imp of Object.values(found)) {
    if (imp.values) {
      const fs = fieldsOf(imp.key);
      for (const [path, v] of Object.entries(imp.values)) {
        const f = fs.find((x) => x.key === path) || { label: path, type: "money" };
        const c = setChange(ret, path, v, f.label, f.type, imp.src?.[path]);
        if (c) changes.push(c);
      }
      continue;
    }
    const path = pathOf(imp.key), list = getPath(ret, path) || [];
    // a loan certificate (one row, from a PDF) belongs to a house already entered
    let into = imp.key === "houseProperties" ? patchHouse : undefined;
    if (into == null && imp.key === "houseProperties" && imp.fromPdf && imp.rows.length === 1 && list.length) {
      const nm = (imp.rows[0].name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const hit = nm ? list.findIndex((h) => { const a = (h.name || "").toLowerCase().replace(/[^a-z0-9]/g, ""); return a && (a.includes(nm.slice(0, 10)) || nm.includes(a.slice(0, 10))); }) : -1;
      into = hit >= 0 ? hit : list.length === 1 ? 0 : undefined;
    }
    if (into != null && list[into]) {
      const row = imp.rows[0];
      for (const f of fieldsOf(imp.key)) {
        const v = getPath(row, f.key);
        if (v === undefined || (f.key === "name" && list[into].name)) continue;
        const src = typeof row._src === "object" ? row._src[f.key] : row._src;
        const c = setChange(ret, `${path}.${into}.${f.key}`, v, `${list[into].name || "House"} – ${f.label}`, f.type, src);
        if (c) changes.push(c);
      }
      continue;
    }
    if (imp.synced) {
      const m = mergeRows(imp.key, list, imp);
      changes.push({ id: cid(), t: "replace", list: path, listName: sheetName(imp.key), items: m.list, count: { added: m.added, updated: m.updated, removed: m.removed }, include: true });
      continue;
    }
    // new rows only: the merge skips rows that are already there
    // carry each row's source through the merge (it compares only the sheet's columns)
    const tagged = { ...imp, rows: imp.rows.map((r) => ({ ...r, __src: typeof r._src === "object" ? Object.values(r._src).join(" · ") : r._src })) };
    const m = mergeRows(imp.key, list, tagged);
    if (imp.key === "rsuVests") fillForeign({ rsuVests: m.list = structuredClone(m.list) });
    for (const item of m.list.slice(list.length)) {
      const { __src, id, ...rest } = item;
      changes.push(addChange(imp.key, rest, __src));
    }
    if (imp.key === "rsuVests") changes.push(...rateNotes(m.list.slice(list.length)));
    if (m.skipped) changes.push({ id: cid(), t: "note", text: `${m.skipped} row${m.skipped > 1 ? "s" : ""} from ${sheetName(imp.key)} already entered, skipped.` });
  }
  return changes;
}

// ------------------------------------------------------------------ documents with their own reader
const findEmployer = (ret, name, tan) => (ret.salary?.employers || []).findIndex((e) => (tan && e.tan === tan) || (name && (e.name || "").toLowerCase().slice(0, 12) === name.toLowerCase().slice(0, 12)));

function employerChanges(ret, i, emp, src) {
  if (i < 0) return [addChange("employers", emp, src)];
  const out = [];
  for (const f of fieldsOf("employers")) {
    const v = getPath(emp, f.key);
    if (v === undefined) continue;
    const c = setChange(ret, `salary.employers.${i}.${f.key}`, v, `${ret.salary.employers[i].name || "Employer"} – ${f.label}`, f.type, src);
    if (c) out.push(c);
  }
  return out;
}

export function fromForm16(p, ret, year) {
  if (p.taxYear && p.taxYear !== year) {
    return { notes: [`This Form 16 is for ${p.taxYear}, not ${year}. It is kept as last year's reference for the checks on Documents.`],
      changes: [{ id: cid(), t: "object", path: "priorYear.form16", label: `Form 16 for ${p.taxYear} (reference)`, value: p, summary: `salary ${p.salary17_1}, TDS ${p.tds}`, include: true }] };
  }
  const i = findEmployer(ret, p.employer, p.tan);
  const was = i >= 0 ? structuredClone(ret.salary.employers[i]) : {};
  const emp = form16ToEmployer(p, was), over = form16Excess(p, was);
  delete emp.id;
  const notes = ["Form 16 has no split of basic pay and HRA. For the old-regime HRA exemption, add a payslip too."];
  if (over) notes.push(`The pay entered so far is ₹${Math.round(over).toLocaleString("en-IN")} more than Form 16 shows, so each part is reduced to match Form 16's total. Check basic pay and HRA against a payslip.`);
  return { notes,
    changes: [...employerChanges(ret, i, emp, `Form 16 – ${p.employer}`), setChange(ret, "documents.form130", "have", "Documents: Form 16", "text")].filter(Boolean) };
}

export function fromPayslip(p, ret, year) {
  const fy0 = Number(year.slice(0, 4));
  const inYear = (p.month >= 4 && p.year === fy0) || (p.month < 4 && p.year === fy0 + 1);
  if (!inYear) return { notes: [`This payslip is for ${p.month}/${p.year}, outside tax year ${year}: nothing taken from it.`], changes: [] };
  const i = findEmployer(ret, p.employer);
  const src = `Payslip ${p.month}/${p.year}, projected to March (${p.monthsLeft} months left)`;
  const emp = { ...(i < 0 ? { name: p.employer || "Employer" } : {}), ...Object.fromEntries(Object.entries(p.projected).map(([k, v]) => [k, Math.round(v)])), professionalTax: Math.round(p.professionalTax) };
  const notes = ["A payslip is projected to March at this month's pay. Bonuses and raises still to come are not in it."];
  if (p.healthPremiumYtd) notes.push(`Health-insurance premium of ${Math.round(p.healthPremiumYtd)} deducted so far: add it under Deductions for the people it covers.`);
  return { notes, changes: [...employerChanges(ret, i, emp, src), setChange(ret, "deductions.s123.epf", Math.round(p.epf + p.vpf), "Your EPF / VPF (80C)", "money", src), setChange(ret, "documents.itcs", "have", "Documents: payslip", "text")].filter(Boolean) };
}

// Payroll's tax computation statement: the whole year's pay, each box filled from the lines that belong to it.
export function fromItcs(p, ret, year) {
  if (p.taxYear && p.taxYear !== year) return { changes: [], notes: [`This statement is for ${p.taxYear}, not ${year}. Choose ${p.taxYear} at the top, then upload it again.`] };
  const list = ret.salary?.employers || [], rs = (v) => `₹${Math.round(v).toLocaleString("en-IN")}`;
  let i = findEmployer(ret, p.employer, p.tan);
  if (i < 0 && list.length === 1 && !list[0].name) i = 0;
  const when = p.month ? ` (${p.month})` : "", from = (k) => p.lines.filter((l) => l.to === k).map((l) => `${l.label} ${l.total.toLocaleString("en-IN")}`).join(" + ") || `Not on the statement${when}`;
  const emp = { ...p.pay, professionalTax: p.professionalTax, ...(p.tds != null ? { tds: p.tds } : {}), npsInPay: false };
  const notes = [...p.warnings, `All pay lines add up to ${rs(p.gross)}, the statement's gross salary. These are full-year figures: paid so far plus what payroll expects until March.`];
  if (p.warnings.length) notes.splice(p.warnings.length, 1, "These are full-year figures: paid so far plus what payroll expects until March.");
  const changes = [];
  if (i < 0) {
    changes.push(addChange("employers", { name: p.employer || "Employer", tan: p.tan, ...emp }, `Tax computation statement${when}`));
    if (list.length) notes.push(`This adds a new employer next to ${list.map((e) => e.name || "an unnamed one").join(", ")}. If they are the same employer, remove the old entry, or your pay counts twice.`);
  } else {
    const name = list[i].name || "Employer";
    if (!list[i].name && p.employer) changes.push(setChange(ret, `salary.employers.${i}.name`, p.employer, "Employer", "text", "top of the statement"));
    if (!list[i].tan && p.tan) changes.push(setChange(ret, `salary.employers.${i}.tan`, p.tan, `${name} – Employer TAN`, "text", "Company TAN"));
    for (const [k, v] of Object.entries(emp)) changes.push(setChange(ret, `salary.employers.${i}.${k}`, v, `${name} – ${labelOf("employers", k).label}`, labelOf("employers", k).type,
      k === "tds" ? "Tax deducted so far + balance for the remaining months" : k === "npsInPay" ? "The statement lists NPS as its own line" : k === "professionalTax" ? "Tax on Employment" : from(k)));
  }
  if (p.tds != null && p.tds !== p.tdsSoFar) notes.push(`Tax deducted is entered as ${rs(p.tds)} for the full year: ${rs(p.tdsSoFar)} so far, and the rest by March. Use Form 16's figure when you file.`);
  const usd = (ret.rsuVests || []).reduce((a, v) => a + (Number(v.shares) || 0) * (Number(v.fmvUsd) || 0), 0), mine = (ret.rsuVests || []).reduce((a, v) => a + (Number(v.perquisiteInr) || (Number(v.shares) || 0) * (Number(v.fmvUsd) || 0) * (Number(v.ttbr) || 0)), 0), theirs = p.pay.rsuPerquisite;
  if (theirs && usd && Math.abs(theirs - mine) > 100) notes.push(`Payroll values your RSU at ${rs(theirs)}; your vest letters and SBI's rates give ${rs(mine)}. Payroll's figure works out to about ₹${(theirs / usd).toFixed(2)} a dollar. It is used here because Form 16 will carry it. Ask payroll which rate they used.`);
  if (p.exempt) notes.push(`Payroll also shows ${rs(p.exempt)} exempt under section 10 (HRA, LTA and similar). That isn't filled in: enter it on the Salary page.`);
  if (p.deductions - (p.nps || 0) > 1) notes.push(`Payroll also counts ${rs(p.deductions - (p.nps || 0))} of other deductions. Enter those on the Deductions page.`);
  if (changes.some(Boolean)) changes.push(setChange(ret, "documents.itcs", "have", "Documents: tax computation statement", "text", "this file"));
  return { notes, changes: changes.filter(Boolean) };
}

export function fromItr(p, ret, year) {
  const cf = p.carryForward || {};
  const notes = ["Last year's figures are used for losses carried forward and for checks; this year's amounts are entered separately."];
  const lastYear = year ? `${Number(year.slice(0, 4)) - 1}-${year.slice(2, 4)}` : "";
  const useLosses = cf.read !== false && !(lastYear && p.taxYear && p.taxYear !== lastYear);
  if (cf.read === false) notes.push("The losses carried forward (Schedule CFL) could not be read, so those fields are left as they are. If that return has any, type them in on Capital gains.");
  else if (!useLosses) notes.push(`This return is for ${p.taxYear}, not ${lastYear}, so its losses are not copied: use the return for ${lastYear}.`);
  const changes = [
    { id: cid(), t: "object", path: "priorYear.itr", label: `Last year's ${p.form} (AY ${p.assessmentYear})`, value: p, summary: `${p.regime} regime, total income ${p.totalIncome}, ${p.refund ? `refund ${p.refund}` : `paid ${p.payable}`}`, include: true },
    ...(!useLosses ? [] : [
    setChange(ret, "capitalGains.broughtForward.hpLoss", cf.hpLoss || 0, "House-property loss brought forward", "money", "Schedule CFL"),
    setChange(ret, "capitalGains.broughtForward.stcl", cf.stcl || 0, "Short-term capital loss brought forward", "money", "Schedule CFL"),
    setChange(ret, "capitalGains.broughtForward.ltcl", cf.ltcl || 0, "Long-term capital loss brought forward", "money", "Schedule CFL"),
    ]),
    setChange(ret, "documents.prevReturn", "have", "Documents: last year's return", "text"),
  ];
  // personal details: only fill what is still blank
  const P = p.person || {};
  for (const [k, label, type] of [["name", "Name", "text"], ["pan", "PAN", "text"], ["dob", "Date of birth", "date"], ["city", "City", "text"]]) {
    if (P[k] && !ret.profile?.[k]) changes.push(setChange(ret, `profile.${k}`, k === "city" ? P[k].charAt(0) + P[k].slice(1).toLowerCase() : P[k], label, type, "Part A – General"));
  }
  const hp = p.property;
  if (hp?.address && !(ret.houseProperties || []).some((h) => (h.name || "").toLowerCase().slice(0, 20) === hp.address.toLowerCase().slice(0, 20)))
    changes.push(addChange("houseProperties", { name: hp.address, use: hp.letOut ? "let" : "self", share: hp.share || 100 }, "Schedule HP (this year's rent and interest still to be entered)"));
  return { notes, changes: changes.filter(Boolean) };
}

export function fromAis(a, ret, year) {
  const notes = [];
  if (a.fy && a.fy !== year) notes.push(`This ${a.kind} is for FY ${a.fy}, not ${year}.`);
  notes.push("The AIS is not copied into your income: it is kept for the comparison on the AIS step.");
  return { notes, changes: [{ id: cid(), t: "object", path: "ais", label: `${a.kind}${a.fy ? ` FY ${a.fy}` : ""}`, value: { ...a, at: new Date().toISOString().slice(0, 10) }, summary: `${Object.keys(a.values).length} kinds of income found`, include: true }, setChange(ret, "documents.ais", "have", "Documents: AIS", "text")].filter(Boolean) };
}

// all rent receipts uploaded so far → one set of figures
export function fromRent(combined, receipts, ret) {
  const last = receipts.at(-1) || {};
  const src = `${receipts.length} receipt${receipts.length > 1 ? "s" : ""}: ${combined.total} for ${combined.months} months`;
  return {
    notes: [last.landlordPan ? `Landlord: ${last.landlord || "?"}, PAN ${last.landlordPan}.` : `Landlord: ${last.landlord || "not found"}. Rent over ₹1 lakh a year needs the landlord's PAN.`,
      combined.months < 12 ? `Receipts cover ${combined.months} months. Upload the rest, or change "Months rented".` : ""].filter(Boolean),
    changes: [
      setChange(ret, "salary.rent.monthlyRent", combined.monthly, "Monthly rent", "money", src),
      setChange(ret, "salary.rent.months", combined.months, "Months rented", "number", src),
      last.city ? setChange(ret, "salary.rent.metro", last.metro, `Home is in a metro city (${last.city})`, "bool", "address on the receipt") : null,
    ].filter(Boolean),
  };
}

export function fromZerodha(res, ret) {
  const old = (ret.capitalGains?.transactions || []).filter((t) => t.source === "Zerodha Tax P&L").length;
  return {
    notes: [res.period, ...res.skipped].filter(Boolean),
    changes: [
      old ? { id: cid(), t: "drop", list: "capitalGains.transactions", listName: "Capital gains", where: { source: "Zerodha Tax P&L" }, count: old, label: `Remove the ${old} rows from your earlier Zerodha import (this file replaces them)`, include: true } : null,
      ...res.txns.map((t) => addChange("capitalGains", t, `Tradewise Exits: ${t.description}`)),
    ].filter(Boolean),
  };
}

// rows read from this app's own CSV layout: only new ones are added, so loading the same file twice changes nothing
export function fromRows(key, rows, ret, name) {
  return { notes: [], changes: fromFound({ [key]: { key, rows: rows.map((r, i) => ({ ...r, _src: `${name}, row ${i + 2}` })), synced: false } }, ret) };
}

// ------------------------------------------------------------------ apply
export function applyChanges(ret, changes) {
  let n = 0;
  for (const c of changes) {
    if (!c.include) continue;
    if (c.t === "set" || c.t === "object") { setPath(ret, c.path, c.value); n++; }
    else if (c.t === "add") { const l = getPath(ret, c.list) || []; l.push(structuredClone(c.item)); setPath(ret, c.list, l); n++; }
    else if (c.t === "replace") { setPath(ret, c.list, structuredClone(c.items)); n++; }
    else if (c.t === "drop") { setPath(ret, c.list, (getPath(ret, c.list) || []).filter((it) => !Object.entries(c.where).every(([k, v]) => it[k] === v))); n++; }
  }
  return n;
}

// one-line description of an added row, for the review list
export function summarise(c) {
  const it = c.item;
  switch (c.key) {
    case "rsuVests": return `Vest ${it.date || "?"} · ${it.shares || 0} shares × $${it.fmvUsd || 0}${it.sharesWithheld ? ` · ${it.sharesWithheld} withheld` : ""}`;
    case "capitalGains": if (it.saleFx && !it.sale) return `${it.description || "Sale"} · ${it.qty ? `${it.qty} shares · ` : ""}sold ${it.sold || "?"} for $${it.saleFx} · ${it.costFx ? `cost $${it.costFx} (${it.lot ? "vest" : "bought"} ${it.acquired})` : it.cost ? `cost ₹${it.cost} (vest ${it.acquired})` : "cost not known"}`;
      return `${it.description || "Sale"} · sold ${it.sold || "?"} · sale ${it.sale || 0} · cost ${it.cost || 0}`;
    case "houseProperties": return `${it.name || "House"} · ${it.use} · ${it.share}%${it.interest ? ` · interest ${it.interest}` : ""}`;
    case "employers": return `${it.name || "Employer"}${it.basic ? ` · basic ${it.basic}` : ""}${it.tds ? ` · TDS ${it.tds}` : ""}`;
    case "foreignIncome": return `${it.country} ${it.type} · ${it.date || "?"} · ${it.grossInr || 0}`;
    case "foreignAssets": return `${it.kind} · ${it.name || "?"} · closing ${it.closingValue || 0}`;
    default: return `${it.date || ""} ${it.amount ?? ""} ${it.challan || ""}`.trim();
  }
}
