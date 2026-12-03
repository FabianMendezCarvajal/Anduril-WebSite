// The figure answers back (spec 4 #15): the pointer on the 3D figure of 03, 04 or 07 → the HTML row it stands for.
//
// Targets, only while that station holds (FrameState index = the station, turn weight w < 0.5, no reduced-motion
// sheet turn running). Their world positions follow the world modules' formulas, from world/layout.js (this module
// imports no three.js), for the traverse side s = observer.get().s:
//   03  the six service markers (world/markers.js): az sheetBearing(3, s) + (k - 2.5) · 6°, r 70, y 0.02; k = SERVICES order
//   04  the five method waypoints (world/instrument.js waypointWorld): az 90 + s · 45 · k, r 4.72, y 0.005; k = data-leg
//   07  the five survey hills (world/ground.js): az sheetBearing(7, s) + (k - 2) · 12°, r 13, y 0; k = data-dim
// Each is projected with the world's projectPoint (viewport CSS px, the camera of the last rendered frame). A target
// counts when its point is on the canvas, outside every calm and pine rect of the FrameState, and the element at that
// point is not text, a control or a copy block (ui/star-tags.js isContentTarget; on narrow also the opaque text panel
// .sec-body), i.e. where the figure can be seen. The pointer, itself not over text or a control (the same test as the
// bright-star tags), hits a target within 18 CSS px of its point (26 px for touch); a hill also anywhere inside its outer
// ring (radius σ·√(2·ln(score / 10)), the 10 contour of world/ground.js, projected through two ground axes). The
// nearest centre wins.
//
// - Hover (mouse and pen; touch never hovers): pointermove (passive) only records the position; frame(f) evaluates at
//   most once per frame, and again when the camera moves or the page scrolls under a resting pointer (scrolled content
//   is re-tested at most every 80 ms). The hit goes to the row module (routes.point(k), method.point(k),
//   survey.point(k); -1 clears), which writes the same store field its HTML row writes on hover or focus (hoverService,
//   legFocus, survey.focus), so the existing 3D response plays: the bearing inks in the gilt slot with its label, the
//   waypoint lifts, the hill inks. The row mirrors it with .is-pointed (a class, never focus); html.figure-hit gives
//   the pointer cursor. Cleared when the pointer moves off, leaves the window, or the station turns.
// - Click or tap: a primary pointerup within 8 px of its pointerdown (touch: also within 300 ms; mouse: the main
//   button) on a hit calls the row module's activate(k): 03 opens the row, scrolls it into view and focuses its
//   summary; 04 scrolls leg card k into view and focuses it; 07 the survey row (its range in try mode). Scrolling goes
//   through core/scroll.js scrollTo (Lenis, native, instant under reduced motion), only when the row is not wholly on
//   screen.
// - Nothing calls preventDefault on pointerdown, touchstart or touchmove, so vertical scrolling (a swipe that starts on a
//   target is a scroll: the browser's pointercancel ends the tap) and the 08 rose drag keep working. A tap that
//   activated a target cancels only its own touchend, so the compatibility mousedown and click that would follow (a
//   mousedown on the section would blur the focus just moved to the row) never fire.
// - Render on demand: the store changes only when the hit changes; this module never renders or invalidates. No live
//   region: the HTML row is the accessible equivalent. Without a projector (no world, Plain map, a lost context)
//   nothing is hit and nothing is pointed.
//
// Signature (wired by main.js):
//   import { initFigurePointer } from './ui/figure-pointer.js';
//   const figure = initFigurePointer({ observer, routes, method, survey, projectPoint: null });
//   each tick, AFTER world.frame(f) (the projection uses the camera the world just applied): figure.frame(f);
//   figure.setProjector(fn | null);   // world.projectPoint when the world is created, restored, disposed or lost
//   figure.destroy();

import { LAYOUT, sheetBearing } from '../world/layout.js';
import { isContentTarget } from './star-tags.js';

const D2R = Math.PI / 180;
const R_MOUSE = 18;          // hit radius, CSS px
const R_TOUCH = 26;
const TAP_PX = 8;            // a click or tap moves less than this between down and up
const TAP_MS = 300;          // a tap lasts at most this long
const RECHECK_MS = 80;       // re-test the element under a resting pointer while the page scrolls
const STATIONS_HIT = [3, 4, 7];
const COUNT = { 3: 6, 4: 5, 7: 5 };

/**
 * @param {{
 *   observer?: ReturnType<typeof import('../astro/observer.js').createObserver>,
 *   routes?: { point: (k: number) => void, activate: (k: number) => void },
 *   method?: { point: (k: number) => void, activate: (k: number) => void },
 *   survey?: { point: (k: number) => void, activate: (k: number) => void },
 *   projectPoint?: ((x: number, y: number, z: number, out: object) => { x: number, y: number, visible: boolean }) | null,
 * }} opts
 * @returns {{ frame: (f?: import('../core/frame.js').FrameState) => void, setProjector: (fn: Function|null) => void,
 *             readonly hit: number, destroy: () => void }}
 *   hit: -1, or station · 8 + k (26: the third service marker of 03; 34: the third waypoint of 04).
 */
export function initFigurePointer({ observer, routes = null, method = null, survey = null, projectPoint = null } = {}) {
  const ac = new AbortController();
  const passive = { passive: true, signal: ac.signal };
  const html = document.documentElement;
  const sinks = { 3: routes, 4: method, 7: survey };
  let projector = typeof projectPoint === 'function' ? projectPoint : null;

  // Pointer state (event handlers write, frame() reads).
  let px = 0, py = 0, inside = false, overContent = true, pending = false, scrolled = false, lastCheck = -1e9;
  let hit = -1;
  /** @type {import('../core/frame.js').FrameState|null} */
  let lastF = null;
  let lastStation = -1;
  // Change detection for the camera and the sky.
  let cAz = NaN, cPitch = NaN, cFov = NaN, cSx = NaN, cSy = NaN, cDist = NaN, cHeight = NaN, skyVersion = -1;
  // Press state (a click or tap).
  let downId = -1, downX = 0, downY = 0, downT = 0, tapAt = -1e9;

  const narrow = (f) => !!(f && f.layout === 'narrow');
  /** Text, a control, a copy block (star-tags' test) or, on narrow, the opaque text panel: the figure is not there. */
  const blocked = (el, f) => isContentTarget(el) || (narrow(f) && el.closest('.sec-body') !== null);

  /** The station whose figure takes the pointer now (3, 4 or 7), or -1. */
  function stationOf(f) {
    if (!f || f.turning || !(f.w < 0.5)) return -1;
    return STATIONS_HIT.indexOf(f.index) >= 0 && sinks[f.index] ? f.index : -1;
  }

  const side = () => {
    const s = observer ? observer.get().s : 1;
    return s < 0 ? -1 : 1;
  };

  // Target k of station st in world space → P (x, y, z); returns the hill's outer ring radius (world units), else 0.
  const P = [0, 0, 0];
  let axR = 0;   // the target's azimuth (radians): on the ground its radial axis is (sin a, -cos a), its tangent (cos a, sin a)
  function place(st, k, s, f) {
    let az, r, y = 0;
    if (st === 3) { az = sheetBearing(3, s) + (k - 2.5) * LAYOUT.SERVICE_STEP_DEG; r = LAYOUT.BEARING_END; y = 0.02; }
    else if (st === 4) { az = 90 + s * 45 * k; r = LAYOUT.WAYPOINT_R; y = LAYOUT.INSTRUMENT_Y; }
    else { az = sheetBearing(7, s) + (k - 2) * LAYOUT.HILLS.stepDeg; r = LAYOUT.HILLS.r; }
    const a = az * D2R;
    axR = a;
    P[0] = Math.sin(a) * r; P[1] = y; P[2] = -Math.cos(a) * r;
    if (st !== 7) return 0;
    const H = LAYOUT.HILLS;
    const score = f && f.survey && f.survey.scores ? +f.survey.scores[k] || 0 : 0;
    return score > H.interval ? H.sigma * Math.sqrt(2 * Math.log(score / H.interval)) : 0;
  }

  function inRects(x, y, list) {
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return true;
    }
    return false;
  }

  const pc = { x: 0, y: 0, visible: false }, pu = { x: 0, y: 0, visible: false }, pv = { x: 0, y: 0, visible: false };

  /**
   * The target under (x, y) with this hit radius, as station · 8 + k, or -1. Reads the last FrameState and the world's
   * camera (both as last rendered), and one elementFromPoint for the winning target.
   */
  function hitAt(x, y, radius, f) {
    const st = stationOf(f);
    if (st < 0 || !projector) return -1;
    const s = side();
    let best = -1, bd = Infinity, bx = 0, by = 0;
    for (let k = 0; k < COUNT[st]; k++) {
      const ring = place(st, k, s, f);
      const c = projector(P[0], P[1], P[2], pc);
      if (!c.visible || inRects(c.x, c.y, f.calm) || inRects(c.x, c.y, f.pine)) continue;
      const dx = x - c.x, dy = y - c.y, d2 = dx * dx + dy * dy;
      let on = d2 <= radius * radius;
      if (!on && ring > 0) {
        // The outer ring, projected through two ground axes (u: tangent, v: radial): d = a·u + b·v, inside if a² + b² ≤ 1.
        const sa = Math.sin(axR), ca = Math.cos(axR), cx = c.x, cy = c.y;
        const u = projector(P[0] + ring * ca, P[1], P[2] + ring * sa, pu);
        const ux = u.x - cx, uy = u.y - cy;
        const v = projector(P[0] + ring * sa, P[1], P[2] - ring * ca, pv);
        const vx = v.x - cx, vy = v.y - cy;
        const det = ux * vy - uy * vx;
        if (Math.abs(det) > 1e-6) {
          const a = (dx * vy - dy * vx) / det, b = (ux * dy - uy * dx) / det;
          on = a * a + b * b <= 1;
        }
      }
      if (on && d2 < bd) { bd = d2; best = k; bx = c.x; by = c.y; }
    }
    if (best < 0) return -1;
    // The figure must be visible there: not under the header, a copy block or (narrow) the text panel.
    const el = document.elementFromPoint(bx, by);
    if (!el || blocked(el, f)) return -1;
    return st * 8 + best;
  }

  function setHit(h) {
    if (h === hit) return;
    const oldSt = hit >= 0 ? hit >> 3 : -1, newSt = h >= 0 ? h >> 3 : -1;
    if (oldSt >= 0 && oldSt !== newSt && sinks[oldSt]) sinks[oldSt].point(-1);
    hit = h;
    if (newSt >= 0) sinks[newSt].point(h & 7);
    html.classList.toggle('figure-hit', h >= 0);
  }

  // --- hover ----------------------------------------------------------------------------------------------------------
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    px = e.clientX; py = e.clientY; inside = true;
    overContent = blocked(e.target, lastF);
    pending = true;
  }, passive);
  document.documentElement.addEventListener('pointerleave', () => { inside = false; pending = true; }, passive);
  window.addEventListener('blur', () => { inside = false; pending = true; }, passive);
  // Scrolling moves the copy over the fixed canvas under a resting pointer: re-test in the frame (throttled there).
  window.addEventListener('scroll', () => { if (inside) scrolled = true; }, passive);

  // --- click and tap ----------------------------------------------------------------------------------------------------
  document.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) { downId = -1; return; }
    downId = e.pointerId; downX = e.clientX; downY = e.clientY; downT = performance.now();
  }, passive);
  document.addEventListener('pointercancel', (e) => { if (e.pointerId === downId) downId = -1; }, passive);
  document.addEventListener('pointerup', (e) => {
    if (e.pointerId !== downId) return;
    downId = -1;
    const touch = e.pointerType === 'touch';
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (dx * dx + dy * dy > TAP_PX * TAP_PX) return;
    if (touch && performance.now() - downT > TAP_MS) return;
    if (!lastF || blocked(e.target, lastF)) return;
    const h = hitAt(e.clientX, e.clientY, touch ? R_TOUCH : R_MOUSE, lastF);
    if (h < 0) return;
    if (touch) tapAt = performance.now();
    sinks[h >> 3].activate(h & 7);
  }, passive);
  // The compatibility mouse events of an activating tap would blur the row just focused: cancel that touchend only.
  document.addEventListener('touchend', (e) => {
    if (performance.now() - tapAt < 150 && e.cancelable) e.preventDefault();
    tapAt = -1e9;
  }, { passive: false, signal: ac.signal });

  return {
    frame(f) {
      if (!f) return;
      lastF = f;
      let camMoved = false;
      const c = f.cam;
      if (c && (c.az !== cAz || c.pitch !== cPitch || c.fov !== cFov || c.sx !== cSx || c.sy !== cSy || c.dist !== cDist || c.height !== cHeight)) {
        cAz = c.az; cPitch = c.pitch; cFov = c.fov; cSx = c.sx; cSy = c.sy; cDist = c.dist; cHeight = c.height;
        camMoved = true;
      }
      const v = observer ? observer.get().version : 0;
      const skyMoved = v !== skyVersion;   // a change of place can flip the traverse side
      skyVersion = v;
      const st = stationOf(f);
      if (st !== lastStation) { lastStation = st; pending = true; }
      if (scrolled && inside) {
        const now = performance.now();
        if (now - lastCheck >= RECHECK_MS) {
          lastCheck = now;
          scrolled = false;
          const el = document.elementFromPoint(px, py);
          overContent = !el || blocked(el, f);
          pending = true;
        }
      }
      if (pending || (st >= 0 && inside && !overContent && (camMoved || skyMoved))) {
        pending = false;
        setHit(st >= 0 && inside && !overContent ? hitAt(px, py, R_MOUSE, f) : -1);
      }
    },
    setProjector(fn) {
      projector = typeof fn === 'function' ? fn : null;
      if (!projector) setHit(-1);
      pending = true;
    },
    get hit() { return hit; },
    destroy() {
      ac.abort();
      setHit(-1);
    },
  };
}
