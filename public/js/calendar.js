// Where a tax year stands today: running, ready to file, late, closed or filed. Everything on screen that depends on
// the date comes from here. Pure functions on "YYYY-MM-DD" strings, except today() and previewDate().
import { ACT } from "./engine/rates.js";
import { dueDate, taxYearBounds } from "./engine/compute.js";

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || "") && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

// http://127.0.0.1:4317/?today=2027-04-10 shows the app as it will look on that day. A banner says so on every page.
export function previewDate() {
  if (typeof location === "undefined") return "";
  const d = new URLSearchParams(location.search).get("today");
  return isDate(d) ? d : "";
}
// The date on this computer's clock, not UTC: in India the two differ until 5:30 in the morning.
export const today = () => previewDate() || iso(new Date());

export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function addDays(s, n) { const d = new Date(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const dayMonth = (s) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1]}`;
export const shortDate = (s) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1].slice(0, 3)}`;
export const dayMonthYear = (s) => `${dayMonth(s)} ${s.slice(0, 4)}`;
export const daysLeft = (n) => (n === 0 ? "last day today" : n === 1 ? "1 day left" : `${n} days left`);
export const yearLabel = (startYear) => `${startYear}-${pad((startYear + 1) % 100)}`;
export const runningYear = (now = today()) => yearLabel(Number(now.slice(0, 4)) - (now.slice(5) < "04-01" ? 1 : 0));

// stage: "before" the year starts · "during" it · "prep" (over, employer's Form 130 not due yet) · "file" (up to the due
// date) · "late" (a belated return is still possible) · "closed" · "filed"
export function yearStatus(taxYear, now = today(), filing = {}) {
  const { startYear } = taxYearBounds(taxYear), next = startYear + 1;
  const start = `${startYear}-04-01`, end = `${next}-03-31`, form130 = `${next}-06-15`, due = dueDate(taxYear);
  const lastDay = addDays(`${next}-${pad(4 + ACT.filing.belatedMonths.months - 1)}-01`, 30); // nine months from the year's end: 31 December
  const filedOn = isDate(filing?.filedOn) ? filing.filedOn : "";
  const stage = filedOn ? "filed" : now < start ? "before" : now <= end ? "during" : now <= form130 ? "prep" : now <= due ? "file" : now <= lastDay ? "late" : "closed";
  const monthsDone = now < start ? 0 : now > end ? 12 : (Number(now.slice(0, 4)) - startYear) * 12 + Number(now.slice(5, 7)) - 4;
  return { taxYear, now, stage, start, end, form130, due, lastDay, filedOn, monthsDone,
    early: stage === "before" || stage === "during" || stage === "prep", late: stage === "late",
    verifiedOn: isDate(filing?.verifiedOn) ? filing.verifiedOn : "" };
}

// The return as it would be filed from today. The engine works out interest, the late fee and whether the old regime is
// open from the filing date. Nobody can file in the past, so once the due date (or the planned date) has gone by, today
// is used. A filed return keeps the day it was filed.
export function forFiling(ret, now = today()) {
  const f = ret.filing || {}, ty = ret.profile?.taxYear;
  let date = isDate(f.filedOn) ? f.filedOn : f.plannedDate || dueDate(ty);
  if (!isDate(f.filedOn) && date < now) date = now;
  return date === (f.plannedDate || dueDate(ty)) ? ret : { ...ret, filing: { ...f, plannedDate: date } };
}

// The next dates that matter for this return, soonest first. `instalments` is advanceRows(): empty when none is due.
export function deadlines(st, { instalments = [], oldRegime = false } = {}) {
  const out = [], add = (date, title, note) => { if (date >= st.now) out.push({ date, title, note }); };
  if (st.stage === "filed") return out;
  for (const i of instalments) if (i.due > 0) add(i.date, `Advance tax, ${i.name}`, i.text);
  if (st.stage === "before" || st.stage === "during") add(st.end, `Tax year ${st.taxYear} ends`, oldRegime ? "Last day for payments that lower this year's tax." : "Last day for tax-saving payments. They count only in the old regime.");
  if (st.early) add(st.form130, "Form 130 from your employer", "Your salary and the tax taken from it. It was called Form 16.");
  add(st.due, "File your return", "Later means a fee of up to ₹5,000 and only the new regime.");
  if (st.stage === "late") add(st.lastDay, "Last day for a late return", `For tax year ${st.taxYear}.`);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
