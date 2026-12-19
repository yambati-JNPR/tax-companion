// Exact money arithmetic. No DOM.
//   amounts  whole paise (integers)
//   rates    basis points (integers): 100 = 1%, 1250 = 12.5%
// Every multiplication or division rounds once, half away from zero, to the nearest paisa. Rounding to rupees and
// to ₹10 happens only where the Act says so (round10P, act:516; floor100P, rules:269(c)).

// A typed or imported amount → a number, or null when it can't be read. "1,23,456.50", "₹ 5,000" and "Rs. 5,000/-" are fine; "12 lakh" is not.
export function parseAmount(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,₹\s]/g, "").replace(/^(rs\.?|inr)(?=[\d.])/i, "").replace(/(?<=\d)\/-$/, "");
  if (s === "") return 0;
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : null;
}

// A decimal number × 10^digits as an integer, worked out on its decimal digits (so 1.005 at 2 digits is 101, not 100).
export function scaled(v, digits) {
  const x = parseAmount(v);
  if (!x) return 0;
  let s = String(Math.abs(x));
  if (/e/i.test(s)) s = Math.abs(x).toFixed(12);
  const [int, frac = ""] = s.split(".");
  const f = frac.padEnd(digits + 1, "0");
  const r = Number(int + f.slice(0, digits)) + (f[digits] >= "5" ? 1 : 0);
  return x < 0 ? -r : r;
}
// onBad(value) is called for an amount that can't be read; it then counts as 0, and the caller must say so.
export function toPaise(v, onBad) {
  if (parseAmount(v) === null) { onBad?.(v); return 0; }
  return scaled(v, 2);
}
export const toRupees = (p) => p / 100;
export const rupees = (r) => r * 100; // whole-rupee constants from rates.js → paise
export const wholeRupees = (p) => { const r = Math.floor((Math.abs(p) + 50) / 100); return p < 0 && r ? -r : r; };

// a × b ÷ c, rounded half away from zero. a, b, c are integers; the product never loses digits.
export function mulDiv(a, b, c) {
  if (!a || !b) return 0;
  const p = a * b;
  let q, up;
  if (Number.isSafeInteger(p)) {
    const r = Math.abs(p % c);
    q = (Math.abs(p) - r) / c; up = 2 * r >= c;
  } else {
    const P = BigInt(a) * BigInt(b), C = BigInt(c), A = P < 0n ? -P : P;
    q = Number(A / C); up = 2n * (A % C) >= C;
  }
  q += up ? 1 : 0;
  return (a < 0) !== (b < 0) ? -q : q;
}
export const atRate = (paise, bp) => mulDiv(paise, bp, 10000);
// foreign amount × exchange rate → paise (both read to 6 decimals)
export const convert = (fx, rate) => mulDiv(scaled(fx, 6), scaled(rate, 6), 1e10);
// a percentage typed by the user (33.3333) of an amount
export const percentOf = (paise, pct) => mulDiv(paise, scaled(pct, 6), 1e8);

// act:516 – drop the paise, then to the nearest ₹10 with 5 going up; refunds (negative) round the same way
export const round10P = (p) => { const r = Math.floor((Math.floor(Math.abs(p) / 100) + 5) / 10) * 1000; return p < 0 && r ? -r : r; };
export const floor100P = (p) => Math.floor(p / 10000) * 10000; // rules:269(c)
export const pctText = (bp) => `${bp / 100}%`;
