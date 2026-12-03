// Quality tiers, pixel budget and the frame-time governor (spec 5.2). No three.js import: refine() takes the renderer
// (or a raw WebGL context) only to read its renderer string.
//
// Usage:
//   const quality = createQuality();                    // before the renderer: quality.q.msaa decides antialias
//   const renderer = new WebGLRenderer({ antialias: quality.q.msaa && !quality.coarse, … });
//   if (quality.refine(renderer)) …                     // may promote medium → high from the GPU string
//   renderer.setPixelRatio(quality.dpr(cssW, cssH));
//   each continuously rendered frame: const act = quality.frame(ms);   // 'dpr' → resize, 'tier' → apply quality.q
//   each tick that did not render: quality.idle(ms);    // learns the display's own tick interval (review perf-02)
//   after a pause in rendering: quality.pause();
//
// The governor judges the tick interval of rendered frames (the only cost a page can see without a GPU timer), but
// against the display's own cadence: a 30 Hz rAF (iOS Low Power Mode, battery savers) or a 48-50 Hz panel ticks at
// 21-33 ms however cheap the frame is, so the slow-frame limit is max(20 ms, 1.25 × cadence), where the cadence is
// learned from ticks that rendered nothing (review perf-02).

/**
 * @typedef {object} TierConfig
 * @property {'high'|'medium'|'low'} name
 * @property {number} dprCap       maximum device pixel ratio
 * @property {number} budget       pixel budget of the drawing buffer, in pixels
 * @property {number} magLimit     faintest star magnitude drawn (6.0 → 5,080 stars; 5.5 → 3,018; 5.2 → 2,195)
 * @property {number} stars        expected star count for magLimit (informational; stars.js computes its draw range)
 * @property {boolean} milkyWay    Milky Way on (the night haze: one texture fetch in the full-screen backdrop)
 * @property {boolean} milkyStipple  the day stipple of the Milky Way (a 2 × 2 cell loop with four hashes per cell inside
 *                                 the band); off on the low tier, which keeps the cheap night haze (review art-02)
 * @property {boolean} msaa        antialias requested at renderer creation
 * @property {number} lineWidth    constellation line width, CSS px
 */

/**
 * @type {Readonly<Record<'high'|'medium'|'low', Readonly<TierConfig>>>} The tier table of spec 5.2. The low tier (every
 * phone, and any machine with 4 threads or 4 GB) keeps the Milky Way's night haze and draws stars to magnitude 5.2
 * (2,195, still one Points draw); only the day stipple is dropped (review art-02: the spec's 4.8 / Milky Way off left
 * about 35 stars and no Milky Way in the hero).
 */
export const TIERS = Object.freeze({
  high: Object.freeze({ name: 'high', dprCap: 2.0, budget: 3.7e6, magLimit: 6.0, stars: 5080, milkyWay: true, milkyStipple: true, msaa: true, lineWidth: 1.0 }),
  medium: Object.freeze({ name: 'medium', dprCap: 1.5, budget: 2.6e6, magLimit: 5.5, stars: 3018, milkyWay: true, milkyStipple: true, msaa: true, lineWidth: 1.0 }),
  low: Object.freeze({ name: 'low', dprCap: 1.5, budget: 1.6e6, magLimit: 5.2, stars: 2195, milkyWay: true, milkyStipple: false, msaa: false, lineWidth: 1.25 }),
});

const ORDER = ['high', 'medium', 'low'];
const HIGH_GPU = /NVIDIA|AMD|Radeon|Apple M/i;

const GOV_WINDOW = 60;        // frames in the rolling mean
const GOV_LIMIT_MS = 20;      // mean frame time above this …
const GOV_HOLD_S = 2;         // … for this long triggers one step down
const GOV_CADENCE_K = 1.25;   // … or above this multiple of the display's idle tick interval, when that is longer
const CADENCE_UP = 0.05;      // idle-interval follower: rises slowly (busy load-time ticks barely move it) …
const CADENCE_DOWN = 0.2;     // … and falls fast, so it settles just under the mean interval (a low percentile)
const CADENCE_MIN_MS = 4;     // idle intervals outside 4-50 ms are not display ticks (long tasks, background tabs)
const CADENCE_MAX_MS = 50;
const DPR_STEP = 0.25;
const DPR_FLOOR = 1.0;
const DPR_MIN = 0.5;          // the pixel budget never takes the ratio below this

/**
 * Read the environment safely (works in Node, where it returns neutral values). devicePixelRatio is a live getter:
 * browser zoom and moving the window to a monitor of another density change it mid-session, and dpr() must follow
 * (review perf-01). An injected opts.env keeps whatever it holds (tests stay deterministic).
 */
function readEnv() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  const nav = g.navigator || {};
  const mm = (q) => { try { return !!(g.matchMedia && g.matchMedia(q).matches); } catch (e) { return false; } };
  const scr = g.screen || {};
  return {
    search: (g.location && g.location.search) || '',
    coarse: mm('(pointer: coarse)'),
    fine: mm('(pointer: fine)'),
    minScreen: Math.min(scr.width || 1440, scr.height || 900),
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 0,
    get devicePixelRatio() { return g.devicePixelRatio || 1; },
  };
}

/** The `?quality=high|medium|low` override, or null. */
export function qualityOverride(search) {
  const m = /[?&]quality=(high|medium|low)\b/.exec(search || '');
  return m ? m[1] : null;
}

/**
 * Tier detection before the renderer exists (spec 5.2): low for a coarse pointer on a small screen
 * (min(screen w, h) < 820), deviceMemory <= 4 or hardwareConcurrency <= 4; otherwise medium. refine() may promote
 * medium to high afterwards.
 * @param {ReturnType<typeof readEnv>} env
 * @returns {'medium'|'low'}
 */
export function detectTier(env = readEnv()) {
  if (env.coarse && env.minScreen < 820) return 'low';
  if (env.deviceMemory && env.deviceMemory <= 4) return 'low';
  if (env.cores && env.cores <= 4) return 'low';
  return 'medium';
}

/** The tier config, with the low tier's DPR cap lowered to 1.25 on devices with deviceMemory <= 4. */
function configFor(name, env) {
  const base = TIERS[name];
  if (name === 'low' && env.deviceMemory && env.deviceMemory <= 4) return Object.freeze({ ...base, dprCap: 1.25 });
  return base;
}

/**
 * Create the quality controller.
 * @param {{ tier?: 'high'|'medium'|'low', governor?: boolean, env?: object }} [opts]
 *   tier forces a tier (as ?quality= does; a forced tier disables the governor). env overrides the detected environment
 *   (tests).
 * @returns {{
 *   readonly tier: 'high'|'medium'|'low', readonly q: TierConfig, readonly forced: boolean, readonly coarse: boolean,
 *   readonly gpu: string, readonly lastDpr: number, readonly cadence: number,
 *   refine: (rendererOrGl: object) => boolean,
 *   dpr: (cssW: number, cssH: number) => number,
 *   frame: (ms: number) => 'none'|'dpr'|'tier',
 *   idle: (ms: number) => void,
 *   pause: () => void,
 *   onChange: (fn: (q: TierConfig, tier: string) => void) => () => void,
 *   describe: () => string,
 * }}
 * - dpr(w, h) = min(devicePixelRatio, cap, sqrt(budget / (w · h)), governor limit), at least 0.5. devicePixelRatio is
 *   read live (zoom, another screen), unless opts.env injected a fixed one.
 * - frame(ms) feeds one frame time while frames render continuously; after 2 s with the rolling mean of the last 60
 *   frames above max(20 ms, 1.25 × cadence) it lowers the DPR by 0.25 (floor 1.0) and returns 'dpr'; at the floor it
 *   drops one tier and returns 'tier' (and notifies onChange). It never steps back up. Call pause() whenever rendering
 *   stops, so idle gaps are not counted.
 * - idle(ms) feeds the interval of a tick that rendered nothing; the cadence (default 1000 / 60 ms) follows those
 *   intervals, so a display that simply ticks slower than 50 Hz is not read as a slow GPU. Allocation-free.
 */
export function createQuality(opts = {}) {
  const env = opts.env || readEnv();
  const forcedName = opts.tier || qualityOverride(env.search);
  const forced = !!forcedName;
  let tier = forcedName || detectTier(env);
  let q = configFor(tier, env);
  const governorOn = !forced && opts.governor !== false;
  let gpu = '';
  let dprLimit = Infinity;
  let lastDpr = 1;
  const subs = [];

  const times = new Float32Array(GOV_WINDOW);
  let count = 0, head = 0, sum = 0, overFor = 0;
  let cadence = 1000 / 60;   // the display's natural tick interval, learned from ticks that did not render

  function setTier(name) {
    if (name === tier) return;
    tier = name;
    q = configFor(name, env);
    for (let i = 0; i < subs.length; i++) subs[i](q, tier);
  }

  function resetWindow() { count = 0; head = 0; sum = 0; overFor = 0; }

  return {
    get tier() { return tier; },
    get q() { return q; },
    get forced() { return forced; },
    get coarse() { return env.coarse; },
    get gpu() { return gpu; },
    get lastDpr() { return lastDpr; },
    get cadence() { return cadence; },

    refine(r) {
      const gl = r && typeof r.getContext === 'function' && !r.getParameter ? r.getContext() : r;
      if (!gl || typeof gl.getParameter !== 'function') return false;
      try {
        // Firefox already reports the real string through RENDERER (and warns on the debug extension); others mask it.
        gpu = String(gl.getParameter(gl.RENDERER) || '');
        if (!gpu || /^WebKit|^Mozilla/i.test(gpu)) {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || gpu);
        }
      } catch (e) { return false; }
      if (forced || tier !== 'medium') return false;
      if (env.fine && HIGH_GPU.test(gpu)) { setTier('high'); return true; }
      return false;
    },

    dpr(w, h) {
      const area = Math.max(1, w * h);
      let d = Math.min(env.devicePixelRatio || 1, q.dprCap, Math.sqrt(q.budget / area), dprLimit);
      if (d < DPR_MIN) d = DPR_MIN;
      lastDpr = d;
      return d;
    },

    frame(ms) {
      if (!governorOn || !(ms > 0)) return 'none';
      if (count === GOV_WINDOW) sum -= times[head]; else count++;
      times[head] = ms; sum += ms;
      head = (head + 1) % GOV_WINDOW;
      if (count < GOV_WINDOW / 2) return 'none';
      if (sum / count > Math.max(GOV_LIMIT_MS, cadence * GOV_CADENCE_K)) overFor += ms / 1000; else overFor = 0;
      if (overFor < GOV_HOLD_S) return 'none';
      resetWindow();
      if (lastDpr - DPR_STEP >= DPR_FLOOR - 1e-6) { dprLimit = lastDpr - DPR_STEP; return 'dpr'; }
      if (lastDpr > DPR_FLOOR + 1e-6) { dprLimit = DPR_FLOOR; return 'dpr'; }
      const i = ORDER.indexOf(tier);
      if (i < ORDER.length - 1) { setTier(ORDER[i + 1]); return 'tier'; }
      return 'none';
    },

    idle(ms) {
      if (!(ms > CADENCE_MIN_MS && ms < CADENCE_MAX_MS)) return;
      cadence += (ms - cadence) * (ms > cadence ? CADENCE_UP : CADENCE_DOWN);
    },

    pause: resetWindow,

    onChange(fn) {
      subs.push(fn);
      return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); };
    },

    describe() {
      return `tier ${tier}${forced ? ' (forced)' : ''}, dpr ${lastDpr.toFixed(2)}${gpu ? `, gpu ${gpu}` : ''}`;
    },
  };
}
