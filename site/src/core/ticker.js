// The frame ticker: one requestAnimationFrame loop for the whole page (spec 7.8). It replaces gsap.ticker, the only
// part of GSAP the site used, so GSAP's core no longer ships in the entry chunk (review perf-06). No DOM beyond rAF,
// no three.js, no allocation per tick.
//
//   import { ticker } from './core/ticker.js';
//   ticker.add(fn, once?, prioritize?)   fn(timeSeconds, deltaMs) each frame; prioritised callbacks run first
//   ticker.remove(fn)                    safe from inside a callback (the rest of that tick still runs in order)
//   ticker.sleep() / ticker.wake()       stop / restart the rAF loop (main.js: on document.hidden)
//   ticker.lagSmoothing()                no-op, kept so call sites read like gsap's lagSmoothing(0)
//
// Clock (the same contract as gsap.ticker with lagSmoothing(0)):
// - timeSeconds is wall-clock time since the loop first started, on the rAF timestamp clock (performance.now()).
// - deltaMs is the real time since the previous tick. After a sleep / wake gap it is the whole gap, not one frame;
//   callers clamp it (main.js clamps dt to 0.1 s). It is never negative.
// - Adding a callback starts the loop unless sleep() was called; nothing runs while the list is empty.
// - A callback added twice is moved, not duplicated. `once` callbacks are removed just before their first call.
// - Each tick runs over a snapshot of the list taken at its start (a reused array), so a callback that removes itself
//   (ui/theme.js stops its night tween from inside its tick) never makes the next one skip a frame. A callback removed
//   by an earlier one in the same tick is not called; one added during a tick first runs on the next.

/** @typedef {(timeSeconds: number, deltaMs: number) => void} TickFn */

/** @type {TickFn[]} the live list, prioritised callbacks at the front */
const cbs = [];
/** @type {(TickFn|null)[]} the per-tick snapshot, reused (its length only grows to the largest list seen) */
const snap = [];
/** @type {Set<TickFn>} callbacks to remove before their first call */
const onceSet = new Set();

let rafId = 0;        // pending requestAnimationFrame id, 0 when the loop is stopped
let asleep = false;   // sleep() was called and wake() has not been since
let t0 = -1;          // clock origin (ms), set when the loop first starts
let last = 0;         // timestamp (ms) of the previous tick, or of the first start

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** @param {number} stamp the rAF timestamp, ms */
function tick(stamp) {
  rafId = 0;
  if (asleep || cbs.length === 0) return;
  rafId = requestAnimationFrame(tick);
  const t = typeof stamp === 'number' ? stamp : now();
  const delta = t > last ? t - last : 0;
  last = t > last ? t : last;
  const time = (last - t0) / 1000;
  const n = cbs.length;
  for (let i = 0; i < n; i++) snap[i] = cbs[i];
  for (let i = 0; i < n; i++) {
    const fn = snap[i];
    snap[i] = null;   // drop the reference so a removed callback can be collected
    if (cbs.indexOf(fn) < 0) continue;   // removed by an earlier callback in this tick
    if (onceSet.has(fn)) remove(fn);
    fn(time, delta);
  }
}

/** Start the rAF loop if it should run and is not running. */
function start() {
  if (rafId || asleep || cbs.length === 0 || typeof requestAnimationFrame !== 'function') return;
  if (t0 < 0) { t0 = now(); last = t0; }
  rafId = requestAnimationFrame(tick);
}

/** Stop the rAF loop (the list is kept). */
function stop() {
  if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
  rafId = 0;
}

/**
 * Add a per-frame callback.
 * @param {TickFn} fn
 * @param {boolean} [once=false] remove it before its first call
 * @param {boolean} [prioritize=false] run it before the callbacks already added (unshift instead of push)
 * @returns {TickFn} fn, as gsap.ticker.add returns it
 */
function add(fn, once = false, prioritize = false) {
  remove(fn);
  if (prioritize) cbs.unshift(fn); else cbs.push(fn);
  if (once) onceSet.add(fn);
  start();
  return fn;
}

/**
 * Remove a callback; unknown callbacks are ignored. The loop stops when the list empties.
 * @param {TickFn} fn
 */
function remove(fn) {
  const i = cbs.indexOf(fn);
  if (i >= 0) cbs.splice(i, 1);
  onceSet.delete(fn);
  if (cbs.length === 0) stop();
}

export const ticker = {
  add,
  remove,
  /** Stop ticking until wake(); added callbacks wait. */
  sleep() { asleep = true; stop(); },
  /** Resume ticking; the first delta afterwards spans the whole pause. */
  wake() { asleep = false; start(); },
  /** No-op: the ticker never smooths lag (gsap's lagSmoothing(0)); callers clamp the delta themselves. */
  lagSmoothing() {},
};
