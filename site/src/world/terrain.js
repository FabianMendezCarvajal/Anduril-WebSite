// The height fields of the ground (spec 2.10): a self-contained seeded 2D simplex noise, the seven terrain recipes, the
// half-float bake and the cache. No GPU work happens here beyond building DataTextures; world/ground.js samples them.
//
// Field layout (shared with world/ground.js):
//   256 × 256 texels covering x, z ∈ [-128, 128] world units, one texel per unit. Texel (i, j) is centred on
//   x = i - 127.5, z = j - 127.5 (so uv = p / 256 + 0.5, as spec 2.10). Row 0 is z = -128 (north).
//   DataTexture(RGBA, HalfFloatType, LinearFilter, MirroredRepeatWrapping, no mipmaps), filled with
//   DataUtils.toHalfFloat:
//     R  height, 0..10 world units (soft-clamped to [0.25, 9.75], so no flat floor ever sits on a contour level)
//     G  dh/dx, central difference over the texel grid (world units per unit)
//     B  dh/dz, the same along z
//     A  the half-float rounding residual of R (height - half(height)); R + A restores the height to ~1e-5, so the
//        contours do not wobble with half-float steps (spec: "A unused"; ground.js adds it, anything reading R alone
//        still gets the height)
//   The ground shader reconstructs a C1 cubic Hermite surface from the four surrounding texels (value + slope), so the
//   contour lines are smooth curves with no kinks at texel edges, and derives the line width from that surface's own
//   analytic gradient. The central-difference slopes make it a Catmull-Rom-style interpolant: no overshoot on the
//   terrace risers.
//
// Frame: the fields are baked in the northern-hemisphere world frame, with every feature placed relative to
// sheetBearing(4, +1) = 157.5 deg (the 04 view). In the south the traverse is the mirror image of the north (az → 180 - az,
// i.e. z → -z), so ground.js samples the field at (x, -z) and flips dh/dz: each station sees the mirror image of the
// northern view, and the features still fall in the 04 view (sheetBearing(4, -1) = 22.5 deg).
//
// Exports:
//   fieldIds                  the seven field ids: base + the six route terrains (= the service ids of 03/04)
//   getField(id) → DataTexture   baked on first use (main thread, a few ms) and cached; unknown ids give 'base'
//   isBaked(id) → boolean
//   prebakeFields(ids?, onBaked?) → cancel()   bake the remaining fields one per idle callback, so a later tab change
//                                               never stalls a frame
//   releaseFieldTextures()    free the GPU copies of every cached field (CPU data stays; three re-uploads on next use)
//   heightAt(id, x, z)        CPU bilinear height in the northern frame (tests, tools)
//   bakeHeights(id) → Float32Array   the raw 256 × 256 heights (tests, tools); not cached
//   createNoise2D(seed) → (x, y) => number in [-1, 1]

import {
  DataTexture, DataUtils, RGBAFormat, HalfFloatType, LinearFilter, MirroredRepeatWrapping, NoColorSpace,
} from './three.js';
import { LAYOUT, sheetBearing } from './layout.js';

/** The seven field ids (spec 2.10). The six route terrains share the service ids of sections 03 and 04. */
export const fieldIds = Object.freeze(['base', 'transform', 'crm', 'data', 'custom', 'integrate', 'managed']);

const N = LAYOUT.TERRAIN_RES;                  // 256 texels per side
const HALF = LAYOUT.TERRAIN_SIZE / 2;          // 128 world units
const H_MIN = 0.25, H_MAX = 9.75;              // soft clamp of every field (between contour levels 0 / 0.5 and 9.5 / 10)
const SEED = 1912;

// --- seeded 2D simplex noise ------------------------------------------------------------------------------------

/** mulberry32: a small, fast, seedable PRNG (public domain). */
function mulberry32(a) {
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
/** Scale that maps the kernel sum with unit gradients to about [-1, 1] (measured maximum 0.01003). */
const NOISE_SCALE = 99.7;

/**
 * Seeded 2D simplex noise (after Stefan Gustavson's public-domain reference), with twelve unit gradients 30 degrees
 * apart so the contours have no preferred axis.
 * @param {number} seed integer
 * @returns {(x: number, y: number) => number} noise in about [-1, 1]
 */
export function createNoise2D(seed) {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  const perm = new Uint8Array(512), pm12 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) { perm[i] = p[i & 255]; pm12[i] = perm[i] % 12; }
  const gx = new Float64Array(12), gy = new Float64Array(12);
  for (let k = 0; k < 12; k++) { gx[k] = Math.cos((k + 0.25) * Math.PI / 6); gy[k] = Math.sin((k + 0.25) * Math.PI / 6); }

  return function noise2(x, y) {
    const s = (x + y) * F2;
    const xs = x + s, ys = y + s;
    let i = xs | 0, j = ys | 0;                       // fast floor (|coordinates| stay far below 2^31)
    if (xs < i) i--;
    if (ys < j) j--;
    const t = (i + j) * G2;
    const x0 = x - i + t, y0 = y - j + t;
    const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) { const g = pm12[ii + perm[jj]]; t0 *= t0; n += t0 * t0 * (gx[g] * x0 + gy[g] * y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) { const g = pm12[ii + i1 + perm[jj + j1]]; t1 *= t1; n += t1 * t1 * (gx[g] * x1 + gy[g] * y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) { const g = pm12[ii + 1 + perm[jj + 1]]; t2 *= t2; n += t2 * t2 * (gx[g] * x2 + gy[g] * y2); }
    return NOISE_SCALE * n;
  };
}

const noise = createNoise2D(SEED);

/**
 * Fractional Brownian motion: `octaves` octaves of simplex noise, lacunarity 2, gain 0.5, normalised by the sum of the
 * amplitudes (so the result stays in about [-1, 1]; typical values within ±0.6). Each octave is offset so they do not
 * share a lattice origin.
 */
function fbm(x, z, octaves, freq, ox = 0, oz = 0) {
  let sum = 0, amp = 1, norm = 0, f = freq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f + ox + o * 31.7, z * f + oz - o * 17.3);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Ridged fBm in [0, 1]: (1 - |noise|)² per octave, high along the zero sets of the noise (the channel network). */
function ridged(x, z, octaves, ox, oz) {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(noise(x * f + ox + o * 13.1, z * f + oz - o * 29.9));
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Polynomial smooth minimum / maximum (radius k), for the soft clamp. */
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
function smax(a, b, k) { return -smin(-a, -b, k); }
const softClamp = (h) => smin(smax(h, H_MIN, 1), H_MAX, 1);
const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// --- the recipes (spec 2.10) --------------------------------------------------------------------------------------

// The 04 view in the northern frame: forward = the direction of sheetBearing(4); right = screen right when facing it.
const AZ4 = sheetBearing(4, 1) * Math.PI / 180;
const FX = Math.sin(AZ4), FZ = -Math.cos(AZ4);        // forward (x, z)
const RX = Math.cos(AZ4), RZ = Math.sin(AZ4);         // right   (x, z)

/** base: 4-octave fBm, frequency 1/48, domain warp 8 units (one smooth octave per axis at 1/64), amplitude 6. */
function base(x, z) {
  const wx = noise(x / 64 + 11.3, z / 64 - 7.1);
  const wz = noise(x / 64 - 3.7, z / 64 + 19.2);
  return 5 + 6 * fbm(x + 8 * wx, z + 8 * wz, 4, 1 / 48);
}

/** The unclamped base heights on the texel grid, computed once and shared by base, crm and custom. */
let baseGrid = null;
function baseAt(i, j) {
  if (!baseGrid) {
    baseGrid = new Float32Array(N * N);
    for (let jj = 0; jj < N; jj++) {
      const z = jj - (HALF - 0.5);
      for (let ii = 0; ii < N; ii++) baseGrid[jj * N + ii] = base(ii - (HALF - 0.5), z);
    }
  }
  return baseGrid[j * N + i];
}

/** transform: rolling hills, 3-octave fBm, frequency 1/40, amplitude 5. */
function transform(x, z) {
  return 5 + 5 * fbm(x, z, 3, 1 / 40, 47.9, -23.4);
}

/**
 * crm: stepped terraces. The base fBm quantised in 1-unit steps with a smoothstep riser at the top of each step. The
 * treads sit at k + 0.25, between the contour levels (0.5 apart), so every riser carries exactly two contours and no
 * tread is ever drawn as a filled line. The riser window is smoothstep(0.75, 1, fract) (spec) where the base is gentle and
 * widens with its slope, so every riser spans at least about 1.25 texels: a fixed 0.25 window on slopes of 0.3-0.5 gives
 * risers half a texel wide, which the 1-unit grid cannot hold, and their contours wiggle along the texel grid.
 */
const RISER_TEXELS = 1.25;
function crm(x, z, i, j) {
  const b = baseAt(i, j);
  const gx = (baseAt(Math.min(N - 1, i + 1), j) - baseAt(Math.max(0, i - 1), j)) * 0.5;
  const gz = (baseAt(i, Math.min(N - 1, j + 1)) - baseAt(i, Math.max(0, j - 1))) * 0.5;
  const window = Math.min(0.9, Math.max(0.25, RISER_TEXELS * Math.hypot(gx, gz)));
  const k = Math.floor(b);
  return k + 0.25 + smoothstep(1 - window, 1, b - k);
}

/**
 * data: braided channels. 6 - 3.5 · ridged fBm: the channels are the zero sets of the noise, so they braid, split and
 * rejoin. The noise domain is stretched about 7:1 along the 04 view and compressed laterally with distance, so the
 * strands run away from the viewer and converge; a tilt down toward the view direction drains them into the distance.
 * Tuned from the spec's 6 - 5 · ridged + 1/80 tilt: with a 1/80 tilt the contours only ring the bars between channels
 * and the field reads as generic noise; a 1/12 tilt with relief 3.5 makes the contours run with the braided strands.
 */
function data(x, z) {
  const along = x * FX + z * FZ, across = x * RX + z * RZ;
  const conv = 1 + Math.min(70, Math.max(-25, along)) / 40;
  const r = ridged((across * conv) / 14, along / 95, 2, 5.1, -2.3);
  return 6 - 3.5 * r - along / 12;
}

/**
 * custom: a canyon no route crosses. The base fBm minus 7 · exp(-d² / 8), d = the distance to a meandering line about
 * 14 units out, running across the view.
 */
function custom(x, z, i, j) {
  const along = x * FX + z * FZ, across = x * RX + z * RZ;
  const line = 14 + 2.5 * noise(across / 24 + 5.3, 7.7) + 1.0 * noise(across / 9 - 3.1, 2.2);
  const d = along - line;
  return baseAt(i, j) - 7 * Math.exp(-(d * d) / 8);
}

/**
 * integrate: two basins joined by a pass. 7 - 5 · exp(-|p-A|² / s) - 5 · exp(-|p-B|² / s) + 2 · fBm, with A and B 14
 * units left and right of the view axis at 20 units out. s = 200 (spec: 600): with s = 600 the two gaussians (σ ≈ 17,
 * 28 units apart) merge into a single basin whose lowest point is the midpoint, so there is no pass; s = 200 (σ = 10)
 * gives two floors near 2 joined by a saddle near 3.3 under a rim near 7.
 */
const BASIN_S = 200;
const AX = 20 * FX - 14 * RX, AZ = 20 * FZ - 14 * RZ;
const BX = 20 * FX + 14 * RX, BZ = 20 * FZ + 14 * RZ;
function integrate(x, z) {
  const da = (x - AX) * (x - AX) + (z - AZ) * (z - AZ);
  const db = (x - BX) * (x - BX) + (z - BZ) * (z - BZ);
  return 7 - 5 * Math.exp(-da / BASIN_S) - 5 * Math.exp(-db / BASIN_S) + 2 * fbm(x, z, 3, 1 / 40, -61.7, 8.8);
}

/** managed: a loop basin, 3 + 2.5 · cos(r / 9) + 0.8 · fBm, concentric around the observer. */
function managed(x, z) {
  const r = Math.hypot(x, z);
  return 3 + 2.5 * Math.cos(r / 9) + 0.8 * fbm(x, z, 3, 1 / 40, 17.2, 71.5);
}

/** Recipes are called with the texel's world (x, z) and its grid indices (i, j). */
const RECIPES = { base: (x, z, i, j) => baseAt(i, j), transform, crm, data, custom, integrate, managed };

// --- bake and cache --------------------------------------------------------------------------------------------

/**
 * The raw heights of a field: Float32Array(256 × 256), row-major (index j · 256 + i, x = i - 127.5, z = j - 127.5),
 * soft-clamped to [0.25, 9.75]. Not cached (getField caches the texture and keeps these heights).
 * @param {string} id one of fieldIds
 */
export function bakeHeights(id) {
  const fn = RECIPES[id] || RECIPES.base;
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    const z = j - (HALF - 0.5);
    for (let i = 0; i < N; i++) h[j * N + i] = softClamp(fn(i - (HALF - 0.5), z, i, j));
  }
  return h;
}

/** Pack heights into RGBA half floats: R height, G dh/dx, B dh/dz (central differences, mirrored at the edges), A residual. */
function pack(h) {
  const out = new Uint16Array(N * N * 4);
  const toHalf = DataUtils.toHalfFloat, fromHalf = DataUtils.fromHalfFloat;
  for (let j = 0; j < N; j++) {
    const jm = j > 0 ? j - 1 : 0, jp = j < N - 1 ? j + 1 : N - 1;       // mirrored repeat duplicates the edge texel
    for (let i = 0; i < N; i++) {
      const im = i > 0 ? i - 1 : 0, ip = i < N - 1 ? i + 1 : N - 1;
      const k = j * N + i, o = k * 4;
      const v = h[k];
      const r = toHalf(v);
      out[o] = r;
      out[o + 1] = toHalf((h[j * N + ip] - h[j * N + im]) * 0.5);
      out[o + 2] = toHalf((h[jp * N + i] - h[jm * N + i]) * 0.5);
      out[o + 3] = toHalf(v - fromHalf(r));
    }
  }
  return out;
}

/** @type {Map<string, { tex: DataTexture, heights: Float32Array, ms: number }>} */
const cache = new Map();

function resolveId(id) {
  return Object.prototype.hasOwnProperty.call(RECIPES, id) ? id : 'base';
}

function bake(id) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const heights = bakeHeights(id);
  const tex = new DataTexture(
    pack(heights), N, N, RGBAFormat, HalfFloatType, undefined /* UVMapping */,
    MirroredRepeatWrapping, MirroredRepeatWrapping, LinearFilter, LinearFilter,
  );
  tex.name = `terrain-${id}`;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.colorSpace = NoColorSpace;
  tex.needsUpdate = true;
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  const entry = { tex, heights, ms };
  cache.set(id, entry);
  return entry;
}

/**
 * The height field texture of a terrain (spec 7.3): baked on first use and cached for the session.
 * Unknown ids resolve to 'base'.
 * @param {string} id one of fieldIds
 * @returns {DataTexture}
 */
export function getField(id) {
  const key = resolveId(id);
  return (cache.get(key) || bake(key)).tex;
}

/** True when the field is already baked (getField will not stall). */
export function isBaked(id) {
  return cache.has(resolveId(id));
}

/** Milliseconds the bake of a field took, or NaN when it is not baked yet. */
export function bakeTime(id) {
  const e = cache.get(resolveId(id));
  return e ? e.ms : NaN;
}

/**
 * Bake the given fields (default: all of them) one per idle callback, so a later crossfade never stalls a frame.
 * Fields already baked are skipped. Returns a cancel function.
 * @param {string[]} [ids]
 * @param {(id: string) => void} [onBaked]
 * @returns {() => void} cancel
 */
export function prebakeFields(ids = fieldIds, onBaked) {
  const queue = ids.map(resolveId).filter((id, i, a) => a.indexOf(id) === i && !cache.has(id));
  let handle = 0, cancelled = false;
  const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null;
  const schedule = () => {
    if (cancelled || !queue.length) return;
    handle = ric ? ric(step, { timeout: 4000 }) : setTimeout(step, 250);
  };
  function step() {
    handle = 0;
    if (cancelled) return;
    const id = queue.shift();
    if (id && !cache.has(id)) {
      bake(id);
      if (onBaked) onBaked(id);
    }
    schedule();
  }
  schedule();
  return function cancel() {
    cancelled = true;
    if (handle) {
      if (ric && typeof cancelIdleCallback === 'function') cancelIdleCallback(handle);
      else clearTimeout(handle);
    }
    handle = 0;
  };
}

/**
 * Free the GPU copy of every cached field (texture.dispose()). The CPU data stays cached, and three uploads a texture
 * again the next time a material samples it, so this is safe at any time (world/ground.js calls it on dispose).
 */
export function releaseFieldTextures() {
  for (const e of cache.values()) e.tex.dispose();
}

/**
 * CPU height of a field at world (x, z) in the northern frame (bilinear over the baked texels, mirrored beyond ±128).
 * Bakes the field if needed. For tests and tools; the shader uses the Hermite surface, which agrees at texel centres.
 * @param {string} id @param {number} x @param {number} z
 */
export function heightAt(id, x, z) {
  const key = resolveId(id);
  const h = (cache.get(key) || bake(key)).heights;
  const mirror = (i) => { const m = ((i % 512) + 512) % 512; return m >= N ? 511 - m : m; };
  const tx = x + HALF - 0.5, tz = z + HALF - 0.5;
  const i0 = Math.floor(tx), j0 = Math.floor(tz), fx = tx - i0, fz = tz - j0;
  const a = h[mirror(j0) * N + mirror(i0)], b = h[mirror(j0) * N + mirror(i0 + 1)];
  const c = h[mirror(j0 + 1) * N + mirror(i0)], d = h[mirror(j0 + 1) * N + mirror(i0 + 1)];
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}
