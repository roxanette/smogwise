// Smogwise exposure & emissions model.
// Pure functions only (no DOM) so they can run in the browser and in Node tests.

export const SCALES = {
  IN: {
    name: "India AQI (CPCB)",
    bands: [[50, "Good", "--c0"], [100, "Satisfactory", "--c1"], [200, "Moderate", "--c2"],
            [300, "Poor", "--c3"], [400, "Very poor", "--c4"], [500, "Severe", "--c5"]],
    // [AQI lo, AQI hi, PM2.5 lo, PM2.5 hi] (24-h µg/m³)
    pm: [[0, 50, 0, 30], [51, 100, 31, 60], [101, 200, 61, 90], [201, 300, 91, 120],
         [301, 400, 121, 250], [401, 500, 251, 380]],
    pm10: [[0, 50, 0, 50], [51, 100, 51, 100], [101, 200, 101, 250], [201, 300, 251, 350],
           [301, 400, 351, 430], [401, 500, 431, 600]]
  },
  US: {
    name: "US EPA AQI",
    bands: [[50, "Good", "--c0"], [100, "Moderate", "--c2"], [150, "Unhealthy for sensitive groups", "--c3"],
            [200, "Unhealthy", "--c4"], [300, "Very unhealthy", "--c5"], [500, "Hazardous", "--c5"]],
    // EPA 2024 PM2.5 breakpoints
    pm: [[0, 50, 0, 9], [51, 100, 9.1, 35.4], [101, 150, 35.5, 55.4], [151, 200, 55.5, 125.4],
         [201, 300, 125.5, 225.4], [301, 500, 225.5, 325.4]]
  }
};

export const HEADLINES = [
  "Good air. Open the windows and get outside.",
  "Fine for most people. Sensitive members can carry on but watch for symptoms.",
  "Sensitive members should cut long or hard outdoor activity.",
  "Shorten outdoor time for everyone, especially children and elders.",
  "Keep exercise indoors, mask up outside and run purifiers.",
  "Stay indoors as much as you can and mask for any time outside."
];

export const EF = { car: 0.17, "two-wheeler": 0.05, bus: 0.04, metro: 0.03, walk: 0, none: 0 };
export const SPEED = { car: 22, "two-wheeler": 25, bus: 15, metro: 30, walk: 6, none: 1 };
// In-traffic exposure relative to background (monitor) air: roads run hotter than the city average.
export const COMMUTE_F = { car: 0.9, "two-wheeler": 1.5, bus: 1.1, metro: 0.6, walk: 1.2, none: 0 };
export const MODE_NAME = { car: "car", "two-wheeler": "two-wheeler", bus: "bus", metro: "metro", walk: "walk or cycle", none: "none" };
export const CIG_UGM3 = 22;   // Berkeley Earth: 22 µg/m³ for a day ≈ 1 cigarette
export const WHO_24H = 15;     // WHO 2021 24-h PM2.5 guideline
export const SEASON_WEEKS = 12;

export const DEFAULT_PROFILE = {
  city: "Delhi", lat: 28.6139, lon: 77.209, scale: "IN", aqi: 382, aqiSource: "example",
  adults: 2, kids: 1, elders: 1, sensitive: true,
  windows: "leaky", purifiers: "0", heating: "electric", cooking: "lpg", smoke: true,
  commute: "car", km: 14, wfh: "some", out: 1.5, kidout: 1.5,
  schoolmode: "two-wheeler", schoolmin: 20, budget: "moderate", lang: "English"
};
export const DEFAULT_ACTIONS = ["mask", "seal", "diy", "shift", "nosmoke"];

export function band(aqi, scale) {
  const b = SCALES[scale].bands;
  let i = b.findIndex(x => aqi <= x[0]);
  if (i < 0) i = b.length - 1;
  return { i, label: b[i][1], color: b[i][2], lvl: Math.min(i, 5) };
}

function interp(value, rows, from, to) {
  // rows: [aLo, aHi, cLo, cHi]; from/to pick which pair is input/output
  const v = Math.max(0, value);
  for (const r of rows) {
    if (v <= r[from + 1]) return r[to] + (v - r[from]) * (r[to + 1] - r[to]) / (r[from + 1] - r[from]);
  }
  const r = rows[rows.length - 1];
  return r[to] + (v - r[from]) * (r[to + 1] - r[to]) / (r[from + 1] - r[from]);
}
export const aqiToPm = (aqi, scale) => interp(aqi, SCALES[scale].pm, 0, 2);
export const pmToAqi = (pm, scale) => Math.min(500, Math.round(interp(pm, SCALES[scale].pm, 2, 0)));
export const pm10ToIndiaAqi = pm10 => Math.min(500, Math.round(interp(pm10, SCALES.IN.pm10, 2, 0)));
// CPCB-style AQI from PM only: the higher of the PM2.5 and PM10 sub-indices.
export const indiaAqi = (pm25, pm10) => Math.max(pmToAqi(pm25, "IN"), pm10 == null ? 0 : pm10ToIndiaAqi(pm10));

/** 24-h average PM2.5 a person breathes (µg/m³), split by where it happens. */
export function exposure(P, kind, acts) {
  const C = aqiToPm(P.aqi, P.scale);
  const A = k => acts.has(k);
  let outH, comH, comMode;
  if (kind === "child") {
    outH = +P.kidout || 0;
    comMode = P.schoolmode;
    comH = comMode === "none" ? 0 : ((+P.schoolmin || 0) * 2 / 60);
  } else {
    outH = +P.out || 0;
    comMode = P.commute;
    if (kind === "elder") { comH = 0; outH = Math.min(outH, 1.5); }
    else {
      let mode = comMode;
      if (A("transit") && (mode === "car" || mode === "two-wheeler")) mode = "metro";
      comMode = mode;
      comH = (mode === "none" || P.wfh === "yes") ? 0 : ((+P.km || 0) * 2 / SPEED[mode]);
      let share = P.wfh === "some" ? 0.8 : 1;
      if (A("wfh") && P.wfh !== "yes") share *= 0.6;
      comH *= share;
    }
  }
  const sleepH = kind === "child" ? 10 : 8;
  comH = Math.min(comH, 24 - sleepH);
  outH = Math.min(outH, 24 - sleepH - comH);
  const dayH = Math.max(0, 24 - outH - comH - sleepH);

  let base = P.windows === "leaky" ? (A("seal") ? 0.6 : 0.8) : (A("seal") ? 0.5 : 0.55);
  let src = 1;
  if (P.heating === "wood" && !A("heat")) src *= 1.4;
  if (P.cooking === "biomass" && !A("cook")) src *= 1.5;
  if (P.smoke && !A("nosmoke")) src *= 1.15;
  const nPur = +P.purifiers;
  const bedHasPur = nPur >= 1 || A("purifier");
  const bedPur = bedHasPur ? 0.35 : (A("diy") ? 0.6 : 1);
  const dayPur = nPur >= 2 ? 0.35 : (A("diy") && bedHasPur ? 0.6 : 1);
  const fDay = base * src * dayPur, fSleep = base * src * bedPur;

  let fOut = A("shift") ? 0.6 : 1;
  const maskF = A("mask") ? (kind === "child" ? 0.5 : 0.3) : 1;
  fOut *= maskF;
  let fCom = COMMUTE_F[comMode] || 0;
  if (comMode === "car" && A("recirc")) fCom = 0.5;
  if (comMode !== "car") fCom *= maskF;

  const parts = {
    out: outH * C * fOut / 24, commute: comH * C * fCom / 24,
    day: dayH * C * fDay / 24, sleep: sleepH * C * fSleep / 24
  };
  return { avg: parts.out + parts.commute + parts.day + parts.sleep, parts, hours: { outH, comH, dayH, sleepH } };
}

/** Commute CO₂ per week (kg) for one commuting adult. */
export function co2Week(P, acts) {
  const mode = P.commute;
  if (mode === "none" || mode === "walk" || P.wfh === "yes") return 0;
  let days = P.wfh === "some" ? 4 : 5;
  if (acts.has("wfh")) days *= 0.6;
  let ef = EF[mode];
  if (acts.has("transit") && (mode === "car" || mode === "two-wheeler")) ef = EF.metro;
  else {
    if (acts.has("carpool") && mode === "car") ef /= 2;
    if (acts.has("idle") && (mode === "car" || mode === "two-wheeler")) ef *= 0.93;
  }
  return (+P.km || 0) * 2 * days * ef;
}

/** Actions that apply to this household. g: p = protect, e = emit less. */
export function actionList(P) {
  const lvl = band(P.aqi, P.scale).lvl, L = [];
  const carish = P.commute === "car" || P.commute === "two-wheeler";
  L.push({ id: "mask", g: "p", t: "Wear a well-fitted N95 outdoors", why: "Cloth and surgical masks leak at the sides. A sealed N95 or FFP2 filters most fine particles. Not for children under 2." });
  L.push({ id: "seal", g: "p", t: "Seal window gaps, shut windows till noon", why: "Foam tape or wet towels on gaps slow the smoggy night air seeping in. Air out for 10 minutes in the cleanest hour to clear CO₂." });
  if (+P.purifiers === 0) L.push({ id: "purifier", g: "p", t: "Run a HEPA purifier in the bedroom, door shut", why: "Sleep is a third of the day in one small room. That makes it the easiest place to get clean air." });
  if (+P.purifiers < 2) L.push({ id: "diy", g: "p", t: "Build a box-fan filter (bedroom first)", why: "A box or pedestal fan with a HEPA or MERV-13 filter taped to its back cleans a room for a fraction of the cost of a purifier." });
  if (lvl >= 2) L.push({ id: "shift", g: "p", t: "Move play and exercise to the cleanest hours, or indoors", why: "Smog usually thins in the early afternoon as the ground warms. Shorter, gentler sessions also mean less air breathed in." });
  if (P.smoke) L.push({ id: "nosmoke", g: "p", t: "Stop incense, dhoop and mosquito coils", why: "These release fine smoke right where you breathe. Use nets or an electric repellent instead." });
  if (P.heating === "wood") L.push({ id: "heat", g: "p", local: true, t: "Replace the wood or coal fire with an electric heater", why: "Open fires indoors fill the room with PM2.5 and carbon monoxide. This is often the biggest indoor source." });
  if (P.cooking === "biomass") L.push({ id: "cook", g: "p", local: true, t: "Switch to LPG or induction for daily cooking", why: "Biomass stoves can push indoor PM2.5 far above outdoor levels. Check for the PM Ujjwala LPG scheme if cost is a barrier." });
  if (P.commute === "car" || P.schoolmode === "car") L.push({ id: "recirc", g: "p", t: "Car: recirculate air, change the cabin filter", why: "With fresh-air mode on, the car pulls in exhaust from the vehicle ahead. A new cabin filter is cheap and makes a real difference." });
  if (carish && P.wfh !== "yes") L.push({ id: "transit", g: "e", local: true, t: "Take the metro or bus to work", why: "Every car off the road means less exhaust and less road dust kicked up, both big winter PM sources." });
  if (P.commute === "car" && P.wfh !== "yes") L.push({ id: "carpool", g: "e", local: true, t: "Carpool with a neighbour or colleague", why: "Halves your share of the trip's fuel and puts one fewer car in the jam." });
  if (P.wfh !== "yes" && P.commute !== "none") L.push({ id: "wfh", g: "e", local: true, t: "Work from home on very poor and severe days", why: "Skips the most polluted part of your day and cuts commute emissions." });
  if (carish) L.push({ id: "idle", g: "e", local: true, t: "Switch off at long signals and keep tyres inflated", why: "Idling and soft tyres waste about 5–10% of fuel. Keep your pollution certificate (PUC) current too." });
  L.push({ id: "noburn", g: "e", local: true, t: "Compost leaves and never burn waste", why: "Small open fires in winter add smoke at street level, right where children walk." });
  L.push({ id: "nocrackers", g: "e", local: true, t: "Celebrate without firecrackers", why: "Firecrackers give short, extreme PM2.5 spikes on nights that are already badly trapped." });
  return L;
}

/** Clean Air Score 0–100: how much of the avoidable dose the plan removes. */
export function cleanAirScore(P, acts) {
  const none = new Set();
  const all = new Set(actionList(P).map(a => a.id));
  const b = exposure(P, "adult", none).avg, a = exposure(P, "adult", acts).avg, best = exposure(P, "adult", all).avg;
  const protect = b - best > 0 ? (b - a) / (b - best) : 1;
  const emitIds = actionList(P).filter(x => x.g === "e").map(x => x.id);
  const emit = emitIds.length ? emitIds.filter(id => acts.has(id)).length / emitIds.length : 1;
  return Math.round(Math.max(0, Math.min(1, 0.75 * protect + 0.25 * emit)) * 100);
}

/** Find the cleanest contiguous window of `len` hours in an hourly series between hour bounds. */
export function cleanestWindow(series, len = 3, fromHour = 7, toHour = 20) {
  // series: [{time: Date|string, pm25: number}]
  let best = null;
  for (let i = 0; i + len <= series.length; i++) {
    const slice = series.slice(i, i + len);
    const t = slice[0].time;
    const h = typeof t === "string" ? +t.slice(11, 13) : new Date(t).getHours(); // Open-Meteo gives local "YYYY-MM-DDTHH:MM"
    if (h < fromHour || h + len > toHour + 1) continue;
    if (slice.some(s => s.pm25 == null)) continue;
    const avg = slice.reduce((s, x) => s + x.pm25, 0) / len;
    if (!best || avg < best.avg) best = { start: slice[0].time, end: series[i + len - 1].time, avg, i };
  }
  return best;
}

export function purifierCadr(l, w, h, ach = 5) {
  const vol = l * w * h;
  return { vol, m3h: vol * ach, cfm: vol * ach * 0.589 };
}