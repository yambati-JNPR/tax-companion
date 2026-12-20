// Small DOM helpers and form controls bound to the store.
import { store, getPath, setPath, uid } from "./store.js";
import { compareRegimes, regimeInUse } from "./engine/compute.js";
import { parseAmount } from "./engine/money.js";
import { forFiling, today } from "./calendar.js";

// ---------- regime context, cached for one render (store.version changes on every edit)
let ctx = { v: -1 };
function regimeCtx() {
  if (ctx.v !== store.version || ctx.ret !== store.ret) {
    let c = null;
    try { c = compareRegimes(forFiling(store.ret)); } catch { /* bad input: no figures */ }
    ctx = { v: store.version, ret: store.ret, c, savings: new Map() };
  }
  return ctx;
}
// The regime the return is computed in: the one chosen on "About the person", or the cheaper one.
export function effectiveRegime() {
  const c = regimeCtx().c;
  return c ? regimeInUse(store.ret, c) : "new";
}
export function regimeTotals() { return regimeCtx().c; }
// Tax saved by the amount at `path`: the full computation re-run with that field at 0, in both regimes.
export function savingFor(path) {
  const k = regimeCtx();
  if (!k.c) return null;
  if (!k.savings.has(path)) {
    const x = structuredClone(store.ret);
    setPath(x, path, 0);
    let s = null;
    try {
      const w = compareRegimes(forFiling(x));
      s = { old: Math.round(w.old.summary.netTax - k.c.old.summary.netTax), new: Math.round(w.new.summary.netTax - k.c.new.summary.netTax) };
    } catch { /* leave null */ }
    k.savings.set(path, s);
  }
  return k.savings.get(path);
}
function savesLine(path, val, lim) {
  if (!(Number(val) > 0)) return null;
  const s = savingFor(path);
  if (!s) return null;
  const eff = effectiveRegime(), other = eff === "new" ? "old" : "new";
  if (s[eff] > 0) return h("div", { class: "saves" }, `Saves ${inr(s[eff])} in tax`, s[other] > 0 && s[other] !== s[eff] ? h("span", { class: "muted" }, ` (${inr(s[other])} in the ${other} regime)`) : null);
  if (s[other] > 0) return h("div", { class: "saves off" }, `No saving in the ${eff} regime you're on. In the ${other} regime it would save ${inr(s[other])}.`);
  if (path.endsWith(".employerNps") && !getPath(store.ret, path.replace(/employerNps$/, "npsInPay"))) return h("div", { class: "saves off" },
    s[eff] < 0 ? `Adds ${inr(-s[eff])} in tax: it is added to your pay, and more than the limit (or basic pay is missing) can't be deducted.` : "Added to your pay and then deducted, so it changes no tax.");
  return h("div", { class: "saves off" }, lim?.shared ? "No extra saving: the shared limit is already full." : lim?.cap && Number(val) > lim.cap ? "No extra saving above the limit." : "No tax saving from this amount: there is no tax left for it to reduce.");
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// small inline icons (stroke = currentColor), for buttons and cards
const ICONS = {
  upload: '<path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  file: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  vault: '<path d="M4 7a2 2 0 0 1 2-2h3.5l2 2.5H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  side: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M10 5v14"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 4v2.5M12 17.5V20M4 12h2.5M17.5 12H20M6.3 6.3l1.8 1.8M15.9 15.9l1.8 1.8M6.3 17.7l1.8-1.8M15.9 8.1l1.8-1.8"/>',
  people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.900 1.800 5.500 5M16 5.800a3 3 0 0 1 0 5.600M17.500 14.300c1.800.700 2.800 2.300 3.100 4.700"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.2"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};
export const icon = (name, size = 20) => h("span", { class: "icon", "aria-hidden": "true", html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>` });
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Indian digit grouping: 12,34,56,789
export function inr(v, { sign = false, paise = false } = {}) {
  const x = Number(v) || 0;
  const neg = x < 0;
  const abs = Math.abs(paise ? x : Math.round(x));
  const [int, dec] = (paise ? abs.toFixed(2) : String(abs)).split(".");
  const last3 = int.slice(-3), rest = int.slice(0, -3);
  const grouped = (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," : "") + last3;
  return `${neg ? "−" : sign && x > 0 ? "+" : ""}₹${grouped}${dec ? "." + dec : ""}`;
}
export function lakh(v) {
  const x = Number(v) || 0;
  if (Math.abs(x) >= 1e7) return `₹${(x / 1e7).toFixed(2)} Cr`;
  if (Math.abs(x) >= 1e5) return `₹${(x / 1e5).toFixed(2)} L`;
  return inr(x);
}

// ---------- citations ----------
// "act:22(1)(b),(c); rules:279" -> [{book:'act', ref:'22(1)(b),(c)', target:'22'}, ...]
export function parseCite(cite) {
  if (!cite) return [];
  const out = [];
  for (const part of cite.split(";").map((s) => s.trim()).filter(Boolean)) {
    const m = /^(act|rules|rules1962|finance|notified):\s*(.*)$/.exec(part);
    if (!m) continue;
    const book = m[1] === "rules" ? "rules2026" : m[1];
    for (const ref of m[2].split(/,\s(?=\d|Schedule)/)) {
      const sch = /^Schedule\s+([IVXL]+)/.exec(ref);
      const sec = /^(\d+[A-Z]*)/.exec(ref);
      out.push({ book, ref: ref.trim(), target: sch ? `SCH-${sch[1]}` : sec ? sec[1] : null });
    }
  }
  return out;
}
export function citeLabel(c) {
  if (c.book === "finance") return "Finance Act";
  if (c.book === "notified") return "Notified";
  if (c.target?.startsWith("SCH-")) return c.ref.replace("Schedule", "Sch.");
  return (c.book === "act" ? "s." : c.book === "rules1962" ? "r.(1962) " : "r.") + c.ref;
}
// Finance Act, 2026 (Act 9 of 2026): PDF page = Gazette page
const FA_PAGES = [[/cess|3\(15\)/i, 29], [/3\(4\)/i, 13], [/Para(graph)? F|surcharge|Part I\b/i, 86], [/./, 84]];
const faPage = (ref) => FA_PAGES.find(([re]) => re.test(ref))[1];
export function citeChips(cite) {
  return parseCite(cite).map((c) =>
    c.book === "finance"
      ? h("a", { class: "chip", href: `/pdf/finance.pdf#page=${faPage(c.ref)}`, target: "_blank", rel: "noopener", title: `Finance Act, 2026 – ${c.ref} (opens the PDF page)` }, `FA 2026 ${c.ref.replace(/^First Schedule/, "Sch. I").replace(/Part /, "Pt ").replace(/Paragraph |Para /, "¶")}`)
      : c.book === "notified"
      ? h("span", { class: "chip chip-warn", title: "Value notified by the Government – not in your books. Verify in Settings." }, citeLabel(c))
      : h("a", { class: "chip", href: `#/law/${c.book}/${encodeURIComponent(c.target)}`, "data-peek": `${c.book}|${c.target}`, title: "Open the provision" }, citeLabel(c)));
}

// ---------- form controls ----------
// An amount that can't be read is not saved as 0: the box turns red, says so, and the return keeps the old figure.
// What was typed and why it wasn't saved stay on show until it is corrected or the person leaves the page.
const refused = new Map(); // path → { typed, message }
export const forgetRefused = () => refused.clear();
function refuse(input, message, path) {
  if (path) refused.set(path, { typed: input.type === "date" ? null : input.value, message });
  const wrap = input.closest(".field") || input.parentElement;
  wrap.classList.add("need");
  input.setAttribute("aria-invalid", "true");
  wrap.querySelector(".bad-amount")?.remove();
  wrap.append(h("div", { class: "req-msg bad-amount", role: "alert" }, message));
}
// A date box reports a "change" after every digit of the year: typing 1992 goes through 0001, 0019 and 0199. Saving any of
// those redraws the box and throws away what was typed. So a typed date is saved when the person leaves the box or
// presses Enter; a date picked from the calendar is saved at once.
const FIRST_YEAR = "1900";
export const yearError = (v) => (v && v < FIRST_YEAR ? "Check the year: type all four digits, e.g. 1992." : "");
export const dobError = (v) => yearError(v) || (v > today() ? "This date is in the future." : "");
function dateInput({ id, path, value, min }) {
  let typing = false;
  const save = (t) => {
    const leaving = document.activeElement !== t; // false when only the window lost focus: the person may still be typing
    const problem = t.validity.badInput ? "Not saved: the date isn't complete." : yearError(t.value) && `Not saved. ${yearError(t.value)}`;
    if (problem) { if (leaving || !typing) { typing = false; delete t.dataset.typing; refuse(t, problem, path); } return; }
    typing = false; delete t.dataset.typing; refused.delete(path);
    if (t.value !== (value ?? "")) store.update((r) => setPath(r, path, t.value));
    else { const wrap = t.closest(".field"); wrap?.querySelector(".bad-amount")?.remove(); if (wrap && !wrap.querySelector(".req-msg")) { wrap.classList.remove("need"); t.removeAttribute("aria-invalid"); } }
  };
  return h("input", { id, type: "date", value: value ?? "", min, max: "9999-12-31", // four-digit years only
    onkeydown: (e) => { if (e.key === "Enter") { typing = false; save(e.target); } else if (e.key !== "Tab" && e.key !== "Shift") { typing = true; e.target.dataset.typing = "1"; } },
    onpointerdown: (e) => { if (!e.target.validity.badInput && e.target.value === (value ?? "")) { typing = false; delete e.target.dataset.typing; } }, onchange: (e) => { if (!typing) save(e.target); }, onblur: (e) => save(e.target) });
}
function onChange(path, cast) {
  return (e) => {
    const t = e.target;
    let v = t.type === "checkbox" ? t.checked : t.value;
    if (cast === "money" || cast === "number") {
      const x = parseAmount(v);
      if (x === null) { refuse(t, `Not saved: "${v}" is not a number. Type digits only, e.g. 1200000 or 12,00,000.`, path); return; }
      const no = impossible(path, x);
      if (no) { refuse(t, `Not saved. ${no}`, path); return; }
      v = x;
    }
    refused.delete(path);
    store.update((r) => setPath(r, path, v));
  };
}
// Numbers that can't be right whatever the case. They are refused; one that is already saved is pointed out.
const RANGES = [[/^salary\.rent\.months$/, 1, 12, "Enter the months in this tax year, 1 to 12."], [/\.share$/, 1, 100, "Enter your share as a percentage, 1 to 100."],
  [/\.preConstructionYearIndex$/, 1, 5, "Enter 1 to 5."], [/\.dtaaRate$/, 0, 100, "Enter a percentage, 0 to 100."], [/PremiumYears$/, 1, 30, "Enter the years the premium covers, 1 or more."]];
export function impossible(path, v) {
  if (v == null || v === "") return "";
  const r = RANGES.find(([re]) => re.test(path));
  if (r && Number(v) !== 0) return Number(v) < r[1] || Number(v) > r[2] ? r[3] : "";
  return Number(v) < 0 ? "An amount here can't be negative." : "";
}
// Dates that don't fit the tax year or each other. They are saved, with a note beside them.
export function dateNote(path, v, ret = store.ret) {
  if (!v) return "";
  if (yearError(v)) return yearError(v);
  const y = Number(String(ret.profile?.taxYear || store.year).slice(0, 4)), from = `${y}-04-01`, to = `${y + 1}-03-31`, inYear = v >= from && v <= to;
  if (/^taxesPaid\.advance\./.test(path)) return inYear ? "" : `Advance tax for this year is paid from 1 April ${y} to 31 March ${y + 1}.${v > to ? " Enter a later payment under self-assessment tax." : ""}`;
  if (/^taxesPaid\.selfAssessment\./.test(path)) return v > to ? "" : `Tax paid before 1 April ${y + 1} is advance tax. Enter it there.`;
  if (/^(rsuVests|foreignIncome)\.\d+\.date$|^otherSources\.dividendsDate$/.test(path)) return inYear ? "" : `This is outside the tax year (1 April ${y} to 31 March ${y + 1}).`;
  if (path === "filing.plannedDate") return v > to ? "" : `A return for this year can be filed only from 1 April ${y + 1}.`;
  const sale = /^(capitalGains\.transactions\.\d+)\.(acquired|sold)$/.exec(path);
  if (sale) { const t = getPath(ret, sale[1]); return t?.acquired && t.sold && t.acquired > t.sold ? "The sale date is before the purchase date. Check both." : ""; }
  return "";
}

// ---------- limits ----------
// `limit` on a money field: a number, or { cap, tag, shared }.
//   cap    – the most the law allows for this one field (0/null = no number to compare against)
//   tag    – text for the badge instead of "Max ₹…" (e.g. "Part of ₹1.5 L limit")
//   shared – the cap is shared with other fields, so the card's capMeter shows the total; no per-field warning
const normLimit = (l) => (l == null || l === false ? null : typeof l === "number" ? { cap: l } : l);
function limitTag(l) {
  return h("span", { class: "limit-tag", title: "Highest amount the law allows" }, l.tag || `Max ${inr(l.cap)}`);
}
function limitNote(l, val) {
  if (!l.cap || l.shared || !(Number(val) > l.cap)) return null;
  return h("div", { class: "limit-over" }, `${inr(Number(val) - l.cap)} above the limit: only ${inr(l.cap)} counts. Keep the full figure if that is what you paid; the tool applies the cap.`);
}

// One bar for a limit several fields share, e.g. the ₹1.5 lakh s.123 basket.
export function capMeter({ label, used, cap, cite, note }) {
  used = Math.max(0, Number(used) || 0);
  const pct = cap ? Math.min(100, (used / cap) * 100) : 0;
  const over = used > cap, left = cap - used;
  const status = over ? `${inr(used - cap)} above the limit: only ${inr(cap)} counts`
    : left === 0 ? "Limit fully used" : `${inr(left)} more can be claimed`;
  return h("div", { class: `cap-meter${over ? " over" : left === 0 ? " full" : ""}` },
    h("div", { class: "cap-head" },
      h("strong", {}, label), cite ? h("span", { class: "chips" }, citeChips(cite)) : null,
      h("span", { class: "cap-figs" }, `${inr(used)} of ${inr(cap)}`)),
    h("div", { class: "cap-bar", role: "meter", "aria-valuemin": 0, "aria-valuemax": cap, "aria-valuenow": Math.min(used, cap), "aria-label": label },
      h("span", { style: `width:${pct}%` })),
    h("div", { class: "cap-status" }, status, note ? h("span", { class: "muted" }, ` · ${note}`) : null));
}

// oldOnly: counts only in the old regime (badge; faded when the return uses the new regime).
// saves: show the tax this amount saves, from a full re-computation.
export const isBlank = (v, type) => v == null || v === "" || ((type === "money" || type === "number") && !Number(v));
export const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
// required: true, or a function (value) => error text | "" for a custom check (e.g. the PAN format)
export function field({ path, label, type = "money", help, cite, options, placeholder, min, step, readonly, base, limit, oldOnly, saves, required }) {
  const lim = type === "money" ? normLimit(limit) : null;
  const root = base || store.ret;
  const val = getPath(root, path), no = base ? null : refused.get(path);
  const id = "f-" + path.replace(/\./g, "-");
  let input;
  if (type === "select") {
    input = h("select", { id, onchange: onChange(path) },
      options.map(([v, l]) => h("option", { value: v, selected: String(val ?? "") === String(v) }, l)));
  } else if (type === "bool") {
    input = h("input", { id, type: "checkbox", checked: !!val, onchange: onChange(path) });
  } else if (type === "date") {
    input = dateInput({ id, path, value: val, min });
  } else if (type === "textarea") {
    input = h("textarea", { id, rows: 3, onchange: onChange(path), placeholder }, val ?? "");
  } else {
    const isNum = type === "money" || type === "number";
    input = h("input", {
      id, type: isNum ? "text" : type, inputmode: isNum ? "decimal" : null,
      value: no?.typed ?? (isNum ? (val ? String(val) : "") : val ?? ""), placeholder: placeholder ?? (type === "money" ? "0" : ""),
      onchange: onChange(path, type), readonly, min, step,
    });
  }
  const off = oldOnly && effectiveRegime() === "new";
  const missing = required && isBlank(val, type);
  const bad = (!missing && typeof required === "function" ? required(val) : "") || (type === "date" ? dateNote(path, val) : type === "money" || type === "number" ? impossible(path, val) : "");
  if (required) input.setAttribute("aria-required", "true");
  if (missing || bad) input.setAttribute("aria-invalid", "true");
  const wrap = h("div", { class: `field field-${type}${oldOnly ? " old-only" : ""}${off ? " regime-off" : ""}${missing || bad || no ? " need" : ""}` },
    h("label", { for: id }, label, required ? h("span", { class: "req", title: "Required" }, " *") : null,
      oldOnly ? h("span", { class: "regime-tag", title: off ? "Your return uses the new regime, so this does not change your tax now" : "Counts only in the old regime" }, "Old regime only") : null,
      lim && (lim.cap || lim.tag) ? limitTag(lim) : null, cite ? h("span", { class: "chips" }, citeChips(cite)) : null),
    type === "money" ? h("div", { class: "money" }, h("span", { class: "rupee" }, "₹"), input,
      val ? h("span", { class: "money-hint" }, inr(val)) : null) : input,
    lim ? limitNote(lim, val) : null,
    saves && type === "money" && !base ? savesLine(path, val, lim) : null,
    help ? h("div", { class: "help" }, help) : null,
    missing ? h("div", { class: "req-msg" }, "Required") : bad ? h("div", { class: "req-msg" }, bad) : null,
    no ? h("div", { class: "req-msg bad-amount", role: "alert" }, no.message) : null);
  return wrap;
}

// A small status label: kind is "ok", "warn" or "quiet".
export const chip = (kind, text) => h("span", { class: `tagline ${kind}` }, kind === "ok" ? icon("check", 13) : kind === "warn" ? icon("clock", 13) : null, text);
// A plain-English explanation behind a "?".
export const tip = (term, text, right = false) => h("span", { class: `tip${right ? " right" : ""}` }, h("button", { type: "button", "aria-label": `What is ${term}?` }, "?"), h("span", { role: "tooltip" }, h("b", {}, term), ` ${text}`));
// A section that opens in place. It stays open while the page redraws after an edit; its content is built only when open.
const openFolds = new Set(), seenFolds = new Set();
export function fold({ id, title, sub, value, label, body, startOpen = false }) {
  if (startOpen && !seenFolds.has(id)) openFolds.add(id);
  seenFolds.add(id);
  const open = openFolds.has(id);
  const toggle = (e) => { e.preventDefault(); open ? openFolds.delete(id) : openFolds.add(id); store.refresh(); };
  return h("details", { class: "fold", open },
    h("summary", { id: `fold-${id}`, onclick: (e) => { if (!e.target.closest(".tip")) toggle(e); else e.preventDefault(); } },
      h("span", { class: "fold-main" }, h("span", { class: "fold-title" }, title, label), sub ? h("span", { class: "fold-sub" }, sub) : null),
      value != null ? h("span", { class: "fold-val" }, value) : null, h("span", { class: "fold-chev" }, icon("down", 20))),
    open ? h("div", { class: "fold-body" }, body()) : null);
}

export function grid(...fields) { return h("div", { class: "grid" }, fields); }

export function card(title, body, { cite, actions, sub } = {}) {
  return h("section", { class: "card" },
    title ? h("header", {}, h("div", {}, h("h3", {}, title), sub ? h("p", { class: "sub" }, sub) : null),
      h("div", { class: "card-actions" }, cite ? h("span", { class: "chips" }, citeChips(cite)) : null, actions)) : null,
    h("div", { class: "card-body" }, body));
}

// list editor for arrays of objects at `path`
export function listEditor({ path, title, itemTitle, blank, render, addLabel = "Add", empty }) {
  const items = getPath(store.ret, path) || [];
  const add = () => store.update((r) => {
    const arr = getPath(r, path) || [];
    arr.push({ id: uid(), ...structuredClone(blank) });
    setPath(r, path, arr);
  });
  const blanks = items.filter((it) => isEmptyItem(it, blank)).length;
  return h("div", { class: "list" },
    items.length === 0 && empty ? h("p", { class: "empty" }, empty) : null,
    items.map((it, i) => h("div", { class: "list-item" },
      h("div", { class: "list-head" }, h("strong", {}, itemTitle ? itemTitle(it, i) : `#${i + 1}`), removeButton(path, i, blank)),
      render(`${path}.${i}`, it, i))),
    h("div", { class: "row" },
      h("button", { class: "btn btn-secondary", onclick: add }, "+ " + addLabel),
      blanks > 1 ? h("button", { class: "btn btn-ghost", onclick: () => removeEmpty(path, blank) }, `Remove the ${blanks} empty entries`) : null));
}

// An entry nobody has filled in: every value is still the blank's (or empty / 0).
export function isEmptyItem(it, blank = {}) {
  const flat = (o, pre = "") => Object.entries(o || {}).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${pre}${k}.`) : [[`${pre}${k}`, v]]));
  const b = new Map(flat(blank));
  return flat(it).every(([k, v]) => k === "id" || v == null || v === "" || v === 0 || v === false || (b.has(k) && b.get(k) === v));
}
export function removeEmpty(path, blank) {
  let n = 0;
  store.update((r) => { const arr = getPath(r, path) || []; const keep = arr.filter((it) => !isEmptyItem(it, blank)); n = arr.length - keep.length; setPath(r, path, keep); });
  toast(`Removed ${n} empty entr${n === 1 ? "y" : "ies"}.`);
}
// Remove button for entry i of the list at path. An empty entry goes at once; one with data asks for a second click
// (the button itself changes, no pop-up).
export function removeButton(path, i, blank) {
  const b = h("button", { class: "btn btn-ghost btn-sm", type: "button", "aria-label": "Remove this entry" }, "Remove");
  let timer = 0;
  b.onclick = () => {
    const it = (getPath(store.ret, path) || [])[i];
    if (!it) return;
    if (isEmptyItem(it, blank) || b.dataset.armed) {
      clearTimeout(timer);
      store.update((r) => getPath(r, path).splice(i, 1));
      return;
    }
    b.dataset.armed = "1"; b.textContent = "Click again to remove"; b.classList.add("btn-danger");
    timer = setTimeout(() => { delete b.dataset.armed; b.textContent = "Remove"; b.classList.remove("btn-danger"); }, 4000);
  };
  return b;
}

export function toast(msg) {
  let t = document.getElementById("toast");
  if (!t) { t = h("div", { id: "toast", role: "status" }); document.body.append(t); }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2200);
}

export function callout(kind, ...content) {
  return h("div", { class: `callout callout-${kind}` }, content);
}

export function download(name, text, type = "application/json") {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}
