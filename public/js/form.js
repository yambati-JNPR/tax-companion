// Which return form fits, from rule 164 of the Income-tax Rules, 2026. Business income is outside this app, so the
// answer is ITR-1 or ITR-2; `why` lists what rules ITR-1 out.
import { inScope } from "./engine/compute.js";

const n = (v) => Number(v) || 0;
export function returnForm(ret, summary) {
  const why = [], os = ret.otherSources || {}, b = summary.buckets || {}, scope = inScope(ret), sales = scope.sales || [];
  const bf = ret.capitalGains?.broughtForward || {}, cf = summary.carryForward || {};
  if ((ret.profile?.residency || "ROR") !== "ROR") why.push("you are not an ordinarily resident taxpayer");
  if (summary.totalIncome > 5000000) why.push("your income is above ₹50 lakh");
  if ((ret.houseProperties || []).length > 2) why.push("you own more than two houses");
  if (ret.rsuVests?.length || ret.foreignAssets?.length) why.push("you hold shares or accounts outside India");
  if (ret.foreignIncome?.length || sales.some((t) => t.foreign)) why.push("you have income from outside India");
  if (n(bf.stcl) || n(bf.ltcl) || n(bf.hpLoss) || n(cf.stcl) || n(cf.ltcl) || n(cf.hpLoss)) why.push("you have a loss to carry forward or set off");
  if ((summary.cgTx || []).some((t) => t.category !== "ltcg198")) why.push("you sold something other than long-held listed shares or equity funds");
  else if (n(b.ltcg198) > 125000) why.push("your long-term share gains are above ₹1.25 lakh");
  if (n(os.winnings) || n(os.onlineGames)) why.push("you have winnings taxed at a special rate");
  return { form: why.length ? "ITR-2" : "ITR-1", why };
}
