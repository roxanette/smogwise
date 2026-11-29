import {
  SCALES, HEADLINES, MODE_NAME, CIG_UGM3, WHO_24H, SEASON_WEEKS, DEFAULT_PROFILE, DEFAULT_ACTIONS,
  band, aqiToPm, exposure, co2Week, actionList, cleanAirScore, cleanestWindow, purifierCadr
} from "./model.js";
import { searchPlaces, fetchAir } from "./air.js";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 0) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
const hourLabel = h => { const x = ((h % 24) + 24) % 24; return (x % 12 || 12) + (x < 12 ? " am" : " pm"); };

const LANGS = { English: "en-IN", Hindi: "hi-IN", Bengali: "bn-IN", Punjabi: "pa-IN", Urdu: "ur-PK", Marathi: "mr-IN",
  Tamil: "ta-IN", Telugu: "te-IN", Nepali: "ne-NP", "Mandarin Chinese": "zh-CN", Mongolian: "mn-MN" };

/* ================= State ================= */
let P = { ...DEFAULT_PROFILE };
let ACT = new Set(DEFAULT_ACTIONS);
let AIR = null;          // live data from Open-Meteo
let firstVisit = true;
try {
  const s = JSON.parse(localStorage.getItem("smogwise.v2") || "null");
  if (s?.p) { P = { ...DEFAULT_PROFILE, ...s.p }; ACT = new Set(s.a || DEFAULT_ACTIONS); firstVisit = false; }
} catch { /* storage unavailable */ }
const save = () => { try { localStorage.setItem("smogwise.v2", JSON.stringify({ p: P, a: [...ACT] })); } catch { } };

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2200);
}

/* ================= Status ================= */
function renderStatus() {
  const s = SCALES[P.scale], b = band(P.aqi, P.scale);
  const pm = (P.aqiSource === "live" && AIR?.current?.pm25avg != null) ? AIR.current.pm25avg : aqiToPm(P.aqi, P.scale);
  $("st-scale").textContent = `${s.name} · ${P.city}`;
  $("st-aqi").textContent = fmt(P.aqi);
  const pill = $("st-pill"); pill.textContent = b.label; pill.style.background = `var(${b.color})`;
  pill.classList.toggle("light", b.color === "--c1" || b.color === "--c2");
  $("st-head").textContent = HEADLINES[b.lvl];
  $("st-pm").textContent = "≈ " + fmt(pm);
  $("st-cig").textContent = "≈ " + fmt(pm / CIG_UGM3, 1);
  $("st-who").textContent = fmt(pm / WHO_24H, 1) + "×";
  let prev = 0, html = "", ticks = "";
  s.bands.forEach(([mx, , c]) => { html += `<span style="flex:${mx - prev};background:var(${c})"></span>`; prev = mx; });
  [0, 100, 200, 300, 400, 500].forEach(t => { ticks += `<span style="left:${t / 5}%">${t}</span>`; });
  $("g-bar").innerHTML = html; $("g-ticks").innerHTML = ticks;
  $("g-marker").style.left = Math.min(100, Math.max(0, P.aqi / 5)) + "%";

  const who = [];
  if (P.sensitive) who.push("someone with a heart or lung condition, or a pregnancy");
  if (+P.kids > 0) who.push(+P.kids === 1 ? "a child" : "children");
  if (+P.elders > 0) who.push("an older adult");
  const note = $("st-note");
  if (b.lvl >= 2 && who.length) {
    note.hidden = false;
    note.textContent = `Your home has ${who.join(", ")}. They breathe more air for their size or react more strongly, so act one level earlier for them than the AQI label suggests.` +
      (P.sensitive ? " Keep reliever inhalers and medicines in reach, and follow any action plan from your doctor." : "");
  } else note.hidden = true;

  const src = $("aqi-src");
  if (P.aqiSource === "live" && AIR) {
    src.className = "src live";
    src.textContent = `Live model data · ${AIR.current.time ? AIR.current.time.slice(11, 16) : ""} local`;
  } else {
    src.className = "src";
    src.textContent = P.aqiSource === "manual" ? "Your reading" : "Example reading";
  }
}

function renderScore() {
  const s = cleanAirScore(P, ACT);
  $("score").textContent = s;
  const ring = $("score-ring");
  ring.style.strokeDashoffset = String(314.16 * (1 - s / 100));
  ring.style.stroke = s >= 70 ? "var(--good)" : s >= 40 ? "var(--warn)" : "var(--bad)";
}

/* ================= Forecast chart ================= */
let chartPts = [];
function currentWindow() {
  if (!AIR) return null;
  const fut = AIR.hourly.slice(AIR.nowIndex, AIR.nowIndex + 36);
  return cleanestWindow(fut, 3, 8, 18);
}
function renderChart() {
  const svg = $("chart");
  if (!AIR || !AIR.hourly.length) {
    $("chart-wrap").innerHTML = `<div class="fc-empty">Search for your city or use your location to load the hourly forecast.</div>`;
    $("fc-src").textContent = "";
    return;
  }
  if (!$("chart")) { $("chart-wrap").innerHTML = `<svg id="chart" viewBox="0 0 760 240" role="img" aria-label="Hourly PM2.5 forecast"></svg><div class="tip" id="tip" hidden></div>`; bindChart(); return renderChart(); }
  const start = Math.max(0, AIR.nowIndex - 6);
  const data = AIR.hourly.slice(start, AIR.nowIndex + 36).filter(d => d.pm25 != null);
  const W = 760, H = 240, L = 40, R = 12, T = 18, B = 30;
  const max = Math.max(60, ...data.map(d => d.pm25)) * 1.1;
  const x = i => L + i * (W - L - R) / Math.max(1, data.length - 1);
  const y = v => T + (1 - v / max) * (H - T - B);
  chartPts = data.map((d, i) => ({ ...d, x: x(i), y: y(d.pm25) }));
  let g = "";
  const step = max > 300 ? 100 : max > 150 ? 50 : 25;
  for (let v = 0; v <= max; v += step) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`;
  if (WHO_24H < max) g += `<line class="who" x1="${L}" x2="${W - R}" y1="${y(WHO_24H)}" y2="${y(WHO_24H)}"/><text x="${W - R}" y="${y(WHO_24H) - 4}" text-anchor="end" style="fill:var(--good)">WHO 15</text>`;
  const win = currentWindow();
  if (win) {
    const i0 = data.findIndex(d => d.time === win.start), i1 = data.findIndex(d => d.time === win.end);
    if (i0 >= 0 && i1 >= 0) {
      g += `<rect class="win" x="${x(i0)}" y="${T}" width="${x(i1) - x(i0)}" height="${H - T - B}"/>`;
      g += `<text class="winlabel" x="${(x(i0) + x(i1)) / 2}" y="${T - 5}" text-anchor="middle">Cleanest window</text>`;
    }
  }
  data.forEach((d, i) => {
    const h = +d.time.slice(11, 13);
    if (h % 6 === 0) g += `<text x="${x(i)}" y="${H - 10}" text-anchor="middle">${h === 0 ? d.time.slice(8, 10) + "/" + d.time.slice(5, 7) : hourLabel(h)}</text>`;
  });
  const line = chartPts.map((p, i) => (i ? "L" : "M") + p.x.toFixed(1) + " " + p.y.toFixed(1)).join("");
  const area = `${line}L${chartPts.at(-1).x} ${H - B}L${chartPts[0].x} ${H - B}Z`;
  const ni = AIR.nowIndex - start;
  g += `<path class="area" d="${area}"/><path class="line" d="${line}"/>`;
  if (chartPts[ni]) g += `<line class="nowline" x1="${chartPts[ni].x}" x2="${chartPts[ni].x}" y1="${T}" y2="${H - B}"/><text x="${chartPts[ni].x + 4}" y="${T + 10}" style="fill:var(--ink)">now</text><circle class="dot" cx="${chartPts[ni].x}" cy="${chartPts[ni].y}" r="4.5"/>`;
  g += `<line class="hover" id="hv" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="dot" id="hvd" r="4" visibility="hidden"/>`;
  svg.innerHTML = g;
  const wtxt = win ? `Cleanest daytime window: ${dayWord(win.start)} ${hourLabel(+win.start.slice(11, 13))}–${hourLabel(+win.end.slice(11, 13) + 1)}, about ${fmt(win.avg)} µg/m³.` : "";
  $("fc-sub").textContent = `Hourly PM2.5 forecast for ${P.city}. ${wtxt}`;
  $("fc-src").textContent = "Source: CAMS global model via Open-Meteo. Model forecasts can miss very local spikes.";
}
function dayWord(t) {
  const today = AIR?.current?.time?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  return t.slice(0, 10) === today ? "today" : "tomorrow";
}
function bindChart() {
  const svg = $("chart"); if (!svg) return;
  const move = e => {
    if (!chartPts.length) return;
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) * 760 / r.width;
    let best = chartPts[0]; for (const p of chartPts) if (Math.abs(p.x - px) < Math.abs(best.x - px)) best = p;
    const hv = $("hv"), hd = $("hvd"), tip = $("tip");
    if (!hv) return;
    hv.setAttribute("x1", best.x); hv.setAttribute("x2", best.x); hv.setAttribute("visibility", "visible");
    hd.setAttribute("cx", best.x); hd.setAttribute("cy", best.y); hd.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.textContent = `${dayWord(best.time)} ${hourLabel(+best.time.slice(11, 13))} · ${fmt(best.pm25)} µg/m³${best.usAqi != null ? " · US AQI " + best.usAqi : ""}`;
    tip.style.left = (best.x * r.width / 760) + "px";
    tip.style.top = (best.y * r.height / 240) + "px";
  };
  const leave = () => { $("tip") && ($("tip").hidden = true); $("hv")?.setAttribute("visibility", "hidden"); $("hvd")?.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerleave", leave);
}

/* ================= Exposure ================= */
function bar(parts, max) {
  const w = v => (v / max * 100).toFixed(2) + "%";
  return `<div class="track"><i style="width:${w(parts.out)};background:var(--seg-out)"></i><i style="width:${w(parts.commute)};background:var(--seg-commute)"></i><i style="width:${w(parts.day)};background:var(--seg-day)"></i><i style="width:${w(parts.sleep)};background:var(--seg-sleep)"></i></div>`;
}
function renderExposure() {
  const none = new Set(), people = [];
  if (+P.adults > 0) people.push(["adult", "An adult", `${P.adults} in your home`]);
  if (+P.kids > 0) people.push(["child", "A child", `${P.kids} in your home · breathes more air per kg of body weight`]);
  if (+P.elders > 0) people.push(["elder", "An older adult", `${P.elders} in your home · mostly at home`]);
  if (!people.length) people.push(["adult", "An adult", ""]);
  const rows = people.map(([k, n, sub]) => ({ k, n, sub, b: exposure(P, k, none), a: exposure(P, k, ACT) }));
  const max = Math.max(...rows.map(r => r.b.avg), 1);
  $("expo").innerHTML = rows.map(r => {
    const pct = r.b.avg > 0 ? Math.round((1 - r.a.avg / r.b.avg) * 100) : 0;
    return `<div class="person"><h3>${esc(r.n)} <small>${esc(r.sub)}</small></h3>
      <div class="brow"><span class="lab">Today's habits</span>${bar(r.b.parts, max)}<span class="val">${fmt(r.b.avg)} µg/m³ · ${fmt(r.b.avg / CIG_UGM3, 1)} cig</span></div>
      <div class="brow"><span class="lab">With your plan</span>${bar(r.a.parts, max)}<span class="val">${fmt(r.a.avg)} µg/m³ · <span style="color:var(--good)">−${pct}%</span></span></div></div>`;
  }).join("");

  const ad = rows[0], cut = ad.b.avg - ad.a.avg, pct = ad.b.avg > 0 ? Math.round(cut / ad.b.avg * 100) : 0;
  const co2s = Math.max(0, co2Week(P, none) - co2Week(P, ACT));
  const big = Object.entries(ad.b.parts).sort((x, y) => y[1] - x[1])[0][0];
  const where = { out: "time outdoors", commute: "the commute", day: "daytime indoors", sleep: "the hours asleep" }[big];
  $("ex-tiles").innerHTML = `
    <div class="tile"><div class="v good">−${pct}%</div><div class="k">PM2.5 an adult breathes in a day</div></div>
    <div class="tile"><div class="v">${fmt(cut / CIG_UGM3, 1)}</div><div class="k">Fewer cigarette-equivalents per adult a day</div></div>
    <div class="tile"><div class="v">${fmt(co2s, 1)} kg</div><div class="k">CO₂ avoided a week from your commute</div></div>
    <div class="tile"><div class="v">${fmt(co2s * SEASON_WEEKS)} kg</div><div class="k">CO₂ avoided over a ${SEASON_WEEKS}-week smog season</div></div>`;
  const indoorShare = ad.b.avg > 0 ? Math.round((ad.b.parts.day + ad.b.parts.sleep) / ad.b.avg * 100) : 0;
  $("ex-explain").textContent = `Right now most of an adult's dose comes from ${where}. Even with the windows shut, indoor air makes up about ${indoorShare}% of the total, because that's where the hours are. That's why a purifier in the bedroom and sealed gaps usually beat anything you do outside.` +
    (co2s > 0 ? ` Your commute changes avoid ${fmt(co2s, 1)} kg of CO₂ a week and take exhaust and road dust off ${P.city}'s streets, which clears the air for your neighbours too.` : ` Tick the commute and community actions to see how much you'd take off ${P.city}'s air as well.`);
}

/* ================= Routine ================= */
function renderRoutine() {
  const b = band(P.aqi, P.scale), L = b.lvl, kids = +P.kids > 0, pur = +P.purifiers > 0 || ACT.has("purifier") || ACT.has("diy");
  const cm = {
    car: "Set the AC to recirculate before you pull out and keep windows up in traffic.",
    "two-wheeler": "Wear an N95 under the helmet. Take inner roads where you can, since pollution drops off quickly away from main roads.",
    bus: "Wear an N95 for the walk and the wait at the stop. That's where most of your commute dose comes from.",
    metro: "Wear an N95 for the walk to the station and on the platform.",
    walk: "Wear an N95 and take back lanes rather than the main road.", none: null
  }[P.commute];
  const kidMins = ["as long as they like", "as long as they like", "up to an hour, with breaks", "45 minutes or less, gentle play", "20–30 minutes, no running games", "none: play indoors today"][L];
  const win = currentWindow();
  const winTxt = win ? `${hourLabel(+win.start.slice(11, 13))}–${hourLabel(+win.end.slice(11, 13) + 1)}` : "12–4 pm";
  const slots = [
    { h: [5, 9], w: "5–9 am", t: "Peak smog", lv: "Usually worst", items: [
      L >= 3 ? "Skip the outdoor morning walk or run. Do 20 minutes of yoga or stretching indoors." : "If you walk, go after sunrise and away from main roads.",
      "Keep windows shut." + (pur ? " Turn the purifier up while everyone gets ready." : ""),
      cm && P.wfh !== "yes" ? cm : null,
      kids && P.schoolmode !== "none" ? `School run (${P.schoolmin} min by ${MODE_NAME[P.schoolmode]}): a child-size N95 that seals, and wait indoors or in the car rather than at the roadside.` : null] },
    { h: [9, 12], w: "9 am–12 pm", t: "Clean the house", lv: "Still high", items: [
      "Wet-mop floors and wipe windowsills with a damp cloth. Dry dusting and sweeping throw fine dust back into the air.",
      "Leave shoes at the door and change out of outdoor clothes.",
      win ? `Today's cleanest window is ${winTxt}. Plan errands and play around it.` : "Check today's AQI forecast before planning errands."] },
    { h: [12, 16], w: win ? winTxt : "12–4 pm", t: "Cleanest window", lv: win ? `Forecast ≈ ${fmt(win.avg)} µg/m³` : "Usually lowest", items: [
      L >= 5 ? "Even now, keep everyone indoors where possible. Only go out for essentials, with a mask." : "Do errands and outdoor chores now.",
      kids ? `Children's outdoor time at this AQI: ${kidMins}.` : null,
      L <= 4 ? "Air the house for 10 minutes. It clears CO₂ and stale air." : "Skip airing out today. Run the purifier on high for 15 minutes instead.",
      +P.elders > 0 ? "A good time for older family members' short walk, in a park away from traffic." : null] },
    { h: [16, 21], w: "4–9 pm", t: "Smog returns", lv: "Rising", items: [
      "Close windows before sunset.",
      "Cook with lids on and the exhaust fan or chimney running. Avoid smoky deep-frying and tadka on the worst days.",
      P.smoke ? "No incense, dhoop or mosquito coils. Use nets or an electric repellent." : null,
      cm && P.wfh !== "yes" ? "Heading home: " + cm.charAt(0).toLowerCase() + cm.slice(1) : null] },
    { h: [21, 29], w: "9 pm–5 am", t: "Sleep zone", lv: "Climbing to peak", items: [
      pur ? "Run the purifier in the bedroom with the door shut. These 8 hours are the easiest to protect." : "Sleep with the bedroom door and windows shut. A purifier or box-fan filter here gives the biggest single gain.",
      P.heating === "wood" ? "Don't burn wood, coal or an angithi indoors. It fills the room with PM2.5 and carbon monoxide." : (P.heating === "gas" ? "If you use a gas heater, keep a window slightly open and switch it off before sleeping." : null),
      P.sensitive ? "Keep inhalers and medicines by the bed. Watch for night-time coughing or wheezing." : null] }
  ];
  const hr = new Date().getHours(), h2 = hr < 5 ? hr + 24 : hr;
  $("routine").innerHTML = slots.map(s => {
    const now = h2 >= s.h[0] && h2 < s.h[1];
    return `<div class="slot${now ? " now" : ""}"><div class="when">${esc(s.w)}<b>${esc(s.t)}</b><span class="lvl">${esc(s.lv)}</span></div>
      <ul>${s.items.filter(Boolean).map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`;
  }).join("");
}

/* ================= Plan ================= */
function renderPlan() {
  const L = actionList(P), ids = new Set(L.map(a => a.id));
  [...ACT].forEach(id => { if (!ids.has(id)) ACT.delete(id); });
  const none = new Set(), adB = exposure(P, "adult", none).avg, chB = exposure(P, "child", none).avg, co2B = co2Week(P, none);
  const groups = [["p", "Protect your family"], ["e", "Cut what you put into the air"]];
  $("plan").innerHTML = groups.map(([g, title]) => {
    const items = L.filter(a => a.g === g);
    if (!items.length) return "";
    return `<div class="group"><h3>${title}</h3><div class="actions">${items.map(a => {
      const one = new Set([a.id]);
      const ad = adB > 0 ? Math.round((1 - exposure(P, "adult", one).avg / adB) * 100) : 0;
      const ch = (+P.kids > 0 && chB > 0) ? Math.round((1 - exposure(P, "child", one).avg / chB) * 100) : 0;
      const co2 = co2B - co2Week(P, one);
      const chips = [];
      if (ad > 0) chips.push(`<span class="chip g">adult −${ad}%</span>`);
      if (ch > 0) chips.push(`<span class="chip g">child −${ch}%</span>`);
      if (co2 > 0.05) chips.push(`<span class="chip">−${fmt(co2, 1)} kg CO₂/wk</span>`);
      if (a.local) chips.push(`<span class="chip">cleaner street air</span>`);
      return `<label class="act${ACT.has(a.id) ? " on" : ""}" for="a-${a.id}"><input type="checkbox" id="a-${a.id}" data-act="${a.id}"${ACT.has(a.id) ? " checked" : ""}>
        <div><div class="t">${esc(a.t)}</div><div class="why">${esc(a.why)}</div><div class="chips">${chips.join("")}</div></div></label>`;
    }).join("")}</div></div>`;
  }).join("");
}
$("plan").addEventListener("change", e => {
  const cb = e.target.closest("input[data-act]"); if (!cb) return;
  cb.checked ? ACT.add(cb.dataset.act) : ACT.delete(cb.dataset.act);
  cb.closest(".act").classList.toggle("on", cb.checked);
  save(); renderExposure(); renderScore(); renderRoutine();
});

/* ================= Indoor & community ================= */
function renderHacks() {
  const tight = P.budget === "tight";
  const H = [
    ["Make the bedroom a clean room", "free", `Pick one room, shut it and filter it. Put children${+P.elders > 0 ? " and elders" : ""} there for sleep and naps. One clean room beats four half-clean ones.`],
    ["Box-fan filter", "low cost", `Tape a HEPA or MERV-13 filter to the back of a box or pedestal fan, sucking air through it. A cube of 4 filters (the Corsi–Rosenthal box) works even better.${tight ? " Start here before buying a purifier." : ""}`],
    ["Seal the gaps", "very low cost", "Foam weather-strip or rubber beading around windows and the balcony door. Roll a towel along the bottom of doors at night."],
    ["Wet-clean, don't dust", "free", "Damp mops and cloths trap fine dust. Brooms and feather dusters throw it back into the air you breathe."],
    ["Kitchen smoke out", "free", "Run the chimney or exhaust fan for 10 minutes after cooking. Lids on, less smoky frying on red days."],
    ["Mind the CO₂", "free", "A shut-up room gets stuffy and makes you drowsy. Air out for 10 minutes in the cleanest window, or open a window a crack while the purifier runs."],
    ["Houseplants won't clean the air", "myth", "Research has found you'd need hundreds of plants per square metre to match a small purifier. Keep them because you like them."],
    ["Check your purifier is really working", "tip", "Replace filters on schedule. Run it on high at first, then medium. A cheap PM2.5 monitor shows whether the room actually improves. Snap the label and ask the assistant if it's big enough."]
  ];
  $("hacks").innerHTML = H.map(([t, tag, d], i) => `<li><span class="ix">${String(i + 1).padStart(2, "0")}</span><div><b>${esc(t)}<span class="tag">${esc(tag)}</span></b>${esc(d)}</div></li>`).join("");
}
function renderCalc() {
  const l = +$("c-l").value || 0, w = +$("c-w").value || 0, h = +$("c-h").value || 0;
  const c = purifierCadr(l, w, h);
  $("c-out").innerHTML = `CADR ≥ ${fmt(Math.ceil(c.m3h / 10) * 10)} m³/h<small>≈ ${fmt(c.cfm)} CFM for a ${fmt(l * w, 1)} m² room (${fmt(c.vol)} m³)</small>`;
}
const COMMUNITY = [
  ["Warm the night guards", "Guards and street vendors often burn wood or trash to keep warm on winter nights. A society fund for electric heaters or warm jackets removes a smoke source right outside your gate.", "Draft a short WhatsApp message to our RWA/society committee proposing we buy electric heaters or warm jackets for night guards so they stop burning wood and garbage. Include a rough cost and how much smoke it removes."],
  ["End leaf and garbage burning", "Set up a compost pit for the society's fallen leaves, and report open burning through your city's complaint channel.", "Draft a polite message to our neighbourhood group asking everyone to stop burning leaves and garbage, suggesting a shared compost pit, and explaining how to report open burning in our city."],
  ["School-run carpools", "Four children in one car means three fewer engines idling at the school gate, where children wait.", "Draft a message to my child's class parents' group proposing a school-run carpool rota for the smog season, with a simple sign-up format."],
  ["Push for smog-aware school days", "Ask the school to move outdoor PE and assemblies indoors, or to the cleanest hours, on poor days, using a clear AQI rule.", "Draft a respectful email to my child's school principal proposing an AQI-based policy for outdoor PE, assemblies and recess, with clear thresholds."],
  ["Damp down the dust", "Road and construction dust is a big winter PM source. Ask the society to sweep with water, and builders nearby to cover sand and debris.", "Draft a complaint to our local municipal ward office about construction dust and unswept roads near our colony, asking for water sprinkling and covered materials."],
  ["Share one good monitor", "Pool money for one indoor/outdoor PM2.5 monitor in a common area so everyone knows when it's safe to open windows.", "Suggest affordable PM2.5 monitors available in my city and draft a message to our society proposing we buy one shared monitor and post readings daily."]
];
function renderCommunity() {
  $("community").innerHTML = COMMUNITY.map(([t, d], i) => `<div class="card"><h3>${esc(t)}</h3><p>${esc(d)}</p><button class="btn ghost sm" type="button" data-c="${i}">Draft it with the assistant</button></div>`).join("");
}
$("community").addEventListener("click", e => { const b = e.target.closest("button[data-c]"); if (b) ask(COMMUNITY[+b.dataset.c][2]); });

function renderAll() { renderStatus(); renderPlan(); renderExposure(); renderScore(); renderRoutine(); renderHacks(); }

/* ================= Live air ================= */
let airCtrl = null;
async function loadAir({ quiet = false } = {}) {
  if (P.lat == null || P.lon == null) return;
  airCtrl?.abort(); airCtrl = new AbortController();
  $("aqi-src").textContent = "Loading live data…";
  try {
    AIR = await fetchAir(P.lat, P.lon, airCtrl.signal);
    const live = P.scale === "US" ? AIR.current.usAqi : AIR.current.inAqi;
    if (live != null) { P.aqi = Math.round(live); P.aqiSource = "live"; }
    syncAqiInputs(); save(); renderAll(); renderChart();
    if (!quiet) toast(`Live air quality loaded for ${P.city}`);
  } catch (e) {
    if (e.name === "AbortError") return;
    renderStatus(); renderChart();
    toast("Couldn't load live data. Using the AQI you entered.");
  }
}
function syncAqiInputs() { $("f-aqi").value = P.aqi; $("f-aqi-r").value = P.aqi; }

/* Place search with keyboard support.
   State names (e.g. "Karnataka") map to their capital, since air data needs a point on the map. */
const STATE_CAPITALS = {
  "andhra pradesh": "Amaravati", "arunachal pradesh": "Itanagar", "assam": "Guwahati", "bihar": "Patna",
  "chhattisgarh": "Raipur", "goa": "Panaji", "gujarat": "Gandhinagar", "haryana": "Chandigarh",
  "himachal pradesh": "Shimla", "jharkhand": "Ranchi", "karnataka": "Bengaluru", "kerala": "Thiruvananthapuram",
  "madhya pradesh": "Bhopal", "maharashtra": "Mumbai", "manipur": "Imphal", "meghalaya": "Shillong",
  "mizoram": "Aizawl", "nagaland": "Kohima", "odisha": "Bhubaneswar", "orissa": "Bhubaneswar", "punjab": "Chandigarh",
  "rajasthan": "Jaipur", "sikkim": "Gangtok", "tamil nadu": "Chennai", "telangana": "Hyderabad",
  "tripura": "Agartala", "uttar pradesh": "Lucknow", "up": "Lucknow", "uttarakhand": "Dehradun",
  "west bengal": "Kolkata", "jammu and kashmir": "Srinagar", "j&k": "Srinagar", "ladakh": "Leh",
  "ncr": "New Delhi", "delhi ncr": "New Delhi", "puducherry": "Puducherry", "bangalore": "Bengaluru"
};
async function findPlaces(q, signal) {
  const key = q.trim().toLowerCase().replace(/\s+/g, " ");
  const cap = STATE_CAPITALS[key];
  if (cap) {
    const [c, rest] = await Promise.all([searchPlaces(cap, signal), searchPlaces(q.trim(), signal).catch(() => [])]);
    const top = c.find(x => /india/i.test(x.label)) || c[0];
    if (top) return [{ ...top, label: `${top.label} · capital of ${q.trim()}` }, ...rest.filter(x => x.label !== top.label)].slice(0, 6);
  }
  return searchPlaces(q.trim(), signal);
}
let placeT = null, placeCtrl = null, places = [], sel = -1, noMatch = false;
const list = $("place-list");
function showPlaces() {
  list.innerHTML = noMatch
    ? `<li class="none" aria-disabled="true">No match. Try a city or town, e.g. Bengaluru</li>`
    : places.map((p, i) => `<li role="option" id="pl-${i}" aria-selected="${i === sel}" data-i="${i}">${esc(p.label)}</li>`).join("");
  list.hidden = !places.length && !noMatch;
}
function choosePlace(p) {
  P.city = p.name; P.lat = p.lat; P.lon = p.lon;
  $("f-place").value = p.label; places = []; noMatch = false; showPlaces();
  save(); loadAir();
}
async function runSearch(q) {
  placeCtrl?.abort(); placeCtrl = new AbortController();
  places = await findPlaces(q, placeCtrl.signal);
  sel = places.length ? 0 : -1; noMatch = !places.length; showPlaces();
  return places;
}
$("f-place").addEventListener("input", e => {
  clearTimeout(placeT);
  const q = e.target.value.trim();
  if (q.length < 2) { places = []; noMatch = false; showPlaces(); return; }
  placeT = setTimeout(() => runSearch(q).catch(() => { }), 300);
});
$("f-place").addEventListener("keydown", async e => {
  if (e.key === "Enter") {
    e.preventDefault(); clearTimeout(placeT);
    if (places[sel]) { choosePlace(places[sel]); return; }
    const q = e.target.value.trim(); if (q.length < 2) return;
    try { const r = await runSearch(q); if (r[0]) choosePlace(r[0]); else toast(`Couldn't find "${q}". Try a nearby city.`); }
    catch (err) { if (err.name !== "AbortError") toast("Place search isn't reachable right now."); }
    return;
  }
  if (list.hidden || !places.length) return;
  if (e.key === "ArrowDown") { sel = Math.min(places.length - 1, sel + 1); showPlaces(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); showPlaces(); e.preventDefault(); }
  else if (e.key === "Escape") { places = []; noMatch = false; showPlaces(); }
});
list.addEventListener("mousedown", e => { const li = e.target.closest("li[data-i]"); if (li) { e.preventDefault(); choosePlace(places[+li.dataset.i]); } });
$("f-place").addEventListener("blur", () => setTimeout(() => { places = []; noMatch = false; showPlaces(); }, 150));
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) { toast("Location isn't available in this browser."); return; }
  toast("Finding your location…");
  navigator.geolocation.getCurrentPosition(pos => {
    P.lat = +pos.coords.latitude.toFixed(4); P.lon = +pos.coords.longitude.toFixed(4); P.city = "your area";
    $("f-place").value = "My location"; save(); loadAir();
  }, () => toast("Location permission was denied. Search for your city instead."), { timeout: 10000 });
});
$("refresh").addEventListener("click", () => loadAir());

/* ================= Form wiring ================= */
const FIELDS = ["scale", "aqi", "adults", "kids", "elders", "sensitive", "windows", "purifiers", "heating", "cooking", "smoke", "commute", "km", "wfh", "out", "kidout", "schoolmode", "schoolmin", "budget"];
function fillForm() {
  FIELDS.forEach(f => { const el = $("f-" + f); if (!el) return; if (el.type === "checkbox") el.checked = !!P[f]; else el.value = P[f]; });
  $("f-aqi-r").value = P.aqi;
  $("f-place").value = P.city === "your area" ? "My location" : P.city;
  $("f-lang").value = P.lang;
}
FIELDS.forEach(f => {
  const el = $("f-" + f); if (!el) return;
  el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input", () => {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "number") v = Math.max(+el.min || 0, Math.min(+el.max || 9999, +v || 0));
    P[f] = v;
    if (f === "aqi") { $("f-aqi-r").value = v; P.aqiSource = "manual"; }
    if (f === "scale" && P.aqiSource === "live" && AIR) { P.aqi = Math.round(v === "US" ? AIR.current.usAqi : AIR.current.inAqi); syncAqiInputs(); }
    save(); renderAll();
  });
});
$("f-aqi-r").addEventListener("input", e => { P.aqi = +e.target.value; P.aqiSource = "manual"; $("f-aqi").value = P.aqi; save(); renderAll(); });
$("reset").addEventListener("click", () => { P = { ...DEFAULT_PROFILE }; ACT = new Set(DEFAULT_ACTIONS); save(); fillForm(); renderAll(); loadAir({ quiet: true }); });
["c-l", "c-w", "c-h"].forEach(id => $(id).addEventListener("input", renderCalc));
$("today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
$("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("smogwise.theme", root.dataset.theme); } catch { }
});
try { const t = localStorage.getItem("smogwise.theme"); if (t) document.documentElement.dataset.theme = t; } catch { }

/* ================= Share ================= */
function summaryText() {
  const b = band(P.aqi, P.scale), none = new Set();
  const ad0 = exposure(P, "adult", none).avg, ad1 = exposure(P, "adult", ACT).avg;
  const acts = actionList(P).filter(a => ACT.has(a.id)).map(a => "• " + a.t);
  const win = currentWindow();
  return `SMOGWISE PLAN · ${P.city} · ${new Date().toLocaleDateString()}
AQI ${P.aqi} (${SCALES[P.scale].name}): ${b.label}. ${HEADLINES[b.lvl]}
${win ? `Cleanest window: ${dayWord(win.start)} ${hourLabel(+win.start.slice(11, 13))}–${hourLabel(+win.end.slice(11, 13) + 1)}\n` : ""}
Our plan:
${acts.join("\n") || "• (no actions ticked yet)"}

Impact: an adult's daily PM2.5 dose drops from ~${fmt(ad0)} to ~${fmt(ad1)} µg/m³ (−${ad0 ? Math.round((1 - ad1 / ad0) * 100) : 0}%). Commute CO₂ avoided ≈ ${fmt(co2Week(P, none) - co2Week(P, ACT), 1)} kg/week.
Clean Air Score: ${cleanAirScore(P, ACT)}/100

Made with Smogwise · ${location.origin}`;
}
$("sh-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText(summaryText()); toast("Plan copied"); } catch { toast("Copy failed. Try Download instead."); } });
$("sh-share").addEventListener("click", async () => {
  const text = summaryText();
  if (navigator.share) { try { await navigator.share({ title: "Our smog plan", text }); } catch { } }
  else { try { await navigator.clipboard.writeText(text); toast("Sharing isn't supported here, so the plan was copied."); } catch { } }
});
$("sh-dl").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([summaryText()], { type: "text/plain" }));
  a.download = `smogwise-plan-${new Date().toISOString().slice(0, 10)}.txt`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("sh-print").addEventListener("click", () => window.print());

/* ================= AI (Gemini via /api/assist) ================= */
function context() {
  const b = band(P.aqi, P.scale), pm = aqiToPm(P.aqi, P.scale), none = new Set();
  const acts = actionList(P).filter(a => ACT.has(a.id)).map(a => a.t);
  const ad0 = exposure(P, "adult", none).avg, ad1 = exposure(P, "adult", ACT).avg;
  const win = currentWindow();
  let live = "";
  if (AIR) {
    const next = AIR.hourly.slice(AIR.nowIndex, AIR.nowIndex + 24).filter((_, i) => i % 3 === 0)
      .map(h => `${h.time.slice(11, 16)} ${Math.round(h.pm25)}`).join(", ");
    live = `\n- Live model data (CAMS via Open-Meteo): PM2.5 now ${Math.round(AIR.current.pm25)} µg/m³, 24h avg ${Math.round(AIR.current.pm25avg)}; PM10 now ${Math.round(AIR.current.pm10)}. Next 24h PM2.5 every 3h (local time): ${next}.` +
      (win ? `\n- Cleanest daytime window: ${dayWord(win.start)} ${win.start.slice(11, 16)}–${String(+win.end.slice(11, 13) + 1).padStart(2, "0")}:00, ≈ ${Math.round(win.avg)} µg/m³.` : "");
  }
  return `- Location: ${P.city}${P.lat != null ? ` (${P.lat}, ${P.lon})` : ""}. Local date/time: ${new Date().toLocaleString()}.
- AQI: ${P.aqi} on the ${SCALES[P.scale].name} scale = "${b.label}" (${P.aqiSource === "live" ? "from live model data" : "entered by the user"}). Est. PM2.5 ≈ ${Math.round(pm)} µg/m³ ≈ ${(pm / CIG_UGM3).toFixed(1)} cigarettes/day (Berkeley Earth rule of thumb); WHO 24h guideline 15.${live}
- Household: ${P.adults} adults, ${P.kids} children, ${P.elders} aged 65+. Sensitive member (asthma/COPD/heart/pregnancy): ${P.sensitive ? "yes" : "no"}.
- Home: windows ${P.windows}; purifiers ${P.purifiers === "2" ? "2+" : P.purifiers}; heating ${P.heating}; cooking ${P.cooking}; incense/coils/indoor smoke ${P.smoke ? "yes" : "no"}.
- Routine: commute ${MODE_NAME[P.commute]} ${P.km} km each way; WFH ${P.wfh}; adult outdoors ${P.out} h/day; child outdoors ${P.kidout} h/day; school run ${MODE_NAME[P.schoolmode]} ${P.schoolmin} min each way.
- Budget: ${P.budget}.
- Actions ticked in their plan: ${acts.length ? acts.join("; ") : "none yet"}.
- App model: adult 24h inhaled PM2.5 ≈ ${ad0.toFixed(0)} µg/m³ now → ${ad1.toFixed(0)} with plan; commute CO₂ saved ≈ ${(co2Week(P, none) - co2Week(P, ACT)).toFixed(1)} kg/week; Clean Air Score ${cleanAirScore(P, ACT)}/100.`;
}

async function streamAssist(payload, onEvent, signal) {
  const res = await fetch("/api/assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
  if (!res.body) throw new Error("No response body");
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (line.trim()) { try { onEvent(JSON.parse(line)); } catch { } }
    }
  }
  if (buf.trim()) { try { onEvent(JSON.parse(buf)); } catch { } }
}

function md(src) {
  const lines = esc(src).split(/\r?\n/); let out = "", lst = null;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  const close = () => { if (lst) { out += `</${lst}>`; lst = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd(); let m;
    if (/^#{1,6}\s/.test(l)) { close(); out += `<h4>${inline(l.replace(/^#{1,6}\s+/, ""))}</h4>`; }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (lst !== "ul") { close(); out += "<ul>"; lst = "ul"; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (lst !== "ol") { close(); out += "<ol>"; lst = "ol"; } out += `<li>${inline(m[1])}</li>`; }
    else if (!l.trim()) close();
    else { close(); out += `<p>${inline(l)}</p>`; }
  }
  close(); return out;
}
const plain = s => s.replace(/[#*`>]/g, "").replace(/\n{2,}/g, "\n");

const history = [];
let busy = false, chatCtrl = null, photo = null;
const PROMPTS = [
  "Plan tomorrow hour by hour for my family",
  "Can my kids play outside this evening?",
  "Which N95 masks fit children, and how do I check the seal?",
  "Build a DIY purifier with parts I can buy locally",
  "Which purifier should I buy on my budget?",
  "What are today's local pollution rules or school closures?"
];

function addMsg(role, text, opts = {}) {
  const d = document.createElement("div");
  d.className = "msg " + (role === "user" ? "user" : "bot") + (opts.err ? " err" : "");
  if (role === "user") {
    if (opts.img) { const im = document.createElement("img"); im.src = opts.img; im.alt = "Attached photo"; d.appendChild(im); }
    d.appendChild(document.createTextNode(text));
  } else { const body = document.createElement("div"); body.className = "md"; body.innerHTML = md(text); d.appendChild(body); }
  $("msgs").appendChild(d); $("msgs").scrollTop = $("msgs").scrollHeight;
  return d;
}
function addTools(d, getText) {
  const t = document.createElement("div"); t.className = "msg-tools";
  const copy = document.createElement("button"); copy.type = "button"; copy.textContent = "Copy";
  copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(getText()); copy.textContent = "Copied"; } catch { copy.textContent = "Copy failed"; } setTimeout(() => (copy.textContent = "Copy"), 1500); });
  t.appendChild(copy);
  if ("speechSynthesis" in window) {
    const say = document.createElement("button"); say.type = "button"; say.textContent = "Listen";
    say.addEventListener("click", () => {
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); say.textContent = "Listen"; return; }
      const u = new SpeechSynthesisUtterance(plain(getText()));
      u.lang = LANGS[P.lang] || "en-IN";
      u.onend = () => (say.textContent = "Listen");
      speechSynthesis.speak(u); say.textContent = "Stop";
    });
    t.appendChild(say);
  }
  d.appendChild(t);
}
function welcome() {
  $("msgs").innerHTML = "";
  addMsg("bot", `Hi! I'm powered by **Google Gemini** and I can see your household profile, today's air for **${P.city}** and the plan you've ticked.\n\nTry asking:\n- What should we do differently tomorrow?\n- Is it safe for my parent with asthma to go to the market?\n- Help me write to our society about guards burning wood at night.\n\nYou can also attach a photo of a purifier label, mask or room, speak your question, or switch on **Web** for local news and rules.`);
}
function setBusy(b) {
  busy = b; $("send").textContent = b ? "Stop" : "Ask"; $("q").disabled = b;
  $("prompts").querySelectorAll("button").forEach(x => (x.disabled = b));
}

async function ask(text) {
  text = (text || "").trim();
  if (!text || busy) return;
  const img = photo;
  addMsg("user", text, { img: img?.url });
  $("q").value = ""; clearPhoto();
  history.push({ role: "user", text });
  const d = addMsg("bot", "Thinking…"), body = d.querySelector(".md");
  chatCtrl = new AbortController(); setBusy(true);
  let out = "", notes = [], sources = [], err = null;
  try {
    await streamAssist({
      mode: "chat", messages: history, context: context(), language: P.lang,
      search: $("search").checked, image: img ? { mimeType: img.mimeType, data: img.data } : undefined
    }, ev => {
      if (ev.t === "delta") { out += ev.v; body.innerHTML = md(out); $("msgs").scrollTop = $("msgs").scrollHeight; }
      else if (ev.t === "note") notes.push(ev.v);
      else if (ev.t === "sources") sources = ev.v;
      else if (ev.t === "error") err = ev.v;
    }, chatCtrl.signal);
  } catch (e) {
    if (e.name === "AbortError") notes.push("Stopped.");
    else err = "Couldn't reach the assistant. Check your connection and try again.";
  }
  if (!out && !notes.includes("Stopped.")) err = err || "The assistant took too long to answer. Try again, or ask for something shorter.";
  if (err && !out) { d.classList.add("err"); body.textContent = err; history.pop(); }
  else {
    if (!out) out = "(No answer.)";
    body.innerHTML = md(out);
    history.push({ role: "assistant", text: out });
    if (sources.length) {
      const s = document.createElement("div"); s.className = "sources";
      s.appendChild(Object.assign(document.createElement("b"), { textContent: "Sources" }));
      sources.forEach(x => { if (!/^https:\/\//.test(x.uri)) return; const a = document.createElement("a"); a.href = x.uri; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = x.title || x.uri; s.appendChild(a); });
      d.appendChild(s);
    }
    addTools(d, () => out);
  }
  notes.forEach(n => { const p = document.createElement("div"); p.className = "note-line"; p.textContent = n; d.appendChild(p); });
  setBusy(false); chatCtrl = null; $("q").focus();
}
$("send").addEventListener("click", () => { if (busy && chatCtrl) { chatCtrl.abort(); return; } ask($("q").value); });
$("q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask($("q").value); } });
$("clear").addEventListener("click", () => { chatCtrl?.abort(); history.length = 0; welcome(); });
$("prompts").innerHTML = PROMPTS.map((p, i) => `<button type="button" data-p="${i}">${esc(p)}</button>`).join("");
$("prompts").addEventListener("click", e => {
  const b = e.target.closest("button[data-p]"); if (!b) return;
  const i = +b.dataset.p;
  if (i === 5) $("search").checked = true; // local-news question benefits from web search
  ask(PROMPTS[i]);
});

/* Language */
$("f-lang").innerHTML = Object.keys(LANGS).map(l => `<option>${esc(l)}</option>`).join("");
$("f-lang").addEventListener("change", e => { P.lang = e.target.value; save(); if (rec) rec.lang = LANGS[P.lang]; toast(`Replies will be in ${P.lang}`); });

/* Photo attach (resized client-side to keep uploads small) */
function clearPhoto() { photo = null; $("attach").hidden = true; $("photo").value = ""; }
$("attach-x").addEventListener("click", clearPhoto);
$("photo").addEventListener("change", async e => {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.85);
    photo = { url, mimeType: "image/jpeg", data: url.split(",")[1] };
    $("attach-img").src = url; $("attach").hidden = false; $("q").focus();
    if (!$("q").value) $("q").placeholder = "What should I check in this photo?";
  } catch { toast("Couldn't read that image. Try a JPEG or PNG."); }
});

/* Voice input */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
if (SR) {
  rec = new SR(); rec.lang = LANGS[P.lang] || "en-IN"; rec.interimResults = true; rec.continuous = false;
  const mic = $("mic"); mic.hidden = false;
  let listening = false;
  rec.onresult = ev => { $("q").value = [...ev.results].map(r => r[0].transcript).join(" "); };
  rec.onend = () => { listening = false; mic.classList.remove("rec"); if ($("q").value.trim()) ask($("q").value); };
  rec.onerror = () => { listening = false; mic.classList.remove("rec"); toast("Couldn't hear that. Check microphone permission."); };
  mic.addEventListener("click", () => {
    if (listening) { rec.stop(); return; }
    try { rec.lang = LANGS[P.lang] || "en-IN"; rec.start(); listening = true; mic.classList.add("rec"); toast("Listening…"); } catch { }
  });
}

/* AI structured plan */
$("ai-plan").addEventListener("click", async () => {
  const out = $("ai-plan-out"), btn = $("ai-plan");
  out.hidden = false; btn.disabled = true;
  out.innerHTML = `<div class="skeleton" style="width:60%"></div><div class="skeleton"></div><div class="skeleton" style="width:80%"></div>`;
  let plan = null, err = null, notes = [];
  try {
    await streamAssist({ mode: "plan", messages: [], context: context(), language: P.lang },
      ev => { if (ev.t === "plan") plan = ev.v; else if (ev.t === "error") err = ev.v; else if (ev.t === "note") notes.push(ev.v); });
  } catch { err = "Couldn't reach the assistant. Check your connection and try again."; }
  btn.disabled = false;
  if (!plan) { out.innerHTML = ""; out.appendChild(Object.assign(document.createElement("p"), { textContent: err || "No plan came back. Try again." })); return; }
  out.innerHTML = "";
  const head = document.createElement("div"); head.className = "ai-h";
  head.append(Object.assign(document.createElement("p"), { textContent: plan.headline || "Your plan for today" }),
    Object.assign(document.createElement("span"), { className: "badge", textContent: `Written by Gemini · ${P.lang}` }));
  out.appendChild(head);
  const cards = document.createElement("div"); cards.className = "ai-cards";
  (plan.slots || []).slice(0, 6).forEach(s => {
    const c = document.createElement("div"); c.className = "ai-card";
    c.append(Object.assign(document.createElement("span"), { className: "tm", textContent: s.time || "" }),
      Object.assign(document.createElement("b"), { textContent: s.title || "" }));
    const ul = document.createElement("ul");
    (s.actions || []).slice(0, 5).forEach(a => ul.appendChild(Object.assign(document.createElement("li"), { textContent: a })));
    c.append(ul, Object.assign(document.createElement("span"), { className: "why", textContent: s.why || "" }));
    cards.appendChild(c);
  });
  out.appendChild(cards);
  if (plan.swaps?.length) {
    const h = Object.assign(document.createElement("h4"), { textContent: "Sustainable swaps" });
    const sw = document.createElement("div"); sw.className = "swaps";
    plan.swaps.slice(0, 4).forEach(s => {
      const c = document.createElement("div"); c.className = "swap";
      c.append(Object.assign(document.createElement("b"), { textContent: s.swap || "" }), Object.assign(document.createElement("span"), { textContent: s.impact || "" }));
      sw.appendChild(c);
    });
    out.append(Object.assign(document.createElement("div"), {}), h, sw);
  }
  if (plan.watch?.length) {
    const h = Object.assign(document.createElement("h4"), { textContent: "Watch for" });
    const ul = document.createElement("ul"); ul.style.margin = "0"; ul.style.paddingLeft = "18px"; ul.style.fontSize = ".86rem";
    plan.watch.slice(0, 4).forEach(w => ul.appendChild(Object.assign(document.createElement("li"), { textContent: w })));
    out.append(h, ul);
  }
  notes.forEach(n => out.appendChild(Object.assign(document.createElement("p"), { className: "hint", textContent: n })));
  out.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
});

/* Health check */
(async () => {
  try {
    const r = await fetch("/api/health"); const j = await r.json();
    $("ai-dot").className = "dot " + (j.ai ? "live" : "demo");
    $("ai-status").textContent = j.ai ? `Google Gemini · knows your household and today's air` : "Demo mode: add GEMINI_API_KEY on the server";
  } catch { $("ai-dot").className = "dot"; $("ai-status").textContent = "Assistant offline: run the server to enable AI"; }
})();

/* ================= Init ================= */
fillForm(); bindChart(); renderAll(); renderCalc(); renderCommunity(); welcome(); renderChart();
if (P.aqiSource !== "manual" || firstVisit) loadAir({ quiet: true });