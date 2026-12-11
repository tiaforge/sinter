// Pure functions the markup calls: formatting and the WMO weather codes
/** @import { Weather, Day } from './sinter.types' */

const CODES = /** @type {Record<number, string>} */ ({
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle', 56: 'Light freezing drizzle',
  57: 'Dense freezing drizzle', 61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain', 71: 'Slight snow fall', 73: 'Moderate snow fall',
  75: 'Heavy snow fall', 77: 'Snow grains', 80: 'Slight rain showers', 81: 'Moderate rain showers',
  82: 'Violent rain showers', 85: 'Slight snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail'
});

/** @param {number} code */
export const describe = (code) => CODES[code] ?? 'Unknown';

/** @param {number} code @param {number} [isDay] 0 at night */
export function icon(code, isDay = 1) {
  if (code === 0) {return isDay ? '☀️' : '🌙';}
  if (code <= 3) {return isDay ? '⛅' : '☁️';}
  if (code <= 48) {return '🌫️';}
  if (code <= 67 || (code >= 80 && code <= 82)) {return '🌧️';}
  if (code <= 77) {return '❄️';}
  if (code <= 86) {return '🌨️';}
  return '⛈️';
}

/** @param {number} code the class that colours the condition */
export function condition(code) {
  if (code === 0) {return 'weather-condition-sunny';}
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {return 'weather-condition-rainy';}
  if (code >= 95) {return 'weather-condition-stormy';}
  return 'weather-condition-cloudy';
}

/** @param {number | undefined} t */
export const temp = (t) => `${Math.round(t ?? 0)}°C`;

/** @param {number | undefined} n */
export const percent = (n) => `${Math.round(n ?? 0)}%`;

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** @param {number} degrees */
export const compass = (degrees) => COMPASS[Math.round(degrees / 22.5) % 16];

/** "Today", "Tomorrow" or the weekday of an ISO date
 * @param {string} iso @param {Date} [now] */
export function day(iso, now = new Date()) {
  const date = new Date(iso);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === now.toDateString()) {return 'Today';}
  if (date.toDateString() === tomorrow.toDateString()) {return 'Tomorrow';}
  return date.toLocaleDateString('en-US', { weekday: 'long' });
}

/** @param {string | undefined} iso */
export const clock = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : '–';

/** The forecast's parallel arrays as one object per day, at most a week
 * @param {Weather | null} weather @returns {Day[]} */
export function days(weather) {
  if (!weather) {return [];}
  const d = weather.daily;
  return d.time.slice(0, 7).map((date, i) => ({
    date,
    high: d.temperature_2m_max[i],
    low: d.temperature_2m_min[i],
    code: d.weather_code[i],
    sunrise: d.sunrise?.[i],
    sunset: d.sunset?.[i],
    rain: d.rain_sum?.[i],
    uv: d.uv_index_max?.[i],
    precipitation: d.precipitation_probability_max?.[i]
  }));
}
