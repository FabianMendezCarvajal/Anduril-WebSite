// 04 The method: the route tabs, the bearing ledger, the leg cards and "Start this route" (spec 3.8, 4 #9, 6.4).
//
// Tabs (ARIA tabs pattern, automatic activation, roving tabindex): #route-tabs [role=tab] (#tab-<id>) control the
// panels #route-<id> ([role=tabpanel], hidden when inactive). Click, Left / Right (wrapping), Home / End select and
// focus a tab. The selected route is store.route (0..5, SERVICES order): this module writes it on a tab change and
// follows it when someone else writes it (ui/routes.js "See the route"). A user tab change rewrites the hash to
// #route-<id> with history.replaceState (no history entry, no jump). At load, #route-<id> or #leg-<id>-<n> in the URL
// selects that route and scrolls to the target; later hash changes (Back / Forward, native anchors) do the same.
//
// Bearing ledger: a.bearing-link[data-bearing="0..4"] point at #leg-<route>-<n> of the selected route (rewritten on
// every tab change). With a scrollTo callback (Lenis) a click scrolls there smoothly and focus moves to the leg card
// (tabindex -1, core/scroll.js focusTarget: no focus scroll), so the next Tab continues from the card (review
// int-01); without one the native anchor works. Hovering a leg card, keyboard focus inside it, or keyboard focus on its
// bearing link sets store.legFocus (-1..4; a store field this module adds, -1 at init): the director highlights that
// waypoint (the active ring) without touching the scroll-driven signing. Focus that arrives by pointer (no
// :focus-visible) does not count, so a clicked ledger link never pins a waypoint while the wheel scrolls on.
// The pointer on waypoint k in the 3D figure (point(k), from ui/figure-pointer.js, spec 4 #15) sets legFocus exactly as
// hovering leg card k does, and marks that card of the visible route .leg.is-pointed (a class, never focus);
// point(-1) clears it as leaving the card does. activate(k) (a click or tap on waypoint k) scrolls leg card k into view
// through scrollTo when it is not wholly on screen (core/scroll.js inView) and focuses it (focusTarget); the tab and
// the hash are left as they are.
//
// "Start this route" ([data-start-route="<id>"]) presets the 09 select #f-focus (and fires its change event, so
// ui/contact.js inks the focus leg), then, through scrollTo when given, scrolls to the form (#survey-form) so the preset
// select is in view, and focuses the select without a second scroll (review int-08, int-01; a touch tap focuses the
// form instead, so no picker opens). A modified click, or no scrollTo, follows the link's own #contact href natively.
//
// Leg states come from the director: frame(f) applies f.method.active (.leg.is-active) and f.method.signed[k] > 0.5
// (.leg.is-signed: the filled waypoint and the gilt tick on the Waypoint row) to the visible route's five legs,
// touching the DOM only when they change.
//
// Signature (wired by main.js):
//   import { initMethod } from './ui/method.js';
//   const method = initMethod({ store, scrollTo: scroll.scrollTo, onLayoutChange: scroll.remeasure });
//   each tick: method.frame(f);
//   method.select('crm' | 1, { focus?: boolean, hash?: boolean });   method.destroy();
//   method.point(k);   method.activate(k);   // from ui/figure-pointer.js (k = leg 0..4; point(-1) clears)
//
// Store fields written: route (0..5), legFocus (-1..4). Read: route, reducedMotion.

import { SERVICES } from '../world/layout.js';
import { focusTarget, inView } from '../core/scroll.js';

const reducedMq = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Parse '#route-crm' or '#leg-crm-3' → { route: 1, leg: 2 } (leg -1 for a route hash), or null. */
export function parseMethodHash(hash) {
  const m = /^#(?:route-([a-z]+)|leg-([a-z]+)-([1-5]))$/.exec(hash || '');
  if (!m) return null;
  const route = SERVICES.indexOf(m[1] || m[2]);
  if (route < 0) return null;
  return { route, leg: m[3] ? +m[3] - 1 : -1 };
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   scrollTo?: (target: Element, opts: { immediate: boolean }) => void,
 *   onLayoutChange?: () => void,
 *   root?: ParentNode,
 * }} opts
 * @returns {{
 *   select: (route: string | number, opts?: { focus?: boolean, hash?: boolean }) => void,
 *   frame: (f: import('../core/frame.js').FrameState) => void,
 *   readonly route: number,
 *   point: (k: number) => void,
 *   activate: (k: number) => void,
 *   destroy: () => void,
 * }}
 */
export function initMethod({ store, scrollTo, onLayoutChange, root = document } = {}) {
  const tablist = root.querySelector('#route-tabs');
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  if (!tabs.length) return { select() {}, frame() {}, get route() { return 0; }, point() {}, activate() {}, destroy() {} };
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const reduced = () => !!(store && store.get().reducedMotion) || reducedMq();

  // Tabs in SERVICES order (the markup order, checked by id).
  const routeOf = tabs.map((t) => SERVICES.indexOf((t.id || '').replace(/^tab-/, '')));
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
  const legs = panels.map((p) => (p ? Array.from(p.querySelectorAll('.leg[data-leg]')) : []));
  const bearingLinks = Array.from(root.querySelectorAll('a.bearing-link[data-bearing]'));
  const focusSelect = document.getElementById('f-focus');

  let current = Math.max(0, tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true'));
  let lastActive = -2, lastBits = -1;   // leg classes applied to the current panel
  let pointed = -1;                      // the waypoint the pointer is on in the 3D figure (point())

  function scrollToTarget(el, immediate = reduced()) {
    if (!el) return;
    if (typeof scrollTo === 'function') scrollTo(el, { immediate });
    else el.scrollIntoView({ behavior: immediate ? 'auto' : 'smooth', block: 'start' });
  }

  function clearLegs(i) {
    for (const leg of legs[i] || []) leg.classList.remove('is-active', 'is-signed', 'is-pointed');
  }
  function markPointed() {
    const list = legs[current] || [];
    for (let k = 0; k < list.length; k++) list[k].classList.toggle('is-pointed', k === pointed);
  }

  /** Select tab position i (the store's route index maps through routeOf). */
  function selectAt(i, { focus = false, hash = false } = {}) {
    if (i < 0 || i >= tabs.length) return;
    const changed = i !== current;
    if (changed) clearLegs(current);
    current = i;
    tabs.forEach((t, k) => {
      const sel = k === i;
      t.setAttribute('aria-selected', sel ? 'true' : 'false');
      t.tabIndex = sel ? 0 : -1;
      if (panels[k]) panels[k].hidden = !sel;
    });
    const id = SERVICES[routeOf[i]];
    bearingLinks.forEach((a) => a.setAttribute('href', `#leg-${id}-${(+a.dataset.bearing || 0) + 1}`));
    if (focus) tabs[i].focus();
    if (hash && location.hash !== `#route-${id}`) history.replaceState(history.state, '', `#route-${id}`);
    if (changed) {
      lastActive = -2; lastBits = -1;
      if (pointed >= 0) markPointed();
      if (typeof onLayoutChange === 'function') onLayoutChange();
    }
    if (store && store.get().route !== routeOf[i]) store.set({ route: routeOf[i] });
  }

  function select(route, opts) {
    const r = typeof route === 'string' ? SERVICES.indexOf(route) : route | 0;
    selectAt(routeOf.indexOf(r), opts);
  }

  // --- tabs ---------------------------------------------------------------------------------------------------------
  tabs.forEach((t, i) => t.addEventListener('click', () => selectAt(i, { focus: true, hash: true }), on));
  tablist.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(/** @type {HTMLElement} */ (e.target));
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    selectAt(next, { focus: true, hash: true });
  }, on);

  // Someone else chose a route (ui/routes.js): follow it.
  const unsub = store ? store.subscribe((s, changed) => {
    if (changed.indexOf('route') >= 0 && routeOf[current] !== s.route) select(s.route, { hash: true });
  }) : null;

  // --- hash ------------------------------------------------------------------------------------------------------------
  function followHash({ initial = false } = {}) {
    const h = parseMethodHash(location.hash);
    if (!h) return;
    const i = routeOf.indexOf(h.route);
    const wasHidden = i !== current;
    selectAt(i);
    const target = h.leg >= 0 ? legs[i][h.leg] : panels[i];
    // The target was hidden when the browser tried to scroll to it; scroll now (at load, after layout settles).
    if (initial) requestAnimationFrame(() => scrollToTarget(target, true));
    else if (wasHidden) scrollToTarget(target);
  }
  window.addEventListener('hashchange', () => followHash(), on);

  // --- bearing ledger --------------------------------------------------------------------------------------------------
  bearingLinks.forEach((a) => {
    const k = +a.dataset.bearing || 0;
    a.addEventListener('click', (e) => {
      if (typeof scrollTo !== 'function' || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const leg = legs[current][k];
      if (!leg) return;
      e.preventDefault();
      scrollToTarget(leg);
      focusTarget(leg);
    }, on);
    a.addEventListener('focus', () => { if (a.matches(':focus-visible')) setLegFocus(k); }, on);
    a.addEventListener('blur', () => clearLegFocus(k), on);
  });

  // --- leg hover → waypoint highlight ------------------------------------------------------------------------------------
  function setLegFocus(k) { if (store) store.set({ legFocus: k }); }
  function clearLegFocus(k) { if (store && store.get().legFocus === k) store.set({ legFocus: -1 }); }
  legs.forEach((list) => list.forEach((leg) => {
    const k = +leg.dataset.leg || 0;
    leg.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') setLegFocus(k); }, on);
    leg.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') clearLegFocus(k); }, on);
    // Keyboard focus inside a card (a #leg-<id>-<n> target given tabindex, or any focusable content) counts as
    // hovering it; focus from a pointer click does not (the pointer already hovers).
    leg.addEventListener('focusin', (e) => {
      if (e.target instanceof Element && e.target.matches(':focus-visible')) setLegFocus(k);
    }, on);
    leg.addEventListener('focusout', (e) => {
      if (e.relatedTarget instanceof Node && leg.contains(e.relatedTarget)) return;
      clearLegFocus(k);
    }, on);
  }));

  // --- Start this route ---------------------------------------------------------------------------------------------------
  root.querySelectorAll('[data-start-route]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('data-start-route');
      if (focusSelect && Array.from(focusSelect.options).some((o) => o.value === id)) {
        focusSelect.value = id;
        focusSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (typeof scrollTo !== 'function' || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = document.getElementById('survey-form') || document.getElementById('contact');
      if (!target) return;
      e.preventDefault();
      scrollToTarget(target);
      // Keyboard activation or a fine pointer: focus the preset select, so the next Tab continues from it. A tap on a
      // touch screen focuses the form instead: a <select> focused from a tap may open its picker (iOS).
      const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      focusTarget(focusSelect && (e.detail === 0 || !touch) ? focusSelect : target);
    }, on);
  });

  // Initial state: the URL hash wins, else the store's route, else the markup's selected tab.
  if (parseMethodHash(location.hash)) followHash({ initial: true });
  else if (store && routeOf.indexOf(store.get().route) >= 0 && routeOf.indexOf(store.get().route) !== current) select(store.get().route);
  else selectAt(current);
  if (store && store.get().legFocus === undefined) store.set({ legFocus: -1 });

  return {
    select,
    get route() { return routeOf[current]; },
    point(k) {
      const next = k >= 0 && k < 5 ? k : -1;
      if (next === pointed) return;
      const prev = pointed;
      pointed = next;
      markPointed();
      if (next >= 0) setLegFocus(next);
      else clearLegFocus(prev);
    },
    activate(k) {
      const leg = legs[current][k];
      if (!leg) return;
      focusTarget(leg);   // first, so the card's scroll margins are those of a focusable target ([tabindex])
      if (!inView(leg)) scrollToTarget(leg);
    },
    frame(f) {
      const m = f && f.method;
      if (!m) return;
      const active = m.active | 0;
      let bits = 0;
      const s = m.signed;
      if (s) for (let k = 0; k < 5; k++) if (s[k] > 0.5) bits |= 1 << k;
      if (active === lastActive && bits === lastBits) return;
      lastActive = active; lastBits = bits;
      const list = legs[current];
      for (let k = 0; k < list.length; k++) {
        list[k].classList.toggle('is-active', k === active);
        list[k].classList.toggle('is-signed', ((bits >> k) & 1) === 1);
      }
    },
    destroy() {
      ac.abort();
      if (unsub) unsub();
      clearLegs(current);
    },
  };
}
