// Bright-star tags (spec 4 #4, 8 check 11): pointer near a named star → a DM Mono tag beside it and a 1 px ink ring.
//
//   SIRIUS · MAG −1.5 · ALT 13° · AZ 108° ESE
//
// - Pointer: pointermove (mouse and pen; touch never hovers) finds the nearest *visible* named star within 14 CSS px
//   using the provided projectNamedStars() callback (world/index.js: [{ index, name, mag, x, y, visible, alt, az }],
//   viewport CSS px, radians). Moves over text and controls are skipped: anything inside a, button, input, p, h1-h6,
//   li, a card, a [data-calm] copy block, a [data-pine] panel, the header, the legend strip or the sky panel.
// - Touch (spec 4 #4): a tap, i.e. a primary touch whose pointerup comes within 300 ms and 8 px of its pointerdown
//   (a swipe ends in pointercancel, a drag moves further; neither is a tap), on the hero's open sky (inside
//   .sheet--hero and not over text or a control, the same test as hover) finds the nearest visible named star within
//   26 CSS px, in the next frame(), and holds it as if hovered: same focus write, tag and ring. It holds until the next
//   tap (on another star: that one; anywhere else: none), a scroll of more than 4 px, or 6 s (a timer that only clears
//   the hold; the frame does the rest). The listeners are passive and never call preventDefault, so a tap neither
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
//   horizon, where a tapped star's tag would otherwise land) and, while open, the sky panel (the desktop card in
//   document coordinates, the narrow bottom sheet in viewport coordinates) are measured on the panel's toggle (its
//   nested section included), on resize and when the focused star changes, never per frame. A star whose point lies
//   under an occluder counts as out of view. Otherwise the tag tries right-above, left-above, right-below and left-below the
//   star, then centred above and below it slid inside the viewport (on a phone the tag is wider than either side of
//   most stars; the ring marks the star), and takes the first spot that stays inside the viewport (8 px from the
//   sides, 4 px below the header and above the bottom) and clears every occluder; when none does, it counts as out of
//   view too, so a star focused from the panel shows its text in the panel.
// - Work happens only when something changed: a pointer move or a tap, a camera change (f.cam), an observer change
//   (time or place), a focus change, or a scroll while the desktop card is open. The frame path allocates nothing
//   except the tag string when its rounded values change.
//
// Signature (wired by main.js):
//   import { initStarTags } from './ui/star-tags.js';
//   const tags = initStarTags({ store, observer, projectNamedStars: world ? world.projectNamedStars : null });
//   each tick, AFTER world.frame(f) (the projection uses the camera the world just applied): tags.frame(f);
//   tags.setProjector(fn | null);   // when the world is created, restored, disposed or lost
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
 * @returns {{ frame: (f?: import('../core/frame.js').FrameState) => void, setProjector: (fn: Function|null) => void, destroy: () => void }}
 */
export function initStarTags({ store, observer, projectNamedStars = null, layer = document.getElementById('world-labels'), radius = 14 } = {}) {
  const ac = new AbortController();
  const passive = { passive: true, signal: ac.signal };
  let projector = typeof projectNamedStars === 'function' ? projectNamedStars : null;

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
  let vw = window.innerWidth, vh = window.innerHeight;
  // Change detection for the camera and the sky.
  let cAz = NaN, cPitch = NaN, cFov = NaN, cSx = NaN, cSy = NaN, cDist = NaN, cHeight = NaN, skyVersion = -1;

  const isContent = isContentTarget;

  // Occluders: up to five rects (x0, y0, x1, y1), each in viewport px (fixed) or document px (scrolls with the page).
  const OCC_MAX = 5;
  const header = document.querySelector('.site-header');
  const heroCopy = document.querySelector('.hero-copy');
  const skyNote = document.querySelector('.hero-inner > .sky-note');
  const panelEl = /** @type {HTMLDetailsElement|null} */ (document.getElementById('sky-panel'));
  const panelBody = panelEl ? panelEl.querySelector('.sky-panel-body') : null;
  const occ = new Float64Array(OCC_MAX * 4);
  const occFixed = new Uint8Array(OCC_MAX);
  let occCount = 0, occDirty = true, occScrolls = false, headerBottom = 0;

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
    if (skyNote) addOcc(skyNote.getBoundingClientRect(), false, sy);
    if (panelEl && panelEl.open) {
      const fixed = getComputedStyle(panelEl).position === 'fixed';   // the narrow bottom sheet
      addOcc(panelEl.getBoundingClientRect(), fixed, sy);
      if (panelBody && !fixed) addOcc(panelBody.getBoundingClientRect(), false, sy);   // the card overflows the chip
    }
  }
  /** Does the viewport rect (x0, y0)-(x1, y1) touch an occluder? (A point when x0 = x1, y0 = y1.) */
  function hitsOcc(x0, y0, x1, y1) {
    const sy = occScrolls ? window.scrollY : 0;
    for (let k = 0; k < occCount; k++) {
      const o = k * 4, dy = occFixed[k] ? 0 : sy;
      if (x1 >= occ[o] && x0 <= occ[o + 2] && y1 >= occ[o + 1] - dy && y0 <= occ[o + 3] - dy) return true;
    }
    return false;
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

  /** The nearest visible named star within r CSS px of (x, y), as its catalogue index, or -1. */
  function nearestStar(x, y, r) {
    let best = -1;
    if (!projector) return best;
    const list = projector();
    let bd = r * r;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.visible) continue;
      const dx = s.x - x, dy = s.y - y, d = dx * dx + dy * dy;
      if (d <= bd) { bd = d; best = s.index; }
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
    // Right-above, left-above, right-below, left-below, then centred above and below (slid inside the viewport): the
    // first spot inside the free viewport that clears every occluder (the tag's width is estimated from its DM Mono
    // text).
    const w = text.length * 7.8 + 16, h = 21;
    const minY = headerBottom + 4;
    let x = 0, y = 0, fits = false;
    for (let c = 0; c < 6 && !fits; c++) {
      if (c < 4) {
        x = c & 1 ? s.x - 12 - w : s.x + 12;
        y = c & 2 ? s.y + 12 : s.y - 12 - h;
      } else {
        x = Math.max(8, Math.min(vw - 8 - w, s.x - w / 2));
        y = c === 4 ? s.y - 14 - h : s.y + 14;
      }
      fits = x >= 8 && x + w <= vw - 8 && y >= minY && y + h <= vh - 4 && !hitsOcc(x, y, x + w, y + h);
    }
    if (!fits) {
      hideTag();
      showNote(fromPanel);
      return;
    }
    showNote(false);
    if (!shown) { tag.hidden = false; shown = true; }
    // Negated test so the first placement (tx, ty = NaN) always writes.
    if (!(Math.abs(x - tx) <= 0.25 && Math.abs(y - ty) <= 0.25)) {
      tx = x; ty = y;
      tag.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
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
    setProjector(fn) {
      projector = typeof fn === 'function' ? fn : null;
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
