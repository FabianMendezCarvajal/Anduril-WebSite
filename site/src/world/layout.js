// Shared layout constants of the 3D world (spec 7.2) and the station table (spec 3.2).
// Pure data and pure functions: no three.js import, so core/camera-rig.js and the no-WebGL fallback can use it.
//
// Frames (spec 2.1): world = the observer's horizon frame, +Y zenith, +X east, -Z north, +Z south, -X west.
// Azimuth az is measured from north through east, direction (cos(alt)·sin(az), sin(alt), -cos(alt)·cos(az)).
// 1 world unit ≈ 1 m of ground. s = +1 when the observer's latitude >= 0 (the traverse sweeps through the south), else -1.

/** World-space constants, exactly as spec 7.2. Units: world units (≈ m), degrees where named *_DEG, CSS px where named *_PX. */
export const LAYOUT = Object.freeze({
  EYE_HEIGHT: 1.7,
  GROUND_RADIUS: 600, GROUND_SEGMENTS: 128,
  TERRAIN_SIZE: 256, TERRAIN_RES: 256,          // field covers x,z ∈ [-128,128], mirrored beyond
  CONTOUR_INTERVAL: 0.5, INDEX_EVERY: 5,
  CALM_PLATE: [6.0, 7.5],                        // contours fade in between these radii
  CONTOUR_FADE: [150, 380],
  CHART_R_MAX: 400,
  ROSE_SCALE: 0.08,                              // world units per SVG unit; SVG box 100 → 8 units
  ROSE_TIP: Object.freeze({ W: 3.92, NES: 3.04, INTER: 1.92 }),
  INSTRUMENT_RADIUS: 5.6, INSTRUMENT_Y: 0.005,
  BEZEL_HAIRLINES: [4.46, 5.34],
  BEZEL_TICKS: [[5, 0.12], [15, 0.20], [45, 0.28], [90, 0.36]], // [step deg, length]
  WAYPOINT_R: 4.72, WAYPOINT_SIZE: 0.15, WAYPOINT_ACTIVE_SIZE: 0.19,
  METHOD_STUB: [3.2, 4.72],                      // leg 1 radial at az 090
  WAYPOINT_LABEL_R: 6.3, BEZEL_LABEL_R: 6.0,
  BEARING_START: 5.6, BEARING_END: 70, SERVICE_STEP_DEG: 6,
  STALL: Object.freeze({ r0: 5.6, r1: 24 }),
  HILLS: Object.freeze({ r: 13, stepDeg: 12, sigma: 0.75, interval: 10, index: 50 }),
  CONTACT: Object.freeze({ r0: 3.92, waypoints: [8, 14, 22, 34, 52], end: 90 }),
  SUN_MOON_DEG: 2.0, SUN_MOON_PX: [18, 40],
  STAR_GAP_DEG: 0.6,
  NEAR: 0.1, FAR: 1000,
  SHEET_STEP: 22.5,
  WINDOW_BOX_UNITS: 8,                           // footer solve
});

/**
 * Screen-space constants shared by world/index.js, the rig and the director (CSS px unless noted).
 * Not part of LAYOUT so that LAYOUT stays exactly as spec 7.2.
 */
export const SCREEN = Object.freeze({
  CALM_FEATHER: 64,        // uCalmFeather = 64 · dpr
  CALM_STRENGTH: 0.8,      // 0.95 under prefers-contrast: more
  CALM_STRENGTH_MORE: 0.95,
  PINE_INSET: 24,          // pine panel rects are inset by this before upload (world/index.js does it)
  PINE_FEATHER: 24,        // uPineFeather = 24 · dpr
  NIGHT_SPREAD: 0.35,      // uNightSpread; 0 under reduced motion
  MISREG_PX: [4, -2],      // plate B offset at misreg = 1, in CSS px, gl_FragCoord orientation (y up: -2 = 2 px down)
  TOUCH_RESIZE_DH: 120,    // touch devices ignore height-only resizes up to this many CSS px
  FIT_COPY_GAP: 32,        // auto-fit: subject clears the copy column's right edge by this
  FIT_EDGE_GAP: 24,        // auto-fit: subject stays this far inside the right viewport edge
  WINDOW_SIZE: 160,        // #rose-window side (96 on narrow)
  WINDOW_SIZE_NARROW: 96,
});

/** Service ids in row order (03), which is also the order of the marker symbols. */
export const SERVICES = Object.freeze(['transform', 'crm', 'data', 'custom', 'integrate', 'managed']);

/** The example survey scores (07) in row order: Data quality, Integration health, Security & access, Adoption, Reporting trust. */
export const SURVEY_EXAMPLE = Object.freeze([41, 33, 68, 52, 27]);

/**
 * Bearing of sheet k (1..9), degrees, unwrapped: 90 + s · 22.5 · (k - 1).
 * North (s = +1): 090 … 270 through the south. South (s = -1): 090, 067.5 … -90 (= 270) through the north.
 * @param {number} k sheet number 1..9
 * @param {number} s traverse side, +1 or -1
 * @returns {number} degrees
 */
export const sheetBearing = (k, s) => 90 + s * 22.5 * (k - 1);   // k = 1..9

/**
 * @typedef {object} Station
 * @property {string} key      '01', '01b', '02' … '09', 'F'
 * @property {number} index    scroll index i (0..10), the position in STATIONS
 * @property {string} sheet    sheet number shown in the readout ('01'..'09'; the footer reads '09')
 * @property {string} anchor   CSS selector of the wide-layout scroll anchor
 * @property {number} azN      north-hemisphere azimuth, degrees (F: az09 + 90, see stationAz)
 * @property {number} pitch    degrees, positive looks up
 * @property {number} dist     world units behind the origin, opposite the facing
 * @property {number} height   eye height, world units (F: solved each frame; this is the 1440 × 900, P = 160 value)
 * @property {number} fov      vertical field of view, degrees
 * @property {number} sx       screen fraction from the left where the look direction lands (F: solved from #rose-window)
 * @property {number} sy       screen fraction from the top (F: solved)
 * @property {boolean} ground  a ground station (auto-fit in wide/medium; narrow fov 54 and dist/height × 1.3)
 * @property {boolean} footer  the footer plan view (height and lens shift solved from #rose-window)
 */

/**
 * @type {ReadonlyArray<Readonly<Station>>} The station table of spec 3.2 (wide layout, north values), indexed by scroll index.
 * Station 01 (pitch 14.5, fov 50, sx 0.68) frames more sky than the first draft (12 / 42 / 0.70): the frame top rises to
 * altitude 39.5° while the horizon stays at y = 0.777, so the poster's rule and the hero note keep their places.
 * Station 08 is a rose macro (pitch -50, dist 6.4, height 7.6, fov 34; still aimed at the rose, atan(7.6 / 6.4) = 49.9°):
 * the rose fills the right half and the bezel crops at the frame edges, so the frame is distinct from 04's high stand.
 */
export const STATIONS = Object.freeze([
  { key: '01',  index: 0,  sheet: '01', anchor: '#top',         azN: 90,     pitch: 14.5, dist: 0, height: 1.7, fov: 50, sx: 0.68, sy: 0.50, ground: false, footer: false },
  { key: '01b', index: 1,  sheet: '01', anchor: '#manifesto',   azN: 101.25, pitch: -2,  dist: 0,  height: 1.7,  fov: 40, sx: 0.66, sy: 0.42, ground: false, footer: false },
  { key: '02',  index: 2,  sheet: '02', anchor: '#terrain',     azN: 112.5,  pitch: 4,   dist: 0,  height: 1.7,  fov: 40, sx: 0.68, sy: 0.50, ground: false, footer: false },
  { key: '03',  index: 3,  sheet: '03', anchor: '#services',    azN: 135,    pitch: -6,  dist: 0,  height: 1.7,  fov: 40, sx: 0.72, sy: 0.42, ground: false, footer: false },
  { key: '04',  index: 4,  sheet: '04', anchor: '#method',      azN: 157.5,  pitch: -36, dist: 16, height: 11.5, fov: 38, sx: 0.73, sy: 0.55, ground: true,  footer: false },
  { key: '05',  index: 5,  sheet: '05', anchor: '#field-notes', azN: 180,    pitch: 12,  dist: 0,  height: 1.7,  fov: 40, sx: 0.86, sy: 0.50, ground: false, footer: false },
  { key: '06',  index: 6,  sheet: '06', anchor: '#clients',     azN: 202.5,  pitch: 8,   dist: 0,  height: 1.7,  fov: 40, sx: 0.50, sy: 0.50, ground: false, footer: false },
  { key: '07',  index: 7,  sheet: '07', anchor: '#survey',      azN: 225,    pitch: -44, dist: 4,  height: 16,   fov: 38, sx: 0.72, sy: 0.50, ground: true,  footer: false },
  { key: '08',  index: 8,  sheet: '08', anchor: '#about',       azN: 247.5,  pitch: -50, dist: 6.4, height: 7.6, fov: 34, sx: 0.74, sy: 0.50, ground: true,  footer: false },
  { key: '09',  index: 9,  sheet: '09', anchor: '#contact',     azN: 270,    pitch: -10, dist: 7,  height: 2.6,  fov: 40, sx: 0.78, sy: 0.52, ground: true,  footer: false },
  { key: 'F',   index: 10, sheet: '09', anchor: '#colophon',    azN: 360,    pitch: -90, dist: 0,  height: 84,   fov: 30, sx: 0.50, sy: 0.50, ground: false, footer: true },
].map(Object.freeze));

/** Station keys in scroll order. */
export const STATION_KEYS = Object.freeze(STATIONS.map((st) => st.key));

/**
 * Index of a station key ('01', '01b', …, '09', 'F'; case-insensitive), or -1.
 * @param {string} key
 */
export function stationIndex(key) {
  const k = String(key).toLowerCase();
  for (let i = 0; i < STATIONS.length; i++) if (STATIONS[i].key.toLowerCase() === k) return i;
  return -1;
}

/**
 * Live (unwrapped) azimuth of a station for traverse side s, degrees: 90 + s · (azN - 90);
 * the footer F continues the yaw +90 from station 09: 360 in the north, 0 in the south.
 * @param {Station} st
 * @param {number} s +1 or -1
 */
export function stationAz(st, s) {
  if (st.footer) return 90 + s * 180 + 90;
  return 90 + s * (st.azN - 90);
}
