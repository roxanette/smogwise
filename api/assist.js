// Vercel serverless function: POST /api/assist  (streams NDJSON)
import { handleAssist, rateLimited } from "../lib/gemini.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).json({ error: "Use POST" }); return; }
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "anon";
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  const send = ev => res.write(JSON.stringify(ev) + "\n");
  if (rateLimited(ip)) { res.status(429); send({ t: "error", v: "Too many requests. Wait a few minutes and try again." }); res.end(); return; }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });
  try { await handleAssist(body, send, ac.signal); }
  catch (e) { if (e.name !== "AbortError") { console.error(e); send({ t: "error", v: "Server error. Please try again." }); } }
  res.end();
}
