// Nothing read from a file is saved until it has been shown next to what is there now.
//   changesTable(changes)      the list to check: tick, correct, see where each figure came from (also used by Guided setup)
//   reviewDialog(proposal)     the same in a dialog, for uploads on the normal pages → true when the user saves
//   askDialog({ … })           a question with any content → true / false
//   askText({ … })             one text or password box → the text, or "" when cancelled
import { getPath, setPath } from "./store.js";
import { h, inr, callout, toast, yearError } from "./ui.js";
import { parseAmount } from "./engine/money.js";
import * as P from "./proposals.js";

const show = (v, type) => (v == null || v === "" ? "—" : type === "bool" ? (v ? "Yes" : "No") : type === "money" ? inr(v) : String(v));
// an amount box: what can't be read is refused and the previous figure comes back
function amountBox(value, set) {
  let last = value ?? "";
  return h("input", { type: "text", inputmode: "decimal", value: last, onchange: (e) => {
    const x = parseAmount(e.target.value);
    if (x === null) { toast(`"${e.target.value}" is not a number, so ${last === "" ? "nothing" : last} is kept. Type digits, e.g. 1200000.`); e.target.value = last; return; }
    last = x; set(x);
  } });
}
// a date box: read when the person leaves it, so half a date or half a year never replaces the one that was read
function dateBox(value, set) {
  let last = value || "";
  return h("input", { type: "date", value: last, max: "9999-12-31", onblur: (e) => {
    const t = e.target, why = t.validity.badInput ? "That date isn't complete" : yearError(t.value) ? "Type all four digits of the year" : "";
    if (why) { toast(`${why}, so ${last || "no date"} is kept.`); t.value = last; return; }
    if (t.value !== last) { last = t.value; set(last); }
  } });
}
function valueInput(c) {
  const set = (v) => { c.value = v; };
  if (c.type === "bool") return h("select", { onchange: (e) => set(e.target.value === "yes") }, h("option", { value: "yes", selected: !!c.value }, "Yes"), h("option", { value: "no", selected: !c.value }, "No"));
  if (c.type === "date") return dateBox(c.value, set);
  if (c.type === "money" || c.type === "number") return amountBox(c.value, set);
  return h("input", { type: "text", value: c.value ?? "", onchange: (e) => set(e.target.value) });
}
function rowInput(c, f) {
  const v = getPath(c.item, f.key), set = (x) => setPath(c.item, f.key, x);
  const inp = f.type === "date" ? dateBox(v, set)
    : f.type === "bool" ? h("input", { type: "checkbox", checked: !!v, onchange: (e) => set(e.target.checked) })
    : f.type === "money" || f.type === "number" ? amountBox(v, set)
    : f.type === "enum" ? h("select", { onchange: (e) => set(e.target.value) }, (f.options || []).map(([o, l]) => h("option", { value: o, selected: v === o }, l)))
    : h("input", { type: "text", value: v ?? "", onchange: (e) => set(e.target.value) });
  return h("label", { class: "mini" }, h("span", {}, f.label), inp);
}
export const realChanges = (pr) => pr.changes.filter((c) => c.t !== "note");
export const notesOf = (pr) => [...(pr.notes || []), ...pr.changes.filter((c) => c.t === "note").map((c) => c.text)].filter(Boolean);
export function changesTable(changes) {
  const tick = (c) => h("input", { type: "checkbox", checked: c.include, "aria-label": "Save this", onchange: (e) => { c.include = e.target.checked; } });
  return h("table", { class: "review-table" },
    h("tr", { class: "th" }, h("td", {}, "Save"), h("td", {}, "What"), h("td", {}, "Read from the file"), h("td", {}, "Now"), h("td", {}, "Where it was found")),
    changes.map((c) => c.t === "set" ? h("tr", {}, h("td", {}, tick(c)), h("td", {}, c.label), h("td", {}, valueInput(c)), h("td", { class: "muted" }, show(c.old, c.type)), h("td", { class: "src" }, c.src || ""))
      : c.t === "add" ? h("tr", {}, h("td", {}, tick(c)), h("td", {}, h("strong", {}, `New in ${c.listName}`)),
        h("td", { colspan: 2 }, h("details", {}, h("summary", {}, P.summarise(c)), h("div", { class: "mini-grid" }, c.fields.map((f) => rowInput(c, f))))), h("td", { class: "src" }, c.src || ""))
      : h("tr", {}, h("td", {}, tick(c)), h("td", {}, c.label || `${c.listName}`), h("td", { colspan: 3 },
        c.t === "replace" ? `Replace the ${c.listName} list: ${c.count.added} new, ${c.count.updated} updated, ${c.count.removed} removed` : c.t === "drop" ? "" : c.summary || ""))));
}

function openDialog(title, body, buttons, onSubmit) {
  return new Promise((resolve) => {
    const back = document.activeElement;
    const done = (v) => { document.removeEventListener("keydown", key, true); box.remove(); back?.focus?.(); resolve(v); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
    const form = h("form", { class: "card pw-box dialog", onsubmit: async (e) => { e.preventDefault(); const v = await onSubmit(); if (v !== undefined) done(v); } },
      h("div", { class: "card-body" }, h("h3", {}, title), body, h("div", { class: "row dialog-buttons" }, buttons(done))));
    const box = h("div", { class: "pw-overlay", role: "dialog", "aria-modal": "true", "aria-label": title }, form);
    document.body.append(box);
    document.addEventListener("keydown", key, true);
    (form.querySelector("[autofocus]") || form.querySelector("button"))?.focus();
  });
}
const twoButtons = (ok, cls = "btn-primary") => (done) => [h("button", { class: `btn ${cls}`, type: "submit" }, ok), h("button", { class: "btn btn-ghost", type: "button", onclick: () => done(null) }, "Cancel")];

export const askDialog = async ({ title, body, ok, danger }) => !!(await openDialog(title, body, twoButtons(ok, danger ? "btn-danger" : "btn-primary"), () => true));
export async function reviewDialog(pr, { file, kind }) {
  const rows = realChanges(pr), more = rows.length > 200 ? rows.length - 200 : 0;
  return askDialog({ title: `Check what was read from ${file}`, ok: "Save ticked items", body: h("div", {},
    h("p", { class: "muted" }, `${kind ? `${kind}. ` : ""}Nothing is saved yet. "Now" is the figure in your return; correct or untick anything that is wrong.`),
    notesOf(pr).map((n) => callout("info", n)),
    changesTable(rows.slice(0, 200)), more ? h("p", { class: "muted" }, `…and ${more} more rows, which are saved too.`) : null) });
}
// check(value) → error text, or "" when it is fine. again: a second box that must match.
export async function askText({ title, text, ok = "Continue", password = false, again = false, check = () => "" }) {
  const box = (label, first) => h("input", { type: password ? "password" : "text", autocomplete: password ? "new-password" : "off", "aria-label": label, class: "dialog-input", autofocus: first });
  const a = box(title, true), b = again ? box("Type it again", false) : null, err = h("div", { class: "req-msg", role: "alert" });
  const v = await openDialog(title, h("div", {}, text ? h("p", { class: "muted" }, text) : null, a, b ? [h("p", { class: "muted" }, "Type it again:"), b] : null, err), twoButtons(ok), () => {
    const bad = !a.value ? "Type something first." : b && a.value !== b.value ? "The two don't match." : check(a.value);
    if (bad) { err.textContent = bad; return undefined; }
    return a.value;
  });
  return v || "";
}
