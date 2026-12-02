// The hero's "Celestial sheet · Controls" panel and the sky drag (spec 3.3, 4 #2-#4, 6.3, 6.8, 6.14).
//
// details#sky-panel holds:
// - p#sky-caption: observer.caption(), rewritten on every observer change (time, place, and the 30 s tick).
// - input#sky-time (native range, -168..168 h, step 1): input → observer.setOffsetHours(); arrows ±1 h natively,
//   PageUp / PageDown ±24 h (handled here), Home / End natively. aria-valuetext = the caption.
// - #sky-back / #sky-fwd (±1 h), #sky-now; output#sky-offset ('Now', '+3 h', '−2 h 30 min').
// - form#sky-place (#sky-lat, #sky-lon, Chart): validated (−90..90, −180..180) → observer.setPlace(lat, lon, 'manual').
//   The inputs show the current place with two decimals while they are not being edited.
// - #sky-locate "Use my location": geolocation on click only (observer.locate(); never stored or sent). Failure shows a
//   short visible note under the buttons (and announces it).
// - #sky-studio "Studio sky": shown only when config STUDIO is set → observer.useStudio().
// - ul#sky-stars "Bright stars above you now": up to 8 named stars above 5° altitude, brightest first, from the provided
//   getVisibleStars() → [{ index, name, mag, alt, az }] (radians). Each is li > button > span name + span.mono-label
//   detail ('Mag −1.5 · Alt 13° · Az 108° ESE'). Hover, focus or tap sets store.starFocus (ui/star-tags.js shows the tag
//   beside the star, or in #sky-star-note, which this module creates, when the star is out of view). The list is
//   rebuilt only while the panel is open, on observer changes and on refresh().
// - #sky-announce (polite live region): the caption, only after a user action (buttons, drag, place, location,
//   studio), debounced; never on the 30 s refresh, and not for the slider, whose aria-valuetext already speaks.
// Drag to turn the sky: a horizontal drag on .sky-drag (the hero's right half) or on the fallback planisphere
// canvas#sky-fallback turns time by 2 minutes per CSS px (right = later). It claims the gesture only when it is
// x-dominant after 8 px (touch-action: pan-y keeps vertical scrolling native).
// Escape inside the open panel closes it and returns focus to its summary.
//
// Signature (wired by main.js):
//   import { initSkyControls, computeNamedStars } from './ui/sky-controls.js';
//   const sky = initSkyControls({ store, observer, getVisibleStars });
//   sky.setStarSource(fn);   // swap the star source (e.g. world.projectNamedStars once the world exists)
//   sky.refresh();           // re-read the star source now (e.g. once the catalogue has loaded)
//   sky.destroy();
//
// getVisibleStars() may return null / [] until the catalogue is loaded. Without the world, main.js can build it from the
// lazily imported catalogue: const cat = catalog(), names = matchStarNames(cat), buf = [];
//   getVisibleStars = () => computeNamedStars(observer.get(), cat, names, buf);

import { STUDIO } from '../config.js';
import { formatStarDetail } from './star-tags.js';
import { formatOffset } from './header.js';

const MIN_ALT = (5 * Math.PI) / 180;   // spec 4 #4: altitude > 5°
const MAX_STARS = 8;
const DRAG_HOURS_PER_PX = 2 / 60;     // 1 px = 2 min
const CLAIM_PX = 8;
const ANNOUNCE_MS = 450;

/**
 * Altitude and azimuth (radians) of the matched named stars for a SkyState, written into reused objects.
 * @param {import('../astro/observer.js').SkyState} sky
 * @param {{ positions: Float32Array }} cat  catalog()
 * @param {Array<{ index: number, name: string, mag: number }>} names  matchStarNames(cat)
 * @param {Array<object>} [out]
 * @returns {Array<{ index: number, name: string, mag: number, alt: number, az: number }>}
 */
export function computeNamedStars(sky, cat, names, out = []) {
  const m = sky.eqToHor, P = cat.positions;
  for (let i = 0; i < names.length; i++) {
    const n = names[i], k = n.index * 3;
    const x = P[k], y = P[k + 1], z = P[k + 2];
    const dx = m[0] * x + m[1] * y + m[2] * z;
    const dy = m[3] * x + m[4] * y + m[5] * z;
    const dz = m[6] * x + m[7] * y + m[8] * z;
    const o = out[i] || (out[i] = { index: n.index, name: n.name, mag: n.mag, alt: 0, az: 0 });
    o.index = n.index; o.name = n.name; o.mag = n.mag;
    o.alt = Math.asin(Math.max(-1, Math.min(1, dy)));
    const az = Math.atan2(dx, -dz);
    o.az = az < 0 ? az + 2 * Math.PI : az;
  }
  out.length = names.length;
  return out;
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   observer: ReturnType<typeof import('../astro/observer.js').createObserver>,
 *   getVisibleStars?: (() => Array<{ index: number, name: string, mag: number, alt: number, az: number }> | null) | null,
 *   studio?: { latDeg: number, lonDeg: number, place: string } | null,
 * }} opts
 * @returns {{ refresh: () => void, setStarSource: (fn: Function | null) => void, destroy: () => void }}
 */
export function initSkyControls({ store, observer, getVisibleStars = null, studio = STUDIO } = {}) {
  const $ = (id) => document.getElementById(id);
  const panel = /** @type {HTMLDetailsElement|null} */ ($('sky-panel'));
  if (!observer) return { refresh() {}, setStarSource() {}, destroy() {} };
  const time = /** @type {HTMLInputElement|null} */ ($('sky-time'));
  const back = $('sky-back'), fwd = $('sky-fwd'), nowBtn = $('sky-now');
  const offset = $('sky-offset');
  const placeForm = /** @type {HTMLFormElement|null} */ ($('sky-place'));
  const lat = /** @type {HTMLInputElement|null} */ ($('sky-lat'));
  const lon = /** @type {HTMLInputElement|null} */ ($('sky-lon'));
  const locate = $('sky-locate'), studioBtn = $('sky-studio');
  const caption = $('sky-caption'), starsUl = $('sky-stars'), announceEl = $('sky-announce');
  const ac = new AbortController();
  const on = { signal: ac.signal };
  let starSource = typeof getVisibleStars === 'function' ? getVisibleStars : null;
  let destroyed = false;

  // Elements this module adds: the out-of-view star note (filled by star-tags.js) and the location message.
  const created = [];
  const starsBlock = starsUl ? starsUl.closest('.sky-stars-block') || starsUl.parentElement : null;
  let note = $('sky-star-note');
  if (starsBlock && !note) {
    note = document.createElement('p');
    note.id = 'sky-star-note';
    note.className = 'mono-label sky-star-note';
    note.hidden = true;
    note.setAttribute('aria-hidden', 'true');   // the focused button already carries the same text
    starsBlock.appendChild(note);
    created.push(note);
  }
  const where = locate ? locate.closest('.sky-where') : null;
  let msg = null;
  if (where) {
    msg = document.createElement('p');
    msg.className = 'mono-label sky-msg';
    msg.hidden = true;
    where.insertAdjacentElement('afterend', msg);
    created.push(msg);
  }
  // Decimal coordinates: allow any precision (the display rounds to 0.01).
  if (lat) lat.step = 'any';
  if (lon) lon.step = 'any';

  // --- announcements (user actions only) --------------------------------------------------------------------------------
  let annTimer = 0, annRaf = 0;
  function announce(text) {
    if (!announceEl) return;
    announceEl.textContent = '';
    cancelAnimationFrame(annRaf);
    annRaf = requestAnimationFrame(() => { if (!destroyed) announceEl.textContent = text; });
  }
  function announceSoon() {
    clearTimeout(annTimer);
    annTimer = setTimeout(() => announce(observer.caption()), ANNOUNCE_MS);
  }
  function showMsg(text) {
    if (msg) { msg.textContent = text; msg.hidden = !text; }
    if (text) announce(text);
  }

  // --- caption, slider, offset, place inputs --------------------------------------------------------------------------
  function fillPlace() {
    const sky = observer.get();
    if (lat && document.activeElement !== lat) lat.value = sky.latDeg.toFixed(2);
    if (lon && document.activeElement !== lon) lon.value = sky.lonDeg.toFixed(2);
  }

  function sync(reason) {
    const sky = observer.get();
    const cap = observer.caption();
    if (caption && caption.textContent !== cap) caption.textContent = cap;
    if (time) {
      const v = String(Math.round(sky.offsetHours));
      if (time.value !== v) time.value = v;
      time.setAttribute('aria-valuetext', cap);
    }
    if (offset) {
      const o = formatOffset(sky.offsetHours) || 'Now';
      if (offset.textContent !== o) offset.textContent = o;
    }
    if (reason !== 'time' && reason !== 'tick') fillPlace();
    if (panel && panel.open) refreshStars();
  }

  const offObserver = observer.onChange((sky, reason) => sync(reason));

  if (time) {
    time.addEventListener('input', () => observer.setOffsetHours(+time.value), on);
    time.addEventListener('keydown', (e) => {
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return;
      e.preventDefault();
      observer.setOffsetHours(Math.round(observer.get().offsetHours) + (e.key === 'PageUp' ? 24 : -24));
    }, on);
  }
  if (back) back.addEventListener('click', () => { observer.stepHours(-1); announceSoon(); }, on);
  if (fwd) fwd.addEventListener('click', () => { observer.stepHours(1); announceSoon(); }, on);
  if (nowBtn) nowBtn.addEventListener('click', () => { observer.now(); announceSoon(); }, on);

  if (placeForm && lat && lon) {
    const clear = (el) => () => el.setCustomValidity('');
    lat.addEventListener('input', clear(lat), on);
    lon.addEventListener('input', clear(lon), on);
    placeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const la = lat.valueAsNumber, lo = lon.valueAsNumber;
      lat.setCustomValidity(Number.isFinite(la) && la >= -90 && la <= 90 ? '' : 'Enter a latitude from −90 to 90.');
      lon.setCustomValidity(Number.isFinite(lo) && lo >= -180 && lo <= 180 ? '' : 'Enter a longitude from −180 to 180.');
      if (!placeForm.reportValidity()) return;
      showMsg('');
      observer.setPlace(la, lo, 'manual', '');
      fillPlace();
      announceSoon();
    }, on);
  }

  let locating = false;
  if (locate) {
    locate.addEventListener('click', () => {
      if (locating) return;
      locating = true;
      locate.setAttribute('aria-busy', 'true');
      showMsg('');
      observer.locate()
        .then(() => { if (!destroyed) announceSoon(); })
        .catch((err) => {
          if (destroyed) return;
          showMsg(err && err.code === 1
            ? 'Location was not shared. Enter a latitude and longitude instead.'
            : 'Your location could not be read. Enter a latitude and longitude instead.');
        })
        .finally(() => { locating = false; locate.removeAttribute('aria-busy'); });
    }, on);
  }

  if (studioBtn) {
    studioBtn.hidden = !studio;
    if (studio) studioBtn.addEventListener('click', () => { if (observer.useStudio()) announceSoon(); }, on);
  }

  // --- the bright-star list ------------------------------------------------------------------------------------------------
  let lastSig = '';
  const picks = [];

  function setStarFocus(idx) { if (store) store.set({ starFocus: idx }); }
  function clearStarFocus(idx) { if (store && store.get().starFocus === idx) store.set({ starFocus: -1 }); }

  function refreshStars() {
    if (!starsUl) return;
    const src = starSource ? starSource() : null;
    picks.length = 0;
    if (src) for (let i = 0; i < src.length; i++) if (src[i].alt > MIN_ALT) picks.push(src[i]);
    picks.sort((a, b) => a.mag - b.mag);
    if (picks.length > MAX_STARS) picks.length = MAX_STARS;
    const sig = picks.map((s) => s.index).join(',');
    if (sig !== lastSig) {
      lastSig = sig;
      const active = document.activeElement;
      const keep = active instanceof HTMLElement && starsUl.contains(active) ? active.dataset.star : null;
      // star-tags.js may have moved the note under a button: park it before the list is replaced.
      if (note && starsBlock && starsUl.contains(note)) { note.hidden = true; starsBlock.appendChild(note); }
      const frag = document.createDocumentFragment();
      for (const s of picks) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.star = String(s.index);
        const name = document.createElement('span');
        name.className = 'sky-star-name';
        name.textContent = s.name;
        const detail = document.createElement('span');
        detail.className = 'mono-label sky-star-detail';
        b.append(name, detail);
        li.appendChild(b);
        frag.appendChild(li);
      }
      starsUl.replaceChildren(frag);
      if (keep) {
        const again = starsUl.querySelector(`button[data-star="${keep}"]`);
        if (again) again.focus({ preventScroll: true });
        else clearStarFocus(+keep);
      }
    }
    // Details (altitude and azimuth move with time).
    const buttons = starsUl.querySelectorAll('button[data-star]');
    for (let i = 0; i < buttons.length && i < picks.length; i++) {
      const d = buttons[i].lastElementChild;
      const t = formatStarDetail(picks[i].mag, picks[i].alt, picks[i].az);
      if (d && d.textContent !== t) d.textContent = t;
    }
  }

  if (starsUl) {
    const starOf = (e) => {
      const b = e.target instanceof Element ? e.target.closest('button[data-star]') : null;
      return b ? { b, idx: +b.dataset.star } : null;
    };
    starsUl.addEventListener('pointerover', (e) => { const s = starOf(e); if (s && e.pointerType !== 'touch') setStarFocus(s.idx); }, on);
    starsUl.addEventListener('pointerout', (e) => {
      const s = starOf(e);
      if (!s || e.pointerType === 'touch') return;
      if (e.relatedTarget instanceof Node && s.b.contains(e.relatedTarget)) return;
      if (document.activeElement !== s.b) clearStarFocus(s.idx);
    }, on);
    starsUl.addEventListener('focusin', (e) => { const s = starOf(e); if (s) setStarFocus(s.idx); }, on);
    starsUl.addEventListener('focusout', (e) => { const s = starOf(e); if (s) clearStarFocus(s.idx); }, on);
    starsUl.addEventListener('click', (e) => { const s = starOf(e); if (s) setStarFocus(s.idx); }, on);
  }

  if (panel) {
    panel.addEventListener('toggle', () => {
      if (panel.open) refreshStars();
      else if (store && starsUl && starsUl.querySelector(`button[data-star="${store.get().starFocus}"]`)) setStarFocus(-1);
    }, on);
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !panel.open) return;
      e.preventDefault();
      panel.open = false;
      const summary = panel.querySelector('summary');
      if (summary) summary.focus();
    }, on);
  }

  // --- drag to turn the sky -----------------------------------------------------------------------------------------------
  function bindDrag(el) {
    if (!el) return;
    el.style.touchAction = 'pan-y';
    let g = null;   // { id, x, y, off, claimed }
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, off: observer.get().offsetHours, claimed: false };
    }, on);
    el.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.claimed) {
        if (Math.abs(dx) >= CLAIM_PX && Math.abs(dx) > Math.abs(dy)) {
          g.claimed = true;
          g.x = e.clientX;                     // start from here: no jump of the claim threshold
          try { el.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
        } else if (Math.abs(dy) >= CLAIM_PX) {
          g = null;                            // a vertical gesture: leave it to the page
        }
        return;
      }
      e.preventDefault();
      observer.setOffsetHours(g.off + (e.clientX - g.x) * DRAG_HOURS_PER_PX);
    }, on);
    const end = (e) => {
      if (!g || e.pointerId !== g.id) return;
      if (g.claimed) announceSoon();
      g = null;
      if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    el.addEventListener('pointerup', end, on);
    el.addEventListener('pointercancel', end, on);
  }
  document.querySelectorAll('.sky-drag').forEach(bindDrag);
  bindDrag($('sky-fallback'));

  sync('init');

  return {
    refresh() { refreshStars(); },
    setStarSource(fn) {
      starSource = typeof fn === 'function' ? fn : null;
      if (panel && panel.open) refreshStars();
    },
    destroy() {
      destroyed = true;
      ac.abort();
      offObserver();
      clearTimeout(annTimer);
      cancelAnimationFrame(annRaf);
      created.forEach((el) => el.remove());
    },
  };
}
