# Smogwise 🌫️ — a GenAI winter-smog planner for families and communities

Smogwise helps households get through severe winter smog and urban air pollution. It combines **live air-quality forecasts**, a **transparent exposure model**, and a **Google Gemini assistant** to suggest low-emission daily routines, indoor air-quality hacks and sustainable alternatives tailored to the user's **location and lifestyle**. It also explains the **direct impact** of every choice, both on what the family breathes and on what they put into the air.

> **Live demo:** [smogwise-xi.vercel.app](https://smogwise-xi.vercel.app/) · **Demo video:** [drive.google.com/file/d/1hIdnPIKcnVn4l06dLZogI4Pv0xdbC8GX/view?usp=sharing](https://drive.google.com/file/d/1hIdnPIKcnVn4l06dLZogI4Pv0xdbC8GX/view?usp=sharing)

---

## The problem

Every winter, cities across South Asia and beyond (Delhi, Lahore, Dhaka, Kathmandu, Ulaanbaatar…) sit under smog that reaches 10–25× the WHO guideline. Families get an AQI number but not a plan. What should *my* family do *today*, given our home, our commute, our kids and grandparents, and our budget? And which of our own habits make the street's air worse?

## What Smogwise does

| Feature                                      | What it does                                                                                                                                                                                                                               | Why it matters                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **Live air quality**                   | City search or GPS → current PM2.5/PM10, India AQI (CPCB, computed from 24-h averages) or US AQI                                                                                                                                          | Real numbers for *your* location, no API key needed                               |
| **36-hour forecast chart**             | Interactive hourly PM2.5 chart with the WHO line and the **cleanest 3-hour daytime window** highlighted                                                                                                                              | Tells families *when* to go outside, not just *whether*                         |
| **"What your family breathes"**        | Stacked bars per adult, child and elder showing where the daily dose comes from (outdoors, commute, indoors, asleep), before vs after the plan                                                                                             | Shows that indoor air is usually most of the dose, so the cheapest fixes are inside |
| **Personal plan with live impact**     | ~15 actions filtered to the household (N95, sealing gaps, HEPA or DIY box-fan filter, recirculating car air, metro, carpool, no leaf burning…). Each shows its own effect: `adult −23%`, `−15.7 kg CO₂/wk`, `cleaner street air` | Every choice comes with its direct, quantified impact                               |
| **Clean Air Score**                    | 0–100 ring that rises as the plan covers more of the avoidable exposure and emissions                                                                                                                                                     | Light gamification that motivates action                                            |
| **Forecast-aware routine**             | Five time slots (peak smog → cleanest window → sleep zone), adapted to AQI level, kids, elders, sensitive members, heating, cooking and commute                                                                                          | A low-exposure day, hour by hour                                                    |
| **🤖 AI plan for today**               | One click → Gemini returns a **structured JSON plan** (slots, sustainable swaps with impact, warning signs) rendered as cards                                                                                                       | Personalised beyond the rules engine                                                |
| **🤖 Chat assistant**                  | Streaming Gemini chat that knows the profile, live forecast and chosen plan                                                                                                                                                                | Ask anything: "Can my kids play outside at 5?"                                      |
| **📷 Photo understanding**             | Attach a photo of a purifier label, mask, window or AQI-app screenshot; Gemini analyses it                                                                                                                                                 | "Is this purifier big enough for my bedroom?"                                       |
| **🌐 Web grounding**                   | Optional Google Search grounding for local rules, school closures and prices, with source links                                                                                                                                            | Up-to-date, cited local information                                                 |
| **🗣️ Voice & 11 languages**          | Speak questions (Web Speech API), hear answers read aloud, and get replies in English, Hindi, Bengali, Punjabi, Urdu, Marathi, Tamil, Telugu, Nepali, Mandarin or Mongolian                                                                | Accessible to grandparents and non-English speakers                                 |
| **Community actions**                  | Guard heaters, leaf-burning, school-run carpools, AQI-based school policy, dust control, shared monitors, each with **"Draft it with the assistant"**                                                                                | Fixes the sources one household can't fix alone                                     |
| **Indoor hacks + purifier calculator** | Room size → required CADR (m³/h and CFM); myth-busting (houseplants don't clean air)                                                                                                                                                     | Practical, cheap and honest                                                         |
| **Share / print**                      | Native share, copy, download `.txt`, print-to-PDF of the family plan                                                                                                                                                                     | Gets the plan onto the family WhatsApp and the fridge                               |

Everything else works without AI: if the Gemini key is missing, the app runs in **demo mode** and all calculations, forecasts and routines still work.

## Architecture

```
Browser (public/)                                 Server (no dependencies)
┌─────────────────────────────────────┐         ┌───────────────────────────────┐
│ index.html + styles.css             │         │ api/assist.js  (Vercel)       │
│ js/app.js   UI, chat, voice, share  │  POST   │ server.js      (Node/Cloud Run)│
│ js/model.js exposure & CO₂ model    ├────────►│   └─ lib/gemini.js            │
│ js/air.js   Open-Meteo client       │ NDJSON  │        validation, rate limit │
└───────┬─────────────────────────────┘ stream  │        prompt (lib/prompt.js) │
        │ fetch (CORS, no key)                  └──────────────┬────────────────┘
        ▼                                                      ▼
  Open-Meteo Air Quality + Geocoding (CAMS)     Google Gemini API (streamGenerateContent,
                                                 JSON mode, vision, Google Search grounding)
```

- **The API key never reaches the browser.** The server builds the Gemini request, validates input (message count and length, image type and size, language allow-list) and rate-limits per IP.
- **Streaming:** Gemini SSE is translated into a simple NDJSON event stream (`delta`, `sources`, `plan`, `note`, `error`, `done`).
- **The model is pure and tested:** `public/js/model.js` has no DOM code, and `tests/` cover AQI breakpoints, exposure maths, CO₂, scoring, the window finder and request validation.
- **Zero runtime dependencies:** `node server.js` is all you need.

## Run locally

```bash
git clone https://github.com/<you>/smogwise.git
cd smogwise
cp .env.example .env          # paste your key from https://aistudio.google.com/apikey
npm start                     # → http://localhost:8080
npm test                      # unit tests (Node 18+)
```

## Deploy

**Vercel (recommended, free):** import the repo at vercel.com/new → Framework preset **Other** → add environment variable `GEMINI_API_KEY` → Deploy. `public/` is served statically and `api/*.js` become serverless functions.

**Google Cloud Run:**

```bash
gcloud run deploy smogwise --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars GEMINI_API_KEY=YOUR_KEY
```

**Render / Railway:** new Web Service → build command *(none)* → start command `npm start` → add `GEMINI_API_KEY`.

| Variable           | Required                          | Default                           |
| ------------------ | --------------------------------- | --------------------------------- |
| `GEMINI_API_KEY` | yes, for AI (otherwise demo mode) | —                                |
| `GEMINI_MODEL`   | no                                | `gemini-flash-latest`           |
| `RATE_LIMIT`     | no                                | `30` requests per IP per 10 min |

## How the numbers are worked out

- **AQI ↔ PM2.5:** CPCB National AQI breakpoints (India) and US EPA 2024 PM2.5 breakpoints. Live India AQI = max(PM2.5, PM10 sub-index) on 24-h averages.
- **Cigarette equivalence:** Berkeley Earth rule of thumb, 22 µg/m³ PM2.5 for 24 h ≈ 1 cigarette. **WHO 24-h guideline:** 15 µg/m³.
- **Indoor/outdoor ratio:** 0.8 draughty, 0.55 sealed (0.6 / 0.5 after sealing gaps). HEPA purifier ×0.35, DIY box-fan filter ×0.6. Wood heating ×1.4, biomass cooking ×1.5, incense/coils ×1.15.
- **Masks:** well-fitted N95 counted as 70% effective in real use (children 50%).
- **Commute vs background air:** car 0.9 (0.5 recirculating), two-wheeler 1.5, bus 1.1, metro 0.6, walk/cycle 1.2.
- **CO₂ per passenger-km:** car 0.17 kg, two-wheeler 0.05, bus 0.04, metro 0.03. Smog season = 12 weeks.

These are transparent planning estimates, not measurements or medical advice.

## Responsible AI

- The assistant is instructed never to diagnose and to send people to urgent care for red-flag symptoms (breathlessness, chest pain, bluish lips).
- It must not invent forecasts. It only uses the live numbers passed in context or cited web results.
- Model output is rendered as escaped text, so no HTML from the model is injected, and only `https://` source links are shown.
- Profiles stay in the user's browser (`localStorage`). The server stores nothing.

## Tech

Vanilla JS (ES modules), CSS, SVG charts · Node 18+ · Google Gemini API · Open-Meteo Air Quality & Geocoding APIs (CAMS data) · Web Speech API · Vercel / Cloud Run.

## License

MIT. Air-quality data © Open-Meteo / Copernicus Atmosphere Monitoring Service (CC BY 4.0).
