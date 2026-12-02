// The day / night toggle (spec 1.2 "Day / night tokens", 4 #5 "Night falls").
//
// One click on #theme-toggle, in one frame:
//   1. sets <html data-theme="light|dark">: the @property colour tokens in tokens.css transition over 1.2 s on
//      cubic-bezier(.65, 0, .35, 1) (200 ms under reduced motion, also handled by the CSS); the paper tokens glide and
//      the text tokens flip at the midpoint (review art-10), so this module's clock, the --paper transition, is the
//      paper's;
//   2. starts the store.night tween 0 ↔ 1 with the same duration and curve, which the director copies into
//      FrameState.night and world/index.js into uNight;
//   3. stores the choice in localStorage['anduril-theme'] (try/catch) and updates aria-pressed.
// Until the visitor chooses, the page follows prefers-color-scheme live (the head script applied it at load).
//
// Keeping the 3D and the HTML in step: a browser holds a new CSS transition "pending" for a frame or two before it
// resolves its start time (Chrome: about 50 ms), so a tween started on the click would run ahead of the tokens. The
// night tween therefore follows the CSS transition's own clock when there is one (the --paper CSSTransition, found
// once per toggle through the Web Animations API): 0 while it is pending, then ease(currentTime / duration), which
// also mirrors the browser's shortened duration when a toggle reverses a running transition. Without such a transition
// (no @property support, tokens changed elsewhere) it runs on the frame ticker's clock (core/ticker.js) for the same
// duration. The tick is a prioritised ticker callback, so store.night is current before the main loop's director reads
// it; it removes itself from inside the tick when done, which the ticker allows without skipping the main loop.
//
// Signature (wired by main.js):
//   import { initTheme } from './ui/theme.js';
//   const theme = initTheme({ store });
//   theme.set('dark' | 'light', { animate?: boolean, persist?: boolean })   // programmatic change
//   theme.toggle();                                                           // as the button does
//   theme.theme                                                               // 'light' | 'dark'
//   theme.animating                                                           // true while store.night moves
//   theme.destroy();                                                          // removes listeners, stops the tween
//
// Options: { store, root = <html>, button = #theme-toggle, storageKey = STORAGE.theme }.
// Store fields written: theme ('light'|'dark'), night (0..1, tweened). Reads: reducedMotion (or the media query).

import { STORAGE } from '../config.js';
import { easeTheme } from '../core/tween.js';
import { ticker } from '../core/ticker.js';

const DURATION = 1.2;          // seconds, the token transition in tokens.css
const DURATION_REDUCED = 0.2;  // spec 5.4
const PAPER = { light: '#F4EFE4', dark: '#0E2B23' };
const CLOCK_PROPERTY = '--paper';   // the token whose CSS transition sets the clock

function readStored(key) {
  try {
    const v = window.localStorage.getItem(key);
    if (v === 'light' || v === 'day') return 'light';
    if (v === 'dark' || v === 'night') return 'dark';
  } catch (e) { /* storage blocked */ }
  return null;
}

function writeStored(key, value) {
  try { window.localStorage.setItem(key, value); } catch (e) { /* storage blocked */ }
}

/**
 * The running CSS transition of `prop` on `el`, or null. Element.getAnimations() flushes style, so this finds the
 * transition a data-theme change has just started (call it once per toggle, never per frame).
 * @param {Element} el @param {string} prop
 * @returns {Animation|null}
 */
function findTransition(el, prop) {
  if (typeof el.getAnimations !== 'function') return null;
  try {
    const list = el.getAnimations();
    for (let i = 0; i < list.length; i++) {
      const a = /** @type {any} */ (list[i]);
      if (a.transitionProperty === prop && a.effect && a.effect.target === el) return a;
    }
  } catch (e) { /* no Web Animations: fall back to the ticker clock */ }
  return null;
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   root?: HTMLElement,
 *   button?: HTMLElement | null,
 *   storageKey?: string,
 * }} opts
 * @returns {{ set: (theme: 'light'|'dark', o?: { animate?: boolean, persist?: boolean }) => void,
 *             toggle: () => void, readonly theme: 'light'|'dark', readonly animating: boolean, destroy: () => void }}
 */
export function initTheme({ store, root = document.documentElement, button = document.getElementById('theme-toggle'), storageKey = STORAGE.theme } = {}) {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'));
  const metaDefaults = metas.map((m) => m.getAttribute('content'));

  // The head script already applied the stored choice or the system preference.
  let theme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  let chosen = readStored(storageKey) !== null;   // the visitor has chosen; stop following the system
  const patch = { night: theme === 'dark' ? 1 : 0 };   // reused for every store write (no allocation per tick)
  let night = patch.night;

  // The running night tween (one at a time).
  let ticking = false;
  let from = night, to = night;
  let anim = null;          // the CSS transition whose clock we follow, or null
  let animDur = 0;          // its active duration, ms (read once it has started)
  let startT = -1;          // ticker clock start (s) when there is no CSS transition
  let fallbackDur = DURATION;

  const reduced = () => !!(store && store.get().reducedMotion) || mqReduce.matches;

  function write(v) {
    night = v;
    if (store) { patch.night = v; store.set(patch); }
  }

  function stop() {
    if (ticking) { ticker.remove(tick); ticking = false; }
    anim = null;
  }

  function tick(time) {
    let t;
    if (anim) {
      const state = anim.playState;
      if (state === 'idle') { anim = null; startT = time; t = 0; }       // cancelled under us: finish on the clock
      else if (anim.pending || anim.currentTime === null) t = 0;         // not started yet: hold the start value
      else {
        if (!animDur) {
          const d = anim.effect && anim.effect.getTiming ? +anim.effect.getTiming().duration : NaN;
          animDur = d > 0 ? d : fallbackDur * 1000;
        }
        t = state === 'finished' ? 1 : +anim.currentTime / animDur;
      }
    }
    if (!anim) {
      if (startT < 0) startT = time;
      t = (time - startT) / fallbackDur;
    }
    if (t >= 1) { write(to); stop(); return; }
    write(from + (to - from) * easeTheme(t < 0 ? 0 : t));
  }

  function startNight(target) {
    stop();
    from = night;
    to = target;
    if (from === to) { write(to); return; }
    fallbackDur = reduced() ? DURATION_REDUCED : DURATION;
    anim = findTransition(root, CLOCK_PROPERTY);
    animDur = 0;
    startT = -1;
    ticking = true;
    ticker.add(tick, false, true);   // prioritised: before the main loop's callback in the same tick
  }

  function reflect() {
    if (button) button.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    // Browser chrome follows an explicit choice; otherwise the media-specific metas stay as authored.
    metas.forEach((m, i) => m.setAttribute('content', chosen ? PAPER[theme] : metaDefaults[i]));
  }

  function set(next, { animate = true, persist = true } = {}) {
    next = next === 'dark' ? 'dark' : 'light';
    if (persist) { chosen = true; writeStored(storageKey, next); }
    const changed = next !== theme;
    theme = next;
    root.setAttribute('data-theme', theme);   // the CSS token transition starts with this frame's style recalc
    reflect();
    if (store) store.set({ theme });
    const target = theme === 'dark' ? 1 : 0;
    if (!changed) {
      // Same theme: a running tween already heads there (restarting it would jump); otherwise just make sure.
      if (!animate && ticking) { stop(); write(target); }
      else if (!ticking && night !== target) write(target);
      return;
    }
    if (!animate) { stop(); write(target); return; }
    startNight(target);
  }

  // Initial state: no tween, the page loads in its theme.
  if (store) store.set({ theme, night });
  reflect();

  if (button) {
    button.addEventListener('click', () => set(theme === 'dark' ? 'light' : 'dark'), on);
  }
  // Follow the system until the visitor chooses (no storage write).
  mqDark.addEventListener('change', (e) => {
    if (!chosen) set(e.matches ? 'dark' : 'light', { persist: false });
  }, on);
  // Another tab changed the stored theme.
  window.addEventListener('storage', (e) => {
    if (e.key !== storageKey) return;
    const v = readStored(storageKey);
    if (v) { chosen = true; set(v, { persist: false }); }
  }, on);

  return {
    set,
    toggle: () => set(theme === 'dark' ? 'light' : 'dark'),
    get theme() { return theme; },
    get animating() { return ticking; },
    destroy() {
      ac.abort();
      stop();
    },
  };
}
