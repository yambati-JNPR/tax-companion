// Guided setup: one section at a time. Upload every document for the section (PDF, Excel, CSV, Word, photo or
// screenshot), check what was read – each figure with the line it came from – fill in what is still missing,
// then move on. The last step is an overview. After that the normal pages show everything for editing.
import { store, getPath, uid } from "./store.js";
import { h, inr, field, grid, card, callout, toast, regimeTotals, effectiveRegime, isBlank, PAN_RE, removeButton, removeEmpty, isEmptyItem, icon } from "./ui.js";
import { DOCS, situationsOf } from "./documents.js";
import { extractText, csvBook, aisCheck, start, UPLOAD_ACCEPT, rsuPerq } from "./views.js";
import { readXlsx } from "./importers/xlsx.js";
import { importZerodhaTaxPnl } from "./importers/zerodha.js";
import { parseForm16, parseItr, parsePayslip } from "./importers/form16.js";
import { parseAis } from "./importers/ais.js";
import { parseRentReceipt, combineRent } from "./importers/rent.js";
import { fromWorkbook, fromPdfText, SHEET_KEYS, blankOf } from "./sheets.js";
import * as P from "./proposals.js";

const num = (v) => Number(v) || 0;
const R = () => store.ret;

// ------------------------------------------------------------------ sections
// keys: what the generic readers look for in this section's files. docs: Documents-page ids shown as a checklist.
// show(sit, r): whether the section applies (from the Start answers, or data already entered).
const SECTIONS = [
  { id: "questions", title: "A few questions", sub: "Yes/no answers decide which sections and documents you need.", show: () => true },
  { id: "about", title: "About you", sub: "Name, PAN, date of birth, where you live. Last year's filed ITR fills most of it.", keys: [], docs: ["prevReturn", "pan"], show: () => true },
  { id: "salary", title: "Salary", sub: "Form 16 after the year ends; payslips or the payroll's yearly report during the year.", keys: ["employers"], docs: ["form130", "itcs", "revision", "prevEmployer"], show: (s) => s.salary || s.switchedJob },
  { id: "rsu", title: "RSU and stock awards", sub: "A vest (release) confirmation for each vest, or your stock-plan site's vest report.", keys: ["rsuVests"], docs: ["vestConfirms", "planStatement", "ttbr"], show: (s, r) => s.rsu || r.rsuVests.length },
  { id: "rent", title: "Rent you pay", sub: "Rent receipts or the rent agreement (old regime: HRA or 80GG).", keys: ["rent"], docs: ["rentReceipts"], show: (s, r) => s.rent || num(r.salary.rent?.monthlyRent) },
  { id: "property", title: "House property and home loan", sub: "The lender's interest certificate, sale deed and purchase receipts.", keys: ["houseProperties"], docs: ["loanCert", "saleDeed", "propertyReceipts", "form141", "possession", "rentIncome"], show: (s, r) => s.property || s.homeLoan || s.letOut || s.boughtProperty || r.houseProperties.length },
  { id: "cg", title: "Shares, funds and other sales", sub: "Your broker's tax P&L or capital-gains statement (Excel or PDF), mutual-fund CAS.", keys: ["capitalGains"], docs: ["taxPnl", "cas", "brokerStatements", "soldPropertyDocs", "crypto"], show: (s, r) => s.indianInvest || s.soldProperty || s.crypto || s.rsu || s.foreignStocks || s.losses || r.capitalGains.transactions.length },
  { id: "other", title: "Interest and dividends", sub: "Bank interest certificates, dividend statements.", keys: ["otherSources"], docs: ["interestCerts", "dividends"], show: () => true },
  { id: "foreign", title: "Foreign income and assets", sub: "Broker statements, 1042-S, year-end holdings (for Schedule FA).", keys: ["foreignIncome", "foreignAssets"], docs: ["fsTaxReport", "fsHoldings", "form44"], show: (s, r) => s.rsu || s.foreignStocks || r.foreignIncome.length || r.foreignAssets.length },
  { id: "deductions", title: "Deductions", sub: "Form 12BB, insurance premium receipts, PPF/ELSS/NPS statements, donation receipts. Mostly old regime.", keys: ["deductions"], docs: ["healthIns", "s123docs", "nps", "donations"], show: () => true },
  { id: "taxes", title: "Taxes you paid", sub: "Advance / self-assessment tax challans, TDS certificates (Form 16A).", keys: ["taxesPaid", "advanceTax", "selfAssessmentTax"], docs: ["challans", "otherTds"], show: () => true },
  { id: "ais", title: "AIS check", sub: "Your AIS or TIS from the e-filing portal, compared with everything above.", keys: [], docs: ["ais"], show: () => true },
  { id: "overview", title: "Overview", sub: "Everything in one place before you finish.", show: () => true },
];
// how far along the return is: each section done / started / not needed / to do
const HAS_DATA = {
  about: (r) => !!r.profile.name, rent: (r) => !!num(r.salary.rent?.monthlyRent), other: (r) => Object.values(r.otherSources || {}).some(Boolean),
  deductions: (r) => [r.deductions.s123, r.deductions.s126].some((o) => Object.values(o || {}).some(Boolean)), ais: (r) => !!r.ais?.kind,
};
export function guideProgress(r = R()) {
  const items = visible(r).filter((x) => x.id !== "questions" && x.id !== "overview").map((x) => {
    const miss = missingIn(x.id, r).length, sk = isSkipped(x.id, r);
    const has = HAS_DATA[x.id] ? HAS_DATA[x.id](r) : (ENTRIES[x.id]?.(r) || []).some(([, , n]) => n);
    // done: filled in with nothing required missing (whether through the guide or the normal pages)
    const state = sk ? "skip" : (has || r.guide?.done?.[x.id]) && !miss ? "done" : has || miss < (REQUIRED[x.id]?.(r).length || 0) ? "part" : "todo";
    return { id: x.id, title: x.title, state, miss };
  });
  const done = items.filter((i) => i.state === "done" || i.state === "skip").length;
  return { items, done, total: items.length, pct: items.length ? Math.round((100 * done) / items.length) : 0 };
}
const visible = (r = R()) => { const s = situationsOf(r); return SECTIONS.filter((x) => x.show(s, r)); };

// ------------------------------------------------------------------ state
// pending proposals live in memory until saved (per person + year + section); progress is saved with the return
const pending = new Map();
const rentReceipts = new Map();
const pkey = (sec) => `${store.person.id}|${store.year}|${sec}`;
const pend = (sec) => pending.get(pkey(sec)) || [];
let busy = 0;
const rerender = () => store.update(() => {});
const guideState = () => R().guide || {};
function setGuide(patch) { store.update((x) => { x.guide = { ...(x.guide || {}), ...patch }; }); }

// ------------------------------------------------------------------ reading one file
async function readFile(file, sec) {
  const r = R(), ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  const base = { id: uid(), file: file.name, ocr: false, notes: [], changes: [] };
  if (ext === "xls") return { ...base, kind: "Old Excel format", notes: ["Save it as .xlsx (Excel: File → Save As → Excel Workbook) and upload again."] };
  if (ext === "xlsx" || ext === "csv") {
    const buf = await file.arrayBuffer();
    if (ext === "xlsx") {
      try { const z = await importZerodhaTaxPnl(buf); return { ...base, kind: "Zerodha Tax P&L", ...P.fromZerodha(z, r) }; } catch { /* not Zerodha */ }
    }
    const book = ext === "csv" ? csvBook(file.name, await file.text()) : await readXlsx(buf);
    let found = fromWorkbook(book, sec.keys?.length ? sec.keys : SHEET_KEYS, { single: (sec.keys || []).length === 1 });
    if (!Object.keys(found).length) found = fromWorkbook(book, SHEET_KEYS);
    return { ...base, kind: ext === "csv" ? "CSV" : "Excel", changes: P.fromFound(found, r), notes: Object.values(found).flatMap((f) => f.warnings || []) };
  }
  const { text, method } = await extractText(file);
  const ocr = method === "ocr", kindSuffix = ocr ? " (read from an image)" : method === "word" ? " (Word)" : "";
  const t = { ...base, ocr };
  if (text.replace(/\s/g, "").length < 20) return { ...t, kind: "No text", notes: ["No text could be read. If it is a photo, take it again in good light, flat and straight, or upload the PDF from the website."] };
  const known = [
    [/FORM\s*NO\.?\s*(16|130)\b/i.test(text) && /PART\s*B|Details of Salary|Gross Salary/i.test(text), "Form 16", () => P.fromForm16(parseForm16(text), r, store.year)],
    [/INDIAN INCOME TAX RETURN/.test(text), "Filed ITR", () => P.fromItr(parseItr(text), r)],
    [/Annual Information Statement|Taxpayer Information Summary/i.test(text), "AIS / TIS", () => P.fromAis(parseAis(text), r, store.year)],
    [/earnings/i.test(text) && /deductions/i.test(text) && /pay\s*slip|payslip|salary slip|month of/i.test(text) && !/Tax Projection/i.test(text), "Payslip", () => P.fromPayslip(parsePayslip(text), r, store.year)],
    [/rent receipt|towards (?:the )?(?:house )?rent|received .{0,60}rent/i.test(text) && !/salary|earnings/i.test(text), "Rent receipt", () => {
      const list = [...(rentReceipts.get(pkey(sec.id)) || []), parseRentReceipt(text)];
      rentReceipts.set(pkey(sec.id), list);
      // one combined proposal for all receipts: drop the earlier one
      pending.set(pkey(sec.id), pend(sec.id).filter((p) => p.kind !== "Rent receipts"));
      return P.fromRent(combineRent(list), list, r);
    }],
  ];
  for (const [hit, kind, run] of known) {
    if (!hit) continue;
    try { const res = run(); return { ...t, kind: kind === "Rent receipt" ? "Rent receipts" : kind + kindSuffix, ...res, file: kind === "Rent receipt" ? `${(rentReceipts.get(pkey(sec.id)) || []).length} receipt(s)` : file.name }; }
    catch (err) { t.notes.push(`Looked like a ${kind} but could not be read as one (${err.message}). Trying a general read.`); }
  }
  let found = fromPdfText(text, sec.keys?.length ? sec.keys : SHEET_KEYS);
  if (!Object.keys(found).length) found = fromPdfText(text, SHEET_KEYS);
  const changes = P.fromFound(found, r);
  if (!changes.length) t.notes.push("Nothing matched this section's fields. Type the figures into the form below, or try the document's PDF or Excel download instead.");
  return { ...t, kind: (method === "word" ? "Word document" : ocr ? "Image" : "PDF") + (ocr ? " (read with OCR)" : ""), changes };
}

async function onFiles(files, sec) {
  if (!files.length) return;
  busy += files.length; rerender();
  for (const f of files) {
    try {
      const pr = await readFile(f, sec);
      pending.set(pkey(sec.id), [...pend(sec.id), pr]);
    } catch (err) {
      pending.set(pkey(sec.id), [...pend(sec.id), { id: uid(), file: f.name, kind: "Not read", notes: [err.message], changes: [] }]);
    }
    busy--; rerender();
  }
}

function saveProposals(sec, onlyId) {
  const list = pend(sec.id);
  const todo = onlyId ? list.filter((p) => p.id === onlyId) : list;
  let n = 0;
  store.update((x) => { for (const p of todo) n += P.applyChanges(x, p.changes); });
  pending.set(pkey(sec.id), list.filter((p) => !todo.includes(p)));
  if (!onlyId) rentReceipts.delete(pkey(sec.id));
  toast(n ? `Saved ${n} item${n > 1 ? "s" : ""}.` : "Nothing ticked to save.");
  rerender();
}

// ------------------------------------------------------------------ review UI
const show = (v, type) => (v == null || v === "" ? "—" : type === "bool" ? (v ? "Yes" : "No") : type === "money" ? inr(v) : String(v));
function valueInput(c) {
  const set = (v) => { c.value = v; };
  if (c.type === "bool") return h("select", { onchange: (e) => set(e.target.value === "yes") }, h("option", { value: "yes", selected: !!c.value }, "Yes"), h("option", { value: "no", selected: !c.value }, "No"));
  if (c.type === "date") return h("input", { type: "date", value: c.value || "", onchange: (e) => set(e.target.value) });
  if (c.type === "money" || c.type === "number") return h("input", { type: "text", inputmode: "decimal", value: c.value ?? "", onchange: (e) => set(Number(String(e.target.value).replace(/[,₹\s]/g, "")) || 0) });
  return h("input", { type: "text", value: c.value ?? "", onchange: (e) => set(e.target.value) });
}
function rowInput(c, f) {
  const v = getPath(c.item, f.key);
  const set = (x) => { const parts = f.key.split("."); let o = c.item; for (const k of parts.slice(0, -1)) o = o[k] ||= {}; o[parts.at(-1)] = x; };
  const inp = f.type === "date" ? h("input", { type: "date", value: v || "", onchange: (e) => set(e.target.value) })
    : f.type === "bool" ? h("input", { type: "checkbox", checked: !!v, onchange: (e) => set(e.target.checked) })
    : f.type === "money" || f.type === "number" ? h("input", { type: "text", inputmode: "decimal", value: v ?? "", onchange: (e) => set(Number(String(e.target.value).replace(/[,₹\s]/g, "")) || 0) })
    : f.type === "enum" ? h("select", { onchange: (e) => set(e.target.value) }, (f.options || []).map(([o, l]) => h("option", { value: o, selected: v === o }, l)))
    : h("input", { type: "text", value: v ?? "", onchange: (e) => set(e.target.value) });
  return h("label", { class: "mini" }, h("span", {}, f.label), inp);
}
function reviewCard(sec, pr) {
  const tick = (c) => h("input", { type: "checkbox", checked: c.include, "aria-label": "Save this", onchange: (e) => { c.include = e.target.checked; } });
  const rows = pr.changes.filter((c) => c.t !== "note");
  return h("div", { class: `review${pr.ocr ? " review-ocr" : ""}` },
    h("div", { class: "review-head" }, h("strong", {}, pr.file), h("span", { class: "chip" }, pr.kind), pr.ocr ? h("span", { class: "regime-tag" }, "Check every digit") : null,
      h("span", { class: "muted" }, rows.length ? `${rows.length} item${rows.length > 1 ? "s" : ""} to check` : "nothing to save")),
    pr.ocr ? callout("warn", "Read from an image with text recognition. It can mistake digits (8 for 3, 1 for 7): compare each figure with the document before saving.") : null,
    [...pr.notes, ...pr.changes.filter((c) => c.t === "note").map((c) => c.text)].filter(Boolean).map((n) => h("p", { class: "help" }, n)),
    rows.length ? h("table", { class: "review-table" },
      h("tr", { class: "th" }, h("td", {}, "Save"), h("td", {}, "What"), h("td", {}, "Read from the file"), h("td", {}, "Now"), h("td", {}, "Where it was found")),
      rows.map((c) => c.t === "set" ? h("tr", {}, h("td", {}, tick(c)), h("td", {}, c.label), h("td", {}, valueInput(c)), h("td", { class: "muted" }, show(c.old, c.type)), h("td", { class: "src" }, c.src || ""))
        : c.t === "add" ? h("tr", {}, h("td", {}, tick(c)), h("td", {}, h("strong", {}, `New in ${c.listName}`)),
          h("td", { colspan: 2 }, h("details", {}, h("summary", {}, P.summarise(c)), h("div", { class: "mini-grid" }, (c.fields.length ? c.fields : []).map((f) => rowInput(c, f))))), h("td", { class: "src" }, c.src || ""))
        : h("tr", {}, h("td", {}, tick(c)), h("td", {}, c.label || `${c.listName}`), h("td", { colspan: 3 },
          c.t === "replace" ? `Replace the ${c.listName} list: ${c.count.added} new, ${c.count.updated} updated, ${c.count.removed} removed` : c.t === "drop" ? "" : c.summary || "")))) : null,
    h("div", { class: "row" },
      rows.length ? h("button", { class: "btn btn-primary btn-sm", onclick: () => saveProposals(sec, pr.id) }, "Save ticked items") : null,
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => { pending.set(pkey(sec.id), pend(sec.id).filter((p) => p !== pr)); if (pr.kind === "Rent receipts") rentReceipts.delete(pkey(sec.id)); rerender(); } }, rows.length ? "Discard" : "Remove")));
}

function dropZone(sec) {
  const input = h("input", { type: "file", multiple: true, accept: UPLOAD_ACCEPT, hidden: true, onchange: (e) => { const fs = [...e.target.files]; e.target.value = ""; onFiles(fs, sec); } });
  const zone = h("label", { class: "dropzone", tabindex: 0,
    ondragover: (e) => { e.preventDefault(); zone.classList.add("over"); }, ondragleave: () => zone.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); zone.classList.remove("over"); onFiles([...e.dataTransfer.files], sec); } },
    input, h("span", { class: "dz-ic" }, icon("upload", 24)), h("strong", {}, "Drop your documents here, or click to choose"),
    h("span", { class: "muted" }, "Several at once is fine. They're read on this computer and never uploaded anywhere."),
    h("span", { class: "formats" }, ["PDF", "Excel", "CSV", "Word", "Photo", "Screenshot"].map((f) => h("span", {}, f))),
    busy ? h("span", { class: "busy" }, `Reading ${busy} file${busy > 1 ? "s" : ""}… (the first photo takes longer)`) : null);
  return zone;
}

// documents this section asks for, given the Start answers
const docsOf = (sec, r) => { const sit = situationsOf(r); return DOCS.filter((d) => sec.docs?.includes(d[1]) && (!d[6] || d[6].some((k) => sit[k]))); };
// A section is "not needed" when it is marked so, or when every one of its documents is marked Not needed.
// Then it asks for nothing: no upload, no details, no required fields.
export function isSkipped(secId, r = R()) {
  if (r.guide?.skip?.[secId]) return true;
  const sec = SECTIONS.find((x) => x.id === secId);
  if (!sec?.keys || r.guide?.apply?.[secId]) return false;
  const docs = docsOf(sec, r);
  return docs.length > 0 && docs.every((d) => r.documents?.[d[1]] === "na");
}
// entries already in the return that belong to a section (they still count in the tax if the section is skipped)
const ENTRIES = {
  salary: (r) => [["salary.employers", "employer", r.salary.employers.length]],
  rsu: (r) => [["rsuVests", "vest", r.rsuVests.length]],
  property: (r) => [["houseProperties", "house", r.houseProperties.length]],
  cg: (r) => [["capitalGains.transactions", "sale", r.capitalGains.transactions.length]],
  foreign: (r) => [["foreignIncome", "foreign income entry", r.foreignIncome.length], ["foreignAssets", "foreign asset", r.foreignAssets.length]],
  taxes: (r) => [["taxesPaid.advance", "advance-tax payment", r.taxesPaid.advance.length], ["taxesPaid.selfAssessment", "self-assessment payment", r.taxesPaid.selfAssessment.length]],
};
const CAUTION = {
  foreign: (s) => (s.rsu || s.foreignStocks ? "You said you hold RSUs or foreign shares. Residents must list them in Schedule FA even if they earned nothing, and leaving it out can mean a ₹10 lakh penalty. Mark this not needed only if you held no foreign shares or accounts at any time in the calendar year." : ""),
  salary: (s) => (s.salary ? "You said you earn a salary: salary can't be left out of the return." : ""),
};
function skippedView(sec, r) {
  const ent = (ENTRIES[sec.id]?.(r) || []).filter(([, , n]) => n);
  const caution = CAUTION[sec.id]?.(situationsOf(r));
  const byDocs = !r.guide?.skip?.[sec.id];
  return card("Not needed", h("div", {},
    h("p", {}, byDocs ? "All of this section's documents are marked Not needed, so nothing is asked here." : "You marked this section as not needed, so nothing is asked here.", " Its required fields don't block you."),
    caution ? callout("warn", caution) : null,
    ent.length ? callout("warn", h("div", {}, `Already entered, and still counted in your tax: ${ent.map(([, w, n]) => `${n} ${w}${n > 1 ? "s" : ""}`).join(", ")}. `,
      h("button", { class: "btn btn-secondary btn-sm", onclick: () => removeAll(sec, r, ent) }, "Remove them"))) : null,
    h("button", { class: "btn btn-secondary", onclick: () => store.update((x) => {
      x.guide = { ...(x.guide || {}), skip: { ...(x.guide?.skip || {}), [sec.id]: false }, apply: { ...(x.guide?.apply || {}), [sec.id]: true } };
    }) }, "It does apply to me – ask for the details")));
}
const armedAll = new Set();
function removeAll(sec, r, ent) {
  if (!armedAll.has(sec.id)) { armedAll.add(sec.id); setTimeout(() => armedAll.delete(sec.id), 4000); toast(`Click "Remove them" again to delete ${ent.map(([, w, n]) => `${n} ${w}${n > 1 ? "s" : ""}`).join(", ")}.`); return; }
  armedAll.delete(sec.id);
  store.update((x) => { for (const [path] of ent) { const parts = path.split("."); let o = x; for (const k of parts.slice(0, -1)) o = o[k]; o[parts.at(-1)] = []; } });
  toast("Removed.");
}
const skipBtn = (sec) => h("button", { class: "btn btn-ghost btn-sm", onclick: () => store.update((x) => {
  x.guide = { ...(x.guide || {}), skip: { ...(x.guide?.skip || {}), [sec.id]: true }, apply: { ...(x.guide?.apply || {}), [sec.id]: false } };
}) }, "This section doesn't apply to me");

function docChecklist(sec, r) {
  const st = r.documents || {};
  const docs = docsOf(sec, r);
  if (!docs.length) return null;
  const set = (id, v) => store.update((x) => { x.documents = { ...(x.documents || {}), [id]: x.documents?.[id] === v ? undefined : v }; });
  return h("ul", { class: "doc-mini" }, docs.map(([, id, title, , where]) => h("li", { class: st[id] || "" },
    h("span", {}, h("strong", {}, title), h("span", { class: "muted" }, ` – ${where}`)),
    h("span", { class: "row" },
      h("button", { class: `btn btn-sm ${st[id] === "have" ? "btn-primary" : "btn-ghost"}`, onclick: () => set(id, "have") }, st[id] === "have" ? "✓ Have it" : "Have it"),
      h("button", { class: `btn btn-sm ${st[id] === "na" ? "btn-secondary" : "btn-ghost"}`, onclick: () => set(id, "na") }, "Not needed")))));
}

// ------------------------------------------------------------------ required fields
// Fields the return can't be right without. They carry a red * and the section can't be left until they're filled.
const panCheck = (v) => (v && !PAN_RE.test(String(v).toUpperCase().trim()) ? "A PAN is 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F)" : "");
const dobCheck = (v) => (v && (v > new Date().toISOString().slice(0, 10) || v < "1900-01-01") ? "Check the date" : "");
const fyCheck = (v) => { const y = Number(store.year.slice(0, 4)); return v && (v < `${y}-04-01` || v > `${y + 1}-03-31`) ? `Should be within the tax year (1 Apr ${y} – 31 Mar ${y + 1})` : ""; };
// each entry: [path, label, type, check?]
const REQUIRED = {
  about: () => [["profile.name", "Name", "text"], ["profile.pan", "PAN", "text", panCheck], ["profile.dob", "Date of birth", "date", dobCheck], ["profile.city", "City you live in", "text"]],
  salary: (r) => (!r.salary.employers.length ? [["salary.employers.0.name", "Add your employer (you said you earn a salary)", "text"]] : []).concat(r.salary.employers.flatMap((e, i) => [[`salary.employers.${i}.name`, `Employer ${i + 1}: name`, "text"],
    ...(num(e.basic) || num(e.otherAllowances) ? [] : [[`salary.employers.${i}.basic`, `${e.name || `Employer ${i + 1}`}: basic pay (or the full salary under other allowances)`, "money"]])])),
  rsu: (r) => r.rsuVests.flatMap((v, i) => [[`rsuVests.${i}.date`, `Vest ${i + 1}: date`, "date", fyCheck], [`rsuVests.${i}.shares`, `Vest ${i + 1}: shares`, "number"],
    [`rsuVests.${i}.fmvUsd`, `Vest ${i + 1}: price per share`, "number"], ...(num(v.perquisiteInr) ? [] : [[`rsuVests.${i}.ttbr`, `Vest ${i + 1}: SBI TT buying rate`, "number"]])]),
  rent: () => [["salary.rent.monthlyRent", "Monthly rent", "money"], ["salary.rent.months", "Months rented", "number"]],
  property: (r) => (!r.houseProperties.length && situationsOf(r).property ? [["houseProperties.0.name", "Add your house (you said you own one)", "text"]] : []).concat(r.houseProperties.flatMap((p, i) => [[`houseProperties.${i}.name`, `House ${i + 1}: name or address`, "text"], [`houseProperties.${i}.share`, `House ${i + 1}: your share`, "number"],
    ...(p.use !== "self" ? [[`houseProperties.${i}.annualRent`, `${p.name || `House ${i + 1}`}: rent for the year`, "money"]] : [])])),
  foreign: (r) => [...r.foreignIncome.flatMap((f, i) => [[`foreignIncome.${i}.country`, `Foreign income ${i + 1}: country`, "text"], [`foreignIncome.${i}.grossInr`, `Foreign income ${i + 1}: amount`, "money"]]),
    ...r.foreignAssets.flatMap((a, i) => [[`foreignAssets.${i}.name`, `Foreign asset ${i + 1}: broker / bank`, "text"], [`foreignAssets.${i}.peakValue`, `Foreign asset ${i + 1}: peak value`, "money"], [`foreignAssets.${i}.closingValue`, `Foreign asset ${i + 1}: closing value`, "money"]])],
  taxes: (r) => [...r.taxesPaid.advance.flatMap((a, i) => [[`taxesPaid.advance.${i}.date`, `Advance tax ${i + 1}: date`, "date"], [`taxesPaid.advance.${i}.amount`, `Advance tax ${i + 1}: amount`, "money"]]),
    ...r.taxesPaid.selfAssessment.flatMap((a, i) => [[`taxesPaid.selfAssessment.${i}.date`, `Self-assessment ${i + 1}: date`, "date"], [`taxesPaid.selfAssessment.${i}.amount`, `Self-assessment ${i + 1}: amount`, "money"]])],
};
// what is still missing or wrong in a section: [{ path, label, why }]
export function missingIn(secId, r = R()) {
  if (isSkipped(secId, r)) return [];
  return (REQUIRED[secId]?.(r) || []).flatMap(([path, label, type, check]) => {
    const v = getPath(r, path);
    if (isBlank(v, type)) return [{ path, label, why: "missing" }];
    const bad = check?.(v);
    return bad ? [{ path, label, why: bad }] : [];
  });
}
const reqPaths = (secId) => new Map((REQUIRED[secId]?.(R()) || []).map(([p, , , c]) => [p, c || true]));
let curSec = "";
// a field, marked * when this section requires it
const F = (o) => { const rq = reqPaths(curSec).get(o.path); return field(rq ? { ...o, required: rq } : o); };

// ------------------------------------------------------------------ "details still needed" forms
const itemHead = (title, path, key, i) => h("div", { class: "list-head" }, h("h4", {}, title), removeButton(path, i, blankOf(key)));
const emptyBtn = (path, key) => { const n = (getPath(R(), path) || []).filter((it) => isEmptyItem(it, blankOf(key))).length;
  return n > 1 ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => removeEmpty(path, blankOf(key)) }, `Remove the ${n} empty entries`) : null; };
const addBtn = (path, key, label, extra = {}) => h("button", { class: "btn btn-secondary btn-sm", onclick: () => store.update((x) => { const l = getPath(x, path); l.push({ ...blankOf(key), ...extra, id: uid() }); }) }, `+ ${label}`);

const DETAILS = {
  about: (r) => grid(F({ path: "profile.name", label: "Name", type: "text" }), F({ path: "profile.pan", label: "PAN", type: "text", help: "Also opens your AIS PDF." }),
    F({ path: "profile.dob", label: "Date of birth", type: "date" }), F({ path: "profile.residency", label: "Residential status", type: "select", options: [["ROR", "Resident"], ["RNOR", "Resident but not ordinarily resident"], ["NR", "Non-resident"]] }),
    F({ path: "profile.city", label: "City you live in", type: "text" }), F({ path: "profile.employerType", label: "Employer type", type: "select", options: [["private", "Private / other"], ["govt", "Government"]] }),
    F({ path: "filing.regime", label: "Regime", type: "select", options: [["auto", "Pick the lower tax for me"], ["new", "New regime"], ["old", "Old regime"]] })),
  salary: (r) => h("div", {}, r.salary.employers.map((e, i) => h("div", { class: "detail-item" }, itemHead(e.name || `Employer ${i + 1}`, "salary.employers", "employers", i), grid(
    F({ path: `salary.employers.${i}.name`, label: "Employer", type: "text" }), F({ path: `salary.employers.${i}.basic`, label: "Basic pay (year)", help: "Form 16 has no basic-pay figure: then leave this empty and put the whole salary in Other allowances." }),
    F({ path: `salary.employers.${i}.hra`, label: "HRA (year)" }), F({ path: `salary.employers.${i}.bonus`, label: "Bonus and variable pay" }),
    F({ path: `salary.employers.${i}.otherAllowances`, label: "Other allowances" }), F({ path: `salary.employers.${i}.rsuPerquisite`, label: "RSU / ESOP value taxed as salary" }),
    F({ path: `salary.employers.${i}.employerNps`, label: "Employer's NPS contribution" }), F({ path: `salary.employers.${i}.employerPf`, label: "Employer's PF contribution" }),
    F({ path: `salary.employers.${i}.professionalTax`, label: "Professional tax" }), F({ path: `salary.employers.${i}.tds`, label: "Income tax deducted (TDS)" })))),
    addBtn("salary.employers", "employers", "Add an employer")),
  rsu: (r) => h("div", {}, r.rsuVests.map((v, i) => h("div", { class: "detail-item" }, itemHead(`Vest ${v.date || i + 1} · taxed as salary: ${inr(rsuPerq(v))}`, "rsuVests", "rsuVests", i), grid(
    F({ path: `rsuVests.${i}.date`, label: "Vest date", type: "date" }), F({ path: `rsuVests.${i}.shares`, label: "Shares vested", type: "number" }),
    F({ path: `rsuVests.${i}.fmvUsd`, label: "Price per share (USD)", type: "number" }),
    F({ path: `rsuVests.${i}.ttbr`, label: "SBI TT buying rate (₹/USD)", type: "number", help: "Not on vest documents: SBI's rate on the last day of the month before the vest." }),
    F({ path: `rsuVests.${i}.sharesWithheld`, label: "Shares withheld for tax", type: "number" })))),
    addBtn("rsuVests", "rsuVests", "Add a vest")),
  rent: () => grid(F({ path: "salary.rent.monthlyRent", label: "Monthly rent" }), F({ path: "salary.rent.months", label: "Months rented", type: "number" }),
    F({ path: "salary.rent.metro", label: "In Mumbai, Kolkata, Delhi, Chennai, Hyderabad, Pune, Ahmedabad or Bengaluru", type: "bool" }),
    F({ path: "salary.rent.ownsHouseThere", label: "I own the home I live in", type: "bool" })),
  property: (r) => h("div", {}, r.houseProperties.map((p, i) => h("div", { class: "detail-item" }, itemHead(p.name || `House ${i + 1}`, "houseProperties", "houseProperties", i), grid(
    F({ path: `houseProperties.${i}.name`, label: "Name or address", type: "text" }),
    F({ path: `houseProperties.${i}.use`, label: "How it was used", type: "select", options: [["self", "I live in it"], ["let", "Rented out"], ["deemed", "Empty (3rd+ home)"]] }),
    F({ path: `houseProperties.${i}.share`, label: "Your share (%)", type: "number" }),
    p.use !== "self" ? F({ path: `houseProperties.${i}.annualRent`, label: "Rent for the year" }) : null,
    F({ path: `houseProperties.${i}.interest`, label: "Home-loan interest for the year" }), F({ path: `houseProperties.${i}.principalRepaid`, label: "Principal repaid" }),
    F({ path: `houseProperties.${i}.purchase.date`, label: "Registration date (if bought recently)", type: "date" })))),
    addBtn("houseProperties", "houseProperties", "Add a house")),
  cg: (r) => {
    const tx = r.capitalGains.transactions;
    return h("div", {}, h("p", {}, tx.length ? `${tx.length} sale${tx.length > 1 ? "s" : ""} entered, total sale value ${inr(tx.reduce((a, t) => a + num(t.sale), 0))}. Edit single rows later on the Capital gains page.` : "No sales yet. Upload your broker's statement above."),
      grid(F({ path: "capitalGains.broughtForward.stcl", label: "Short-term loss from earlier years" }), F({ path: "capitalGains.broughtForward.ltcl", label: "Long-term loss from earlier years" }),
        F({ path: "capitalGains.broughtForward.hpLoss", label: "House-property loss from earlier years" })));
  },
  other: () => grid(F({ path: "otherSources.savingsInterest", label: "Savings account interest" }), F({ path: "otherSources.depositInterest", label: "FD / RD interest" }),
    F({ path: "otherSources.otherInterest", label: "Other interest" }), F({ path: "otherSources.dividendsIndia", label: "Dividends (Indian)" }),
    F({ path: "otherSources.interestOnRefund", label: "Interest on a tax refund" })),
  foreign: (r) => h("div", {},
    h("h4", {}, "Foreign income"), r.foreignIncome.map((f, i) => h("div", { class: "detail-item" }, itemHead(`${f.country || "Foreign"} ${f.type || "income"} ${i + 1}`, "foreignIncome", "foreignIncome", i), grid(F({ path: `foreignIncome.${i}.country`, label: "Country", type: "text" }),
      F({ path: `foreignIncome.${i}.type`, label: "Type", type: "select", options: [["dividend", "Dividend"], ["interest", "Interest"], ["other", "Other"]] }),
      F({ path: `foreignIncome.${i}.grossInr`, label: "Gross amount (₹)" }), F({ path: `foreignIncome.${i}.foreignTaxInr`, label: "Foreign tax withheld (₹)" })))),
    h("div", { class: "row" }, addBtn("foreignIncome", "foreignIncome", "Add foreign income"), emptyBtn("foreignIncome", "foreignIncome")),
    h("h4", {}, "Foreign assets (Schedule FA)"), r.foreignAssets.map((a, i) => h("div", { class: "detail-item" }, itemHead(`${a.name || "Foreign asset"} ${i + 1}`, "foreignAssets", "foreignAssets", i), grid(F({ path: `foreignAssets.${i}.name`, label: "Broker / bank", type: "text" }),
      F({ path: `foreignAssets.${i}.kind`, label: "Kind", type: "select", options: [["equity", "Shares"], ["custodial", "Brokerage account"], ["depository", "Bank account"], ["other", "Other"]] }),
      F({ path: `foreignAssets.${i}.peakValue`, label: "Peak value (₹)" }), F({ path: `foreignAssets.${i}.closingValue`, label: "Closing value (₹)" })))),
    h("div", { class: "row" }, addBtn("foreignAssets", "foreignAssets", "Add a foreign asset"), emptyBtn("foreignAssets", "foreignAssets"))),
  deductions: () => h("div", {},
    effectiveRegime() === "new" ? callout("info", "Your return is on the new regime now, where these don't count. Enter them anyway: the Overview compares both regimes.") : null,
    grid(F({ path: "deductions.s123.epf", label: "EPF / VPF (your share)" }), F({ path: "deductions.s123.ppf", label: "PPF" }),
      F({ path: "deductions.s123.elss", label: "ELSS funds" }), F({ path: "deductions.s123.lic", label: "Life insurance premium" }),
      F({ path: "deductions.s123.principal", label: "Home-loan principal" }), F({ path: "deductions.s123.tuition", label: "Children's school fees" }),
      F({ path: "deductions.s123.npsSelf", label: "Your own NPS" }), F({ path: "deductions.s126.selfPremium", label: "Health insurance – family" }),
      F({ path: "deductions.s126.parentsPremium", label: "Health insurance – parents" }), F({ path: "deductions.s126.parentsSenior", label: "A parent is 60+", type: "bool" }),
      F({ path: "deductions.s129", label: "Education-loan interest" }))),
  taxes: (r) => h("div", {}, grid(F({ path: "taxesPaid.tdsOther", label: "TDS on other income" }), F({ path: "taxesPaid.tcs", label: "TCS" })),
    h("h4", {}, "Advance tax"), r.taxesPaid.advance.map((a, i) => h("div", { class: "detail-item" }, itemHead(`Payment ${i + 1}`, "taxesPaid.advance", "advanceTax", i), grid(F({ path: `taxesPaid.advance.${i}.date`, label: "Date paid", type: "date" }), F({ path: `taxesPaid.advance.${i}.amount`, label: "Amount" }), F({ path: `taxesPaid.advance.${i}.challan`, label: "Challan / CIN", type: "text" })))),
    addBtn("taxesPaid.advance", "advanceTax", "Add an advance-tax payment"),
    h("h4", {}, "Self-assessment tax"), r.taxesPaid.selfAssessment.map((a, i) => h("div", { class: "detail-item" }, itemHead(`Payment ${i + 1}`, "taxesPaid.selfAssessment", "selfAssessmentTax", i), grid(F({ path: `taxesPaid.selfAssessment.${i}.date`, label: "Date paid", type: "date" }), F({ path: `taxesPaid.selfAssessment.${i}.amount`, label: "Amount" })))),
    addBtn("taxesPaid.selfAssessment", "selfAssessmentTax", "Add a self-assessment payment")),
};

// ------------------------------------------------------------------ overview
function overview(r) {
  const c = regimeTotals(), eff = effectiveRegime();
  const s = c?.[eff]?.summary;
  const emp = r.salary.employers, tx = r.capitalGains.transactions;
  const gaps = [];
  const PAGE_OF = { about: "profile", salary: "salary", rsu: "salary", rent: "salary", property: "property", foreign: "other", taxes: "taxes" };
  for (const x of visible(r)) for (const m of missingIn(x.id, r)) gaps.push([`${m.label}: ${m.why === "missing" ? "required, not filled" : m.why}`, PAGE_OF[x.id] || x.id]);
  emp.forEach((e) => { if (!num(e.tds)) gaps.push([`${e.name || "Employer"}: no TDS entered`, "salary"]); if (!num(e.basic) && !num(e.otherAllowances)) gaps.push([`${e.name || "Employer"}: no pay entered`, "salary"]); });
  r.houseProperties.forEach((p) => { if (p.use === "let" && !num(p.annualRent)) gaps.push([`${p.name || "House"}: rented out but no rent entered`, "property"]); });
  if ((r.rsuVests.length || situationsOf(r).foreignStocks) && !r.foreignAssets.length) gaps.push(["You hold foreign shares but no foreign assets are listed (Schedule FA)", "other"]);
  if (!r.ais?.kind) gaps.push(["AIS not uploaded: the return hasn't been checked against what was reported about you", "ais"]);
  const lines = [
    ["Salary", emp.length ? `${emp.length} employer${emp.length > 1 ? "s" : ""} · gross ${inr(emp.reduce((a, e) => a + num(e.basic) + num(e.da) + num(e.hra) + num(e.lta) + num(e.bonus) + num(e.otherAllowances) + num(e.perquisites) + num(e.rsuPerquisite) + num(e.esppPerquisite) + num(e.employerNps), 0))} · TDS ${inr(emp.reduce((a, e) => a + num(e.tds), 0))}` : "None", "salary"],
    ["RSU vests", r.rsuVests.length ? `${r.rsuVests.length} · value ${inr(r.rsuVests.reduce((a, v) => a + rsuPerq(v), 0))}` : "None", "salary"],
    ["House property", r.houseProperties.length ? r.houseProperties.map((p) => `${(p.name || "House").slice(0, 30)} (${p.use}, interest ${inr(p.interest)})`).join(" · ") : "None", "property"],
    ["Capital gains", tx.length ? `${tx.length} sales · sale value ${inr(tx.reduce((a, t) => a + num(t.sale), 0))}${s ? ` · taxable ${inr(s.cg)}` : ""}` : "None", "cg"],
    ["Interest and dividends", inr(num(r.otherSources.savingsInterest) + num(r.otherSources.depositInterest) + num(r.otherSources.otherInterest) + num(r.otherSources.dividendsIndia)), "other"],
    ["Foreign", `${r.foreignIncome.length} income item(s) · ${r.foreignAssets.length} asset(s)`, "other"],
    ["Deductions", s ? `${inr(c.old.summary.deductions)} in the old regime · ${inr(c.new.summary.deductions)} in the new` : "—", "deductions"],
    ["Taxes paid", `TDS ${inr(emp.reduce((a, e) => a + num(e.tds), 0) + num(r.taxesPaid.tdsOther))} · advance ${inr(r.taxesPaid.advance.reduce((a, x) => a + num(x.amount), 0))} · self-assessment ${inr(r.taxesPaid.selfAssessment.reduce((a, x) => a + num(x.amount), 0))}`, "taxes"],
  ];
  return h("div", {},
    c ? card("Your tax", h("div", { class: "cards-2" },
      h("div", { class: `regime${c.better === "new" ? " best" : ""}` }, h("div", { class: "muted" }, "New regime"), h("div", { class: "big" }, inr(c.new.summary.netTax)), c.better === "new" ? h("span", { class: "badge" }, "Lower") : null),
      h("div", { class: `regime${c.better === "old" ? " best" : ""}` }, h("div", { class: "muted" }, "Old regime"), h("div", { class: "big" }, inr(c.old.summary.netTax)), c.better === "old" ? h("span", { class: "badge" }, "Lower") : null)),
      { sub: s ? `Using the ${eff} regime: ${s.payable >= 0 ? `${inr(s.payable)} still to pay` : `refund of ${inr(-s.payable)}`}.` : "" }) : null,
    gaps.length ? card(`Still to check (${gaps.length})`, h("ul", {}, gaps.map(([t, page]) => h("li", {}, t, " – ", h("a", { href: `#/${page}` }, "fix"))))) : callout("ok", "Nothing missing that the tool can spot."),
    card("What you entered", h("table", { class: "kv" }, lines.map(([k, v, page]) => h("tr", {}, h("td", {}, k), h("td", {}, v), h("td", {}, h("a", { href: `#/${page}` }, "Edit")))))));
}

// ------------------------------------------------------------------ the page
export function guide() {
  const r = R(), g = guideState(), secs = visible(r);
  let i = Math.min(Math.max(0, secs.findIndex((x) => x.id === g.at)), secs.length - 1);
  if (i < 0) i = 0;
  if (!r.onboarded && secs[i].id !== "questions") i = 0;
  const sec = secs[i];
  curSec = sec.id;
  const missing = missingIn(sec.id, r);
  const allMissing = sec.id === "overview" ? secs.flatMap((x) => missingIn(x.id, r).map((m) => ({ ...m, sec: x }))) : [];
  const go = (k) => { const nx = secs[Math.min(Math.max(0, i + k), secs.length - 1)]; setGuide({ at: nx.id, done: { ...(g.done || {}), [sec.id]: k > 0 ? true : g.done?.[sec.id] } }); window.scrollTo(0, 0); };
  const unsaved = pend(sec.id).filter((p) => p.changes.some((c) => c.t !== "note" && c.include)).length;
  const finish = () => {
    if (allMissing.length) { toast(`${allMissing.length} required field${allMissing.length > 1 ? "s are" : " is"} still empty: see the list.`); return; } store.update((x) => { x.guide = { ...(x.guide || {}), finished: true, at: "overview" }; x.onboarded = true; }); location.hash = "#/"; toast("All sections are now in the menu. Edit anything there."); };

  const prog = Object.fromEntries(guideProgress(r).items.map((x) => [x.id, x.state]));
  const isDone = (id) => prog[id] === "done" || (id === "questions" && r.onboarded) || (!(id in prog) && g.done?.[id]);
  const steps = h("ol", { class: "guide-steps" }, secs.map((x, k) => { const sk = isSkipped(x.id, r), dn = isDone(x.id); return h("li", { class: `${k === i ? "on" : ""} ${dn ? "done" : ""} ${sk ? "skipped" : ""}` },
    h("button", { onclick: () => setGuide({ at: x.id }), disabled: !r.onboarded && x.id !== "questions", title: sk ? "Not needed" : null }, h("span", { class: "n" }, sk ? "–" : dn ? "✓" : String(k + 1)), x.title, sk ? h("span", { class: "muted" }, " · not needed") : null)); }));

  let body;
  if (sec.id === "questions") {
    body = h("div", {}, start({ inGuide: true, onDone: () => go(1) }));
  } else if (sec.id === "ais") {
    body = h("div", {}, aisCheck({ embedded: true }));
  } else if (sec.id === "overview") {
    body = overview(r);
  } else {
    const pr = pend(sec.id);
    body = isSkipped(sec.id, r) ? skippedView(sec, r) : h("div", {},
      card("1 · Upload the documents", h("div", {}, docChecklist(sec, r), dropZone(sec)), { actions: skipBtn(sec) }),
      pr.length ? card(`2 · Check what was read${unsaved ? ` (${unsaved} not saved yet)` : ""}`, h("div", {},
        h("p", { class: "muted" }, "Every figure shows the line it came from. Correct anything that's wrong, untick what you don't want, then save."),
        pr.map((p) => reviewCard(sec, p)),
        pr.length > 1 && unsaved ? h("button", { class: "btn btn-primary", onclick: () => saveProposals(sec) }, "Save everything ticked") : null)) : null,
      card(`${pr.length ? 3 : 2} · Check and complete the details`, h("div", {},
        h("p", { class: "muted" }, "Saved as you type. ", h("span", { class: "req" }, "*"), " = required: the section can't be finished without it."),
        DETAILS[sec.id] ? DETAILS[sec.id](r) : null)));
  }
  return h("div", { class: "guide" },
    h("aside", { class: "guide-side" }, h("div", { class: "nav-title" }, "Guided setup"),
      ((p) => h("div", { class: "guide-progress" }, h("small", {}, `${p.done} of ${p.total} sections done · ${p.pct}%`), h("div", { class: "ready-bar" }, h("span", { style: `width:${p.pct}%` }))))(guideProgress(r)),
      steps,
      h("a", { class: "nav-more", href: "#/" }, "Leave the guide for now")),
    h("div", { class: "guide-main" },
      h("div", { class: "page-head" }, h("p", { class: "muted" }, `Step ${i + 1} of ${secs.length}`), h("h1", {}, sec.title), h("p", { class: "sub" }, sec.sub)),
      body,
      missing.length && sec.id !== "questions" ? callout("warn", h("strong", {}, `Required before you continue (${missing.length}):`), h("ul", { class: "req-list" }, missing.map((m) => h("li", {}, m.label, m.why === "missing" ? "" : ` – ${m.why}`)))) : null,
      allMissing.length ? callout("warn", h("strong", {}, `Required fields still empty (${allMissing.length}). Finish is blocked until they are filled:`),
        h("ul", { class: "req-list" }, allMissing.map((m) => h("li", {}, h("button", { class: "linklike", onclick: () => setGuide({ at: m.sec.id }) }, m.sec.title), ": ", m.label, m.why === "missing" ? "" : ` – ${m.why}`)))) : null,
      sec.id === "questions" ? null : h("nav", { class: "stepfoot" },
        i > 0 ? h("button", { class: "btn btn-ghost", onclick: () => go(-1) }, "← Back") : h("span"),
        unsaved ? h("span", { class: "warn-text" }, `${unsaved} file${unsaved > 1 ? "s" : ""} read but not saved`) : h("span"),
        sec.id === "overview" ? h("button", { class: "btn btn-primary", onclick: finish, "aria-disabled": allMissing.length ? "true" : null }, "Finish and show all sections")
          : h("button", { class: "btn btn-primary", "aria-disabled": missing.length ? "true" : null, onclick: () => {
            if (unsaved) saveProposals(sec);
            const still = missingIn(sec.id);
            if (still.length) { toast(`Fill the ${still.length} required field${still.length > 1 ? "s" : ""} marked * first.`); document.querySelector(".field.need input, .field.need select")?.focus(); return; }
            go(1);
          } }, unsaved ? "Save and continue →" : "Continue →"))));
}
