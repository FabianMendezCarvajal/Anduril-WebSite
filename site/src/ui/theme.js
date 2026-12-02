// The day / night toggle (spec 1.2 "Day / night tokens", 4 #5 "Night falls").
//
// One click on #theme-toggle, in one frame:
//   1. sets <html data-theme="light|dark">: the @property colour tokens in tokens.css transition over 1.2 s on
//      cubic-bezier(.65, 0, .35, 1) (200 ms under reduced motion, also handled by the CSS);
//   2. starts the store.night tween 0 ↔ 1 with the same duration and curve (gsap), which the director copies into
//      FrameState.night and world/index.js into uNight;
//   3. stores the choice in localStorage['anduril-theme'] (try/catch) and updates aria-pressed.
// Until the visitor chooses, the page follows prefers-color-scheme live (the head script applied it at load).
//
// Signature (wired by main.js):
//   import { initTheme } from './ui/theme.js';
//   const theme = initTheme({ store });
//   theme.set('dark' | 'light', { animate?: boolean, persist?: boolean })   // programmatic change
//   theme.toggle();                                                           // as the button does
//   theme.theme                                                               // 'light' | 'dark'
//   theme.destroy();                                                          // removes listeners, kills the tween
//
// Options: { store, root = <html>, button = #theme-toggle, storageKey = STORAGE.theme }.
// Store fields written: theme ('light'|'dark'), night (0..1, tweened). Reads: reducedMotion (or the media query).

import { gsap } from 'gsap';
import { STORAGE } from '../config.js';
import { easeTheme } from '../core/tween.js';

const DURATION = 1.2;          // seconds, the token transition in tokens.css
const DURATION_REDUCED = 0.2;  // spec 5.4
const PAPER = { light: '#F4EFE4', dark: '#0E2B23' };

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
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   root?: HTMLElement,
 *   button?: HTMLElement | null,
 *   storageKey?: string,
 * }} opts
 * @returns {{ set: (theme: 'light'|'dark', o?: { animate?: boolean, persist?: boolean }) => void,
 *             toggle: () => void, readonly theme: 'light'|'dark', destroy: () => void }}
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
  const proxy = { v: theme === 'dark' ? 1 : 0 };
  const patch = { night: proxy.v };   // reused by the tween's onUpdate (no allocation per tick)
  let tw = null;

  const reduced = () => !!(store && store.get().reducedMotion) || mqReduce.matches;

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
    root.setAttribute('data-theme', theme);   // the CSS token transition starts on this frame's style recalc
    reflect();
    if (store) store.set({ theme });
    if (!changed && !tw) return;

    const target = theme === 'dark' ? 1 : 0;
    if (tw) { tw.kill(); tw = null; }
    if (!animate) {
      proxy.v = target;
      if (store) store.set({ night: target });
      return;
    }
    tw = gsap.to(proxy, {
      v: target,
      duration: reduced() ? DURATION_REDUCED : DURATION,
      ease: easeTheme,
      overwrite: true,
      onUpdate: () => { if (store) { patch.night = proxy.v; store.set(patch); } },
      onComplete: () => { tw = null; if (store) store.set({ night: target }); },
    });
  }

  // Initial state: no tween, the page loads in its theme.
  if (store) store.set({ theme, night: proxy.v });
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
    destroy() {
      ac.abort();
      if (tw) { tw.kill(); tw = null; }
    },
  };
}
