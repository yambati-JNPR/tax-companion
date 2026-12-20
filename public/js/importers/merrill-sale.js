// MyMerrill "trade confirmation" page printed to PDF, from `pdftotext -layout` text: one trade, dollar amounts, US dates.
const num = (s) => Number(String(s).replace(/,/g, ""));
const N = String.raw`([\d,]+(?:\.\d+)?)`;
const iso = (m, d, y) => { const s = `${y}-${m}-${d}`, t = new Date(`${s}T00:00:00Z`); return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === s ? s : null; };
const usd = (v) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

export const isMerrillTrade = (t) => /Trade Date\s+Action\s+Quantity\s+Price\s+Amount/i.test(t) && /Settlement Date/i.test(t) && /Merrill/i.test(t);

// → { action, sold, qty, price, gross, fees, symbol, name, ref, warnings }
export function parseMerrillTrade(raw) {
  const t = raw.replace(/\r/g, ""), warnings = [];
  const m = t.match(new RegExp(String.raw`Trade Date\s+Action\s+Quantity\s+Price\s+Amount\s+(\d{2})\/(\d{2})\/(\d{4})\s+([A-Za-z]+)\s+${N}\s+\$?${N}\s+\$?${N}`, "i"));
  const day = m && iso(m[1], m[2], m[3]);
  if (!day) throw new Error("the trade line (date, quantity, price, amount) was not found");
  const action = /^(sold|sell|sale)$/i.test(m[4]) ? "sold" : /^(bought|buy)$/i.test(m[4]) ? "bought" : m[4].toLowerCase();
  const qty = num(m[5]), price = num(m[6]), gross = num(m[7]);
  if (!(qty > 0) || !(gross > 0)) throw new Error("the quantity or amount is missing");
  if (Math.abs(qty * price - gross) > Math.max(0.02, qty * 0.005)) warnings.push(`${qty} × ${usd(price)} does not come to the ${usd(gross)} printed on the confirmation. Check the figures.`);
  // the net amount is what was paid out: the difference is every fee together
  const net = t.match(/Net Amount\s[\s\S]{0,300}?([\d,]+\.\d{2})(?!\d)/i), paid = net ? num(net[1]) : null;
  let fees = 0;
  if (paid != null && paid <= gross && gross - paid < gross * 0.05) fees = Number((gross - paid).toFixed(2));
  else warnings.push("The fees could not be read. Add them from the confirmation.");
  const st = t.match(/Settlement Date[\s\S]{0,200}?(\d{2})\/(\d{2})\/(\d{4})/i), settled = st && iso(st[1], st[2], st[3]);
  const days = settled ? (Date.parse(settled) - Date.parse(day)) / 864e5 : null;
  if (days == null || days < 0 || days > 10) warnings.push(`Check the sale date: it was read as month/day/year, ${day}.`);
  return {
    action, sold: day, qty, price, gross, fees, warnings,
    symbol: t.match(/^[ \t]*Security[ \t]+([A-Z][A-Z.]{0,5})\b(?![ \t]*[a-z])/m)?.[1] || "",
    name: t.match(/Security Description\s+([A-Z0-9][^\n]*?)(?:\s{2,}|\n)/)?.[1]?.trim() || "",
    ref: t.match(/\b(SSO\d{6,})\b/)?.[1] || "",
  };
}
