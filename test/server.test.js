// The local server: bad requests, headers, and how a PDF password is handed over.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { spawn, spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), PORT = 20000 + (process.pid % 20000);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "itrc-test-"));
const start = (port, PATH) => new Promise((ok, no) => { const p = spawn(process.execPath, [path.join(root, "server.js")], { env: { ...process.env, PORT: String(port), PATH, TMPDIR: tmp } }); p.stdout.once("data", () => ok(p)); p.once("exit", () => no(new Error("server stopped"))); });
const ask = (port, p, { headers = {}, method = "GET", body } = {}) => new Promise((ok, no) => { const q = http.request({ host: "127.0.0.1", port, path: p, method, headers }, (r) => { const c = []; r.on("data", (d) => c.push(d)); r.on("end", () => ok({ status: r.statusCode, headers: r.headers, text: Buffer.concat(c).toString() })); }); q.on("error", no); q.end(body); });
const post = (port, pw, body) => ask(port, "/api/extract", { method: "POST", headers: { "x-itr-companion": "1", "x-filename": "a.pdf", ...(pw ? { "x-pdf-password": pw } : {}) }, body });
// a one-page PDF with one line of text
function pdf(line) {
  const body = `BT /F1 12 Tf 40 700 Td (${line}) Tj ET`;
  const obj = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${body.length}>>stream\n${body}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let s = "%PDF-1.4\n"; const at = obj.map((o, i) => { const x = s.length; s += `${i + 1} 0 obj${o}endobj\n`; return x; }); const x = s.length;
  return Buffer.from(`${s}xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
}
let srv; before(async () => { srv = await start(PORT, process.env.PATH); }); after(() => { srv.removeAllListeners("exit"); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("bad requests get an error and the server keeps running", async () => {
  assert.equal((await ask(PORT, "/%")).status, 400); assert.equal((await ask(PORT, "//")).status < 500, true);
  assert.equal((await ask(PORT, "/index.html", { headers: { Range: "bytes=99999999-" } })).status, 416);
  assert.equal((await ask(PORT, "/index.html", { headers: { Range: "bytes=0-99999999" } })).status, 206);
  assert.ok([403, 404].includes((await ask(PORT, "/..%2fserver.js")).status)); assert.equal((await ask(PORT, "/")).status, 200);
});
test("other host names are refused, and the page may only run its own scripts", async () => {
  assert.equal((await ask(PORT, "/", { headers: { Host: "evil.example" } })).status, 403);
  const csp = (await ask(PORT, "/")).headers["content-security-policy"];
  assert.match(csp, /script-src 'self';/); assert.match(csp, /default-src 'none'/); assert.ok(!/<script(?![^>]*src=)/.test(fs.readFileSync(path.join(root, "public/index.html"), "utf8")));
  assert.match(JSON.parse((await ask(PORT, "/api/config")).text).disk, /^(on|off|unknown)$/);
  assert.equal((await ask(PORT, "/api/extract", { method: "POST" })).status, 403);
  assert.equal((await ask(PORT, "/api/sbi-usd")).status, 403);
});
test("a PDF password goes to qpdf on standard input, never on a command line", async () => {
  const bin = path.join(tmp, "bin"), log = path.join(tmp, "args"); fs.mkdirSync(bin);
  const sh = (name, then) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\n${then}\n`, { mode: 0o755 });
  sh("qpdf", `read pw; [ "$pw" = "abcpk1234q01011990" ] || { echo "invalid password" >&2; exit 2; }; cp "$3" "$4"`);
  sh("pdftotext", "echo 'forty characters of text so that it is not taken for a scan'");
  const p = await start(PORT + 1, `${bin}:/usr/bin:/bin`);
  try {
    assert.equal((await post(PORT + 1, "abcpk1234q01011990", pdf("x"))).status, 200); assert.equal((await post(PORT + 1, "wrongsecret", pdf("x"))).status, 401);
    const seen = fs.readFileSync(log, "utf8"); assert.match(seen, /qpdf .*--decrypt/); assert.ok(!/abcpk1234q|wrongsecret/.test(seen), seen);
  } finally { p.removeAllListeners("exit"); p.kill(); }
});
const real = ["qpdf", "pdftotext"].every((c) => spawnSync(c, ["--version"]).error === undefined);
test("a real password-protected PDF", { skip: !real && "needs qpdf and poppler" }, async () => {
  const a = path.join(tmp, "a.pdf"), b = path.join(tmp, "b.pdf"); fs.writeFileSync(a, pdf("Annual Information Statement Financial Year 2026-27 Salary 48,00,000"));
  spawnSync("qpdf", ["--encrypt", "secret12", "owner", "256", "--", a, b]); const locked = fs.readFileSync(b);
  assert.equal((await post(PORT, "", locked)).status, 401); assert.equal((await post(PORT, "nope", locked)).status, 401);
  const r = await post(PORT, "secret12", locked); assert.equal(r.status, 200); assert.match(r.text, /48,00,000/);
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => /^itrc-/.test(f)), [], "the unlocked copy is gone");
});
