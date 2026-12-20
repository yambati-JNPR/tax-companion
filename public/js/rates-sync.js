// Keeps the dollar-rate table ready (see foreign.js): the copy that ships with the app, then months downloaded earlier,
// then, only when the open return needs a finished month that neither has, a fresh copy through the local server.
import { store } from "./store.js";
import { today } from "./calendar.js";
import { setRates, monthEnds, missingMonths, needsFill } from "./foreign.js";

const KEY = "itr-companion:sbi-usd:v1";
const tried = new Set(); // months already asked for since the page was opened
let ready = false, busy = false;

const fill = () => { if (needsFill(store.ret)) store.update(() => {}, "SBI dollar rates filled in"); };

export async function startRates() {
  try { setRates((await (await fetch("data/sbi-usd.json")).json()).months); } catch { /* rates can still be typed */ }
  try { setRates(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* nothing saved */ }
  ready = true;
  store.subscribe(check);
  check();
}

async function check() {
  if (!ready || busy) return;
  busy = true;
  try {
    fill();
    const need = missingMonths(store.ret, today()).filter((m) => !tried.has(m));
    if (!need.length) return;
    need.forEach((m) => tried.add(m));
    const res = await fetch("/api/sbi-usd", { headers: { "x-itr-companion": "1" } });
    if (!res.ok) return;
    const months = monthEnds(await res.text());
    setRates(months);
    try { localStorage.setItem(KEY, JSON.stringify(months)); } catch { /* fetched again next time */ }
    fill();
  } catch { /* offline: the field says which day's rate to type */ } finally { busy = false; }
}
