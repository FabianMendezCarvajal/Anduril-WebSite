// Low-precision positional astronomy for the sky above the visitor.
// Accuracy: Sun ~0.01 deg, Moon ~0.3 deg, sidereal time ~0.1 s. Ample for a chart drawn on a screen.
//
// Frames
// - Equatorial (J2000): X toward RA 0h on the equator, Y toward RA 6h, Z toward the north celestial pole.
// - Horizon (the 3D world): +Y zenith, +X east, -Z north (so +Z south, -X west). Three.js is Y-up.
//   equatorialToHorizon(latRad, lstRad) returns the 3x3 rotation (row-major array of 9) that maps the first to the second.

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
const TAU = Math.PI * 2;
const wrap = (a) => ((a % TAU) + TAU) % TAU;

/** Julian Date for a JS Date (UTC). */
export function julianDate(date = new Date()) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Greenwich mean sidereal time, radians. */
export function gmst(jd) {
  const d = jd - 2451545.0;
  const t = d / 36525;
  const deg = 280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - (t * t * t) / 38710000;
  return wrap(deg * D2R);
}

/** Local sidereal time, radians. lonRad is east-positive. */
export function localSiderealTime(jd, lonRad) {
  return wrap(gmst(jd) + lonRad);
}

/** Mean obliquity of the ecliptic, radians. */
export function obliquity(jd) {
  const t = (jd - 2451545.0) / 36525;
  return (23.439291 - 0.0130042 * t) * D2R;
}

/** Ecliptic longitude/latitude (rad) to RA/Dec (rad). */
export function eclipticToEquatorial(lambda, beta, eps) {
  const ra = Math.atan2(Math.sin(lambda) * Math.cos(eps) - Math.tan(beta) * Math.sin(eps), Math.cos(lambda));
  const dec = Math.asin(Math.sin(beta) * Math.cos(eps) + Math.cos(beta) * Math.sin(eps) * Math.sin(lambda));
  return { ra: wrap(ra), dec };
}

/** The Sun: ecliptic longitude and RA/Dec, radians. */
export function sunPosition(jd) {
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) * D2R;
  const g = (357.528 + 0.9856003 * n) * D2R;
  const lambda = wrap(L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R);
  const eps = obliquity(jd);
  return { lambda, beta: 0, ...eclipticToEquatorial(lambda, 0, eps) };
}

/** The Moon: ecliptic and equatorial position (rad), and the illuminated fraction 0..1. */
export function moonPosition(jd) {
  const n = jd - 2451545.0;
  const Lp = (218.316 + 13.176396 * n) * D2R; // mean longitude
  const Mp = (134.963 + 13.064993 * n) * D2R; // mean anomaly
  const F = (93.272 + 13.22935 * n) * D2R; // argument of latitude
  const D = (297.85 + 12.190749 * n) * D2R; // mean elongation
  const M = (357.529 + 0.98560028 * n) * D2R; // Sun's mean anomaly
  const lambda = wrap(
    Lp +
      (6.289 * Math.sin(Mp) +
        1.274 * Math.sin(2 * D - Mp) +
        0.658 * Math.sin(2 * D) +
        0.214 * Math.sin(2 * Mp) -
        0.186 * Math.sin(M) -
        0.114 * Math.sin(2 * F)) *
        D2R
  );
  const beta =
    (5.128 * Math.sin(F) + 0.281 * Math.sin(Mp + F) + 0.278 * Math.sin(Mp - F) + 0.173 * Math.sin(2 * D - F)) * D2R;
  const eq = eclipticToEquatorial(lambda, beta, obliquity(jd));
  const sun = sunPosition(jd);
  const cosElong = Math.cos(beta) * Math.cos(lambda - sun.lambda);
  const illuminated = (1 - cosElong) / 2;
  // Waxing while the Moon is east of the Sun (0 < elongation < 180 deg).
  const waxing = Math.sin(lambda - sun.lambda) > 0;
  return { lambda, beta, ...eq, illuminated, waxing };
}

/** Unit vector in the equatorial frame for RA/Dec (rad). Writes into out (array of 3) if given. */
export function equatorialVector(ra, dec, out = [0, 0, 0]) {
  const c = Math.cos(dec);
  out[0] = c * Math.cos(ra);
  out[1] = c * Math.sin(ra);
  out[2] = Math.sin(dec);
  return out;
}

/**
 * Rotation from the equatorial frame to the horizon frame (+X east, +Y zenith, -Z north),
 * row-major 3x3. Use with THREE.Matrix4().set(m0,m1,m2,0, m3,m4,m5,0, m6,m7,m8,0, 0,0,0,1).
 */
export function equatorialToHorizon(latRad, lstRad) {
  const sl = Math.sin(latRad), cl = Math.cos(latRad);
  const ss = Math.sin(lstRad), cs = Math.cos(lstRad);
  // a = toward the meridian on the equator, b = toward the west, c = toward the pole.
  // east = -b, up = sin(lat) c + cos(lat) a, south(+Z) = sin(lat) a - cos(lat) c
  return [
    -ss, cs, 0, // X east
    cl * cs, cl * ss, sl, // Y zenith
    sl * cs, sl * ss, -cl, // Z south
  ];
}

/** Altitude and azimuth (rad, azimuth from north through east) of RA/Dec for an observer. */
export function altAz(ra, dec, latRad, lstRad) {
  const m = equatorialToHorizon(latRad, lstRad);
  const p = equatorialVector(ra, dec);
  const x = m[0] * p[0] + m[1] * p[1] + m[2] * p[2];
  const y = m[3] * p[0] + m[4] * p[1] + m[5] * p[2];
  const z = m[6] * p[0] + m[7] * p[1] + m[8] * p[2];
  return { alt: Math.asin(Math.max(-1, Math.min(1, y))), az: wrap(Math.atan2(x, -z)) };
}

/** J2000 equatorial -> galactic rotation (row-major 3x3, IAU). l = atan2(y, x), b = asin(z). */
export const EQUATORIAL_TO_GALACTIC = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.44482963, 0.7469822445,
  -0.867666149, -0.1980763734, 0.4559837762,
];

/** The twelve zodiac signs, each 30 deg of ecliptic longitude starting at the March equinox. */
export const ZODIAC = [
  ['Aries', '♈'], ['Taurus', '♉'], ['Gemini', '♊'], ['Cancer', '♋'], ['Leo', '♌'], ['Virgo', '♍'],
  ['Libra', '♎'], ['Scorpio', '♏'], ['Sagittarius', '♐'], ['Capricorn', '♑'], ['Aquarius', '♒'], ['Pisces', '♓'],
];

// A rough observer from the browser's time zone, so the sky is "yours" without asking for location.
const ZONES = {
  'America/Bogota': [4.711, -74.0721, 'Bogotá'], 'America/Mexico_City': [19.4326, -99.1332, 'Mexico City'],
  'America/New_York': [40.7128, -74.006, 'New York'], 'America/Chicago': [41.8781, -87.6298, 'Chicago'],
  'America/Denver': [39.7392, -104.9903, 'Denver'], 'America/Los_Angeles': [34.0522, -118.2437, 'Los Angeles'],
  'America/Toronto': [43.6532, -79.3832, 'Toronto'], 'America/Vancouver': [49.2827, -123.1207, 'Vancouver'],
  'America/Lima': [-12.0464, -77.0428, 'Lima'], 'America/Santiago': [-33.4489, -70.6693, 'Santiago'],
  'America/Argentina/Buenos_Aires': [-34.6037, -58.3816, 'Buenos Aires'], 'America/Sao_Paulo': [-23.5505, -46.6333, 'São Paulo'],
  'America/Caracas': [10.4806, -66.9036, 'Caracas'], 'America/Panama': [8.9824, -79.5199, 'Panama City'],
  'America/Guayaquil': [-2.1709, -79.9224, 'Guayaquil'], 'America/Costa_Rica': [9.9281, -84.0907, 'San José'],
  'Europe/London': [51.5074, -0.1278, 'London'], 'Europe/Madrid': [40.4168, -3.7038, 'Madrid'],
  'Europe/Paris': [48.8566, 2.3522, 'Paris'], 'Europe/Berlin': [52.52, 13.405, 'Berlin'],
  'Europe/Amsterdam': [52.3676, 4.9041, 'Amsterdam'], 'Europe/Lisbon': [38.7223, -9.1393, 'Lisbon'],
  'Europe/Rome': [41.9028, 12.4964, 'Rome'], 'Asia/Tokyo': [35.6762, 139.6503, 'Tokyo'],
  'Asia/Singapore': [1.3521, 103.8198, 'Singapore'], 'Asia/Dubai': [25.2048, 55.2708, 'Dubai'],
  'Australia/Sydney': [-33.8688, 151.2093, 'Sydney'], 'Africa/Johannesburg': [-26.2041, 28.0473, 'Johannesburg'],
};

/** { latDeg, lonDeg, place, guessed } from the time zone; falls back to Bogotá. */
export function guessObserver() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* ignore */ }
  const hit = ZONES[tz];
  if (hit) return { latDeg: hit[0], lonDeg: hit[1], place: hit[2], guessed: true };
  // Unknown zone: longitude from the UTC offset, a temperate latitude, no place name.
  const off = -new Date().getTimezoneOffset() / 60;
  if (tz) return { latDeg: 20, lonDeg: Math.max(-180, Math.min(180, off * 15)), place: '', guessed: true };
  return { latDeg: 4.711, lonDeg: -74.0721, place: 'Bogotá', guessed: true };
}
