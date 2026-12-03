// Bright-star tags (spec 4 #4, 8 check 11): pointer near a named star → a DM Mono tag beside it and a 1 px ink ring.
//
//   SIRIUS · MAG −1.5 · ALT 13° · AZ 108° ESE
//
// - Pointer: pointermove (mouse and pen; touch never hovers) finds the nearest *open* named star within 14 CSS px
//   using the provided projectNamedStars() callback (world/index.js: [{ index, name, mag, x, y, visible, alt, az }],
//   viewport CSS px, radians). Moves over text and controls are skipped: anything inside a, button, input, p, h1-h6,
//   li, a card, a [data-calm] copy block, a [data-pine] panel, the header, the legend strip or the sky panel.
//   Open (review round 2): visible, not under an occluder (below) nor, past the hero, under a calm rect (a copy block),
//   and with a spot for its tag. So the pointer or a tap never rings a star under the sky note's text, and never draws a
//   ring with no name: a tap near such a star finds the next open one, or nothing.
// - Touch (spec 4 #4): a tap, i.e. a primary touch whose pointerup comes within 300 ms and 8 px of its pointerdown
//   (a swipe ends in pointercancel, a drag moves further; neither is a tap), on the hero's open sky (inside
//   .sheet--hero and not over text or a control, the same test as hover) finds the nearest visible named star within
//   26 CSS px, in the next frame(), and holds it as if hovered: same focus write, tag and ring. It holds until the next
//   tap (on another star: that one; anywhere else: none), a scroll of more than 4 px, a turn of the sky by the visitor
//   (store.skyTurn: the live time label takes the horizon, spec 4 #2), or 6 s (a timer that only clears the hold; the
//   frame does the rest). The listeners are passive and never call preventDefault, so a tap neither
//   scrolls nor starts the sky drag (ui/sky-controls.js claims a drag only after 8 px), and a swipe keeps scrolling.
// - Focus: the star in store.starFocus (catalogue index, -1 none) gets the tag. The pointer (hover or a held tap)
//   writes starFocus only when it owns it (so it never clears a star focused from the panel's "Bright stars above you
//   now" list, ui/sky-controls.js). The director copies starFocus into FrameState.starHover, and world/stars.js draws
//   the ring.
// - The tag is one .star-tag element in #world-labels (aria-hidden), moved with a transform only when it moved by more
//   than 0.25 px. When a star focused from the panel is out of view (behind the camera, off the canvas or below the
//   horizon), the same text appears in the panel instead, in #sky-star-note (created by ui/sky-controls.js), moved
//   right under that star's button. Without a 3D world nothing is projected: no tag, and the button's own detail line
//   already carries the data.
// - Occluders (review int-03): #world-labels (z 2) lies under the page, the open sky panel and the header, so a tag
//   placed there would be invisible. The header, the hero copy (its text would print over the tag; not while the
//   narrow sky sheet has faded it, html.sky-open), the hero's sky note (the same; on a phone it sits just above the
//   horizon, where a tapped star's tag would otherwise land), measured by its text lines (Range.getClientRects, so the
//   empty end of its block stays open sky), and the sky panel (closed: its chip; open: the desktop card in document
//   coordinates, the narrow bottom sheet in viewport coordinates) are measured on the panel's toggle (its nested
//   section included), on resize and when the focused star changes, never per frame. Two more follow the camera and
//   are projected when a tag is placed (with the provided projectDir): the horizon line (± 6 px, with its ruler ticks)
//   and the cardinal letter over the horizon mark with its long tick (review round 2: a tapped star's tag sat on the
//   horizon, under the E). A star whose point lies under an occluder counts as out of view. Otherwise the tag tries
//   right-above, left-above, right-below and left-below the star (12 px off), then centred above and below it (18 px
//   off), then centred 8 px below the horizon for a low star whose sky is all copy (on a phone the tag is wider than
//   either side of most stars, and the note sits just above the horizon). That last spot is taken only while the tag's
//   tick to the star stays within two tag heights (42 px; review round 2: from a spot under the cardinal's tick it
//   reached 71 px across the horizon), and its slip is opaque (.is-below), so it may cover the cardinal's tick and the
//   ruler's ticks hanging there instead of stepping down under them. The tag takes the first spot that stays inside
//   the free viewport (16 px from the sides, the page gutter; 4 px below the header and above the bottom) and clears
//   every occluder; when none does, it counts as out of view too, so a star focused from the panel shows its text in
//   the panel. A centred tag is slid along its line to fit, so instead of its side rule (.is-slid drops it) a short
//   tick at the star's x runs from the tag toward the star, stopping 9 px short (outside the ring): --anchor-x from
//   the tag's left edge, --tick, .is-tick-up when it rises from the tag's top.
// - Work happens only when something changed: a pointer move or a tap, a camera change (f.cam), an observer change
//   (time or place), a focus change, or a scroll while the desktop card is open. The frame path allocates nothing
//   except the tag string and its tick's custom properties when they change (the open-star test counts the tag's
//   characters without building it).
//
// Signature (wired by main.js):
//   import { initStarTags } from './ui/star-tags.js';
//   const tags = initStarTags({ store, observer, projectNamedStars: world ? world.projectNamedStars : null });
//   each tick, AFTER world.frame(f) (the projection uses the camera the world just applied): tags.frame(f);
//   tags.setProjector(fn | null, dirFn | null);   // world.projectNamedStars and world.projectDir, when the world is
//                                                 // created, restored, disposed or lost
//   tags.destroy();
//
// Exports for the panel list: formatStarTag(), formatStarDetail(), compass16(), formatMag(). isContentTarget() is the
// "over text or a control" test, shared with ui/figure-pointer.js (spec 4 #15).

const R2D = 180 / Math.PI;
const TAP_PX = 8;             // a tap moves less than this between pointerdown and pointerup, CSS px
const TAP_MS = 300;           // and lasts at most this long
const TOUCH_R = 26;           // a tap finds a star within this, CSS px
const TOUCH_HOLD_MS = 6000;   // a tapped star's tag holds this long at most
const TOUCH_SCROLL_PX = 4;    // a scroll further than this ends it
const SIDE_PX = 16;           // a tag keeps the page gutter (narrow var(--margin)) from the viewport's sides, CSS px
const CORNER_GAP = 12;        // a corner spot's offset from the star, CSS px
const CENTRE_GAP = 18;        // a centred spot's offset from the star (its tick then stops RING_PX short of it)
const RING_PX = 9;            // the hover ring's reach around the star, CSS px (world/stars.js)
const HORIZON_PX = 6;         // the horizon line and its ruler ticks occupy this much above and below it
const BELOW_PX = 8;           // the spot below the horizon: the tag's top this far under the line (an opaque slip)
const CARDINAL_UP = 23;       // the cardinal letter rises this far above the horizon (offset 6 + its 17 px box)
const CARDINAL_DOWN = 22;     // and its tick hangs this far below it
const CARDINAL_HALF = 6;      // half the width kept clear around the letter and its tick
const LINE_H = 21;            // the tag's height (one line of DM Mono 10.5 px, 1.4 line height, 3 px padding)
const TICK_MAX = 2 * LINE_H;  // the below-horizon spot is taken only while its tick to the star stays this short
const CHAR_W = 7.8;           // its advance per character (.14em tracking), plus PAD_W of padding and rule
const PAD_W = 16;
const D2R = Math.PI / 180;
const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const MINUS = '−';

/** Skipped hover targets: text, controls, copy blocks, cards and panels (spec 4 #4). */
const CONTENT = [
  'a', 'button', 'input', 'select', 'textarea', 'summary', 'label', 'details', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'dt', 'dd', 'img', 'figure', 'form', 'blockquote', '[data-calm]', '[data-pine]', '.card', '.site-header',
  '.site-menu', '.legend-strip', '.sky-panel', '.site-footer',
].join(',');

/**
 * Is a pointer target text, a control, a copy block, a card or a panel (CONTENT above)? Non-elements count as content.
 * @param {EventTarget|null} t
 */
export function isContentTarget(t) {
  return !(t instanceof Element) || t.closest(CONTENT) !== null;
}

/** Nearest of the 16 compass points for an azimuth in degrees ('ESE' for 108°). */
export function compass16(azDeg) {
  return COMPASS_16[Math.round((((azDeg % 360) + 360) % 360) / 22.5) % 16];
}

/** Magnitude with one decimal and a true minus sign: '−1.5', '0.0', '2.1'. */
export function formatMag(mag) {
  const v = Math.round(mag * 10) / 10;
  return (v < 0 ? MINUS : '') + Math.abs(v).toFixed(1);
}

function fmtDeg(d) {
  const v = Math.round(d);
  return (v < 0 ? MINUS : '') + Math.abs(v);
}

function azDeg(azRad) {
  const a = Math.round(((azRad * R2D) % 360 + 360) % 360);
  return a === 360 ? 0 : a;
}

/** Characters in a whole number written as fmtDeg / azDeg write it. */
function numChars(v) {
  const a = Math.abs(v);
  return (v < 0 ? 1 : 0) + (a >= 100 ? 3 : a >= 10 ? 2 : 1);
}

/** The length of formatStarTag()'s text for a projected star, without building the string. */
function tagChars(s) {
  const alt = Math.round(s.alt * R2D), az = azDeg(s.az), mag = Math.round(s.mag * 10) / 10;
  return s.name.length + 7 + (mag < 0 ? 1 : 0) + (Math.abs(mag) >= 10 ? 4 : 3)   // ' · MAG −1.5'
    + 7 + numChars(alt) + 1                                                        // ' · ALT 13°'
    + 6 + numChars(az) + 2 + compass16(az).length;                                 // ' · AZ 108° ESE'
}

/**
 * The tag text: 'SIRIUS · MAG −1.5 · ALT 13° · AZ 108° ESE' (altitude and azimuth rounded to whole degrees).
 * @param {string} name @param {number} mag @param {number} altRad @param {number} azRad
 */
export function formatStarTag(name, mag, altRad, azRad) {
  const az = azDeg(azRad);
  return `${name.toUpperCase()} · MAG ${formatMag(mag)} · ALT ${fmtDeg(altRad * R2D)}° · AZ ${az}° ${compass16(az)}`;
}

/**
 * The panel's detail line (sentence case; CSS sets it in DM Mono capitals): 'Mag −1.5 · Alt 13° · Az 108° ESE'.
 * @param {number} mag @param {number} altRad @param {number} azRad
 */
export function formatStarDetail(mag, altRad, azRad) {
  const az = azDeg(azRad);
  return `Mag ${formatMag(mag)} · Alt ${fmtDeg(altRad * R2D)}° · Az ${az}° ${compass16(az)}`;
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   observer?: ReturnType<typeof import('../astro/observer.js').createObserver>,
 *   projectNamedStars?: (() => Array<{index:number,name:string,mag:number,x:number,y:number,visible:boolean,alt:number,az:number}>) | null,
 *   layer?: HTMLElement | null,
 *   radius?: number,
 * }} opts
 * @returns {{ frame: (f?: import('../core/frame.js').FrameState) => void, setProjector: (fn: Function|null, dirFn?: Function|null) => void, destroy: () => void }}
 */
export function initStarTags({ store, observer, projectNamedStars = null, layer = document.getElementById('world-labels'), radius = 14 } = {}) {
  const ac = new AbortController();
  const passive = { passive: true, signal: ac.signal };
  let projector = typeof projectNamedStars === 'function' ? projectNamedStars : null;
  let dirProjector = null;

  const tag = document.createElement('div');
  tag.className = 'star-tag';
  tag.hidden = true;
  tag.setAttribute('aria-hidden', 'true');
  (layer || document.body).appendChild(tag);

  // Pointer state (event handlers write, frame() reads).
  let px = 0, py = 0, inside = false, overContent = true, pending = false;
  let pointerIdx = -1;
  // Touch: the press being watched for a tap, a tap waiting for frame(), and the star a tap holds.
  let tapId = -1, tapX = 0, tapY = 0, tapT = 0, tapPending = false, tapOnSky = false;
  let touchIdx = -1, touchTimer = 0, touchScrollY = 0;
  // Focus and tag state.
  let focusIdx = store ? store.get().starFocus ?? -1 : -1;
  let fromPanel = focusIdx >= 0;
  let focusDirty = true;
  let shown = false, tx = NaN, ty = NaN, text = '', textIdx = -1, textAlt = NaN, textAz = NaN;
  let noteShown = false;
  let tagSlid = false, tagUp = false, tagAx = NaN, tagTick = NaN;
  let vw = window.innerWidth, vh = window.innerHeight;
  // Change detection for the camera and the sky.
  let cAz = NaN, cPitch = NaN, cFov = NaN, cSx = NaN, cSy = NaN, cDist = NaN, cHeight = NaN, skyVersion = -1;

  const isContent = isContentTarget;

  // Occluders: up to eight rects (x0, y0, x1, y1), each in viewport px (fixed) or document px (scrolls with the page),
  // then up to three that follow the camera (viewport px, set by measureCamera()): the horizon line, the cardinal
  // letter and the cardinal's tick (CAM_TICK).
  const OCC_MAX = 8;
  const header = document.querySelector('.site-header');
  const heroCopy = document.querySelector('.hero-copy');
  const skyNote = document.querySelector('.hero-inner > .sky-note');
  const panelEl = /** @type {HTMLDetailsElement|null} */ (document.getElementById('sky-panel'));
  const panelBody = panelEl ? panelEl.querySelector('.sky-panel-body') : null;
  const occ = new Float64Array(OCC_MAX * 4);
  const occFixed = new Uint8Array(OCC_MAX);
  let occCount = 0, occDirty = true, occScrolls = false, headerBottom = 0;
  const CAM_TICK = 2;
  const camOcc = new Float64Array(3 * 4);
  let camCount = 0, horizonY = NaN;
  const dirTmp = [0, 0, 0], projTmp = { x: 0, y: 0, visible: false };
  /** The frame the last tick passed in (its calm rects, labels and station), for the open-star test. */
  let lastF = null;
  // The spot findSpot() picked: its top-left and kind (1 corner, 2 centred above, 3 centred below, 4 below the horizon).
  let spotX = 0, spotY = 0;
  let tagBelow = false;

  function addOcc(r, fixed, sy) {
    if (occCount >= OCC_MAX || r.width <= 0 || r.height <= 0) return;
    const o = occCount * 4, dy = fixed ? 0 : sy;
    occ[o] = r.left; occ[o + 1] = r.top + dy; occ[o + 2] = r.right; occ[o + 3] = r.bottom + dy;
    occFixed[occCount] = fixed ? 1 : 0;
    if (!fixed) occScrolls = true;
    occCount++;
  }
  /** Measure the occluders (layout reads; only after a toggle, a resize or a focus change). */
  function measureOccluders() {
    occDirty = false;
    occCount = 0; occScrolls = false; headerBottom = 0;
    const sy = window.scrollY;
    if (header) { const r = header.getBoundingClientRect(); headerBottom = Math.max(0, r.bottom); addOcc(r, true, sy); }
    if (heroCopy && !document.documentElement.classList.contains('sky-open')) addOcc(heroCopy.getBoundingClientRect(), false, sy);
    if (skyNote) addLines(skyNote, sy);
    if (panelEl) {
      const fixed = panelEl.open && getComputedStyle(panelEl).position === 'fixed';   // the narrow bottom sheet
      addOcc(panelEl.getBoundingClientRect(), fixed, sy);                             // closed: the chip
      if (panelEl.open && panelBody && !fixed) addOcc(panelBody.getBoundingClientRect(), false, sy);   // the card overflows the chip
    }
  }
  /** An element's text, one occluder per line (its inline boxes merged), so the empty end of a short line stays open. */
  function addLines(el, sy) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const first = occCount;
    for (const r of range.getClientRects()) {
      if (r.width <= 0 || r.height <= 0) continue;
      let k = first;
      for (; k < occCount; k++) {
        const o = k * 4, top = occ[o + 1] - sy, bottom = occ[o + 3] - sy;
        if (Math.min(bottom, r.bottom) - Math.max(top, r.top) > 0.5 * Math.min(r.height, bottom - top)) {
          occ[o] = Math.min(occ[o], r.left); occ[o + 2] = Math.max(occ[o + 2], r.right);
          occ[o + 1] = Math.min(occ[o + 1], r.top + sy); occ[o + 3] = Math.max(occ[o + 3], r.bottom + sy);
          break;
        }
      }
      if (k === occCount) addOcc(r, false, sy);
    }
  }
  /**
   * The occluders that follow the camera (no layout read): the horizon line with its ruler ticks, and the cardinal
   * letter over the horizon mark and its long tick (two rects). Needs the world's projectDir.
   */
  function measureCamera(f) {
    camCount = 0; horizonY = NaN;
    const c = f && f.cam;
    if (!dirProjector || !c) return;
    // The horizon is level on screen (the camera never rolls): any horizontal direction ahead gives its height.
    dirTmp[0] = Math.sin(c.az * D2R); dirTmp[1] = 0; dirTmp[2] = -Math.cos(c.az * D2R);
    const h = dirProjector(dirTmp, projTmp);
    if (!h.visible) return;
    horizonY = h.y;
    camOcc[0] = -1; camOcc[1] = h.y - HORIZON_PX; camOcc[2] = vw + 1; camOcc[3] = h.y + HORIZON_PX;
    camCount = 1;
    const labs = f.labels;
    if (labs) for (let i = 0; i < labs.length; i++) {
      const l = labs[i];
      if (!l || l.id !== 'cardinal' || !l.dir) continue;
      const p = dirProjector(l.dir, projTmp);
      if (p.visible) {
        camOcc[4] = p.x - CARDINAL_HALF; camOcc[5] = horizonY - CARDINAL_UP;
        camOcc[6] = p.x + CARDINAL_HALF; camOcc[7] = horizonY;
        camOcc[8] = p.x - CARDINAL_HALF; camOcc[9] = horizonY;
        camOcc[10] = p.x + CARDINAL_HALF; camOcc[11] = horizonY + CARDINAL_DOWN;
        camCount = 3;
      }
      break;
    }
  }
  /**
   * Does the viewport rect (x0, y0)-(x1, y1) touch an occluder? (A point when x0 = x1, y0 = y1.) An opaque tag
   * (overTick) may cover the cardinal's tick.
   */
  function hitsOcc(x0, y0, x1, y1, overTick = false) {
    const sy = occScrolls ? window.scrollY : 0;
    for (let k = 0; k < occCount; k++) {
      const o = k * 4, dy = occFixed[k] ? 0 : sy;
      if (x1 >= occ[o] && x0 <= occ[o + 2] && y1 >= occ[o + 1] - dy && y0 <= occ[o + 3] - dy) return true;
    }
    for (let k = 0; k < camCount; k++) {
      if (overTick && k === CAM_TICK) continue;
      const o = k * 4;
      if (x1 >= camOcc[o] && x0 <= camOcc[o + 2] && y1 >= camOcc[o + 1] && y0 <= camOcc[o + 3]) return true;
    }
    return false;
  }
  /** Is the viewport point inside one of the frame's calm rects? */
  function inCalm(f, x, y) {
    const rects = f && f.calm;
    if (rects) for (let i = 0; i < rects.length; i++) {
      const q = rects[i];
      if (q && x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1) return true;
    }
    return false;
  }
  /**
   * The first free spot for a tag w × h beside the star at (sx, sy): spotX / spotY get its top-left, and the result is
   * its kind (1 corner, 2 centred above, 3 centred below, 4 below the horizon; 0: none fits). Occluders must be fresh.
   */
  function findSpot(sx, sy, w, h) {
    const minY = headerBottom + 4, lo = SIDE_PX, hi = vw - SIDE_PX;
    for (let c = 0; c < 7; c++) {
      let x, y;
      if (c < 4) {
        x = c & 1 ? sx - CORNER_GAP - w : sx + CORNER_GAP;
        y = c & 2 ? sy + CORNER_GAP : sy - CORNER_GAP - h;
      } else {
        x = Math.max(lo, Math.min(hi - w, sx - w / 2));
        if (c === 4) y = sy - CENTRE_GAP - h;
        else if (c === 5) y = sy + CENTRE_GAP;
        else if (horizonY > sy && horizonY + BELOW_PX - (sy + RING_PX) <= TICK_MAX) y = horizonY + BELOW_PX;
        else continue;
      }
      if (x >= lo && x + w <= hi && y >= minY && y + h <= vh - 4 && !hitsOcc(x, y, x + w, y + h, c === 6)) {
        spotX = x; spotY = y;
        return c < 4 ? 1 : c < 6 ? c - 2 : 4;
      }
    }
    return 0;
  }
  /** Can the pointer or a tap take this projected star: visible, clear of copy, and with a spot for its tag? */
  function isOpen(s) {
    if (!s.visible || hitsOcc(s.x, s.y, s.x, s.y)) return false;
    // Past the hero, copy blocks are calm rects (the hero's copy and note are measured occluders above).
    if (lastF && lastF.index > 0 && inCalm(lastF, s.x, s.y)) return false;
    return findSpot(s.x, s.y, tagChars(s) * CHAR_W + PAD_W, LINE_H) > 0;
  }

  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    px = e.clientX; py = e.clientY; inside = true;
    overContent = isContent(e.target);
    pending = true;
  }, passive);
  document.documentElement.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;   // a finger leaves after every tap
    inside = false; pending = true;
  }, passive);
  window.addEventListener('blur', () => { inside = false; pending = true; }, passive);

  // Touch: a tap on the hero's open sky holds the nearest named star (evaluated in frame(), like hover).
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (!e.isPrimary) { tapId = -1; return; }   // a second finger: a pinch, not a tap
    tapId = e.pointerId; tapX = e.clientX; tapY = e.clientY; tapT = performance.now();
  }, passive);
  document.addEventListener('pointercancel', (e) => { if (e.pointerId === tapId) tapId = -1; }, passive);
  document.addEventListener('pointerup', (e) => {
    if (e.pointerId !== tapId) return;
    tapId = -1;
    const dx = e.clientX - tapX, dy = e.clientY - tapY;
    if (dx * dx + dy * dy > TAP_PX * TAP_PX || performance.now() - tapT > TAP_MS) return;   // a drag or a long press
    tapX = e.clientX; tapY = e.clientY;
    tapOnSky = !isContent(e.target) && e.target.closest('.sheet--hero') !== null;
    tapPending = true;
  }, passive);
  function holdTouch(idx) {
    clearTimeout(touchTimer);
    touchTimer = 0;
    touchIdx = idx;
    touchScrollY = window.scrollY;
    if (idx >= 0) touchTimer = setTimeout(() => { touchTimer = 0; touchIdx = -1; pending = true; }, TOUCH_HOLD_MS);
    pending = true;
  }

  window.addEventListener('resize', () => { vw = window.innerWidth; vh = window.innerHeight; focusDirty = true; occDirty = true; }, passive);
  // The panel and its nested "Place and stars" section (toggle does not bubble: listen in the capture phase).
  if (panelEl) panelEl.addEventListener('toggle', () => { occDirty = true; focusDirty = true; }, { capture: true, signal: ac.signal });
  // Scrolling moves content under a still pointer: re-test the hit target (in the event, never in the frame loop).
  let lastHit = 0;
  window.addEventListener('scroll', () => {
    if (occScrolls && focusIdx >= 0) focusDirty = true;   // the hero copy and the desktop card move over the fixed sky
    if (touchIdx >= 0 && Math.abs(window.scrollY - touchScrollY) > TOUCH_SCROLL_PX) holdTouch(-1);
    if (!inside) return;
    const now = performance.now();
    if (now - lastHit < 80) return;
    lastHit = now;
    overContent = isContent(document.elementFromPoint(px, py));
    pending = true;
  }, passive);

  const unsub = store ? store.subscribe((s, changed) => {
    if (changed.indexOf('skyTurn') >= 0 && touchIdx >= 0) holdTouch(-1);   // the time label takes the horizon
    if (changed.indexOf('starFocus') < 0) return;
    const next = typeof s.starFocus === 'number' ? s.starFocus : -1;
    if (next === focusIdx) return;
    focusIdx = next;
    fromPanel = next >= 0 && next !== pointerIdx;
    focusDirty = true;
    occDirty = true;      // the panel's list may have changed its height
  }) : null;

  function setFocusFromPointer(next) {
    const prev = pointerIdx;
    pointerIdx = next;
    if (!store) return;
    const cur = store.get().starFocus ?? -1;
    if (next >= 0) { if (cur === prev || cur === -1) store.set({ starFocus: next }); }
    else if (cur === prev && prev >= 0) store.set({ starFocus: -1 });
  }

  /** The nearest open named star (isOpen) within r CSS px of (x, y), as its catalogue index, or -1. */
  function nearestStar(x, y, r) {
    let best = -1;
    if (!projector) return best;
    const list = projector();
    if (occDirty) measureOccluders();
    let bd = r * r;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.visible) continue;
      const dx = s.x - x, dy = s.y - y, d = dx * dx + dy * dy;
      if (d <= bd && isOpen(s)) { bd = d; best = s.index; }
    }
    return best;
  }

  function evaluatePointer() {
    let best = inside && !overContent ? nearestStar(px, py, radius) : -1;
    if (best < 0) best = touchIdx;   // a tapped star holds its tag while the mouse (if any) is on nothing
    if (best !== pointerIdx) setFocusFromPointer(best);
  }

  function hideTag() {
    if (shown) { tag.hidden = true; shown = false; tx = ty = NaN; }
  }

  // The note is looked up and moved only when the focused star (or the panel's list) changed, not on every frame the
  // camera moves while an out-of-view star stays focused.
  let noteEl = null, noteFor = -1, noteHost = null;
  function showNote(on) {
    if (!noteEl || !noteEl.isConnected) { noteEl = document.getElementById('sky-star-note'); noteFor = -1; }
    const note = noteEl;
    if (!note) return;
    if (on) {
      // Right under the focused star's button, so it is in sight even in a scrolled list. The list may have been
      // rebuilt (sky-controls parks the note again): re-find the host when it is no longer the note's parent.
      if (noteFor !== focusIdx || !noteHost || !noteHost.isConnected || note.parentElement !== noteHost) {
        noteFor = focusIdx;
        const btn = document.querySelector(`#sky-stars button[data-star="${focusIdx}"]`);
        noteHost = btn ? btn.parentElement : null;
        if (noteHost && note.parentElement !== noteHost) noteHost.appendChild(note);
      }
      if (note.textContent !== text) note.textContent = text;
      if (note.hidden) note.hidden = false;
      noteShown = true;
    } else if (noteShown) { note.hidden = true; noteShown = false; }
  }

  function placeTag() {
    if (focusIdx < 0) { hideTag(); showNote(false); return; }
    const list = projector ? projector() : null;
    let s = null;
    if (list) for (let i = 0; i < list.length; i++) if (list[i].index === focusIdx) { s = list[i]; break; }
    if (!s) {
      // No 3D world: only the panel can show the text, and sky-controls already shows the star's line there.
      hideTag(); showNote(false);
      return;
    }
    const altR = Math.round(s.alt * R2D), azR = Math.round(s.az * R2D);
    if (s.index !== textIdx || altR !== textAlt || azR !== textAz) {
      textIdx = s.index; textAlt = altR; textAz = azR;
      text = formatStarTag(s.name, s.mag, s.alt, s.az);
      tag.textContent = text;
    }
    if (occDirty) measureOccluders();
    if (!s.visible || hitsOcc(s.x, s.y, s.x, s.y)) {
      hideTag();
      showNote(fromPanel);
      return;
    }
    // The first free spot (findSpot: corners, centred above and below, below the horizon; the tag's width is
    // estimated from its DM Mono text).
    const w = text.length * CHAR_W + PAD_W, h = LINE_H;
    const kind = findSpot(s.x, s.y, w, h);
    if (!kind) {
      hideTag();
      showNote(fromPanel);
      return;
    }
    const x = spotX, y = spotY;
    showNote(false);
    if (!shown) { tag.hidden = false; shown = true; }
    // Negated test so the first placement (tx, ty = NaN) always writes.
    if (!(Math.abs(x - tx) <= 0.25 && Math.abs(y - ty) <= 0.25)) {
      tx = x; ty = y;
      tag.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
    // A centred tag: no side rule; a tick at the star's x, from the tag toward the star, stopping outside the ring.
    const slid = kind > 1, up = kind > 2, below = kind === 4;
    const tick = slid ? Math.max(0, up ? y - (s.y + RING_PX) : s.y - RING_PX - (y + h)) : 0;
    if (slid !== tagSlid || up !== tagUp || below !== tagBelow) {
      tagSlid = slid; tagUp = up; tagBelow = below;
      tag.className = 'star-tag' + (slid ? (up ? ' is-slid is-tick-up' : ' is-slid') : '') + (below ? ' is-below' : '');
    }
    const ax = s.x - x;
    if (slid && !(Math.abs(ax - tagAx) <= 0.25 && Math.abs(tick - tagTick) <= 0.25)) {   // (NaN: the first write)
      tagAx = ax; tagTick = tick;
      tag.style.setProperty('--anchor-x', `${ax.toFixed(1)}px`);
      tag.style.setProperty('--tick', `${tick.toFixed(1)}px`);
    }
  }

  return {
    frame(f) {
      let camMoved = false;
      const c = f && f.cam;
      if (c && (c.az !== cAz || c.pitch !== cPitch || c.fov !== cFov || c.sx !== cSx || c.sy !== cSy || c.dist !== cDist || c.height !== cHeight)) {
        cAz = c.az; cPitch = c.pitch; cFov = c.fov; cSx = c.sx; cSy = c.sy; cDist = c.dist; cHeight = c.height;
        camMoved = true;
      }
      const v = observer ? observer.get().version : 0;
      const skyMoved = v !== skyVersion;
      skyVersion = v;
      lastF = f || null;
      const work = tapPending || pending || focusDirty || ((camMoved || skyMoved) && (focusIdx >= 0 || (inside && !overContent)));
      if (work) measureCamera(f);
      if (tapPending) {
        tapPending = false;
        holdTouch(tapOnSky ? nearestStar(tapX, tapY, TOUCH_R) : -1);
      }
      if (pending || (inside && !overContent && (camMoved || skyMoved))) {
        pending = false;
        evaluatePointer();
      }
      if (focusDirty || ((camMoved || skyMoved) && focusIdx >= 0)) {
        focusDirty = false;
        placeTag();
      }
    },
    setProjector(fn, dirFn) {
      projector = typeof fn === 'function' ? fn : null;
      dirProjector = projector && typeof dirFn === 'function' ? dirFn : null;
      if (!projector) { if (touchIdx >= 0) holdTouch(-1); if (pointerIdx >= 0) setFocusFromPointer(-1); }
      focusDirty = true;
    },
    destroy() {
      ac.abort();
      clearTimeout(touchTimer);
      touchIdx = -1;
      if (unsub) unsub();
      if (pointerIdx >= 0) setFocusFromPointer(-1);
      showNote(false);
      tag.remove();
    },
  };
}
