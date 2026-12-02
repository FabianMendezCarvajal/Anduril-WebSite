// The hero's "Celestial sheet · Controls" panel and the sky drag (spec 3.3, 4 #2-#4, 6.3, 6.8, 6.14).
//
// details#sky-panel holds:
// - p#sky-caption: observer.caption(), rewritten on every observer change (time, place, and the 30 s tick).
// - input#sky-time (native range, -168..168 h, step 1): input → observer.setOffsetHours(); arrows ±1 h natively,
//   PageUp / PageDown ±24 h (handled here), Home / End natively. aria-valuetext = the caption, except that the 30 s
//   tick leaves it alone while the slider has focus (a focused slider re-announces on every change, and the minute
//   rolling over is not the visitor's doing); leaving the slider refreshes it (review a11y-10).
// - #sky-back / #sky-fwd (±1 h), #sky-now; output#sky-offset ('Now', '+3 h', '−2 h 30 min'), aria-live="off" in
//   index.html: the slider's own value text speaks, so the output would only announce a second time.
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
// x-dominant after 8 px (touch-action: pan-y keeps vertical scrolling native), so a tap never turns the sky (a tap
// near a named star shows its tag: ui/star-tags.js). Nothing here calls preventDefault on pointerdown.
// The live time on the sky (spec 4 #2): every turn by the visitor (a claimed drag move, the slider, PageUp / PageDown,
// ±1 h, Now; never the 30 s tick or a change of place) edits store.skyTurn in place and touches it: seq + 1, text
// '+3 H · 05:00 · SUN −12°' (formatOffset, or NOW; observer.localTime(), the local time the caption gives; the Sun's
// altitude in whole degrees, true minus) and x, the pointer's viewport x during a drag, else -1; holding is true from a
// drag's first turn until its pointer is released (edited in place, no touch: the director reads it every frame). The
// director turns it into one projected, aria-hidden label near the horizon that stays while the drag is held and fades
// out 1.2 s after the last turn or the release (core/director.js). The caption and #sky-announce stay the accessible
// readout.
// Escape inside the open panel closes it and returns focus to its summary.
// The drag hint (p.sky-hint, "Drag the sky · turn the hours", review art-11): the first time the visitor turns the sky
// (a claimed drag, the slider, ±1 h or Now) this module adds html.sky-hint-used, which fades the hint out, and stores
// sessionStorage[STORAGE.skyHint] = '1' (try/catch); the head script in index.html sets the class before first paint
// on later loads in the session. CSS also hides it while the panel is open and in every fallback.
//
// The open panel and the sky behind it (review int-02, int-04, a11y-03):
// - details#sky-more ("Place and stars": the place form, "Use my location" and the star list) is kept open on wide and
//   medium, where CSS hides its summary; in the narrow layout it starts folded, so the bottom sheet stays compact.
// - store.skyPanelOpen mirrors the panel. On wide, store.skyPanelSx is the centre of the free band between the hero
//   copy and the open card, as a fraction of the width (measured on toggle and resize, never per frame): the director
//   moves the hero's look direction there, so the eastern horizon is not hidden behind the card. On a bottom sheet,
//   store.skyPanelTop is the sheet's top edge (viewport CSS px): the director lowers the horizon to just above it.
//   Both are 0 when they do not apply (medium, the 2D fallback). store.skyPanelLeft is the open card's left edge
//   (viewport CSS px; wide and medium, 0 for a sheet or a closed panel): the live time label of the slider and the
//   buttons hangs just left of it.
// - A bottom sheet (the open panel is position: fixed) sets html.sky-open: the hero copy fades and gives up its calm
//   rect (core/scroll.js; onLayoutChange re-measures), and the whole hero above the sheet turns the sky. The sheet
//   closes when the page scrolls more than 0.3 · innerHeight from where it opened, when keyboard focus leaves it for
//   an element outside (WCAG 2.4.11: it would hide the focused control), and on a tap outside it (a tap on the sky, or a
//   press anywhere but the panel, the sky and the header). When it closes with focus inside, focus returns to its
//   summary without scrolling. Page scroll is never locked.
// - As the hero scrolls out, the panel at its foot slides under the header: once its top is within TUCK_PX of the
//   header's foot (or of the readout tab below it on medium), the panel gets .is-tucked (an IntersectionObserver, the
//   line re-measured on resize) and CSS fades it out, so it never peeks out sliced below the header (review: station
//   01b at 1440 × 900). Opacity only: it stays in the tab order and the accessibility tree, and shows while it holds
//   keyboard focus (:focus-visible; a summary or chip left focused by a click or a tap does not keep it up). The 2D
//   fallbacks tuck it too where it stays at the hero's foot (wide); where fallback.css puts it in the page flow (medium
//   and narrow) it scrolls under the header like the copy and CSS ignores the class.
//
// Signature (wired by main.js):
//   import { initSkyControls, computeNamedStars } from './ui/sky-controls.js';
//   const sky = initSkyControls({ store, observer, getVisibleStars, onLayoutChange: scroll.remeasure });
//   sky.setStarSource(fn);   // swap the star source (e.g. world.projectNamedStars once the world exists)
//   sky.refresh();           // re-read the star source now (e.g. once the catalogue has loaded)
//   sky.destroy();
//
// getVisibleStars() may return null / [] until the catalogue is loaded. Without the world, main.js can build it from the
// lazily imported catalogue: const cat = catalog(), names = matchStarNames(cat), buf = [];
//   getVisibleStars = () => computeNamedStars(observer.get(), cat, names, buf);

import { STUDIO, STORAGE } from '../config.js';
import { formatStarDetail } from './star-tags.js';
import { formatOffset } from './header.js';

const MIN_ALT = (5 * Math.PI) / 180;   // spec 4 #4: altitude > 5°
const R2D = 180 / Math.PI;
const MAX_STARS = 8;
const DRAG_HOURS_PER_PX = 2 / 60;     // 1 px = 2 min
const CLAIM_PX = 8;
const ANNOUNCE_MS = 450;
const SHEET_CLOSE_VH = 0.3;           // a bottom sheet closes after the page scrolled this much (× innerHeight)
const TUCK_PX = 8;                    // the panel tucks away once its top is this close to the header's foot
/** The bottom-sheet layout (components.css, the narrow media query). */
const SHEET_MQ = '(max-width: 767.98px), (max-width: 1199.98px) and (max-aspect-ratio: 999/1000), '
  + '(max-width: 1199.98px) and (max-height: 499.98px)';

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
 *   onLayoutChange?: () => void,
 * }} opts
 *   onLayoutChange: called when html.sky-open changes (main.js: scroll.remeasure, for the hero copy's calm rect).
 * @returns {{ refresh: () => void, setStarSource: (fn: Function | null) => void, destroy: () => void }}
 */
export function initSkyControls({ store, observer, getVisibleStars = null, studio = STUDIO, onLayoutChange = null } = {}) {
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
      if (!(reason === 'tick' && document.activeElement === time)) time.setAttribute('aria-valuetext', cap);
    }
    if (offset) {
      const o = formatOffset(sky.offsetHours) || 'Now';
      if (offset.textContent !== o) offset.textContent = o;
    }
    if (reason !== 'time' && reason !== 'tick') fillPlace();
    if (panel && panel.open) refreshStars();
  }

  const offObserver = observer.onChange((sky, reason) => sync(reason));

  // --- the live time on the sky (spec 4 #2) ---------------------------------------------------------------------------
  /**
   * The visitor turned the sky: store.skyTurn (edited in place) gets the label text, the pointer's x (-1: none) and
   * whether a drag holds it.
   */
  function turned(x, holding = false) {
    const t = store ? store.get().skyTurn : null;
    if (!t) return;
    const sky = observer.get(), alt = Math.round(sky.sun.alt * R2D);
    t.text = `${(formatOffset(sky.offsetHours) || 'Now').toUpperCase()} · ${observer.localTime()} · SUN ${alt < 0 ? '−' : ''}${Math.abs(alt)}°`;
    t.x = x;
    t.holding = holding;
    t.seq++;
    store.touch('skyTurn');
  }
  /** The drag that turned the sky was released: the label's hold starts now (no touch; the director polls it). */
  function released() {
    const t = store ? store.get().skyTurn : null;
    if (t) t.holding = false;
  }

  // --- the drag hint: gone after the first turn of the sky in this session ----------------------------------------------
  const html = document.documentElement;
  function hintUsed() {
    if (html.classList.contains('sky-hint-used')) return;
    html.classList.add('sky-hint-used');
    try { window.sessionStorage.setItem(STORAGE.skyHint, '1'); } catch (e) { /* storage blocked: it shows again next load */ }
  }

  if (time) {
    time.addEventListener('input', () => { hintUsed(); observer.setOffsetHours(+time.value); turned(-1); }, on);
    // Ticks skipped the value text while focused: bring it up to date once focus leaves (nobody hears it then).
    time.addEventListener('blur', () => time.setAttribute('aria-valuetext', observer.caption()), on);
    time.addEventListener('keydown', (e) => {
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return;
      e.preventDefault();
      hintUsed();
      observer.setOffsetHours(Math.round(observer.get().offsetHours) + (e.key === 'PageUp' ? 24 : -24));
      turned(-1);
    }, on);
  }
  if (back) back.addEventListener('click', () => { hintUsed(); observer.stepHours(-1); turned(-1); announceSoon(); }, on);
  if (fwd) fwd.addEventListener('click', () => { hintUsed(); observer.stepHours(1); turned(-1); announceSoon(); }, on);
  if (nowBtn) nowBtn.addEventListener('click', () => { hintUsed(); observer.now(); turned(-1); announceSoon(); }, on);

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

  // --- the open panel: the sky behind it, the bottom sheet ---------------------------------------------------------------
  const summary = panel ? panel.querySelector(':scope > summary') : null;
  const body = panel ? panel.querySelector('.sky-panel-body') : null;
  const more = /** @type {HTMLDetailsElement|null} */ ($('sky-more'));
  const heroCopy = document.querySelector('.hero-copy');
  const sheetMq = window.matchMedia(SHEET_MQ);
  let sheet = false;          // the open panel is a fixed bottom sheet
  let openY = 0;              // scrollY when the sheet opened
  let lastPointer = -1e9;     // time of the last press while a sheet is open (focus moves by pointer are not keyboard)
  let measureRaf = 0;

  /** Place and stars: open wherever the panel is a card; folded by default in the narrow layout. */
  function syncMore() { if (more) more.open = !sheetMq.matches; }
  syncMore();

  /** Close the panel from code; focus inside it returns to the summary, without scrolling. */
  function closePanel() {
    if (!panel || !panel.open) return;
    const hadFocus = panel.contains(document.activeElement) && document.activeElement !== summary;
    panel.open = false;
    if (hadFocus && summary) summary.focus({ preventScroll: true });
  }

  function onScroll() {
    if (!sheet) return;
    // Typing a latitude or longitude: a mobile browser may scroll the page to keep the field above the keyboard.
    const a = document.activeElement;
    if (a instanceof HTMLInputElement && a.type === 'number' && panel.contains(a)) { openY = window.scrollY; return; }
    if (Math.abs(window.scrollY - openY) > SHEET_CLOSE_VH * window.innerHeight) closePanel();
  }
  /** A press outside a bottom sheet closes it, except on the sky (a tap there closes it in bindDrag, a drag turns
   *  the sky) and on the header (the theme toggle may be wanted with the sheet open). */
  function onOutsidePointer(e) {
    lastPointer = performance.now();
    const t = e.target;
    if (!sheet || !(t instanceof Element) || panel.contains(t) || t.closest('.sky-drag, .site-header')) return;
    closePanel();
  }

  /** Measure the open panel once (toggle, resize, the nested section) and publish what the director needs. */
  function measureOpen() {
    measureRaf = 0;
    if (!panel || !store) return;
    const open = panel.open;
    const wasSheet = sheet;
    sheet = open && getComputedStyle(panel).position === 'fixed';
    let sx = 0, top = 0, left = 0;
    if (open && sheet) top = panel.getBoundingClientRect().top;
    else if (open && body) {
      const cardLeft = body.getBoundingClientRect().left;
      left = Math.max(0, Math.min(cardLeft, panel.getBoundingClientRect().left));
      if (store.get().layout === 'wide' && heroCopy) {
        const copyRight = heroCopy.getBoundingClientRect().right;
        if (cardLeft > copyRight) sx = (copyRight + cardLeft) / 2 / window.innerWidth;
      }
    }
    const st = store.get();
    if (st.skyPanelOpen !== open || st.skyPanelSx !== sx || st.skyPanelTop !== top || st.skyPanelLeft !== left) {
      store.set({ skyPanelOpen: open, skyPanelSx: sx, skyPanelTop: top, skyPanelLeft: left });
    }
    if (sheet !== wasSheet) {
      if (sheet) {
        openY = window.scrollY;
        window.addEventListener('scroll', onScroll, { passive: true, signal: ac.signal });
        document.addEventListener('pointerdown', onOutsidePointer, { capture: true, passive: true, signal: ac.signal });
      } else {
        window.removeEventListener('scroll', onScroll);
        document.removeEventListener('pointerdown', onOutsidePointer, { capture: true });
      }
    }
    if (html.classList.contains('sky-open') !== sheet) {
      html.classList.toggle('sky-open', sheet);
      if (typeof onLayoutChange === 'function') onLayoutChange();
    }
  }
  function measureSoon() { if (!measureRaf) measureRaf = requestAnimationFrame(measureOpen); }

  if (panel) {
    panel.addEventListener('toggle', (e) => {
      if (e.target === more) { measureSoon(); return; }   // the nested section (toggle reaches here in capture)
      if (e.target !== panel) return;
      if (panel.open) refreshStars();
      else {
        if (store && starsUl && starsUl.querySelector(`button[data-star="${store.get().starFocus}"]`)) setStarFocus(-1);
        const a = document.activeElement;
        if (a && a !== summary && panel.contains(a) && summary) summary.focus({ preventScroll: true });
      }
      measureOpen();
    }, { capture: true, signal: ac.signal });
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !panel.open) return;
      e.preventDefault();
      panel.open = false;
      if (summary) summary.focus();
    }, on);
    // Keyboard focus leaving a bottom sheet closes it, so it never hides the focused control (a11y-03). Only for a
    // real destination outside: a null relatedTarget (a click on blank space, the star list being rebuilt) keeps it,
    // and so does a focus move made by a press (the outside-press rule decides those: the header keeps it open).
    panel.addEventListener('focusout', (e) => {
      const t = e.relatedTarget;
      if (!panel.open || !sheet || !(t instanceof Element) || panel.contains(t)) return;
      if (performance.now() - lastPointer < 500) return;
      panel.open = false;
    }, on);
    window.addEventListener('resize', () => { if (panel.open) measureSoon(); }, { passive: true, signal: ac.signal });
    sheetMq.addEventListener('change', () => { syncMore(); if (panel.open) measureSoon(); }, on);
  }
  // The layout mode (core/scroll.js re-measures after a resize) decides whether the wide look shift applies.
  const offLayout = store && panel ? store.subscribe((st, changed) => {
    if (changed.indexOf('layout') >= 0 && panel.open) measureSoon();
  }) : null;

  // --- the panel tucks away as the hero leaves ----------------------------------------------------------------------------
  // The panel sits at the hero's foot, so as the hero scrolls out it slides under the header (at 1440 × 900 its lower
  // half peeked out below the header at station 01b). An IntersectionObserver whose root stops TUCK_PX below the
  // header's foot (or below the readout tab that hangs from it on medium) marks it .is-tucked while its top is above
  // that line, and CSS fades it out; it returns once it is whole below the line. The line is re-measured on resize.
  let tuckIo = null, tuckLine = -1, tuckRaf = 0;
  function measureTuck() {
    tuckRaf = 0;
    if (!panel || destroyed || typeof IntersectionObserver !== 'function') return;
    const header = document.querySelector('.site-header'), readout = $('readout');
    let line = header ? header.getBoundingClientRect().bottom : 0;
    if (readout && readout.offsetParent) line = Math.max(line, readout.getBoundingClientRect().bottom);
    line = Math.round(line) + TUCK_PX;
    if (tuckIo && line === tuckLine) return;
    tuckLine = line;
    if (tuckIo) tuckIo.disconnect();
    tuckIo = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const under = e.intersectionRatio < 1 && !!e.rootBounds && e.boundingClientRect.top < e.rootBounds.top;
        panel.classList.toggle('is-tucked', under);
      }
    }, { rootMargin: `-${line}px 0px 0px 0px`, threshold: [0, 1] });
    tuckIo.observe(panel);
  }
  if (panel) {
    measureTuck();
    window.addEventListener('resize', () => { if (!tuckRaf) tuckRaf = requestAnimationFrame(measureTuck); }, { passive: true, signal: ac.signal });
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
          hintUsed();
          try { el.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
        } else if (Math.abs(dy) >= CLAIM_PX) {
          g = null;                            // a vertical gesture: leave it to the page
        }
        return;
      }
      e.preventDefault();
      observer.setOffsetHours(g.off + (e.clientX - g.x) * DRAG_HOURS_PER_PX);
      turned(e.clientX, true);
    }, on);
    const end = (e) => {
      if (!g || e.pointerId !== g.id) return;
      if (g.claimed) { announceSoon(); released(); }
      // A tap on the sky (no drag, no scroll) closes an open bottom sheet.
      const tap = !g.claimed && e.type === 'pointerup'
        && Math.abs(e.clientX - g.x) < CLAIM_PX && Math.abs(e.clientY - g.y) < CLAIM_PX;
      g = null;
      if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (tap && sheet) closePanel();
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
      released();
      offObserver();
      clearTimeout(annTimer);
      cancelAnimationFrame(annRaf);
      cancelAnimationFrame(measureRaf);
      cancelAnimationFrame(tuckRaf);
      if (tuckIo) tuckIo.disconnect();
      if (panel) panel.classList.remove('is-tucked');
      if (offLayout) offLayout();
      if (html.classList.contains('sky-open')) { html.classList.remove('sky-open'); if (typeof onLayoutChange === 'function') onLayoutChange(); }
      if (store && store.get().skyPanelOpen) store.set({ skyPanelOpen: false, skyPanelSx: 0, skyPanelTop: 0, skyPanelLeft: 0 });
      created.forEach((el) => el.remove());
    },
  };
}
