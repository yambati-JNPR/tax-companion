// Local-only server: binds to 127.0.0.1, serves ./public and the original PDFs named in config.json.
// No data is ever sent anywhere; your return data stays in the browser's localStorage and in files you export.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, "public");
const cfgPath = path.join(root, "config.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const PORT = Number(process.env.PORT || cfg.port || 4317);

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".png": "image/png",
};

function sendFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end("Not found"); return; }
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    const headers = { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Number(range[2]) : st.size - 1;
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...headers, "Accept-Ranges": "bytes", "Content-Length": st.size });
      fs.createReadStream(file).pipe(res);
    }
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = decodeURIComponent(url.pathname);
  const pdf = /^\/pdf\/(act|rules2026|rules1962|finance)\.pdf$/.exec(p);
  if (pdf) {
    const file = cfg.pdfs?.[pdf[1]];
    if (!file) { res.writeHead(404); res.end("PDF path not set in config.json"); return; }
    return sendFile(req, res, file);
  }
  // Document → text, all on this computer. PDFs: poppler's pdftotext, or on-device OCR when the PDF is a scan.
  // Images: on-device OCR (Apple Vision, tools/ocr.swift). Word / RTF: macOS textutil. Files go to a private temp
  // folder and are deleted straight away. Only same-origin requests with the app's header are accepted.
  if (p === "/api/pdf-text" || p === "/api/extract") {
    const origin = req.headers.origin;
    const okOrigin = !origin || origin === `http://127.0.0.1:${PORT}` || origin === `http://localhost:${PORT}`;
    const okHost = /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || "");
    if (req.method !== "POST" || req.headers["x-itr-companion"] !== "1" || !okOrigin || !okHost) { res.writeHead(403); res.end(); return; }
    const chunks = []; let size = 0, aborted = false;
    req.on("data", (c) => { size += c.length; if (size > 25 * 1024 * 1024) { aborted = true; res.writeHead(413); res.end("File too large (25 MB max)"); req.destroy(); } else chunks.push(c); });
    req.on("end", () => {
      if (aborted) return;
      const name = String(req.headers["x-filename"] || "file.pdf");
      const ext = p === "/api/pdf-text" ? "pdf" : (name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
      const pw = String(req.headers["x-pdf-password"] || "").slice(0, 64);
      extract(Buffer.concat(chunks), ext, pw, (status, text, method) => {
        res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "x-extract-method": method || "" });
        res.end(text);
      });
    });
    return;
  }
  if (p === "/api/config") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ pdfs: Object.fromEntries(Object.entries(cfg.pdfs || {}).map(([k, v]) => [k, fs.existsSync(v)])) }));
    return;
  }
  const file = path.normalize(path.join(pub, p === "/" ? "index.html" : p));
  if (!file.startsWith(pub)) { res.writeHead(403); res.end(); return; }
  sendFile(req, res, file);
});

// ---------------------------------------------------------------- text extraction
const IMAGE_EXT = ["png", "jpg", "jpeg", "heic", "heif", "tif", "tiff", "gif", "bmp", "webp"];
const WORD_EXT = ["doc", "docx", "rtf", "odt"];
const ocrBin = path.join(root, "tools", "bin", "ocr");
let ocrBuilding = null;
// Build the OCR tool on first use (about 20 seconds; needs Xcode command-line tools).
function withOcr(cb) {
  if (fs.existsSync(ocrBin)) return cb(null);
  if (!ocrBuilding) {
    ocrBuilding = new Promise((resolve) => {
      fs.mkdirSync(path.dirname(ocrBin), { recursive: true });
      execFile("swiftc", ["-O", path.join(root, "tools", "ocr.swift"), "-o", ocrBin], { timeout: 180000 }, (err) => resolve(err));
    });
  }
  ocrBuilding.then((err) => { if (err) ocrBuilding = null; cb(err); });
}
function ocrImages(files, cb) {
  withOcr((err) => {
    if (err) return cb(501, "Reading images needs Apple's command-line tools (run: xcode-select --install).");
    execFile(ocrBin, files, { timeout: 120000, maxBuffer: 20 * 1024 * 1024 }, (e, out) => (e ? cb(422, "Could not read text from this image.") : cb(200, out, "ocr")));
  });
}
function extract(buf, ext, pw, done) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "itrc-"));
  const finish = (status, text, method) => { fs.rmSync(dir, { recursive: true, force: true }); done(status, text, method); };
  if (ext === "pdf") {
    // Some downloads put a few hundred bytes before "%PDF-". The e-filing portal's "Filled_ITR_….pdf" is one:
    // a Java-serialized wrapper with the HTTP headers comes first. PDF readers look for the marker in the first
    // 1 KB, so do the same and drop whatever comes before it.
    const start = buf.subarray(0, 1024).indexOf("%PDF-");
    if (start < 0) {
      const hint = buf.subarray(0, 2).equals(Buffer.from([0xac, 0xed])) ? " (it is wrapped in Java data and no PDF was found inside: download it again from the portal)"
        : /^\s*</.test(buf.subarray(0, 64).toString()) ? " (it is a web page: the download probably failed or the session expired)" : "";
      return finish(400, `This file is not a PDF${hint}.`);
    }
    const file = path.join(dir, "in.pdf");
    fs.writeFileSync(file, start > 0 ? buf.subarray(start) : buf, { mode: 0o600 });
    // Password-protected PDFs (AIS / TIS / 26AS): the password comes in a header and goes straight to poppler as an
    // argument (no shell). It is never stored or logged.
    const pwArgs = pw ? ["-upw", pw] : [];
    execFile("pdftotext", ["-layout", "-enc", "UTF-8", ...pwArgs, file, "-"], { timeout: 30000, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && /password/i.test(String(stderr))) return finish(401, pw ? "Wrong password for this PDF." : "This PDF is password-protected.");
      if (err) return finish(err.code === "ENOENT" ? 501 : 422, err.code === "ENOENT" ? "pdftotext is not installed (brew install poppler)" : "Could not read this PDF.");
      if (stdout.replace(/\s/g, "").length > 40) return finish(200, stdout, "text");
      // No text layer: a scan. Render the pages (max 20) and read them with OCR.
      execFile("pdftoppm", ["-r", "200", "-png", "-l", "20", ...pwArgs, file, path.join(dir, "page")], { timeout: 120000 }, (e2) => {
        if (e2) return finish(422, "This PDF is a scan and its pages could not be rendered for reading.");
        const pages = fs.readdirSync(dir).filter((f) => /^page-\d+\.png$/.test(f)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))).map((f) => path.join(dir, f));
        ocrImages(pages, finish);
      });
    });
    return;
  }
  if (IMAGE_EXT.includes(ext)) {
    const file = path.join(dir, `in.${ext}`);
    fs.writeFileSync(file, buf, { mode: 0o600 });
    return ocrImages([file], finish);
  }
  if (WORD_EXT.includes(ext)) {
    const file = path.join(dir, `in.${ext}`);
    fs.writeFileSync(file, buf, { mode: 0o600 });
    return execFile("textutil", ["-convert", "txt", "-stdout", file], { timeout: 30000, maxBuffer: 20 * 1024 * 1024 }, (err, out) => (err ? finish(422, "Could not read this document.") : finish(200, out, "word")));
  }
  finish(415, `.${ext || "?"} files can't be read. Use PDF, Excel (.xlsx), CSV, Word or a photo/screenshot.`);
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ITR Companion running at http://127.0.0.1:${PORT}  (local only – Ctrl+C to stop)`);
});
