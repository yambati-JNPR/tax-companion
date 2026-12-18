// Law library: browse, search and read the Act and Rules exactly as printed, with cross-references linked.
import { h, esc, citeChips } from "./ui.js";
import { EXPLAIN, CONCORDANCE } from "./explain.js";
import { store } from "./store.js";

export const BOOKS = {
  act: { title: "Income-tax Act, 2025", short: "Act 2025", unit: "Section", abbr: "s." },
  rules2026: { title: "Income-tax Rules, 2026", short: "Rules 2026", unit: "Rule", abbr: "r." },
  rules1962: { title: "Income-tax Rules, 1962", short: "Rules 1962", unit: "Rule", abbr: "r." },
};
const cache = {};

export async function loadBook(book) {
  if (cache[book]) return cache[book];
  const res = await fetch(`data/${book}.json`);
  const d = await res.json();
  d.map = new Map();
  for (const s of d.sections) { s.key = s.n; s.lower = (s.heading + "\n" + s.text).toLowerCase(); d.map.set(s.n, s); }
  for (const s of d.schedules) { s.key = s.id; s.n = s.id; s.heading = `Schedule ${s.num}${s.kind === "appendix" ? "" : ""}: ${s.title}`; if (s.kind === "appendix") s.heading = `Appendix ${s.num}`; s.lower = (s.heading + "\n" + s.text).toLowerCase(); d.map.set(s.id, s); }
  d.chapterMap = new Map(d.chapters.map((c) => [c.id, c]));
  cache[book] = d;
  return d;
}

// ---------- rendering legal text ----------
const SEC_REF = /\b(sections?|rules?)\s+((?:\d+[A-Z]*(?:\([0-9a-zA-Z]+\))*(?:\s*(?:,|or|and|to)\s*)?)+)/g;
const SCH_REF = /\bSchedule\s+([IVXL]+)\b/g;

function linkifyLine(line, book) {
  // escape first, then add links on the escaped text (patterns contain no HTML-special characters)
  let s = esc(line);
  const actBook = book === "rules1962" ? null : "act";
  s = s.replace(SEC_REF, (all, word, nums, offset, str) => {
    const after = str.slice(offset + all.length, offset + all.length + 60);
    // references to other statutes ("section 2(h) of the Securities Contracts (Regulation) Act") are not linked
    if (/^\s*of the [A-Z]/.test(after) && !/^\s*of the (Act|Income-tax Act, 2025)/.test(after)) return all;
    if (/^\s*of (the )?Income-tax Act, 1961/.test(after)) return all;
    const isRule = /^rule/i.test(word);
    const target = isRule ? (book === "act" ? "rules2026" : book) : (book === "rules1962" ? null : actBook);
    if (!target) return all;
    const linked = nums.replace(/(\d+[A-Z]*)((?:\([0-9a-zA-Z]+\))*)/g, (m, num, sub) =>
      `<a href="#/law/${target}/${num}" data-peek="${target}|${num}">${num}${sub}</a>`);
    return `${word} ${linked}`;
  });
  if (book !== "rules1962") s = s.replace(SCH_REF, (all, num) => `<a href="#/law/act/SCH-${num}" data-peek="act|SCH-${num}">Schedule ${num}</a>`);
  return s;
}

export function renderText(text, book, { exact = false, highlight } = {}) {
  const box = h("div", { class: `law-text ${exact ? "exact" : ""}` });
  const hl = highlight ? new RegExp(`(${highlight.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi") : null;
  const html = text.split("\n").map((raw) => {
    if (exact) {
      let s = linkifyLine(raw, book);
      if (hl) s = s.replace(hl, "<mark>$1</mark>");
      return `<div class="ln">${s || "&nbsp;"}</div>`;
    }
    const indent = raw.match(/^ */)[0].length;
    let s = linkifyLine(raw.trim(), book).replace(/ {3,}/g, '<span class="gap"></span>');
    if (hl) s = s.replace(/(<[^>]+>)|([^<]+)/g, (m, tag, txt) => tag || txt.replace(hl, "<mark>$1</mark>"));
    return `<div class="ln" style="padding-left:${Math.min(indent, 40) * 0.32}em">${s || "&nbsp;"}</div>`;
  }).join("");
  box.innerHTML = html;
  return box;
}

export function sectionView(book, d, s, { compact = false, highlight } = {}) {
  const B = BOOKS[book];
  const ch = s.chapter ? d.chapterMap.get(s.chapter) : null;
  const part = ch && s.part ? ch.parts.find((p) => p.id === s.part) : null;
  const key = `${book === "act" ? "act" : book === "rules2026" ? "rules" : "rules1962"}:${s.n}`;
  const ex = EXPLAIN[key];
  const isSch = !!s.kind;
  const bookmarked = (store.ret.bookmarks || []).includes(`${book}|${s.key}`);
  let exact = false;
  const textHolder = h("div", {});
  const draw = () => { textHolder.replaceChildren(renderText(s.text, book, { exact, highlight })); };
  draw();
  const notes = s.notes?.length ? h("details", { class: "notes" },
    h("summary", {}, `Amendment history (${s.notes.length})`),
    h("p", { class: "muted" }, "Footnotes printed with this provision. Text quoted here is the earlier wording, kept for reference: it is not the law now."),
    s.notes.map((n) => h("pre", { class: "note" }, n))) : null;
  return h("article", { class: "section-view" },
    h("div", { class: "crumbs" }, B.title, ch ? ` › Chapter ${ch.id} ${ch.title}` : "", part ? ` › Part ${part.id} ${part.title}` : ""),
    h("h2", {}, isSch ? s.heading : `${B.abbr} ${s.n} — ${s.heading}`),
    h("div", { class: "section-tools" },
      h("a", { class: "btn btn-ghost btn-sm", href: `/pdf/${book}.pdf#page=${s.page}`, target: "_blank", rel: "noopener" }, `Original PDF, page ${s.page} ↗`),
      h("button", { class: "btn btn-ghost btn-sm", onclick: (e) => { exact = !exact; e.target.textContent = exact ? "Reading layout" : "Exact layout (tables)"; draw(); } }, "Exact layout (tables)"),
      h("button", { class: "btn btn-ghost btn-sm", onclick: (e) => {
        store.update((r) => { r.bookmarks = r.bookmarks || []; const k = `${book}|${s.key}`; const i = r.bookmarks.indexOf(k); if (i >= 0) r.bookmarks.splice(i, 1); else r.bookmarks.push(k); });
        e.target.textContent = (store.ret.bookmarks || []).includes(`${book}|${s.key}`) ? "★ Bookmarked" : "☆ Bookmark";
      } }, bookmarked ? "★ Bookmarked" : "☆ Bookmark"),
      !compact ? null : h("a", { class: "btn btn-ghost btn-sm", href: `#/law/${book}/${encodeURIComponent(s.key)}` }, "Open full page")),
    ex ? h("div", { class: "explain" },
      h("div", { class: "explain-tag" }, "In plain words"),
      h("p", {}, ex.plain),
      ex.forYou ? h("p", { class: "for-you" }, h("strong", {}, "For you: "), ex.forYou) : null,
      ex.old ? h("p", { class: "muted" }, `Earlier law: ${ex.old}`) : null,
      h("p", { class: "muted tiny" }, "Summary written for this tool; the text below is the law.")) : null,
    textHolder, notes);
}

// ---------- search ----------
export function search(d, q, limit = 60) {
  const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const phrase = q.toLowerCase().trim();
  const items = [...d.sections, ...d.schedules];
  const res = [];
  for (const s of items) {
    if (!terms.every((t) => s.lower.includes(t))) continue;
    let score = 0;
    const head = s.heading.toLowerCase();
    for (const t of terms) { if (head.includes(t)) score += 20; score += Math.min(10, s.lower.split(t).length - 1); }
    if (s.lower.includes(phrase)) score += 25;
    if (head.includes(phrase)) score += 40;
    const i = s.lower.indexOf(terms[0]);
    const text = s.heading + "\n" + s.text;
    const snip = text.slice(Math.max(0, i - 80), i + 200).replace(/\s+/g, " ");
    res.push({ s, score, snip });
  }
  return res.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------- page ----------
export async function renderLaw(root, [book = "act", target], query) {
  if (!BOOKS[book]) book = "act";
  root.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const d = await loadBook(book);
  const q = query.get("q") || "";
  const tabs = h("div", { class: "tabs" }, Object.entries(BOOKS).map(([k, b]) =>
    h("a", { href: `#/law/${k}`, class: k === book ? "active" : "" }, b.short)));
  const form = h("form", { class: "search", onsubmit: (e) => { e.preventDefault(); const v = e.target.q.value.trim(); location.hash = `#/law/${book}?q=${encodeURIComponent(v)}`; } },
    h("input", { name: "q", type: "search", value: q, placeholder: `Search ${BOOKS[book].title} — words, a section number, or an old section like 80C`, "aria-label": "Search" }),
    h("button", { class: "btn btn-primary" }, "Search"));

  const side = h("nav", { class: "toc" });
  const main = h("div", { class: "law-main" });

  // table of contents
  if (d.chapters.length) {
    for (const c of d.chapters) {
      const secs = d.sections.filter((s) => s.chapter === c.id);
      const open = target && secs.some((s) => s.key === target);
      side.append(h("details", { open },
        h("summary", {}, h("span", { class: "ch-id" }, c.id), " ", titleCase(c.title)),
        c.parts.length ? c.parts.map((p) => h("div", { class: "toc-part" }, h("div", { class: "toc-part-title" }, `${p.id}. ${p.title}`),
          secs.filter((s) => s.part === p.id).map((s) => tocLink(book, s, target))))
          : secs.map((s) => tocLink(book, s, target))));
    }
  } else {
    const chunk = 50;
    for (let i = 0; i < d.sections.length; i += chunk) {
      const secs = d.sections.slice(i, i + chunk);
      side.append(h("details", { open: target && secs.some((s) => s.key === target) },
        h("summary", {}, `${BOOKS[book].unit}s ${secs[0].n} – ${secs.at(-1).n}`), secs.map((s) => tocLink(book, s, target))));
    }
  }
  if (d.schedules.length) side.append(h("details", { open: target?.startsWith("SCH") || target?.startsWith("APP") },
    h("summary", {}, d.schedules[0].kind === "appendix" ? "Appendices" : "Schedules"), d.schedules.map((s) => tocLink(book, s, target))));

  if (q) {
    // number lookups: "202", "s.202", "80C" (old 1961 numbering)
    const num = /^(?:s\.?|sec(?:tion)?\.?|r\.?|rule)?\s*(\d+[A-Z]*)$/i.exec(q.trim());
    const norm = (x) => x.toLowerCase().replace(/\s|\.|-/g, "").replace(/^(sec|s)(?=\d)/, "section");
    const nq = norm(q);
    const old = CONCORDANCE.find((c) => { const o = norm(c.old); return o === nq || o === "section" + nq; });
    const hits = search(d, q);
    main.append(h("h2", {}, `Results for “${q}”`));
    if (old) main.append(h("div", { class: "callout callout-info" }, h("strong", {}, `${old.old} of the 1961 law → `), old.new, " ", citeChips(old.cite), h("div", { class: "muted" }, old.topic)));
    if (num && d.map.get(num[1].toUpperCase())) {
      const s = d.map.get(num[1].toUpperCase());
      main.append(h("p", {}, "Exact match: ", h("a", { href: `#/law/${book}/${s.key}` }, `${BOOKS[book].abbr} ${s.n} — ${s.heading}`)));
    }
    main.append(h("p", { class: "muted" }, `${hits.length === 60 ? "60+" : hits.length} provisions contain all the words.`));
    for (const r of hits) {
      main.append(h("a", { class: "hit", href: `#/law/${book}/${encodeURIComponent(r.s.key)}?hl=${encodeURIComponent(q)}` },
        h("div", { class: "hit-title" }, r.s.kind ? r.s.heading : `${BOOKS[book].abbr} ${r.s.n} — ${r.s.heading}`),
        h("div", { class: "hit-snip" }, "…" + r.snip + "…")));
    }
  } else if (target && d.map.get(target)) {
    const s = d.map.get(target);
    const hl = query.get("hl")?.split(/\s+/).filter((t) => t.length > 1);
    main.append(sectionView(book, d, s, { highlight: hl }));
    const list = [...d.sections, ...d.schedules];
    const i = list.indexOf(s);
    main.append(h("div", { class: "pager" },
      i > 0 ? h("a", { class: "btn btn-ghost", href: `#/law/${book}/${encodeURIComponent(list[i - 1].key)}` }, `← ${label(book, list[i - 1])}`) : h("span"),
      i < list.length - 1 ? h("a", { class: "btn btn-ghost", href: `#/law/${book}/${encodeURIComponent(list[i + 1].key)}` }, `${label(book, list[i + 1])} →`) : h("span")));
  } else {
    main.append(libraryHome(book, d));
  }
  root.replaceChildren(h("div", { class: "page-head" }, h("h1", {}, "Law library"), h("p", { class: "sub" }, "The full text of your three books, exactly as printed. Pick a provision on the left, search, or follow any blue link.")),
    tabs, form, h("div", { class: "law-layout" }, side, main));
  const cur = side.querySelector(".toc a.current");
  if (cur) cur.scrollIntoView({ block: "center" });
}

const label = (book, s) => (s.kind ? s.heading.split(":")[0] : `${BOOKS[book].abbr} ${s.n}`);
const titleCase = (t) => t.toLowerCase().replace(/(^|\s|-)([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Of|And|To|In|Or|The|For|By|On|At)\b/g, (w) => w.toLowerCase());
function tocLink(book, s, target) {
  return h("a", { href: `#/law/${book}/${encodeURIComponent(s.key)}`, class: s.key === target ? "current" : "" },
    s.kind ? h("span", {}, s.heading) : [h("span", { class: "sn" }, s.n), " ", s.heading]);
}

function libraryHome(book, d) {
  const count = d.sections.length, sch = d.schedules.length;
  const marks = (store.ret.bookmarks || []).filter((b) => b.startsWith(book + "|"));
  const featured = book === "act" ? ["2", "17", "19", "21", "22", "72", "92", "123", "126", "156", "196", "197", "198", "202", "263", "393", "423", "424"] :
    book === "rules2026" ? ["15", "76", "206", "279", "164", "245"] : ["2A", "3", "115", "128"];
  return h("div", {},
    h("h2", {}, BOOKS[book].title),
    h("p", {}, `${count} ${BOOKS[book].unit.toLowerCase()}s${sch ? ` and ${sch} ${d.schedules[0].kind === "appendix" ? "appendices" : "schedules"}` : ""}, parsed from the official PDF. Every page links back to the original.`),
    book === "rules1962" ? h("div", { class: "callout callout-info" }, "The 1962 Rules were made under the Income-tax Act, 1961. They govern tax years up to 2025-26 (returns for FY 2025-26 and earlier). For tax year 2026-27 onward use the Rules, 2026.") : null,
    marks.length ? h("div", {}, h("h3", {}, "Your bookmarks"), h("ul", { class: "link-list" }, marks.map((m) => {
      const s = d.map.get(m.split("|")[1]); return s ? h("li", {}, h("a", { href: `#/law/${book}/${encodeURIComponent(s.key)}` }, `${label(book, s)} — ${s.heading}`)) : null;
    }))) : null,
    h("h3", {}, "Most useful for a salaried investor"),
    h("ul", { class: "link-list" }, featured.map((n) => d.map.get(n)).filter(Boolean).map((s) =>
      h("li", {}, h("a", { href: `#/law/${book}/${encodeURIComponent(s.key)}` }, `${label(book, s)} — ${s.heading}`)))));
}

// ---------- peek drawer ----------
export async function peek(book, target) {
  const d = await loadBook(book);
  const s = d.map.get(target);
  const drawer = document.getElementById("drawer");
  const body = drawer.querySelector(".drawer-body");
  body.replaceChildren(s ? sectionView(book, d, s, { compact: true }) : h("p", {}, `Not found: ${target}`));
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  body.scrollTop = 0;
}
