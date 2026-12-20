// Shares held abroad: SBI's dollar rates, and which vest each sold share came from.
// Pure functions on a return (no DOM, no network), so store.js can run fillForeign() after every change.
//
// Rates: rules:206 wants SBI's telegraphic-transfer (TT) buying rate on the last day of the month before the month of the
// vest (Table Sl. 1) or of the sale (Sl. 6). The table holds one entry per finished month: { "2026-06": ["2026-06-29", 93.95] },
// the last card the archive has for that month. It ships with the app (data/sbi-usd.json) and newer months are downloaded.
// Figures typed by hand always win: a filled-in rate is remembered in item.fx, and only those are ever changed again.

const num = (v) => Number(v) || 0;
const round = (v, d = 4) => Number(v.toFixed(d));
const ISO = /^\d{4}-\d{2}-\d{2}$/;

let table = {};
export const ratesTable = () => table;
export function setRates(months) { table = { ...table, ...clean(months) }; }
export function clearRates() { table = {}; }
function clean(months) {
  return Object.fromEntries(Object.entries(months || {}).filter(([m, v]) => /^\d{4}-\d{2}$/.test(m) && Array.isArray(v) && ISO.test(v[0]) && v[0].startsWith(m) && sane(v[1])));
}
const sane = (r) => typeof r === "number" && r > 40 && r < 250;

// The archive's CSV (DATE, PDF FILE, TT BUY, TT SELL, …) → the last usable card of every finished month.
// A month is finished only once a later month has a card, so a half-downloaded month is never taken as final.
export function monthEnds(csv) {
  const lines = String(csv).trim().split(/\r?\n/), head = lines[0].split(",").map((x) => x.trim().toUpperCase());
  const D = head.indexOf("DATE"), B = head.indexOf("TT BUY"), S = head.indexOf("TT SELL");
  if (D < 0 || B < 0 || S < 0) throw new Error("The SBI rate file has changed its layout.");
  const last = {};
  for (const l of lines.slice(1)) {
    const c = l.split(","), day = (c[D] || "").slice(0, 10), buy = Number(c[B]), sell = Number(c[S]);
    if (!ISO.test(day) || !sane(buy) || !(sell > buy) || sell > buy * 1.1) continue; // cards with no TT rate show 0.00
    const m = day.slice(0, 7);
    if (!last[m] || day > last[m][0]) last[m] = [day, buy];
  }
  const newest = Object.keys(last).sort().at(-1);
  delete last[newest];
  // a card days before the month's end means the archive has a hole there, not that SBI was closed: leave it to be typed
  for (const [m, [day]] of Object.entries(last)) if ((Date.parse(monthEnd(m)) - Date.parse(day)) / 864e5 > 4) delete last[m];
  return last;
}

export function monthBefore(date) {
  if (!ISO.test(date || "")) return null;
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
export const monthEnd = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const rateFor = (date) => table[monthBefore(date)] || null; // [card date, rate]
export const cardUrl = (day) => `https://github.com/sahilgupta/sbi-fx-ratekeeper/blob/main/pdf_files/${day.slice(0, 4)}/${Number(day.slice(5, 7))}/${day}.pdf`;

const isForeign = (t) => !!t.foreign || t.assetType === "foreignShares";
const salesOf = (ret) => ret?.capitalGains?.transactions || [];
// every rate a return needs: [item, field, date]
function slots(ret) {
  const out = [];
  for (const v of ret?.rsuVests || []) if (v.date && !num(v.perquisiteInr)) out.push([v, "ttbr", v.date]);
  for (const t of salesOf(ret)) {
    if (!isForeign(t)) continue;
    if (t.sold && num(t.saleFx) && !num(t.sale)) out.push([t, "saleRate", t.sold]);
    if (t.acquired && num(t.costFx) && !num(t.cost) && !t.lot) out.push([t, "costRate", t.acquired]);
  }
  return out;
}
// Finished months the return needs and the table doesn't have yet.
export function missingMonths(ret, today) {
  const now = today.slice(0, 7);
  return [...new Set(slots(ret).filter(([it, k]) => !num(it[k])).map(([, , d]) => monthBefore(d)).filter((m) => m && m < now && m >= "2020-01" && !table[m]))].sort();
}

function fillRate(it, key, date) {
  const was = it.fx?.[key], mine = was && num(it[key]) === was[1]; // still the figure filled in earlier, not one typed since
  if (num(it[key]) && !mine) { if (was) { delete it.fx[key]; } return; }
  const hit = rateFor(date);
  if (!hit) {
    // the date moved to a month with no rate: the old month's rate must not stay
    if (mine && was[0].slice(0, 7) !== monthBefore(date)) { it[key] = 0; delete it.fx[key]; }
    return;
  }
  if (mine && was[0] === hit[0]) return;
  it[key] = hit[1];
  it.fx = { ...(it.fx || {}), [key]: [...hit] };
}

// ---- which vest the sold shares came from
export const keptShares = (v) => Math.max(0, num(v.shares) - num(v.sharesWithheld));
// Shares of each vest not yet sold. Below zero: more were sold from it than it had.
export function sharesLeft(ret, exceptId) {
  const left = new Map((ret?.rsuVests || []).map((v) => [v.id, keptShares(v)]));
  for (const t of salesOf(ret)) if (t.lot && t.id !== exceptId && left.has(t.lot)) left.set(t.lot, round(left.get(t.lot) - num(t.qty)));
  return left;
}
const sameStock = (v, t) => !v.symbol || !t.symbol || v.symbol.toUpperCase() === t.symbol.toUpperCase();

// A sale read from a trade confirmation doesn't say which shares were sold: take the earliest vest first, as
// act:67(7)(c) does for shares in an Indian depository account. One sale can use up several vests, and becomes one row for each.
function assignLots(ret) {
  const list = salesOf(ret);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t.autoLot || t.lot || t.acquired || num(t.cost) || num(t.costFx) || !num(t.qty)) continue;
    const left = sharesLeft(ret);
    const lots = (ret.rsuVests || []).filter((v) => v.date && v.date <= t.sold && sameStock(v, t) && left.get(v.id) > 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (!lots.length) continue;
    const total = num(t.qty), parts = [];
    let rest = total;
    for (const v of lots) { if (rest <= 0) break; const q = Math.min(rest, left.get(v.id)); parts.push({ lot: v.id, qty: q }); rest = round(rest - q); }
    if (rest > 0) parts.push({ lot: "", qty: rest });
    let fx = num(t.saleFx), fee = num(t.expensesFx);
    const rows = parts.map((p, k) => {
      const end = k === parts.length - 1, s = end ? fx : round(num(t.saleFx) * p.qty / total, 2), e = end ? fee : round(num(t.expensesFx) * p.qty / total, 2);
      fx = round(fx - s, 2); fee = round(fee - e, 2);
      return { ...structuredClone(t), id: k ? `${t.id}-${k + 1}` : t.id, qty: p.qty, lot: p.lot, saleFx: s, expensesFx: e, };
    });
    list.splice(i, 1, ...rows);
    i += rows.length - 1;
  }
}
// A sale tied to a vest takes its date and cost from it (act:73 Table Sl. 4: the value taxed as salary), so the two never disagree.
function followLots(ret) {
  const vests = new Map((ret.rsuVests || []).map((v) => [v.id, v]));
  for (const t of salesOf(ret)) {
    if (!t.lot) continue;
    const v = vests.get(t.lot);
    if (!v) { delete t.lot; continue; } // the vest was removed: keep the figures, to be edited by hand
    const q = num(t.qty), own = num(v.perquisiteInr);
    t.acquired = v.date || "";
    t.costFx = own ? 0 : round(q * num(v.fmvUsd), 2);
    t.costRate = own ? 0 : num(v.ttbr);
    t.cost = own && num(v.shares) ? Math.round(own / num(v.shares) * q) : 0;
    if (t.fx) delete t.fx.costRate;
  }
}

export function fillForeign(ret) {
  if (!ret || (!ret.rsuVests?.length && !salesOf(ret).some(isForeign))) return ret;
  for (const [it, k, d] of slots(ret)) fillRate(it, k, d);
  assignLots(ret);
  followLots(ret);
  for (const [it, k, d] of slots(ret)) fillRate(it, k, d); // sales that were just split or untied
  return ret;
}
export const needsFill = (ret) => { const copy = structuredClone(ret); fillForeign(copy); return JSON.stringify(copy) !== JSON.stringify(ret); };
