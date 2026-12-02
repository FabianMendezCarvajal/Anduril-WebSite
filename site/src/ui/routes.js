// 03 Routes: the six service rows (spec 3.7, 4 #8).
//
// Six native <details class="route-row" data-service="transform|crm|data|custom|integrate|managed">. This module
// mirrors their state into the store for the director's bearing fan:
//   store.hoverService  -1..5  the hovered row (mouse), else the service marker the pointer is on in the 3D figure
//                              (point(k), from ui/figure-pointer.js), else the row holding keyboard focus (:focus-visible)
//   store.openService   -1..5  the most recently opened row that is still open
// The director's "active" bearing is hoverService when >= 0, else openService; this module marks that row with
// .route-row.is-active (its legend symbol turns --gilt-text). Touch pointers do not hover. A row pointed at from the
// figure also gets .route-row.is-pointed (the summary's hover look; a class, never focus).
// activate(k) (a click or tap on marker k in the figure, spec 4 #15) opens that row, scrolls it into view through
// scrollTo when it is not wholly on screen (core/scroll.js inView) and focuses its summary (focusTarget: no focus scroll).
//
// "See the route" (a[href="#route-<id>"] inside a row) selects that route's tab in 04 by setting store.route
// (ui/method.js follows store.route and updates the tablist and the hash), pushes the #route-<id> history entry the
// real href would have made (so Back works), asks for a re-measure, and scrolls to #method through the provided
// scrollTo (Lenis), or natively (instant under reduced motion) when none is given. Focus moves to the selected tab
// (core/scroll.js focusTarget, no focus scroll), so the next Tab continues in 04 instead of jumping back to 03
// (review int-01). On keyboard activation the scroll lands on the tablist #route-tabs instead of the section top, so
// the focused tab is on screen; a pointer click lands on the section top, heading first.
// Every <details> toggle also calls onLayoutChange (spec 3.1: the anchor cache is re-measured on 03 toggles).
//
// Signature (wired by main.js):
//   import { initRoutes } from './ui/routes.js';
//   const routes = initRoutes({ store, scrollTo: scroll.scrollTo, onLayoutChange: scroll.remeasure });
//   routes.point(k);   routes.activate(k);   // from ui/figure-pointer.js (k = SERVICES index; point(-1) clears)
//   routes.destroy();
//
// Options: { store, scrollTo?: (target: Element, opts: { immediate: boolean }) => void, onLayoutChange?: () => void }.

import { SERVICES } from '../world/layout.js';
import { focusTarget, inView } from '../core/scroll.js';

const reducedMq = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   scrollTo?: (target: Element, opts: { immediate: boolean }) => void,
 *   onLayoutChange?: () => void,
 *   root?: ParentNode,
 * }} opts
 * @returns {{ point: (k: number) => void, activate: (k: number) => void, destroy: () => void }}
 */
export function initRoutes({ store, scrollTo, onLayoutChange, root = document } = {}) {
  const rows = Array.from(root.querySelectorAll('details.route-row[data-service]'));
  if (!rows.length) return { point() {}, activate() {}, destroy() {} };
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const idx = rows.map((r) => SERVICES.indexOf(r.dataset.service));
  const reduced = () => !!(store && store.get().reducedMotion) || reducedMq();

  let hovered = -1, focused = -1, pointed = -1;
  const openOrder = [];   // service indices of open rows, most recent last

  function apply() {
    const hover = hovered >= 0 ? hovered : pointed >= 0 ? pointed : focused;
    const open = openOrder.length ? openOrder[openOrder.length - 1] : -1;
    const active = hover >= 0 ? hover : open;
    rows.forEach((r, i) => {
      r.classList.toggle('is-active', idx[i] === active && active >= 0);
      r.classList.toggle('is-pointed', idx[i] === pointed && pointed >= 0);
    });
    if (store) store.set({ hoverService: hover, openService: open });
  }

  function scrollToTarget(el) {
    if (!el) return;
    const immediate = reduced();
    if (typeof scrollTo === 'function') scrollTo(el, { immediate });
    else el.scrollIntoView({ behavior: immediate ? 'auto' : 'smooth', block: 'start' });
  }

  rows.forEach((row, i) => {
    const k = idx[i];
    if (k < 0) return;
    if (row.open) openOrder.push(k);

    row.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;
      hovered = k; apply();
    }, on);
    row.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'touch') return;
      if (hovered === k) { hovered = -1; apply(); }
    }, on);
    row.addEventListener('focusin', (e) => {
      const t = e.target;
      if (t instanceof Element && t.matches(':focus-visible')) { focused = k; apply(); }
    }, on);
    row.addEventListener('focusout', (e) => {
      if (e.relatedTarget instanceof Node && row.contains(e.relatedTarget)) return;
      if (focused === k) { focused = -1; apply(); }
    }, on);
    row.addEventListener('toggle', () => {
      const at = openOrder.indexOf(k);
      if (at >= 0) openOrder.splice(at, 1);
      if (row.open) openOrder.push(k);
      apply();
      if (typeof onLayoutChange === 'function') onLayoutChange();
    }, on);

    // "See the route"
    const link = row.querySelector('a[href^="#route-"]');
    if (link) {
      link.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const href = link.getAttribute('href');
        const route = SERVICES.indexOf(href.slice('#route-'.length));
        const target = document.getElementById('method');
        if (route < 0 || !target) return;
        e.preventDefault();
        if (location.hash !== href) history.pushState(null, '', href);
        if (store) store.set({ route });   // ui/method.js selects the tab at once (roving tabindex 0)
        if (typeof onLayoutChange === 'function') onLayoutChange();
        const tablist = document.getElementById('route-tabs');
        scrollToTarget(e.detail === 0 && tablist ? tablist : target);
        focusTarget(document.getElementById(`tab-${SERVICES[route]}`));
      }, on);
    }
  });

  apply();

  return {
    point(k) {
      const next = k >= 0 && idx.indexOf(k) >= 0 ? k : -1;
      if (next !== pointed) { pointed = next; apply(); }
    },
    activate(k) {
      const row = rows[idx.indexOf(k)];
      if (!row) return;
      if (!row.open) row.open = true;   // its toggle event marks it and re-measures
      const summary = row.querySelector('summary') || row;
      if (!inView(summary, row)) scrollToTarget(summary);   // the summary carries the header offset (scroll-margin-top)
      focusTarget(summary);
    },
    destroy() {
      ac.abort();
      rows.forEach((r) => r.classList.remove('is-active', 'is-pointed'));
      if (store) store.set({ hoverService: -1, openService: -1 });
    },
  };
}
