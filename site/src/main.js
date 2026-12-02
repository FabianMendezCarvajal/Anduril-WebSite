// Anduril · The Westward Sky: the entry module (spec 5.3, 7.8).
//
// Boot order (spec 5.3):
//   1. The inline head script has already set the theme, the plain-map flag, `js`, `no-webgl` from a WebGL2 probe, and
//      `intro-planned` when the first-load intro will play (the poster then paints no horizon rule for it to erase;
//      this module removes the class when the intro will not play, once it has played or was skipped, and when the 3D
//      does not come or goes, so the poster's rule is back wherever the poster shows again, e.g. after a context loss).
//   2. CSS and fonts load; the H1 is the LCP.
//   3. This module initialises the UI: store, observer, scroll mapping, camera rig, director, every ui/* module.
//      The page is complete and interactive from here on, with or without the 3D world; the header readout ticks
//      from the camera rig, which is pure maths.
//   4. After `load` plus requestIdleCallback (timeout 1,200 ms) it imports world/index.js (three and the star data)
//      and creates the world, unless WebGL is unavailable or the visitor turned on the Plain map. Alongside, it imports
//      world/terrain.js and bakes the base height field in an idle callback while the world chunk downloads.
//   5. createWorld compiles every shader before its first frame; the first rendered frame adds html.world-ready, so
//      the canvas fades in over 400 ms above the CSS poster, and the first-load intro (once per session) starts.
// A context loss outlives the world that saw it: this module watches the canvas's context itself (and keeps it
// restorable: preventDefault on webglcontextlost), so a world is never built on a lost context. When the Plain map is
// switched off again during a loss, html.world-lost (the 2D figures) stays up and the world boots on
// webglcontextrestored. disposeWorld clears world-lost (the disposed world no longer listens for the restore).
// The loop (spec 7.8) runs on core/ticker.js, one requestAnimationFrame loop with gsap.ticker's clock (it replaced GSAP,
// review perf-06): scroll → director → header → method legs → world → star tags → rose → figure pointer.
// It does nothing while the page is hidden, and the world renders only frames whose state changed. Ticks that render
// nothing feed quality.idle() (the governor's display cadence); a devicePixelRatio change re-sizes the world.
//
// URL parameters (all optional; for reproducible shots and sharing a sky): ?time=<ISO>&lat=<deg>&lon=<deg>[&place=…]
// freeze the observer; ?quality=high|medium|low forces a tier; ?swgl allows software WebGL; ?plain turns the 3D off
// (head script); ?debug exposes window.__anduril outside the dev server.

import 'lenis/dist/lenis.css';
import { STUDIO, STORAGE } from './config.js';
import { createStore } from './core/state.js';
import { ticker } from './core/ticker.js';
import { createObserver } from './astro/observer.js';
import { createQuality } from './core/quality.js';
import { createRig, layoutMode } from './core/camera-rig.js';
import { createScroll } from './core/scroll.js';
import { createDirector } from './core/director.js';
import { initTheme } from './ui/theme.js';
import { initHeader } from './ui/header.js';
import { initSkyControls, computeNamedStars } from './ui/sky-controls.js';
import { initStarTags } from './ui/star-tags.js';
import { initFigurePointer } from './ui/figure-pointer.js';
import { initMarquee } from './ui/marquee.js';
import { initSymptoms } from './ui/symptoms.js';
import { initRoutes } from './ui/routes.js';
import { initMethod } from './ui/method.js';
import { initSurvey } from './ui/survey.js';
import { initRoseDrag } from './ui/rose-drag.js';
import { initContact } from './ui/contact.js';
import { initPlainMap } from './ui/plain-map.js';
import { initFallbackSky } from './ui/fallback-sky.js';

const html = document.documentElement;
const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

const reducedMq = matchMedia('(prefers-reduced-motion: reduce)');
const contrastMq = matchMedia('(prefers-contrast: more)');

/** sessionStorage / localStorage access never throws (private windows, blocked storage). */
function readSession(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
function writeSession(key, value) { try { sessionStorage.setItem(key, value); } catch (e) { /* blocked */ } }

// --- 1. State: store, observer, quality ------------------------------------------------------------------------------
const store = createStore({
  theme: html.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
  night: html.getAttribute('data-theme') === 'dark' ? 1 : 0,
  reducedMotion: reducedMq.matches,
  contrastMore: contrastMq.matches,
  layout: layoutMode(innerWidth, innerHeight),
  plainMap: html.classList.contains('plain-map'),
});

const lat = parseFloat(params.get('lat')), lon = parseFloat(params.get('lon'));
const observer = createObserver({
  studio: STUDIO,
  place: Number.isFinite(lat) && Number.isFinite(lon)
    ? { latDeg: lat, lonDeg: lon, place: params.get('place') || '', source: 'manual' }
    : undefined,
  date: params.get('time') || null,
  timeZone: params.get('tz') || undefined,
});

const quality = createQuality();

// --- 2. Scroll, camera rig, director ------------------------------------------------------------------------------
/** The 3D world once it exists (section 6), else null. */
let world = null;

const canvas = $('world');
const labelsEl = $('world-labels');
const windowEl = $('rose-window');

const rig = createRig({ side: observer.get().s, mode: store.get().layout, reducedMotion: store.get().reducedMotion });

/** Refit the ground stations to the copy columns (spec 2.13) whenever the layout was re-measured. */
function refit(S) {
  rig.setMode(S.layout);
  rig.fit({ w: S.vw, h: S.vh }, S.copyRights);
}
// createScroll measures at once and calls onRemeasure, which fits the rig before the first frame.
const scroll = createScroll({ store, canvas, onRemeasure: (S) => { refit(S); if (world) world.invalidate(); } });

const director = createDirector({ store, rig });

reducedMq.addEventListener('change', (e) => {
  store.set({ reducedMotion: e.matches });
  rig.setReducedMotion(e.matches);
});
contrastMq.addEventListener('change', (e) => store.set({ contrastMore: e.matches }));
observer.onChange((sky) => {
  if (sky.s !== rig.side) {
    rig.setSide(sky.s);
    refit(scroll.sample());
  }
});

// --- 3. The UI ------------------------------------------------------------------------------------------------------

// Named stars for the panel's "Bright stars above you now" without the world (the catalogue is imported lazily; the
// world chunk shares it). With the world, its projection is used instead.
const named = { cat: null, names: null, buf: [] };
const catalogStars = () => (named.cat ? computeNamedStars(observer.get(), named.cat, named.names, named.buf) : null);

const scrollTo = (target, opts) => scroll.scrollTo(target, opts);
const remeasure = () => scroll.remeasure();

const theme = initTheme({ store });
const header = initHeader({ store, observer, onMenu: (open) => scroll.lock(open), timeZone: params.get('tz') || undefined });
const sky = initSkyControls({ store, observer, getVisibleStars: catalogStars, studio: STUDIO, onLayoutChange: remeasure });
const tags = initStarTags({ store, observer, projectNamedStars: null });
const marquee = initMarquee({ store });
const symptoms = initSymptoms({ store });
const routes = initRoutes({ store, scrollTo, onLayoutChange: remeasure });
const method = initMethod({ store, scrollTo, onLayoutChange: remeasure });
const survey = initSurvey({ store, scrollTo, onLayoutChange: remeasure });
// The 3D figure of 03, 04 and 07 answers the pointer through those rows (spec 4 #15).
const figure = initFigurePointer({ observer, routes, method, survey, projectPoint: null });
const rose = initRoseDrag({ store, projectRose: null });
const contact = initContact({ store, scrollTo, onLayoutChange: remeasure });
const fallbackSky = initFallbackSky({ store, observer });
const plain = initPlainMap({ store, onDisable: disposeWorld, onEnable: () => scheduleWorld(true) });

// Print (review resp-10): closed <details> rows print only their summaries, so open them for the printout and close
// them again afterwards. The sky panel's own rows stay as they are (styles/print.css hides the panel).
const printOpened = [];
window.addEventListener('beforeprint', () => {
  for (const d of document.querySelectorAll('main details:not([open])')) {
    if (d.closest('.sky-panel')) continue;
    d.open = true;
    printOpened.push(d);
  }
});
window.addEventListener('afterprint', () => {
  for (const d of printOpened) d.open = false;
  printOpened.length = 0;
});

// --- 4. The first-load intro (spec 3.3) ---------------------------------------------------------------------------
const introWanted = !store.get().reducedMotion
  && readSession(STORAGE.intro) !== '1'
  && window.scrollY < innerHeight * 0.25
  && (!location.hash || location.hash === '#top');
director.planIntro(introWanted);
// The head script hid the poster's horizon rule for a planned intro; give it back when the intro will not play, and
// (in the loop) once it has played or was skipped.
if (!introWanted) html.classList.remove('intro-planned');
let introPlannedClass = introWanted && html.classList.contains('intro-planned');
const INTRO_SKIP_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
function skipIntro() {
  director.skipIntro();
  for (const type of INTRO_SKIP_EVENTS) window.removeEventListener(type, skipIntro, true);
}
if (introWanted) for (const type of INTRO_SKIP_EVENTS) window.addEventListener(type, skipIntro, { capture: true, passive: true });

// --- 5. The loop (spec 7.8) -------------------------------------------------------------------------------------------
let worldPendingReady = false;
let resolved = false;
let turning = false;

/** Footer handoff (spec 3.14): the SVG mark takes over once the canvas rose sits in #rose-window within 1 px. */
function updateHandoff(f, S) {
  let want = false;
  if (world && f.footer > 0.98 && S.window) {
    const r = world.projectRose();
    const cx = (S.window.x0 + S.window.x1) * 0.5, cy = (S.window.y0 + S.window.y1) * 0.5;
    want = Math.abs(r.x - cx) <= 1 && Math.abs(r.y - cy) <= 1;
  }
  if (want !== resolved) {
    resolved = want;
    if (windowEl) windowEl.classList.toggle('is-resolved', want);
  }
}

function onWorldReady() {
  html.classList.add('world-ready');
  window.__ready = true;
  // The intro plays once per session, from the hero only, after the 400 ms canvas fade-in.
  if (director.f.intro < 1) {
    if (scroll.sample().index === 0 && !store.get().reducedMotion) {
      writeSession(STORAGE.intro, '1');
      director.startIntro(0.4);
    } else {
      skipIntro();
    }
  }
}

/** The device pixel ratio the world was last sized for (review perf-01: zoom or a move to another screen). */
let seenRatio = devicePixelRatio;

ticker.lagSmoothing(0);   // no-op, documents the contract: deltaMs is the real gap, clamped below
ticker.add((time, deltaMs) => {
  if (document.hidden) return;
  // A devicePixelRatio change (zoom without a viewport change, dragging the window to a monitor of another density)
  // fires no reliable event: compare the ratio each tick (a plain property read, no layout) and re-measure.
  if (world && devicePixelRatio !== seenRatio) { seenRatio = devicePixelRatio; world.resize(); }
  const dt = Math.min(Math.max(deltaMs, 0) / 1000, 0.1);
  scroll.raf(time * 1000);
  const S = scroll.sample();
  const f = director.frame(time, dt, S);
  if (introPlannedClass && f.intro >= 1) { introPlannedClass = false; html.classList.remove('intro-planned'); }
  header.frame(f);
  method.frame(f);
  let rendered = false;
  if (world) {
    rendered = world.frame(f);
    if (rendered && worldPendingReady) { worldPendingReady = false; onWorldReady(); }
    updateHandoff(f, S);
    if (f.turning !== turning) { turning = f.turning; canvas.classList.toggle('is-turning', turning); }
  }
  // Ticks that rendered nothing teach the governor the display's own cadence (review perf-02), from the first tick on,
  // so a 30 Hz rAF is known before the intro renders continuously.
  if (!rendered) quality.idle(Math.max(deltaMs, 0));
  tags.frame(f);
  rose.frame(f);
  figure.frame(f);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ticker.sleep(); quality.pause(); }
  else { ticker.wake(); if (world) world.invalidate(); }
});

// --- 6. The world (lazy, spec 5.3) -------------------------------------------------------------------------------------
let booting = false;
// The canvas's context, watched here because it outlives each world (review: the Plain map switched on and off during
// a context loss built a world on the lost context, which failed with a console error and left the page 2D).
let canvasLost = false, bootOnRestore = false;

function setProjectors(w) {
  tags.setProjector(w ? w.projectNamedStars : null, w ? w.projectDir : null);
  rose.setProjector(w ? w.projectRose : null);
  figure.setProjector(w ? w.projectPoint : null);
  sky.setStarSource(w ? w.projectNamedStars : catalogStars);
}

function disposeWorld() {
  html.classList.remove('intro-planned');   // the poster's rule returns whenever the 3D goes
  html.classList.remove('world-lost');      // no world waits for a restore now (the fallback classes show the 2D)
  bootOnRestore = false;
  if (!world) return;
  setProjectors(null);
  world.dispose();
  world = null;
  worldPendingReady = false;
  html.classList.remove('world-ready');
  if (resolved) { resolved = false; if (windowEl) windowEl.classList.remove('is-resolved'); }
  if (turning) { turning = false; canvas.classList.remove('is-turning'); }
}

const blocked = () => html.classList.contains('no-webgl') || html.classList.contains('plain-map') || !canvas;

if (canvas) {
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvasLost = true; }, false);
  canvas.addEventListener('webglcontextrestored', () => {
    canvasLost = false;
    if (!bootOnRestore) return;
    bootOnRestore = false;
    html.classList.remove('world-lost');
    bootWorld();
  }, false);
}
/** The context is lost: show the 2D figures (as during any loss) and boot once it is restored. */
function bootAfterRestore() {
  bootOnRestore = true;
  html.classList.add('world-lost');
}

async function bootWorld() {
  if (world || booting || blocked()) return;
  if (canvasLost) { bootAfterRestore(); return; }
  booting = true;
  // Bake the base height field in its own idle callback while the world chunk downloads, so ground.js's
  // getField('base') inside createWorld is a cache hit instead of the largest slice of the boot long task. Placed after
  // the blocked() check so Plain-map and no-webgl visitors never fetch three; if the idle callback has not fired by the
  // time createWorld runs, ground.js bakes the field inline as before. Failure is harmless (the world import reports).
  import('./world/terrain.js').then((t) => t.prebakeFields(['base'])).catch(() => {});
  try {
    const { createWorld } = await import('./world/index.js');
    if (blocked()) return;
    if (canvasLost) { bootAfterRestore(); return; }
    const w = await createWorld({
      canvas,
      labelsEl,
      store,
      observer,
      quality,
      allowSoftware: params.has('swgl'),
      onLost: () => { setProjectors(null); },
      onRestored: () => { if (world) setProjectors(world); },
      onFatal: () => { disposeWorld(); window.__ready = true; },
    });
    if (blocked()) { w.dispose(); return; }
    world = w;
    setProjectors(world);
    worldPendingReady = true;
  } catch (e) {
    // No usable WebGL2 (software rendering refused, or context creation failed): the complete 2D fallback.
    console.info('[anduril] 3D sky unavailable; showing the plain map.', e && e.message ? e.message : e);
    html.classList.add('no-webgl');
    html.classList.remove('intro-planned');
    window.__ready = true;
  } finally {
    booting = false;
  }
}

/** Load the star catalogue for the panel list (shared with the world chunk), then refresh the list. */
function loadCatalogue() {
  Promise.all([import('./astro/catalog.js'), import('./data/star-names.js')]).then(([c, n]) => {
    named.cat = c.catalog();
    named.names = n.matchStarNames(named.cat);
    if (!world) sky.refresh();
  }).catch(() => { /* the list stays empty; nothing essential depends on it */ });
}

/** After `load` + idle (or at once, for the Plain map switch turning the 3D back on). */
function scheduleWorld(now = false) {
  if (blocked()) { html.classList.remove('intro-planned'); window.__ready = true; return; }
  if (now) { bootWorld(); return; }
  const idle = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1200 }) : setTimeout(fn, 200));
  idle(() => bootWorld());
}

function afterLoad() {
  const idle = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1200 }) : setTimeout(fn, 200));
  idle(loadCatalogue);
  scheduleWorld();
}
if (document.readyState === 'complete') afterLoad();
else window.addEventListener('load', afterLoad, { once: true });

window.addEventListener('resize', () => {
  rig.setMode(layoutMode(innerWidth, innerHeight));
  if (world) world.resize();
}, { passive: true });

// --- dev / QA hooks ---------------------------------------------------------------------------------------------------
if (import.meta.env.DEV || params.has('debug')) {
  window.__anduril = {
    store, observer, quality, rig, scroll, director, theme, header, sky, tags, marquee, symptoms, routes, method,
    survey, figure, rose, contact, fallbackSky, plain,
    get world() { return world; },
    get f() { return director.f; },
  };
}
