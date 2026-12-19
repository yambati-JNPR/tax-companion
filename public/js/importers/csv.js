// CSV files. parseCsvLine is used for every CSV; readCapitalGainsCsv reads this app's own capital-gains layout.
import { blankOf, fieldsOf, parseDateCell } from "../sheets.js";
import { parseAmount } from "../engine/money.js";

export function parseCsvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out;
}
export const CSV_COLS = ["description", "assetType", "acquired", "sold", "sale", "cost", "expenses", "fmv2018", "sttPaid", "foreign", "saleFx", "saleRate", "costFx", "costRate", "foreignTaxInr"];

// → rows. A cell that can't be read stops the whole import and is named, so nothing is ever taken as 0.
export function readCapitalGainsCsv(txt) {
  const rows = txt.replace(/^\uFEFF/, "").trim().split(/\r?\n/).map(parseCsvLine);
  const hdr = rows.shift().map((x) => x.trim());
  const unknown = hdr.filter((c) => !CSV_COLS.includes(c));
  if (unknown.length) throw new Error(`Unknown columns: ${unknown.join(", ")}`);
  const fields = new Map(fieldsOf("capitalGains").map((f) => [f.key, f]));
  const bad = [];
  const out = rows.map((cells, i) => [cells, i + 2]).filter(([cells]) => cells.some((x) => x.trim())).map(([cells, line]) => {
    const o = blankOf("capitalGains");
    hdr.forEach((k, i) => {
      const v = (cells[i] ?? "").trim(), f = fields.get(k);
      const x = f.type === "bool" ? /^(true|yes|1|y)$/i.test(v) : f.type === "date" ? parseDateCell(v)
        : f.type === "enum" ? (!v ? o[k] : f.options.some(([a]) => a === v) ? v : null) : f.type === "text" ? v : parseAmount(v);
      if (x === null) bad.push(`row ${line}, ${k}: "${v}"`);
      o[k] = x;
    });
    return o;
  });
  if (bad.length) throw new Error(`Nothing imported. Correct ${bad.length === 1 ? "this cell" : `these ${bad.length} cells`} first: ${bad.slice(0, 4).join("; ")}${bad.length > 4 ? "…" : ""}`);
  return out;
}
