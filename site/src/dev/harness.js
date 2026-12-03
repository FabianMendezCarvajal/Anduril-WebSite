// The module harness (spec 8): mounts any subset of world modules at a fixed station, time, theme and FrameState, so
// each part can be checked in isolation with tools/shoot.mjs and tools/check-pixels.mjs.
//
// dev.html?…
//   modules=sky,stars,constellations,sunmoon,ground,instrument,markers | all   (default: none → the flat clear colour)
//            each maps to src/world/<file>.js and its create* factory; files not written yet are skipped with a note
//   station=01|01b|02…09|F           (default 01)   w=0..1 blends toward the next station
//   station=custom&az=&pitch=&dist=&height=&fov=&sx=&sy=   (degrees; missing values come from base=<key>, default 01)
//   layout=wide|medium|narrow        (default: from the viewport, spec 5.1)   copy=<px> copy column right edge for auto-fit
//   win=cx,cy,size                   footer rose window in CSS px (default: viewport centre, 160 / 96 narrow)
//   theme=day|night (or light|dark; default: localStorage 'anduril-theme' as tools/shoot.mjs writes it, else day)
//   time=<ISO>  lat=<deg>  lon=<deg> (default: now, the time-zone guess)
//   quality=high|medium|low          (read by core/quality.js; also disables the governor)
//   f.<path>=<JSON>                  FrameState overrides, e.g. f.misreg=1, f.calm=[[40,100,700,600]], f.terrain.b="crm"
//                                    (bare strings work too: f.terrain.b=crm). Rect lists accept [x0,y0,x1,y1] arrays.
//                                    Setting any f.gilt.* zeroes the gilt fields you did not set (one slot at a time).
//   debugStar=<name>[,<name>…]       red crosshair at the CPU projection (altAz + the camera) of a named star
//   swatch=1                         twelve flat squares in the brand hexes (tools/check-pixels.mjs --swatch)
//   mask=1                           opaque debug view of the screen masks: red = calmMask() / uCalmStrength,
//                                    blue = pineMask(), green = nightAt(0.5) (checks the rect conversion and feathers)
//   render=continuous                render every frame (default: on demand, like the site)
//   hud=0                            hide the info box
// When the first frame has rendered, window.__ready = true. window.__harness exposes { world, f, rig, observer,
// quality, store, set(path, value), info() } for tools/shoot.mjs --eval.

import { createFrameState } from '../core/frame.js';
import { createRig, layoutMode } from '../core/camera-rig.js';
import { createObserver } from '../astro/observer.js';
import { createQuality } from '../core/quality.js';
import { createStore } from '../core/state.js';
import { STATIONS, stationIndex, SCREEN } from '../world/layout.js';
import { findStarName } from '../data/star-names.js';
import { altAz, localSiderealTime, D2R } from '../astro/astro.js';

/** Swatch geometry in CSS px (keep in sync with tools/check-pixels.mjs SWATCH). */
export const SWATCH = Object.freeze({ x: 80, y: 240, cell: 160, gap: 48, cols: 6, rows: 2 });

const params = new URLSearchParams(location.search);
const hud = document.getElementById('harness-hud');
const overlay = document.getElementById('harness-overlay');
const canvas = document.getElementById('world');
const labelsEl = document.getElementById('world-labels');
const notes = [];
const warnings = [];

// --- parameters ------------------------------------------------------------------------------------------------
function num(name, fallback) {
  const v = params.get(name);
  if (v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function themeNight() {
  let t = params.get('theme');
  if (!t) { try { t = localStorage.getItem('anduril-theme'); } catch (e) { t = null; } }
  return t === 'night' || t === 'dark' ? 1 : 0;
}

/** Parse an override value: JSON first, else the bare string. */
function parseValue(raw) {
  try { return JSON.parse(raw); } catch (e) { return raw; }
}

const isRectArray = (v) => Array.isArray(v) && v.every((r) => Array.isArray(r) && r.length === 4);
const toRect = (r) => (Array.isArray(r) ? { x0: +r[0], y0: +r[1], x1: +r[2], y1: +r[3] } : r);

/**
 * Set a dot path inside the FrameState, keeping typed arrays and nested objects in place.
 * @returns {boolean} false when the path does not exist
 */
function setPath(f, path, value) {
  const keys = path.split('.');
  let o = f;
  for (let i = 0; i < keys.length - 1; i++) {
    if (o == null || typeof o !== 'object' || !(keys[i] in o)) return false;
    o = o[keys[i]];
  }
  const k = keys[keys.length - 1];
  if (o == null || typeof o !== 'object' || !(k in o)) return false;
  const cur = o[k];
  if ((k === 'calm' || k === 'pine') && Array.isArray(value)) {
    o[k] = (isRectArray(value) ? value : value.map((r) => r)).map(toRect);
  } else if (ArrayBuffer.isView(cur) && Array.isArray(value)) {
    cur.fill(0);
    cur.set(value.slice(0, cur.length));
  } else if (cur && typeof cur === 'object' && !Array.isArray(cur) && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) setPath(cur, key, value[key]);
  } else if (typeof cur === 'number') {
    const n = typeof value === 'boolean' ? (value ? 1 : 0) : Number(value);
    if (!Number.isFinite(n)) return false;
    o[k] = n;
  } else {
    o[k] = value;
  }
  return true;
}

function applyOverrides(f) {
  const giltSet = new Set();
  for (const [key, raw] of params) {
    if (!key.startsWith('f.')) continue;
    const path = key.slice(2);
    if (path.startsWith('gilt.')) giltSet.add(path.slice(5));
    if (!setPath(f, path, parseValue(raw))) warnings.push(`unknown FrameState path f.${path}`);
  }
  if (giltSet.size) for (const g of ['sun', 'bearing', 'route', 'method']) if (!giltSet.has(g)) f.gilt[g] = 0;
}

// --- the station -----------------------------------------------------------------------------------------------
function copyRightFor(vw, mode) {
  // The copy column's right edge (spec 5.1): wide grid of 12 columns (max 1360, gutter 24, margins clamp(16, 4vw, 56)),
  // instrument sections in columns 1-5; medium copy in columns 1-7.
  const margin = Math.min(56, Math.max(16, vw * 0.04));
  const width = Math.min(1360, vw - 2 * margin);
  const left = (vw - width) / 2;
  const col = (width - 11 * 24) / 12;
  const cols = mode === 'medium' ? 7 : 5;
  return left + cols * col + (cols - 1) * 24;
}

function windowRect(vw, vh, mode) {
  const w = params.get('win');
  if (w) {
    const [cx, cy, size] = w.split(',').map(Number);
    const P = Number.isFinite(size) ? size : SCREEN.WINDOW_SIZE;
    return { x0: cx - P / 2, y0: cy - P / 2, x1: cx + P / 2, y1: cy + P / 2 };
  }
  const P = mode === 'narrow' ? SCREEN.WINDOW_SIZE_NARROW : SCREEN.WINDOW_SIZE;
  return { x0: vw / 2 - P / 2, y0: vh / 2 - P / 2, x1: vw / 2 + P / 2, y1: vh / 2 + P / 2 };
}

/** Write the camera of the requested station into f (wide/medium/narrow overrides and auto-fit included). */
function placeCamera(f, rig, side) {
  const vw = canvas.clientWidth || innerWidth, vh = canvas.clientHeight || innerHeight;
  const mode = params.get('layout') || layoutMode(vw, vh);
  rig.setSide(side);
  rig.setMode(mode);
  rig.fit({ w: vw, h: vh }, num('copy', copyRightFor(vw, mode)));
  const key = (params.get('station') || '01').trim();
  f.layout = mode;
  if (key.toLowerCase() === 'custom') {
    const baseIndex = Math.max(0, stationIndex(params.get('base') || '01'));
    const base = rig.sample(baseIndex, 0, { vw, vh, window: windowRect(vw, vh, mode) });
    const c = f.cam;
    c.az = num('az', base.az); c.pitch = num('pitch', base.pitch); c.dist = num('dist', base.dist);
    c.height = num('height', base.height); c.fov = num('fov', base.fov); c.sx = num('sx', base.sx); c.sy = num('sy', base.sy);
    c.bearing = c.az;
    f.index = baseIndex;
    f.sheet = STATIONS[baseIndex].sheet;
  } else {
    let i = stationIndex(key);
    if (i < 0) { warnings.push(`unknown station "${key}", using 01`); i = 0; }
    const w = Math.max(0, Math.min(1, num('w', 0)));
    const cam = rig.sample(i, w, { vw, vh, window: windowRect(vw, vh, mode) });
    Object.assign(f.cam, cam);
    f.index = i; f.w = w;
    f.sheet = STATIONS[i].sheet;
  }
  f.readout = rig.readout(f.cam, f.sheet);
  return { vw, vh, mode };
}

// --- swatch module -----------------------------------------------------------------------------------------------
async function swatchFactory() {
  const { COMMON } = await import('../world/glsl/common.js');
  return function createSwatch(ctx) {
    const { THREE, u } = ctx;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const mat = new THREE.ShaderMaterial({
      name: 'harness-swatch',
      uniforms: {
        ...u,
        uOrigin: { value: new THREE.Vector2(SWATCH.x, SWATCH.y) },
        uCell: { value: SWATCH.cell },
        uGap: { value: SWATCH.gap },
      },
      vertexShader: /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        ${COMMON}
        uniform vec2 uOrigin;
        uniform float uCell;
        uniform float uGap;
        void main(){
          vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;   // CSS px from the top-left
          vec2 q = (p - uOrigin) / (uCell + uGap);
          vec2 cell = floor(q);
          vec2 inCell = (q - cell) * (uCell + uGap);
          vec3 c = vec3(0.0);                                                // non-brand black between squares
          if (cell.x >= 0.0 && cell.x < 6.0 && cell.y >= 0.0 && cell.y < 2.0 && inCell.x < uCell && inCell.y < uCell) {
            int i = int(cell.y) * 6 + int(cell.x);
            c = i == 0 ? uIvory : i == 1 ? uVellum : i == 2 ? uRule : i == 3 ? uPine : i == 4 ? uMoss : i == 5 ? uSage
              : i == 6 ? uGilt : i == 7 ? uGiltDeep : i == 8 ? uPineDeep : i == 9 ? uPineSurface : i == 10 ? uPineRule : uIvory2;
          }
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1000;
    return {
      object3d: mesh,
      parent: 'scene',
      update() {},
      setTheme() {},
      dispose() { geo.dispose(); mat.dispose(); },
    };
  };
}

// --- mask debug module ---------------------------------------------------------------------------------------------
async function maskFactory() {
  const { COMMON } = await import('../world/glsl/common.js');
  return function createMaskView(ctx) {
    const { THREE, u } = ctx;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const mat = new THREE.ShaderMaterial({
      name: 'harness-mask',
      uniforms: { ...u },
      vertexShader: /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        ${COMMON}
        void main(){
          gl_FragColor = vec4(calmMask() / max(uCalmStrength, 1e-3), nightAt(0.5), pineMask(), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 999;
    return { object3d: mesh, parent: 'scene', update() {}, setTheme() {}, dispose() { geo.dispose(); mat.dispose(); } };
  };
}

// --- debug crosshairs --------------------------------------------------------------------------------------------
function makeCrosshairs(names) {
  const list = [];
  for (const raw of names) {
    const e = findStarName(raw);
    if (!e) { warnings.push(`debugStar: unknown star "${raw}"`); continue; }
    const el = document.createElement('div');
    el.className = 'harness-cross';
    el.innerHTML = `<span>${e[0]}</span>`;
    overlay.appendChild(el);
    list.push({ entry: e, el, dir: [0, 0, 0], out: { x: 0, y: 0, visible: false } });
  }
  return list;
}

function placeCrosshairs(list, world, sky) {
  const lat = sky.latDeg * D2R, lst = localSiderealTime(sky.jd, sky.lonDeg * D2R);
  for (const c of list) {
    const [, raH, decD] = c.entry;
    const { alt, az } = altAz(raH * 15 * D2R, decD * D2R, lat, lst);
    c.dir[0] = Math.cos(alt) * Math.sin(az); c.dir[1] = Math.sin(alt); c.dir[2] = -Math.cos(alt) * Math.cos(az);
    world.projectDir(c.dir, c.out);
    const onCanvas = c.out.x > -50 && c.out.y > -50 && c.out.x < innerWidth + 50 && c.out.y < innerHeight + 50;
    c.el.style.display = onCanvas ? '' : 'none';
    c.el.style.transform = `translate(${c.out.x.toFixed(2)}px, ${c.out.y.toFixed(2)}px)`;
    c.alt = alt; c.az = az;
  }
}

// --- boot ------------------------------------------------------------------------------------------------------
async function boot() {
  const night = themeNight();
  document.documentElement.dataset.theme = night ? 'dark' : 'light';
  if (params.get('hud') === '0') hud.hidden = true;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = createStore({
    theme: night ? 'dark' : 'light', night, reducedMotion: reduced,
    contrastMore: matchMedia('(prefers-contrast: more)').matches,
  });

  const lat = num('lat', NaN), lon = num('lon', NaN);
  const place = Number.isFinite(lat) && Number.isFinite(lon) ? { latDeg: lat, lonDeg: lon, place: '', source: 'manual' } : undefined;
  const time = params.get('time');
  if (time && !Number.isFinite(new Date(time).getTime())) warnings.push(`time "${time}" is not a valid ISO date; using now`);
  const observer = createObserver({ place, date: time && Number.isFinite(new Date(time).getTime()) ? time : null });
  const sky = observer.get();

  const quality = createQuality();

  // Modules: the requested ones that exist, plus the swatch.
  const { loadModuleFactories, createWorld } = await import('../world/index.js');
  const ids = (params.get('modules') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const factories = [];
  if (ids.length) {
    const { factories: found, missing } = await loadModuleFactories(ids);
    factories.push(...found);
    for (const m of missing) notes.push(`skipped ${m.file}: ${m.reason}`);
  }
  if (params.get('swatch') === '1') factories.push({ id: 'swatch', create: await swatchFactory() });
  if (params.get('mask') === '1') factories.push({ id: 'mask', create: await maskFactory() });

  const f = createFrameState();
  f.night = night;
  f.reducedMotion = reduced;
  const rig = createRig({ side: sky.s, reducedMotion: true });
  let view = placeCamera(f, rig, sky.s);
  applyOverrides(f);

  let world;
  try {
    world = await createWorld({
      canvas, labelsEl, store, observer, quality,
      modules: factories,
      allowSoftware: true,     // headless Chromium renders with SwiftShader
      governor: false,         // keep the tier fixed while checking
    });
  } catch (e) {
    notes.push(`createWorld failed: ${e.message}`);
    renderHud(null, f, sky, view);
    console.error(e);
    return;
  }

  const crosshairs = makeCrosshairs((params.get('debugStar') || '').split(',').map((s) => s.trim()).filter(Boolean));
  const continuous = params.get('render') === 'continuous';

  // Re-place the camera when the side flips (time / place changes from --eval) or the window resizes.
  observer.onChange(() => { view = placeCamera(f, rig, sky.s); applyOverrides(f); });
  addEventListener('resize', () => {
    world.resize();
    view = placeCamera(f, rig, sky.s);
    applyOverrides(f);
  });

  let last = performance.now(), first = true;
  function tick(now) {
    f.dt = Math.min((now - last) / 1000, 0.1);
    f.t = now / 1000;
    last = now;
    if (continuous) world.invalidate();
    const rendered = world.frame(f);
    if (rendered) {
      placeCrosshairs(crosshairs, world, sky);
      if (first) {
        first = false;
        renderHud(world, f, sky, view);
        window.__ready = true;
        console.info(`[harness] ready: ${JSON.stringify(world.info())}`);
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  window.__harness = {
    world, f, rig, observer, quality, store,
    /** Set a FrameState path (as the f.<path> URL parameter) and render. */
    set(path, value) { const ok = setPath(f, path, value); world.invalidate(); return ok; },
    info: () => ({ ...world.info(), readout: f.readout, cam: { ...f.cam }, caption: observer.caption(), crosshairs: crosshairs.map((c) => ({ name: c.entry[0], x: c.out.x, y: c.out.y, visible: c.out.visible })) }),
    renderHud: () => renderHud(world, f, sky, view),
  };
}

function renderHud(world, f, sky, view) {
  if (hud.hidden) return;
  const info = world ? world.info() : null;
  const lines = [
    `${f.readout}  ·  ${view.mode} ${view.vw}×${view.vh}`,
    info ? `modules: ${info.modules.join(', ') || 'none'}  ·  tier ${info.tier}, dpr ${info.dpr.toFixed(2)}  ·  ${info.calls} draw calls` : 'no world',
    `${sky.date.toISOString().replace('.000', '')}  ·  ${sky.latDeg.toFixed(3)}, ${sky.lonDeg.toFixed(3)}  ·  s ${sky.s > 0 ? '+1' : '-1'}`,
  ];
  hud.textContent = lines.join('\n');
  for (const n of [...notes, ...warnings]) {
    const el = document.createElement('div');
    el.className = 'warn';
    el.textContent = n;
    hud.appendChild(el);
  }
}

boot().catch((e) => {
  notes.push(`harness failed: ${e && e.message ? e.message : e}`);
  hud.textContent = notes.join('\n');
  console.error(e);
});
