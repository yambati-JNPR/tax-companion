import { store } from "./store.js";
import { h, inr, icon, forgetRefused } from "./ui.js";
import * as V from "./views.js";
import { renderLaw, peek } from "./law.js";
import { documentsView } from "./documents.js";
import { adviceView } from "./advice.js";
import { animNum, initTheme, initPalette, enhanceCards, stepFooter, initMobileMenu } from "./interactive.js";
import { regimeInUse } from "./engine/compute.js";
import { SUPPORTED_YEARS, TAX_YEAR } from "./engine/rates.js";
import { guide } from "./guide.js";
import { home, hasFigures } from "./home.js";
import { file } from "./file.js";
import { startRates } from "./rates-sync.js";
import { today, previewDate, yearStatus, dayMonthYear } from "./calendar.js";

// The three places everything starts from, then every single page under "More".
const TABS = [["", "Home", "home"], ["file", "File ITR", "file"], ["documents", "Documents", "vault"]];
const NAV = [
  ["Fill in", [["guide", "Guided setup"], ["profile", "About the person"], ["salary", "Salary and stock awards"], ["property", "House property"], ["cg", "Capital gains"], ["other", "Other and foreign income"], ["deductions", "Deductions"], ["taxes", "Taxes paid"]]],
  ["Check and plan", [["ais", "Form 168 / AIS check"], ["advice", "What to do"], ["computation", "Regimes line by line"], ["advance", "Advance tax"], ["worksheet", "Return worksheet"], ["checklist", "Filing checklist"]]],
  ["Learn", [["guides", "Guides"], ["law", "Law library"], ["concordance", "Old → new sections"]]],
  ["App", [["people", "People"], ["settings", "Settings"]]],
];
const ROUTES = {
  "": home, file, checklist: V.checklist, profile: V.profile, documents: documentsView, salary: V.salary, property: V.property, cg: V.capitalGains,
  other: V.otherIncome, deductions: V.deductions, taxes: V.taxesPaid, computation: V.computation, worksheet: V.worksheet,
  advance: V.advance, guides: V.guides, concordance: V.concordance, settings: V.settings, people: V.people, advice: adviceView,
  start: V.start, ais: V.aisCheck, guide,
};

const main = document.getElementById("main");
const nav = document.getElementById("nav");
const tabs = document.getElementById("tabs");
const bar = document.getElementById("taxbar");
const drawer = document.getElementById("drawer");

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  const parts = path.split("/").map(decodeURIComponent);
  return { route: parts[0] || "", rest: parts.slice(1), query: new URLSearchParams(qs || "") };
}

// Pages the Start answers say aren't needed are left out of the menu (still reachable, and "show" brings them back).
const remember = { get: (k) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } }, set: (k, v) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* not kept */ } } };
let showAllPages = sessionStorage.getItem("itrc-show-all") === "1", moreOpen = remember.get("itr-companion:more"), narrow = remember.get("itr-companion:narrow");
const tabLink = (route, [k, label, ic]) => h("a", { href: `#/${k}`, class: `tab${route === k ? " active" : ""}`, "aria-current": route === k ? "page" : null, title: narrow ? label : null }, icon(ic, 21), h("span", {}, label));
function drawNav(route) {
  const hidden = [], inMore = NAV.some(([, items]) => items.some(([k]) => k === route)), open = moreOpen || inMore;
  document.body.classList.toggle("nav-narrow", narrow);
  const groups = NAV.map(([group, items]) => h("div", { class: "nav-group" }, h("div", { class: "nav-title" }, group),
    items.map(([k, label]) => {
      const off = k !== route && V.pageHidden(k);
      if (off) hidden.push(label);
      if (off && !showAllPages) return null;
      return h("a", { href: `#/${k}`, class: `${route === k ? "active" : ""} ${off ? "nav-off" : ""}`, "aria-current": route === k ? "page" : null }, label);
    }),
    group === "Fill in" && hidden.length ? h("button", { class: "nav-more", onclick: () => { showAllPages = !showAllPages; sessionStorage.setItem("itrc-show-all", showAllPages ? "1" : "0"); drawNav(route); },
      title: hidden.join(", ") }, showAllPages ? "Hide pages you don't need" : `${hidden.length} page${hidden.length > 1 ? "s" : ""} hidden · show`) : null));
  const scroll = nav.scrollTop;
  nav.replaceChildren(
    h("a", { class: "brand", href: "#/" }, h("span", { class: "logo" }, "₹"), h("span", { class: "brand-name" }, "ITR Companion")),
    h("div", { class: "nav-tabs" }, TABS.map((t) => tabLink(route, t)),
      h("button", { class: `tab${inMore ? " active" : ""}`, "aria-expanded": String(open && !narrow), title: narrow ? "More" : null, onclick: () => {
        if (narrow) { narrow = false; remember.set("itr-companion:narrow", false); moreOpen = true; } else moreOpen = !open;
        remember.set("itr-companion:more", moreOpen); drawNav(route); if (!moreOpen && inMore) nav.classList.add("more-shut"); else nav.classList.remove("more-shut");
      } }, icon("more", 21), h("span", {}, "All pages"), h("span", { class: "tab-chev" }, icon("down", 18)))),
    h("div", { class: `nav-all${open ? " open" : ""}` }, groups),
    h("button", { class: "tab nav-fold", "aria-label": narrow ? "Expand menu" : "Collapse menu", onclick: () => { narrow = !narrow; remember.set("itr-companion:narrow", narrow); drawNav(route); } }, icon("side", 21), h("span", {}, "Collapse")));
  nav.scrollTop = scroll;
  tabs.replaceChildren(...TABS.map((t) => tabLink(route, t)), h("button", { class: `tab${inMore ? " active" : ""}`, onclick: () => document.body.classList.toggle("nav-open") }, icon("more", 21), h("span", {}, "More")));
}
function previewBanner() {
  const d = previewDate();
  return d ? h("div", { class: "preview-bar", role: "status" }, h("span", {}, "Preview: this is how the app looks on ", h("b", {}, dayMonthYear(d)), "."), h("a", { href: `${location.pathname}${location.hash}` }, "Back to today")) : null;
}

const YEAR_WORD = { before: "", during: " (in progress)", prep: " (to file)", file: " (to file)", late: " (late)", closed: " (closed)", filed: " (filed)" };
const who = document.getElementById("who");
function drawWho() {
  const sel = h("select", { "aria-label": "Person", onchange: (e) => {
    if (e.target.value === "__manage") { location.hash = "#/people"; drawWho(); return; }
    store.switchPerson(e.target.value);
  } },
    store.people.map((p) => h("option", { value: p.id, selected: p.id === store.person.id }, p.name)),
    h("option", { value: "__manage" }, "＋ Add / manage people…"));
  const yr = h("select", { "aria-label": "Tax year", onchange: (e) => store.setYear(e.target.value) },
    V.yearChoices().map((y) => h("option", { value: y, selected: y === store.year }, `${y}${SUPPORTED_YEARS.includes(y) ? YEAR_WORD[yearStatus(y, today(), store.person.returns[y]?.filing).stage] : " (no rates)"}`)));
  who.replaceChildren(sel, yr);
}

const alertBar = h("div", { class: "save-error", role: "alert", hidden: true });
document.querySelector(".top").after(alertBar);
function drawBar() {
  alertBar.hidden = !store.saveError; alertBar.textContent = store.saveError;
  if (!SUPPORTED_YEARS.includes(store.year)) { bar.replaceChildren(h("span", { class: "muted" }, `No tax rates for ${store.year}`)); return; }
  try {
    const c = V.results();
    const pick = regimeInUse(store.ret, c);
    const s = c[pick].summary;
    bar.replaceChildren(
      h("span", { class: c.better === "new" ? "hl" : "" }, "New ", h("strong", {}, animNum("bar-new", c.new.summary.netTax))),
      h("span", { class: c.better === "old" ? "hl" : "" }, "Old ", h("strong", {}, animNum("bar-old", c.old.summary.netTax))),
      h("span", {}, s.payable >= 0 ? "Payable " : "Refund ", animNum("bar-pay", Math.abs(s.payable), { class: `strong ${s.payable >= 0 ? "neg" : "pos"}` })));
  } catch (e) {
    bar.replaceChildren(h("span", { class: "neg" }, "Computation error – check inputs"));
    console.error(e);
  }
}

// Rates are held per tax year. Without them nothing is computed, rather than computed with another year's rates.
const YEAR_FREE = new Set(["people", "guides", "concordance"]);
const noRates = () => h("div", { class: "page-head" }, h("h1", {}, `No tax rates for ${store.year}`),
  h("p", { class: "sub" }, `This tool has the rates for ${SUPPORTED_YEARS.join(", ")} only. Your data for ${store.year} is kept, but no tax is worked out: that year's Act and Finance Act have to be added to public/js/engine/rates.js first.`),
  h("button", { class: "btn btn-primary", onclick: () => store.setYear(TAX_YEAR) }, `Go to ${TAX_YEAR}`));

let rendering = false, again = false;
async function render(fresh = false) {
  if (rendering) { again = true; return; }
  rendering = true;
  const { route, rest, query } = parseHash();
  drawNav(route);
  drawWho();
  drawBar();
  document.body.classList.toggle("plain-top", route === "" || route === "file"); // these pages show the totals themselves
  const scroll = window.scrollY;
  const focusId = document.activeElement?.id;
  try {
    if (route === "law") await renderLaw(main, rest, query);
    else if (!SUPPORTED_YEARS.includes(store.year) && !YEAR_FREE.has(route)) main.replaceChildren(noRates());
    else {
      // a new return opens on the guided setup
      const r0 = store.ret;
      const view = route === "" && !r0.guide?.finished && !r0.onboarded && !hasFigures(r0) && !Object.keys(r0.guide || {}).length ? guide : ROUTES[route] || home;
      main.replaceChildren(...[previewBanner(), view(rest)].filter(Boolean));
      const foot = stepFooter(route, (k) => V.pageHidden(k));
      if (foot) main.append(foot);
      main.classList.toggle("fresh", fresh);
      enhanceCards(main, route, fresh);
    }
  } catch (e) {
    console.error(e);
    main.replaceChildren(h("div", { class: "callout callout-warn" }, "Something went wrong drawing this page: ", e.message));
  }
  rendering = false;
  if (again) { again = false; return render(); }
  return { scroll, focusId };
}

window.addEventListener("hashchange", async () => {
  forgetRefused();
  drawer.classList.remove("open"); drawer.setAttribute("aria-hidden", "true");
  await render(true); window.scrollTo(0, 0);
});

// Redraw after every change without getting in the person's way. Redrawing replaces every box and button, so it waits
//  - while a mouse button or finger is down: otherwise the button being clicked disappears and the click is lost;
//  - while a box holds text that isn't saved yet: otherwise that text is lost (a document can finish reading, or another
//    tab can save, at any moment).
// Afterwards it puts back the focus, the selected text, open sections and the scroll position.
let pressed = false, waiting = false;
const unsaved = (el) => !!el && main.contains(el) && (el.dataset.typing === "1" || (el.matches("input[type=text], input:not([type]), textarea") && el.value !== (el.dataset.saved ?? el.defaultValue)));
const FOCUSABLE = "a[href], button, input, select, textarea, summary";
const labelOf = (el) => `${el.tagName}|${el.type || ""}|${el.getAttribute("aria-label") || (el.closest("label, summary, button, a") || el).textContent.trim().slice(0, 60)}`;
function placeOf(el) { // how to find the same control after the redraw: by id, else the nth one with the same label
  if (!el || el === document.body) return null;
  const text = el.matches("input[type=text], textarea") ? [el.selectionStart, el.selectionEnd] : null;
  if (el.id) return { id: el.id, text };
  const key = labelOf(el);
  return { key, text, nth: [...document.querySelectorAll(FOCUSABLE)].filter((x) => labelOf(x) === key).indexOf(el) };
}
function goTo(p) {
  const el = p && (p.id ? document.getElementById(p.id) : [...document.querySelectorAll(FOCUSABLE)].filter((x) => labelOf(x) === p.key)[p.nth]);
  if (!el || el === document.activeElement) return;
  el.focus({ preventScroll: true });
  if (p.text && el.matches("input[type=text], textarea")) el.setSelectionRange(...p.text);
}
const sections = () => { const seen = {}; return [...main.querySelectorAll("details:not(.fold)")].map((d) => { const t = d.querySelector("summary")?.textContent || ""; seen[t] = (seen[t] || 0) + 1; return [`${t}#${seen[t]}`, d]; }); };
async function redraw() {
  if (pressed || unsaved(document.activeElement)) { waiting = true; return; }
  waiting = false;
  if (parseHash().route === "law") { drawBar(); return; }
  const scroll = window.scrollY, place = placeOf(document.activeElement), open = new Map(sections().map(([k, d]) => [k, d.open]));
  await render();
  for (const [k, d] of sections()) if (open.has(k)) d.open = open.get(k);
  window.scrollTo(0, scroll);
  goTo(place);
}
const soon = () => setTimeout(redraw, 0); // after Tab has moved the focus, and after the click that follows a release
const release = () => { if (pressed) { pressed = false; if (waiting) soon(); } };
store.subscribe(soon);
document.addEventListener("pointerdown", () => { pressed = true; }, true);
for (const t of ["pointerup", "pointercancel", "dragend"]) document.addEventListener(t, release, true);
document.addEventListener("pointermove", (e) => { if (!e.buttons) release(); }, true); // released outside the window
document.addEventListener("keydown", release, true);
document.addEventListener("change", (e) => { if (e.target.matches("input[type=text], input:not([type]), textarea")) e.target.dataset.saved = e.target.value; else release(); }, true);
document.addEventListener("focusout", () => { if (waiting) soon(); });

// Citation chips and cross-references open in the side drawer; ctrl/cmd-click navigates.
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-peek]");
  if (!a || e.metaKey || e.ctrlKey) return;
  const { route } = parseHash();
  if (route === "law" && !a.closest("#drawer")) return; // inside the library, follow links normally
  e.preventDefault();
  const [book, target] = a.dataset.peek.split("|");
  peek(book, target);
});
drawer.querySelector(".drawer-close").addEventListener("click", () => { drawer.classList.remove("open"); drawer.setAttribute("aria-hidden", "true"); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") drawer.querySelector(".drawer-close").click(); });

// header extras: search, theme, mobile menu
const actions = document.getElementById("top-actions");
actions.append(h("button", { class: "search-btn", "aria-label": "Search pages and actions", onclick: () => openPalette() }, h("span", {}, "Search"), h("kbd", {}, navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K")));
const setTheme = initTheme(actions);
initMobileMenu(nav);
const openPalette = initPalette([["", TABS.map(([k, label]) => [k, label])], ...NAV], [
  { label: "Add a person", hint: "Action", run: () => { location.hash = "#/people"; } },
  { label: "Toggle dark mode", hint: "Action", run: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") },
  { label: "Try what-if sliders", hint: "Action", run: () => { location.hash = "#/advice"; } },
  { label: "Export this return", hint: "Action", run: () => { location.hash = "#/settings"; } },
  { label: "Print document checklist", hint: "Action", run: () => { location.hash = "#/documents"; setTimeout(() => window.print(), 300); } },
  { label: "Load example data (current person)", hint: "Action", run: () => V.loadExample() },
]);

// The app can stay open for days: when the date changes, draw the page for the new day.
let drawnOn = today();
const newDay = () => { if (document.visibilityState === "visible" && today() !== drawnOn) { drawnOn = today(); store.refresh(); } };
document.addEventListener("visibilitychange", newDay);
setInterval(newDay, 60000);

render(true);
startRates();
