// Live air quality from Open-Meteo (CAMS global model). Free for non-commercial use, no key.
import { indiaAqi } from "./model.js";

const GEO = "https://geocoding-api.open-meteo.com/v1/search";
const AQ = "https://air-quality-api.open-meteo.com/v1/air-quality";

export async function searchPlaces(name, signal) {
  const url = `${GEO}?name=${encodeURIComponent(name)}&count=6&language=en&format=json`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error("Place search failed");
  const j = await r.json();
  return (j.results || []).map(x => ({
    name: x.name, lat: x.latitude, lon: x.longitude,
    label: [x.name, x.admin1, x.country].filter(Boolean).join(", ")
  }));
}

/**
 * Current + hourly PM for the last 24 h and next 48 h.
 * Returns { current:{pm25,pm10,usAqi,inAqi}, hourly:[{time,pm25,pm10,usAqi}], nowIndex }
 */
export async function fetchAir(lat, lon, signal) {
  const q = new URLSearchParams({
    latitude: lat, longitude: lon,
    current: "pm2_5,pm10,us_aqi",
    hourly: "pm2_5,pm10,us_aqi",
    timezone: "auto", past_days: "1", forecast_days: "2"
  });
  const r = await fetch(`${AQ}?${q}`, { signal });
  if (!r.ok) throw new Error("Air quality service unavailable");
  const j = await r.json();
  const h = j.hourly || {};
  const hourly = (h.time || []).map((t, i) => ({ time: t, pm25: h.pm2_5?.[i], pm10: h.pm10?.[i], usAqi: h.us_aqi?.[i] }));
  const curTime = j.current?.time;
  let nowIndex = hourly.findIndex(x => x.time >= (curTime || "").slice(0, 13));
  if (nowIndex < 0) nowIndex = Math.min(24, hourly.length - 1);
  // India AQI uses 24-h averages: average the 24 hours up to now.
  const last24 = hourly.slice(Math.max(0, nowIndex - 23), nowIndex + 1);
  const avg = k => { const v = last24.map(x => x[k]).filter(n => n != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const pm25avg = avg("pm25"), pm10avg = avg("pm10");
  return {
    current: {
      pm25: j.current?.pm2_5, pm10: j.current?.pm10, usAqi: j.current?.us_aqi,
      pm25avg, pm10avg, inAqi: pm25avg != null ? indiaAqi(pm25avg, pm10avg) : null,
      time: curTime
    },
    hourly, nowIndex, timezone: j.timezone
  };
}