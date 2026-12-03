// createWorld(): the renderer, the shared context, the module registry, the shared uniforms written from the
// FrameState, the camera, render-on-demand, resize, context loss and disposal (spec 2.2, 2.3, 5.3, 7.3).
//
// Usage (main.js):
//   const { createWorld } = await import('./world/index.js');          // lazy: loads three and the star data
//   const world = await createWorld({ canvas, labelsEl, store, observer, quality });
//   each tick: world.frame(frameState);                                 // renders only when something changed
//   on resize: world.resize();                                          // measures the canvas, applies the touch rule
//   Plain map: world.dispose();                                         // every GL object it made, three's own included
//
// Module contract (spec 7.3). Every 3D module exports one factory `create<Name>(ctx)` returning:
//   { object3d, parent: 'eq'|'scene', update(t, dt, f), setTheme(n), setQuality?(q), dispose() }
// plus these optional hooks, called by this file when they exist:
//   onSky(sky, reason)   the observer changed (time, place, or the 30 s tick); ctx.sky is already updated
//   setSide(s)           the traverse side flipped (the observer changed hemisphere); ctx.s is already updated
//   resize(view)         the drawing buffer changed; ctx.view = { w, h, dpr } is already updated
// Modules are pure functions of (FrameState, ctx.sky): update() runs only on frames that render. A module that needs
// another frame for its own reasons (e.g. a height field finished baking) calls ctx.invalidate().
// Each module sets its own renderOrder (spec 2.2) and frustumCulled = false where needed.
//
// Labels: when world/labels.js exists and a labelsEl is given, createWorld calls createLabels(ctx, labelsEl) and then
// labels.update(f) on every rendered frame, after the camera is applied; the labels module reads f.labels itself
// (ctx.projectPoint / ctx.projectDir project its anchors). A change in f.labels (id, text, visible, anchor, offset,
// pinned x, align, className, maxX) makes the frame dirty.
//
// Shared uniforms: every material whose shader includes COMMON (glsl/common.js) spreads all of ctx.u. This file writes
// them on each rendered frame (uRes, uDpr, uNight, uNightSpread, uCalm, uPineRect (inset 24 CSS px), the feathers,
// uCalmStrength, uInkGain, uIntro, uMisreg, uMisregPx, uShear, the gilt slot, uFooter); the palette is constant.

import * as THREE from './three.js';
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Color, Vector3, SRGBColorSpace, NoToneMapping, ColorManagement,
} from './three.js';
import { LAYOUT, SCREEN, sheetBearing } from './layout.js';
import { createPalette } from './palette.js';
import { createUniforms, CALM_SLOTS, PINE_SLOTS } from './uniforms.js';
import { catalog } from '../astro/catalog.js';
import { matchStarNames } from '../data/star-names.js';
import { createQuality } from '../core/quality.js';
import { createObserver } from '../astro/observer.js';
import { STORAGE } from '../config.js';

ColorManagement.enabled = true;

const D2R = Math.PI / 180;

/**
 * The 3D modules in draw order (spec 2.2). `id` is what dev.html?modules= takes; `file` lives in src/world/.
 * @type {ReadonlyArray<{ id: string, file: string, factory: string, renderOrder: number }>}
 */
export const MODULES = Object.freeze([
  { id: 'sky', file: 'sky.js', factory: 'createSky', renderOrder: -100 },
  { id: 'constellations', file: 'constellations.js', factory: 'createConstellations', renderOrder: -95 },
  { id: 'stars', file: 'stars.js', factory: 'createStars', renderOrder: -90 },
  { id: 'sunmoon', file: 'sun-moon.js', factory: 'createSunMoon', renderOrder: -85 },
  { id: 'ground', file: 'ground.js', factory: 'createGround', renderOrder: -50 },
  { id: 'instrument', file: 'instrument.js', factory: 'createInstrument', renderOrder: -40 },
  { id: 'markers', file: 'markers.js', factory: 'createMarkers', renderOrder: -20 },
].map(Object.freeze));

/** Accepted aliases for module ids. */
const ALIASES = { 'sun-moon': 'sunmoon', sun: 'sunmoon', moon: 'sunmoon', figures: 'constellations' };

// The module files that exist at build (or dev transform) time, imported eagerly: they ship inside this (already lazy)
// world chunk, so the boot is one request stage instead of three (world chunk → module chunks → labels). A file that
// has not been written yet is simply absent from this map, so the world (and the harness) mounts whatever exists.
// The modules have no top-level side effects; a module that threw at import time would fail this whole chunk (main.js
// then shows the plain map) rather than be reported as missing.
const LOADERS = import.meta.glob([
  './sky.js', './constellations.js', './stars.js', './sun-moon.js', './ground.js', './instrument.js', './markers.js',
  './labels.js',
], { eager: true });

/**
 * Resolve module ids to factories (from the eagerly imported module map). Missing files and missing exports are
 * reported, not thrown. Async for the harness and createWorld, which await it.
 * @param {string[]} [ids] module ids (MODULES ids or aliases; 'all' or undefined = every module), in any order
 * @returns {Promise<{ factories: { id: string, create: Function }[], missing: { id: string, file: string, reason: string }[] }>}
 *   factories come back in draw order.
 */
export async function loadModuleFactories(ids) {
  const want = !ids || ids.includes('all') ? MODULES.map((m) => m.id) : ids.map((id) => ALIASES[id] || id);
  const factories = [], missing = [];
  for (const id of want) {
    const def = MODULES.find((m) => m.id === id);
    if (!def) { missing.push({ id, file: `${id}.js`, reason: 'unknown module id' }); continue; }
    const mod = LOADERS[`./${def.file}`];
    if (!mod) { missing.push({ id, file: def.file, reason: 'not written yet' }); continue; }
    const create = mod[def.factory];
    if (typeof create !== 'function') { missing.push({ id, file: def.file, reason: `no export ${def.factory}()` }); continue; }
    factories.push({ id, create });
  }
  const order = (id) => MODULES.findIndex((m) => m.id === id);
  factories.sort((a, b) => order(a.id) - order(b.id));
  return { factories, missing };
}

/** The labels module factory (world/labels.js), or null when the file does not exist yet. */
function loadLabels() {
  const mod = LOADERS['./labels.js'];
  return mod && typeof mod.createLabels === 'function' ? mod.createLabels : null;
}

function readLosses() {
  try { return +(sessionStorage.getItem(STORAGE.glLosses) || 0) || 0; } catch (e) { return 0; }
}
function writeLosses(n) {
  try { sessionStorage.setItem(STORAGE.glLosses, String(n)); } catch (e) { /* storage blocked */ }
}

// three's WebGLRenderer makes GL objects for itself (WebGLState's four 1 × 1 placeholder textures and three scratch
// framebuffers) when it is constructed and again on a context restore, and renderer.dispose() never deletes them. The
// canvas and its context outlive the renderer (main.js reuses them for the next world after a Plain map round trip), so
// createWorld records them and dispose() deletes them (review perf-04).
const GL_PAIRS = [
  ['createTexture', 'deleteTexture'], ['createFramebuffer', 'deleteFramebuffer'], ['createRenderbuffer', 'deleteRenderbuffer'],
  ['createBuffer', 'deleteBuffer'], ['createVertexArray', 'deleteVertexArray'],
];

/**
 * Record every GL object created on `gl` into `into` (flat: deleteName, object, …) until the returned stop() runs. The
 * create methods are shadowed on this context instance only; the prototype is untouched.
 * @param {WebGL2RenderingContext} gl
 * @param {Array} into
 * @returns {() => void} stop
 */
function recordGL(gl, into) {
  const proto = Object.getPrototypeOf(gl);
  for (const [create, del] of GL_PAIRS) {
    gl[create] = function () {
      const o = proto[create].apply(gl, arguments);
      if (o) into.push(del, o);
      return o;
    };
  }
  return () => { for (const [create] of GL_PAIRS) delete gl[create]; };
}

/**
 * @typedef {object} WorldContext   (spec 7.3) built once and passed to every module factory
 * @property {typeof THREE} THREE         world/three.js namespace
 * @property {WebGLRenderer} renderer
 * @property {Scene} scene
 * @property {PerspectiveCamera} camera   rotation.order 'YXZ'; position, rotation, fov and lens shift set every frame
 * @property {Group} eqGroup              matrixAutoUpdate = false; matrix = equatorialToHorizon(lat, lst)
 * @property {{ t: number, dt: number }} clock   seconds
 * @property {'high'|'medium'|'low'} tier
 * @property {import('../core/quality.js').TierConfig} q   { dprCap, budget, magLimit, milkyWay, msaa, lineWidth, … }
 * @property {Record<string, Color>} palette   linear THREE.Colors (world/palette.js)
 * @property {import('./uniforms.js').SharedUniforms} u   shared uniforms (spread ALL of them into materials that use COMMON)
 * @property {import('../astro/observer.js').SkyState} sky   live SkyState (same object as observer.get())
 * @property {ReturnType<typeof catalog>} cat   catalog()
 * @property {import('../data/star-names.js').NamedStar[]} names   matched named stars
 * @property {typeof LAYOUT} layout
 * @property {(k: number, s?: number) => number} sheetBearing   bearing of sheet k (s defaults to ctx.s)
 * @property {number} s                   +1 / -1 traverse side
 * @property {{ w: number, h: number, dpr: number }} view   canvas CSS size and the pixel ratio in use
 * @property {() => void} invalidate      request a render on the next frame
 * @property {(x:number,y:number,z:number,out?:{x:number,y:number,visible:boolean}) => {x:number,y:number,visible:boolean}} projectPoint
 *           world point → viewport CSS px with the current camera (pass `out` to avoid sharing the scratch object)
 * @property {(d:ArrayLike<number>,out?:{x:number,y:number,visible:boolean}) => {x:number,y:number,visible:boolean}} projectDir
 *           world direction (sky object, at infinity) → viewport CSS px; visible = in front of the camera and on the canvas
 * @property {object|null} store          core/state.js store (read-only for modules)
 * @property {object} observer            astro/observer.js (read-only for modules)
 * @property {HTMLElement|null} labelsEl  #world-labels
 */

/**
 * Create the world.
 * @param {object} opts
 * @param {HTMLCanvasElement} opts.canvas        #world
 * @param {HTMLElement} [opts.labelsEl]          #world-labels (labels are skipped without it or without labels.js)
 * @param {object} [opts.store]                  core/state.js store (contrastMore is read from it)
 * @param {object} [opts.observer]               astro/observer.js instance (default: a new createObserver())
 * @param {object} [opts.quality]                core/quality.js instance (default: createQuality())
 * @param {Array<Function|{id:string,create:Function}>} [opts.modules]  module factories to mount, in draw order;
 *        default: every module of MODULES that exists (loaded lazily)
 * @param {boolean} [opts.allowSoftware=false]   create the context even on software GL (dev harness / QA only);
 *        otherwise failIfMajorPerformanceCaveat is set and createWorld rejects on software GL
 * @param {boolean} [opts.governor=true]         feed the quality governor on continuously rendered frames
 * @param {boolean} [opts.compile=true]          await renderer.compileAsync before resolving
 * @param {(losses: number) => void} [opts.onLost]       a WebGL context loss happened (html.world-lost is set)
 * @param {() => void} [opts.onRestored]                 the context came back and the world was rebuilt
 * @param {() => void} [opts.onFatal]                    second loss in this session: html.no-webgl is set; dispose the world
 * @returns {Promise<World>}
 *
 * @typedef {object} World
 * @property {WorldContext} ctx
 * @property {(f: import('../core/frame.js').FrameState) => boolean} frame
 *           Write the shared uniforms, apply the camera, update modules and labels, and render, but only when the
 *           FrameState (or the sky, the size, or an invalidate()) changed since the last render. Returns true if it rendered.
 * @property {(view?: {w?:number,h?:number,dpr?:number}) => boolean} resize
 *           Resize to `view` (CSS px; default: the canvas's CSS box). On touch devices a change of height alone up to
 *           120 px is ignored, unless window.devicePixelRatio changed since the last resize. dpr defaults to
 *           quality.dpr(w, h), which reads the live ratio. Returns true if the size changed. main.js calls it on
 *           window resize and when it sees devicePixelRatio change (zoom, a monitor of another density).
 * @property {(q: import('../core/quality.js').TierConfig) => void} setQuality   apply a tier config (modules + DPR)
 * @property {() => {x:number,y:number,r:number,visible:boolean}} projectRose
 *           Rose centre in viewport CSS px and its radius (the W tip circle, r = 3.92) in px. Reused object.
 * @property {() => Array<{index:number,name:string,x:number,y:number,visible:boolean,alt:number,az:number,mag:number}>} projectNamedStars
 *           Every matched named star projected with the current camera (CSS px; alt/az in radians). Reused array and objects.
 *           visible = in front of the camera, inside the canvas and above the horizon.
 * @property {(dir: ArrayLike<number>, out?: object) => {x:number,y:number,visible:boolean}} projectDir
 *           A world direction (sky object) to CSS px, projected at infinity from the camera's rotation.
 * @property {(x:number,y:number,z:number, out?: object) => {x:number,y:number,visible:boolean}} projectPoint
 *           A world point to CSS px.
 * @property {() => void} invalidate
 * @property {() => {calls:number,triangles:number,points:number,renders:number,dpr:number,tier:string}} info
 * @property {(opts?: {releaseContext?: boolean}) => void} dispose
 *           Release modules, listeners and the renderer, delete the GL objects three's renderer made for itself (its
 *           placeholder textures and scratch framebuffers, which renderer.dispose() keeps), and shrink the canvas's
 *           drawing buffer to 1 × 1 (the canvas and its context can be reused by the next createWorld, and a Plain map
 *           round trip returns to the same live GL object counts; review perf-04). releaseContext instead forces the
 *           WebGL context loss (the canvas can then not be reused: replace it before creating a new world).
 */
export async function createWorld(opts) {
  const canvas = opts.canvas;
  if (!canvas) throw new Error('createWorld: canvas is required');
  const store = opts.store || null;
  const quality = opts.quality || createQuality();
  const observer = opts.observer || createObserver();
  const ownObserver = !opts.observer;
  const html = typeof document !== 'undefined' ? document.documentElement : null;

  // --- renderer (spec 2.3) -------------------------------------------------------------------------------------
  let renderer;
  /** GL objects three's renderer made for itself (flat: deleteName, object, …); deleted by dispose(). */
  const own = [];
  let stopRecording = null;
  // three asks the canvas for its context inside the constructor and creates its own objects right after: shadow
  // getContext on this canvas for the constructor's duration so they are recorded from the first one.
  const getContext = Object.getPrototypeOf(canvas).getContext;
  canvas.getContext = function () {
    const gl = getContext.apply(canvas, arguments);
    if (gl && !stopRecording) stopRecording = recordGL(gl, own);
    return gl;
  };
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: !!quality.q.msaa && !quality.coarse,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: !opts.allowSoftware,
    });
  } catch (e) {
    if (ownObserver) observer.dispose();
    throw new Error(`createWorld: WebGL2 unavailable (${e && e.message ? e.message : e})`);
  } finally {
    delete canvas.getContext;
    if (stopRecording) { stopRecording(); stopRecording = null; }
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.info.autoReset = true;
  quality.refine(renderer);

  const scene = new Scene();
  scene.matrixWorldAutoUpdate = true;
  const camera = new PerspectiveCamera(50, 16 / 10, LAYOUT.NEAR, LAYOUT.FAR);
  camera.rotation.order = 'YXZ';
  const eqGroup = new Group();
  eqGroup.name = 'eqGroup';
  eqGroup.matrixAutoUpdate = false;
  scene.add(eqGroup);

  const palette = createPalette();
  const u = createUniforms(palette);
  const cat = catalog();
  const names = matchStarNames(cat);
  const sky = observer.get();

  let dirty = true;
  const ctx = {
    THREE,
    renderer, scene, camera, eqGroup,
    clock: { t: 0, dt: 0 },
    tier: quality.tier,
    q: quality.q,
    palette,
    u,
    sky,
    cat,
    names,
    layout: LAYOUT,
    sheetBearing: (k, s) => sheetBearing(k, s === undefined ? ctx.s : s),
    s: sky.s,
    view: { w: 1, h: 1, dpr: 1 },
    invalidate: () => { dirty = true; },
    projectPoint: (x, y, z, out) => projectPoint(x, y, z, out),
    projectDir: (d, out) => projectDir(d, out),
    store,
    observer,
    labelsEl: opts.labelsEl || null,
  };

  // --- state ---------------------------------------------------------------------------------------------------
  let disposed = false, lost = false, permanentLoss = false;
  let losses = readLosses();
  let renders = 0, renderedLast = false;
  let lastNight = -1;
  const clearColor = new Color();
  /** @type {{ id: string, m: object }[]} */
  let mounted = [];
  let labels = null;

  // --- the eqGroup and the side ----------------------------------------------------------------------------------
  function applySky() {
    const m = sky.eqToHor;
    eqGroup.matrix.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    eqGroup.matrixWorldNeedsUpdate = true;
  }
  applySky();

  const offSky = observer.onChange((st, reason) => {
    if (disposed) return;
    applySky();
    if (st.s !== ctx.s) {
      ctx.s = st.s;
      for (const { m } of mounted) if (typeof m.setSide === 'function') m.setSide(ctx.s);
    }
    for (const { m } of mounted) if (typeof m.onSky === 'function') m.onSky(st, reason);
    dirty = true;
  });

  // uCalmStrength follows prefers-contrast: more, which can change while the page is idle.
  const offStore = store && typeof store.subscribe === 'function'
    ? store.subscribe((st, keys) => { if (keys.indexOf('contrastMore') >= 0) dirty = true; })
    : null;

  // --- size ----------------------------------------------------------------------------------------------------
  let sized = false;
  let lastRatio = 0;   // the raw window.devicePixelRatio at the last accepted resize (not the budgeted ctx.view.dpr)
  function resize(view = {}) {
    if (disposed) return false;
    const w = Math.max(1, Math.round(view.w || canvas.clientWidth || (typeof innerWidth !== 'undefined' ? innerWidth : 1)));
    const h = Math.max(1, Math.round(view.h || canvas.clientHeight || (typeof innerHeight !== 'undefined' ? innerHeight : 1)));
    // Touch rule (spec 2.3): ignore address-bar jumps (same width, height within 120 CSS px), unless the device pixel
    // ratio itself changed (zoom, another screen; review perf-01). The raw ratio is compared, not quality.dpr(w, h):
    // where the pixel budget binds, the budgeted ratio moves with the height and would defeat the rule.
    const ratio = (typeof devicePixelRatio === 'number' && devicePixelRatio > 0) ? devicePixelRatio : 1;
    if (sized && quality.coarse && w === ctx.view.w && Math.abs(h - ctx.view.h) <= SCREEN.TOUCH_RESIZE_DH
      && ratio === lastRatio && !view.force) return false;
    const dpr = view.dpr || quality.dpr(w, h);
    if (sized && w === ctx.view.w && h === ctx.view.h && dpr === ctx.view.dpr) { lastRatio = ratio; return false; }
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    ctx.view.w = w; ctx.view.h = h; ctx.view.dpr = dpr;
    sized = true;
    lastRatio = ratio;
    for (const { m } of mounted) if (typeof m.resize === 'function') m.resize(ctx.view);
    dirty = true;
    return true;
  }

  // --- shared uniforms from the FrameState (spec 2.4) ----------------------------------------------------------
  function writeRect(vec, r, inset, bh, dpr) {
    if (r && r.x1 - r.x0 > 2 * inset && r.y1 - r.y0 > 2 * inset) {
      vec.set((r.x0 + inset) * dpr, bh - (r.y1 - inset) * dpr, (r.x1 - inset) * dpr, bh - (r.y0 + inset) * dpr);
    } else {
      vec.set(0, 0, 0, 0);
    }
  }

  function writeUniforms(f) {
    const dpr = ctx.view.dpr, bw = canvas.width, bh = canvas.height;
    u.uRes.value.set(bw, bh);
    u.uDpr.value = dpr;
    u.uNight.value = f.night;
    u.uNightSpread.value = f.reducedMotion ? 0 : SCREEN.NIGHT_SPREAD;
    const calm = f.calm || EMPTY, pine = f.pine || EMPTY;
    for (let i = 0; i < CALM_SLOTS; i++) writeRect(u.uCalm.value[i], calm[i], 0, bh, dpr);
    for (let i = 0; i < PINE_SLOTS; i++) writeRect(u.uPineRect.value[i], pine[i], SCREEN.PINE_INSET, bh, dpr);
    u.uCalmFeather.value = SCREEN.CALM_FEATHER * dpr;
    u.uPineFeather.value = SCREEN.PINE_FEATHER * dpr;
    const more = !!(store && store.get().contrastMore);
    u.uCalmStrength.value = more ? SCREEN.CALM_STRENGTH_MORE : SCREEN.CALM_STRENGTH;
    u.uInkGain.value = more ? 0.5 : 1;   // sky ink at 50 % globally under prefers-contrast: more (spec 6.7)
    u.uIntro.value = f.intro;
    u.uMisreg.value = f.misreg;
    u.uMisregPx.value.set(SCREEN.MISREG_PX[0] * f.misreg * dpr, SCREEN.MISREG_PX[1] * f.misreg * dpr);
    u.uShear.value = f.shear;
    const g = f.gilt;
    u.uGiltSun.value = g ? g.sun : 0;
    u.uGiltBearing.value = g ? g.bearing : 0;
    u.uGiltRoute.value = g ? g.route : 0;
    u.uGiltMethod.value = g ? g.method : 0;
    u.uFooter.value = f.footer;
  }

  // --- camera (spec 2.13) --------------------------------------------------------------------------------------
  function applyCamera(cam) {
    const az = cam.az * D2R, W = ctx.view.w, H = ctx.view.h;
    camera.rotation.set(cam.pitch * D2R, -az, 0);
    camera.position.set(-Math.sin(az) * cam.dist, cam.height, Math.cos(az) * cam.dist);
    camera.fov = cam.fov;
    camera.aspect = W / H;
    camera.setViewOffset(W, H, (0.5 - cam.sx) * W, (0.5 - cam.sy) * H, W, H); // also updates the projection matrix
    camera.updateMatrixWorld(true);
  }

  // --- change detection (no allocation) ------------------------------------------------------------------------
  const snapNums = new Float64Array(320);
  const snapStrs = [];
  let sn = 0, ss = 0, changed = false;
  const num = (v) => {
    const x = typeof v === 'number' ? v : v ? 1 : 0;
    const o = snapNums[sn];
    if (o !== x && !(o !== o && x !== x)) { snapNums[sn] = x; changed = true; }
    sn++;
  };
  const str = (v) => {
    if (snapStrs[ss] !== v) { snapStrs[ss] = v; changed = true; }
    ss++;
  };
  const rect = (r) => { if (r) { num(r.x0); num(r.y0); num(r.x1); num(r.y1); } else { num(0); num(0); num(0); num(0); } };
  const arr = (a, n) => { for (let i = 0; i < n; i++) num(a ? a[i] : 0); };
  const vec3 = (a) => { if (a) { num(a[0]); num(a[1]); num(a[2]); } else { num(NaN); num(NaN); num(NaN); } };

  /** Compare every render-relevant field of f with the previous frame; true when anything changed. */
  function frameChanged(f) {
    sn = 0; ss = 0; changed = false;
    num(f.index); num(f.w); num(f.p); num(f.reducedMotion); str(f.layout);
    const c = f.cam; num(c.az); num(c.pitch); num(c.dist); num(c.height); num(c.fov); num(c.sx); num(c.sy);
    num(f.night); num(f.intro);
    const calm = f.calm || EMPTY, pine = f.pine || EMPTY;
    num(calm.length); for (let i = 0; i < CALM_SLOTS; i++) rect(calm[i]);
    num(pine.length); for (let i = 0; i < PINE_SLOTS; i++) rect(pine[i]);
    num(f.charted); num(f.misreg); num(f.shear); num(f.stall);
    if (f.terrain) { str(f.terrain.a); str(f.terrain.b); num(f.terrain.mix); }
    if (f.bearings) { num(f.bearings.alpha); num(f.bearings.active); arr(f.bearings.draw, 6); }
    if (f.method) { const m = f.method; num(m.alpha); num(m.active); arr(m.signed, 5); num(m.progress); num(m.loop); }
    num(f.meridian);
    if (f.survey) { num(f.survey.mix); arr(f.survey.scores, 5); num(f.survey.focus); }
    num(f.rose ? f.rose.angle : 0);
    if (f.contact) { const k = f.contact; num(k.alpha); num(k.legs); num(k.done); num(k.symbol); }
    num(f.footer);
    if (f.gilt) { num(f.gilt.sun); num(f.gilt.bearing); num(f.gilt.route); num(f.gilt.method); }
    num(f.starHover);
    const labs = f.labels || EMPTY, nl = Math.min(labs.length, 12);
    num(nl);
    for (let i = 0; i < nl; i++) {
      const l = labs[i];
      str(l.id); str(l.text); num(l.visible); vec3(l.world); vec3(l.dir);
      num(l.offset ? l.offset[0] : 0); num(l.offset ? l.offset[1] : 0);
      // The pinned x, the alignment, the classes and the free band's right bound (the live time label moves with the
      // pointer, slides clear of an open card, and its fade is a class: CSS fades it, so its fade costs two rendered
      // frames, spec 4 #2).
      num(l.x); num(l.align ? l.align[0] : 0); num(l.align ? l.align[1] : 1); str(l.className || ''); num(l.maxX);
    }
    return changed;
  }

  // --- modules -------------------------------------------------------------------------------------------------
  let factories = null;
  async function resolveFactories() {
    if (opts.modules) {
      return opts.modules.map((e, i) => (typeof e === 'function' ? { id: e.name || `module${i}`, create: e } : e));
    }
    const { factories: list, missing } = await loadModuleFactories();
    for (const m of missing) if (m.reason !== 'not written yet') console.warn(`[world] module ${m.file} skipped: ${m.reason}`);
    return list;
  }

  function mountAll() {
    mounted = [];
    for (const { id, create } of factories) {
      let m;
      try {
        m = create(ctx);
      } catch (e) {
        console.error(`[world] module ${id} failed to initialise:`, e);
        continue;
      }
      if (!m || !m.object3d) { console.error(`[world] module ${id} returned no object3d`); continue; }
      (m.parent === 'eq' ? eqGroup : scene).add(m.object3d);
      if (typeof m.setQuality === 'function') m.setQuality(ctx.q);
      mounted.push({ id, m });
    }
    lastNight = -1;
    dirty = true;
  }

  function unmountAll() {
    for (const { id, m } of mounted) {
      if (m.object3d && m.object3d.parent) m.object3d.parent.remove(m.object3d);
      try { if (typeof m.dispose === 'function') m.dispose(); } catch (e) { console.error(`[world] module ${id} dispose failed:`, e); }
    }
    mounted = [];
  }

  factories = await resolveFactories();
  resize();
  mountAll();
  const createLabels = ctx.labelsEl ? loadLabels() : null;
  if (createLabels) {
    try { labels = createLabels(ctx, ctx.labelsEl); } catch (e) { console.error('[world] labels failed to initialise:', e); labels = null; }
  }

  /** Compile every material before the first frame (spec 5.3): async where KHR_parallel_shader_compile exists. */
  async function compileScene() {
    try {
      if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
      else renderer.compile(scene, camera);
    } catch (e) {
      console.error('[world] shader compilation failed:', e);
    }
  }

  // A neutral camera for compilation: station 01, wide.
  applyCamera({ az: 90, pitch: 14.5, dist: 0, height: LAYOUT.EYE_HEIGHT, fov: 50, sx: 0.68, sy: 0.5 });
  if (opts.compile !== false) await compileScene();

  // --- context loss (spec 2.3) ---------------------------------------------------------------------------------
  function onContextLost(e) {
    e.preventDefault();
    if (disposed) return;
    lost = true;
    losses += 1;
    writeLosses(losses);
    // Release every module now: deleting GL objects on a lost context is a silent no-op, whereas deleting them after
    // the restore (when three has re-initialised its managers) would touch objects of the old context.
    unmountAll();
    if (labels) { try { labels.dispose(); } catch (err) { /* ignore */ } labels = null; }
    // The same for the renderer's own objects (review perf-04). three makes new ones in its restore handler, which runs
    // before ours (it was registered first): record from now until onContextRestored.
    const gl = renderer.getContext();
    for (let i = 0; i < own.length; i += 2) gl[own[i]](own[i + 1]);
    own.length = 0;
    if (!stopRecording) stopRecording = recordGL(gl, own);
    if (html) html.classList.add('world-lost');
    if (losses >= 2) {
      permanentLoss = true;
      if (html) html.classList.add('no-webgl');
      if (typeof opts.onFatal === 'function') opts.onFatal();
    }
    if (typeof opts.onLost === 'function') opts.onLost(losses);
  }
  async function onContextRestored() {
    if (stopRecording) { stopRecording(); stopRecording = null; }
    if (disposed || permanentLoss) return;
    // three re-initialises its GL state on restore; mount every module afresh so all GPU resources are recreated.
    mountAll();
    if (createLabels) { try { labels = createLabels(ctx, ctx.labelsEl); } catch (e) { labels = null; } }
    await compileScene();
    lost = false;
    dirty = true;
    if (html) html.classList.remove('world-lost');
    if (typeof opts.onRestored === 'function') opts.onRestored();
  }
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  console.info(`[world] ${quality.describe()}; modules: ${mounted.map((x) => x.id).join(', ') || 'none'}`);

  // --- projection helpers --------------------------------------------------------------------------------------
  const v3 = new Vector3(), fwd = new Vector3();
  const tmpOut = { x: 0, y: 0, visible: false };
  function toScreen(v, out) {
    // v: a world point already projected to NDC by Vector3.project
    out.x = (v.x * 0.5 + 0.5) * ctx.view.w;
    out.y = (-v.y * 0.5 + 0.5) * ctx.view.h;
    return out;
  }
  function inView(out) {
    return out.x >= 0 && out.y >= 0 && out.x <= ctx.view.w && out.y <= ctx.view.h;
  }
  function projectPoint(x, y, z, out = tmpOut) {
    camera.getWorldDirection(fwd);
    v3.set(x - camera.position.x, y - camera.position.y, z - camera.position.z);
    const ahead = v3.dot(fwd) > LAYOUT.NEAR;
    v3.set(x, y, z).project(camera);
    toScreen(v3, out);
    out.visible = ahead && inView(out);
    return out;
  }
  function projectDir(d, out = tmpOut) {
    camera.getWorldDirection(fwd);
    const ahead = d[0] * fwd.x + d[1] * fwd.y + d[2] * fwd.z > 1e-3;
    v3.set(camera.position.x + d[0], camera.position.y + d[1], camera.position.z + d[2]).project(camera);
    toScreen(v3, out);
    out.visible = ahead && inView(out);
    return out;
  }

  const rose = { x: 0, y: 0, r: 0, visible: false };
  const roseTmp = { x: 0, y: 0, visible: false };
  function projectRose() {
    projectPoint(0, LAYOUT.INSTRUMENT_Y, 0, rose);
    let r = 0;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      projectPoint(Math.sin(a) * LAYOUT.ROSE_TIP.W, LAYOUT.INSTRUMENT_Y, -Math.cos(a) * LAYOUT.ROSE_TIP.W, roseTmp);
      const d = Math.hypot(roseTmp.x - rose.x, roseTmp.y - rose.y);
      if (d > r) r = d;
    }
    rose.r = r;
    return rose;
  }

  const starList = names.map((n) => ({ index: n.index, name: n.name, x: 0, y: 0, visible: false, alt: 0, az: 0, mag: n.mag }));
  const dir = [0, 0, 0];
  function projectNamedStars() {
    const m = sky.eqToHor, P = cat.positions;
    for (let i = 0; i < starList.length; i++) {
      const s = starList[i], k = s.index * 3;
      const x = P[k], y = P[k + 1], z = P[k + 2];
      dir[0] = m[0] * x + m[1] * y + m[2] * z;
      dir[1] = m[3] * x + m[4] * y + m[5] * z;
      dir[2] = m[6] * x + m[7] * y + m[8] * z;
      s.alt = Math.asin(Math.max(-1, Math.min(1, dir[1])));
      const az = Math.atan2(dir[0], -dir[2]);
      s.az = az < 0 ? az + Math.PI * 2 : az;
      projectDir(dir, s);
      s.visible = s.visible && s.alt > 0;
    }
    return starList;
  }

  // --- quality -------------------------------------------------------------------------------------------------
  function setQuality(q) {
    if (disposed || !q) return;
    ctx.q = q;
    ctx.tier = q.name;
    for (const { m } of mounted) if (typeof m.setQuality === 'function') m.setQuality(q);
    resize({ w: ctx.view.w, h: ctx.view.h, force: true });
    dirty = true;
  }

  // --- the frame -----------------------------------------------------------------------------------------------
  function frame(f) {
    if (disposed || lost || !f) return false;
    ctx.clock.t = f.t || 0;
    ctx.clock.dt = f.dt || 0;
    if (frameChanged(f)) dirty = true;
    if (!dirty) {
      if (renderedLast) quality.pause();
      renderedLast = false;
      return false;
    }
    dirty = false; // modules may invalidate() again during update for one more frame

    writeUniforms(f);
    applyCamera(f.cam);
    if (f.night !== lastNight) {
      lastNight = f.night;
      clearColor.lerpColors(palette.ivory, palette.pineDeep, f.night);
      renderer.setClearColor(clearColor, 1);
      for (let i = 0; i < mounted.length; i++) {
        const m = mounted[i].m;
        if (typeof m.setTheme === 'function') m.setTheme(f.night);
      }
    }
    for (let i = 0; i < mounted.length; i++) {
      const m = mounted[i].m;
      if (typeof m.update === 'function') m.update(ctx.clock.t, ctx.clock.dt, f);
    }
    if (labels && typeof labels.update === 'function') labels.update(f);
    renderer.render(scene, camera);
    renders++;

    // Governor (spec 5.2): only consecutive rendered frames count.
    if (renderedLast && opts.governor !== false) {
      const act = quality.frame(ctx.clock.dt * 1000);
      if (act === 'dpr') { resize({ w: ctx.view.w, h: ctx.view.h, force: true }); console.info(`[world] governor: ${quality.describe()}`); }
      else if (act === 'tier') { setQuality(quality.q); console.info(`[world] governor: ${quality.describe()}`); }
    }
    renderedLast = true;
    return true;
  }

  function dispose(o = {}) {
    if (disposed) return;
    disposed = true;
    offSky();
    if (offStore) offStore();
    if (ownObserver) observer.dispose();
    canvas.removeEventListener('webglcontextlost', onContextLost, false);
    canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
    unmountAll();
    if (labels) { try { labels.dispose(); } catch (e) { /* ignore */ } labels = null; }
    renderer.renderLists.dispose();
    renderer.dispose();
    // And what three made for itself (review perf-04). On a lost context these deletes are silent no-ops.
    if (stopRecording) { stopRecording(); stopRecording = null; }
    const gl = renderer.getContext();
    for (let i = 0; i < own.length; i += 2) gl[own[i]](own[i + 1]);
    own.length = 0;
    // The context outlives the renderer (it belongs to the canvas, which main.js reuses for the next world). Shrink
    // its drawing buffer so a visitor who turned the 3D off does not keep a full-size (MSAA) framebuffer allocated; the
    // next createWorld's first resize() restores the size (its `sized` starts false).
    if (o.releaseContext) renderer.forceContextLoss();
    else { canvas.width = 1; canvas.height = 1; }
  }

  return {
    ctx,
    frame,
    resize,
    setQuality,
    projectRose,
    projectNamedStars,
    projectDir,
    projectPoint,
    invalidate: ctx.invalidate,
    info: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      points: renderer.info.render.points,
      renders,
      dpr: ctx.view.dpr,
      tier: ctx.tier,
      modules: mounted.map((x) => x.id),
    }),
    dispose,
  };
}

const EMPTY = Object.freeze([]);
