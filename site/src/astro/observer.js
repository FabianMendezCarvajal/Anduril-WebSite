// The observer: place + time (with a user offset) → the derived SkyState (spec 7.5).
// One SkyState object is created and updated in place, so world modules can hold a reference (ctx.sky) and compare
// `version` to know when to re-read it. Astronomy runs only when time or place changes, plus once every 30 s.
//
// Usage:
//   const observer = createObserver({ studio: STUDIO });
//   const sky = observer.get();                      // live object
//   observer.onChange((sky, reason) => …);           // reason: 'time' | 'place' | 'tick' (the 30 s refresh)
//   observer.stepHours(1); observer.now(); observer.setPlace(4.711, -74.0721, 'manual');
//   caption.textContent = observer.caption();        // 'Tue 1 Dec 2026, 21:14 · Bogotá (approx.) · 4.7° N, 74.1° W · …'
//   observer.localTime();                            // '21:14': the local time at the observer, as the caption gives it

import {
  D2R, R2D, julianDate, localSiderealTime, obliquity, sunPosition, moonPosition,
  equatorialToHorizon, equatorialVector, guessObserver,
} from './astro.js';

const TAU = Math.PI * 2;
const OFFSET_LIMIT_H = 168;
const TICK_MS = 30000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * @typedef {object} SkyState
 * @property {number} latDeg   observer latitude, degrees (north positive)
 * @property {number} lonDeg   observer longitude, degrees (east positive)
 * @property {string} place    place name ('' when unknown)
 * @property {boolean} guessed true when the place comes from the time zone
 * @property {'timezone'|'geolocation'|'manual'|'studio'} source
 * @property {number} offsetHours  user time offset from now, hours (-168..168)
 * @property {Date} date       the sky's instant (a reused Date: copy it to keep it)
 * @property {number} jd       Julian Date
 * @property {number} lstRad   local sidereal time, radians
 * @property {number} s        traverse side: +1 when latDeg >= 0, else -1
 * @property {number[]} eqToHor  row-major 3×3 from equatorialToHorizon(lat, lst): world = M · equatorial
 * @property {number} obliquity  radians
 * @property {Float32Array} monthLon  Sun's ecliptic longitude (radians) at 00:00 UTC on the 1st of each month of the year
 * @property {{ ra: number, dec: number, lambda: number, alt: number, az: number, dir: number[] }} sun
 *           radians; az from north through east in [0, 2π); dir = unit vector in the world (horizon) frame
 * @property {{ ra: number, dec: number, alt: number, az: number, dir: number[], illuminated: number, waxing: boolean,
 *              phaseName: string }} moon
 * @property {number} version  increments on every change
 */

/**
 * Moon phase name from the illuminated fraction (spec 7.5).
 * @param {number} illuminated 0..1
 * @param {boolean} waxing
 */
export function phaseName(illuminated, waxing) {
  if (illuminated < 0.03) return 'new';
  if (illuminated < 0.47) return waxing ? 'waxing crescent' : 'waning crescent';
  if (illuminated <= 0.53) return waxing ? 'first quarter' : 'last quarter';
  if (illuminated < 0.97) return waxing ? 'waxing gibbous' : 'waning gibbous';
  return 'full';
}

/** '4.7° N, 74.1° W' (one decimal, hemisphere letters). */
export function formatLatLon(latDeg, lonDeg) {
  const la = `${Math.abs(latDeg).toFixed(1)}° ${latDeg < 0 ? 'S' : 'N'}`;
  const lo = `${Math.abs(lonDeg).toFixed(1)}° ${lonDeg < 0 ? 'W' : 'E'}`;
  return `${la}, ${lo}`;
}

/** 'Sun 46° below the horizon' / 'Sun 15° above the horizon' / 'Sun on the horizon'. altRad in radians. */
export function formatAltitude(body, altRad) {
  const d = Math.round(Math.abs(altRad * R2D));
  if (d === 0) return `${body} on the horizon`;
  return `${body} ${d}° ${altRad < 0 ? 'below' : 'above'} the horizon`;
}

const dtfCache = new Map();
function dateTimeFormat(timeZone) {
  const key = timeZone || '';
  let f = dtfCache.get(key);
  if (!f) {
    const o = { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    try { f = new Intl.DateTimeFormat('en-GB', timeZone ? { ...o, timeZone } : o); } catch (e) { f = new Intl.DateTimeFormat('en-GB', o); }
    dtfCache.set(key, f);
  }
  return f;
}

/** The wall-clock parts of `date` in `timeZone` (default: the browser's): { year, month, day, hour, minute }. */
function zoneParts(date, timeZone) {
  const p = {};
  for (const part of dateTimeFormat(timeZone).formatToParts(date)) p[part.type] = part.value;
  return p;
}

/**
 * The place's local mean time, 'HH:MM' (UTC + lonDeg / 15 h, rounded to the minute), or '' when the visitor's clock
 * (`timeZone`) is within an hour of it, where it would only repeat the clock (review int-11).
 * @param {Date} date
 * @param {number} lonDeg
 * @param {string} [timeZone]
 */
export function formatLocalMeanTime(date, lonDeg, timeZone) {
  const p = zoneParts(date, timeZone);
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, p.hour === '24' ? 0 : +p.hour, +p.minute);
  const zoneMin = (wall - Math.floor(date.getTime() / 60000) * 60000) / 60000;   // the visitor's UTC offset
  const lmtMin = lonDeg * 4;                                                     // 15° per hour
  if (Math.abs(zoneMin - lmtMin) < 60) return '';
  const day = 24 * 60;
  const t = ((Math.round(date.getTime() / 60000 + lmtMin) % day) + day) % day;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * 'Tue 1 Dec 2026, 21:14' in the given IANA time zone (default: the browser's).
 * @param {Date} date
 * @param {string} [timeZone]
 */
export function formatDateTime(date, timeZone) {
  const p = zoneParts(date, timeZone);
  const y = +p.year, m = +p.month, d = +p.day;
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${wd} ${d} ${MONTHS[m - 1]} ${y}, ${hh}:${p.minute}`;
}

/**
 * The caption (spec 7.5):
 * 'Tue 1 Dec 2026, 21:14 · Bogotá (approx.) · 4.7° N, 74.1° W · Sun 46° below the horizon · Moon waning crescent, 41 % lit'.
 * The place segment is left out when the place has no name (then a guessed position adds '(approx.)' to the
 * coordinates). The time is shown on the visitor's clock (`timeZone`, default the browser's zone). For a place the
 * visitor chose (source 'manual', including ?lat=&lon=, or 'studio') that clock may belong to another part of the
 * world, so it is labelled 'your time' and, when it is an hour or more from the place's local mean time, followed by
 * that: 'Wed 2 Dec 2026, 02:00 your time (≈ 12:05 local mean time) · 33.9° S, 151.2° E · Sun 78° above the horizon …'
 * (review int-11: 2 a.m. with the Sun high read as an error). 'timezone' and 'geolocation' places are unchanged.
 * @param {SkyState} st
 * @param {{ timeZone?: string }} [opts]
 */
export function formatCaption(st, opts = {}) {
  let when = formatDateTime(st.date, opts.timeZone);
  if (st.source === 'manual' || st.source === 'studio') {
    when += ' your time';
    const lmt = formatLocalMeanTime(st.date, st.lonDeg, opts.timeZone);
    if (lmt) when += ` (≈ ${lmt} local mean time)`;
  }
  const parts = [when];
  const coords = formatLatLon(st.latDeg, st.lonDeg);
  if (st.place) {
    parts.push(st.guessed ? `${st.place} (approx.)` : st.place);
    parts.push(coords);
  } else {
    parts.push(st.guessed ? `${coords} (approx.)` : coords);
  }
  parts.push(formatAltitude('Sun', st.sun.alt));
  parts.push(`Moon ${st.moon.phaseName}, ${Math.round(st.moon.illuminated * 100)} % lit`);
  return parts.join(' · ');
}

/**
 * The local time at the observer, 'HH:MM', from the same values as the caption: the place's local mean time where the
 * caption shows one (a manual or studio place an hour or more from the visitor's clock), else the visitor's clock.
 * @param {SkyState} st
 * @param {{ timeZone?: string }} [opts]
 */
export function formatObserverTime(st, opts = {}) {
  const lmt = st.source === 'manual' || st.source === 'studio' ? formatLocalMeanTime(st.date, st.lonDeg, opts.timeZone) : '';
  return lmt || formatDateTime(st.date, opts.timeZone).slice(-5);
}

/**
 * The Sun's ecliptic longitude (radians) at 00:00 UTC on the 1st of each month of `year`.
 * @param {number} year
 * @param {Float32Array} [out]
 */
export function monthLongitudes(year, out = new Float32Array(12)) {
  for (let m = 0; m < 12; m++) out[m] = sunPosition(julianDate(new Date(Date.UTC(year, m, 1)))).lambda;
  return out;
}

/**
 * Rotate an equatorial unit vector into the world (horizon) frame with the state's matrix.
 * @param {SkyState} st
 * @param {ArrayLike<number>} v equatorial [x, y, z]
 * @param {number[]} [out]
 */
export function toHorizon(st, v, out = [0, 0, 0]) {
  const m = st.eqToHor;
  const x = v[0], y = v[1], z = v[2];
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

/** Altitude and azimuth (radians; az from north through east in [0, 2π)) of a world direction. */
export function dirToAltAz(d, out = { alt: 0, az: 0 }) {
  out.alt = Math.asin(Math.max(-1, Math.min(1, d[1])));
  const az = Math.atan2(d[0], -d[2]);
  out.az = az < 0 ? az + TAU : az;
  return out;
}

/** The browser's IANA time zone, or undefined. */
function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch (e) { return undefined; }
}

/**
 * Create the observer.
 * @param {{
 *   studio?: { latDeg: number, lonDeg: number, place: string } | null,
 *   place?: { latDeg: number, lonDeg: number, place?: string, source?: SkyState['source'] },
 *   date?: Date | string | number | null,
 *   timeZone?: string,
 *   tick?: boolean,
 * }} [opts]
 *   studio: config STUDIO (enables useStudio()). place: the initial place (default guessObserver(), source 'timezone').
 *   date: freeze the clock at this instant (the offset still applies; the 30 s tick is off) — for the dev harness and
 *   tests. timeZone: the caption's clock zone (default the browser's). tick: false disables the 30 s refresh.
 * @returns {{
 *   get: () => SkyState,
 *   setOffsetHours: (h: number) => void,
 *   stepHours: (dh: number) => void,
 *   now: () => void,
 *   setPlace: (latDeg: number, lonDeg: number, source?: SkyState['source'], place?: string) => boolean,
 *   locate: () => Promise<SkyState>,
 *   useStudio: () => boolean,
 *   setDate: (date: Date|string|number|null) => void,
 *   caption: () => string,
 *   localTime: () => string,
 *   onChange: (fn: (sky: SkyState, reason: 'time'|'place'|'tick') => void) => () => void,
 *   dispose: () => void,
 * }}
 *   setOffsetHours clamps to ±168 h. now() sets the offset to 0. setPlace clamps the latitude, wraps the longitude and
 *   returns false for non-numbers. locate() asks for geolocation (call it from a click only); the position is never
 *   stored or sent. Listeners run synchronously after every change; only 'tick' comes without a user action.
 */
export function createObserver(opts = {}) {
  const studio = opts.studio || null;
  const timeZone = opts.timeZone || localZone();
  let frozen = opts.date != null ? new Date(opts.date).getTime() : null;
  if (frozen != null && !Number.isFinite(frozen)) frozen = null;

  const start = opts.place || guessObserver();
  /** @type {SkyState} */
  const st = {
    latDeg: 0, lonDeg: 0, place: '', guessed: false, source: 'timezone',
    offsetHours: 0, date: new Date(0), jd: 0, lstRad: 0, s: 1,
    eqToHor: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    obliquity: 0, monthLon: new Float32Array(12),
    sun: { ra: 0, dec: 0, lambda: 0, alt: 0, az: 0, dir: [0, 1, 0] },
    moon: { ra: 0, dec: 0, alt: 0, az: 0, dir: [0, 1, 0], illuminated: 0, waxing: true, phaseName: 'new' },
    version: 0,
  };
  let monthYear = NaN;
  const subs = [];
  const eq = [0, 0, 0];
  const aa = { alt: 0, az: 0 };

  function applyPlace(latDeg, lonDeg, source, place) {
    st.latDeg = Math.max(-90, Math.min(90, latDeg));
    st.lonDeg = ((((lonDeg + 180) % 360) + 360) % 360) - 180;
    st.source = source;
    st.guessed = source === 'timezone';
    st.place = place || '';
  }

  function compute() {
    const base = frozen != null ? frozen : Date.now();
    st.date.setTime(base + st.offsetHours * 3600000);
    const jd = julianDate(st.date);
    st.jd = jd;
    st.lstRad = localSiderealTime(jd, st.lonDeg * D2R);
    const m = equatorialToHorizon(st.latDeg * D2R, st.lstRad);
    for (let i = 0; i < 9; i++) st.eqToHor[i] = m[i];
    st.s = st.latDeg >= 0 ? 1 : -1;
    st.obliquity = obliquity(jd);
    const year = st.date.getUTCFullYear();
    if (year !== monthYear) { monthLongitudes(year, st.monthLon); monthYear = year; }

    const sun = sunPosition(jd);
    st.sun.ra = sun.ra; st.sun.dec = sun.dec; st.sun.lambda = sun.lambda;
    toHorizon(st, equatorialVector(sun.ra, sun.dec, eq), st.sun.dir);
    dirToAltAz(st.sun.dir, aa);
    st.sun.alt = aa.alt; st.sun.az = aa.az;

    const moon = moonPosition(jd);
    st.moon.ra = moon.ra; st.moon.dec = moon.dec;
    toHorizon(st, equatorialVector(moon.ra, moon.dec, eq), st.moon.dir);
    dirToAltAz(st.moon.dir, aa);
    st.moon.alt = aa.alt; st.moon.az = aa.az;
    st.moon.illuminated = moon.illuminated;
    st.moon.waxing = moon.waxing;
    st.moon.phaseName = phaseName(moon.illuminated, moon.waxing);

    st.version++;
  }

  function emit(reason) {
    for (let i = 0; i < subs.length; i++) subs[i](st, reason);
  }

  function update(reason) { compute(); emit(reason); }

  applyPlace(start.latDeg, start.lonDeg, start.source || (opts.place ? 'manual' : 'timezone'), start.place);
  compute();

  // The 30 s refresh (skipped while the page is hidden or the clock is frozen) and a catch-up when the page returns.
  const doc = typeof document !== 'undefined' ? document : null;
  let timer = null;
  const onVisible = () => { if (doc && !doc.hidden && frozen == null) update('tick'); };
  if (opts.tick !== false && typeof setInterval === 'function') {
    timer = setInterval(() => {
      if (frozen != null || (doc && doc.hidden)) return;
      update('tick');
    }, TICK_MS);
    if (doc) doc.addEventListener('visibilitychange', onVisible);
  }

  const api = {
    get: () => st,

    setOffsetHours(h) {
      const v = Math.max(-OFFSET_LIMIT_H, Math.min(OFFSET_LIMIT_H, +h || 0));
      if (v === st.offsetHours) return;
      st.offsetHours = v;
      update('time');
    },
    stepHours(dh) {
      api.setOffsetHours(st.offsetHours + (+dh || 0));
    },
    now() {
      st.offsetHours = 0;
      update('time');
    },
    setPlace(latDeg, lonDeg, source = 'manual', place = '') {
      const la = +latDeg, lo = +lonDeg;
      if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
      applyPlace(la, lo, source, place);
      update('place');
      return true;
    },
    locate() {
      const geo = typeof navigator !== 'undefined' && navigator.geolocation;
      if (!geo) return Promise.reject(new Error('Geolocation is not available'));
      return new Promise((resolve, reject) => {
        geo.getCurrentPosition(
          (pos) => {
            api.setPlace(pos.coords.latitude, pos.coords.longitude, 'geolocation', '');
            resolve(st);
          },
          (err) => reject(err),
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
        );
      });
    },
    useStudio() {
      if (!studio) return false;
      return api.setPlace(studio.latDeg, studio.lonDeg, 'studio', studio.place || '');
    },
    setDate(date) {
      const t = date == null ? null : new Date(date).getTime();
      frozen = t != null && Number.isFinite(t) ? t : null;
      update('time');
    },
    caption() {
      return formatCaption(st, { timeZone });
    },
    localTime() {
      return formatObserverTime(st, { timeZone });
    },
    onChange(fn) {
      subs.push(fn);
      return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); };
    },
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
      if (doc) doc.removeEventListener('visibilitychange', onVisible);
      subs.length = 0;
    },
  };
  return api;
}
