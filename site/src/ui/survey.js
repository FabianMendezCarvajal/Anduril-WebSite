// 07 The free survey: row focus, "Try your own reading", carry into the form, and the fallback ring map
// (spec 3.11, 4 #10, 5.5).
//
// - Row focus: hovering a .survey-row[data-dim="0..4"] (mouse) or keyboard focus on it (or on its range input) sets
//   store.survey.focus (-1..4). The row gets .is-focus; in the fallback map, svg.survey-map gets .has-focus and the
//   hill g.survey-hill[data-dim] gets .is-focus (CSS dims the others). The director inks that hill in 3D and shows its
//   label ('DATA QUALITY · 41').
// - Try mode: #survey-try (aria-pressed) sets data-mode="own" on #survey-card. CSS swaps each bar and <data> for the
//   row's native input.survey-range (0..100, step 1, labelled by the dimension name) and output.survey-output, and shows
//   #survey-reset, #survey-carry and the "sketch" note. Rows leave the tab order (the ranges take it) and focus moves
//   to the first range. Each input writes store.survey.scores[k] (the director tweens the hills over 300 ms, instant
//   under reduced motion) and redraws the fallback map. The finding and recommendation keep the example's text.
// - "Back to the example" (#survey-reset) restores the example scores, leaves try mode and returns focus to #survey-try.
// - "Carry this reading into the form" (#survey-carry) writes 'My own reading: Data quality NN, Integration health NN,
//   Security & access NN, Adoption NN, Reporting trust NN.' into the 09 message (#f-message; visible and editable;
//   an earlier reading line is replaced, other text is kept below it), fires its input event (ui/contact.js inks the
//   message leg), scrolls to #contact and focuses the message field.
// - Fallback map: #survey-figure > svg.survey-map (viewBox 560 × 464): five gaussian hills with σ = 38.8 units drawn as
//   contour rings every 10 points (ring radius σ·√(2·ln(score / level))), the 50 ring as the index contour. Redrawn in
//   place from the current scores (the labels and peaks stay; only the rings and the value change).
// store.survey is mutated in place and announced with store.touch('survey').
//
// Signature (wired by main.js):
//   import { initSurvey } from './ui/survey.js';
//   const survey = initSurvey({ store, scrollTo: scroll.scrollTo, onLayoutChange: scroll.remeasure });
//   survey.destroy();
//
// Options: { store, scrollTo?: (target: Element, opts: { immediate: boolean }) => void, onLayoutChange?: () => void }.

import { SURVEY_EXAMPLE } from '../world/layout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIGMA = 38.8;      // map units (index.html's static rings use the same)
const INTERVAL = 10;     // contour interval, points
const INDEX = 50;        // the index contour
/** Hill centres in the map's viewBox, row order (as drawn in index.html). */
const CENTRES = [[130, 132], [292, 94], [436, 214], [186, 312], [380, 364]];

const reducedMq = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Contour ring radii (map units) of a hill of height `score`: one per 10-point level below the peak.
 * @param {number} score 0..100
 * @returns {Array<{ r: number, level: number, index: boolean }>}
 */
export function surveyRings(score, sigma = SIGMA) {
  const out = [];
  for (let level = INTERVAL; level < score; level += INTERVAL) {
    out.push({ r: sigma * Math.sqrt(2 * Math.log(score / level)), level, index: level === INDEX });
  }
  return out;
}

/** 'My own reading: Data quality 41, Integration health 33, Security & access 68, Adoption 52, Reporting trust 27.' */
export function readingSentence(names, scores) {
  return `My own reading: ${names.map((n, k) => `${n} ${Math.round(scores[k])}`).join(', ')}.`;
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   scrollTo?: (target: Element, opts: { immediate: boolean }) => void,
 *   onLayoutChange?: () => void,
 *   root?: ParentNode,
 * }} opts
 * @returns {{ redraw: () => void, destroy: () => void }}
 */
export function initSurvey({ store, scrollTo, onLayoutChange, root = document } = {}) {
  const card = root.querySelector('#survey-card');
  if (!card) return { redraw() {}, destroy() {} };
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const rows = Array.from(card.querySelectorAll('.survey-row[data-dim]'));
  const dims = rows.map((r) => +r.dataset.dim || 0);
  const ranges = dims.map((k) => /** @type {HTMLInputElement|null} */ (document.getElementById(`survey-range-${k}`)));
  const outputs = dims.map((k) => card.querySelector(`output[for="survey-range-${k}"]`));
  const names = rows.map((r) => (r.querySelector('.survey-name')?.textContent || '').trim());
  const tryBtn = document.getElementById('survey-try');
  const resetBtn = document.getElementById('survey-reset');
  const carryBtn = document.getElementById('survey-carry');
  const map = document.querySelector('#survey-figure svg.survey-map');
  const hills = map ? dims.map((k) => map.querySelector(`.survey-hill[data-dim="${k}"]`)) : [];
  const reduced = () => !!(store && store.get().reducedMotion) || reducedMq();

  // The live survey state (created if the store has none).
  const state = () => {
    const s = store.get();
    if (!s.survey) store.set({ survey: { mode: 'example', scores: SURVEY_EXAMPLE.slice(), focus: -1 } });
    return store.get().survey;
  };
  const touch = () => store.touch('survey');

  // --- the fallback ring map ---------------------------------------------------------------------------------------------
  const centres = hills.map((g, i) => {
    const c = g && g.querySelector('circle.contour');
    return c ? [+c.getAttribute('cx'), +c.getAttribute('cy')] : CENTRES[dims[i]] || CENTRES[0];
  });

  function drawHill(i, score) {
    const g = hills[i];
    if (!g) return;
    g.querySelectorAll('circle.contour').forEach((c) => c.remove());
    const before = g.querySelector('.survey-peak') || g.firstChild;
    const [cx, cy] = centres[i];
    for (const ring of surveyRings(score)) {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('class', ring.index ? 'contour contour--index' : 'contour');
      c.setAttribute('cx', String(cx));
      c.setAttribute('cy', String(cy));
      c.setAttribute('r', ring.r.toFixed(1));
      g.insertBefore(c, before);
    }
    const value = g.querySelector('.survey-map-value');
    if (value) value.textContent = String(Math.round(score));
  }

  function redraw() {
    const s = state();
    hills.forEach((g, i) => drawHill(i, s.scores[dims[i]]));
  }

  // --- focus ---------------------------------------------------------------------------------------------------------------
  let hovered = -1, focused = -1;
  function applyFocus() {
    const f = hovered >= 0 ? hovered : focused;
    const s = state();
    rows.forEach((r, i) => r.classList.toggle('is-focus', dims[i] === f));
    if (map) {
      map.classList.toggle('has-focus', f >= 0);
      hills.forEach((g, i) => { if (g) g.classList.toggle('is-focus', dims[i] === f); });
    }
    if (s.focus !== f) { s.focus = f; touch(); }
  }

  rows.forEach((row, i) => {
    const k = dims[i];
    row.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') { hovered = k; applyFocus(); } }, on);
    row.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && hovered === k) { hovered = -1; applyFocus(); } }, on);
    row.addEventListener('focusin', (e) => {
      const t = e.target;
      // Keyboard focus on the row, or any focus on its range (adjusting a slider focuses its hill).
      if (t instanceof Element && (t.matches(':focus-visible') || t.matches('input[type="range"]'))) { focused = k; applyFocus(); }
    }, on);
    row.addEventListener('focusout', (e) => {
      if (e.relatedTarget instanceof Node && row.contains(e.relatedTarget)) return;
      if (focused === k) { focused = -1; applyFocus(); }
    }, on);
  });

  // --- try mode --------------------------------------------------------------------------------------------------------------
  function setMode(mode, { focus = true } = {}) {
    const s = state();
    const own = mode === 'own';
    card.dataset.mode = own ? 'own' : 'example';
    if (tryBtn) tryBtn.setAttribute('aria-pressed', own ? 'true' : 'false');
    rows.forEach((r) => { r.tabIndex = own ? -1 : 0; });
    if (!own) for (let k = 0; k < 5; k++) s.scores[k] = SURVEY_EXAMPLE[k];
    ranges.forEach((r, i) => {
      if (!r) return;
      const v = Math.round(s.scores[dims[i]]);
      r.value = String(v);
      if (outputs[i]) outputs[i].textContent = String(v);
    });
    s.mode = own ? 'own' : 'example';
    touch();
    redraw();
    if (typeof onLayoutChange === 'function') onLayoutChange();
    if (focus) {
      if (own && ranges[0]) ranges[0].focus();
      else if (!own && tryBtn) tryBtn.focus();
    }
  }

  ranges.forEach((r, i) => {
    if (!r) return;
    r.addEventListener('input', () => {
      const v = Math.max(0, Math.min(100, Math.round(+r.value) || 0));
      if (outputs[i]) outputs[i].textContent = String(v);
      const s = state();
      s.scores[dims[i]] = v;
      touch();
      drawHill(i, v);
    }, on);
  });

  if (tryBtn) tryBtn.addEventListener('click', () => setMode(tryBtn.getAttribute('aria-pressed') === 'true' ? 'example' : 'own'), on);
  if (resetBtn) resetBtn.addEventListener('click', () => setMode('example'), on);

  // --- carry into the form ------------------------------------------------------------------------------------------------
  if (carryBtn) {
    carryBtn.addEventListener('click', () => {
      const message = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('f-message'));
      const contact = document.getElementById('contact');
      if (!message) return;
      const line = readingSentence(names, state().scores);
      const old = message.value;
      if (!old.trim()) message.value = line;
      else if (old.startsWith('My own reading:')) {
        const nl = old.indexOf('\n');
        message.value = nl < 0 ? line : line + old.slice(nl);
      } else message.value = `${line}\n\n${old}`;
      message.dispatchEvent(new Event('input', { bubbles: true }));
      message.focus({ preventScroll: true });
      const immediate = reduced();
      const target = contact || message;
      if (typeof scrollTo === 'function') scrollTo(target, { immediate });
      else target.scrollIntoView({ behavior: immediate ? 'auto' : 'smooth', block: 'start' });
    }, on);
  }

  // Initial state: as the markup says (example), scores from the store.
  setMode(state().mode === 'own' ? 'own' : 'example', { focus: false });

  return {
    redraw,
    destroy() {
      ac.abort();
      rows.forEach((r) => r.classList.remove('is-focus'));
      if (map) map.classList.remove('has-focus');
    },
  };
}
