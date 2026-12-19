// Storage, several tabs, change history, backups and imports.
import { test } from "node:test";
import assert from "node:assert/strict";
const mem = new Map();
let full = false;
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { if (full) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; } mem.set(k, String(v)); }, removeItem: (k) => mem.delete(k) };
const KEY = "itr-companion:v2";
let n = 0;
const openTab = async () => (await import(`../public/js/store.js?tab=${++n}`)).store;
const { diffReturn, appendHistory, historyCsv, MAX_ENTRIES } = await import("../public/js/audit.js");
const { encryptReturn, decryptReturn, readReturnFile, isEncrypted, checkReturn } = await import("../public/js/returnfile.js");
const { blankReturn } = await import("../public/js/store.js");
const { form16ToEmployer } = await import("../public/js/importers/form16.js");
const { fromForm16, fromItr, fromRows, applyChanges } = await import("../public/js/proposals.js");
const { readCapitalGainsCsv } = await import("../public/js/importers/csv.js");
const fresh = () => { mem.clear(); full = false; };

test("two tabs: neither loses the other's change, and each keeps its own person", async () => {
  fresh();
  const a = await openTab(); a.renamePerson("Asha");
  const b = await openTab();
  a.update((r) => { r.otherSources.savingsInterest = 100; });
  b.update((r) => { r.otherSources.depositInterest = 200; });
  assert.deepEqual(b.ret.otherSources, { savingsInterest: 100, depositInterest: 200 });
  const priya = b.addPerson("Priya");
  a.update((r) => { r.otherSources.gifts = 300; });
  assert.equal(a.person.name, "Asha");
  b.update((r) => { r.otherSources.gifts = 9; });
  const saved = Object.values(JSON.parse(mem.get(KEY)).people);
  assert.equal(saved.find((p) => p.name === "Asha").returns["2026-27"].otherSources.gifts, 300);
  assert.equal(saved.find((p) => p.name === "Priya").returns["2026-27"].otherSources.gifts, 9);
  a.removePerson(priya.id);
  assert.equal(b.update((r) => { r.otherSources.gifts = 1; }), false, "the person was deleted in the other tab: nothing is written to someone else");
  assert.equal(a.ret.otherSources.gifts, 300);
});
test("damaged storage: a lost pointer is repaired, unreadable data is kept aside", async () => {
  fresh(); mem.set(KEY, JSON.stringify({ current: "gone", people: { a: { id: "a", name: "A", active: "2026-27", returns: {} } } }));
  assert.equal((await openTab()).person.name, "A");
  fresh(); mem.set(KEY, "{broken"); const s = await openTab(); s.update((r) => { r.otherSources.gifts = 1; });
  assert.ok([...mem].some(([k, v]) => k.startsWith(`${KEY}:unreadable-`) && v === "{broken"));
});
test("full storage is reported, not ignored", async () => {
  fresh(); const s = await openTab(); s.renamePerson("X"); full = true; s.update((r) => { r.otherSources.gifts = 1; });
  assert.match(s.saveError, /could not be saved/); full = false; s.update((r) => { r.otherSources.gifts = 2; }); assert.equal(s.saveError, "");
});
test("history: who/what/when, old and new value, only added to, secrets masked", async () => {
  fresh(); const s = await openTab();
  s.update((r) => { r.profile.pan = "ABCPK1234Q"; r.salary.employers.push({ id: "e1", name: "Acme", basic: 100 }); });
  s.update((r) => { r.salary.employers[0].basic = 250; }, "Import: form16.pdf");
  s.refresh(); s.update(() => {}); s.update((r) => { r.guide = { at: "rsu" }; });
  assert.equal(s.history.length, 2, "nothing recorded when no return data changed");
  const e = s.history[1];
  assert.equal(e.source, "Import: form16.pdf"); assert.ok(Date.parse(e.at)); assert.deepEqual(e.changes, [{ field: "salary.employers[Acme].basic", old: 100, new: 250 }]);
  const all = [...mem].filter(([k]) => k.includes("history")).map(([, v]) => v).join();
  assert.ok(!all.includes("ABCPK1234Q") && all.includes("••••••••4Q"));
  s.replace({ profile: { taxYear: "2026-27", pan: "ABCPK1234Q" } }, "Backup restored: x"); s.reset();
  assert.deepEqual(s.history.map((x) => x.source), ["Edited by hand", "Import: form16.pdf", "Backup restored: x", "Cleared this year's data"]);
});
test("history: removing one row is one change; the length limit says what it dropped; CSV can't run formulas", () => {
  const row = (id, sale) => ({ id, description: id, sale });
  assert.deepEqual(diffReturn({ t: [row("a", 1), row("b", 2), row("c", 3)] }, { t: [row("b", 2), row("c", 4)] }).map((c) => c.field), ["t[a]", "t[c].sale"]);
  let log = []; for (let i = 0; i < MAX_ENTRIES + 10; i++) log = appendHistory(log, "x", [{ field: "f", old: i, new: i + 1 }], "t");
  assert.equal(log.length, MAX_ENTRIES); assert.equal(log[0].dropped + log.length - 1, MAX_ENTRIES + 10);
  assert.match(historyCsv([{ at: "t", source: "=HYPERLINK(1)", changes: [{ field: "f", old: -5, new: "+x" }] }]), /"'=HYPERLINK\(1\)","f","-5","'\+x"/);
});
test("backup with a password: opens with it, not without it, and shows nothing", async () => {
  const r = blankReturn("2026-27"); r.profile.pan = "ABCPK1234Q"; r.otherSources.savingsInterest = 4321;
  const text = await encryptReturn(r, "correct horse"); const box = readReturnFile(text);
  assert.ok(isEncrypted(box)); assert.ok(!/ABCPK|4321/.test(text));
  assert.deepEqual(await decryptReturn(box, "correct horse"), JSON.parse(JSON.stringify(r)));
  await assert.rejects(decryptReturn(box, "wrong horse!"), /Wrong password/);
  assert.notEqual(readReturnFile(await encryptReturn(r, "correct horse")).data, box.data);
});
test("backup checks: not a return, unreadable amounts, missing ids, prototype keys", () => {
  for (const t of ["{}", "[]", "null", "x"]) assert.throws(() => checkReturn(readReturnFile(t)), /not a backup/);
  assert.throws(() => checkReturn({ profile: { taxYear: "2026-27" }, capitalGains: { transactions: [{ sale: "5 lakh" }] } }), /Sale value.*5 lakh/);
  assert.throws(() => checkReturn({ profile: { taxYear: "2026-27" }, rsuVests: "x" }), /not a list/);
  const r = checkReturn({ profile: { taxYear: "2026-27" }, rsuVests: [{ id: "a" }, { id: "a" }, {}] });
  assert.equal(new Set(r.rsuVests.map((v) => v.id)).size, 3);
  assert.equal(Object.hasOwn(readReturnFile('{"__proto__":{"x":1},"profile":{}}'), "__proto__"), false);
});
const f16 = (o) => ({ employer: "Acme", tan: "", salary17_1: 3800000, employerNps: 0, perquisites: 0, stockPerquisite: 0, profitsInLieu: 0, professionalTax: 0, exLta: 0, exSpecial: 0, exOther: 0, tds: 1, taxYear: "2026-27", ...o });
test("Form 16: total matches even after a payslip projection; retirement exemptions come across", () => {
  const was = { basic: 2400000, hra: 960000, lta: 60000, bonus: 700000 };
  const e = form16ToEmployer(f16({ exGratuity: 500000, exLeave: 300000 }), was);
  assert.equal(e.basic + e.hra + e.lta + e.bonus + e.otherAllowances, 3800000); assert.equal(e.exemptRetirement, 800000);
  const ret = blankReturn("2026-27"); ret.salary.employers.push({ id: "1", name: "Acme", ...was });
  assert.ok(fromForm16(f16(), ret, "2026-27").notes.some((x) => /3,20,000 more than Form 16/.test(x)));
  const same = form16ToEmployer(f16(), { basic: 1000000, hra: 400000 });
  assert.equal(same.basic, 1000000); assert.equal(same.otherAllowances, 2400000);
});
test("last year's ITR: unread losses and another year's losses never overwrite what is there", () => {
  const ret = blankReturn("2026-27"); ret.capitalGains.broughtForward.stcl = 5000;
  const p = (o) => ({ form: "ITR-2", assessmentYear: "2026-27", taxYear: "2025-26", regime: "new", person: {}, carryForward: { hpLoss: 0, stcl: 0, ltcl: 0, read: true }, ...o });
  const touches = (x) => fromItr(x, ret, "2026-27").changes.filter((c) => c.path?.includes("broughtForward")).length;
  assert.equal(touches(p({ carryForward: { hpLoss: 0, stcl: 0, ltcl: 0, read: false } })), 0);
  assert.equal(touches(p({ taxYear: "2024-25" })), 0);
  assert.equal(touches(p({ carryForward: { hpLoss: 0, stcl: 7000, ltcl: 0, read: true } })), 1);
});
test("CSV: loading the same file twice adds nothing; a bad cell stops it and is named", () => {
  const csv = "description,assetType,acquired,sold,sale,cost\nINFY,listedEquity,2024-05-10,2026-08-20,\"2,50,000\",180000\nINFY,listedEquity,2024-05-10,2026-08-20,\"2,50,000\",180000\n";
  const ret = blankReturn("2026-27");
  assert.equal(applyChanges(ret, fromRows("capitalGains", readCapitalGainsCsv(csv), ret, "x.csv").changes), 2);
  assert.equal(fromRows("capitalGains", readCapitalGainsCsv(csv), ret, "x.csv").changes.filter((c) => c.t === "add").length, 0);
  for (const t of ret.capitalGains.transactions) delete t.receivedInIndia; // rows saved before that column existed
  assert.equal(fromRows("capitalGains", readCapitalGainsCsv(csv), ret, "x.csv").changes.filter((c) => c.t === "add").length, 0);
  assert.throws(() => readCapitalGainsCsv(csv.replace("180000", "1.8 lakh")), /row 2, cost: "1\.8 lakh"/);
  assert.throws(() => readCapitalGainsCsv(csv.replace("listedEquity", "shares")), /row 2, assetType/);
});
