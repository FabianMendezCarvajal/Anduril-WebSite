// The header and the sheet frame (spec 2.13 readout, 4 #1, 5.1, 7.7, 7.8).
//
// - #readout (aria-hidden): the bearing traverse, written from FrameState.readout ('SHEET 04 · 157.5° SSE') only when
//   the text changes. At Sheet 09 and Sheet 10 it gets .is-west (CSS turns it --gilt-text). The director builds the
//   readout from the camera rig, which is pure maths, so it ticks in the no-WebGL fallback too.
// - #frame-coords: 'Sheet 04 of 09 · 4.71° N, 74.07° W' (two decimals, spec 6.14; '(approx.)' when the place is
//   guessed from the time zone). Rewritten when the sheet or the observer's place changes.
// - #frame-clock: the sky's local time and sidereal time, '21:00 · LST 01:47' ('21:00 · +3 h · LST 04:47' while the
//   sky is turned). Rewritten on every observer change (including its 30 s tick).
// - The narrow-layout menu: #menu-toggle opens #site-menu (removes [hidden], aria-expanded="true"), moves focus to the
//   first sheet link and makes <main> and the footer inert so the overlay holds focus with the header. Escape, a link
//   click, focus leaving both, or the layout leaving narrow closes it (focus returns to the toggle on Escape).
//
// Signature (wired by main.js):
//   import { initHeader } from './ui/header.js';
//   const header = initHeader({ store, observer, onMenu });
//   each tick, after director.frame(): header.frame(f);     // f = FrameState; no allocation unless the text changes
//   header.closeMenu(); header.destroy();
//
// Options: { store, observer, onMenu?: (open: boolean) => void (main.js stops / starts Lenis), timeZone?: string }.
// Elements are found by id (#readout, #frame-coords, #frame-clock, #menu-toggle, #site-menu); a missing one is skipped.

const NARROW_QUERY = '(max-width: 767.98px), (max-width: 1199.98px) and (max-aspect-ratio: 999/1000), '
  + '(max-width: 1199.98px) and (max-height: 499.98px)';

/** '4.71° N, 74.07° W': two decimals, hemisphere letters. */
export function formatCoords(latDeg, lonDeg) {
  const la = `${Math.abs(latDeg).toFixed(2)}° ${latDeg < 0 ? 'S' : 'N'}`;
  const lo = `${Math.abs(lonDeg).toFixed(2)}° ${lonDeg < 0 ? 'W' : 'E'}`;
  return `${la}, ${lo}`;
}

/** '01:47' from radians of sidereal time. */
function formatLst(lstRad) {
  let m = Math.round((((lstRad / (2 * Math.PI)) * 24 * 60) % 1440 + 1440) % 1440);
  if (m === 1440) m = 0;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** '+3 h', '−2 h 30 min' (U+2212), '' at 0. */
export function formatOffset(h) {
  if (!h || Math.abs(h) < 1 / 120) return '';
  const sign = h < 0 ? '−' : '+';
  let a = Math.abs(h), hh = Math.floor(a), mm = Math.round((a - hh) * 60);
  if (mm === 60) { hh += 1; mm = 0; }
  if (hh === 0) return `${sign}${mm} min`;
  return mm ? `${sign}${hh} h ${mm} min` : `${sign}${hh} h`;
}

/**
 * @param {{
 *   store?: ReturnType<typeof import('../core/state.js').createStore>,
 *   observer?: ReturnType<typeof import('../astro/observer.js').createObserver>,
 *   onMenu?: (open: boolean) => void,
 *   timeZone?: string,
 * }} opts
 * @returns {{ frame: (f: import('../core/frame.js').FrameState) => void, closeMenu: () => void, destroy: () => void }}
 */
export function initHeader({ store, observer, onMenu, timeZone } = {}) {
  const $ = (id) => document.getElementById(id);
  const readout = $('readout');
  const coords = $('frame-coords');
  const clock = $('frame-clock');
  const toggle = $('menu-toggle');
  const menu = $('site-menu');
  const ac = new AbortController();
  const on = { signal: ac.signal };

  let lastReadout = readout ? readout.textContent : '';
  let lastSheet = '01';
  let west = false;

  // --- frame coordinates and clock ---------------------------------------------------------------------------
  let clockFmt;
  try {
    clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) });
  } catch (e) {
    clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }

  function writeCoords() {
    if (!coords) return;
    const n = +lastSheet;
    const head = n >= 10 ? 'Sheet 10 · Your survey begins' : `Sheet ${lastSheet} of 09`;
    let text = head;
    if (observer) {
      const sky = observer.get();
      text += ` · ${formatCoords(sky.latDeg, sky.lonDeg)}${sky.guessed ? ' (approx.)' : ''}`;
    }
    if (coords.textContent !== text) coords.textContent = text;
  }

  function writeClock() {
    if (!clock || !observer) return;
    const sky = observer.get();
    const off = formatOffset(sky.offsetHours);
    const text = `${clockFmt.format(sky.date).replace(/^24/, '00')}${off ? ` · ${off}` : ''} · LST ${formatLst(sky.lstRad)}`;
    if (clock.textContent !== text) clock.textContent = text;
  }

  let offObserver = null;
  if (observer) {
    offObserver = observer.onChange((sky, reason) => {
      writeClock();
      if (reason === 'place') writeCoords();
    });
  }
  writeCoords();
  writeClock();

  // --- menu overlay -----------------------------------------------------------------------------------------------
  const inertTargets = () => [document.getElementById('main'), document.querySelector('footer.site-footer')].filter(Boolean);
  let open = false;

  function setMenu(next, { restoreFocus = false } = {}) {
    if (!toggle || !menu || next === open) return;
    open = next;
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    for (const el of inertTargets()) el.inert = open;
    document.documentElement.classList.toggle('menu-open', open);
    document.documentElement.style.overflow = open ? 'hidden' : '';
    if (typeof onMenu === 'function') onMenu(open);
    if (open) {
      const first = menu.querySelector('a[href]');
      if (first) first.focus({ preventScroll: true });
    } else if (restoreFocus) {
      toggle.focus({ preventScroll: true });
    }
  }

  if (toggle && menu) {
    toggle.addEventListener('click', () => setMenu(!open), on);
    menu.addEventListener('click', (e) => {
      // Close first so the target is no longer inert when the browser (or Lenis) scrolls to it.
      if (e.target instanceof Element && e.target.closest('a[href]')) setMenu(false);
    }, on);
    document.addEventListener('keydown', (e) => {
      if (open && e.key === 'Escape') { e.preventDefault(); setMenu(false, { restoreFocus: true }); }
    }, on);
    document.addEventListener('focusin', (e) => {
      if (!open) return;
      const t = e.target;
      if (t instanceof Node && !menu.contains(t) && !(toggle.closest('header') || toggle).contains(t)) setMenu(false);
    }, on);
    const mq = window.matchMedia(NARROW_QUERY);
    mq.addEventListener('change', () => { if (!mq.matches) setMenu(false); }, on);
  }

  return {
    /**
     * Write the readout and the sheet-dependent frame text. Cheap when nothing changed (two string compares).
     * @param {import('../core/frame.js').FrameState} f
     */
    frame(f) {
      if (!f) return;
      if (readout && f.readout && f.readout !== lastReadout) {
        lastReadout = f.readout;
        readout.textContent = f.readout;
      }
      if (f.sheet && f.sheet !== lastSheet) {
        lastSheet = f.sheet;
        const w = +f.sheet >= 9;
        if (w !== west) { west = w; if (readout) readout.classList.toggle('is-west', w); }
        writeCoords();
      }
    },
    closeMenu: () => setMenu(false),
    destroy() {
      setMenu(false);
      ac.abort();
      if (offObserver) offObserver();
    },
  };
}
