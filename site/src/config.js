// Site-wide configuration constants. Plain data, no imports, safe to load first.

/**
 * The studio's own sky. `null` hides the "Studio sky" button (spec 4, interaction 3).
 * When set: `{ latDeg: number, lonDeg: number, place: string }`, e.g. `{ latDeg: 4.711, lonDeg: -74.0721, place: 'Bogotá' }`.
 * @type {null | { latDeg: number, lonDeg: number, place: string }}
 */
export const STUDIO = null;

/** Where the survey form posts (Netlify Forms by default: the site root). See spec 3.13. */
export const FORM_ENDPOINT = '/';

/**
 * Preview builds only (`VITE_FORM_PREVIEW=1 npm run build`): the form sends nothing, says so, and still plays the
 * Sheet 10 finale, for review copies hosted where no form handler exists. Leave unset for the live site.
 */
export const FORM_PREVIEW = import.meta.env?.VITE_FORM_PREVIEW === '1';

/** The public contact address shown in 09 and in the form's error line. */
export const EMAIL = 'hello@your-domain.com';

/**
 * Storage keys. Every access must be wrapped in try/catch (private windows and blocked storage throw).
 * - theme:    localStorage, 'light' | 'dark' (the aliases 'day' | 'night' written by tools/shoot.mjs are accepted on read)
 * - plainMap: localStorage, '1' when the visitor turned the 3D sky off
 * - intro:    sessionStorage, '1' once the first-load intro has played in this session
 * - glLosses: sessionStorage, number of WebGL context losses in this session (2 → permanent fallback)
 * - skyHint:  sessionStorage, '1' once the visitor has turned the sky (drag, slider, ±1 h, Now): the hero's drag hint
 *             stays hidden for the rest of the session (the head script in index.html reads it before first paint)
 */
export const STORAGE = Object.freeze({
  theme: 'anduril-theme',
  plainMap: 'anduril-plain-map',
  intro: 'anduril-intro',
  glLosses: 'anduril-gl-losses',
  skyHint: 'anduril-sky-hint',
});
