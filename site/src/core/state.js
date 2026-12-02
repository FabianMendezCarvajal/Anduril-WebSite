// A tiny store for UI state (spec 7.4). No three.js, no DOM. The director reads it every frame with get().
//
// Usage:
//   const store = createStore({ theme: 'dark' });
//   const off = store.subscribe((state, changed) => { if (changed.includes('theme')) … });
//   store.set({ symptom: 2 });            // shallow merge; subscribers run synchronously
//   store.get().survey.scores[0] = 55; store.touch('survey');   // in-place edit of a nested object, then notify
//
// Rules: set() replaces top-level values (nested objects are replaced, not merged). For hot paths that mutate a nested
// object in place (e.g. the rose angle every frame), mutate it and call touch(key). set() and touch() do not allocate.

import { SURVEY_EXAMPLE } from '../world/layout.js';

/**
 * @typedef {object} AppState
 * @property {'light'|'dark'} theme
 * @property {number} night            0 day .. 1 night (tweened value, written by ui/theme.js)
 * @property {boolean} reducedMotion   prefers-reduced-motion: reduce (followed live)
 * @property {boolean} contrastMore    prefers-contrast: more
 * @property {'wide'|'medium'|'narrow'} layout
 * @property {boolean} introDone       the first-load intro finished or was skipped
 * @property {number} symptom          0 none, 1..3 the active 02 symptom
 * @property {number} hoverService     -1 or 0..5 (hovered or focused 03 row)
 * @property {number} openService      -1 or 0..5 (most recently opened 03 row)
 * @property {number} route            0..5 the selected 04 route tab (SERVICES order)
 * @property {{ mode: 'example'|'own', scores: number[], focus: number }} survey   07; focus -1..4
 * @property {{ dragging: boolean, angle: number, velocity: number }} rose        08; radians, 0 = west point due west
 * @property {{ valid: boolean[], done: boolean, symbol: number }} contact        09; valid[5] per field; symbol 0..6
 * @property {number} starFocus        -1 or the catalogue index of the hovered / focused named star
 * @property {boolean} skyPanelOpen    the hero's sky panel is open (ui/sky-controls.js)
 * @property {number} skyPanelSx       wide: the look-point fraction beside the open card, else 0 (core/director.js)
 * @property {number} skyPanelTop      narrow: the open bottom sheet's top edge in viewport CSS px, else 0
 * @property {number} skyPanelLeft     wide and medium: the open card's left edge in viewport CSS px, else 0
 * @property {{ seq: number, text: string, x: number, holding: boolean }} skyTurn   the visitor turned the sky
 *           (ui/sky-controls.js, edited in place + touch): seq counts the turns, text is the live time label
 *           ('+3 H · 05:00 · SUN −12°'), x the pointer's viewport x during a drag, or -1 for the slider and the buttons;
 *           holding is true while a drag that turned it is held (cleared in place on release; core/director.js)
 * @property {boolean} plainMap        the 3D sky is turned off
 */

/** A fresh default state (new nested objects every call). */
export function defaultState() {
  return {
    theme: 'light',
    night: 0,
    reducedMotion: false,
    contrastMore: false,
    layout: 'wide',
    introDone: false,
    symptom: 0,
    hoverService: -1,
    openService: -1,
    route: 0,
    survey: { mode: 'example', scores: SURVEY_EXAMPLE.slice(), focus: -1 },
    rose: { dragging: false, angle: 0, velocity: 0 },
    contact: { valid: [false, false, false, false, false], done: false, symbol: 0 },
    starFocus: -1,
    skyPanelOpen: false,
    skyPanelSx: 0,
    skyPanelTop: 0,
    skyPanelLeft: 0,
    skyTurn: { seq: 0, text: '', x: -1, holding: false },
    plainMap: false,
  };
}

/**
 * Create a store.
 * @param {Partial<AppState>} [initial] values merged over defaultState()
 * @returns {{
 *   get: () => AppState,
 *   set: (patch: Partial<AppState>) => boolean,
 *   touch: (key: string) => void,
 *   subscribe: (fn: (state: AppState, changed: ReadonlyArray<string>) => void) => () => void,
 * }}
 *   get() returns the live state object (never replace it; change it only through set/touch).
 *   set() returns true when anything changed. Subscribers run synchronously; `changed` is a reused array that is
 *   valid only during the call. A set() inside a subscriber is applied at once and notified in a following pass.
 */
export function createStore(initial = {}) {
  const state = Object.assign(defaultState(), initial);
  const subs = [];
  let pending = [];   // keys changed since the last notification
  let current = [];   // keys being notified (handed to subscribers)
  let notifying = false;

  function mark(key) {
    if (pending.indexOf(key) < 0) pending.push(key);
  }

  function notify() {
    if (notifying || !pending.length) return;
    notifying = true;
    try {
      while (pending.length) {
        const t = current; current = pending; pending = t; pending.length = 0;
        for (let i = 0; i < subs.length; i++) subs[i](state, current);
      }
    } finally {
      current.length = 0;
      notifying = false;
    }
  }

  return {
    get: () => state,
    set(patch) {
      let any = false;
      for (const key in patch) {
        if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
        const v = patch[key];
        if (Object.is(state[key], v)) continue;
        state[key] = v;
        mark(key);
        any = true;
      }
      if (any) notify();
      return any;
    },
    touch(key) {
      mark(key);
      notify();
    },
    subscribe(fn) {
      subs.push(fn);
      return () => {
        const i = subs.indexOf(fn);
        if (i >= 0) subs.splice(i, 1);
      };
    },
  };
}
