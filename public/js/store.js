// App state: people → one return per tax year each, kept in this browser's localStorage only.
import { TAX_YEAR } from "./engine/rates.js";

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
    settings: { finance: null, cii: {}, rebateMode: "act" },
  };
}

// v2: several people (e.g. colleagues you help), each with one return per tax year.
const KEY2 = "itr-companion:v2";
const blankPerson = (name, ty = TAX_YEAR) => ({ id: uid(), name, active: ty, returns: { [ty]: blankReturn(ty) } });

function load() {
  try {
    const raw2 = localStorage.getItem(KEY2);
    if (raw2) { const s = JSON.parse(raw2); if (s?.people && s.people[s.current]) return s; }
    const raw1 = localStorage.getItem(KEY); // migrate the single-person v1 store
    if (raw1) {
      const s1 = JSON.parse(raw1);
      if (s1?.returns) {
        const first = s1.returns[s1.active] || Object.values(s1.returns)[0];
        const p = { id: uid(), name: first?.profile?.name || "Me", active: s1.active, returns: s1.returns };
        return { current: p.id, people: { [p.id]: p } };
      }
    }
  } catch { /* corrupted storage: start fresh */ }
  const p = blankPerson("Me");
  return { current: p.id, people: { [p.id]: p } };
}

let state = load();
let version = 0; // bumped on every change; lets views cache derived figures for one render
const P = () => state.people[state.current];

export const store = {
  get all() { return state; },
  get person() { return P(); },
  get people() { return Object.values(state.people); },
  get ret() { return P().returns[P().active]; },
  get year() { return P().active; },
  get version() { return version; },
  update(fn) { fn(P().returns[P().active]); persist(); },
  setYear(ty) {
    if (!P().returns[ty]) P().returns[ty] = blankReturn(ty);
    P().active = ty;
    persist();
  },
  replace(ret) {
    const merged = deepMerge(blankReturn(ret?.profile?.taxYear || P().active), ret || {});
    P().returns[merged.profile.taxYear] = merged;
    P().active = merged.profile.taxYear;
    persist();
  },
  reset() { P().returns[P().active] = blankReturn(P().active); persist(); },
  addPerson(name) { const p = blankPerson(name || `Person ${this.people.length + 1}`, P().active); state.people[p.id] = p; state.current = p.id; persist(); return p; },
  switchPerson(id) { if (state.people[id]) { state.current = id; persist(); } },
  renamePerson(name) { P().name = name || P().name; persist(); },
  removePerson(id) {
    if (Object.keys(state.people).length < 2) return false;
    delete state.people[id];
    if (!state.people[state.current]) state.current = Object.keys(state.people)[0];
    persist();
    return true;
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

function persist() {
  version++;
  localStorage.setItem(KEY2, JSON.stringify(state));
  for (const fn of listeners) fn();
}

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
