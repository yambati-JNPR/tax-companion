// Rent receipts (Word, PDF or a photo – any text): "received Rs. 1,20,000 … towards house rent for the month of
// January 2024 to March 2024", landlord's name and PAN. Several receipts are added up by combineRent().

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const mIdx = (s) => MONTHS.findIndex((m) => m.startsWith(String(s).toLowerCase().slice(0, 3)));
const METROS = /mumbai|kolkata|calcutta|delhi|chennai|madras|hyderabad|pune|ahmedabad|bengaluru|bangalore/i;

export function parseRentReceipt(raw) {
  const t = raw.replace(/\s+/g, " ");
  if (!/rent/i.test(t) || !/receipt|received|acknowledge/i.test(t)) throw new Error("This does not look like a rent receipt.");
  const amt = t.match(/(?:receipt of|received|sum of|amount of|rent of)\s*(?:a sum of\s*)?(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d+)?)/i) || t.match(/(?:Rs\.?|INR|₹)\s*([\d,]{4,}(?:\.\d+)?)/i);
  if (!amt) throw new Error("No rent amount found on the receipt.");
  const amount = Number(amt[1].replace(/,/g, ""));
  // period: "month of January 2024 to March 2024", "for Jan-2024", "from 01/04/2026 to 30/06/2026"
  let months = 1, from = "", to = "";
  const range = t.match(/(?:month|months|period)\s+of\s+([A-Za-z]{3,9})[\s,-]*(\d{4})?\s*(?:to|-|–|till)\s*([A-Za-z]{3,9})[\s,-]*(\d{4})/i)
    || t.match(/from\s+([A-Za-z]{3,9})[\s,-]*(\d{4})?\s*(?:to|-|–|till)\s*([A-Za-z]{3,9})[\s,-]*(\d{4})/i);
  const dates = t.match(/from\s+(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*(?:to|-|till)\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i);
  if (range && mIdx(range[1]) >= 0 && mIdx(range[3]) >= 0) {
    const y2 = Number(range[4]), y1 = Number(range[2] || (mIdx(range[1]) > mIdx(range[3]) ? y2 - 1 : y2));
    months = (y2 - y1) * 12 + mIdx(range[3]) - mIdx(range[1]) + 1;
    from = `${y1}-${String(mIdx(range[1]) + 1).padStart(2, "0")}`; to = `${y2}-${String(mIdx(range[3]) + 1).padStart(2, "0")}`;
  } else if (dates) {
    months = (Number(dates[6]) - Number(dates[3])) * 12 + Number(dates[5]) - Number(dates[2]) + 1;
    from = `${dates[3]}-${dates[2].padStart(2, "0")}`; to = `${dates[6]}-${dates[5].padStart(2, "0")}`;
  } else {
    const one = t.match(/(?:month of|for)\s+([A-Za-z]{3,9})[\s,-]*(\d{4})/i);
    if (one && mIdx(one[1]) >= 0) from = to = `${one[2]}-${String(mIdx(one[1]) + 1).padStart(2, "0")}`;
  }
  if (!(months >= 1 && months <= 24)) months = 1;
  const landlord = (t.match(/I,?\s+((?:Mr|Mrs|Ms|Dr|Shri|Smt)\.?\s*[A-Z][A-Za-z .]+?)\s*(?:\(|,|hereby)/) || t.match(/Name of the (?:owner|landlord)[^:]*:\s*((?:Mr|Mrs|Ms|Dr|Shri|Smt)?\.?\s*[A-Z][A-Za-z .]+)/i) || [])[1]?.trim() || "";
  const landlordPan = (t.match(/PAN(?:\s*(?:No|Number)\.?)?\s*[:.\-]?\s*([A-Z]{5}\d{4}[A-Z])\b/) || t.match(/\b([A-Z]{3}P[A-Z]\d{4}[A-Z])\b/) || [])[1] || "";
  const city = (t.match(METROS) || [])[0] || "";
  return { kind: "rent", amount, months, monthly: Math.round(amount / months), from, to, landlord, landlordPan, metro: !!city, city };
}

// Several receipts → yearly figures. Months are counted once each, so overlapping receipts don't double up.
export function combineRent(receipts) {
  const seen = new Set();
  let total = 0;
  for (const r of receipts) {
    const before = seen.size; let span = 0;
    if (r.from && r.to) {
      let [y, m] = r.from.split("-").map(Number);
      const [y2, m2] = r.to.split("-").map(Number);
      for (let k = 0; k < 24 && (y < y2 || (y === y2 && m <= m2)); k++) { seen.add(`${y}-${m}`); span++; m++; if (m > 12) { m = 1; y++; } }
    }
    total += span ? r.amount * (seen.size - before) / span : r.amount;
  }
  const months = seen.size || receipts.reduce((a, r) => a + r.months, 0);
  return { total, months: Math.min(12, months), monthly: months ? Math.round(total / months) : 0 };
}
