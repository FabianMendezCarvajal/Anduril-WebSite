// 09 Coordinates: the survey form (spec 3.13, 4 #12, 6.13).
//
// - Validity per field, in this order: name, company, work email, focus, message (#f-name, #f-company, #f-email,
//   #f-focus, #f-message). A field is valid when it is non-empty after trimming and passes native validation (the
//   email also needs a dot in its domain). store.contact.valid[k] mirrors it live, on every input / change, in any
//   order: the director inks one leg of the 3D route west per valid field. Invalid or empty fields show nothing while
//   the visitor types: no pencil marks, no error look.
// - Errors are text, not colour (spec 6.13): only after a submit attempt, each invalid field gets aria-invalid="true"
//   and a message in its p.field-error (#f-<field>-error, referenced by aria-describedby; CSS hides it when empty),
//   focus moves to the first invalid field, and a message disappears as soon as its field becomes valid.
// - Submit: fetch(FORM_ENDPOINT, POST, application/x-www-form-urlencoded) with the form's own fields, which include
//   form-name=survey and the Netlify honeypot `website`. While sending, the button is aria-disabled and the status
//   line (#form-status, role=status) reads 'Sending…'.
//   · HTTP 2xx: 'Thank you. A consultant will reply within one business day.'; the form becomes read-only (the
//     submit button turns aria-disabled, not disabled, so keyboard focus stays on it while role=status announces the
//     thank-you; a disabled button would drop focus to <body>, review int-01);
//     store.contact.done = true and store.contact.symbol = the chosen focus (0..5 in SERVICES order, 6 for
//     'Not sure yet', which the markers draw as a ring). Only this path triggers the Sheet 10 waypoint.
//   · Anything else (non-2xx, network error): 'That did not go through. Please write to <EMAIL>.'; the form stays
//     editable.
//   · Preview builds (FORM_PREVIEW, config.js): no request is made; the success path runs with STATUS_PREVIEW, which
//     says nothing was sent, so a review copy still shows the read-only form and the Sheet 10 waypoint.
//   · No answer within timeoutMs (20 s): the request is aborted and treated as an error, so a stalled POST never
//     leaves 'Sending…' up with resubmission blocked (review perf-08). The limit is generous because an abort cannot
//     cancel a post the server already received: a slow success retried too soon would arrive twice.
// - ?sent=1 in the URL (the native, no-JS post redirects there): the thank-you line shows and the form is read-only;
//   the parameter is then removed from the address bar. It does not set contact.done (no live submission happened).
//   The form's action ends in #form-status, so the browser's own fragment scroll lands on the thank-you line; the
//   status takes focus (tabindex -1, no scroll) and, once the fonts have settled the layout, is scrolled back into
//   view through scrollTo if it is not visible (an older #contact return, a late layout shift; review int-09).
//   Without JS, a CSS :target rule prints the same line (components.css).
// - Keyboard focus clears the header and the foot mat: Chrome scrolls a focused textarea only until its caret shows,
//   which could leave the message box half under the foot mat or the header (round 3). After a Tab or Shift+Tab onto
//   a form control, and after the submit's jump to the first invalid field, once the browser's own focus scroll is done
//   (the next frame), a control not wholly on screen inside its scroll margins (core/scroll.js inView; base.css and
//   components.css .field) is scrolled into view the nearest way, at once, as a focus scroll is. Focus moved by a click
//   or by a script with preventScroll (the 07 carry scrolls to the form itself) is left alone.
// JS sets novalidate on the form, so the browser's bubbles never compete with these messages; without JS the native
// `required` validation and the native POST still work. JS also swaps the focus select's native `required` for
// aria-required="true" (restored by destroy()): a required select on its empty option was announced as invalid before
// any interaction (review a11y-11).
//
// Signature (wired by main.js):
//   import { initContact } from './ui/contact.js';
//   const contact = initContact({ store, scrollTo: scroll.scrollTo, onLayoutChange: scroll.remeasure });
//   contact.destroy();
//
// Options: { store, endpoint = FORM_ENDPOINT, email = EMAIL, fetchImpl = window.fetch, timeoutMs = 20000, scrollTo?,
//   onLayoutChange?, onSuccess?, preview = FORM_PREVIEW }. fetchImpl receives an AbortSignal in its options (`signal`).
// Store fields written: contact { valid[5], done, symbol } (mutated in place, then store.touch('contact')).

import { FORM_ENDPOINT, FORM_PREVIEW, EMAIL } from '../config.js';
import { inView } from '../core/scroll.js';

const FIELDS = [
  { id: 'f-name', message: 'Please enter your name.' },
  { id: 'f-company', message: 'Please enter your company.' },
  { id: 'f-email', message: 'Please enter a work email, like name@company.com.' },
  { id: 'f-focus', message: 'Please choose where we should start.' },
  { id: 'f-message', message: 'Please tell us what is not working today.' },
];
const FOCUS_VALUES = ['transform', 'crm', 'data', 'custom', 'integrate', 'managed', 'unsure'];
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SEND_TIMEOUT_MS = 20000;   // abort a POST with no answer after this long (review perf-08)

export const STATUS_SENDING = 'Sending…';
export const STATUS_SUCCESS = 'Thank you. A consultant will reply within one business day.';
export const statusError = (email = EMAIL) => `That did not go through. Please write to ${email}.`;
export const STATUS_PREVIEW = 'Preview only: nothing was sent. On the live site, the thank-you appears here.';

/**
 * Is this form control valid for the route legs?
 * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} el
 */
export function fieldValid(el) {
  const v = (el.value || '').trim();
  if (!v) return false;
  if (typeof el.checkValidity === 'function' && !el.checkValidity()) return false;
  if (el.type === 'email' && !EMAIL_SHAPE.test(v)) return false;
  return true;
}

/**
 * @param {{
 *   store: ReturnType<typeof import('../core/state.js').createStore>,
 *   endpoint?: string,
 *   email?: string,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   scrollTo?: (target: Element, opts: { immediate: boolean }) => void,
 *   onLayoutChange?: () => void,
 *   onSuccess?: (symbol: number) => void,
 * }} opts
 * @returns {{ readonly sending: boolean, destroy: () => void }}
 */
export function initContact({
  store, endpoint = FORM_ENDPOINT, email = EMAIL, fetchImpl, timeoutMs = SEND_TIMEOUT_MS, scrollTo, onLayoutChange, onSuccess,
  preview = FORM_PREVIEW,
} = {}) {
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('survey-form'));
  if (!form) return { get sending() { return false; }, destroy() {} };
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const fields = FIELDS.map((f) => ({
    ...f,
    el: /** @type {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null} */ (document.getElementById(f.id)),
    err: document.getElementById(`${f.id}-error`),
  }));
  const status = document.getElementById('form-status');
  const submit = form.querySelector('button[type="submit"], input[type="submit"]');
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  let attempted = false, sending = false, sent = false;
  /** @type {AbortController|null} the in-flight POST's controller (timeout, destroy) */
  let inflight = null;

  form.noValidate = true;
  // A required <select> whose selected option is empty matches :invalid from the start, and Chromium exposes that as
  // invalid="true" before any interaction: screen readers said 'invalid entry' on first focus (review a11y-11). With
  // JS the select drops native `required` (kept in the markup for the no-JS post) and states it as aria-required;
  // fieldValid() still rejects the empty value, and showError() still marks it after a submit attempt.
  const focusSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('f-focus'));
  const unrequired = !!(focusSelect && focusSelect.required);
  if (unrequired) {
    focusSelect.required = false;
    focusSelect.setAttribute('aria-required', 'true');
  }

  const contact = () => {
    const s = store.get();
    if (!s.contact) store.set({ contact: { valid: [false, false, false, false, false], done: false, symbol: 0 } });
    return store.get().contact;
  };

  function setStatus(text) { if (status && status.textContent !== text) status.textContent = text; }

  function showError(f, on) {
    if (!f.el) return;
    if (on) f.el.setAttribute('aria-invalid', 'true');
    else f.el.removeAttribute('aria-invalid');
    if (f.err) {
      const t = on ? f.message : '';
      if (f.err.textContent !== t) f.err.textContent = t;
    }
  }

  /** Recompute validity; returns the index of the first invalid field or -1. */
  function validate() {
    const c = contact();
    let changed = false, first = -1;
    fields.forEach((f, k) => {
      const ok = !!f.el && fieldValid(f.el);
      if (c.valid[k] !== ok) { c.valid[k] = ok; changed = true; }
      if (!ok && first < 0) first = k;
      if (attempted) showError(f, !ok);
    });
    if (changed) store.touch('contact');
    return first;
  }

  function lock() {
    form.classList.add('is-sent');
    form.setAttribute('aria-disabled', 'true');
    for (const f of fields) {
      if (!f.el) continue;
      if (f.el.tagName === 'SELECT') f.el.disabled = true;
      else /** @type {HTMLInputElement} */ (f.el).readOnly = true;
    }
    // aria-disabled keeps the focused button focusable; the submit handler already ignores it once `sent`.
    if (submit) submit.setAttribute('aria-disabled', 'true');
  }

  function setSending(on) {
    sending = on;
    if (submit) {
      if (on) submit.setAttribute('aria-disabled', 'true');
      else if (!sent) submit.removeAttribute('aria-disabled');
    }
    form.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  form.addEventListener('input', () => { if (!sent) validate(); }, on);
  form.addEventListener('change', () => { if (!sent) validate(); }, on);

  // Keyboard focus clears the header and the foot mat (header comment). Tab moves focus inside its keydown's default
  // action, so focusin sees the flag; keyup clears it.
  let tabbing = false;
  document.addEventListener('keydown', (e) => { tabbing = e.key === 'Tab'; }, { capture: true, signal: ac.signal });
  document.addEventListener('keyup', () => { tabbing = false; }, { capture: true, signal: ac.signal });
  function clearOfFrame(el) {
    requestAnimationFrame(() => {
      if (!ac.signal.aborted && document.activeElement === el && !inView(el)) el.scrollIntoView({ block: 'nearest' });
    });
  }
  form.addEventListener('focusin', (e) => { if (tabbing && e.target instanceof Element) clearOfFrame(e.target); }, on);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending || sent) return;
    attempted = true;
    const first = validate();
    if (first >= 0) {
      const el = fields[first].el;
      if (el) { el.focus(); clearOfFrame(el); }
      setStatus('');
      if (typeof onLayoutChange === 'function') onLayoutChange();
      return;
    }
    const body = new URLSearchParams();
    for (const [k, v] of new FormData(form)) body.append(k, typeof v === 'string' ? v : v.name);
    if (!body.has('form-name')) body.set('form-name', form.getAttribute('name') || 'survey');
    let ok = false;
    if (preview) {
      // Preview build (FORM_PREVIEW): no request at all; the success path below runs with the preview line.
      ok = true;
    } else {
      setSending(true);
      setStatus(STATUS_SENDING);
      // A POST that never answers is aborted after timeoutMs; the abort lands in the catch as an error, which shows the
      // error line and re-enables the button through setSending(false) below.
      const tctl = new AbortController();
      inflight = tctl;
      const timer = setTimeout(() => tctl.abort(), timeoutMs);
      try {
        const res = await doFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: tctl.signal,
        });
        ok = !!res && res.ok === true;
      } catch (err) {
        ok = false;
      } finally {
        clearTimeout(timer);
        if (inflight === tctl) inflight = null;
      }
      if (ac.signal.aborted) return;
      setSending(false);
    }
    if (ok) {
      sent = true;
      setStatus(preview ? STATUS_PREVIEW : STATUS_SUCCESS);
      lock();
      const focusValue = fields[3].el ? fields[3].el.value : '';
      const symbol = Math.max(0, FOCUS_VALUES.indexOf(focusValue));
      const c = contact();
      c.done = true;
      c.symbol = symbol;
      store.touch('contact');
      if (typeof onSuccess === 'function') onSuccess(symbol);
    } else {
      setStatus(statusError(email));
    }
    if (typeof onLayoutChange === 'function') onLayoutChange();
  }, on);

  // ?sent=1: the native post came back (spec 3.13).
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('sent') === '1') {
      sent = true;
      setStatus(STATUS_SUCCESS);
      lock();
      url.searchParams.delete('sent');
      history.replaceState(history.state, '', url.pathname + (url.search || '') + url.hash);
      if (status) showReturnStatus(status);
    }
  } catch (e) { /* no URL support: leave the form as it is */ }

  /**
   * The ?sent=1 return: focus the thank-you line and make sure it is on screen once the page has loaded and the fonts
   * have laid it out. A fragment the browser scrolled to at load (an older '#contact' return) also takes focus away
   * from a non-focusable target (Chrome clears it), so focus is applied again in the same pass, a frame after load.
   */
  function showReturnStatus(el) {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    const ensure = () => {
      if (ac.signal.aborted) return;
      const r = el.getBoundingClientRect();
      const top = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      if (r.top < top - 1 || r.bottom > window.innerHeight) {
        if (typeof scrollTo === 'function') scrollTo(el, { immediate: true });
        else el.scrollIntoView({ block: 'start' });
      }
      if (document.activeElement === document.body || !document.activeElement) el.focus({ preventScroll: true });
    };
    const fonts = document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function'
      ? document.fonts.ready : Promise.resolve();
    const loaded = document.readyState === 'complete'
      ? Promise.resolve() : new Promise((r) => window.addEventListener('load', r, { once: true, signal: ac.signal }));
    const later = () => requestAnimationFrame(ensure);
    Promise.all([fonts, loaded]).then(later, later);
  }

  if (!sent) validate();   // fields the browser restored (back / forward cache) count at once

  return {
    get sending() { return sending; },
    destroy() {
      ac.abort();
      if (inflight) inflight.abort();
      if (unrequired) { focusSelect.required = true; focusSelect.removeAttribute('aria-required'); }
    },
  };
}
