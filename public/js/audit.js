// What changed between two versions of a return, for the change history and for the "check before replacing" list.
// Pure functions, no DOM and no storage.

const SKIP = new Set(["guide", "onboarded", "bookmarks", "version"]); // screen state, not return data
const SECRET = /^(pan|landlordPan|accountNo|dob)$/; // never written in full to the history
const mask = (v) => { const s = String(v ?? ""); return s ? "•".repeat(Math.max(0, s.length - 2)) + s.slice(-2) : s; };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const blank = (v) => v == null || v === "";
const keyed = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => isObj(x) && x.id);
const nameOf = (x) => x.description || x.name || [x.symbol, x.date].filter(Boolean).join(" ") || x.id;

function show(v, key) {
  if (blank(v)) return null;
  if (SECRET.test(key)) return mask(v);
  if (typeof v !== "object") return v;
  const s = JSON.stringify(v, (k, x) => (k === "id" ? undefined : SECRET.test(k) && typeof x !== "object" ? mask(x) : x));
  return s.length > 600 ? `${s.slice(0, 600)}…` : s;
}

// → [{ field, old, new }]. Entries of a list are matched by id, so removing one row is one change, not a shift of all.
export function diffReturn(before, after) {
  const out = [];
  const walk = (a, b, path, key) => {
    if (a === b || (blank(a) && blank(b))) return;
    if (keyed(a) || keyed(b)) {
      const A = new Map((a || []).map((x) => [x.id, x])), B = new Map((b || []).map((x) => [x.id, x]));
      for (const [id, x] of A) {
        const at = `${path}[${nameOf(x)}]`;
        if (B.has(id)) walk(x, B.get(id), at, key); else out.push({ field: at, old: show(x, key), new: null });
      }
      for (const [id, x] of B) if (!A.has(id)) out.push({ field: `${path}[${nameOf(x)}]`, old: null, new: show(x, key) });
      return;
    }
    if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (k !== "fx" && (path || !SKIP.has(k))) walk(a[k], b[k], path ? `${path}.${k}` : k, k);
      return;
    }
    const x = show(a, key), y = show(b, key);
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: path, old: x, new: y });
  };
  walk(before || {}, after || {}, "", "");
  return out;
}

// One history entry: when, what did it (a person's edit, or which file), and every field with its old and new value.
export const MAX_ENTRIES = 5000;
export function appendHistory(log, source, changes, at = new Date().toISOString()) {
  const next = [...log, { at, source, changes }];
  if (next.length <= MAX_ENTRIES) return next;
  const cut = next.length - MAX_ENTRIES + 1, was = next[0].dropped || 0;
  const dropped = was ? was + cut - 1 : cut;
  return [{ at, source: "History limit", dropped, changes: [] }, ...next.slice(cut)];
}
export const historyCsv = (log) => {
  const q = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t]/.test(s) && !/^-?[\d.]+$/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  return ["When,Source,Field,Old value,New value", ...log.flatMap((e) => (e.changes.length ? e.changes : [{ field: e.dropped ? `${e.dropped} older entries dropped` : "", old: "", new: "" }]).map((c) => [e.at, e.source, c.field, c.old, c.new].map(q).join(",")))].join("\r\n");
};
