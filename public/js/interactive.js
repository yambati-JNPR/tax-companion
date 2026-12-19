// Interactive layer: animated numbers, regime bars, what-if sliders, command palette (⌘/Ctrl+K),
// light/dark theme, collapsible cards, step-by-step footer and the mobile menu.
import { store } from "./store.js";
import { h, inr, toast } from "./ui.js";
import { compareRegimes } from "./engine/compute.js";
import { ACT } from "./engine/rates.js";
import { forFiling } from "./calendar.js";

const n = (v) => Number(v) || 0;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ animated numbers
const lastShown = new Map();
export function countTo(el, key, value, fmt = inr) {
  const from = lastShown.has(key) ? lastShown.get(key) : value;
  lastShown.set(key, value);
  if (reduceMotion || from === value) { el.textContent = fmt(value); return el; }
  const t0 = performance.now(), dur = 600;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(from + (value - from) * e);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
  return el;
}
export const animNum = (key, value, attrs = {}) => countTo(h("span", { ...attrs, class: `num-anim ${attrs.class || ""}` }), key, value);

// ------------------------------------------------------------------ regime bars
export function regimeBars(c, { key = "bars" } = {}) {
  const parts = (s) => [["Tax", s.taxBefore - s.rebate, "tax"], ["Surcharge", s.surcharge, "sur"], ["Cess", s.cess, "cess"], ["Credits", -(s.ftc + (s.relief157 || 0)), "cred"]];
  const max = Math.max(c.old.summary.grossTax, c.new.summary.grossTax, 1);
  const row = (reg) => {
    const s = c[reg].summary, win = c.better === reg;
    const tag = win ? (c.oldAvailable ? "lower" : "applies") : reg === "old" && !c.oldAvailable ? "not available: late return" : "";
    return h("div", { class: `rbar ${win ? "win" : ""}` },
      h("div", { class: "rbar-label" }, h("strong", {}, reg === "new" ? "New regime" : "Old regime"), tag ? h("span", { class: "tag" }, tag) : null),
      h("div", { class: "rbar-track" }, parts(s).filter(([, v]) => v > 0).map(([lbl, v, cls]) =>
        h("div", { class: `rbar-seg ${cls}`, style: `--w:${(100 * v / max).toFixed(2)}%`, title: `${lbl}: ${inr(v)}` }))),
      animNum(`${key}-${reg}`, s.netTax, { class: "rbar-val" }));
  };
  return h("div", { class: "rbars" }, row("new"), row("old"),
    h("div", { class: "rbar-legend" }, [["tax", "Tax on slabs"], ["sur", "Surcharge"], ["cess", "Cess"]].map(([c2, l]) => h("span", {}, h("i", { class: `dot ${c2}` }), l))));
}

export function incomeMix(s) {
  const items = [["Salary", s.salaryIncome, "c1"], ["House property", s.hp, "c2"], ["Capital gains", s.cg, "c3"], ["Other", s.os, "c4"]].filter(([, v]) => v > 0);
  const tot = items.reduce((a, [, v]) => a + v, 0) || 1;
  return h("div", { class: "mix" },
    h("div", { class: "mix-track" }, items.map(([l, v, c]) => h("div", { class: `mix-seg ${c}`, style: `--w:${(100 * v / tot).toFixed(2)}%`, title: `${l}: ${inr(v)}` }))),
    h("div", { class: "mix-legend" }, items.map(([l, v, c]) => h("span", {}, h("i", { class: `dot ${c}` }), `${l} ${Math.round(100 * v / tot)}%`)),
      s.hp < 0 ? h("span", { class: "muted" }, `House property ${inr(s.hp)} (loss)`) : null));
}

// ------------------------------------------------------------------ what-if playground
const LEVERS = (r) => {
  const basic = r.salary.employers.reduce((a, e) => a + n(e.basic) + n(e.da), 0);
  const curNpsPct = basic ? Math.round(1000 * r.salary.employers.reduce((a, e) => a + n(e.employerNps), 0) / basic) / 10 : 0;
  return [
    { k: "npsSelf", label: "Your own NPS", max: 50000, step: 5000, get: (x) => n(x.deductions.s123.npsSelf), set: (x, v) => { x.deductions.s123.npsSelf = v; }, cite: "s.124(3)" },
    { k: "ppf", label: "PPF / ELSS / other s.123", max: 150000, step: 5000, get: (x) => n(x.deductions.s123.ppf) + n(x.deductions.s123.elss), set: (x, v) => { x.deductions.s123.ppf = v; x.deductions.s123.elss = 0; }, cite: "s.123" },
    { k: "health", label: "Health insurance – self & family", max: 50000, step: 2500, get: (x) => n(x.deductions.s126?.selfPremium), set: (x, v) => { x.deductions.s126 = { ...(x.deductions.s126 || {}), selfPremium: v, selfPremiumYears: 1 }; }, cite: "s.126" },
    { k: "rent", label: "Rent per month", max: 150000, step: 500, get: (x) => n(x.salary.rent?.monthlyRent), set: (x, v) => { x.salary.rent = { months: 12, ...(x.salary.rent || {}), monthlyRent: v }; }, cite: "r.279" },
    basic ? { k: "empNps", label: "Employer NPS (% of basic)", max: ACT.salary.employerNpsPct.new / 100, step: 0.5, unit: "%", init: curNpsPct, get: () => curNpsPct, set: (x, v) => {
      const tot = basic; const want = Math.round(tot * v / 100); const e = x.salary.employers[0]; const d = want - x.salary.employers.reduce((a, em) => a + n(em.employerNps), 0);
      e.employerNps = n(e.employerNps) + d; e.otherAllowances = Math.max(0, n(e.otherAllowances) - d); }, cite: "s.124(1)" } : null,
    { k: "extra", label: "Extra income (bonus, interest…)", max: 2000000, step: 10000, get: () => 0, set: (x, v) => { x.otherSources = { ...(x.otherSources || {}), otherIncome: n(x.otherSources?.otherIncome) + v }; }, cite: "s.92" },
  ].filter(Boolean);
};

export function whatIf() {
  const r = store.ret;
  const lv = LEVERS(r);
  const vals = Object.fromEntries(lv.map((l) => [l.k, l.init ?? l.get(r)]));
  const base = compareRegimes(forFiling(r));
  const out = h("div", { class: "wi-out" });
  const draw = () => {
    const x = structuredClone(r);
    x.deductions.s123 = { ...(x.deductions.s123 || {}) };
    for (const l of lv) if (vals[l.k] !== (l.init ?? l.get(r))) l.set(x, vals[l.k]);
    const c = compareRegimes(forFiling(x));
    if (out.childElementCount) out.classList.add("live");
    const bestNow = c[c.better].summary.netTax, bestBase = base[base.better].summary.netTax;
    const d = bestNow - bestBase;
    out.replaceChildren(
      regimeBars(c, { key: "wi" }),
      h("div", { class: `wi-delta ${d < 0 ? "pos" : d > 0 ? "neg" : ""}` },
        d === 0 ? "Move a slider to see the effect" : h("span", {}, d < 0 ? "You'd pay " : "You'd pay ", animNum("wi-d", Math.abs(d), { class: "strong" }), d < 0 ? " less tax" : " more tax",
          c.better !== base.better ? h("span", { class: "tag warn" }, `${c.better} regime becomes better`) : null)));
    return c;
  };
  let raf = 0;
  const sliders = lv.map((l) => {
    const v = h("output", {}, l.unit ? `${vals[l.k]}${l.unit}` : inr(vals[l.k]));
    const input = h("input", { type: "range", min: 0, max: l.max, step: l.step, value: vals[l.k], "aria-label": l.label,
      oninput: (e) => { vals[l.k] = Number(e.target.value); v.textContent = l.unit ? `${vals[l.k]}${l.unit}` : inr(vals[l.k]); paint(e.target); cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } });
    const paint = (el) => el.style.setProperty("--p", `${(100 * el.value / el.max).toFixed(1)}%`);
    paint(input);
    return h("label", { class: "wi-row" }, h("span", { class: "wi-label" }, l.label, h("small", {}, l.cite)), input, v);
  });
  draw();
  const apply = () => {
    store.update((x) => { x.deductions.s123 = { ...(x.deductions.s123 || {}) }; for (const l of lv) if (l.k !== "extra" && vals[l.k] !== (l.init ?? l.get(r))) l.set(x, vals[l.k]); }, "What-if sliders");
    toast("Applied to the return (the 'extra income' slider is only for exploring).");
  };
  return h("section", { class: "card wi" },
    h("header", {}, h("div", {}, h("h3", {}, "Try it: what if…"), h("p", { class: "sub" }, "Drag the sliders. Both regimes are recalculated in full each time. Nothing is saved until you apply it.")),
      h("div", { class: "card-actions" }, h("button", { class: "btn btn-ghost btn-sm", onclick: () => store.refresh() }, "Reset"), h("button", { class: "btn btn-primary btn-sm", onclick: apply }, "Apply to return"))),
    h("div", { class: "card-body wi-grid" }, h("div", { class: "wi-sliders" }, sliders), out));
}

// ------------------------------------------------------------------ theme
export function initTheme(btnHost) {
  const saved = localStorage.getItem("itr-companion:theme");
  const set = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem("itr-companion:theme", t); btn.textContent = t === "dark" ? "☀" : "☾"; btn.title = t === "dark" ? "Light mode" : "Dark mode"; };
  const btn = h("button", { class: "icon-btn", "aria-label": "Toggle dark mode", onclick: () => set(document.documentElement.dataset.theme === "dark" ? "light" : "dark") });
  btnHost.append(btn);
  set(saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  return set;
}

// ------------------------------------------------------------------ command palette
export function initPalette(NAV, extra = []) {
  const items = () => [
    ...NAV.flatMap(([g, list]) => list.map(([k, label]) => ({ label: label.trim().replace(/^\d · /, ""), hint: g || "Go to", run: () => { location.hash = `#/${k}`; } }))),
    ...store.people.map((p) => ({ label: `Switch to ${p.name}`, hint: "Person", run: () => store.switchPerson(p.id) })),
    ...extra,
  ];
  const input = h("input", { class: "pal-input", placeholder: "Type a page, a person, or an action…", "aria-label": "Command" });
  const list = h("ul", { class: "pal-list", role: "listbox" });
  const box = h("div", { class: "pal", role: "dialog", "aria-modal": "true", "aria-label": "Command palette" }, h("div", { class: "pal-box" }, input, list, h("div", { class: "pal-foot" }, "↑↓ to move · Enter to open · Esc to close")));
  document.body.append(box);
  let sel = 0, shown = [];
  const score = (q, s) => { s = s.toLowerCase(); if (!q) return 1; if (s.includes(q)) return 2 + (s.startsWith(q) ? 1 : 0); let i = 0; for (const ch of s) if (ch === q[i]) i++; return i === q.length ? 1 : 0; };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    shown = items().map((it) => ({ it, s: score(q, it.label + " " + it.hint) })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 12).map((x) => x.it);
    sel = Math.min(sel, shown.length - 1);
    list.replaceChildren(...shown.map((it, i) => h("li", { class: i === sel ? "on" : "", role: "option", onmousemove: () => { if (sel !== i) { sel = i; draw(); } }, onclick: () => go(i) }, h("span", {}, it.label), h("small", {}, it.hint))));
  };
  const open = () => { box.classList.add("open"); input.value = ""; sel = 0; draw(); setTimeout(() => input.focus(), 10); };
  const close = () => box.classList.remove("open");
  const go = (i) => { const it = shown[i]; close(); it?.run(); };
  input.addEventListener("input", () => { sel = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { sel = (sel + 1) % shown.length; draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (sel - 1 + shown.length) % shown.length; draw(); e.preventDefault(); }
    else if (e.key === "Enter") go(sel);
    else if (e.key === "Escape") close();
  });
  box.addEventListener("click", (e) => { if (e.target === box) close(); });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); box.classList.contains("open") ? close() : open(); }
    else if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); open(); }
  });
  return open;
}

// ------------------------------------------------------------------ collapsible cards
const COLLAPSE_KEY = "itr-companion:collapsed";
const collapsed = new Set(JSON.parse(sessionStorage.getItem(COLLAPSE_KEY) || "[]"));
export function enhanceCards(root, route, fresh = true) {
  root.querySelectorAll("section.card > header").forEach((hd) => {
    const title = hd.querySelector("h3")?.textContent || "";
    const id = `${route}|${title}`;
    const card = hd.parentElement;
    if (collapsed.has(id)) card.classList.add("collapsed");
    if (hd.querySelector(".chev")) return;
    const chev = h("button", { class: "chev", "aria-label": "Show or hide", "aria-expanded": String(!card.classList.contains("collapsed")) }, "▾");
    (hd.querySelector(".card-actions") || hd).append(chev);
    hd.addEventListener("click", (e) => {
      if (e.target.closest("a, input, select, label, button:not(.chev)")) return;
      card.classList.toggle("collapsed");
      chev.setAttribute("aria-expanded", String(!card.classList.contains("collapsed")));
      card.classList.contains("collapsed") ? collapsed.add(id) : collapsed.delete(id);
      sessionStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed]));
    });
  });
  // reveal cards as they enter the view
  if (fresh && !reduceMotion && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } }), { rootMargin: "0px 0px -40px 0px" });
    root.querySelectorAll("section.card").forEach((c, i) => { c.style.setProperty("--d", `${Math.min(i, 6) * 40}ms`); c.classList.add("reveal"); io.observe(c); });
    setTimeout(() => root.querySelectorAll("section.card.reveal").forEach((c) => c.classList.add("in")), 1500); // never leave content hidden
  }
}

// ------------------------------------------------------------------ step footer
export const STEPS = [["start", "Start here"], ["profile", "About the person"], ["documents", "Documents"], ["salary", "Salary & stock awards"], ["property", "House property"], ["cg", "Capital gains"], ["other", "Other & foreign income"],
  ["deductions", "Deductions"], ["taxes", "Taxes paid"], ["ais", "AIS check"], ["advice", "What to do"], ["computation", "Regimes line by line"], ["worksheet", "Return worksheet"], ["checklist", "Filing checklist"]];
// skip(route) → true for pages hidden by the Start answers
export function stepFooter(route, skip = () => false) {
  const STEP_ORDER = STEPS.filter(([k]) => k === route || !skip(k));
  const i = STEP_ORDER.findIndex(([k]) => k === route);
  if (i < 0) return null;
  const prev = STEP_ORDER[i - 1], next = STEP_ORDER[i + 1];
  const pct = Math.round(100 * (i + 1) / STEP_ORDER.length);
  return h("nav", { class: "stepfoot", "aria-label": "Step navigation" },
    prev ? h("a", { class: "btn btn-ghost", href: `#/${prev[0]}` }, "← ", prev[1]) : h("span"),
    h("div", { class: "stepfoot-mid" }, h("div", { class: "progress" }, h("div", { class: "progress-bar", style: `width:${pct}%` })), h("small", { class: "muted" }, `Page ${i + 1} of ${STEP_ORDER.length}`)),
    next ? h("a", { class: "btn btn-primary", href: `#/${next[0]}` }, next[1], " →") : h("a", { class: "btn btn-primary", href: "#/" }, "Back to Home"));
}

// ------------------------------------------------------------------ the menu on a phone: opened by "More" in the bottom bar
export function initMobileMenu(nav) {
  const close = () => document.body.classList.remove("nav-open");
  document.body.append(h("div", { class: "scrim", onclick: close }));
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}
