// Server-side bridge to the Google Gemini API. The API key never reaches the browser.
// Protocol to the browser: newline-delimited JSON events
//   {"t":"delta","v":"text"} | {"t":"sources","v":[{title,uri}]} | {"t":"plan","v":{...}}
//   {"t":"note","v":"..."}   | {"t":"error","v":"message"}      | {"t":"done"}
import { chatInstruction, planInstruction, LANGUAGES } from "./prompt.js";

const API = "https://generativelanguage.googleapis.com/v1beta/models";
const MODEL = () => process.env.GEMINI_MODEL || "gemini-flash-latest";
const KEY = () => process.env.GEMINI_API_KEY || "";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const LIMIT = { messages: 24, text: 4000, context: 6000, image: 5_600_000 };

/* ---------- best-effort rate limiting (per server instance) ---------- */
const hits = new Map();
export function rateLimited(ip, max = Number(process.env.RATE_LIMIT || 30), windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}

/* ---------- validation ---------- */
export function validate(body) {
  if (!body || typeof body !== "object") return { error: "Request body must be JSON." };
  const mode = body.mode === "plan" ? "plan" : "chat";
  const context = String(body.context || "").slice(0, LIMIT.context);
  const language = LANGUAGES.includes(body.language) ? body.language : "English";
  const raw = Array.isArray(body.messages) ? body.messages.slice(-LIMIT.messages) : [];
  const messages = raw
    .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
    .map(m => ({ role: m.role, text: m.text.slice(0, LIMIT.text) }));
  if (mode === "chat" && (!messages.length || messages[messages.length - 1].role !== "user"))
    return { error: "The last message must be from the user." };
  let image = null;
  if (body.image && typeof body.image === "object") {
    if (!IMAGE_TYPES.has(body.image.mimeType)) return { error: "Images must be JPEG, PNG or WebP." };
    if (typeof body.image.data !== "string" || body.image.data.length > LIMIT.image) return { error: "Image is too large (max ~4 MB)." };
    image = { mimeType: body.image.mimeType, data: body.image.data };
  }
  return { mode, context, language, messages, image, search: body.search === true };
}

/* ---------- Gemini request building ---------- */
function buildContents(messages, image) {
  return messages.map((m, i) => {
    const parts = [{ text: m.text }];
    if (image && i === messages.length - 1) parts.unshift({ inline_data: { mime_type: image.mimeType, data: image.data } });
    return { role: m.role === "assistant" ? "model" : "user", parts };
  });
}

// Try the configured model first; if Google says it's overloaded, rate-limited or missing, fall back to others.
const FALLBACKS = ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"];
async function callGemini(path, payload, signal) {
  const models = [...new Set([MODEL(), ...FALLBACKS])];
  let res;
  for (const m of models) {
    res = await fetch(`${API}/${m}:${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY() },
      body: JSON.stringify(payload),
      signal
    });
    if (res.status === 400 && payload.generationConfig?.thinkingConfig) {
      // Older models don't accept thinkingLevel: retry this model without it.
      const { thinkingConfig, ...gc } = payload.generationConfig;
      payload = { ...payload, generationConfig: gc };
      res = await fetch(`${API}/${m}:${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": KEY() },
        body: JSON.stringify(payload),
        signal
      });
    }
    if (![404, 429, 500, 503].includes(res.status)) return res;
    console.warn(`Gemini ${m} returned ${res.status}, trying next model`);
  }
  return res;
}

async function errorText(res) {
  try { const j = await res.json(); return j?.error?.message || res.statusText; } catch { return res.statusText; }
}

function friendly(status, msg) {
  if (status === 503 || status === 500) return "Google's Gemini servers are overloaded right now. Try again in a minute.";
  if (status === 429) return "The AI service is busy or the free quota is used up. Try again in a minute.";
  if (status === 400 && /api key/i.test(msg)) return "The server's Gemini API key is invalid. Check GEMINI_API_KEY.";
  if (status === 403) return "The Gemini API key doesn't have access to this model. Check GEMINI_API_KEY / GEMINI_MODEL.";
  if (status === 404) return `Model "${MODEL()}" was not found. Set GEMINI_MODEL to an available model.`;
  return "The AI service returned an error. Please try again.";
}

/* ---------- Demo mode (no key configured) ---------- */
async function demo(v, send) {
  const last = v.messages[v.messages.length - 1]?.text || "";
  if (v.mode === "plan") {
    send({ t: "note", v: "Demo mode: add GEMINI_API_KEY on the server for a real AI plan." });
    send({ t: "plan", v: {
      headline: "Demo plan: protect the bedroom overnight, shift outdoor time to the cleanest window, and mask on the commute.",
      slots: [
        { time: "6–9 am", title: "Peak smog", actions: ["Keep windows shut", "Indoor yoga instead of a walk", "N95 for the school run"], why: "Morning inversions trap the most smoke near the ground." },
        { time: "12–3 pm", title: "Cleanest window", actions: ["Errands and short outdoor play", "Air the house for 10 minutes"], why: "The boundary layer is highest and PM2.5 usually lowest." },
        { time: "5–9 pm", title: "Smog returns", actions: ["Windows shut by sunset", "Lids on, exhaust fan on while cooking"], why: "Evening cooling and traffic push levels back up." },
        { time: "9 pm–6 am", title: "Sleep zone", actions: ["Purifier or box-fan filter in the bedroom, door shut"], why: "Eight protected hours cut the daily dose more than anything else." }
      ],
      swaps: [{ swap: "Metro instead of car twice a week", impact: "≈ 3.8 kg CO₂ less a week" }],
      watch: ["Night-time coughing or wheezing in sensitive members"]
    } });
    return;
  }
  const text = `### Demo mode\nThe server has no **GEMINI_API_KEY**, so this is a canned reply. Add a key (free from Google AI Studio) and redeploy to get real, personalised answers.\n\nYou asked: *${last.slice(0, 160)}*\n\n- Keep windows shut until the cleanest hours\n- Put a purifier or box-fan filter in the bedroom\n- Wear a sealed N95 for any time outdoors`;
  for (const chunk of text.match(/.{1,40}/gs)) { send({ t: "delta", v: chunk }); await new Promise(r => setTimeout(r, 25)); }
}

/* ---------- Main entry ---------- */
export async function handleAssist(body, send, signal) {
  const v = validate(body);
  if (v.error) { send({ t: "error", v: v.error }); return; }
  if (!KEY()) { await demo(v, send); send({ t: "done" }); return; }

  if (v.mode === "plan") {
    const payload = {
      systemInstruction: { parts: [{ text: planInstruction(v.context, v.language) }] },
      contents: [{ role: "user", parts: [{ text: "Make today's plan for my household." }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } }
    };
    const res = await callGemini("generateContent", payload, signal);
    if (!res.ok) { const m = await errorText(res); console.error("Gemini plan error", res.status, m); send({ t: "error", v: friendly(res.status, m) }); return; }
    const j = await res.json();
    const txt = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
    try {
      const plan = JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, ""));
      send({ t: "plan", v: plan });
    } catch { send({ t: "error", v: "The AI returned a plan I couldn't read. Please try again." }); }
    send({ t: "done" });
    return;
  }

  const payload = {
    systemInstruction: { parts: [{ text: chatInstruction(v.context, v.language) }] },
    contents: buildContents(v.messages, v.image),
    generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } }
  };
  if (v.search) payload.tools = [{ google_search: {} }];

  let res = await callGemini("streamGenerateContent?alt=sse", payload, signal);
  if (!res.ok && v.search && (res.status === 400 || res.status === 403 || res.status === 429)) {
    delete payload.tools;
    send({ t: "note", v: "Web search isn't available for this API key, so this answer doesn't use it." });
    res = await callGemini("streamGenerateContent?alt=sse", payload, signal);
  }
  if (!res.ok) { const m = await errorText(res); console.error("Gemini chat error", res.status, m); send({ t: "error", v: friendly(res.status, m) }); return; }

  const sources = new Map();
  let gotText = false, finish = "", blocked = "", streamErr = null;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      if (ev.error) { streamErr = ev.error; continue; }
      if (ev.promptFeedback?.blockReason) blocked = ev.promptFeedback.blockReason;
      const cand = ev.candidates?.[0];
      if (cand?.finishReason) finish = cand.finishReason;
      const text = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
      if (text) { gotText = true; send({ t: "delta", v: text }); }
      for (const c of cand?.groundingMetadata?.groundingChunks || []) {
        if (c.web?.uri && /^https:\/\//.test(c.web.uri)) sources.set(c.web.uri, c.web.title || c.web.uri);
      }
      if (cand?.finishReason === "MAX_TOKENS") send({ t: "note", v: "Answer cut short. Ask me to continue." });
      if (cand?.finishReason === "SAFETY") send({ t: "note", v: "Part of the answer was withheld by the safety filter." });
    }
  }
  if (!gotText) {
    console.error("Gemini returned no text", { finish, blocked, error: streamErr });
    let msg = "The AI didn't return an answer. Please try again.";
    if (streamErr) msg = friendly(streamErr.code || 500, streamErr.message || "");
    else if (blocked || finish === "SAFETY") msg = "The AI's safety filter blocked this answer. Try rephrasing the question.";
    else if (finish === "MAX_TOKENS") msg = "The AI ran out of space before answering. Try a shorter or more specific question.";
    send({ t: "error", v: msg });
    return;
  }
  if (sources.size) send({ t: "sources", v: [...sources].slice(0, 6).map(([uri, title]) => ({ uri, title })) });
  send({ t: "done" });
}
