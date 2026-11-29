// Zero-dependency Node server for local dev, Google Cloud Run, Render or Railway.
// Serves /public and the same /api routes as the Vercel functions.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handleAssist, rateLimited } from "./lib/gemini.js";

// Load .env for local development (no dependency needed).
try {
  const env = await readFile(new URL("./.env", import.meta.url), "utf8");
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch { /* no .env */ }

const ROOT = fileURLToPath(new URL("./public", import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const SECURITY = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "SAMEORIGIN" };

function readBody(req, limit = 7_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too_large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY });
      res.end(JSON.stringify({ ok: true, ai: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL || "gemini-flash-latest" }));
      return;
    }
    if (url.pathname === "/api/assist") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }); res.end(); return; }
      const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "anon";
      res.writeHead(rateLimited(ip) ? 429 : 200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", ...SECURITY });
      const send = ev => res.write(JSON.stringify(ev) + "\n");
      if (res.statusCode === 429) { send({ t: "error", v: "Too many requests. Wait a few minutes and try again." }); res.end(); return; }
      let body = null;
      try { body = JSON.parse(await readBody(req)); } catch (e) { send({ t: "error", v: e.message === "too_large" ? "Request too large." : "Invalid JSON." }); res.end(); return; }
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });
      try { await handleAssist(body, send, ac.signal); }
      catch (e) { if (e.name !== "AbortError") { console.error(e); send({ t: "error", v: "Server error. Please try again." }); } }
      res.end();
      return;
    }
    // Static files
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (p.endsWith("/")) p += "index.html";
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    const s = await stat(file).catch(() => null);
    const target = s && s.isFile() ? file : join(ROOT, "index.html");
    const data = await readFile(target);
    res.writeHead(200, { "Content-Type": TYPES[extname(target)] || "application/octet-stream", "Cache-Control": "public, max-age=300", ...SECURITY });
    res.end(data);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(PORT, () => {
  console.log(`Smogwise running on http://localhost:${PORT}  (AI: ${process.env.GEMINI_API_KEY ? "Gemini " + (process.env.GEMINI_MODEL || "gemini-flash-latest") : "demo mode — set GEMINI_API_KEY"})`);
});