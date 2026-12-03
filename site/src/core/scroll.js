// Scroll mapping (spec 3.1, 5.1, 5.3, 6.11): Lenis for the wheel, the anchor cache, the reading line, the section
// index / progress / turn weight, and every screen rect the 3D world needs (calm rects, pine panels, the footer rose
// window, the copy column's right edge and the 04 leg cards), all measured into document space ahead of time so the
// frame loop never reads layout.
//
// Usage (main.js):
//   const scroll = createScroll({ store, canvas });
//   each tick (core/ticker.js, spec 7.8): scroll.raf(timeMs); const sample = scroll.sample();
//   UI callbacks: scrollTo(targetEl, { immediate }) and remeasure() (03 details toggles, 04 tab changes, 07 try mode,
//   the form's success or error, the hero sky panel); onMenu → scroll.lock(open).
//   focusTarget(el) (exported): move keyboard focus to where an in-page jump landed, without a second (native) scroll
//   that would fight Lenis. Every handler that prevents a link's default and scrolls itself calls it (review int-01).
//   inView(el, box?) (exported): is `box` (default el) wholly on screen inside el's scroll margins, i.e. below the
//   header offset and above the foot mat? ui/figure-pointer.js's targets scroll their row only when it is not.
//
// Lenis (spec 6.11): wheel smoothing only (`smoothWheel`, never `syncTouch`), created only for a fine pointer without
// reduced motion and destroyed / recreated live when either changes. With Lenis on, same-page anchor links and
// scrollTo() go through it (the 88 px header offset comes from the targets' CSS scroll-margin-top, which Lenis
// honours); with Lenis off, anchors stay native and scrollTo() uses window.scrollTo (smooth unless reduced motion).
// Nested scrollers carry data-lenis-prevent in index.html (the sky panel body, the narrow menu, the message textarea),
// so the wheel scrolls them natively instead of the page; their overscroll-behavior: contain stops the chaining
// (review int-06). Cheaper than Lenis' allowNestedScroll, which reads computed styles on every wheel event.
//
// The cache (re-measured on a ResizeObserver on <main> and the footer, debounced 100 ms; on window resize;
// document.fonts.ready; and every remeasure() call):
//   anchors A0..A10   tops of [data-station="0".."10"] in document px; in the narrow layout a section's .plate when it
//                     has one (spec 5.1: the camera reaches the station when the plate's top passes the reading line)
//   calm              every [data-calm] element's document rect; empty for the hero's calm rects (copy and sky note)
//                     while the narrow sky sheet is open (html.sky-open: the copy fades so the sky behind it can be seen)
//   pine              every [data-pine] element's document rect (raw: world/index.js insets them by 24 px)
//   plates            every station's .plate document rect in the narrow layout (empty elsewhere, and where a section
//                     has none): the windows through which the narrow copy shows the canvas (ui/rose-drag.js)
//   window            #rose-window's document rect
//   copyRight[i]      the right edge of station i's [data-copy] column (viewport px), for the camera auto-fit
//   legs              the five .leg cards of the visible 04 route panel (document top / bottom)
// Per frame, sample() turns these into viewport rects by subtracting the scroll, picks the four calm rects and the two
// pine rects with the largest visible area, and computes (spec 3.1):
//   reading = scroll + 0.5 · vh;  index = the last anchor with Ai <= reading;  p = (reading - Ai) / (Ai+1 - Ai);
//   W = min(0.3 · (Ai+1 - Ai), 0.6 · vh);  turn = (reading - (Ai+1 - W)) / W in the turn window, else 0;
//   w = easeInOutSine(turn), or 0 under reduced motion (the director then switches stations at the anchors).
// sample() returns one reused object and allocates nothing.

import Lenis from 'lenis';
import { easeInOutSine } from './tween.js';
import { layoutMode } from './camera-rig.js';
import { SCREEN } from '../world/layout.js';

const STATION_COUNT = 11;
const CALM_SLOTS = 4;
const PINE_SLOTS = 2;
const LEG_COUNT = 5;
const DEBOUNCE_MS = 100;

/**
 * A rectangle in viewport CSS px, y down (as getBoundingClientRect). Empty when x1 <= x0.
 * @typedef {{ x0: number, y0: number, x1: number, y1: number }} Rect
 */

/**
 * @typedef {object} ScrollSample   (spec 7.4) one reused object; valid until the next sample()
 * @property {number} scroll        document px at the top of the viewport (Lenis' animated scroll when it is on)
 * @property {number} vw            canvas CSS width (the viewport width)
 * @property {number} vh            canvas CSS height (100lvh: the viewport height on desktop)
 * @property {number} reading       the reading line, document px (scroll + 0.5 · innerHeight)
 * @property {number} index         0..10, the last anchor at or above the reading line
 * @property {number} p             progress through section index, 0..1
 * @property {number} turn          linear progress through the turn window toward index + 1, 0..1 (also under reduced motion)
 * @property {number} w             turn weight: easeInOutSine(turn), 0 under reduced motion
 * @property {Float64Array} anchors A0..A10, document px
 * @property {Rect[]} calm          up to 4 calm rects (viewport px), the largest visible ones; length = count
 * @property {Rect[]} pine          up to 2 pine panel rects (viewport px, NOT inset); length = count
 * @property {Rect[]} plates        each station's .plate (viewport px; narrow only, else an empty rect), 11 entries
 * @property {Rect|null} window     #rose-window (viewport px), or null when absent
 * @property {number} copyRight     the instrument copy column's right edge (viewport px; 04's [data-copy])
 * @property {Float64Array} copyRights  right edge of every station's [data-copy] column (viewport px; 0 when none)
 * @property {Rect[]} legs          the visible 04 route's five leg cards (viewport px); empty rects when absent
 * @property {number} legCount      number of leg cards measured (0 or 5)
 * @property {'wide'|'medium'|'narrow'} layout
 * @property {number} version       increments on every re-measure
 */

const rect = () => ({ x0: 0, y0: 0, x1: 0, y1: 0 });

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/**
 * Move keyboard focus to `el` where an in-page jump landed, like a native fragment navigation would: an element that
 * is not focusable gets tabindex="-1" first, and focus never scrolls (the caller has already scrolled, through Lenis or
 * natively; a focus scroll would fight it). The next Tab then continues from the destination instead of jumping back
 * to the link. After a mouse click the target gets no :focus-visible ring (the browser's heuristic), so callers may
 * call it for every activation.
 * @param {Element|null} el
 */
export function focusTarget(el) {
  if (!(el instanceof HTMLElement)) return;
  if (!el.matches(FOCUSABLE)) el.setAttribute('tabindex', '-1');
  // Through the prototype: on a <form>, `el.focus` can be a control named "focus" (the 09 form's select is).
  HTMLElement.prototype.focus.call(el, { preventScroll: true });
}

/**
 * Is `box` wholly on screen between `el`'s scroll-margin-top (the header offset, base.css) and the window's foot less
 * its scroll-margin-bottom (the foot mat)? Layout read: call it on a user action, never in the frame loop.
 * @param {Element} el    the element a jump would scroll to (its scroll margins apply)
 * @param {Element} [box] the element that must fit (default el; e.g. an opened row around its summary)
 */
export function inView(el, box = el) {
  if (!(el instanceof Element) || !(box instanceof Element)) return false;
  const cs = getComputedStyle(el), r = box.getBoundingClientRect();
  return r.top >= (parseFloat(cs.scrollMarginTop) || 0)
    && r.bottom <= window.innerHeight - (parseFloat(cs.scrollMarginBottom) || 0);
}

/**
 * Create the scroll mapping.
 * @param {{
 *   store?: ReturnType<typeof import('./state.js').createStore>,
 *   canvas?: HTMLCanvasElement | null,
 *   onRemeasure?: (sample: ScrollSample) => void,
 * }} [opts]
 *   canvas: #world, whose CSS box gives vw / vh (100vw × 100lvh); without it the window size is used.
 *   onRemeasure: called after each re-measure (main.js refits the camera rig with the new copy column).
 * @returns {{
 *   raf: (timeMs: number) => void,
 *   sample: () => ScrollSample,
 *   remeasure: () => void,
 *   scrollTo: (target: Element|string, opts?: { immediate?: boolean }) => void,
 *   lock: (on: boolean) => void,
 *   readonly lenis: Lenis|null,
 *   readonly moving: boolean,
 *   destroy: () => void,
 * }}
 */
export function createScroll({ store = null, canvas = null, onRemeasure = null } = {}) {
  const doc = document;
  const html = doc.documentElement;
  const ac = new AbortController();
  const on = { signal: ac.signal, passive: true };

  // --- elements (static; queried once) ----------------------------------------------------------------------------
  const stationEls = new Array(STATION_COUNT).fill(null);
  for (const el of doc.querySelectorAll('[data-station]')) {
    const i = +el.dataset.station;
    if (i >= 0 && i < STATION_COUNT) stationEls[i] = el;
  }
  const plateEls = stationEls.map((el) => (el ? el.querySelector(':scope > .plate') : null));
  const copyEls = stationEls.map((el) => (el ? el.querySelector('[data-copy]') : null));
  const calmEls = Array.from(doc.querySelectorAll('[data-calm]'));
  // The hero's calm rects (the copy and the sky note) give way while the narrow sky sheet is open (html.sky-open,
  // ui/sky-controls.js): the copy fades and the note sits under the sheet.
  const heroCalm = calmEls.map((el) => !!el.closest('.sheet--hero'));
  const pineEls = Array.from(doc.querySelectorAll('[data-pine]'));
  const windowEl = doc.getElementById('rose-window');
  const methodEl = stationEls[4];

  // --- document-space cache ---------------------------------------------------------------------------------------
  const anchors = new Float64Array(STATION_COUNT);
  const calmDoc = new Float64Array(calmEls.length * 4);
  const pineDoc = new Float64Array(pineEls.length * 4);
  const plateDoc = new Float64Array(STATION_COUNT * 4);
  const winDoc = new Float64Array(4);
  const legDoc = new Float64Array(LEG_COUNT * 4);
  const copyRights = new Float64Array(STATION_COUNT);
  let legCount = 0;
  let docHeight = 1;
  let vw = innerWidth, vh = innerHeight, readVh = innerHeight;
  let nativeY = window.scrollY;
  let layout = layoutMode(vw, readVh);
  let version = 0;

  // --- the sample (reused) ----------------------------------------------------------------------------------------
  const calmOut = Array.from({ length: CALM_SLOTS }, rect);
  const pineOut = Array.from({ length: PINE_SLOTS }, rect);
  const legOut = Array.from({ length: LEG_COUNT }, rect);
  const plateOut = Array.from({ length: STATION_COUNT }, rect);
  const winOut = rect();
  const calmList = [];      // the sample's calm array (length = count), holds calmOut objects
  const pineList = [];
  const calmIdx = new Int32Array(CALM_SLOTS), calmArea = new Float64Array(CALM_SLOTS);
  const pineIdx = new Int32Array(PINE_SLOTS), pineArea = new Float64Array(PINE_SLOTS);
  /** @type {ScrollSample} */
  const S = {
    scroll: 0, vw, vh, reading: 0, index: 0, p: 0, turn: 0, w: 0,
    anchors, calm: calmList, pine: pineList, plates: plateOut, window: windowEl ? winOut : null,
    copyRight: 0, copyRights, legs: legOut, legCount: 0, layout, version: 0,
  };

  // --- measuring (the only layout reads) ---------------------------------------------------------------------------
  function storeRect(arr, k, r, sy) {
    arr[k] = r.left; arr[k + 1] = r.top + sy; arr[k + 2] = r.right; arr[k + 3] = r.bottom + sy;
  }

  function measure() {
    const sy = window.scrollY;
    nativeY = sy;
    vw = canvas && canvas.clientWidth ? canvas.clientWidth : innerWidth;
    vh = canvas && canvas.clientHeight ? canvas.clientHeight : innerHeight;
    readVh = innerHeight;
    layout = layoutMode(innerWidth, innerHeight);
    docHeight = Math.max(html.scrollHeight, readVh);

    const narrow = layout === 'narrow';
    let prev = 0;
    for (let i = 0; i < STATION_COUNT; i++) {
      const plate = narrow ? plateEls[i] : null;
      const el = plate || stationEls[i];
      const r = el ? el.getBoundingClientRect() : null;
      let top = r ? r.top + sy : prev;
      if (top < prev) top = prev;            // keep the anchors monotonic whatever the CSS does
      anchors[i] = top;
      // The plate itself (height 0 and hidden in the 2D fallbacks: an empty rect then).
      if (plate && r.height > 0) storeRect(plateDoc, i * 4, r, sy);
      else plateDoc.fill(0, i * 4, i * 4 + 4);
      prev = top;
      const c = copyEls[i];
      copyRights[i] = c ? c.getBoundingClientRect().right : 0;
    }
    anchors[0] = Math.min(anchors[0], 0);    // the hero anchor is the top of the document
    const skyOpen = html.classList.contains('sky-open');
    for (let k = 0; k < calmEls.length; k++) {
      if (skyOpen && heroCalm[k]) { calmDoc[k * 4] = calmDoc[k * 4 + 1] = calmDoc[k * 4 + 2] = calmDoc[k * 4 + 3] = 0; continue; }
      storeRect(calmDoc, k * 4, calmEls[k].getBoundingClientRect(), sy);
    }
    for (let k = 0; k < pineEls.length; k++) {
      storeRect(pineDoc, k * 4, pineEls[k].getBoundingClientRect(), sy);
      // A full-bleed panel (06, the footer) never moves sideways, so its left and right edges need no lag margin:
      // push them past the canvas edges so the 24 px inset (world/index.js) does not open a day-lit strip there.
      const o = k * 4;
      if (pineDoc[o] <= 1 && pineDoc[o + 2] >= vw - 1) { pineDoc[o] = -2 * SCREEN.PINE_INSET; pineDoc[o + 2] = vw + 2 * SCREEN.PINE_INSET; }
    }
    if (windowEl) storeRect(winDoc, 0, windowEl.getBoundingClientRect(), sy);

    legCount = 0;
    const panel = methodEl ? methodEl.querySelector('.route-panel:not([hidden])') : null;
    if (panel) {
      const legs = panel.querySelectorAll('.leg[data-leg]');
      for (const leg of legs) {
        const k = +leg.dataset.leg;
        if (!(k >= 0 && k < LEG_COUNT)) continue;
        storeRect(legDoc, k * 4, leg.getBoundingClientRect(), sy);
        legCount++;
      }
    }

    S.copyRight = copyRights[4] || copyRights[0] || 0;
    S.layout = layout;
    S.vw = vw; S.vh = vh;
    version++;
    S.version = version;
    if (store && store.get().layout !== layout) store.set({ layout });
    if (typeof onRemeasure === 'function') onRemeasure(S);
  }

  let timer = 0;
  function remeasureSoon() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; measure(); }, DEBOUNCE_MS);
  }
  /** Re-measure now (the UI calls this after it changed the layout: details, tabs, try mode, form status). */
  function remeasure() {
    if (timer) { clearTimeout(timer); timer = 0; }
    measure();
  }

  // --- Lenis (wheel only) -------------------------------------------------------------------------------------------
  const coarseMq = matchMedia('(pointer: coarse)');
  const reducedMq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => (store ? !!store.get().reducedMotion : reducedMq.matches) || reducedMq.matches;
  let lenis = null;
  let locked = false;

  function syncLenis() {
    const want = !reduced() && !coarseMq.matches;
    if (want && !lenis) {
      lenis = new Lenis({
        smoothWheel: true,
        syncTouch: false,          // touch scrolling stays native
        autoRaf: false,            // driven by the frame ticker (core/ticker.js) through raf()
        anchors: false,            // same-page anchors are routed below, so module handlers keep priority
        respectReducedMotion: true,
      });
      if (locked) lenis.stop();
    } else if (!want && lenis) {
      lenis.destroy();
      lenis = null;
      nativeY = window.scrollY;
    }
  }
  syncLenis();
  coarseMq.addEventListener('change', syncLenis, { signal: ac.signal });
  reducedMq.addEventListener('change', syncLenis, { signal: ac.signal });
  const unsub = store ? store.subscribe((s, changed) => { if (changed.indexOf('reducedMotion') >= 0) syncLenis(); }) : null;

  /**
   * Scroll to an element (or selector): through Lenis when it is on, else natively (smooth unless immediate or reduced
   * motion). The header offset comes from the target's scroll-margin-top (88 px; 115 px medium; 72 px narrow).
   * @param {Element|string} target
   * @param {{ immediate?: boolean }} [opts]
   */
  function scrollTo(target, opts = {}) {
    const el = typeof target === 'string' ? doc.querySelector(target) : target;
    if (!el) return;
    const immediate = opts.immediate ?? reduced();
    if (lenis) {
      // Lenis measures an element target from its own animated scroll, which lags a native scroll (a focus scroll
      // from Tab) until the next scroll event: sync it first unless it is mid-flight, or the jump lands short.
      if (lenis.isScrolling !== 'smooth' && Math.abs(lenis.animatedScroll - lenis.actualScroll) > 1) lenis.reset();
      lenis.scrollTo(el, { immediate, force: true });
      return;
    }
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const top = el.getBoundingClientRect().top + window.scrollY - margin;
    window.scrollTo({ top: Math.max(0, top), behavior: immediate ? 'auto' : 'smooth' });
  }

  // Same-page anchor links go through Lenis while it is on (spec 6.11). Handlers that already handled a click
  // (routes, method, survey: they call preventDefault) keep priority; without Lenis the browser's native jump is kept.
  doc.addEventListener('click', (e) => {
    if (!lenis || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
    if (!a) return;
    const hash = a.getAttribute('href');
    // 04 deep links (#route-<id>, #leg-<id>-<n>) stay native: ui/method.js selects the tab on hashchange and scrolls.
    if (!hash || hash === '#' || hash.startsWith('#route-') || hash.startsWith('#leg-')) return;
    let target = null;
    try { target = doc.getElementById(decodeURIComponent(hash.slice(1))); } catch (err) { target = null; }
    if (!target) return;
    e.preventDefault();
    if (location.hash !== hash) history.pushState(null, '', hash);
    scrollTo(target);
    // Keyboard activation moves focus like a native anchor would (without a second scroll).
    if (e.detail === 0) focusTarget(target);
  }, { signal: ac.signal });

  // --- listeners that keep the cache fresh ------------------------------------------------------------------------
  window.addEventListener('scroll', () => { nativeY = window.scrollY; }, on);
  window.addEventListener('resize', () => {
    readVh = innerHeight;
    remeasureSoon();
  }, on);
  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(remeasureSoon);
    const main = doc.getElementById('main');
    if (main) ro.observe(main);
    if (stationEls[10]) ro.observe(stationEls[10]);
  }
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => { if (!ac.signal.aborted) remeasure(); }, () => {});
  window.addEventListener('load', remeasureSoon, { signal: ac.signal, once: true });

  measure();

  // --- per frame ----------------------------------------------------------------------------------------------------
  /** Pick the `slots` rects with the largest visible area into out[] (insertion into fixed arrays; no allocation). */
  function pickLargest(src, count, scroll, slots, idx, area, out, list) {
    let n = 0;
    for (let k = 0; k < count; k++) {
      const o = k * 4;
      const x0 = src[o], y0 = src[o + 1] - scroll, x1 = src[o + 2], y1 = src[o + 3] - scroll;
      const w = Math.min(x1, vw) - Math.max(x0, 0), h = Math.min(y1, vh) - Math.max(y0, 0);
      if (w <= 0 || h <= 0) continue;
      const a = w * h;
      let j = n < slots ? n : slots - 1;
      if (n >= slots && a <= area[j]) continue;
      while (j > 0 && area[j - 1] < a) { area[j] = area[j - 1]; idx[j] = idx[j - 1]; j--; }
      area[j] = a; idx[j] = k;
      if (n < slots) n++;
    }
    list.length = n;
    for (let j = 0; j < n; j++) {
      const o = idx[j] * 4, r = out[j];
      r.x0 = src[o]; r.y0 = src[o + 1] - scroll; r.x1 = src[o + 2]; r.y1 = src[o + 3] - scroll;
      list[j] = r;
    }
  }

  function sample() {
    const scroll = lenis ? lenis.animatedScroll : nativeY;
    const reading = scroll + 0.5 * readVh;
    let i = 0;
    for (let k = 1; k < STATION_COUNT; k++) if (anchors[k] <= reading) i = k;
    const a0 = anchors[i];
    const a1 = i < STATION_COUNT - 1 ? anchors[i + 1] : Math.max(docHeight, a0 + 1);
    const span = Math.max(1, a1 - a0);
    let p = (reading - a0) / span;
    p = p < 0 ? 0 : p > 1 ? 1 : p;
    let turn = 0;
    if (i < STATION_COUNT - 1) {
      const W = Math.min(0.3 * span, 0.6 * readVh);
      if (W > 0 && reading > a1 - W) turn = Math.min(1, (reading - (a1 - W)) / W);
    }
    S.scroll = scroll;
    S.reading = reading;
    S.index = i;
    S.p = p;
    S.turn = turn;
    S.w = reduced() ? 0 : easeInOutSine(turn);

    pickLargest(calmDoc, calmEls.length, scroll, CALM_SLOTS, calmIdx, calmArea, calmOut, calmList);
    pickLargest(pineDoc, pineEls.length, scroll, PINE_SLOTS, pineIdx, pineArea, pineOut, pineList);
    for (let k = 0; k < STATION_COUNT; k++) {
      const r = plateOut[k], o = k * 4;
      r.x0 = plateDoc[o]; r.y0 = plateDoc[o + 1] - scroll; r.x1 = plateDoc[o + 2]; r.y1 = plateDoc[o + 3] - scroll;
    }
    if (windowEl) {
      winOut.x0 = winDoc[0]; winOut.y0 = winDoc[1] - scroll; winOut.x1 = winDoc[2]; winOut.y1 = winDoc[3] - scroll;
    }
    for (let k = 0; k < LEG_COUNT; k++) {
      const r = legOut[k], o = k * 4;
      if (k < legCount) { r.x0 = legDoc[o]; r.y0 = legDoc[o + 1] - scroll; r.x1 = legDoc[o + 2]; r.y1 = legDoc[o + 3] - scroll; }
      else { r.x0 = r.y0 = r.x1 = r.y1 = 0; }
    }
    S.legCount = legCount;
    return S;
  }

  return {
    raf(timeMs) { if (lenis) lenis.raf(timeMs); },
    sample,
    remeasure,
    scrollTo,
    /** Stop (or restart) smooth scrolling, e.g. while the narrow menu overlay is open. */
    lock(onOff) {
      locked = !!onOff;
      if (lenis) { if (locked) lenis.stop(); else lenis.start(); }
    },
    get lenis() { return lenis; },
    /** True while Lenis is still easing toward its target. */
    get moving() { return !!(lenis && lenis.isScrolling); },
    destroy() {
      ac.abort();
      if (timer) clearTimeout(timer);
      if (ro) ro.disconnect();
      if (unsub) unsub();
      if (lenis) { lenis.destroy(); lenis = null; }
    },
  };
}
