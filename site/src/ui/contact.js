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
// - ?sent=1 in the URL (the native, no-JS post redirects there): the thank-you line shows and the form is read-only;
//   the parameter is then removed from the address bar. It does not set contact.done (no live submission happened).
// JS sets novalidate on the form, so the browser's bubbles never compete with these messages; without JS the native
// `required` validation and the native POST still work.
//
// Signature (wired by main.js):
//   import { initContact } from './ui/contact.js';
//   const contact = initContact({ store, onLayoutChange: scroll.remeasure });
//   contact.destroy();
//
// Options: { store, endpoint = FORM_ENDPOINT, email = EMAIL, fetchImpl = window.fetch, onLayoutChange?, onSuccess? }.
// Store fields written: contact { valid[5], done, symbol } (mutated in place, then store.touch('contact')).

import { FORM_ENDPOINT, EMAIL } from '../config.js';

const FIELDS = [
  { id: 'f-name', message: 'Please enter your name.' },
  { id: 'f-company', message: 'Please enter your company.' },
  { id: 'f-email', message: 'Please enter a work email, like name@company.com.' },
  { id: 'f-focus', message: 'Please choose where we should start.' },
  { id: 'f-message', message: 'Please tell us what is not working today.' },
];
const FOCUS_VALUES = ['transform', 'crm', 'data', 'custom', 'integrate', 'managed', 'unsure'];
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const STATUS_SENDING = 'Sending…';
export const STATUS_SUCCESS = 'Thank you. A consultant will reply within one business day.';
export const statusError = (email = EMAIL) => `That did not go through. Please write to ${email}.`;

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
 *   onLayoutChange?: () => void,
 *   onSuccess?: (symbol: number) => void,
 * }} opts
 * @returns {{ readonly sending: boolean, destroy: () => void }}
 */
export function initContact({ store, endpoint = FORM_ENDPOINT, email = EMAIL, fetchImpl, onLayoutChange, onSuccess } = {}) {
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

  form.noValidate = true;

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

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending || sent) return;
    attempted = true;
    const first = validate();
    if (first >= 0) {
      const el = fields[first].el;
      if (el) el.focus();
      setStatus('');
      if (typeof onLayoutChange === 'function') onLayoutChange();
      return;
    }
    const body = new URLSearchParams();
    for (const [k, v] of new FormData(form)) body.append(k, typeof v === 'string' ? v : v.name);
    if (!body.has('form-name')) body.set('form-name', form.getAttribute('name') || 'survey');
    setSending(true);
    setStatus(STATUS_SENDING);
    let ok = false;
    try {
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      ok = !!res && res.ok === true;
    } catch (err) {
      ok = false;
    }
    if (ac.signal.aborted) return;
    setSending(false);
    if (ok) {
      sent = true;
      setStatus(STATUS_SUCCESS);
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
    }
  } catch (e) { /* no URL support: leave the form as it is */ }

  if (!sent) validate();   // fields the browser restored (back / forward cache) count at once

  return {
    get sending() { return sending; },
    destroy() { ac.abort(); },
  };
}
