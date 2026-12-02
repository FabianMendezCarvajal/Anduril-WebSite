// Bright-star tags (spec 4 #4, 8 check 11): pointer near a named star → a DM Mono tag beside it and a 1 px ink ring.
//
//   SIRIUS · MAG −1.5 · ALT 13° · AZ 108° ESE
//
// - Pointer: pointermove (mouse and pen; touch never hovers) finds the nearest *visible* named star within 14 CSS px
//   using the provided projectNamedStars() callback (world/index.js: [{ index, name, mag, x, y, visible, alt, az }],
//   viewport CSS px, radians). Moves over text and controls are skipped: anything inside a, button, input, p, h1-h6,
//   li, a card, a [data-calm] copy block, a [data-pine] panel, the header, the legend strip or the sky panel.
// - Focus: the star in store.starFocus (catalogue index, -1 none) gets the tag. The pointer writes starFocus only when it
//   owns it (so it never clears a star focused from the panel's "Bright stars above you now" list, ui/sky-controls.js).
//   The director copies starFocus into FrameState.starHover, and world/stars.js draws the ring.
// - The tag is one .star-tag element in #world-labels (aria-hidden), moved with a transform only when it moved by more
//   than 0.25 px. When a star focused from the panel is out of view (behind the camera, off the canvas or below the
//   horizon), the same text appears in the panel instead, in #sky-star-note (created by ui/sky-controls.js), moved
//   right under that star's button. Without a 3D world nothing is projected: no tag, and the button's own detail line
//   already carries the data.
// - Work happens only when something changed: a pointer move, a camera change (f.cam), an observer change (time or
//   place) or a focus change. The frame path allocates nothing except the tag string when its rounded values change.
//
// Signature (wired by main.js):
//   import { initStarTags } from './ui/star-tags.js';
//   const tags = initStarTags({ store, observer, projectNamedStars: world ? world.projectNamedStars : null });
//   each tick, AFTER world.frame(f) (the projection uses the camera the world just applied): tags.frame(f);
//   tags.setProjector(fn | null);   // when the world is created, restored, disposed or lost
//   tags.destroy();
//
// Exports for the panel list: formatStarTag(), formatStarDetail(), compass16(), formatMag().

const R2D = 180 / Math.PI;
const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const MINUS = '−';

/** Skipped hover targets: text, controls, copy blocks, cards and panels (spec 4 #4). */
const CONTENT = [
  'a', 'button', 'input', 'select', 'textarea', 'summary', 'label', 'details', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'dt', 'dd', 'img', 'figure', 'form', 'blockquote', '[data-calm]', '[data-pine]', '.card', '.site-header',
  '.site-menu', '.legend-strip', '.sky-panel', '.site-footer',
].join(',');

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
  // Focus and tag state.
  let focusIdx = store ? store.get().starFocus ?? -1 : -1;
  let fromPanel = focusIdx >= 0;
  let focusDirty = true;
  let shown = false, tx = NaN, ty = NaN, text = '', textIdx = -1, textAlt = NaN, textAz = NaN;
  let noteShown = false;
  let vw = window.innerWidth, vh = window.innerHeight;
  // Change detection for the camera and the sky.
  let cAz = NaN, cPitch = NaN, cFov = NaN, cSx = NaN, cSy = NaN, cDist = NaN, cHeight = NaN, skyVersion = -1;

  const isContent = (t) => !(t instanceof Element) || t.closest(CONTENT) !== null;

  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    px = e.clientX; py = e.clientY; inside = true;
    overContent = isContent(e.target);
    pending = true;
  }, passive);
  document.documentElement.addEventListener('pointerleave', () => { inside = false; pending = true; }, passive);
  window.addEventListener('blur', () => { inside = false; pending = true; }, passive);
  window.addEventListener('resize', () => { vw = window.innerWidth; vh = window.innerHeight; focusDirty = true; }, passive);
  // Scrolling moves content under a still pointer: re-test the hit target (in the event, never in the frame loop).
  let lastHit = 0;
  window.addEventListener('scroll', () => {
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
  }) : null;

  function setFocusFromPointer(next) {
    const prev = pointerIdx;
    pointerIdx = next;
    if (!store) return;
    const cur = store.get().starFocus ?? -1;
    if (next >= 0) { if (cur === prev || cur === -1) store.set({ starFocus: next }); }
    else if (cur === prev && prev >= 0) store.set({ starFocus: -1 });
  }

  function evaluatePointer() {
    let best = -1;
    if (projector && inside && !overContent) {
      const list = projector();
      let bd = radius * radius;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s.visible) continue;
        const dx = s.x - px, dy = s.y - py, d = dx * dx + dy * dy;
        if (d <= bd) { bd = d; best = s.index; }
      }
    }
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
    if (!s.visible) {
      hideTag();
      showNote(fromPanel);
      return;
    }
    showNote(false);
    // Above and to the right of the star; flip to the left near the right edge and below near the top.
    const w = text.length * 7.8 + 16, h = 21;
    let x = s.x + 12, y = s.y - 12 - h;
    if (x + w > vw - 8) x = s.x - 12 - w;
    if (y < 8) y = s.y + 12;
    if (y + h > vh - 4) y = vh - 4 - h;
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
      if (!projector && pointerIdx >= 0) setFocusFromPointer(-1);
      focusDirty = true;
    },
    destroy() {
      ac.abort();
      if (unsub) unsub();
      if (pointerIdx >= 0) setFocusFromPointer(-1);
      showNote(false);
      tag.remove();
    },
  };
}
