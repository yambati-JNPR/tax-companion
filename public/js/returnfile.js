// Backup files: reading, checking and (optionally) encrypting them. Uses the browser's WebCrypto; no DOM.
import { parseAmount } from "./engine/money.js";
import { SHEET_KEYS, fieldsOf, isList, pathOf } from "./sheets.js";
import { getPath, uid } from "./store.js";

const FORMAT = "itr-companion-encrypted", ITERATIONS = 600000;
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyFrom(password, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function encryptReturn(ret, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(password, salt, ITERATIONS), new TextEncoder().encode(JSON.stringify(ret)));
  return JSON.stringify({ format: FORMAT, v: 1, cipher: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) });
}
const parse = (text) => { try { return JSON.parse(text, (k, v) => (k === "__proto__" ? undefined : v)); } catch { throw new Error("This is not a backup made by this app."); } };
export const isEncrypted = (o) => o?.format === FORMAT;
export async function decryptReturn(box, password) {
  if (box.v !== 1 || !(box.iterations >= 100000 && box.iterations <= 5000000)) throw new Error("This backup was made by a different version of the app.");
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, await keyFrom(password, unb64(box.salt), box.iterations), unb64(box.data));
    return parse(new TextDecoder().decode(plain));
  } catch { throw new Error("Wrong password, or the file is damaged."); }
}
export const readReturnFile = parse;

// Throws with the reason if the file can't be a return; gives rows an id where one is missing.
export function checkReturn(ret) {
  const obj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!obj(ret) || !obj(ret.profile)) throw new Error("This is not a backup made by this app.");
  if (!/^20\d\d-\d\d$/.test(ret.profile.taxYear || "")) throw new Error("The file does not say which tax year it is for.");
  const bad = [];
  const amount = (v, label) => { if (parseAmount(v) === null) bad.push(`${label}: "${String(v).slice(0, 20)}"`); };
  for (const key of SHEET_KEYS) {
    const num = fieldsOf(key).filter((f) => f.type === "money" || f.type === "number");
    if (!isList(key)) { for (const f of num) amount(getPath(ret, f.key), f.label); continue; }
    const list = getPath(ret, pathOf(key));
    if (list == null) continue;
    if (!Array.isArray(list) || !list.every(obj)) throw new Error(`The file is damaged: "${pathOf(key)}" is not a list.`);
    const seen = new Set();
    for (const it of list) {
      if (typeof it.id !== "string" || !it.id || seen.has(it.id)) it.id = uid();
      seen.add(it.id);
      for (const f of num) amount(getPath(it, f.key), f.label);
    }
  }
  if (bad.length) throw new Error(`Not imported: ${bad.length} amount${bad.length > 1 ? "s" : ""} can't be read (${bad.slice(0, 3).join("; ")}).`);
  return ret;
}
