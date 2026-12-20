// App state: people → one return per tax year each, kept in this browser's localStorage only.
import { TAX_YEAR } from "./engine/rates.js";
import { diffReturn, appendHistory } from "./audit.js";
import { fillForeign } from "./foreign.js";

const KEY = "itr-companion:v1";
const listeners = new Set();

export const uid = () => Math.random().toString(36).slice(2, 10);

export function blankReturn(taxYear = TAX_YEAR) {
  return {
    version: 1,
    profile: { name: "", pan: "", dob: "", residency: "ROR", employerType: "private", disability: "none", taxYear, city: "" },
    salary: { employers: [], rent: { monthlyRent: 0, months: 12, metro: false, ownsHouseThere: false } },
    rsuVests: [],
    houseProperties: [],
    capitalGains: { transactions: [], broughtForward: { stcl: 0, ltcl: 0, hpLoss: 0 } },
    otherSources: {},
    foreignIncome: [],
    foreignAssets: [],
    deductions: { s123: {}, s126: {}, s133: {} },
    taxesPaid: { tdsOther: 0, tcs: 0, advance: [], selfAssessment: [], relief157: 0 },
    filing: { plannedDate: "", regime: "auto" },
    checklist: {},
    documents: {}, priorYear: {},          // document id -> "have" | "na"
    situations: {},         // answers that decide which documents and pages apply
    bookmarks: [],
    settings: { finance: null, cii: {} },
  };
}

// v2: several people (e.g. colleagues you help), each with one return per tax year.
const KEY2 = "itr-companion:v2";
const HISTORY = "itr-companion:history:v1:"; // + person id + ":" + tax year
const blankPerson = (name, ty = TAX_YEAR) => ({ id: uid(), name, active: ty, returns: { [ty]: blankReturn(ty) } });
const disk = { // storage can be missing (tests) or blocked (browser settings)
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { localStorage.setItem(k, v); },
  remove(k) { try { localStorage.removeItem(k); } catch { /* nothing stored */ } },
};

let raw = null; // what this tab last read from or wrote to storage
function parseState(text) {
  let s = null;
  try { s = JSON.parse(text); } catch { /* not readable */ }
  const ids = Object.keys(s?.people || {});
  if (!ids.length) return null;
  if (!s.people[s.current]) s.current = ids[0];
  for (const p of Object.values(s.people)) if (!p.returns?.[p.active]) { p.returns = p.returns || {}; p.active = Object.keys(p.returns)[0] || TAX_YEAR; p.returns[p.active] = p.returns[p.active] || blankReturn(p.active); }
  return s;
}
function load() {
  const raw2 = disk.get(KEY2);
  if (raw2) {
    const s = parseState(raw2);
    if (s) { raw = raw2; return s; }
    // Never overwrite data we could not read: keep it under its own name before starting fresh.
    try { disk.set(`${KEY2}:unreadable-${Date.now()}`, raw2); } catch { /* storage full */ }
  }
  try {
    const s1 = JSON.parse(disk.get(KEY)); // migrate the single-person v1 store
    if (s1?.returns) {
      const first = s1.returns[s1.active] || Object.values(s1.returns)[0];
      const p = { id: uid(), name: first?.profile?.name || "Me", active: s1.active, returns: s1.returns };
      return { current: p.id, people: { [p.id]: p } };
    }
  } catch { /* no v1 data */ }
  const p = blankPerson("Me");
  return { current: p.id, people: { [p.id]: p } };
}

let state = load();
let version = 0; // bumped on every change; lets views cache derived figures for one render
let saveError = "";
const P = () => state.people[state.current];

// Two tabs share one storage. Before every change, take in what another tab has saved since, so neither overwrites the
// other. Each tab keeps its own choice of person and year. Returns false if the open return no longer exists.
function sync() {
  const id = state.current, year = P().active;
  const now = disk.get(KEY2);
  if (now !== null && now !== raw) {
    const s = parseState(now);
    if (s) {
      raw = now; state = s;
      if (s.people[id]) { s.current = id; if (s.people[id].returns[year]) s.people[id].active = year; }
    }
  }
  return state.current === id && P().active === year;
}
function changed() { version++; for (const fn of listeners) fn(); }
function persist() {
  const text = JSON.stringify(state);
  if (text !== raw) {
    try { disk.set(KEY2, text); raw = text; saveError = ""; }
    catch (e) { saveError = `Your last change could not be saved in this browser (${e?.name === "QuotaExceededError" ? "its storage is full" : "storage is blocked"}). Export a backup from Settings now.`; }
  }
  changed();
}

// ---- change history: one append-only list per person and year, kept apart from the return
const historyKey = (id = state.current, year = P().active) => `${HISTORY}${id}:${year}`;
const readHistory = (key) => { try { return JSON.parse(disk.get(key)) || []; } catch { return []; } };
function record(source, before, after, key) {
  const changes = diffReturn(before, after);
  if (!changes.length) return;
  try { disk.set(key, JSON.stringify(appendHistory(readHistory(key), source, changes))); }
  catch { saveError = "The change history is full and could not record your last change. Export it from Settings."; }
}
// Every change to a return goes through here.
function edit(source, fn, year = P().active) {
  if (!sync()) { changed(); return false; }
  const p = P(), before = p.returns[year] ? structuredClone(p.returns[year]) : null;
  fn(p);
  saveError = "";
  record(source, before, p.returns[year], historyKey(p.id, year));
  const historyError = saveError;
  persist();
  if (historyError && !saveError) saveError = historyError;
  return true;
}

export const store = {
  get all() { return state; },
  get person() { return P(); },
  get people() { return Object.values(state.people); },
  get ret() { return P().returns[P().active]; },
  get year() { return P().active; },
  get version() { return version; },
  get saveError() { return saveError; },
  get history() { return readHistory(historyKey()); },
  // source: what made the change, for the history ("Edited by hand", or the name of the imported file)
  // SBI rates and the cost of sold vest shares are filled in along with every change (foreign.js)
  update(fn, source = "Edited by hand") { return edit(source, (p) => { const out = fn(p.returns[p.active]); fillForeign(p.returns[p.active]); return out; }); },
  refresh() { changed(); }, // draw the page again; nothing is changed
  setYear(ty) {
    sync();
    if (!P().returns[ty]) P().returns[ty] = blankReturn(ty);
    P().active = ty;
    persist();
  },
  replace(ret, source = "Replaced") {
    const merged = deepMerge(blankReturn(ret?.profile?.taxYear || P().active), ret || {});
    const ty = merged.profile.taxYear;
    return edit(source, (p) => { p.returns[ty] = merged; p.active = ty; }, ty);
  },
  reset() { return edit("Cleared this year's data", (p) => { p.returns[p.active] = blankReturn(p.active); }); },
  addPerson(name) { sync(); const p = blankPerson(name || `Person ${this.people.length + 1}`); state.people[p.id] = p; state.current = p.id; persist(); return p; },
  switchPerson(id) { sync(); if (state.people[id]) { state.current = id; persist(); } },
  renamePerson(name) { if (!sync()) { changed(); return; } P().name = name || P().name; persist(); },
  removePerson(id) {
    sync();
    if (Object.keys(state.people).length < 2 || !state.people[id]) return false;
    for (const ty of Object.keys(state.people[id].returns)) disk.remove(historyKey(id, ty));
    delete state.people[id];
    if (!state.people[state.current]) state.current = Object.keys(state.people)[0];
    persist();
    return true;
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

// another tab saved something: show it here too
if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("storage", (e) => { if (e.key === KEY2) { sync(); changed(); } });

function deepMerge(a, b) {
  if (Array.isArray(b)) return b;
  if (b && typeof b === "object") {
    const out = { ...a };
    for (const k of Object.keys(b)) out[k] = a && typeof a[k] === "object" && !Array.isArray(a[k]) ? deepMerge(a[k], b[k]) : b[k];
    return out;
  }
  return b;
}

// get/set by dotted path, e.g. "salary.rent.monthlyRent" or "houseProperties.2.interest"
export function getPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
export function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (o[keys[i]] == null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[keys[i]];
  }
  o[keys.at(-1)] = value;
}
