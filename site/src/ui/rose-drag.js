// 08 The compass that points west (spec 3.12, 3.14 handoff, 4 #11, 5.4, 8 check 16).
//
// The rose's angle lives in store.rose ({ dragging, angle, velocity }; radians, 0 = the gilt point due west, positive
// turns it the way azimuth increases, as world/instrument.js draws uRoseAngle). This module owns its motion:
// - Drag: #rose-handle (fixed, aria-hidden, touch-action: pan-y) is kept over the rose's projected bounds every frame
//   while the reading index is 8, from the provided projectRose() → { x, y, r, visible } (viewport CSS px); otherwise
//   it is collapsed to 0 × 0. A pointer claims the gesture only when it is x-dominant after 8 px (a vertical swipe
//   stays a page scroll); then it holds pointer capture and a horizontal drag turns the rose 0.01 rad per CSS px
//   (dragging right moves the near edge of the rose right, i.e. counter-clockwise from above: the angle decreases).
// - Release: the pendulum θ'' = -40·sin θ - 7·θ' (core/tween.js pendulum) swings it past west once and settles on
//   true west, the shortest way round; under reduced motion c = 12.6 (critically damped, no overshoot).
// - Impulses ("Turn the rose" #rose-turn at 9 rad/s; hovering or focusing the footer wordmark row at 6 rad/s): one full
//   turn, then home to west. The spec's pendulum cannot complete a turn from those impulses (it needs about 30 rad/s),
//   so an impulse drives a linear spring to the next full turn instead: θ'' = -40·(θ - 2πn) - c·θ', starting with the
//   impulse's angular velocity, c = 8.9 (ζ ≈ 0.7: one small overshoot) or 12.6 under reduced motion. The footer
//   impulse is skipped under reduced motion. While a spin runs in the footer, #rose-window gets .is-spinning (the SVG
//   mark hides so the turning canvas rose shows).
// - Without the 3D world (html.no-webgl / plain-map / world-lost) the fallback SVGs turn instead: --rose-angle on
//   .about-figure (components.css rotates .about-rose with it) and a rotate() transform on .rose-window-mark.
// Per frame it writes store.rose.angle / .velocity in place (no notification; the director reads store.get().rose
// every frame) and touches 'rose' only when dragging starts or ends. Nothing is allocated unless the rose moves.
//
// Signature (wired by main.js):
//   import { initRoseDrag } from './ui/rose-drag.js';
//   const rose = initRoseDrag({ store, projectRose: world ? world.projectRose : null });
//   each tick, AFTER world.frame(f) (the handle uses the camera the world just applied; works without a world too):
//     rose.frame(f);                 // reads f.dt and f.index
//   rose.setProjector(fn | null);    // when the world is created, restored, disposed or lost
//   rose.impulse(9);                 // programmatic turn
//   rose.active                      // true while the rose moves (keep rendering)
//   rose.destroy();

import { pendulum } from '../core/tween.js';

const RAD_PER_PX = 0.01;
const CLAIM_PX = 8;
const K = 40;
const C_SWING = 7;
const C_SPIN = 8.9;
const C_REDUCED = 12.6;
const TURN = 2 * Math.PI;
const EPS = 1e-4;
const MAX_RELEASE_VELOCITY = 14;     // rad/s, a flick never spins the rose wildly
const FALLBACK_CLASSES = ['no-webgl', 'plain-map', 'world-lost', 'no-js'];

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   projectRose?: (() => { x: number, y: number, r: number, visible: boolean }) | null,
 *   handle?: HTMLElement | null,
 * }} opts
 * @returns {{ frame: (f?: { dt?: number, index?: number }) => void, setProjector: (fn: Function|null) => void,
 *             impulse: (w: number, opts?: { footer?: boolean }) => void, readonly active: boolean, destroy: () => void }}
 */
export function initRoseDrag({ store, projectRose = null, handle = document.getElementById('rose-handle') } = {}) {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const html = document.documentElement;
  const rmq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => !!(store && store.get().reducedMotion) || rmq.matches;
  const windowEl = document.getElementById('rose-window');
  const windowMark = windowEl ? windowEl.querySelector('.rose-window-mark') : null;
  const aboutFigure = document.querySelector('.about-figure');
  let projector = typeof projectRose === 'function' ? projectRose : null;

  const rose = () => {
    const s = store.get();
    if (!s.rose) store.set({ rose: { dragging: false, angle: 0, velocity: 0 } });
    return store.get().rose;
  };

  // Motion state: 'rest' | 'drag' | 'swing' (pendulum to the nearest west) | 'spin' (spring to the next full turn).
  let mode = 'rest';
  let angle = rose().angle || 0;
  let velocity = 0;
  const pend = pendulum({ k: K, c: C_SWING });
  let spinTarget = 0, spinFooter = false;
  let spinning = false;   // .is-spinning on #rose-window

  // Drag gesture.
  let g = null;           // { id, x, y, start, claimed, lastX, lastT }

  function isFallback() {
    for (const c of FALLBACK_CLASSES) if (html.classList.contains(c)) return true;
    return !projector;
  }

  function startSwing(v) {
    pend.set(angle);
    pend.velocity = v;
    pend.held = false;
    pend.active = true;
    mode = 'swing';
  }

  function impulse(w, { footer = false } = {}) {
    if (mode === 'drag') return;
    if (footer && reduced()) return;
    const dir = w < 0 ? -1 : 1;
    spinTarget = Math.round(angle / TURN) * TURN + dir * TURN;
    velocity = w;
    spinFooter = footer;
    mode = 'spin';
  }

  // --- the handle: pointer capture, x-dominant claim ----------------------------------------------------------------
  if (handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, start: angle, claimed: false, lastX: e.clientX, lastT: e.timeStamp };
    }, on);
    handle.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.claimed) {
        if (Math.abs(dx) >= CLAIM_PX && Math.abs(dx) > Math.abs(dy)) {
          g.claimed = true;
          g.x = e.clientX;
          g.start = angle;
          g.lastX = e.clientX; g.lastT = e.timeStamp;
          try { handle.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
          mode = 'drag';
          velocity = 0;
          const r = rose();
          r.dragging = true;
          store.touch('rose');
        } else if (Math.abs(dy) >= CLAIM_PX) {
          g = null;   // vertical: the page scrolls
        }
        return;
      }
      e.preventDefault();
      const next = g.start - (e.clientX - g.x) * RAD_PER_PX;
      const dtMs = e.timeStamp - g.lastT;
      if (dtMs > 0) {
        const v = (-(e.clientX - g.lastX) * RAD_PER_PX) / (dtMs / 1000);
        velocity = velocity * 0.6 + v * 0.4;   // smoothed release velocity
      }
      g.lastX = e.clientX; g.lastT = e.timeStamp;
      angle = next;
    }, on);
    const end = (e) => {
      if (!g || e.pointerId !== g.id) return;
      const claimed = g.claimed;
      g = null;
      if (handle.hasPointerCapture && handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
      if (!claimed) return;
      const v = reduced() ? 0 : Math.max(-MAX_RELEASE_VELOCITY, Math.min(MAX_RELEASE_VELOCITY, velocity));
      startSwing(v);
      const r = rose();
      r.dragging = false;
      store.touch('rose');
    };
    handle.addEventListener('pointerup', end, on);
    handle.addEventListener('pointercancel', end, on);
  }

  // --- buttons and the footer wordmark row -----------------------------------------------------------------------------
  const turnBtn = document.getElementById('rose-turn');
  if (turnBtn) turnBtn.addEventListener('click', () => impulse(9), on);
  const markRow = document.querySelector('.footer-mark-inner') || (windowEl && windowEl.parentElement);
  const wordmark = document.querySelector('.wordmark');
  const footerSpin = () => { if (mode !== 'spin') impulse(6, { footer: true }); };
  if (markRow) markRow.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') footerSpin(); }, on);
  if (wordmark) wordmark.addEventListener('focus', footerSpin, on);

  // --- per frame ----------------------------------------------------------------------------------------------------------
  let hw = -1, hx = NaN, hy = NaN;          // handle size and position written
  let lastAngleWritten = NaN;
  let fallbackWritten = false;

  function placeHandle(show) {
    if (!handle) return;
    if (!show) {
      if (hw !== 0) { hw = 0; handle.style.width = '0px'; handle.style.height = '0px'; hx = hy = NaN; }
      return;
    }
    const p = projector();
    if (!p || !p.visible || !(p.r > 0)) { placeHandle(false); return; }
    const size = Math.round(p.r * 2);
    const x = p.x - p.r, y = p.y - p.r;
    if (size !== hw) { hw = size; handle.style.width = `${size}px`; handle.style.height = `${size}px`; }
    // Negated test so the first placement (hx, hy = NaN) always writes.
    if (!(Math.abs(x - hx) <= 0.25 && Math.abs(y - hy) <= 0.25)) {
      hx = x; hy = y;
      handle.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }

  function step(dt) {
    if (mode === 'swing') {
      pend.c = reduced() ? C_REDUCED : C_SWING;
      angle = pend.step(dt);
      velocity = pend.velocity;
      if (!pend.active) { angle = 0; velocity = 0; mode = 'rest'; }
    } else if (mode === 'spin') {
      const c = reduced() ? C_REDUCED : C_SPIN;
      let x = angle - spinTarget, v = velocity, left = dt;
      while (left > 1e-9) {
        const h = left > 1 / 240 ? 1 / 240 : left;
        v += (-K * x - c * v) * h;
        x += v * h;
        left -= h;
      }
      if (Math.abs(x) < EPS && Math.abs(v) < EPS) { angle = 0; velocity = 0; mode = 'rest'; spinFooter = false; }
      else { angle = spinTarget + x; velocity = v; }
    }
  }

  function writeOut() {
    const r = rose();
    r.angle = angle;
    r.velocity = velocity;
    const fallback = isFallback();
    // .is-spinning: the footer SVG hides while the canvas rose turns.
    const spin = !fallback && mode === 'spin' && spinFooter;
    if (spin !== spinning) { spinning = spin; if (windowEl) windowEl.classList.toggle('is-spinning', spin); }
    if (angle !== lastAngleWritten) {
      lastAngleWritten = angle;
      if (aboutFigure) aboutFigure.style.setProperty('--rose-angle', `${angle.toFixed(4)}rad`);
      if (fallback && windowMark) { windowMark.style.transform = angle ? `rotate(${angle.toFixed(4)}rad)` : ''; fallbackWritten = true; }
    }
    if (!fallback && fallbackWritten && windowMark) { windowMark.style.transform = ''; fallbackWritten = false; }
  }

  return {
    frame(f) {
      const dt = f && f.dt > 0 ? Math.min(f.dt, 0.1) : 1 / 60;
      if (mode === 'swing' || mode === 'spin') step(dt);
      writeOut();
      placeHandle(!!projector && !!f && f.index === 8 && !isFallback());
    },
    setProjector(fn) {
      projector = typeof fn === 'function' ? fn : null;
      if (!projector) placeHandle(false);
    },
    impulse,
    get active() { return mode !== 'rest'; },
    destroy() {
      ac.abort();
      placeHandle(false);
      if (windowEl) windowEl.classList.remove('is-spinning');
      if (windowMark) windowMark.style.transform = '';
      if (aboutFigure) aboutFigure.style.removeProperty('--rose-angle');
    },
  };
}
