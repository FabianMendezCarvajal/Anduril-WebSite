// 02 Terrain: the symptom ledger (spec 3.6, 4 #7).
//
// Each symptom title holds <button type="button" aria-pressed="false" data-symptom="1|2|3">. The active symptom is
// the hovered or focused row, else the pressed one, else none; it goes to store.symptom (0..3) and the director eases
// misreg / shear / stall toward that symptom's targets with the ω = 14 spring. Pressing a button toggles it
// (one pressed at a time); hover and focus isolate a symptom without pressing it. The active row gets .is-active
// (the 2 px ink rule and the gilt number; a pressed row is styled through :has([aria-pressed=true])).
// Hover is ignored for touch pointers, so a tap is a press, not a sticky hover; only keyboard (:focus-visible) focus
// isolates, so a mouse press can be released.
//
// Signature (wired by main.js):
//   import { initSymptoms } from './ui/symptoms.js';
//   const symptoms = initSymptoms({ store });
//   symptoms.clear();      // release every symptom (e.g. when the section snaps into register; optional)
//   symptoms.destroy();
//
// Store fields written: symptom (0 none, 1..3).

/**
 * @param {{ store: ReturnType<typeof import('../core/state.js').createStore>, root?: ParentNode }} opts
 * @returns {{ clear: () => void, destroy: () => void }}
 */
export function initSymptoms({ store, root = document } = {}) {
  const buttons = Array.from(root.querySelectorAll('button[data-symptom]'));
  if (!buttons.length) return { clear() {}, destroy() {} };
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const rows = buttons.map((b) => b.closest('.ledger-row') || b);
  const ids = buttons.map((b) => +b.dataset.symptom || 0);

  let hovered = 0, focused = 0, pressed = 0;

  function apply() {
    const active = hovered || focused || pressed;
    buttons.forEach((b, i) => {
      b.setAttribute('aria-pressed', ids[i] === pressed ? 'true' : 'false');
      rows[i].classList.toggle('is-active', ids[i] === active);
    });
    if (store) store.set({ symptom: active });
  }

  buttons.forEach((b, i) => {
    const id = ids[i], row = rows[i];
    row.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;
      hovered = id; apply();
    }, on);
    row.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'touch') return;
      if (hovered === id) { hovered = 0; apply(); }
    }, on);
    // Keyboard focus isolates a symptom; the focus a mouse click leaves behind does not (it would outlive the press).
    b.addEventListener('focus', () => {
      if (!b.matches(':focus-visible')) return;
      focused = id; apply();
    }, on);
    b.addEventListener('blur', () => { if (focused === id) { focused = 0; apply(); } }, on);
    b.addEventListener('click', () => { pressed = pressed === id ? 0 : id; apply(); }, on);
  });

  apply();

  return {
    clear() { hovered = focused = pressed = 0; apply(); },
    destroy() {
      ac.abort();
      hovered = focused = pressed = 0;
      rows.forEach((r) => r.classList.remove('is-active'));
      if (store) store.set({ symptom: 0 });
    },
  };
}
