import { store } from "./store.js";
import { h, inr } from "./ui.js";
import * as V from "./views.js";
import { renderLaw, peek } from "./law.js";
import { documentsView } from "./documents.js";
import { adviceView } from "./advice.js";
import { animNum, initTheme, initPalette, enhanceCards, stepFooter, initMobileMenu } from "./interactive.js";
import { regimeInUse } from "./engine/compute.js";
import { SUPPORTED_YEARS, TAX_YEAR } from "./engine/rates.js";
import { guide } from "./guide.js";

const NAV = [
  ["", [["", "Overview"]]],
  ["Steps", [["guide", "★ Guided setup"], ["profile", "1 · About the person"], ["documents", "2 · Documents"], ["salary", "3 · Salary & stock awards"], ["property", "   House property"], ["cg", "   Capital gains"], ["other", "   Other & foreign income"],
    ["deductions", "4 · Deductions"], ["taxes", "   Taxes paid"], ["ais", "   AIS check"], ["advice", "5 · What to do"], ["computation", "   Regimes line by line"], ["worksheet", "6 · Return worksheet"], ["checklist", "   Filing checklist"]]],
  ["Plan", [["advance", "Advance tax"]]],
  ["Understand", [["guides", "Guides"], ["law", "Law library"], ["concordance", "Old → new sections"]]],
  ["", [["people", "People"], ["settings", "Settings"]]],
];
const ROUTES = {
  "": V.dashboard, checklist: V.checklist, profile: V.profile, documents: documentsView, salary: V.salary, property: V.property, cg: V.capitalGains,
  other: V.otherIncome, deductions: V.deductions, taxes: V.taxesPaid, computation: V.computation, worksheet: V.worksheet,
  advance: V.advance, guides: V.guides, concordance: V.concordance, settings: V.settings, people: V.people, advice: adviceView,
  start: V.start, ais: V.aisCheck, guide,
};

const main = document.getElementById("main");
const nav = document.getElementById("nav");
const bar = document.getElementById("taxbar");
const drawer = document.getElementById("drawer");

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  const parts = path.split("/").map(decodeURIComponent);
  return { route: parts[0] || "", rest: parts.slice(1), query: new URLSearchParams(qs || "") };
}

// Pages the Start answers say aren't needed are left out of the menu (still reachable, and "show" brings them back).
let showAllPages = sessionStorage.getItem("itrc-show-all") === "1";
function drawNav(route) {
  const hidden = [];
  nav.replaceChildren(...NAV.map(([group, items]) => h("div", { class: "nav-group" }, group ? h("div", { class: "nav-title" }, group) : null,
    items.map(([k, label]) => {
      const off = k !== route && V.pageHidden(k);
      if (off) hidden.push(label.trim());
      if (off && !showAllPages) return null;
      return h("a", { href: `#/${k}`, class: `${route === k ? "active" : ""} ${label.startsWith("   ") ? "sub" : ""} ${off ? "nav-off" : ""}` }, label.trim());
    }),
    group === "Steps" && hidden.length ? h("button", { class: "nav-more", onclick: () => { showAllPages = !showAllPages; sessionStorage.setItem("itrc-show-all", showAllPages ? "1" : "0"); drawNav(route); },
      title: hidden.join(", ") }, showAllPages ? "Hide pages you don't need" : `${hidden.length} page${hidden.length > 1 ? "s" : ""} hidden · show`) : null)));
}

const who = document.getElementById("who");
function drawWho() {
  const sel = h("select", { "aria-label": "Person", onchange: (e) => {
    if (e.target.value === "__manage") { location.hash = "#/people"; drawWho(); return; }
    store.switchPerson(e.target.value);
  } },
    store.people.map((p) => h("option", { value: p.id, selected: p.id === store.person.id }, p.name)),
    h("option", { value: "__manage" }, "＋ Add / manage people…"));
  const yr = h("select", { "aria-label": "Tax year", onchange: (e) => store.setYear(e.target.value) },
    V.yearChoices().map((y) => h("option", { value: y, selected: y === store.year }, `TY ${y}${SUPPORTED_YEARS.includes(y) ? "" : " (no rates)"}`)));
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
  const scroll = window.scrollY;
  const focusId = document.activeElement?.id;
  try {
    if (route === "law") await renderLaw(main, rest, query);
    else if (!SUPPORTED_YEARS.includes(store.year) && !YEAR_FREE.has(route)) main.replaceChildren(noRates());
    else {
      // a new return opens on the guided setup
      const r0 = store.ret;
      const view = route === "" && !r0.guide?.finished && !r0.onboarded && !r0.salary.employers.length ? guide : ROUTES[route] || V.dashboard;
      main.replaceChildren(view());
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
  drawer.classList.remove("open"); drawer.setAttribute("aria-hidden", "true");
  await render(true); window.scrollTo(0, 0);
});

// Re-render after edits, keeping scroll position and focus (deferred so Tab moves focus first).
store.subscribe(() => {
  setTimeout(async () => {
    const scroll = window.scrollY;
    const focusId = document.activeElement?.id;
    const { route } = parseHash();
    if (route === "law") { drawBar(); return; }
    await render();
    window.scrollTo(0, scroll);
    if (focusId) document.getElementById(focusId)?.focus();
  }, 0);
});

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
actions.append(h("button", { class: "search-btn", "aria-label": "Search pages and actions", onclick: () => openPalette() }, "Search", h("kbd", {}, navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K")));
const setTheme = initTheme(actions);
initMobileMenu(nav, document.querySelector(".top"));
const openPalette = initPalette(NAV, [
  { label: "Add a person", hint: "Action", run: () => { location.hash = "#/people"; } },
  { label: "Toggle dark mode", hint: "Action", run: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") },
  { label: "Try what-if sliders", hint: "Action", run: () => { location.hash = "#/advice"; } },
  { label: "Export this return", hint: "Action", run: () => { location.hash = "#/settings"; } },
  { label: "Print document checklist", hint: "Action", run: () => { location.hash = "#/documents"; setTimeout(() => window.print(), 300); } },
  { label: "Load example data (current person)", hint: "Action", run: () => V.loadExample() },
]);

render(true);
