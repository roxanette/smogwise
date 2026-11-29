import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aqiToPm, pmToAqi, indiaAqi, band, exposure, co2Week, actionList, cleanAirScore,
  cleanestWindow, purifierCadr, DEFAULT_PROFILE
} from "../public/js/model.js";
import { validate } from "../lib/gemini.js";

test("CPCB AQI ↔ PM2.5 breakpoints round-trip", () => {
  assert.equal(Math.round(aqiToPm(50, "IN")), 30);
  assert.equal(Math.round(aqiToPm(300, "IN")), 120);
  assert.equal(pmToAqi(60, "IN"), 100);
  assert.equal(pmToAqi(250, "IN"), 400);
});

test("US EPA 2024 breakpoints", () => {
  assert.equal(pmToAqi(9, "US"), 50);
  assert.equal(pmToAqi(35.4, "US"), 100);
  assert.ok(Math.abs(aqiToPm(150, "US") - 55.4) < 0.01);
});

test("India AQI takes the worse of PM2.5 and PM10", () => {
  assert.equal(indiaAqi(25, 400), 362); // PM10 400 → 301 + 49×99/79
  assert.equal(indiaAqi(130, 80), pmToAqi(130, "IN"));
});

test("AQI bands", () => {
  assert.equal(band(382, "IN").label, "Very poor");
  assert.equal(band(450, "IN").lvl, 5);
  assert.equal(band(120, "US").label, "Unhealthy for sensitive groups");
});

test("plan actions always reduce exposure", () => {
  const P = { ...DEFAULT_PROFILE };
  const none = new Set(), all = new Set(actionList(P).map(a => a.id));
  for (const kind of ["adult", "child", "elder"]) {
    assert.ok(exposure(P, kind, all).avg < exposure(P, kind, none).avg, kind);
  }
  for (const a of actionList(P).filter(x => x.g === "p")) {
    assert.ok(exposure(P, "adult", new Set([a.id])).avg <= exposure(P, "adult", none).avg + 1e-9, a.id);
  }
});

test("exposure hours never exceed 24", () => {
  const P = { ...DEFAULT_PROFILE, out: 16, km: 100, commute: "walk" };
  const h = exposure(P, "adult", new Set()).hours;
  assert.ok(h.outH + h.comH + h.dayH + h.sleepH <= 24.0001);
});

test("commute CO₂ falls with transit and carpool", () => {
  const P = { ...DEFAULT_PROFILE, commute: "car", km: 10, wfh: "never" };
  const base = co2Week(P, new Set());
  assert.equal(Math.round(base * 10) / 10, 17); // 10 km × 2 × 5 days × 0.17
  assert.ok(co2Week(P, new Set(["transit"])) < co2Week(P, new Set(["carpool"])));
  assert.equal(co2Week({ ...P, wfh: "yes" }, new Set()), 0);
});

test("Clean Air Score is 0–100 and maxes with every action", () => {
  const P = { ...DEFAULT_PROFILE };
  assert.equal(cleanAirScore(P, new Set(actionList(P).map(a => a.id))), 100);
  assert.equal(cleanAirScore(P, new Set()), 0);
});

test("cleanest window picks the lowest daytime block", () => {
  const series = Array.from({ length: 24 }, (_, h) => ({ time: `2026-11-29T${String(h).padStart(2, "0")}:00`, pm25: h >= 13 && h <= 15 ? 40 : 200 }));
  const w = cleanestWindow(series, 3, 8, 18);
  assert.equal(w.start, "2026-11-29T13:00");
  assert.equal(Math.round(w.avg), 40);
});

test("purifier sizing", () => {
  assert.equal(Math.round(purifierCadr(4, 4, 2.5).m3h), 200);
});

test("request validation", () => {
  assert.ok(validate(null).error);
  assert.ok(validate({ mode: "chat", messages: [] }).error);
  assert.ok(validate({ mode: "chat", messages: [{ role: "user", text: "hi" }], image: { mimeType: "image/gif", data: "x" } }).error);
  const v = validate({ mode: "chat", messages: [{ role: "user", text: "hi" }], language: "Klingon" });
  assert.equal(v.language, "English");
  assert.equal(validate({ mode: "plan" }).mode, "plan");
});