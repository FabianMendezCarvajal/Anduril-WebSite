// The camera rig (spec 2.13, 3.2, 5.1): stations, interpolation, damping, auto-fit, the footer solve and the readout.
// Pure maths with no three.js import, so the header readout also works in the no-WebGL fallback.
//
// The camera model (identical to what world/index.js applies to the THREE.PerspectiveCamera):
//   rotation.order = 'YXZ', rotation.y = -az, rotation.x = pitch, rotation.z = 0        (radians there; degrees here)
//   position = (-sin(az) · dist, height, cos(az) · dist)                                (stands behind the origin)
//   setViewOffset(W, H, (0.5 - sx) · W, (0.5 - sy) · H, W, H)                           (the look direction lands at (sx, sy))
//
// Usage (director):
//   const rig = createRig();  rig.setSide(sky.s);  rig.setMode('wide');  rig.fit({ w, h }, copyRight);   // on resize
//   each frame: const target = rig.sample(index, w, scrollSample); const cam = rig.damp(target, dt);
//               const text = rig.readout(cam, sheet);
// Returned objects are reused by the rig: copy them (core/frame.js copyCam) if you need to keep them.

import { STATIONS, LAYOUT, SCREEN, stationAz, sheetBearing } from '../world/layout.js';

const D2R = Math.PI / 180;

/** The 32 points of the compass, clockwise from north, 11.25 degrees apart (spec 2.13). */
export const COMPASS_32 = Object.freeze([
  'N', 'N BY E', 'NNE', 'NE BY N', 'NE', 'NE BY E', 'ENE', 'E BY N',
  'E', 'E BY S', 'ESE', 'SE BY E', 'SE', 'SE BY S', 'SSE', 'S BY E',
  'S', 'S BY W', 'SSW', 'SW BY S', 'SW', 'SW BY W', 'WSW', 'W BY S',
  'W', 'W BY N', 'WNW', 'NW BY W', 'NW', 'NW BY N', 'NNW', 'N BY W',
]);

/** Wrap degrees to [0, 360). */
export const wrap360 = (deg) => ((deg % 360) + 360) % 360;

/**
 * Nearest of the 32 compass points for an azimuth in degrees (any range).
 * @param {number} az
 */
export function compassName(az) {
  return COMPASS_32[Math.round(wrap360(az) / 11.25) % 32];
}

/**
 * Azimuth as the readout prints it: modulo 360, one decimal, three integer digits ('090.0', '337.5', '000.0').
 * @param {number} az degrees, any range
 */
export function formatBearing(az) {
  const a = wrap360(Math.round(az * 10) / 10);
  return (a >= 359.95 ? 0 : a).toFixed(1).padStart(5, '0');
}

/**
 * Layout mode from the viewport size (spec 5.1): wide >= 1200; medium 768..1199 with aspect >= 1 and height >= 500;
 * otherwise narrow. A landscape phone (768..1199 wide, under 500 tall) is narrow (review resp-02): the medium layout
 * put its hero CTAs below the fold. The CSS media queries (styles/layout.css) match this exactly.
 * @param {number} w CSS px
 * @param {number} h CSS px
 * @returns {'wide'|'medium'|'narrow'}
 */
export function layoutMode(w, h) {
  if (w >= 1200) return 'wide';
  if (h < 500) return 'narrow';
  if (w >= 768 && w >= h) return 'medium';
  return 'narrow';
}

/**
 * A fresh CamParams object (degrees). Besides the seven camera fields of spec 7.4 it carries `bearing`: the traverse
 * bearing the readout prints (equal to az at every station except the footer, where it stays at station 09's az, so
 * the footer reads 270 in both hemispheres). sample() blends it and damp() damps it like the other fields.
 */
export function createCamParams(src) {
  const p = { az: 90, pitch: 14.5, dist: 0, height: 1.7, fov: 50, sx: 0.68, sy: 0.5, bearing: 90 };
  if (src) {
    p.az = src.az; p.pitch = src.pitch; p.dist = src.dist; p.height = src.height; p.fov = src.fov; p.sx = src.sx; p.sy = src.sy;
    p.bearing = typeof src.bearing === 'number' ? src.bearing : src.az;
  }
  return p;
}

/**
 * Project a world point to viewport CSS px with the rig's camera model (matches three's PerspectiveCamera with the
 * YXZ rotation and setViewOffset lens shift). This is the default `projectFn` of fit(); world/index.js offers the same
 * maths through its THREE camera.
 * @param {{az:number,pitch:number,dist:number,height:number,fov:number,sx:number,sy:number}} params degrees
 * @param {{w:number,h:number}} view CSS px
 * @param {number} x @param {number} y @param {number} z  world point
 * @param {{x:number,y:number,visible:boolean,depth:number}} out written and returned
 */
export function project(params, view, x, y, z, out) {
  const az = params.az * D2R, ph = params.pitch * D2R;
  const sa = Math.sin(az), ca = Math.cos(az), sp = Math.sin(ph), cp = Math.cos(ph);
  // Camera position and basis (see the header comment for the derivation from the YXZ Euler angles).
  const dx = x - (-sa * params.dist), dy = y - params.height, dz = z - (ca * params.dist);
  const xr = dx * ca + dz * sa;                          // right   = ( cos az, 0, sin az)
  const yu = -dx * sa * sp + dy * cp + dz * ca * sp;     // up      = (-sin az sin p, cos p, cos az sin p)
  const depth = dx * sa * cp + dy * sp - dz * ca * cp;   // forward = ( sin az cos p, sin p, -cos az cos p)
  const ty = Math.tan(params.fov * D2R * 0.5), tx = ty * (view.w / view.h);
  out.depth = depth;
  out.visible = depth > LAYOUT.NEAR;
  const d = depth > 1e-6 ? depth : 1e-6;
  out.x = view.w * (params.sx + xr / d / (2 * tx));
  out.y = view.h * (params.sy - yu / d / (2 * ty));
  return out;
}

/**
 * Footer plan-view solve (spec 3.2): the rose window, a square of P CSS px centred at (cx, cy) in a viewport of
 * vw × vh, receives the 8-unit rose box. Writes sx, sy and height into `out` (fov is the station's 30 deg).
 * @param {{x0:number,y0:number,x1:number,y1:number}|null} win rose window rect (viewport CSS px) or null for the default
 * @param {number} vw @param {number} vh  viewport (canvas) CSS px
 * @param {number} fov degrees
 * @param {number} defaultSize P when win is null (160 wide, 96 narrow)
 * @param {{sx:number,sy:number,height:number}} out
 */
export function solveFooter(win, vw, vh, fov, defaultSize, out) {
  let cx = vw * 0.5, cy = vh * 0.5, P = defaultSize;
  if (win && win.x1 > win.x0) {
    cx = (win.x0 + win.x1) * 0.5;
    cy = (win.y0 + win.y1) * 0.5;
    P = win.x1 - win.x0;
  }
  out.sx = cx / vw;
  out.sy = cy / vh;
  out.height = (LAYOUT.WINDOW_BOX_UNITS * vh) / (2 * P * Math.tan(fov * D2R * 0.5));
  return out;
}

// --- auto-fit subjects (world points at ground level), rebuilt when the side changes -----------------------------

function circlePoints(r, n, y, out) {
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    out.push(Math.sin(a) * r, y, -Math.cos(a) * r);
  }
  return out;
}

/** Flat [x,y,z,…] arrays of the projected subjects of the ground stations (spec 2.13), keyed by station index. */
function fitSubjects(s) {
  const subj = {};
  // 04: the bezel circle r = 5.4, 16 samples, plus the anchors of its five waypoint labels (r = 6.3 at az 90 + s · 45 · k),
  // kept on the canvas: at f = 1 the W label's anchor lies past the right edge, and a label whose anchor is off the
  // canvas is not shown (world/labels.js).
  // 08: the rose macro. The subject is the rose itself (a circle r = 4.0 just outside the W tip at 3.92, so it fits at
  // any drag angle); the bezel is allowed to crop at the frame edges.
  subj[8] = circlePoints(4.0, 16, LAYOUT.INSTRUMENT_Y, []);
  subj[4] = circlePoints(5.4, 16, LAYOUT.INSTRUMENT_Y, []);
  for (let k = 0; k < 5; k++) {
    const a = (90 + s * 45 * k) * D2R;
    subj[4].push(Math.sin(a) * LAYOUT.WAYPOINT_LABEL_R, LAYOUT.INSTRUMENT_Y, -Math.cos(a) * LAYOUT.WAYPOINT_LABEL_R);
  }
  // 07: the five hills' outer rings (contour 10 of a hill of the maximum score 100, so try mode never breaks the fit).
  const H = LAYOUT.HILLS, ring = H.sigma * Math.sqrt(2 * Math.log(100 / H.interval));
  const hills = [];
  for (let k = 0; k < 5; k++) {
    const a = (sheetBearing(7, s) + (k - 2) * H.stepDeg) * D2R;
    const cx = Math.sin(a) * H.r, cz = -Math.cos(a) * H.r;
    for (let j = 0; j < 8; j++) {
      const b = (j / 8) * Math.PI * 2;
      hills.push(cx + Math.sin(b) * ring, 0, cz - Math.cos(b) * ring);
    }
  }
  subj[7] = hills;
  // 09: the rose (its eight drawn tips: N/E/S 3.04, W 3.92, intercardinals 1.92) plus the route west to r = 52.
  const T = LAYOUT.ROSE_TIP, y = LAYOUT.INSTRUMENT_Y, ic = T.INTER * Math.SQRT1_2;
  const p9 = [0, y, -T.NES, T.NES, y, 0, 0, y, T.NES, -T.W, y, 0, ic, y, -ic, ic, y, ic, -ic, y, ic, -ic, y, -ic];
  for (const r of LAYOUT.CONTACT.waypoints) p9.push(-r, 0, 0);
  subj[9] = p9;
  return subj;
}

/** Stations whose subject keeps the wide screen x on medium (review resp-06); the others are pulled 25 % inward. */
const MEDIUM_KEEP_SX = new Set(['07', '09']);

// Narrow 09 (review resp-13). At the usual × 1.3 the rose ran off both edges of a phone (its N and S tips lie 3.04 to
// the side) and its near E kite reached about 45 px into the pine contact panel. × 1.9 fits the width with about
// 20 px to spare at 320 × 640. Vertically the rose then spans from the horizon at sy - 0.173 to the near tip at
// sy + 0.276 of the canvas height, and the plate (52svh) starts a fixed number of px below the viewport top, so sy
// follows the height: the rose is centred in a plate whose top sits NARROW_09_PLATE_TOP px down (where clamped, at
// (sy - 0.21) of the height). The #contact anchor lands its plate exactly there (styles/layout.css: scroll-margin-top
// max(72px, clamp(11lvh, 128px, 21lvh)); the 72 px anchor offset left the near tip about 30 px inside the opaque pine
// panel), and the acceptance hold (0.2 vh, 133 px on a 390 × 664 phone) is a few px lower: in both the whole rose and
// the horizon are inside the plate. Keep the two in step.
const NARROW_09_SCALE = 1.9;
const NARROW_09_PLATE_TOP = 128;
const NARROW_09_KEY = '09';
/** Narrow 09's sy for a canvas `h` CSS px tall: 0.41 at 640, 0.40 at 664, 0.335 at 1024 (0.42 until fit() runs). */
const narrow09Sy = (h) => (h > 0 ? Math.min(0.42, Math.max(0.32, 0.21 + NARROW_09_PLATE_TOP / h)) : 0.42);

// Narrow 01 (review art-08): the hero has no plate. Its copy fills the top of a phone, so the look point drops to 0.58
// and the horizon to 0.58 + tan 14.5° / (2 tan 29°) = 0.813 of the canvas height: a band of open sky shows between the
// buttons and the note, which styles/layout.css (--hero-horizon) places just above that horizon.
const NARROW_HERO_SY = 0.58;
const NARROW_HERO_KEY = '01';

/**
 * Create the camera rig.
 * @param {{ mode?: 'wide'|'medium'|'narrow', side?: number, reducedMotion?: boolean }} [opts]
 * @returns {{
 *   setMode: (mode: 'wide'|'medium'|'narrow') => void,
 *   setSide: (s: number) => void,
 *   setReducedMotion: (on: boolean) => void,
 *   fit: (view: {w:number,h:number}, copyRight: number|ArrayLike<number>, projectFn?: typeof project) => number[],
 *   sample: (index: number, w: number, sample?: {vw?:number, vh?:number, window?: object|null}) => object,
 *   damp: (params: object, dt: number) => object,
 *   snap: (params?: object) => object,
 *   readout: (params: {az:number}, sheet: string) => string,
 *   station: (i: number) => object,
 *   readonly mode: string, readonly side: number, readonly moving: boolean, readonly factors: number[],
 * }}
 *
 * - setMode / setSide recompute the live station table (live az = 90 + s · (azN - 90); F = az09 + 90). Medium: fov + 4
 *   and sx pulled 25 % toward the centre (except 07 and 09, which keep their wide sx). Narrow: sx 0.5, sy 0.45 (01:
 *   0.58, review art-08), fov 58 (sky) / 54 (ground), ground dist and height × 1.3, except 09: × 1.9, with sy from the
 *   canvas height given to fit() (review resp-13). setSide also makes the next damp() snap (re-charting to the other
 *   hemisphere is not a flight).
 * - fit(view, copyRight, projectFn?) solves, for ground stations 04, 07, 08, 09 in wide and medium layouts, the factor
 *   f ∈ [1, 2] (bisection, 8 steps) on dist and height so the subject clears copyRight + 32 px and stays 24 px inside
 *   the right edge. Call on resize and after setMode / setSide. Returns the per-station factors (reused array).
 *   copyRight may be one number or a per-station array (index → that section's copy column right edge, CSS px).
 *   projectFn(params, view, x, y, z, out) → out {x, y, visible} in CSS px; defaults to project().
 * - sample(index, w, scrollSample?) blends station index → index + 1 by w (linear in every parameter; az unwrapped).
 *   For the footer (index >= 9) it solves sx, sy, height from scrollSample.window (#rose-window rect) and
 *   scrollSample.vw / vh (the canvas size); without them it uses the viewport centre and a 160 px (96 narrow) window.
 * - damp(params, dt) follows params with k = 1 - exp(-10 · dt) (none under reduced motion). `moving` is true until every
 *   parameter is within 1e-4 of the target. snap(params) jumps there.
 * - readout(params, sheet) → 'SHEET 04 · 157.5° SSE' from params.bearing (or params.az when absent), clamped to the
 *   traverse, so the footer reads 270 in both hemispheres. Cached: returns the same string while the text is unchanged.
 */
export function createRig(opts = {}) {
  let mode = opts.mode || 'wide';
  let side = opts.side === -1 ? -1 : 1;
  let reduced = !!opts.reducedMotion;
  let needSnap = true;
  let moving = false;

  const n = STATIONS.length;
  const live = STATIONS.map(() => createCamParams());     // side + mode applied, before the fit factor
  const factors = new Array(n).fill(1);
  let subjects = fitSubjects(side);

  const a = createCamParams(), b = createCamParams();      // scratch for sample()
  const out = createCamParams();                            // sample() result
  const damped = createCamParams();                         // damp() result
  const tmp = { x: 0, y: 0, visible: false, depth: 0 };
  const footer = { sx: 0.5, sy: 0.5, height: 84 };
  let lastText = '', lastSheet = '', lastTenths = NaN;
  let viewH = 0;                                            // canvas height from the last fit() (narrow 09's sy)

  function rebuild() {
    for (let i = 0; i < n; i++) {
      const st = STATIONS[i], p = live[i];
      p.az = stationAz(st, side);
      p.bearing = st.footer ? stationAz(STATIONS[n - 2], side) : p.az;
      p.pitch = st.pitch; p.dist = st.dist; p.height = st.height; p.fov = st.fov; p.sx = st.sx; p.sy = st.sy;
      if (st.footer) continue;                                // the footer is solved from the window
      if (mode === 'medium') {
        p.fov = st.fov + 4;
        // 07 and 09 keep their wide sx: pulled toward the centre, the 07 hill label slid under the survey card and the
        // 09 rose ran behind the contact panel, with the auto-fit already at its 2.0 cap (review resp-06).
        if (!MEDIUM_KEEP_SX.has(st.key)) p.sx = 0.5 + 0.75 * (st.sx - 0.5);
      } else if (mode === 'narrow') {
        p.sx = 0.5; p.sy = st.key === NARROW_HERO_KEY ? NARROW_HERO_SY : 0.45;
        p.fov = st.ground ? 54 : 58;
        if (st.key === NARROW_09_KEY) {
          p.dist = st.dist * NARROW_09_SCALE; p.height = st.height * NARROW_09_SCALE; p.sy = narrow09Sy(viewH);
        } else if (st.ground) { p.dist = st.dist * 1.3; p.height = st.height * 1.3; }
      }
    }
    if (mode === 'narrow') factors.fill(1);
  }
  rebuild();

  /** Station i with its fit factor (and the footer solve) written into dst. */
  function resolve(i, dst, sample) {
    const p = live[i];
    dst.az = p.az; dst.bearing = p.bearing; dst.pitch = p.pitch; dst.fov = p.fov; dst.sx = p.sx; dst.sy = p.sy;
    const f = factors[i];
    dst.dist = p.dist * f; dst.height = p.height * f;
    if (STATIONS[i].footer) {
      const vw = (sample && sample.vw) || 1440, vh = (sample && sample.vh) || 900;
      const size = mode === 'narrow' ? SCREEN.WINDOW_SIZE_NARROW : SCREEN.WINDOW_SIZE;
      solveFooter(sample ? sample.window : null, vw, vh, p.fov, size, footer);
      dst.sx = footer.sx; dst.sy = footer.sy; dst.height = footer.height;
    }
    return dst;
  }

  function fitsAt(i, f, view, left, right, projectFn) {
    const p = live[i];
    a.az = p.az; a.pitch = p.pitch; a.fov = p.fov; a.sx = p.sx; a.sy = p.sy;
    a.dist = p.dist * f; a.height = p.height * f;
    const pts = subjects[i];
    for (let k = 0; k < pts.length; k += 3) {
      const r = projectFn(a, view, pts[k], pts[k + 1], pts[k + 2], tmp);
      if (!r.visible || r.x < left || r.x > right) return false;
    }
    return true;
  }

  const rig = {
    get mode() { return mode; },
    get side() { return side; },
    get moving() { return moving; },
    get factors() { return factors; },

    setMode(m) {
      if (m !== 'wide' && m !== 'medium' && m !== 'narrow') return;
      if (m === mode) return;
      mode = m;
      rebuild();
    },
    setSide(s) {
      const ns = s < 0 ? -1 : 1;
      if (ns === side) return;
      side = ns;
      subjects = fitSubjects(side);
      rebuild();
      needSnap = true;
    },
    setReducedMotion(on) { reduced = !!on; },

    fit(view, copyRight, projectFn) {
      const proj = projectFn || project;
      if (view && view.h > 0) viewH = view.h;
      if (mode === 'narrow') {
        // Narrow has no auto-fit; only 09's look point follows the height.
        for (let i = 0; i < n; i++) if (STATIONS[i].key === NARROW_09_KEY) live[i].sy = narrow09Sy(viewH);
        factors.fill(1);
        return factors;
      }
      const right = view.w - SCREEN.FIT_EDGE_GAP;
      // copyRight: one edge for every station, or a per-station array (each section's own [data-copy] column).
      const perStation = copyRight && typeof copyRight === 'object';
      for (let i = 0; i < n; i++) {
        factors[i] = 1;
        if (!STATIONS[i].ground || !subjects[i]) continue;
        const left = (perStation ? (+copyRight[i] || 0) : +copyRight || 0) + SCREEN.FIT_COPY_GAP;
        if (fitsAt(i, 1, view, left, right, proj)) continue;
        if (!fitsAt(i, 2, view, left, right, proj)) { factors[i] = 2; continue; }
        let lo = 1, hi = 2;
        for (let k = 0; k < 8; k++) {
          const mid = (lo + hi) / 2;
          if (fitsAt(i, mid, view, left, right, proj)) hi = mid; else lo = mid;
        }
        factors[i] = hi;
      }
      return factors;
    },

    sample(index, w, sample) {
      const i = Math.max(0, Math.min(n - 1, index | 0));
      const j = Math.min(n - 1, i + 1);
      const t = j === i ? 0 : Math.max(0, Math.min(1, w || 0));
      resolve(i, a, sample);
      if (t === 0) {
        out.az = a.az; out.pitch = a.pitch; out.dist = a.dist; out.height = a.height; out.fov = a.fov; out.sx = a.sx; out.sy = a.sy;
        out.bearing = a.bearing;
        return out;
      }
      resolve(j, b, sample);
      out.az = a.az + (b.az - a.az) * t;
      out.pitch = a.pitch + (b.pitch - a.pitch) * t;
      out.dist = a.dist + (b.dist - a.dist) * t;
      out.height = a.height + (b.height - a.height) * t;
      out.fov = a.fov + (b.fov - a.fov) * t;
      out.sx = a.sx + (b.sx - a.sx) * t;
      out.sy = a.sy + (b.sy - a.sy) * t;
      out.bearing = a.bearing + (b.bearing - a.bearing) * t;
      return out;
    },

    damp(params, dt) {
      if (needSnap || reduced) return rig.snap(params);
      const k = 1 - Math.exp(-10 * dt);
      let maxD = 0;
      if (typeof params.bearing !== 'number') damped.bearing = params.az;
      for (let q = 0; q < KEYS.length; q++) {
        const key = KEYS[q];
        if (key === 'bearing' && typeof params.bearing !== 'number') continue;
        const d = params[key] - damped[key];
        damped[key] += d * k;
        const r = Math.abs(params[key] - damped[key]);
        if (r > maxD) maxD = r;
      }
      if (maxD <= 1e-4) return rig.snap(params);
      moving = true;
      return damped;
    },

    snap(params) {
      if (params) {
        damped.az = params.az; damped.pitch = params.pitch; damped.dist = params.dist; damped.height = params.height;
        damped.fov = params.fov; damped.sx = params.sx; damped.sy = params.sy;
        damped.bearing = typeof params.bearing === 'number' ? params.bearing : params.az;
      }
      needSnap = false;
      moving = false;
      return damped;
    },

    readout(params, sheet) {
      const lo = Math.min(90, 90 + side * 180), hi = Math.max(90, 90 + side * 180);
      const src = typeof params.bearing === 'number' ? params.bearing : params.az;
      const az = Math.max(lo, Math.min(hi, src));
      const tenths = Math.round(az * 10);
      if (tenths === lastTenths && sheet === lastSheet) return lastText;
      lastTenths = tenths; lastSheet = sheet;
      lastText = `SHEET ${sheet} · ${formatBearing(tenths / 10)}° ${compassName(tenths / 10)}`;
      return lastText;
    },

    station(i) {
      return live[Math.max(0, Math.min(n - 1, i | 0))];
    },
  };
  return rig;
}

const KEYS = ['az', 'pitch', 'dist', 'height', 'fov', 'sx', 'sy', 'bearing'];
