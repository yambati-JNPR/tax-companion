// Page views. Each view returns a DOM node built from the current return in the store.
import { store, getPath, uid } from "./store.js";
import { h, inr, lakh, field, grid, card, listEditor, citeChips, callout, download, toast, capMeter, effectiveRegime, regimeTotals, PAN_RE, icon } from "./ui.js";
import { guideProgress } from "./guide.js";
import { compareRegimes, compute, computeCgTxn, dueDate, taxYearBounds, taxYearOf, parseDate, ageCategory } from "./engine/compute.js";
import { ACT, FINANCE_DEFAULTS, CII_DEFAULTS } from "./engine/rates.js";
import { TOPICS, CONCORDANCE } from "./explain.js";
import { sampleReturn } from "./sample.js";
import { importZerodhaTaxPnl } from "./importers/zerodha.js";
import { docProgress, situationsCard, situationsOf, SITUATIONS } from "./documents.js";
import { regimeBars, incomeMix } from "./interactive.js";
import { parseForm16, form16ToEmployer, parseItr, parsePayslip } from "./importers/form16.js";
import { readXlsx } from "./importers/xlsx.js";
import { parseAis, AIS_CATEGORIES } from "./importers/ais.js";
import { writeXlsx } from "./importers/xlsx-write.js";
import { SHEET_KEYS, sheetName, toWorkbook, fromWorkbook, fromPdfText, mergeRows, pathOf, isList } from "./sheets.js";

// ---- PDF imports (text extracted on this computer by the local server)
// Password-protected PDFs: the portal's AIS / TIS / Form 26AS open with your PAN in small letters followed by your date of
// birth as DDMMYYYY (e.g. abcde1234f01011990). That is tried first from "About the person"; otherwise the page asks.
// The password is sent only to this computer's local server and is not saved.
const portalPassword = () => {
  const pr = R().profile || {}, d = (pr.dob || "").split("-");
  return pr.pan && d.length === 3 ? `${pr.pan.trim().toLowerCase()}${d[2]}${d[1]}${d[0]}` : "";
};
async function extractPost(buf, name, pw) {
  const res = await fetch("/api/extract", { method: "POST", headers: { "x-itr-companion": "1", "content-type": "application/octet-stream", "x-filename": encodeURIComponent(name).replace(/%2E/gi, "."), ...(pw ? { "x-pdf-password": pw } : {}) }, body: buf });
  return { status: res.status, text: await res.text(), method: res.headers.get("x-extract-method") || "" };
}
// Text of a PDF, scan, photo or Word file, read on this computer. method: "text" | "ocr" | "word".
export async function extractText(file) {
  const buf = await file.arrayBuffer();
  let r = await extractPost(buf, file.name);
  if (r.status === 401 && portalPassword()) r = await extractPost(buf, file.name, portalPassword());
  while (r.status === 401) {
    const pw = await askPassword(file.name, r.text);
    if (!pw) throw new Error("Not imported: the PDF needs its password.");
    r = await extractPost(buf, file.name, pw);
  }
  if (r.status !== 200) throw new Error(r.text || `Could not read ${file.name} (${r.status})`);
  return { text: r.text, method: r.method };
}
export async function pdfText(file) { return (await extractText(file)).text; }
// In-page password box (no browser pop-up). Resolves with the password, or "" if cancelled.
function askPassword(name, why) {
  return new Promise((resolve) => {
    const input = h("input", { type: "password", autocomplete: "off", "aria-label": "PDF password", style: "width:100%;padding:.45rem .6rem;margin:.5rem 0" });
    const done = (v) => { box.remove(); resolve(v); };
    const box = h("div", { class: "pw-overlay", role: "dialog", "aria-modal": "true" },
      h("form", { class: "card pw-box", onsubmit: (e) => { e.preventDefault(); done(input.value); } },
        h("div", { class: "card-body" },
          h("h3", {}, "This PDF is password-protected"),
          h("p", { class: "muted" }, `${name}: ${why} For AIS, TIS and Form 26AS the password is your PAN in small letters followed by your date of birth (DDMMYYYY). Add both on "About the person" and the app tries it for you.`),
          input,
          h("div", { class: "row" }, h("button", { class: "btn btn-primary", type: "submit" }, "Open"), h("button", { class: "btn btn-ghost", type: "button", onclick: () => done("") }, "Cancel")))));
    document.body.append(box);
    input.focus();
  });
}
async function importForm16(e, pre) {
  const f = e?.target?.files?.[0]; if (e?.target) e.target.value = "";
  if (!f && pre == null) return;
  try {
    const p = parseForm16(pre ?? await pdfText(f));
    const ty = store.year;
    if (p.taxYear && p.taxYear !== ty) {
      store.update((x) => { x.priorYear = { ...(x.priorYear || {}), form16: p }; });
      toast(`This Form 16 is for ${p.taxYear} (AY ${p.assessmentYear}), not ${ty}. Saved as last year's reference – see Documents.`);
      return;
    }
    store.update((x) => {
      const i = x.salary.employers.findIndex((em) => (p.tan && em.tan === p.tan) || (em.name || "").toLowerCase() === p.employer.toLowerCase());
      const emp = form16ToEmployer(p, i >= 0 ? x.salary.employers[i] : { id: uid() });
      if (i >= 0) x.salary.employers[i] = emp; else x.salary.employers.push(emp);
      x.documents = { ...(x.documents || {}), form130: "have" };
    });
    toast(`Imported ${p.employer}: salary ${inr(p.salary17_1)}, perquisites ${inr(p.perquisites)}, TDS ${inr(p.tds)}. Add basic and HRA from a payslip for the old-regime HRA exemption.`);
  } catch (err) { toast(err.message); }
}
async function importItr(e, pre) {
  const f = e?.target?.files?.[0]; if (e?.target) e.target.value = "";
  if (!f && pre == null) return;
  try {
    const p = parseItr(pre ?? await pdfText(f));
    let addedHouse = false;
    store.update((x) => {
      x.priorYear = { ...(x.priorYear || {}), itr: p };
      const cf = p.carryForward || {};
      x.capitalGains.broughtForward = { stcl: cf.stcl || 0, ltcl: cf.ltcl || 0, hpLoss: cf.hpLoss || 0 };
      x.documents = { ...(x.documents || {}), prevReturn: "have" };
      // Property details carry over; this year's rent and interest do not, so those stay for the user to enter.
      if (p.property?.address && !(x.houseProperties || []).some((h) => (h.name || "").toLowerCase().slice(0, 20) === p.property.address.toLowerCase().slice(0, 20))) {
        x.houseProperties.push({ id: uid(), name: p.property.address, use: p.property.letOut ? "let" : "self", share: p.property.share || 100, annualRent: 0, fairRent: 0, municipalTax: 0, interest: 0, preConstructionInterest: 0, preConstructionYearIndex: 1, loanForAcquisition: true, purchase: {}, source: `Filed ${p.form} AY ${p.assessmentYear}` });
        addedHouse = true;
      }
    });
    toast(`Read ${p.form} for AY ${p.assessmentYear}: ${p.regime} regime, total income ${inr(p.totalIncome)}, ${p.refund ? "refund " + inr(p.refund) : "payable " + inr(p.payable)}. Losses carried forward copied in.${addedHouse ? ` House "${p.property.address.slice(0, 40)}" added under House property: enter this year's rent and interest (last year: rent ${inr(p.property.rent)}, interest ${inr(p.property.interest)}).` : ""}`);
  } catch (err) { toast(err.message); }
}
async function importPayslip(e, pre) {
  const f = e?.target?.files?.[0]; if (e?.target) e.target.value = "";
  if (!f && pre == null) return;
  try {
    const p = parsePayslip(pre ?? await pdfText(f));
    const ty = store.year, fy0 = Number(ty.slice(0, 4));
    const inYear = (p.month >= 4 && p.year === fy0) || (p.month < 4 && p.year === fy0 + 1);
    if (!inYear) { toast(`This payslip is for ${p.month}/${p.year}, outside tax year ${ty}.`); return; }
    store.update((x) => {
      const key = (p.employer || "").toLowerCase().slice(0, 12);
      let i = x.salary.employers.findIndex((em) => key && (em.name || "").toLowerCase().startsWith(key));
      if (i < 0) { x.salary.employers.push({ id: uid(), name: p.employer || "Employer" }); i = x.salary.employers.length - 1; }
      const em = x.salary.employers[i];
      Object.assign(em, p.projected, { professionalTax: p.professionalTax, source: `Payslip ${p.month}/${p.year} projected to March` });
      x.deductions.s123 = { ...(x.deductions.s123 || {}), epf: Math.round(p.epf + p.vpf) };
      x.documents = { ...(x.documents || {}), itcs: "have" };
    });
    const notes = [p.healthPremiumYtd && `health-insurance premium ₹${p.healthPremiumYtd.toLocaleString("en-IN")} deducted so far – add it under Deductions (s.126) for the people it covers`,
      p.esppYtd && `ESPP contributions ₹${p.esppYtd.toLocaleString("en-IN")} – not deductible; a purchase before 31 March creates a perquisite`].filter(Boolean);
    toast(`Payslip read and projected to March (${p.monthsLeft} months left). Your EPF ₹${Math.round(p.epf).toLocaleString("en-IN")} is now under s.123.${notes.length ? " Check: " + notes.join("; ") + "." : ""} Increments and bonuses still to come aren't in a payslip – add them by hand.`);
  } catch (err) { toast(err.message); }
}
export const importButtons = {
  payslip: () => h("label", { class: "btn btn-secondary btn-sm" }, "Import latest payslip (PDF)…", h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, onchange: importPayslip })),
  form16: () => h("label", { class: "btn btn-primary btn-sm" }, "Import Form 16 / Form No. 130 (PDF)…", h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, onchange: importForm16 })),
  itr: () => h("label", { class: "btn btn-secondary btn-sm" }, "Import last year's filed ITR (PDF)…", h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, onchange: importItr })),
};

// ---- Excel / PDF round trip for list pages (sheets.js)
let lastImport = null; // { at, keys, before: { path: value }, lines: [] } – kept in memory for Undo
const tyLabel = () => `${(R().profile?.name || store.person?.name || "return").replace(/[^\w-]+/g, "_")}-${store.year}`;
function exportExcel(keys) {
  const book = toWorkbook(R(), keys);
  const name = keys.length === 1 ? sheetName(keys[0]).replace(/\W+/g, "-").toLowerCase() : "income-details";
  download(`${name}-${tyLabel()}.xlsx`, writeXlsx(book), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
export function csvBook(name, text) {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l, i) => {
    const cells = {};
    parseCsvLine(l).forEach((v, j) => { if (String(v).trim() !== "") cells[String.fromCharCode(65 + j)] = v; });
    return { row: i + 1, cells };
  }).filter((r) => Object.keys(r.cells).length);
  return { [name.replace(/\.csv$/i, "")]: rows };
}
// Documents that have their own reader. Checked first, so "upload" on any page does the right thing with them.
const KNOWN_PDFS = [
  { name: "Form 16 / Form No. 130", test: (t) => /FORM\s*NO\.?\s*(16|130)\b/i.test(t) && /PART\s*B|Details of Salary|Gross Salary/i.test(t), run: (t) => importForm16(null, t) },
  { name: "filed ITR", test: (t) => /INDIAN INCOME TAX RETURN/.test(t), run: (t) => importItr(null, t) },
  { name: "AIS / TIS", test: (t) => /Annual Information Statement|Taxpayer Information Summary/i.test(t), run: (t) => importAisText(t) },
  { name: "payslip", test: (t) => /earnings/i.test(t) && /deductions/i.test(t) && /pay\s*slip|payslip|salary slip|month of/i.test(t) && !/Tax Projection/i.test(t), run: (t) => importPayslip(null, t) },
];

// One handler for every section's upload button: .xlsx, .csv or .pdf.
async function importAny(e, keys, { patchInto } = {}) {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try {
    let found, kind;
    if (!/\.(xlsx|csv)$/i.test(f.name)) { // PDF, scan, photo or Word
      const text = await pdfText(f);
      const known = KNOWN_PDFS.find((k) => k.test(text));
      if (known) { await known.run(text); return; }
      found = fromPdfText(text, keys);
      kind = "PDF";
      if (!Object.keys(found).length) {
        toast(text.trim().length < 50
          ? `${f.name} has no text layer (a scan or photo), so nothing could be read. Download the statement as a PDF from the website, or type the figures in.`
          : `Nothing in ${f.name} matched ${keys.map(sheetName).join(", ")}. It needs a table with headings like ${keys.filter(isList).length ? "\"Date\", \"Shares\", \"Amount\"" : "\"Interest\", \"PPF\""}, or lines such as "Interest Component  ₹6,12,345". Use Download Excel, fill it in, and upload that instead.`);
        return;
      }
    } else {
      const book = /\.csv$/i.test(f.name) ? csvBook(f.name, await f.text()) : await readXlsx(await f.arrayBuffer());
      found = fromWorkbook(book, keys, { single: keys.length === 1 });
      kind = "Excel";
      if (!Object.keys(found).length) { toast(`No matching sheet found. Expected a sheet named ${keys.map((k) => `"${sheetName(k)}"`).join(" or ")}. Download the Excel file first to see the layout.`); return; }
    }
    applyFound(found, f.name, kind, { patchInto });
  } catch (err) { toast(`Could not read ${f.name}: ${err.message}`); }
}

function applyFound(found, fileName, kind, { patchInto } = {}) {
  const before = {}, lines = [], warnings = [];
  store.update((x) => {
    for (const imp of Object.values(found)) {
      const path = pathOf(imp.key);
      if (!(path in before)) before[path] = structuredClone(getPath(x, path));
      if (imp.values) {
        for (const [p, v] of Object.entries(imp.values)) setPathIn(x, p, v);
        lines.push(`${sheetName(imp.key)}: ${Object.keys(imp.values).length} value${Object.keys(imp.values).length === 1 ? "" : "s"} updated`);
        if (imp.lines?.length) warnings.push(...imp.lines.map((l) => `Read from the PDF, ${l}`));
        continue;
      }
      const list = getPath(x, path) || [];
      // A loan certificate is for a house already entered: update that house, not add a new one.
      let into = imp.key === "houseProperties" ? patchInto : undefined;
      if (into == null && imp.key === "houseProperties" && imp.fromPdf && imp.rows.length === 1 && list.length) {
        const nm = (imp.rows[0].name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const hit = nm ? list.findIndex((h0) => { const a = (h0.name || "").toLowerCase().replace(/[^a-z0-9]/g, ""); return a && (a.includes(nm.slice(0, 10)) || nm.includes(a.slice(0, 10))); }) : -1;
        into = hit >= 0 ? hit : list.length === 1 ? 0 : undefined;
      }
      const m = mergeRows(imp.key, list, imp, { patchInto: into });
      setPathIn(x, path, m.list);
      lines.push(`${sheetName(imp.key)}: ${into != null ? `"${list[into]?.name || "property"}" updated` : [m.added && `${m.added} added`, m.updated && `${m.updated} updated`, m.removed && `${m.removed} removed`, m.skipped && `${m.skipped} already there, skipped`].filter(Boolean).join(", ") || "nothing to change"}${imp.synced || into != null ? "" : " (added; your other rows kept)"}`);
      if (imp.unknown?.length) warnings.push(`Columns not used: ${imp.unknown.slice(0, 8).join(", ")}${imp.unknown.length > 8 ? "…" : ""}`);
      warnings.push(...imp.warnings);
    }
  });
  if (kind === "PDF") warnings.unshift("Read from a PDF: check each figure against the document. Undo if anything landed in the wrong place.");
  lastImport = { at: Date.now(), file: fileName, before, lines, warnings };
  store.update(() => {}); // re-render so the summary shows
  toast(lines.join(" · "));
}
function setPathIn(x, path, v) { const parts = path.split("."); let o = x; for (const k of parts.slice(0, -1)) { if (o[k] == null) o[k] = {}; o = o[k]; } o[parts.at(-1)] = v; }

function undoImport() {
  if (!lastImport) return;
  const { before } = lastImport;
  lastImport = null;
  store.update((x) => { for (const [path, v] of Object.entries(before)) { const parts = path.split("."); let o = x; for (const k of parts.slice(0, -1)) o = o[k]; o[parts.at(-1)] = v; } });
  toast("Import undone");
}
// Printable tables → the browser's print dialog → "Save as PDF". Uses a hidden frame, so no pop-up.
function exportPdf(keys) {
  const book = toWorkbook(R(), keys, { withReadme: false });
  const money = /INR|amount|value|rent|interest|principal|price|tax|gst|costs|proceeds|income|perquisite|exempt/i;
  const fmt = (v, head) => (typeof v === "number" && money.test(head) ? inr(v) : v === "" || v == null ? "" : String(v));
  const tables = book.map((sh) => {
    const kv = sh.rows[0][0] === "Item";
    const head = sh.rows[0].slice(0, kv ? 2 : -1);
    const body = sh.rows.slice(1).map((r) => r.slice(0, head.length)).filter((r) => !kv || (r[1] && r[1] !== "no"))
      .map((r) => (kv && typeof r[1] === "number" && !/years|months/i.test(r[0]) ? [r[0], inr(r[1])] : r));
    // drop columns that are empty in every row so the page fits
    const keep = head.map((_, i) => body.some((r) => r[i] !== "" && r[i] != null && r[i] !== 0 && r[i] !== "no"));
    const H = head.filter((_, i) => keep[i]);
    return `<h2>${sh.name}</h2>${body.length ? `<table><thead><tr>${H.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.filter((_, i) => keep[i]).map((v, i) => `<td class="${typeof v === "number" ? "n" : ""}">${fmt(v, H[i]).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "<p>None entered.</p>"}`;
  }).join("");
  const fr = document.createElement("iframe");
  fr.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  document.body.append(fr);
  fr.contentDocument.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${keys.length === 1 ? sheetName(keys[0]) : "Income details"} – ${tyLabel()}</title><style>
    @page{size:A4 landscape;margin:12mm} body{font:10px system-ui,sans-serif;color:#111} h1{font-size:15px;margin:0 0 2px} .sub{color:#555;margin:0 0 10px}
    h2{font-size:12px;margin:14px 0 4px} table{border-collapse:collapse;width:100%} th,td{border:1px solid #ccc;padding:3px 5px;text-align:left;vertical-align:top}
    th{background:#e3efed} td.n{text-align:right;font-variant-numeric:tabular-nums} tr{break-inside:avoid}</style></head><body>
    <h1>${R().profile?.name || store.person?.name || ""} – tax year ${store.year}</h1><p class="sub">From ITR Companion on ${new Date().toLocaleDateString("en-IN")}. Not a prescribed form.</p>${tables}</body></html>`);
  fr.contentDocument.close();
  setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 1000); }, 100);
}
export const UPLOAD_ACCEPT = ".xlsx,.csv,.pdf,.doc,.docx,.rtf,.png,.jpg,.jpeg,.heic,.heif,.webp,.tif,.tiff,image/*,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
// Upload button for one item, e.g. a loan certificate for this house.
export function uploadInto(keys, label, patchInto) {
  return h("label", { class: "btn btn-ghost btn-sm" }, label, h("input", { type: "file", accept: UPLOAD_ACCEPT, hidden: true, onchange: (e) => importAny(e, keys, { patchInto }) }));
}
// Buttons for a page. keys: lists this page owns.
export function sheetTools(keys, { note } = {}) {
  const label = keys.length === 1 ? sheetName(keys[0]).toLowerCase() : "these details";
  return h("div", { class: "sheet-tools" },
    h("div", { class: "row" },
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => exportExcel(keys), title: `Download ${label} as an Excel workbook you can edit and import back` }, "⬇ Download Excel"),
      h("label", { class: "btn btn-secondary btn-sm", title: "Excel (.xlsx), CSV or PDF: this app's own workbook, a statement from your broker, bank or employer, Form 16, a payslip, last year's ITR or your AIS" }, "⬆ Upload Excel or PDF…",
        h("input", { type: "file", accept: UPLOAD_ACCEPT, hidden: true, onchange: (e) => importAny(e, keys) })),
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => exportPdf(keys), title: "Opens the print dialog: choose Save as PDF" }, "🖨 Save as PDF"),
      note ? h("span", { class: "muted" }, note) : null),
    lastImport && Object.keys(lastImport.before).some((p) => keys.map(pathOf).includes(p))
      ? callout(lastImport.warnings.length ? "warn" : "ok",
        h("strong", {}, `Imported ${lastImport.file}. `), lastImport.lines.join(" · "),
        lastImport.warnings.length ? h("ul", {}, lastImport.warnings.slice(0, 10).map((w) => h("li", {}, w)), lastImport.warnings.length > 10 ? h("li", {}, `…and ${lastImport.warnings.length - 10} more`) : null) : null,
        h("div", { class: "row" }, h("button", { class: "btn btn-ghost btn-sm", onclick: undoImport }, "Undo this import"),
          h("button", { class: "btn btn-ghost btn-sm", onclick: () => { lastImport = null; store.update(() => {}); } }, "Dismiss")))
      : null);
}

// ============================================================ AIS check
async function importAisText(text) {
  const a = parseAis(text);
  if (a.fy && a.fy !== store.year) toast(`Note: this ${a.kind} is for FY ${a.fy}, but you are working on ${store.year}.`);
  store.update((x) => { x.ais = { ...a, at: new Date().toISOString().slice(0, 10) }; x.documents = { ...(x.documents || {}), ais: "have" }; });
  toast(`${a.kind} read: ${Object.keys(a.values).length} kinds of income found. Check each figure against the PDF on the AIS check page.`);
  if (!location.hash.startsWith("#/ais")) location.hash = "#/ais";
}
const sumBy = (arr, f) => (arr || []).reduce((a, x) => a + (Number(f(x)) || 0), 0);
const SALE_TYPES = ["listedEquity", "equityMF", "debtMF", "otherMF", "listedBond"];
// What the return has for each AIS category, and where to fix it.
const AIS_OURS = {
  salary: [(r) => sumBy(r.salary.employers, (e) => num(e.basic) + num(e.da) + num(e.hra) + num(e.lta) + num(e.bonus) + num(e.otherAllowances) + num(e.perquisites) + num(e.rsuPerquisite) + num(e.esppPerquisite) + num(e.leaveEncashment) + num(e.profitsInLieu) + num(e.employerNps)), "salary",
    "AIS shows gross salary as your employer reported it. A difference of exempt allowances (HRA, LTA) is normal; a whole missing employer is not."],
  interest: [(r) => num(r.otherSources.savingsInterest) + num(r.otherSources.depositInterest) + num(r.otherSources.otherInterest), "other", "Banks report savings and FD interest. Include interest on all accounts, including joint ones where you are first holder."],
  dividends: [(r) => num(r.otherSources.dividendsIndia), "other", ""],
  refundInterest: [(r) => num(r.otherSources.interestOnRefund), "other", "Interest on last year's refund is taxable this year."],
  securitiesSale: [(r) => sumBy(r.capitalGains.transactions.filter((t) => !t.foreign && SALE_TYPES.includes(t.assetType)), (t) => t.sale), "cg", "AIS shows the total sale value. Every sale behind it needs a row on Capital gains."],
  rent: [(r) => sumBy(r.houseProperties.filter((p) => p.use === "let"), (p) => num(p.annualRent) * (num(p.share) || 100) / 100), "property", ""],
  propertyPurchase: [(r) => sumBy(r.houseProperties, (p) => num(p.purchase?.consideration) * (num(p.share) || 100) / 100), "property", "Not income: but the price and TDS here should match what the registrar reported."],
  propertySale: [(r) => sumBy(r.capitalGains.transactions.filter((t) => t.assetType === "property"), (t) => t.sale), "cg", ""],
  tcs: [(r) => num(r.taxesPaid.tcs), "taxes", "TCS is tax already paid: claim all of it."],
  taxPaid: [(r) => sumBy(r.taxesPaid.advance, (a) => a.amount) + sumBy(r.taxesPaid.selfAssessment, (a) => a.amount), "taxes", "Every challan in AIS should be on Taxes paid, or you pay twice."],
};
const PAGE_LABEL = { salary: "Salary", other: "Other & foreign income", cg: "Capital gains", property: "House property", taxes: "Taxes paid" };

export function aisCheck({ embedded } = {}) {
  const r = R(), a = r.ais || { values: {}, lines: {} };
  const rows = AIS_CATEGORIES.map(([k, label]) => {
    const [ours, page, note] = AIS_OURS[k];
    const mine = Math.round(ours(r)), theirs = num(a.values?.[k]);
    const diff = theirs - mine, tol = Math.max(100, 0.01 * Math.max(mine, theirs));
    const status = !theirs && !mine ? ["none", "—"] : !theirs ? ["none", "Not in AIS. Fine if nobody reported it to the department."] : Math.abs(diff) <= tol ? ["ok", "Matches"]
      : diff > 0 ? ["warn", `AIS is ${inr(diff)} higher. Add what's missing on ${PAGE_LABEL[page]}, or, if AIS is wrong, give feedback in AIS on the portal before filing.`]
      : ["info", `You have ${inr(-diff)} more than AIS. Fine if a payer didn't report it; otherwise check for a typo.`];
    return { k, label, mine, theirs, status, page, note, lines: a.lines?.[k] || [] };
  });
  const issues = rows.filter((x) => x.status[0] === "warn").length;
  return h("div", {}, embedded ? null : head("AIS check", "The tax department's AIS lists what banks, employers, brokers and registrars reported about you. Differences are the most common reason for a tax notice."),
    card("1 · Upload your AIS or TIS", h("div", {},
      h("p", {}, "On the e-filing portal: ", h("strong", {}, "Services → Annual Information Statement (AIS) → AIS → Download PDF"), " (or the TIS, the summary). The PDF opens with your PAN in small letters followed by your date of birth (DDMMYYYY). If both are on About the person, the app tries that for you."),
      h("div", { class: "row" }, h("label", { class: "btn btn-primary btn-sm" }, "⬆ Upload AIS / TIS (PDF)…",
        h("input", { type: "file", accept: ".pdf,application/pdf", hidden: true, onchange: async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { await importAisText(await pdfText(f)); } catch (err) { toast(err.message); } } })),
        a.kind ? h("span", { class: "muted" }, `${a.kind}${a.fy ? ` for FY ${a.fy}` : ""}, read on ${a.at}.`) : h("span", { class: "muted" }, "Or type the AIS figures into the table below.")),
      a.kind ? callout("info", "Figures read from a PDF can be off when a line wraps oddly. Each one says which lines it came from: compare with the PDF, and correct the AIS column if needed.") : null)),
    card(`2 · Compare${a.kind ? issues ? ` – ${issues} to look at` : " – no gaps found" : ""}`, h("table", { class: "kv ais-table" },
      h("tr", { class: "th" }, h("td", {}, "What"), h("td", {}, "AIS says"), h("td", {}, "Your return"), h("td", {}, "Result")),
      rows.map((x) => h("tr", { class: `ais-${x.status[0]}` },
        h("td", {}, h("a", { href: `#/${x.page}` }, x.label), x.note ? h("div", { class: "help" }, x.note) : null,
          x.lines.length ? h("details", {}, h("summary", { class: "help" }, `${x.lines.length} line${x.lines.length > 1 ? "s" : ""} read from the PDF`), h("ul", { class: "help" }, x.lines.slice(0, 12).map((l) => h("li", {}, l)))) : null),
        h("td", {}, field({ path: `ais.values.${x.k}`, label: "", type: "money" })),
        h("td", { class: "num" }, inr(x.mine)),
        h("td", {}, h("span", { class: `ais-status ${x.status[0]}` }, x.status[1])))))),
    card("3 · If AIS is wrong", h("ul", {},
      h("li", {}, "Open AIS on the portal, pick the entry, and choose ", h("strong", {}, "Optional → Feedback"), " (for example 'information is duplicate' or 'income is not fully taxable')."),
      h("li", {}, "Give feedback before filing, and keep a copy of what you said."),
      h("li", {}, "Payers can't be corrected from your side: ask the bank or employer to revise their TDS statement if their figure is wrong."))));
}

// ============================================================ Start: a few questions first
const QUESTIONS = {
  salary: ["Do you earn a salary?", "Salary and Form 16."],
  switchedJob: ["Did you change jobs during the year?", "Each employer's Form 16 is needed."],
  rent: ["Do you pay rent for the home you live in?", "HRA or the 80GG rent deduction (old regime)."],
  rsu: ["Does your employer give you RSUs, ESPP or stock options?", "Vests are salary; the shares are foreign assets."],
  foreignStocks: ["Do you hold US or other foreign shares yourself (INDmoney, Vested…)?", "Foreign income and the foreign-asset schedule."],
  indianInvest: ["Did you sell Indian shares or mutual funds this year?", "Capital gains."],
  property: ["Do you own a house or flat?", "House property."],
  homeLoan: ["Do you have a home loan?", "Interest and principal."],
  boughtProperty: ["Did you buy a property worth ₹50 lakh or more?", "1% TDS and stamp-duty checks."],
  letOut: ["Do you rent out a property?", "Rent is taxed as house-property income."],
  soldProperty: ["Did you sell land or a building?", "Capital gains and the exemptions for reinvesting."],
  deductions: ["Do you pay insurance, PPF, ELSS, NPS, school fees or donations?", "Deductions (mostly old regime)."],
  interest: ["Do you get savings-account or FD interest?", "Almost everyone does."],
  taxPaid: ["Did you pay advance tax or self-assessment tax yourself?", "Challans go on Taxes paid."],
  losses: ["Do you have losses carried forward from earlier years?", "From last year's return."],
  crypto: ["Do you have crypto or other virtual digital assets?", "Taxed at 30%, no set-off."],
};
let qIndex = 0;
export function start({ inGuide, onDone } = {}) {
  const r = R(), sit = situationsOf(r);
  const keys = SITUATIONS.map(([k]) => k);
  const setAns = (k, v) => store.update((x) => { x.situations = { ...(x.situations || {}), [k]: v }; qIndex = Math.min(qIndex + 1, keys.length); if (qIndex >= keys.length) x.onboarded = true; });
  if (qIndex >= keys.length) {
    const yes = keys.filter((k) => sit[k]);
    return h("div", {}, inGuide ? null : head("Start here", "Done. The menu now shows only the pages you need."),
      card("Your answers", h("div", {},
        h("p", {}, yes.length ? "You said yes to:" : "You said no to everything."),
        h("ul", {}, yes.map((k) => h("li", {}, QUESTIONS[k][0].replace(/\?$/, "")))),
        h("p", { class: "muted" }, "Pages for the rest are hidden from the menu. Change an answer any time here or on About the person."),
        h("div", { class: "row" },
          h("button", { class: "btn btn-ghost", onclick: () => { qIndex = 0; store.update((x) => { x.onboarded = false; }); } }, "Go through the questions again"),
          inGuide ? h("button", { class: "btn btn-primary", onclick: () => { store.update((x) => { x.onboarded = true; }); onDone?.(); } }, "Continue: upload your documents →")
            : h("a", { class: "btn btn-primary", href: "#/profile", onclick: () => store.update((x) => { x.onboarded = true; }) }, "Next: about you →")))));
  }
  const k = keys[qIndex], [q, why] = QUESTIONS[k];
  return h("div", {}, inGuide ? null : head("Start here", "A few yes/no questions decide which pages and documents you need. Nothing else changes."),
    h("div", { class: "progress-row" }, h("div", { class: "progress" }, h("div", { class: "progress-bar", style: `width:${Math.round(100 * qIndex / keys.length)}%` })), h("span", {}, `Question ${qIndex + 1} of ${keys.length}`)),
    card(null, h("div", { class: "question" },
      h("h2", {}, q), h("p", { class: "muted" }, why),
      h("div", { class: "row" },
        h("button", { class: `btn ${sit[k] ? "btn-primary" : "btn-secondary"} big-btn`, onclick: () => setAns(k, true) }, "Yes"),
        h("button", { class: `btn ${sit[k] === false || r.situations?.[k] === false ? "btn-primary" : "btn-secondary"} big-btn`, onclick: () => setAns(k, false) }, "No")),
      h("div", { class: "row", style: "margin-top:1rem" },
        qIndex ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => { qIndex--; store.update(() => {}); } }, "← Back") : null,
        h("button", { class: "btn btn-ghost btn-sm", onclick: () => { qIndex = keys.length; store.update((x) => { x.onboarded = true; }); } }, "Skip the rest")))));
}

// Which pages each answer opens. A page with none of its answers "yes" (and no data) is hidden from the menu.
export const PAGE_NEEDS = {
  salary: ["salary", "rsu", "switchedJob"], property: ["property", "homeLoan", "letOut", "boughtProperty"],
  cg: ["indianInvest", "rsu", "foreignStocks", "soldProperty", "crypto", "losses"],
};
export function pageHidden(route, r = R()) {
  if (!r.onboarded || !PAGE_NEEDS[route]) return false;
  const sit = situationsOf(r);
  if (PAGE_NEEDS[route].some((k) => sit[k])) return false;
  const has = { salary: r.salary.employers.length, property: r.houseProperties.length, cg: r.capitalGains.transactions.length }[route];
  return !has;
}

// Checks that compare last year's filed return with what we know now.
export function priorYearChecks(r = R()) {
  const out = [], py = r.priorYear || {}, itr = py.itr, f16 = py.form16;
  if (!itr && !f16) return out;
  const pty = itr?.taxYear || f16?.taxYear;
  const revDeadline = pty ? `31 Dec ${Number(pty.slice(0, 4)) + 1}` : "31 December";
  const hadRsu = (f16?.stockPerquisite > 0) || r.rsuVests.length;
  if (itr?.scheduleFaEmpty && hadRsu) out.push({ level: "bad", msg: `Last year's return (AY ${itr.assessmentYear}) has an empty Schedule FA, but ${f16?.stockPerquisite ? `Form 16 shows a stock-award perquisite of ${inr(f16.stockPerquisite)}` : "you hold foreign shares"}. Shares held abroad at any time in calendar ${Number(pty.slice(0, 4))} must be reported. A revised return is possible until ${revDeadline}.`, cite: "act:263(2)(b)(ii); act:263(5)" });
  if (f16 && itr && itr.regime === "old" && f16.employerNps > 0 && itr.chapterVIA < f16.employerNps + itr.deduction80C) out.push({ level: "warn", msg: `Form 16 shows employer NPS of ${inr(f16.employerNps)}. Last year's old-regime return claimed Chapter VI-A of ${inr(itr.chapterVIA)}, which seems to leave it out (80CCD(2) is allowed in the old regime too). Claiming it in a revised return would lower that year's tax.`, cite: "act:124(1)" });
  const hp = itr?.property;
  const cur = (r.houseProperties || []).find((p) => p.purchase?.date || p.preConstructionInterest);
  if (hp && cur && hp.letOut && cur.purchase?.date && pty && cur.purchase.date > `${Number(pty.slice(0, 4)) + 1}-03-31`) out.push({ level: "bad", msg: `Last year's return shows a let-out house with rent ${inr(hp.rent)} and home-loan interest ${inr(hp.interest)}, but this property was registered on ${cur.purchase.date}, after that year ended. Interest on a house under construction is allowed only in five parts from the year it is completed, and rent can only come from a house that can be lived in. Check this with whoever prepared the return. If that interest stays claimed, remove it from the pre-construction interest here, or it is claimed twice.`, cite: "act:22(1)(c); act:21" });
  if (hp && cur && hp.share && cur.share && Number(hp.share) !== Number(cur.share)) out.push({ level: "warn", msg: `Last year's return shows your share of the property as ${hp.share}%. This year it is ${cur.share}%. The share should match the sale deed in every year.`, cite: "act:21" });
  if (itr?.carryForward?.hpLoss) out.push({ level: "info", msg: `House-property loss of ${inr(itr.carryForward.hpLoss)} was carried forward from last year. It can be set off only against house-property income, for up to 8 years. It depends on last year's house-property figures being right.`, cite: "act:110" });
  return out;
}

const R = () => store.ret;
const num = (v) => Number(v) || 0;
const basicDaTotal = (r) => (r.salary?.employers || []).reduce((a, e) => a + num(e.basic) + num(e.da), 0);
const isSenior = (r) => ageCategory(r.profile, r.profile?.taxYear) !== "normal";
const head = (title, sub, ...extra) => h("div", { class: "page-head" }, h("h1", {}, title), sub ? h("p", { class: "sub" }, sub) : null, extra);
export const results = () => compareRegimes(R());
const chosen = (c) => (R().filing?.regime === "old" || R().filing?.regime === "new" ? R().filing.regime : c.better);

// ============================================================ Dashboard
const STEP_DONE = (b) => b ? h("span", { class: "status done" }, "Done") : h("span", { class: "status todo" }, "To do");
export function dashboard() {
  const r = R();
  const ty = r.profile.taxYear;
  const due = dueDate(ty);
  const person = store.person.name;
  const hasData = (r.salary.employers.length || r.houseProperties.length || r.capitalGains.transactions.length || Object.values(r.otherSources).some(Boolean));
  const dp = docProgress(r);
  const sit = Object.keys(r.situations || {}).length > 0;
  const incomeCount = r.salary.employers.length + r.houseProperties.length + r.capitalGains.transactions.length + (r.foreignIncome || []).length + (Object.values(r.otherSources).some(Boolean) ? 1 : 0);
  const dedDone = Object.values(r.deductions.s123 || {}).some(Boolean) || Object.values(r.deductions.s126 || {}).some(Boolean) || r.salary.employers.some((e) => e.tds) || r.taxesPaid.advance.length;
  const chk = Object.values(r.checklist || {}).filter(Boolean).length;
  const c = hasData ? results() : null;
  const steps = [
    ["About the person", "Residency, date of birth and a few yes/no questions decide everything else.", "#/profile", STEP_DONE(r.profile.dob && sit)],
    ["Collect documents", "A checklist built from the answers in step 1 – what each document is and where to get it.", "#/documents", h("span", { class: `status ${dp.have === dp.total ? "done" : "part"}` }, `${dp.have} of ${dp.total}`)],
    ["Enter income", "Salary and stock awards, house property, capital gains (import broker files), interest, dividends, foreign income.", "#/salary", incomeCount ? h("span", { class: "status done" }, [r.salary.employers.length && `${r.salary.employers.length} employer`, r.houseProperties.length && `${r.houseProperties.length} property`, r.capitalGains.transactions.length && `${r.capitalGains.transactions.length} sales`].filter(Boolean).join(" · ") || "Entered") : STEP_DONE(false),
      [["salary", "Salary"], ["property", "Property"], ["cg", "Capital gains"], ["other", "Other & foreign"]]],
    ["Deductions and taxes paid", "Old-regime deductions, TDS from Form No. 130, advance tax challans.", "#/deductions", STEP_DONE(dedDone), [["deductions", "Deductions"], ["taxes", "Taxes paid"]]],
    ["What to do", "Which regime to choose and why, and each way to pay less tax, with the exact saving.", "#/advice", c ? h("span", { class: "status done" }, `${c.better === "new" ? "New" : "Old"} regime lower by ${inr(c.saving)}`) : STEP_DONE(false)],
    ["File the return", "Return worksheet grouped by schedule, then the filing checklist.", "#/worksheet", h("span", { class: `status ${chk ? "part" : "todo"}` }, chk ? `${chk} checks ticked` : "To do"), [["worksheet", "Worksheet"], ["checklist", "Checklist"], ["advance", "Advance tax"]]],
  ];
  const path = h("ol", { class: "path" }, steps.map(([title, desc, href, status, subs], i) =>
    h("li", { class: "path-step" },
      h("div", { class: "path-num" }, String(i + 1)),
      h("div", { class: "path-body" },
        h("div", { class: "path-head" }, h("a", { href, class: "path-title" }, title), status),
        h("p", { class: "muted" }, desc),
        subs ? h("div", { class: "path-subs" }, subs.map(([k, l]) => h("a", { href: `#/${k}`, class: "btn btn-ghost btn-sm" }, l))) : null))));
  const gp = guideProgress(r);
  const started = gp.items.some((x) => x.state !== "todo");
  const pathCard = (href, ic, title, text, go, primary, onclick) => h(href ? "a" : "button", { class: `path-card${primary ? " primary" : ""}`, href, onclick, type: href ? null : "button", style: href ? null : "text-align:left;font:inherit;cursor:pointer" },
    h("span", { class: "ic" }, icon(ic, 22)), h("strong", {}, title), h("span", { class: "muted" }, text), h("span", { class: "go" }, `${go} →`));
  const hero = h("section", { class: "hero" },
    h("div", {},
      h("span", { class: "eyebrow" }, `Tax year ${ty}`, h("span", { class: "muted" }, "·"), `Return due ${fmtDate(due)}`),
      h("h1", {}, ...(hasData ? [`${person === "Me" ? "Your" : `${person}'s`} return is `, h("span", { class: "hl" }, `${gp.pct}% ready`)]
        : ["Your tax return, ", h("span", { class: "hl" }, "one section at a time")])),
      h("p", { class: "lede" }, hasData ? "Pick up where you left off. Every figure can still be checked and changed, and both regimes are worked out as you go."
        : "Upload Form 16, payslips, statements or even photos. The app reads them, shows where every figure came from, asks only for what's missing, and works out both regimes."),
      h("div", { class: "trust" }, icon("lock", 18), h("span", {}, h("strong", {}, "Runs only on this computer. "), "Nothing is uploaded, shared or sent anywhere.")),
      h("div", { class: "paths" },
        pathCard("#/guide", "spark", r.guide?.finished ? "Guided setup (done)" : started ? "Continue guided setup" : "Guided setup",
          "Upload documents section by section, check what was read, fill the gaps.", r.guide?.finished ? "Review" : started ? "Continue" : "Start", !r.guide?.finished),
        pathCard(r.onboarded ? "#/salary" : "#/profile", "edit", "Fill in sections yourself", "Go straight to salary, property, capital gains and the rest.", "Open sections", !!r.guide?.finished),
      ),
      !hasData ? h("p", { class: "try-example" }, icon("eye", 16), "Want to look around first? ",
        h("button", { class: "linklike", onclick: () => { store.replace(sampleReturn(ty)); toast("Example loaded"); } }, "Load a made-up example"), " (salaried, US RSUs, Indian funds, a new flat).") : null),
    h("div", { class: "ready" },
      h("div", { class: "ready-head" }, h("strong", {}, "Your return"), h("span", { class: "ready-pct" }, `${gp.pct}%`)),
      h("div", { class: "ready-bar" }, h("span", { style: `width:${gp.pct}%` })),
      h("ul", {}, gp.items.map((x) => h("li", { class: x.state },
        h("span", { class: "tick" }, x.state === "done" ? "✓" : x.state === "skip" ? "–" : x.state === "part" ? "•" : ""),
        h("span", {}, x.title),
        h("span", { class: "st" }, x.state === "done" ? "Done" : x.state === "skip" ? "Not needed" : x.miss ? `${x.miss} to fill` : x.state === "part" ? "Started" : "To do"))))));
  if (!c) return h("div", {}, hero,
    card("Your path to a filed return", path));
  const pick = chosen(c);
  const best = c[pick].summary;
  const daysLeft = Math.ceil((parseDate(due) - new Date()) / 86400000);
  const allWarnings = dedupeWarnings([...priorYearChecks(), ...c.old.warnings, ...c.new.warnings, ...complianceWarnings()]);
  const stat = (lbl, val, note, cls = "") => h("div", { class: `stat ${cls}` }, h("div", { class: "lbl" }, lbl), h("div", { class: "val" }, val), h("div", { class: "note" }, note));
  return h("div", {}, hero,
    h("div", { class: "stats" },
      stat("Your tax", inr(best.netTax), `${pick === "old" ? "Old" : "New"} regime${pick === c.better ? `, ${inr(c.saving)} less than the other` : ""}`, "accent"),
      stat(best.payable >= 0 ? "Still to pay" : "Refund expected", h("span", { class: best.payable >= 0 ? "neg" : "pos" }, inr(Math.abs(best.payable))),
        best.interest || best.fee ? `Includes interest ${inr(best.interest)}${best.fee ? ` and fee ${inr(best.fee)}` : ""}` : `After TDS ${inr(best.credits)} and advance tax ${inr(best.advance)}`),
      stat("Taxable income", inr(best.totalIncome), `Effective rate ${(100 * best.effectiveRate).toFixed(1)}%`),
      stat("Due date", daysLeft > 0 ? `${daysLeft} days` : "Passed", fmtDate(due))),
    h("div", { class: "cards-2" }, regimeCard(c, "new"), regimeCard(c, "old")),
    card("Old and new regime at a glance", h("div", {}, regimeBars(c, { key: "dash" }), h("h4", {}, "Where the income comes from"), incomeMix(best)),
      { actions: h("a", { class: "btn btn-ghost btn-sm", href: "#/advice" }, "Try what-if sliders →") }),
    h("div", { class: "cards-2" },
      card("Your path to a filed return", path),
      h("div", {},
        card("Income at a glance", summaryTable(best), { sub: `${pick === c.better ? "Lower-tax" : "Chosen"} regime: ${pick}` }),
        card("Dates that matter", h("ul", { class: "dates" },
          h("li", {}, h("strong", {}, fmtDate(due)), ` – return due (${daysLeft > 0 ? `${daysLeft} days left` : "passed"})`, citeChips(ACT.filing.dueDate.cite)),
          nextAdvanceInstalment(ty),
          h("li", {}, h("strong", {}, fmtDate(`${Number(ty.slice(0, 4)) + 1}-12-31`)), " – last date for a belated return", citeChips(ACT.filing.belatedMonths.cite)))))),
    allWarnings.length ? card(`Things to check (${allWarnings.length})`, h("ul", { class: "warnings" }, allWarnings.map((w) => h("li", {}, w.msg, " ", citeChips(w.cite))))) : null);
}

// ============================================================ People
export function people() {
  const list = store.people, cur = store.person;
  let pending = null;
  return h("div", {},
    head("People", "Prepare returns for several people – colleagues, your spouse, family. Each person has separate data for every tax year, all kept on this computer."),
    card("Add a person", h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); const v = e.target.elements.pname.value.trim(); if (v) { store.addPerson(v); toast(`Added ${v} – now working on their return`); location.hash = "#/profile"; } } },
      h("input", { name: "pname", class: "filter", placeholder: "Name, e.g. Priya (colleague)", style: "max-width:320px" }),
      h("button", { class: "btn btn-primary", type: "submit" }, "Add and start"))),
    card("Everyone", h("table", { class: "kv" },
      h("tr", { class: "th" }, h("td", {}, "Name"), h("td", {}, "Tax years"), h("td", {}, "Documents"), h("td", {}, "")),
      list.map((p) => {
        const ret = p.returns[p.active];
        const dp = ret ? docProgress(ret) : { have: 0, total: 0 };
        return h("tr", {},
          h("td", {}, p.id === cur.id ? h("strong", {}, p.name, " (current)") : p.name),
          h("td", {}, Object.keys(p.returns).join(", ")),
          h("td", {}, `${dp.have} of ${dp.total}`),
          h("td", { class: "num" },
            p.id !== cur.id ? h("button", { class: "btn btn-secondary btn-sm", onclick: () => { store.switchPerson(p.id); location.hash = "#/"; } }, "Open") : null, " ",
            list.length > 1 ? h("button", { class: "btn btn-danger btn-sm", onclick: (e) => {
              if (pending !== p.id) { pending = p.id; e.target.textContent = "Click again to delete"; return; }
              store.removePerson(p.id); toast(`Deleted ${p.name}`);
            } }, "Delete") : null));
      }))),
    card("Rename the current person", h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); store.renamePerson(e.target.elements.rn.value.trim()); toast("Renamed"); } },
      h("input", { name: "rn", class: "filter", value: cur.name, style: "max-width:320px" }),
      h("button", { class: "btn btn-ghost", type: "submit" }, "Rename"))),
    callout("info", "To hand a return to someone else, open their return and use Settings → Export. They can import the file in their own copy of the tool."));
}

function regimeCard(c, regime) {
  const s = c[regime].summary;
  const isBest = c.better === regime;
  return h("section", { class: `card regime ${isBest ? "best" : ""}` },
    h("header", {}, h("h3", {}, regime === "new" ? "New regime" : "Old regime"), isBest ? h("span", { class: "badge" }, `Lower by ${inr(c.saving)}`) : null),
    h("div", { class: "card-body" },
      h("div", { class: "big" }, inr(s.netTax)),
      h("p", { class: "muted" }, `Tax on total income ${inr(s.totalIncome)} · effective ${(s.effectiveRate * 100).toFixed(1)}%`),
      h("a", { href: "#/computation", class: "btn btn-ghost btn-sm" }, "See every line")));
}

function summaryTable(s) {
  const rows = [
    ["Salaries", s.salaryIncome], ["House property", s.hp], ["Capital gains", s.cg], ["Other sources", s.os],
    ["Gross total income", s.gti, true], ["Deductions (Chapter VIII)", -s.deductions], ["Total income", s.totalIncome, true],
    ["Tax incl. surcharge & cess", s.grossTax], ["Foreign tax credit & reliefs", -(s.ftc + s.relief157)], ["Net tax", s.netTax, true],
  ];
  return h("table", { class: "kv" }, rows.map(([k, v, b]) => h("tr", { class: b ? "total" : "" }, h("td", {}, k), h("td", { class: "num" }, inr(v)))));
}

function nextAdvanceInstalment(ty) {
  const now = new Date().toISOString().slice(0, 10);
  const { startYear } = taxYearBounds(ty);
  const dates = [`${startYear}-06-15`, `${startYear}-09-15`, `${startYear}-12-15`, `${startYear + 1}-03-15`];
  const next = dates.find((d) => d >= now);
  return next ? h("li", {}, h("strong", {}, fmtDate(next)), " – next advance-tax instalment ", h("a", { href: "#/advance" }, "(planner)"), citeChips("act:408")) : null;
}

function nextSteps(c) {
  const r = R();
  const steps = [];
  if (!r.profile.dob) steps.push(["Add your date of birth (decides senior-citizen limits).", "#/profile"]);
  if (!r.salary.employers.length) steps.push(["Add salary from Form No. 130 (old Form 16).", "#/salary"]);
  if (r.rsuVests.length && !r.foreignAssets.length) steps.push(["You hold RSUs: list your foreign assets for the return's foreign-asset schedule.", "#/other"]);
  if ((r.foreignIncome || []).some((f) => f.foreignTaxInr > 0)) steps.push(["Claiming foreign tax credit: file Form No. 44 before your return.", "#/checklist"]);
  steps.push(["Reconcile every number with your AIS (Annual Information Statement).", "#/checklist"]);
  steps.push(["Review the return worksheet and copy it into the e-filing portal.", "#/worksheet"]);
  return h("ol", { class: "steps" }, steps.map(([t, href]) => h("li", {}, h("a", { href }, t))));
}

function dedupeWarnings(ws) {
  const seen = new Set();
  return ws.filter((w) => (seen.has(w.msg) ? false : seen.add(w.msg)));
}
const fmtDate = (s) => parseDate(s)?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) || s;

// compliance checks not tied to one regime
export function complianceWarnings() {
  const r = R(), w = [];
  for (const p of r.houseProperties) {
    const chk = propertyTdsCheck(p);
    if (chk && chk.shortfall > 0) w.push({ msg: `${p.name || "Property"}: TDS deducted ${inr(chk.deducted)} is less than 1% of the higher of price and stamp duty value (${inr(chk.expected)}). Shortfall ${inr(chk.shortfall)} attracts interest; see the property page.`, cite: "act:393; act:398(3)" });
  }
  const hasForeign = r.rsuVests.length || r.foreignAssets.length || r.capitalGains.transactions.some((t) => t.foreign) || r.foreignIncome.length;
  if (hasForeign) w.push({ msg: "You hold foreign assets: filing is compulsory and the foreign-asset schedule must be completed.", cite: "act:263(1)(a)(ix), 263(2)(b)(ii)" });
  if (r.profile.residency === "RNOR") w.push({ msg: "Not-ordinarily-resident status changes how foreign income is taxed; this tool treats foreign income as taxable – check with a CA.", cite: "act:5" });
  if (!r.settings.finance && store.year !== "2026-27") w.push({ msg: `Old-regime slabs, surcharge and cess are the Finance Act, 2026 rates for tax year 2026-27. Tax year ${store.year} needs that year's Finance Act – check them in Settings.`, cite: "finance:First Schedule" });
  return w;
}

export function propertyTdsCheck(p) {
  const pu = p.purchase || {};
  const cons = Number(pu.consideration) || 0, sdv = Number(pu.stampDutyValue) || 0;
  const base = Math.max(cons, sdv);
  if (!base) return null;
  if (base < ACT.propertyTds.threshold) return { base, expected: 0, deducted: Number(pu.tdsDeducted) || 0, shortfall: 0, notRequired: true };
  // act:393 Note 1 – threshold on the aggregate of all buyers; each buyer deducts on his own payment
  const share = pu.tdsAllBuyers ? 1 : (Number(p.share) || 100) / 100;
  const expected = Math.round(base * ACT.propertyTds.rate * share);
  const deducted = Number(pu.tdsDeducted) || 0;
  return { base, expected, deducted, share, shortfall: Math.max(0, expected - deducted) };
}

// ============================================================ Profile
export function profile() {
  const yrs = ["2026-27", "2027-28", "2028-29"];
  return h("div", {}, head("About the person", "These choices decide slab rates, limits, the documents needed and which rules apply."),
    card("Tax year", grid(
      h("div", { class: "field" }, h("label", {}, "Return for tax year"),
        h("select", { onchange: (e) => store.setYear(e.target.value) }, yrs.map((y) => h("option", { value: y, selected: y === store.year }, `${y} (FY ${y})`))),
        h("div", { class: "help" }, "Tax years 2025-26 and earlier are governed by the Income-tax Act, 1961 – this tool computes under the 2025 Act.")),
    ), { cite: "act:3" }),
    card("Personal", grid(
      field({ path: "profile.name", label: "Name", type: "text", required: true }),
      field({ path: "profile.pan", label: "PAN", type: "text", placeholder: "ABCDE1234F", help: "Stays on this computer. Also opens your AIS PDF.", required: (v) => (PAN_RE.test(String(v).toUpperCase().trim()) ? "" : "A PAN is 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F)") }),
      field({ path: "profile.dob", label: "Date of birth", type: "date", help: "60+ at any time in the year = senior citizen (higher limits).", cite: "act:2(100)", required: true }),
      field({ path: "profile.residency", label: "Residential status", type: "select", options: [["ROR", "Resident and ordinarily resident"], ["RNOR", "Resident but not ordinarily resident"], ["NR", "Non-resident"]], cite: "act:6" }),
      field({ path: "profile.employerType", label: "Employer type", type: "select", options: [["private", "Private / other"], ["govt", "Central or State Government"]], help: "Government employers' NPS contribution is deductible up to 14%.", cite: "act:124(1)" }),
      field({ path: "profile.disability", label: "Disability (self)", type: "select", options: [["none", "None"], ["normal", "Disability (40%+)"], ["severe", "Severe disability (80%+)"]], cite: "act:154" }),
      field({ path: "profile.city", label: "City you live in", type: "text", required: true }),
    )),
    situationsCard(),
    card("Regime for the return", h("div", {},
      field({ path: "filing.regime", label: "Regime", type: "select", options: [["auto", "Pick the lower tax automatically"], ["new", "New regime (default, s.202)"], ["old", "Old regime (opt out in the return)"]], cite: "act:202(4)(b)" }),
      field({ path: "filing.plannedDate", label: "When will you file?", type: "date", help: `Leave blank for the due date (${fmtDate(dueDate(R().profile.taxYear))}). A later date adds interest and fee.`, cite: "act:263(1); act:423; act:428" }))));
}

// ============================================================ Salary & RSUs
// "Also add" pills for sections hidden because the answers in Start said they don't apply.
function hiddenSections(items) {
  const off = items.filter(([, , on]) => !on);
  if (!off.length) return null;
  return h("div", { class: "row hidden-sections" }, h("span", { class: "muted" }, "Hidden because you said they don't apply:"),
    off.map(([k, label]) => h("button", { class: "btn btn-ghost btn-sm", onclick: () => store.update((x) => { x.situations = { ...(x.situations || {}), [k]: true }; }) }, `+ ${label}`)));
}

export function salary() {
  const r = R(), sit = situationsOf(r);
  const showRsu = sit.rsu || r.rsuVests.length > 0, showRent = sit.rent || num(r.salary.rent?.monthlyRent) > 0;
  const totalRsu = r.rsuVests.reduce((a, v) => a + rsuPerq(v), 0);
  const govt = R().profile?.employerType === "govt";
  return h("div", {}, head("Salary & stock awards", "Upload Form 16 after the year ends, or your latest payslip during the year. You can also type the yearly totals."),
    sheetTools(["employers", "rent", "rsuVests"], { note: "Form 16, a payslip, an Excel sheet, or vest confirmations from your stock-plan site." }),
    card("Employers", listEditor({
      path: "salary.employers", title: "Employer", addLabel: "Add employer", itemTitle: (e) => e.name || "Employer",
      empty: "No employer yet. Add one for each employer you worked for during the year, or upload Form 16.",
      blank: { name: "", basic: 0, da: 0, hra: 0, lta: 0, bonus: 0, otherAllowances: 0, perquisites: 0, rsuPerquisite: 0, esppPerquisite: 0, employerPf: 0, employerNps: 0, employerSuperannuation: 0, professionalTax: 0, tds: 0, exemptLta: 0, exemptOther: 0 },
      render: (p, e) => h("div", {},
        grid(field({ path: `${p}.name`, label: "Employer", type: "text", required: true }),
          field({ path: `${p}.tan`, label: "Employer's TAN", type: "text", help: "On Form 16, Part A." })),
        h("h4", {}, "Pay for the year"),
        grid(
          field({ path: `${p}.basic`, label: "Basic pay", cite: "act:16" }),
          field({ path: `${p}.da`, label: "Dearness allowance (DA)", help: "Only if it counts for retirement benefits." }),
          field({ path: `${p}.hra`, label: "House rent allowance (HRA)" }),
          field({ path: `${p}.lta`, label: "Leave travel allowance (LTA)" }),
          field({ path: `${p}.bonus`, label: "Bonus and variable pay" }),
          field({ path: `${p}.otherAllowances`, label: "Other allowances", help: "Special, internet, meal and similar." }),
          field({ path: `${p}.perquisites`, label: "Perks (car, housing, loans)", cite: "act:17(1); rules:15" }),
          field({ path: `${p}.rsuPerquisite`, label: "RSU / ESOP value taxed as salary", help: "As on Form 16, or the total of your vests below.", cite: "act:17(1)(d)" }),
          field({ path: `${p}.esppPerquisite`, label: "ESPP discount", cite: "act:17(4)(h)" }),
          field({ path: `${p}.leaveEncashment`, label: "Leave encashment (taxable part)", cite: "act:19(1) Table Sl. 14" }),
          field({ path: `${p}.profitsInLieu`, label: "Joining or severance payments", cite: "act:18" }),
          field({ path: `${p}.employerNps`, label: "Employer's NPS contribution (80CCD(2))", cite: "act:16(k); act:124(1)", saves: true,
            limit: { tag: `Deductible up to ${govt ? 14 : 10}% (old) / 14% (new) of basic + DA` },
            help: num(e.basic) + num(e.da) ? `Counts in both regimes: up to ${inr(0.14 * (num(e.basic) + num(e.da)))} in the new, ${inr((govt ? 0.14 : 0.10) * (num(e.basic) + num(e.da)))} in the old.` : "Counts in both regimes. Enter basic pay to see your limit." })),
        h("h4", {}, "Retirement and tax"),
        grid(
          field({ path: `${p}.employerPf`, label: "Employer's PF contribution", limit: { tag: "₹7.5 L tax-free (with NPS + superannuation)" }, help: "Only the total of PF, NPS and superannuation above ₹7.5 lakh is taxed.", cite: "act:17(1)(h)" }),
          field({ path: `${p}.employerSuperannuation`, label: "Employer's superannuation contribution" }),
          field({ path: `${p}.professionalTax`, label: "Professional tax", cite: "act:19(1) Table Sl. 1", limit: ACT.salary.professionalTaxMax.amount, oldOnly: true, saves: true, help: "States can't charge more than ₹2,500 a year." }),
          field({ path: `${p}.tds`, label: "Income tax deducted by employer (TDS)", cite: "act:392", help: "Form 16 Part A total." })),
        h("h4", {}, "Tax-free allowances"),
        grid(
          field({ path: `${p}.exemptLta`, label: "LTA exemption claimed", cite: "act:Schedule III; rules:278", oldOnly: true, saves: true, limit: num(e.lta) ? { cap: num(e.lta), tag: `Max ${inr(e.lta)} (LTA received)` } : { tag: "Max = LTA received" }, help: "Economy fare for 2 journeys in a 4-year block." }),
          field({ path: `${p}.exemptOther`, label: "Other tax-free allowances", cite: "rules:280", oldOnly: true, saves: true, help: "e.g. children's education allowance." }))),
    })),
    retirementMeter(r),
    showRent ? rentCard(r) : null,
    showRsu ? card("RSU vests during the year", h("div", {},
      h("p", { class: "muted" }, "Each vest is taxed as salary at its market value on the vest date, including shares sold to cover tax. Each vest is also a 'lot' you can pick when you sell."),
      h("div", { class: "row", style: "margin-bottom:.8rem" }, uploadInto(["rsuVests"], "⬆ Upload vest confirmations (PDF) or a vest report (Excel)…"),
        h("span", { class: "muted" }, "From E*Trade, Morgan Stanley, Fidelity, Schwab and similar: release date, shares, price per share and shares withheld are read.")),
      listEditor({
        path: "rsuVests", addLabel: "Add vest", itemTitle: (v) => `${v.date || "Vest"} · ${v.shares || 0} shares · ${inr(rsuPerq(v))}`,
        blank: { date: "", symbol: "", shares: 0, fmvUsd: 0, ttbr: 0, perquisiteInr: 0, sharesWithheld: 0 },
        render: (p) => grid(
          field({ path: `${p}.date`, label: "Vest date", type: "date", required: true }),
          field({ path: `${p}.symbol`, label: "Stock symbol", type: "text" }),
          field({ path: `${p}.shares`, label: "Shares vested (before tax)", type: "number", required: true }),
          field({ path: `${p}.fmvUsd`, label: "Price per share on vest date (USD)", type: "number", cite: "rules:15(6)", required: true }),
          field({ path: `${p}.ttbr`, label: "SBI TT buying rate (₹ per USD)", type: "number", help: "On the last day of the month before the vest.", cite: "rules:206 Table Sl. 1", required: true }),
          field({ path: `${p}.perquisiteInr`, label: "Taxable value per employer (₹)", help: "Only if your employer's figure differs: it replaces the calculation." }),
          field({ path: `${p}.sharesWithheld`, label: "Shares withheld or sold for tax", type: "number" })),
      }),
      r.rsuVests.length ? h("div", { class: "row" }, h("strong", {}, `Total RSU value taxed as salary: ${inr(totalRsu)}`),
        r.salary.employers.length ? h("button", { class: "btn btn-secondary btn-sm", onclick: () => store.update((x) => { x.salary.employers[0].rsuPerquisite = Math.round(totalRsu); }) }, `Use it for ${r.salary.employers[0].name || "employer 1"}`) : null) : null),
      { cite: "act:17(1)(d); act:73" }) : null,
    hiddenSections([["rsu", "RSU vests", showRsu], ["rent", "Rent paid", showRent]]));
}
// Employer PF + NPS + superannuation: tax-free up to ₹7.5 lakh in total, across all employers (act:17(1)(h))
function retirementMeter(r) {
  const total = (r.salary?.employers || []).reduce((a, e) => a + num(e.employerPf) + num(e.employerNps) + num(e.employerSuperannuation), 0);
  if (!total) return null;
  const c = ACT.salary.employerRetirementCap;
  return capMeter({ label: "Employer PF + NPS + superannuation (all employers)", used: total, cap: c.amount, cite: c.cite, note: "anything above this is taxed as salary" });
}

function rentCard(r) {
  const rent = r.salary?.rent || {}, months = num(rent.months || 12);
  const hra = (r.salary?.employers || []).reduce((a, e) => a + num(e.hra), 0);
  const basicDa = basicDaTotal(r), paid = num(rent.monthlyRent) * months;
  const pct = rent.metro ? ACT.hra.metroPct : ACT.hra.otherPct;
  let limitLine = null;
  if (paid && !rent.ownsHouseThere && hra) {
    // rules:279 – least of three; shown so the user sees which one bites
    const sal = basicDa * months / 12, a = hra * months / 12, b = Math.max(0, paid - ACT.hra.rentExcessPct * sal), c = pct * sal;
    const least = Math.min(a, b, c);
    limitLine = callout("info", h("strong", {}, `HRA exempt (old regime): ${inr(least)}. `),
      `The least of: HRA received ${inr(a)} · rent minus 10% of basic + DA ${inr(b)} · ${pct * 100}% of basic + DA ${inr(c)}.`,
      least === b && b < a ? " Paying more rent would raise it, up to the HRA you receive." : "", citeChips(ACT.hra.cite));
  } else if (paid && !rent.ownsHouseThere && !hra) {
    const L = ACT.deductions.s134;
    limitLine = callout("info", h("strong", {}, `No HRA, so s.134 applies (old regime): max ${inr(L.monthlyCap)} a month = ${inr(L.monthlyCap * months)} for ${months} months. `),
      "Also limited to 25% of income and to rent minus 10% of income. The exact figure is on the Computation page.", citeChips(L.cite));
  }
  return card("Rent you pay (HRA / 80GG)", [limitLine, grid(
    field({ path: "salary.rent.monthlyRent", label: "Monthly rent", oldOnly: true, saves: true, help: paid > 100000 ? "Over ₹1 lakh a year: give your landlord's PAN to your employer." : null, required: true }),
    field({ path: "salary.rent.months", label: "Months rented in the year", type: "number", required: true }),
    field({ path: "salary.rent.metro", label: "The home is in Mumbai, Kolkata, Delhi, Chennai, Hyderabad, Pune, Ahmedabad or Bengaluru", type: "bool", cite: "rules:279" }),
    field({ path: "salary.rent.ownsHouseThere", label: "I own the home I live in (then no HRA)", type: "bool", cite: "act:Schedule III; act:134(4)" }))],
    { sub: "Old regime only. Upload rent receipts or an Excel sheet with the Upload button at the top of the page." });
}

export const rsuPerq = (v) => Number(v.perquisiteInr) || (Number(v.shares) || 0) * (Number(v.fmvUsd) || 0) * (Number(v.ttbr) || 0);

// ============================================================ House property
export function property() {
  return h("div", {}, head("House property", "Each house you own: how you use it, the loan, and purchase details for compliance checks."),
    callout("info", "A house you live in has nil annual value; up to two can be treated so. A let-out (or third) house is taxed on rent. ", citeChips("act:21(6), 21(7)")),
    sheetTools(["houseProperties"], { note: "Your lender's interest certificate (PDF), last year's filed ITR (adds the house), or an Excel sheet with one row per house." }),
    listEditor({
      path: "houseProperties", addLabel: "Add property", itemTitle: (p) => p.name || "Property",
      empty: "No property yet.",
      blank: { name: "", use: "self", share: 100, annualRent: 0, fairRent: 0, municipalTax: 0, interest: 0, preConstructionInterest: 0, preConstructionYearIndex: 1, loanForAcquisition: true, purchase: {} },
      render: (p, it, i) => {
        const chk = propertyTdsCheck(it);
        return h("div", {},
          h("div", { class: "row", style: "margin-bottom:.6rem" }, uploadInto(["houseProperties"], "⬆ Upload this loan's interest certificate (PDF or Excel)…", i),
            h("span", { class: "muted" }, "Reads interest, principal and pre-EMI interest into this house.")),
          grid(field({ path: `${p}.name`, label: "Name or address", type: "text", required: true }),
            field({ path: `${p}.use`, label: "How it was used", type: "select", options: [["self", "I live in it (or can't, e.g. job elsewhere)"], ["let", "Rented out"], ["deemed", "Empty, and I already have 2 self-occupied homes"]], cite: "act:21" }),
            field({ path: `${p}.share`, label: "Your share of ownership (%)", type: "number", cite: "act:24", required: true })),
          it.use !== "self" ? grid(
            field({ path: `${p}.annualRent`, label: "Rent for the year", cite: "act:21(1)(b)" }),
            field({ path: `${p}.fairRent`, label: "Market rent for a similar home", cite: "act:21(1)(a)", help: "Tax is on the higher of the two, unless the home stood empty part of the year." }),
            field({ path: `${p}.vacancyReducedRent`, label: "Rent was lower because the home stood empty part of the year", type: "bool", cite: "act:21(2)" }),
            field({ path: `${p}.municipalTax`, label: "Property tax you paid this year", cite: "act:21(3)", saves: true })) : null,
          h("h4", {}, "Home loan"),
          grid(
            field({ path: `${p}.interest`, label: "Home-loan interest for the year (24(b))", cite: "act:22(1)(b)", oldOnly: it.use === "self", saves: true,
              limit: it.use === "self" ? { cap: it.loanForAcquisition === false ? ACT.houseProperty.selfOccupiedInterestCapOther.amount : ACT.houseProperty.selfOccupiedInterestCap.amount,
                tag: `Max ${inr(it.loanForAcquisition === false ? ACT.houseProperty.selfOccupiedInterestCapOther.amount : ACT.houseProperty.selfOccupiedInterestCap.amount)} (all self-occupied homes, old regime)` }
                : { tag: "No cap; loss set-off max ₹2 L a year" },
              help: it.use === "self" ? "From the lender's interest certificate. Self-occupied: the cap is for all such homes together, and nothing is allowed in the new regime."
                : "From the lender's interest certificate. A let-out house's interest has no cap, but only ₹2 lakh of house-property loss can be set off against other income each year; the rest carries forward for 8 years." }),
            field({ path: `${p}.preConstructionInterest`, label: "Interest paid before you got possession (total)", cite: "act:22(1)(c)", help: "Claimed in 5 equal parts, starting the year construction finished." }),
            field({ path: `${p}.preConstructionYearIndex`, label: "Which of the 5 parts is this year? (1–5)", type: "number", help: "1 = the year construction finished or you got possession." }),
            field({ path: `${p}.loanForAcquisition`, label: "Loan was to buy or build, finished within 5 years, and I have the lender's certificate", type: "bool", help: "If not, the cap for a home you live in is ₹30,000.", cite: "act:22(2)" }),
            field({ path: `${p}.principalRepaid`, label: "Principal repaid this year (80C)", cite: "act:Schedule XV", oldOnly: true, limit: { tag: "Part of ₹1.5 L limit", shared: true }, help: "Also enter it under Deductions → 80C, where it shares the ₹1.5 lakh limit." })),
          h("details", { class: "sub-section", open: !!(it.purchase && it.purchase.date) },
            h("summary", {}, "Purchase details & compliance check"),
            grid(
              field({ path: `${p}.purchase.agreementDate`, label: "Date of agreement for sale", type: "date", cite: "act:92(4)(a)" }),
              field({ path: `${p}.purchase.date`, label: "Date of registration (sale deed)", type: "date" }),
              field({ path: `${p}.purchase.consideration`, label: "Total price for the whole flat (excluding GST)", cite: "act:393", help: "If your agreement says 'inclusive of GST', subtract the GST." }),
              field({ path: `${p}.purchase.stampDutyValue`, label: "Stamp duty (circle-rate) value of the whole flat", cite: "act:92(2)(m)(ii)(B); act:92(4)(a)", help: "Use the value on the agreement date if the dates differ and you paid part online/by cheque on or before the agreement." }),
              field({ path: `${p}.purchase.paidOnlineBeforeAgreement`, label: "Part of the price paid online / by cheque on or before the agreement date", type: "bool", cite: "act:92(4)(a)" }),
              field({ path: `${p}.purchase.gst`, label: "GST paid" }),
              field({ path: `${p}.purchase.stampDuty`, label: "Stamp duty + registration paid", cite: "act:Schedule XV" }),
              field({ path: `${p}.purchase.otherCosts`, label: "Other costs (brokerage, legal…)" }),
              field({ path: `${p}.purchase.tdsDeducted`, label: "TDS deducted and deposited (1%)", cite: "act:393" }),
              field({ path: `${p}.purchase.tdsAllBuyers`, label: "That TDS figure is for all joint buyers together", type: "bool", cite: "act:393", help: "Each buyer deducts 1% on his own share and files his own Form No. 141." }),
              field({ path: `${p}.purchase.form141Filed`, label: "Form No. 141 filed and Form No. 132 issued to seller", type: "bool", cite: "rules:218; rules:215" })),
            propertyPanel(it, chk)));
      },
    }));
}

function propertyPanel(p, chk) {
  const pu = p.purchase || {};
  const out = [];
  const total = ["consideration", "gst", "stampDuty", "otherCosts"].reduce((a, k) => a + (Number(pu[k]) || 0), 0);
  const sh = (Number(p.share) || 100) / 100;
  if (total) out.push(h("p", {}, h("strong", {}, `Cost of acquisition for a future sale: ${inr(total)}${sh < 1 ? ` – your ${Math.round(sh * 100)}% share ${inr(Math.round(total * sh))}` : ""}. `), "(price + GST + stamp duty/registration + other costs). Corpus fund and maintenance are not part of cost. Keep every invoice.", citeChips("act:72(1)(b); act:90")));
  if (pu.agreementDate && pu.date && pu.agreementDate !== pu.date) out.push(callout(pu.paidOnlineBeforeAgreement ? "ok" : "info",
    pu.paidOnlineBeforeAgreement ? `Agreement (${pu.agreementDate}) and registration (${pu.date}) differ and part was paid online/by cheque before the agreement: the stamp duty value on the agreement date is used for the s.92 test.` : "Agreement and registration dates differ. If you paid any part online or by cheque on or before the agreement date, the stamp duty value on the agreement date applies instead.", citeChips("act:92(4)(a)")));
  if (chk && !chk.notRequired) {
    out.push(chk.shortfall > 0
      ? callout("warn", h("strong", {}, `TDS short by ${inr(chk.shortfall)}. `),
        `1% of ${inr(chk.base)} (higher of price and stamp duty value)${chk.share < 1 ? ` × your ${Math.round(chk.share * 100)}% share` : ""} is ${inr(chk.expected)}; you entered ${inr(chk.deducted)}. `,
        "If your agreement value really is higher than the amount you deducted on, pay the difference with Form No. 141. Interest runs at 1% a month from when it was deductible until deducted, and 1.5% a month from deduction until paid. ",
        h("br"), h("em", {}, "Check first: whether GST shown separately is part of 'consideration' is not stated in s.393. Under the 1961 Act the department treated GST shown separately as outside TDS (CBDT Circular 23/2017). If your ₹ figure includes GST, enter the price without GST above."),
        citeChips("act:393; act:398(3); rules:218"))
      : callout("ok", `TDS of ${inr(chk.deducted)} covers 1% of ${inr(chk.base)}${chk.share < 1 ? ` × your ${Math.round(chk.share * 100)}% share` : ""}.`, citeChips("act:393")));
  } else if (chk?.notRequired) out.push(callout("ok", "Below ₹50 lakh – no TDS required.", citeChips("act:393")));
  const cons = Number(pu.consideration) || 0, sdv = Number(pu.stampDutyValue) || 0;
  if (cons && sdv > cons) {
    const diff = sdv - cons, lim = Math.max(ACT.stampDutyGap.minimum, ACT.stampDutyGap.pct * cons);
    out.push(diff > lim ? callout("warn", `Stamp duty value exceeds your price by ${inr(diff)} (more than ${inr(lim)}): this is taxable as your income in the year of purchase.`, citeChips(ACT.stampDutyGap.cite))
      : callout("ok", `Stamp duty value exceeds the price by ${inr(diff)}, within the ${inr(lim)} tolerance – not taxable.`, citeChips(ACT.stampDutyGap.cite)));
  }
  if (pu.date) {
    const before = parseDate(pu.date) < parseDate(ACT.cg.ltcgIndexedRate.cutoff);
    out.push(h("p", { class: "muted" }, `On a future sale: long-term after 24 months, taxed at 12.5%. ${before ? "Bought before 23-7-2024, so you may instead pay 20% with indexation if lower." : "Bought on/after 23-7-2024, so no indexation option."}`, citeChips("act:2(101); act:197")));
  }
  return h("div", { class: "panel" }, out);
}

// ============================================================ Capital gains
const ASSET_TYPES = [
  ["listedEquity", "Listed Indian shares (STT paid)"], ["equityMF", "Equity mutual fund units"], ["foreignShares", "Foreign shares (RSU / US stocks)"],
  ["debtMF", "Debt mutual fund units"], ["unlistedShares", "Unlisted shares"], ["property", "Land / building"],
  ["otherMF", "Other mutual funds (gold/silver/international FoF)"], ["gold", "Gold / jewellery / other"], ["listedBond", "Listed bonds / debentures"], ["unlistedBond", "Unlisted bonds / debentures"], ["vda", "Crypto / virtual digital asset"],
];
const CG_BLANK = { description: "", assetType: "listedEquity", acquired: "", sold: "", sale: 0, cost: 0, expenses: 0, improvement: 0, fmv2018: 0, sttPaid: true, foreign: false, saleFx: 0, saleRate: 0, costFx: 0, costRate: 0, foreignTaxInr: 0, exemption: { section: "", amount: 0 } };
const CSV_COLS = ["description", "assetType", "acquired", "sold", "sale", "cost", "expenses", "fmv2018", "sttPaid", "foreign", "saleFx", "saleRate", "costFx", "costRate", "foreignTaxInr"];

// Long-term gains on STT-paid listed equity / equity MFs: first ₹1.25 lakh a year is not taxed (act:198(2)(a)).
// Figure after set-off, from the engine, so it matches the Computation page.
function ltcgMeter(r) {
  const b = compute(r, "new").summary.buckets || {};
  if (!b.ltcg198) return null;
  const c = ACT.cg.ltcgEquitySTT;
  return capMeter({ label: "Tax-free long-term gain on listed shares / equity funds", used: b.ltcg198, cap: c.exemption, cite: c.cite,
    note: b.ltcg198 < c.exemption ? `${inr(c.exemption - b.ltcg198)} of this year's limit is unused (it does not carry forward)` : "the rest is taxed at 12.5%" });
}

export function capitalGains() {
  const r = R();
  const cii = { ...CII_DEFAULTS, ...(r.settings.cii || {}) };
  const ctx = { resident: r.profile.residency !== "NR", cii };
  return h("div", {}, head("Capital gains", "Every sale or redemption during the tax year. Use your broker's capital-gains statement, or import a CSV."),
    card("Import from CSV", h("div", {},
      h("p", { class: "muted" }, "Columns: " + CSV_COLS.join(", ") + ". Dates as YYYY-MM-DD. assetType one of: " + ASSET_TYPES.map((a) => a[0]).join(", ") + "."),
      h("div", { class: "row" },
        h("button", { class: "btn btn-ghost btn-sm", onclick: () => download("capital-gains-template.csv", CSV_COLS.join(",") + "\nINFY shares,listedEquity,2024-05-10,2026-08-20,250000,180000,350,0,true,false,0,0,0,0,0\n", "text/csv") }, "Download template"),
        h("label", { class: "btn btn-secondary btn-sm" }, "Import CSV…", h("input", { type: "file", accept: ".csv,text/csv", hidden: true, onchange: importCsv })),
        h("label", { class: "btn btn-primary btn-sm" }, "Import Zerodha Tax P&L (.xlsx)…", h("input", { type: "file", accept: ".xlsx", hidden: true, onchange: importZerodha }))),
      h("p", { class: "help" }, "The Zerodha file is read on this computer only. Re-importing replaces rows from the previous Zerodha import, so the full-year file can be loaded over the Q1–Q3 one."))),
    card("Upload or download sales (Excel or PDF)", sheetTools(["capitalGains"], { note: "Your broker's capital-gains statement (Excel or PDF), or a sheet you downloaded from here. A downloaded-and-edited sheet replaces the list; any other file only adds rows." })),
    ltcgMeter(r),
    vestLots(),
    listEditor({
      path: "capitalGains.transactions", addLabel: "Add sale", itemTitle: (t) => {
        const res = computeCgTxn(t, ctx);
        return h("span", {}, `${t.description || "Sale"} · `, h("span", { class: res.gain >= 0 ? "pos" : "neg" }, inr(res.gain)), ` · ${res.term === "ST" ? "short" : "long"}-term (${res.category})`);
      },
      empty: "No sales yet.",
      blank: CG_BLANK,
      render: (p, t) => {
        const res = computeCgTxn(t, ctx);
        const foreign = t.foreign || t.assetType === "foreignShares";
        return h("div", {},
          grid(field({ path: `${p}.description`, label: "Description", type: "text" }),
            field({ path: `${p}.assetType`, label: "Asset type", type: "select", options: ASSET_TYPES }),
            field({ path: `${p}.acquired`, label: "Date acquired", type: "date", cite: "act:2(101)" }),
            field({ path: `${p}.sold`, label: "Date sold / transferred", type: "date" })),
          foreign ? h("div", {},
            h("p", { class: "muted" }, "Foreign asset: enter USD amounts with SBI TT buying rates, or rupee amounts directly. Sale: rate on the last day of the month before the sale month. RSU cost: the vest value taxed as perquisite.", citeChips("rules:206 Table Sl. 6; act:73")),
            grid(field({ path: `${p}.foreign`, label: "Foreign asset", type: "bool" }),
              field({ path: `${p}.saleFx`, label: "Sale proceeds (USD)", type: "number" }),
              field({ path: `${p}.saleRate`, label: "TT buying rate for sale (₹/USD)", type: "number" }),
              field({ path: `${p}.costFx`, label: "Cost (USD)", type: "number" }),
              field({ path: `${p}.costRate`, label: "TT buying rate for cost (₹/USD)", type: "number" }),
              field({ path: `${p}.foreignTaxInr`, label: "Foreign tax paid on this gain (₹)", cite: "rules:76" }))) : null,
          grid(
            field({ path: `${p}.sale`, label: "Sale value (₹)", help: foreign && !t.sale ? `From USD: ${inr(res.sale)}` : null, cite: "act:72(1)" }),
            field({ path: `${p}.cost`, label: "Cost of acquisition (₹)", help: foreign && !t.cost ? `From USD: ${inr(res.costUsed)}` : null, cite: "act:72(1)(b); act:90" }),
            field({ path: `${p}.expenses`, label: "Transfer expenses (brokerage, not STT)", cite: "act:72(1)(a), 72(3)(b)" }),
            field({ path: `${p}.improvement`, label: "Cost of improvement", cite: "act:90(1)" }),
            ["listedEquity", "equityMF"].includes(t.assetType) ? field({ path: `${p}.sttPaid`, label: "STT paid on sale (sold on an Indian exchange)", type: "bool", cite: "act:196(1)(b); act:198(1)(c)" }) : null,
            ["listedEquity", "equityMF"].includes(t.assetType) && t.acquired && t.acquired < "2018-02-01" ? field({ path: `${p}.fmv2018`, label: "Highest price on 31-1-2018 (grandfathering)", cite: "act:90(7), 90(8)" }) : null),
          res.term === "LT" ? grid(
            field({ path: `${p}.exemption.section`, label: "Exemption claimed", type: "select", options: [["", "None"], ["82", "s.82 – bought another house (from house sale)"], ["85", "s.85 – invested in specified bonds"], ["86", "s.86 – bought a house (from other assets)"]] }),
            field({ path: `${p}.exemption.amount`, label: "Exempt amount", help: "Work out the amount using the conditions in the section; the tool applies the caps.",
              limit: t.exemption?.section === "85" ? ACT.cg.bondExemptionCap.amount : ["82", "86"].includes(t.exemption?.section) ? { cap: ACT.cg.residentialExemptionCap.amount, tag: "Max ₹10 crore" } : null })) : null,
          h("div", { class: "result-line" }, `Result: ${res.term === "ST" ? "short" : "long"}-term, gain ${inr(res.gain)}`, citeChips(res.rule), res.notes.map((n) => h("div", { class: "muted" }, n))));
      },
    }),
    card("Losses brought forward from earlier years", grid(
      field({ path: "capitalGains.broughtForward.stcl", label: "Short-term capital loss", cite: "act:111" }),
      field({ path: "capitalGains.broughtForward.ltcl", label: "Long-term capital loss", cite: "act:111" }),
      field({ path: "capitalGains.broughtForward.hpLoss", label: "House property loss", cite: "act:110" })),
      { sub: "From the carry-forward schedule of last year's return." }));
}

function vestLots() {
  const r = R();
  if (!r.rsuVests.length) return null;
  return card("Sell from an RSU vest lot", h("div", { class: "row wrap" }, r.rsuVests.map((v) =>
    h("button", { class: "btn btn-ghost btn-sm", onclick: () => store.update((x) => {
      const perShare = rsuPerq(v) / (Number(v.shares) || 1);
      x.capitalGains.transactions.push({ ...structuredClone(CG_BLANK), id: uid(), description: `${v.symbol || "RSU"} vest ${v.date}`, assetType: "foreignShares", foreign: true, acquired: v.date, sttPaid: false, cost: Math.round(perShare * ((Number(v.shares) || 0) - (Number(v.sharesWithheld) || 0))) });
      toast("Sale added with cost = vest value. Enter sale details.");
    }) }, `${v.symbol || "RSU"} ${v.date} (${(Number(v.shares) || 0) - (Number(v.sharesWithheld) || 0)} sh)`))), { sub: "Adds a sale with acquisition date and cost pre-filled from the vest (cost = perquisite value, s.73)." });
}

async function importZerodha(e) {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const { period, txns, skipped } = await importZerodhaTaxPnl(await f.arrayBuffer());
    store.update((x) => {
      x.capitalGains.transactions = x.capitalGains.transactions.filter((t) => t.source !== "Zerodha Tax P&L");
      x.capitalGains.transactions.push(...txns.map((t) => ({ ...structuredClone(CG_BLANK), ...t, id: uid() })));
    });
    toast(`Imported ${txns.length} lots (${period.replace(/^Tradewise Exits /, "")})${skipped.length ? ` – ${skipped.length} not imported, see console` : ""}`);
    if (skipped.length) console.warn(skipped.join("\n"));
  } catch (err) { toast(err.message); }
}
function importCsv(e) {
  const f = e.target.files[0];
  if (!f) return;
  f.text().then((txt) => {
    const rows = txt.trim().split(/\r?\n/).map(parseCsvLine);
    const hdr = rows.shift().map((s) => s.trim());
    const bad = hdr.filter((c) => !CSV_COLS.includes(c));
    if (bad.length) { toast(`Unknown columns: ${bad.join(", ")}`); return; }
    const txns = rows.filter((r) => r.some(Boolean)).map((r) => {
      const o = { ...structuredClone(CG_BLANK), id: uid() };
      hdr.forEach((k, i) => {
        const v = (r[i] ?? "").trim();
        o[k] = ["sttPaid", "foreign"].includes(k) ? /^(true|yes|1|y)$/i.test(v) : ["description", "assetType", "acquired", "sold"].includes(k) ? v : Number(v.replace(/,/g, "")) || 0;
      });
      return o;
    });
    store.update((x) => x.capitalGains.transactions.push(...txns));
    toast(`Imported ${txns.length} transactions`);
  });
}
function parseCsvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out;
}

// ============================================================ Other & foreign income
export function otherIncome() {
  const r = R(), sit = situationsOf(r);
  const showForeign = sit.rsu || sit.foreignStocks || r.foreignIncome.length > 0 || r.foreignAssets.length > 0;
  return h("div", {}, head("Other & foreign income", "Interest, dividends and everything else. Your AIS lists most of these: upload it on the AIS check page to compare."),
    sheetTools(["otherSources", "foreignIncome", "foreignAssets"], { note: "Bank interest certificates, dividend statements, your broker's tax report (PDF), or an Excel sheet." }),
    card("Interest & dividends (India)", grid(
      field({ path: "otherSources.savingsInterest", label: "Savings account interest", cite: "act:92; act:153",
        limit: { tag: isSenior(R()) ? "₹50,000 tax-free with deposit interest (old)" : "₹10,000 tax-free (old regime)" },
        help: isSenior(R()) ? "Fully taxable, then up to ₹50,000 of savings + deposit interest is deducted in the old regime (s.153, senior citizen)." : "Fully taxable, then up to ₹10,000 is deducted in the old regime (s.153)." }),
      field({ path: "otherSources.depositInterest", label: "FD / RD interest", help: isSenior(R()) ? "Counts in the ₹50,000 senior-citizen deduction with savings interest." : "Fully taxable. No deduction unless you are 60+." }),
      field({ path: "otherSources.otherInterest", label: "Other interest (bonds, P2P)" }),
      field({ path: "otherSources.interestOnRefund", label: "Interest on a tax refund", help: "Shown in AIS; taxable in the year received." }),
      field({ path: "otherSources.dividendsIndia", label: "Dividends (Indian shares and funds)", cite: "act:92(2)(a); act:93(2)" }),
      field({ path: "otherSources.dividendsDate", label: "When most dividends came in", type: "date", cite: "act:425(4)", help: "Used only for advance-tax interest." }))),
    card("Other income", grid(
      field({ path: "otherSources.familyPension", label: "Family pension", cite: "act:93(1)(d)" }),
      field({ path: "otherSources.gifts", label: "Gifts from non-relatives", cite: "act:92(2)(m), 92(3)", limit: { tag: "Tax-free up to ₹50,000 in total" }, help: "Enter the total only if it is over ₹50,000: then all of it is taxed." }),
      field({ path: "otherSources.winnings", label: "Lottery or game-show winnings", cite: "act:194", help: "Taxed at 30%." }),
      field({ path: "otherSources.onlineGames", label: "Online game winnings (net)", cite: "act:194", help: "Taxed at 30%." }),
      field({ path: "otherSources.otherIncome", label: "Any other income" }))),
    !showForeign ? hiddenSections([["foreignStocks", "Foreign income and foreign assets", false]]) : null,
    !showForeign ? null : card("Foreign income", listEditor({
      path: "foreignIncome", addLabel: "Add foreign income", itemTitle: (f) => `${f.country || "Country"} · ${f.type} · ${inr(f.grossInr)}`,
      empty: "E.g. dividends on RSU shares, interest in a foreign account.",
      blank: { country: "USA", type: "dividend", date: "", grossInr: 0, foreignTaxInr: 0, dtaaRate: 25 },
      render: (p) => grid(
        field({ path: `${p}.country`, label: "Country", type: "text", required: true }),
        field({ path: `${p}.type`, label: "Type", type: "select", options: [["dividend", "Dividend"], ["interest", "Interest"], ["other", "Other"]] }),
        field({ path: `${p}.date`, label: "Date received", type: "date" }),
        field({ path: `${p}.grossInr`, label: "Gross amount in ₹ (before foreign tax)", help: "Dividends: SBI TT buying rate on the last day of the month before declaration/payment.", cite: "rules:206 Table Sl. 5", required: true }),
        field({ path: `${p}.foreignTaxInr`, label: "Foreign tax withheld (₹)", help: "e.g. US withholding shown on Form 1042-S.", cite: "rules:76(7)" }),
        field({ path: `${p}.dtaaRate`, label: "Treaty rate cap (%)", type: "number", help: "Credit is limited to tax at the treaty rate. India–USA treaty: 25% for portfolio dividends – confirm for your case.", cite: "act:159; rules:76(7)(a)" })),
    }), { cite: "act:159; act:160; rules:76" }),
    !showForeign ? null : card("Foreign assets (Schedule FA)", h("div", {},
      callout("info", "Residents must report foreign assets held at any time – RSU shares in your broker account, foreign bank/brokerage accounts, ESPP – even if they earned nothing. Historically the schedule covers the calendar year ending in the tax year; confirm the period when the form is notified.", citeChips("act:263(1)(a)(ix), 263(2)(b)(ii)")),
      listEditor({
        path: "foreignAssets", addLabel: "Add foreign asset", itemTitle: (a) => `${a.kind} · ${a.name || ""}`,
        blank: { kind: "equity", country: "USA", name: "", address: "", accountNo: "", acquired: "", initialValue: 0, peakValue: 0, closingValue: 0, income: 0, saleProceeds: 0 },
        render: (p) => grid(
          field({ path: `${p}.kind`, label: "Kind", type: "select", options: [["equity", "Shares / equity interest"], ["custodial", "Custodial / brokerage account"], ["depository", "Bank (depository) account"], ["insurance", "Cash-value insurance / annuity"], ["immovable", "Immovable property"], ["other", "Other asset / signing authority"]] }),
          field({ path: `${p}.country`, label: "Country", type: "text" }),
          field({ path: `${p}.name`, label: "Entity / institution name", type: "text", required: true }),
          field({ path: `${p}.address`, label: "Address", type: "text" }),
          field({ path: `${p}.accountNo`, label: "Account number", type: "text" }),
          field({ path: `${p}.acquired`, label: "Date acquired / opened", type: "date" }),
          field({ path: `${p}.initialValue`, label: "Initial value (₹)" }),
          field({ path: `${p}.peakValue`, label: "Peak value during the period (₹)", required: true }),
          field({ path: `${p}.closingValue`, label: "Closing value (₹)", required: true }),
          field({ path: `${p}.income`, label: "Gross income credited (₹)" }),
          field({ path: `${p}.saleProceeds`, label: "Sale / redemption proceeds (₹)" })),
      }))));
}

// ============================================================ Deductions

export function deductions() {
  const r = R(), d = r.deductions || {}, s = d.s123 || {}, hi = d.s126 || {}, L = ACT.deductions, L126 = L.s126;
  // s.123 basket, worked out the way the engine does (compute.js): own NPS above ₹50,000 joins it, within 10% of basic+DA
  const basicDa = basicDaTotal(r);
  const npsSelf = num(s.npsSelf), nps1243 = Math.min(npsSelf, L.s124_3.cap);
  const npsIn123 = Math.min(npsSelf - nps1243, L.s123NpsSalaryPct.rate * basicDa);
  const basket = ["epf", "ppf", "elss", "lic", "principal", "stampDuty", "tuition", "sukanya", "nsc", "taxSaverFd", "other"].reduce((a, k) => a + num(s[k]), 0) + npsIn123;
  const in123 = { tag: "Part of ₹1.5 L limit", shared: true };
  // s.126: two groups (self/family, parents), each with its own cap; preventive check-ups max ₹5,000 across both
  const yrs = (k) => Math.max(1, Math.round(num(hi[k]) || 1));
  const selfCap = num(hi.selfPremium) ? (hi.selfSenior ? L126.selfFamilySenior : L126.selfFamily) : L126.groupCap;
  const parCap = num(hi.parentsPremium) ? (hi.parentsSenior ? L126.parentsSenior : L126.parents) : L126.groupCap;
  const selfUsed = num(hi.selfPremium) / yrs("selfPremiumYears") + Math.min(num(hi.selfPreventive), L126.preventive) + (num(hi.selfPremium) ? 0 : num(hi.selfMedical));
  const parUsed = num(hi.parentsPremium) / yrs("parentsPremiumYears") + Math.min(num(hi.parentsPreventive), L126.preventive) + (num(hi.parentsPremium) || !hi.parentsSenior ? 0 : num(hi.parentsMedical));
  const prev = { cap: L126.preventive, tag: `Max ${inr(L126.preventive)} (self + parents together)` };
  const s128Cap = d.s128Senior ? L.s128.senior : L.s128.normal;
  const s13x = d.s130Scheme === "130" ? L.s130 : L.s131;
  const c = regimeTotals(), eff = effectiveRegime();
  const O = { oldOnly: true, saves: true };
  return h("div", {}, head("Deductions", "Investments, insurance, loans and donations that lower your tax. Nearly all of them count only in the old regime."),
    c ? callout(eff === "old" ? "ok" : "info", h("div", { class: "regime-banner" },
      h("strong", {}, `Your return uses the ${eff} regime`),
      h("span", {}, `New regime tax ${inr(c.new.summary.netTax)} · Old regime tax ${inr(c.old.summary.netTax)}`),
      h("span", { class: "muted" }, eff === "new"
        ? "Fields marked Old regime only are faded: they don't change your tax now. Each one still says what it would save in the old regime."
        : "Each field shows the tax it saves you.")), citeChips("act:202(2)(a)(xii)")) : null,
    callout("info", "Enter what you actually paid, even above a limit. Each field shows the most the law allows (", h("span", { class: "limit-tag" }, "Max ₹…"), "), and only that much counts. Employer NPS is on the Salary page; it counts in both regimes."),
    sheetTools(["deductions"], { note: "Form 12BB, investment proofs, premium receipts (PDF) or an Excel sheet." }),
    card("Investments and payments (80C) – up to ₹1.5 lakh", [
      capMeter({ label: "80C total", used: basket, cap: L.s123.cap, cite: L.s123.cite, note: npsIn123 ? `includes ${inr(npsIn123)} of your own NPS` : null }),
      grid(
        field({ path: "deductions.s123.epf", label: "EPF / VPF (your share)", cite: "act:Schedule XV", ...O, limit: in123 }),
        field({ path: "deductions.s123.ppf", label: "PPF", ...O, limit: in123, help: "PPF itself accepts at most ₹1.5 lakh a year." }),
        field({ path: "deductions.s123.elss", label: "ELSS funds", ...O, limit: in123 }),
        field({ path: "deductions.s123.lic", label: "Life insurance premium", ...O, limit: in123, help: "Only up to 10% of sum assured for policies from 1-4-2012." }),
        field({ path: "deductions.s123.principal", label: "Home-loan principal", cite: "act:Schedule XV", ...O, limit: in123 }),
        field({ path: "deductions.s123.stampDuty", label: "Stamp duty on your home (year paid)", cite: "act:Schedule XV", ...O, limit: in123 }),
        field({ path: "deductions.s123.tuition", label: "Children's school fees (up to 2)", ...O, limit: in123 }),
        field({ path: "deductions.s123.sukanya", label: "Sukanya Samriddhi", ...O, limit: in123 }),
        field({ path: "deductions.s123.nsc", label: "NSC", ...O, limit: in123 }),
        field({ path: "deductions.s123.taxSaverFd", label: "5-year tax-saver FD", ...O, limit: in123 }),
        field({ path: "deductions.s123.other", label: "Other 80C items", ...O, limit: in123 }),
        field({ path: "deductions.s123.npsSelf", label: "Your own NPS (80CCD(1B))", cite: "act:124(3); act:Schedule XV", ...O,
          limit: { tag: `Extra ${inr(L.s124_3.cap)} (s.124(3))`, shared: true },
          help: npsSelf
            ? `${inr(nps1243)} under s.124(3) (max ${inr(L.s124_3.cap)}), ${inr(npsIn123)} added to the s.123 basket (max 10% of basic + DA = ${inr(L.s123NpsSalaryPct.rate * basicDa)})${npsSelf - nps1243 - npsIn123 > 0 ? `, ${inr(npsSelf - nps1243 - npsIn123)} not deductible` : ""}.`
            : `The first ${inr(L.s124_3.cap)} is deducted on top of the ₹1.5 lakh basket (s.124(3)). Anything more joins the basket, up to 10% of basic + DA.` })),
    ], { cite: "act:123" }),
    card("Health insurance (80D)", [
      h("div", { class: "cards-2", style: "gap:.8rem" },
        capMeter({ label: "Self, spouse, children", used: selfUsed, cap: selfCap, note: num(hi.selfPremium) ? (hi.selfSenior ? "senior citizen limit" : "₹50,000 if you or your spouse is 60+") : "medical expenditure only (no insurance): ₹50,000" }),
        capMeter({ label: "Parents", used: parUsed, cap: parCap, note: num(hi.parentsPremium) ? (hi.parentsSenior ? "senior parent limit" : "₹50,000 if a parent is 60+") : "medical expenditure (no insurance) only for senior parents: ₹50,000" })),
      grid(
        field({ path: "deductions.s126.selfPremium", label: "Premium – you, spouse, children", ...O, limit: { cap: hi.selfSenior ? L126.selfFamilySenior : L126.selfFamily, shared: true } }),
        field({ path: "deductions.s126.selfPremiumYears", label: "Years that premium covers", type: "number", help: "Paid once for several years? Each year gets its share.", cite: "act:126(8)(b)" }),
        field({ path: "deductions.s126.selfSenior", label: "You or your spouse is 60+ (limit ₹50,000)", type: "bool" }),
        field({ path: "deductions.s126.selfPreventive", label: "Health check-up – family", ...O, limit: prev, help: "Cash is fine. Counts inside the limit above, not on top." }),
        field({ path: "deductions.s126.selfMedical", label: "Medical bills – family (no insurance)", ...O, limit: { cap: L126.medicalExp, shared: true }, help: "Only if nobody in this group is insured." }),
        field({ path: "deductions.s126.parentsPremium", label: "Premium – parents", ...O, limit: { cap: hi.parentsSenior ? L126.parentsSenior : L126.parents, shared: true } }),
        field({ path: "deductions.s126.parentsPremiumYears", label: "Years that premium covers", type: "number", help: "e.g. ₹3.5 lakh for 3 years → ₹1.17 lakh a year, capped at ₹50,000 for senior parents.", cite: "act:126(8)(b), 126(10)" }),
        field({ path: "deductions.s126.parentsSenior", label: "A parent is 60+ (limit ₹50,000)", type: "bool" }),
        field({ path: "deductions.s126.parentsPreventive", label: "Health check-up – parents", ...O, limit: prev, help: "Counts inside the parents' limit." }),
        field({ path: "deductions.s126.parentsMedical", label: "Medical bills – parents 60+ (no insurance)", ...O, limit: { cap: L126.medicalExp, shared: true } })),
    ], { cite: "act:126", sub: "Most a family can claim: ₹25,000 + ₹25,000 (everyone under 60) up to ₹50,000 + ₹50,000 (all seniors)." }),
    card("Other deductions", grid(
      field({ path: "deductions.s129", label: "Education-loan interest (80E)", cite: "act:129", ...O, limit: { tag: "No upper limit" }, help: "All the interest counts, for at most 8 years: the year you start repaying and the next 7." }),
      field({ path: "deductions.s130Scheme", label: "First-home loan scheme (80EE / 80EEA)", type: "select", options: [["131", "s.131 – loan sanctioned 1-4-2019 to 31-3-2022 (max ₹1.5 lakh)"], ["130", "s.130 – loan sanctioned in 2016-17 (max ₹50,000)"]], cite: "act:130; act:131" }),
      field({ path: "deductions.s130", label: "Interest on that loan", cite: s13x.cite, ...O, limit: s13x.cap, help: "Only interest not already claimed against the house under s.22. Leave blank if neither scheme applies." }),
      field({ path: "deductions.s127", label: "Dependant with a disability (80DD)", type: "select", options: [["", "None"], ["normal", `Disability – fixed ${inr(L.s127.normal)}`], ["severe", `Severe disability – fixed ${inr(L.s127.severe)}`]], cite: "act:127", help: "A fixed amount, whatever you actually spent." }),
      field({ path: "deductions.s128", label: "Treatment of a serious illness (80DDB)", cite: "act:128", ...O, limit: s128Cap }),
      field({ path: "deductions.s128Senior", label: "The patient is 60+ (limit ₹1 lakh)", type: "bool" }))),
    card("Donations (80G)", grid(
      field({ path: "deductions.s133.full", label: "PM CARES, National Defence Fund and similar (100%)", ...O, limit: { tag: "No upper limit" } }),
      field({ path: "deductions.s133.half", label: "PM Drought Relief Fund (50%)", ...O, limit: { tag: "Half counts" } }),
      field({ path: "deductions.s133.fullLimited", label: "Family-planning donations (100%, within 10% limit)", ...O, limit: { tag: "Within 10% of income" } }),
      field({ path: "deductions.s133.halfLimited", label: "Most registered charities (50%, within 10% limit)", ...O, limit: { tag: "Half, within 10% of income" } })),
      { cite: "act:133", sub: "Cash donations above ₹2,000 are not deductible; charity claims are matched with what the charity reports. The '10% limit' is 10% of your gross total income after other deductions." }));
}

// ============================================================ Taxes paid
export function taxesPaid() {
  return h("div", {}, head("Taxes paid", "Tax already paid for you or by you. Check it against your AIS / Form 26AS on the AIS check page."),
    sheetTools(["taxesPaid", "advanceTax", "selfAssessmentTax"], { note: "Tax-payment challans, Form 16A / TDS certificates (PDF), or an Excel sheet." }),
    card("Tax deducted or collected", grid(
      field({ path: "taxesPaid.tdsOther", label: "TDS on other income (bank interest, dividends, rent)", cite: "act:393" }),
      field({ path: "taxesPaid.tcs", label: "TCS (e.g. on money sent abroad)", cite: "act:394" }),
      field({ path: "taxesPaid.relief157", label: "Relief for salary arrears (89)", cite: "act:157" })),
      { sub: "Salary TDS is taken from each employer on the salary page." }),
    card("Advance tax paid", listEditor({ path: "taxesPaid.advance", addLabel: "Add payment", itemTitle: (a) => `${a.date || "Date"} · ${inr(a.amount)}`, blank: { date: "", amount: 0, challan: "" },
      render: (p) => grid(field({ path: `${p}.date`, label: "Date paid", type: "date", required: true }), field({ path: `${p}.amount`, label: "Amount", required: true }), field({ path: `${p}.challan`, label: "Challan / CIN", type: "text" })) }), { cite: "act:408" }),
    card("Self-assessment tax paid", listEditor({ path: "taxesPaid.selfAssessment", addLabel: "Add payment", itemTitle: (a) => `${a.date || "Date"} · ${inr(a.amount)}`, blank: { date: "", amount: 0, challan: "" },
      render: (p) => grid(field({ path: `${p}.date`, label: "Date paid", type: "date", required: true }), field({ path: `${p}.amount`, label: "Amount", required: true }), field({ path: `${p}.challan`, label: "Challan / CIN", type: "text" })) }), { cite: "act:266" }));
}

// ============================================================ Computation
const SECTION_TITLES = { salary: "Salaries", hp: "House property", cg: "Capital gains", os: "Other sources", setoff: "Set-off of losses", gti: "", ded: "Deductions (Chapter VIII)", ti: "", tax: "Tax", relief: "Reliefs", interest: "Interest & fee", paid: "Taxes paid" };
export function computation() {
  const c = results();
  const col = (regime) => {
    const res = c[regime];
    const groups = [];
    let cur = null;
    for (const l of res.lines) {
      if (!cur || cur.section !== l.section) { cur = { section: l.section, lines: [] }; groups.push(cur); }
      cur.lines.push(l);
    }
    return h("div", { class: `comp-col ${c.better === regime ? "best" : ""}` },
      h("h2", {}, regime === "new" ? "New regime" : "Old regime", c.better === regime ? h("span", { class: "badge" }, "lower tax") : null),
      groups.map((g) => h("div", { class: "comp-group" }, SECTION_TITLES[g.section] ? h("h4", {}, SECTION_TITLES[g.section]) : null,
        h("table", { class: "comp" }, g.lines.map((l) => h("tr", { class: `${l.total ? "total" : ""} ${l.info ? "info" : ""}` },
          h("td", {}, l.label, l.notes?.length ? l.notes.map((n) => h("div", { class: "muted tiny" }, n)) : null),
          h("td", { class: "chips-cell" }, citeChips(l.cite)),
          h("td", { class: "num" }, l.info && !l.amount ? "" : inr(l.amount))))))),
      res.warnings.length ? h("div", { class: "comp-warn" }, res.warnings.map((w) => callout("warn", w.msg, " ", citeChips(w.cite)))) : null);
  };
  return h("div", {}, head("Computation", "Both regimes, line by line. Click any chip to read the provision. Amounts are rounded to rupees; total income and final tax to the nearest ₹10 (s.516)."),
    callout(c.better === "new" ? "ok" : "info", `The ${c.better} regime costs ${inr(c.saving)} less. `, R().filing.regime !== "auto" ? `You chose the ${R().filing.regime} regime on the Profile page.` : ""),
    h("div", { class: "comp-grid" }, col("new"), col("old")),
    h("p", { class: "muted tiny" }, "Old-regime slabs, surcharge and cess come from the Finance Act (marked ‘Finance Act’) and can be checked in Settings. The tool applies the Act as written; where the law is unclear it says so and leans to the safer reading."));
}

// ============================================================ Worksheet
export function worksheet() {
  const c = results();
  const regime = chosen(c);
  const res = c[regime], s = res.summary, r = R();
  const tbl = (rows) => h("table", { class: "kv" }, rows.filter(Boolean).map(([k, v, cite, cls]) => h("tr", { class: cls || "" }, h("td", {}, k, cite ? h("span", { class: "chips" }, citeChips(cite)) : null), h("td", { class: "num" }, typeof v === "number" ? inr(v) : v))));
  const emps = r.salary.employers;
  const b = s.buckets;
  const cfwd = s.carryForward;
  return h("div", { class: "worksheet" }, head("Return worksheet", `Figures to enter on the e-filing portal, organised the way the return form groups them. Regime: ${regime}.`,
    h("div", { class: "row" }, h("button", { class: "btn btn-secondary", onclick: () => window.print() }, "Print / save as PDF"),
      h("button", { class: "btn btn-ghost", onclick: () => download(`itr-worksheet-${r.profile.taxYear}.json`, JSON.stringify({ regime, summary: s, lines: res.lines }, null, 2)) }, "Download JSON"))),
    callout("info", h("strong", {}, "Which form: "), "salary + capital gains + foreign assets, without business income, points to ITR-2. The return forms are prescribed under s.263(2) and rule 164 but are not printed in your books – confirm the form and schedule names on the portal.", citeChips("act:263(2); rules:164")),
    card("Regime declaration", tbl([["Tax regime", regime === "new" ? "New regime – section 202(1) (default)" : "Old regime – option exercised under section 202(4)(b)", "act:202"]])),
    card("Schedule – Salary", emps.length ? emps.map((e) => tbl([
      [h("strong", {}, e.name || "Employer"), e.tan || ""],
      ["Salary as per s.16 (basic, DA, allowances, bonus)", (+e.basic || 0) + (+e.da || 0) + (+e.hra || 0) + (+e.lta || 0) + (+e.bonus || 0) + (+e.otherAllowances || 0) + (+e.leaveEncashment || 0) + (+e.employerNps || 0), "act:16"],
      ["Value of perquisites incl. RSU/ESPP", (+e.perquisites || 0) + (+e.rsuPerquisite || 0) + (+e.esppPerquisite || 0), "act:17"],
      ["Profits in lieu of salary", +e.profitsInLieu || 0, "act:18"],
      ["TDS", +e.tds || 0, "act:392"],
    ])) : h("p", {}, "No salary entered."),
      tbl([["Income chargeable under Salaries (after exemptions and deductions)", s.salaryIncome, "act:19", "total"]])),
    card("Schedule – House property", s.hpRows.length ? s.hpRows.map((p) => tbl([
      [h("strong", {}, p.name || "Property"), p.use === "self" ? "Self-occupied" : p.use === "let" ? "Let out" : "Deemed let out", "act:21"],
      p.use !== "self" ? ["Annual value after municipal tax", p.nav, "act:21(3)"] : null,
      p.use !== "self" ? ["30% deduction", p.sd, "act:22(1)(a)"] : null,
      ["Interest on borrowed capital", p.interest, "act:22(1)(b),(c)"],
    ])) : h("p", {}, "None."), tbl([["Income from house property", s.hp, "act:20", "total"]])),
    card("Schedule – Capital gains", h("div", {}, s.cgTx.length ? h("table", { class: "kv" },
      h("tr", { class: "th" }, h("td", {}, "Asset"), h("td", {}, "Type"), h("td", { class: "num" }, "Sale"), h("td", { class: "num" }, "Cost"), h("td", { class: "num" }, "Gain")),
      s.cgTx.map((t) => h("tr", {}, h("td", {}, t.description), h("td", {}, cgLabel(t.category)), h("td", { class: "num" }, inr(t.sale)), h("td", { class: "num" }, inr(t.costUsed)), h("td", { class: "num" }, inr(t.gain))))) : h("p", {}, "None."),
      tbl([
        ["Short-term at 20% (STT-paid equity)", b.stcg196, "act:196"],
        ["Short-term at slab rates", b.stcgSlab, "act:2(101)"],
        ["Long-term at 12.5% (other assets)", b.ltcg197, "act:197"],
        ["Long-term on STT-paid equity (before ₹1.25L exemption)", b.ltcg198, "act:198"],
        b.vda ? ["Virtual digital assets at 30%", b.vda, "act:194"] : null,
        ["Total capital gains (after set-off)", s.cg, "act:67", "total"],
      ]))),
    card("Schedule – Other sources", tbl([
      ["Interest (savings, deposits, others)", (+r.otherSources.savingsInterest || 0) + (+r.otherSources.depositInterest || 0) + (+r.otherSources.otherInterest || 0) + (+r.otherSources.interestOnRefund || 0), "act:92(1)"],
      ["Dividends (India + foreign)", s.dividends, "act:92(2)(a)"],
      ["Total income from other sources", s.os, "act:92", "total"],
    ])),
    card("Schedules – set-off & carry forward", tbl([
      ["House-property loss to carry forward", cfwd.hpLoss, "act:110"],
      ["Short-term capital loss to carry forward", cfwd.stcl, "act:111"],
      ["Long-term capital loss to carry forward", cfwd.ltcl, "act:111"],
      [h("em", {}, "Carry forward needs the return filed by the due date"), "", "act:121"],
    ])),
    card("Schedule – Deductions (Chapter VIII)", s.deductionsList.length ? tbl([...s.deductionsList.map((d) => [`s.${d.code} ${d.label}`, d.amount, `act:${d.code.split("/")[0]}`]), ["Total deductions", s.deductions, "act:122", "total"]]) : h("p", {}, "None claimed.")),
    card("Schedule – Income at special rates", tbl([
      ["s.196 short-term gains (20%)", s.sp196, "act:196"],
      ["s.197 long-term gains (12.5%)", s.sp197, "act:197"],
      ["s.198 long-term equity gains above ₹1.25 lakh (12.5%)", s.ltcg198Taxable, "act:198"],
    ])),
    card("Schedules – Foreign source income & tax relief", r.foreignIncome.length || r.capitalGains.transactions.some((t) => t.foreign) ? tbl([
      ...r.foreignIncome.map((f) => [`${f.country} ${f.type}`, `${inr(f.grossInr)} income · ${inr(f.foreignTaxInr)} tax`, "rules:76"]),
      ["Foreign tax credit claimed", s.ftc, "act:159; act:160", "total"],
      [h("em", {}, "File Form No. 44 on or before filing the return; accountant verification if foreign tax ≥ ₹1 lakh"), "", "rules:76(10), 76(12), 76(16)"],
    ]) : h("p", {}, "None.")),
    card("Schedule – Foreign assets", r.foreignAssets.length ? h("table", { class: "kv" },
      h("tr", { class: "th" }, h("td", {}, "Asset"), h("td", {}, "Country"), h("td", { class: "num" }, "Initial"), h("td", { class: "num" }, "Peak"), h("td", { class: "num" }, "Closing"), h("td", { class: "num" }, "Income")),
      r.foreignAssets.map((a) => h("tr", {}, h("td", {}, `${a.kind}: ${a.name}`), h("td", {}, a.country), h("td", { class: "num" }, inr(a.initialValue)), h("td", { class: "num" }, inr(a.peakValue)), h("td", { class: "num" }, inr(a.closingValue)), h("td", { class: "num" }, inr(a.income)))))
      : h("p", { class: (r.rsuVests.length ? "warn-text" : "") }, r.rsuVests.length ? "You have RSU vests but no foreign assets listed – add them on the Other & foreign income page." : "None."), { cite: "act:263(2)(b)(ii)" }),
    s.totalIncome > 10000000 ? callout("warn", "Total income above ₹1 crore: the return form has historically required a schedule of assets and liabilities – check the form.") : null,
    card("Tax computation & payment", tbl([
      ["Total income", s.totalIncome, "act:516", "total"],
      ["Tax before rebate", s.taxBefore, regime === "new" ? "act:202" : "finance:First Schedule Part I-B Para A"],
      ["Rebate", s.rebate, "act:156"],
      ["Surcharge", s.surcharge, regime === "new" ? "finance:3(4)(b) Table Sl. 10" : "finance:First Schedule Part I-B Para F"],
      ["Health & Education Cess", s.cess, "finance:3(15)"],
      ["Relief / foreign tax credit", s.ftc + s.relief157, "act:157; act:159; act:160"],
      ["Interest s.423 / s.424 / s.425", `${inr(s.i423)} / ${inr(s.i424)} / ${inr(s.i425)}`, "act:423; act:424; act:425"],
      ["Fee s.428", s.fee, "act:428"],
      ["TDS + TCS", s.credits, "act:393"],
      ["Advance tax", s.advance, "act:408"],
      ["Self-assessment tax", s.selfAssessment, "act:266"],
      [s.payable >= 0 ? "Tax payable" : "Refund", Math.abs(s.payable), "act:266", "total"],
    ])));
}
const cgLabel = (c) => ({ stcg196: "ST – 20% (s.196)", stcgSlab: "ST – slab", ltcg197: "LT – 12.5% (s.197)", ltcg198: "LT – equity (s.198)", vda: "VDA – 30%" }[c] || c);

// ============================================================ Advance tax planner
export function advance() {
  const c = results();
  const regime = chosen(c);
  const s = c[regime].summary;
  const ty = R().profile.taxYear;
  const { startYear } = taxYearBounds(ty);
  const liability = Math.max(0, s.netTax - s.credits);
  const paid = R().taxesPaid.advance || [];
  const rows = ACT.interest.deferment.instalments.map((i) => {
    const date = i.date === "03-15" ? `${startYear + 1}-03-15` : `${startYear}-${i.date}`;
    const cum = Math.ceil(i.pct * liability);
    const paidBy = paid.filter((p) => p.date && p.date <= date).reduce((a, p) => a + (+p.amount || 0), 0);
    return { date, pct: i.pct, cum, paidBy, due: Math.max(0, cum - paidBy) };
  });
  return h("div", {}, head("Advance tax planner", "What to pay and when, from your current estimate of the year's income."),
    liability < ACT.interest.advanceThreshold.amount
      ? callout("ok", `Tax after TDS is ${inr(liability)} – below ₹10,000, so no advance tax is due.`, citeChips("act:404"))
      : callout("info", `Estimated tax after TDS: ${inr(liability)} (${regime} regime). Pay by these dates to avoid interest.`, citeChips("act:404; act:408")),
    card("Instalments", h("table", { class: "kv" },
      h("tr", { class: "th" }, h("td", {}, "Due by"), h("td", { class: "num" }, "Cumulative %"), h("td", { class: "num" }, "Cumulative amount"), h("td", { class: "num" }, "Paid by then"), h("td", { class: "num" }, "Still to pay")),
      rows.map((r) => h("tr", {}, h("td", {}, fmtDate(r.date)), h("td", { class: "num" }, `${r.pct * 100}%`), h("td", { class: "num" }, inr(r.cum)), h("td", { class: "num" }, inr(r.paidBy)), h("td", { class: `num ${r.due ? "neg" : ""}` }, inr(r.due))))),
      { cite: "act:408; act:425" }),
    card("Interest if you don't", h("ul", {},
      h("li", {}, "Each instalment short: 3% of the shortfall (1% for March); no interest if you paid 12% by June and 36% by September. ", citeChips("act:425(1),(2)")),
      h("li", {}, "Capital gains and dividends: not counted for instalments before they arose, if you pay the tax on them in the remaining instalments. ", citeChips("act:425(4)")),
      h("li", {}, "Below 90% by 31 March: 1% a month from 1 April on the shortfall. ", citeChips("act:424")),
      h("li", {}, `Current estimate: s.424 ${inr(s.i424)}, s.425 ${inr(s.i425)}.`))));
}

// ============================================================ Checklist
export function checklist() {
  const r = R();
  const items = [
    ["form130", "Form No. 130 (salary TDS certificate) from every employer", "rules:215"],
    ["ais", "Download AIS and compare every item (interest, dividends, sales, TDS)", "rules:245"],
    ["broker", "Capital-gains statements from your Indian broker(s) and mutual funds"],
    ["interestCert", "Home-loan interest & principal certificate", "act:22(2)(a)(ii)"],
    ["bank", "Interest certificates / statements for all bank accounts"],
    ["proofs", "Proofs for deductions (old regime): insurance, PPF, ELSS, tuition, donations receipts", "act:123"],
  ];
  if (r.rsuVests.length || r.foreignAssets.length || r.foreignIncome.length) items.push(
    ["rsuStatements", "Foreign broker: vest confirmations, sale confirmations, dividend and withholding statements (e.g. 1042-S)"],
    ["ttbr", "SBI TT buying rates for each vest, sale and dividend date (last day of the previous month)", "rules:206"],
    ["form44", "Form No. 44 for foreign tax credit, filed on or before the return", "rules:76(10)"],
    ["fa", "Foreign-asset details: peak and closing values, account numbers, addresses", "act:263(2)(b)(ii)"]);
  for (const p of r.houseProperties) if (p.purchase?.date) items.push(
    [`tds-${p.id}`, `${p.name || "Property"}: Form No. 141 filed and Form No. 132 given to the seller`, "rules:218; rules:215"],
    [`deed-${p.id}`, `${p.name || "Property"}: keep agreement, GST invoices, stamp-duty receipts (your cost when you sell)`, "act:72"]);
  items.push(["verify", "After filing: verify the return (e-verify) and keep the acknowledgement", "act:265"]);
  const done = items.filter(([k]) => r.checklist[k]).length;
  return h("div", {}, head("Checklist", `${done} of ${items.length} done.`),
    card(null, h("ul", { class: "checklist" }, items.map(([k, label, cite]) => h("li", {},
      h("label", {}, h("input", { type: "checkbox", checked: !!r.checklist[k], onchange: (e) => store.update((x) => { x.checklist[k] = e.target.checked; }) }), " ", label), cite ? citeChips(cite) : null)))),
    complianceWarnings().length ? card("Compliance flags", h("ul", { class: "warnings" }, complianceWarnings().map((w) => h("li", {}, w.msg, " ", citeChips(w.cite))))) : null);
}

// ============================================================ Guides & concordance
export function guides() {
  return h("div", {}, head("Guides", "Short explanations for your situation. Every point links to the provision behind it."),
    h("div", { class: "toc-inline" }, TOPICS.map((t) => h("a", { href: `#topic-${t.id}`, class: "btn btn-ghost btn-sm" }, t.title))),
    TOPICS.map((t) => h("section", { class: "card", id: `topic-${t.id}` },
      h("header", {}, h("div", {}, h("h3", {}, t.title), h("p", { class: "sub" }, t.summary))),
      h("div", { class: "card-body" }, h("ul", { class: "points" }, t.points.map(([txt, cite]) => h("li", {}, txt, " ", citeChips(cite))))))));
}

export function concordance() {
  let filter = "";
  const tbody = h("tbody");
  const draw = () => tbody.replaceChildren(...CONCORDANCE.filter((c) => !filter || (c.old + c.new + c.topic).toLowerCase().includes(filter)).map((c) =>
    h("tr", {}, h("td", {}, c.old), h("td", {}, c.new), h("td", {}, c.topic), h("td", {}, citeChips(c.cite)))));
  draw();
  return h("div", {}, head("Old → new section numbers", "The 1961 Act numbers everyone still uses, mapped to the Income-tax Act, 2025 and the Rules, 2026. Each mapping was checked against the new text."),
    h("input", { type: "search", class: "filter", placeholder: "Filter, e.g. 80C or interest", oninput: (e) => { filter = e.target.value.toLowerCase(); draw(); } }),
    h("table", { class: "kv conc" }, h("thead", {}, h("tr", { class: "th" }, h("td", {}, "1961 Act / 1962 Rules"), h("td", {}, "2025 Act / 2026 Rules"), h("td", {}, "Topic"), h("td", {}, ""))), tbody));
}

// ============================================================ Settings
export function settings() {
  const r = R();
  const fin = r.settings.finance || FINANCE_DEFAULTS;
  const setFin = (fn) => store.update((x) => { x.settings.finance = structuredClone(x.settings.finance || FINANCE_DEFAULTS); fn(x.settings.finance); });
  const slabEditor = (key, title) => card(title, h("table", { class: "kv" },
    h("tr", { class: "th" }, h("td", {}, "Up to (₹)"), h("td", {}, "Rate (%)")),
    fin.oldRegimeSlabs[key].map(([upto, rate], i) => h("tr", {},
      h("td", {}, upto === Infinity || upto === null ? "Above" : h("input", { value: upto, onchange: (e) => setFin((f) => { f.oldRegimeSlabs[key][i][0] = Number(e.target.value); }) })),
      h("td", {}, h("input", { value: rate * 100, onchange: (e) => setFin((f) => { f.oldRegimeSlabs[key][i][1] = Number(e.target.value) / 100; }) }))))));
  const ciiAll = { ...CII_DEFAULTS, ...(r.settings.cii || {}) };
  return h("div", {}, head("Settings", "Rates that are not in your books, and your data."),
    callout("ok", h("strong", {}, "Checked against the Finance Act, 2026. "), "Section 4 of the Act charges tax at rates set by the annual Finance Act. The defaults below are exactly the tax year 2026-27 rates in the Finance Act, 2026: old-regime slabs (First Schedule Part I-B Para A), surcharge (Para F; s.3(4)(b) Sl. 10 for the new regime, capped at 25%, and 15% on dividends and ss.196–198 gains) and cess at 4% (s.3(15)). Change them only for a later year's Finance Act. New-regime slabs come from s.202 itself.", citeChips("act:4; finance:First Schedule Part I-B Para A; finance:3(15)")),
    r.settings.finance ? callout("ok", "You have edited these rates.") : callout("info", "Using default rates (not yet confirmed by you).", h("button", { class: "btn btn-secondary btn-sm", onclick: () => store.update((x) => { x.settings.finance = structuredClone(FINANCE_DEFAULTS); }) }, "I've checked them – mark as confirmed")),
    h("div", { class: "cards-3" }, slabEditor("normal", "Old regime – below 60"), slabEditor("senior", "Old regime – 60 to 79"), slabEditor("superSenior", "Old regime – 80+")),
    card("Surcharge & cess", h("div", {},
      h("table", { class: "kv" }, h("tr", { class: "th" }, h("td", {}, "Total income above (₹)"), h("td", {}, "Surcharge (%)")),
        fin.surcharge.map(([thr, rate], i) => h("tr", {}, h("td", {}, h("input", { value: thr, onchange: (e) => setFin((f) => { f.surcharge[i][0] = Number(e.target.value); }) })),
          h("td", {}, h("input", { value: rate * 100, onchange: (e) => setFin((f) => { f.surcharge[i][1] = Number(e.target.value) / 100; }) }))))),
      grid(
        h("div", { class: "field" }, h("label", {}, "Max surcharge – new regime (%)"), h("input", { value: fin.surchargeCapNewRegime * 100, onchange: (e) => setFin((f) => { f.surchargeCapNewRegime = Number(e.target.value) / 100; }) })),
        h("div", { class: "field" }, h("label", {}, "Max surcharge on dividends & ss.196-198 gains (%)"), h("input", { value: fin.surchargeCapSpecialIncome * 100, onchange: (e) => setFin((f) => { f.surchargeCapSpecialIncome = Number(e.target.value) / 100; }) })),
        h("div", { class: "field" }, h("label", {}, "Health & Education Cess (%)"), h("input", { value: fin.cess * 100, onchange: (e) => setFin((f) => { f.cess = Number(e.target.value) / 100; }) }))),
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => store.update((x) => { x.settings.finance = null; }) }, "Reset to defaults"))),
    card("Cost Inflation Index", h("div", {},
      h("p", { class: "muted" }, "Notified by the Central Government each year (s.72(8)(a)); used only for the s.197(3) comparison on land/buildings bought before 23-7-2024. Fill in the current year once notified."),
      h("div", { class: "cii" }, Object.entries(ciiAll).map(([ty, v]) => h("label", {}, ty, h("input", { value: v ?? "", placeholder: "—", onchange: (e) => store.update((x) => { x.settings.cii = { ...(x.settings.cii || {}), [ty]: e.target.value ? Number(e.target.value) : null }; }) }))))),
      { cite: "act:72(8)(a)" }),
    card("Interpretation choices", grid(
      field({ path: "settings.rebateMode", label: "Rebate against tax on ss.196/197 gains", type: "select", options: [["act", "As the Act reads (allowed; only s.198 tax excluded, s.198(7))"], ["conservative", "Conservative (no rebate on any special-rate gains)"]], help: "The return utility has in the past refused the rebate on special-rate gains. Choose conservative if unsure.", cite: "act:156; act:198(7)" }))),
    card("All income details in one Excel file", sheetTools(SHEET_KEYS, { note: "RSU vests, house property, capital gains, interest & other income, foreign income and foreign assets: one sheet each. Import only changes the sheets the file contains." })),
    card("Your data", h("div", { class: "row wrap" },
      h("button", { class: "btn btn-secondary", onclick: () => download(`itr-companion-${store.year}.json`, JSON.stringify(R(), null, 2)) }, "Export this return (JSON)"),
      h("label", { class: "btn btn-secondary" }, "Import a return…", h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: (e) => e.target.files[0]?.text().then((t) => { try { store.replace(JSON.parse(t)); toast("Imported"); } catch { toast("Not a valid file"); } }) })),
      h("button", { class: "btn btn-danger", onclick: (e) => { if (e.target.dataset.armed) { store.reset(); toast("Cleared"); } else { e.target.dataset.armed = "1"; e.target.textContent = "Click again to erase everything for this year"; } } }, "Clear this year's data")),
      { sub: "Stored only in this browser (localStorage). Clearing browser data erases it – export a backup." }));
}
