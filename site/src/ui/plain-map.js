// The "Plain map" switch (spec 3.14 band 3, 4 #14, 5.5).
//
// <button id="plain-map" aria-pressed="false">Plain map: turn off the 3D sky</button> in the footer.
// - On: adds html.plain-map (fallback.css hides the canvas, labels and drag surfaces and shows the 2D figures; the
//   fallback planisphere starts drawing by itself, see ui/fallback-sky.js), removes html.world-ready, stores '1' in
//   localStorage['anduril-plain-map'] (try/catch) and calls onDisable() so main.js disposes the world.
// - Off: removes the class and the stored flag (and a ?plain parameter from the address bar, which would otherwise turn
//   it back on at the next load) and calls onEnable() so main.js recreates the world (main.js adds world-ready again
//   after its first frame).
// The head script already applied the stored flag or ?plain before first paint; this module only reflects it in
// aria-pressed and store.plainMap. Focus stays on the switch.
//
// Signature (wired by main.js):
//   import { initPlainMap } from './ui/plain-map.js';
//   const plain = initPlainMap({ store, onDisable: () => disposeWorld(), onEnable: () => bootWorld() });
//   plain.set(true | false);  plain.on;  plain.destroy();
//
// Options: { store, onDisable?: () => void, onEnable?: () => void, button = #plain-map, storageKey = STORAGE.plainMap }.

import { STORAGE } from '../config.js';

/**
 * @param {{
 *   store?: ReturnType<typeof import('../core/state.js').createStore>,
 *   onDisable?: () => void,
 *   onEnable?: () => void,
 *   button?: HTMLElement | null,
 *   storageKey?: string,
 * }} opts
 * @returns {{ set: (on: boolean) => void, readonly on: boolean, destroy: () => void }}
 */
export function initPlainMap({ store, onDisable, onEnable, button = document.getElementById('plain-map'), storageKey = STORAGE.plainMap } = {}) {
  const html = document.documentElement;
  const ac = new AbortController();
  let plain = html.classList.contains('plain-map');

  function reflect() {
    if (button) button.setAttribute('aria-pressed', plain ? 'true' : 'false');
    if (store) store.set({ plainMap: plain });
  }

  function set(next) {
    next = !!next;
    if (next === plain) return;
    plain = next;
    html.classList.toggle('plain-map', plain);
    try {
      if (plain) window.localStorage.setItem(storageKey, '1');
      else window.localStorage.removeItem(storageKey);
    } catch (e) { /* storage blocked: the choice lasts for this page only */ }
    if (!plain) {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has('plain')) {
          url.searchParams.delete('plain');
          history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        }
      } catch (e) { /* ignore */ }
    }
    reflect();
    if (plain) {
      html.classList.remove('world-ready');
      if (typeof onDisable === 'function') onDisable();
    } else if (typeof onEnable === 'function') {
      onEnable();
    }
  }

  if (button) button.addEventListener('click', () => set(!plain), { signal: ac.signal });
  reflect();

  return {
    set,
    get on() { return plain; },
    destroy() { ac.abort(); },
  };
}
