// The 2D planisphere for the no-WebGL and Plain map fallbacks (spec 5.5, 8 check 3).
//
// canvas#sky-fallback sits inside the printed planisphere form (index.html .planisphere: the CSS/SVG draws the horizon
// circle at the canvas edge, dashed altitude circles at 30° and 60°, the N-S and E-W hairlines, the graduated bezel
// and N / E / S / W outside it, with east on the left). This module draws the live sky into it, clipped to the horizon
// circle, on a transparent background:
//   the celestial equator (dashed), the ecliptic as a calendar ring with a tick at the Sun's longitude on the 1st of
//   each month, the constellation figures (with the atlas gap at each star), stars to magnitude 5.0 as ink dots sized
//   by magnitude (pine discs with a hairline ring on the brightest by day; ivory cores with soft halos at night), a
//   ring around the focused named star (store.starFocus), the Sun (rayed disc) and the Moon with its true phase, its
//   bright limb toward the Sun.
// Projection: stereographic from the zenith, north up, east on the left (the sky-chart convention). For a world
// (horizon-frame) direction d = (x east, y up, z south): X = cx − R·x / (1 + y), Y = cy + R·z / (1 + y); the horizon
// (y = 0) lands on the circle of radius R, altitude 30° at 0.577 R and 60° at 0.268 R, as the printed form.
// Colours are the brand palette blended by store.night (tweened by ui/theme.js over the same 1.2 s as the CSS tokens),
// so the chart turns with the page. It redraws on observer changes (time, place, the 30 s tick), theme, star focus and
// resize, coalesced into one requestAnimationFrame. It draws only while html has .no-webgl, .plain-map or .world-lost
// (watched with a MutationObserver), frees its bitmap otherwise, and loads the star catalogue lazily the first time it is
// needed, so the 3D path never pays for it.
//
// Signature (wired by main.js):
//   import { initFallbackSky } from './ui/fallback-sky.js';
//   const fallbackSky = initFallbackSky({ store, observer });
//   fallbackSky.redraw();   fallbackSky.active;   fallbackSky.destroy();
//
// Options: { store?, observer, canvas = #sky-fallback, magLimit = 5.0, loadCatalog?: () => Promise<catalog> }.

const TAU = Math.PI * 2;
const ACTIVE_CLASSES = ['no-webgl', 'plain-map', 'world-lost'];

/** Brand palette (sRGB 0..255), spec 1.2. */
const PAL = {
  ivory: [244, 239, 228], pine: [20, 61, 49], moss: [63, 109, 88], sage: [110, 138, 125],
  gilt: [201, 161, 75], giltDeep: [122, 93, 24], pineSurface: [18, 53, 41], ivory2: [191, 208, 198],
};

const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Stereographic chart coordinates of a world direction (x east, y up, z south) for a chart of radius R centred at
 * (cx, cy): north up, east left. Returns false (and leaves out untouched) when the direction is too far below the
 * horizon to project usefully.
 * @param {number} x @param {number} y @param {number} z
 * @param {number} cx @param {number} cy @param {number} R
 * @param {{ x: number, y: number }} out
 */
export function chartProject(x, y, z, cx, cy, R, out) {
  if (y < -0.5) return false;
  const k = R / (1 + y);
  out.x = cx - x * k;
  out.y = cy + z * k;
  return true;
}

/**
 * @param {{
 *   store?: ReturnType<typeof import('../core/state.js').createStore>,
 *   observer: ReturnType<typeof import('../astro/observer.js').createObserver>,
 *   canvas?: HTMLCanvasElement | null,
 *   magLimit?: number,
 *   loadCatalog?: () => Promise<{ count: number, positions: Float32Array, mag: Float32Array, segments: Uint16Array }>,
 * }} opts
 * @returns {{ redraw: () => void, readonly active: boolean, destroy: () => void }}
 */
export function initFallbackSky({
  store, observer, canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('sky-fallback')),
  magLimit = 5.0,
  loadCatalog = () => import('../astro/catalog.js').then((m) => m.catalog()),
} = {}) {
  if (!canvas || !observer) return { redraw() {}, get active() { return false; }, destroy() {} };
  const html = document.documentElement;
  const g = canvas.getContext('2d');
  let cat = null, catPromise = null, nStars = 0;
  let active = false, destroyed = false, raf = 0;
  let cssW = 0, cssH = 0;

  // Scratch (reused by every draw).
  const p = { x: 0, y: 0 }, q = { x: 0, y: 0 };
  let sx = new Float32Array(0), sy = new Float32Array(0), sr = new Float32Array(0), sa = new Float32Array(0);
  const w3 = [0, 0, 0];

  function isActive() {
    if (html.classList.contains('no-js')) return false;
    for (const c of ACTIVE_CLASSES) if (html.classList.contains(c)) return true;
    return false;
  }

  function night() {
    if (store && typeof store.get().night === 'number') return store.get().night;
    return html.getAttribute('data-theme') === 'dark' ? 1 : 0;
  }

  function ensureCatalog() {
    if (cat || catPromise) return;
    catPromise = loadCatalog().then((c) => {
      if (destroyed) return;
      cat = c;
      nStars = 0;
      while (nStars < c.count && c.mag[nStars] <= magLimit) nStars++;
      sx = new Float32Array(nStars); sy = new Float32Array(nStars); sr = new Float32Array(nStars); sa = new Float32Array(nStars);
      schedule();
    }, () => { catPromise = null; });
  }

  function schedule() {
    if (destroyed || raf || !active) return;
    raf = requestAnimationFrame(draw);
  }

  /** Equatorial unit vector → world direction, into w3. */
  function toWorld(m, ex, ey, ez) {
    w3[0] = m[0] * ex + m[1] * ey + m[2] * ez;
    w3[1] = m[3] * ex + m[4] * ey + m[5] * ez;
    w3[2] = m[6] * ex + m[7] * ey + m[8] * ez;
    return w3;
  }

  function draw() {
    raf = 0;
    if (!active || destroyed) return;
    const w = cssW, h = cssH;
    if (w < 16 || h < 16) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!cat) return;

    const sky = observer.get();
    const m = sky.eqToHor;
    const n = night();
    const R = Math.min(w, h) / 2 - 0.5, cx = w / 2, cy = h / 2;
    const ink = mixc(PAL.pine, PAL.ivory, n);

    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, TAU);
    g.clip();
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // --- great circles: the equator (dashed) and the ecliptic -----------------------------------------------------------
    const eps = sky.obliquity, ce = Math.cos(eps), se = Math.sin(eps);
    function circle(kind) {
      g.beginPath();
      let pen = false;
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * TAU, ca = Math.cos(a), sa_ = Math.sin(a);
        const d = kind === 'eq' ? toWorld(m, ca, sa_, 0) : toWorld(m, ca, sa_ * ce, sa_ * se);
        if (d[1] < -0.3 || !chartProject(d[0], d[1], d[2], cx, cy, R, p)) { pen = false; continue; }
        if (pen) g.lineTo(p.x, p.y); else { g.moveTo(p.x, p.y); pen = true; }
      }
    }
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.strokeStyle = rgba(PAL.sage, 0.45);
    circle('eq');
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = rgba(mixc(PAL.moss, PAL.ivory2, n), lerp(0.6, 0.38, n));
    circle('ecl');
    g.stroke();

    // Month ticks: across the ecliptic at the Sun's longitude on the 1st of each month (14 px).
    g.beginPath();
    for (let k = 0; k < 12; k++) {
      const lam = sky.monthLon[k];
      let d = toWorld(m, Math.cos(lam), Math.sin(lam) * ce, Math.sin(lam) * se);
      if (d[1] <= 0 || !chartProject(d[0], d[1], d[2], cx, cy, R, p)) continue;
      const l2 = lam + 0.01;
      d = toWorld(m, Math.cos(l2), Math.sin(l2) * ce, Math.sin(l2) * se);
      if (!chartProject(d[0], d[1], d[2], cx, cy, R, q)) continue;
      let tx = q.x - p.x, ty = q.y - p.y;
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      g.moveTo(p.x - ty * 7, p.y + tx * 7);
      g.lineTo(p.x + ty * 7, p.y - tx * 7);
    }
    g.stroke();

    // --- stars: positions first (the figures need the gaps) --------------------------------------------------------------
    const P = cat.positions, MAG = cat.mag;
    for (let i = 0; i < nStars; i++) {
      const d = toWorld(m, P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      if (d[1] <= -0.02 || !chartProject(d[0], d[1], d[2], cx, cy, R, p)) { sa[i] = 0; continue; }
      const t = Math.max(0, Math.min(1, (magLimit - MAG[i]) / (magLimit + 1.5)));
      const tt = Math.pow(t, 1.6);
      sx[i] = p.x; sy[i] = p.y;
      sr[i] = lerp(lerp(0.55, 2.9, tt), lerp(0.65, 3.4, tt), n);
      sa[i] = lerp(0.45, 1, t) * Math.max(0, Math.min(1, (d[1] + 0.02) / 0.05));
    }

    // --- constellation figures, with a 3 px gap at each star -------------------------------------------------------------
    const seg = cat.segments;
    g.beginPath();
    for (let s = 0; s < seg.length; s += 2) {
      const a = seg[s], b = seg[s + 1];
      const da = toWorld(m, P[a * 3], P[a * 3 + 1], P[a * 3 + 2]);
      const ya = da[1];
      if (ya < -0.3 || !chartProject(da[0], da[1], da[2], cx, cy, R, p)) continue;
      const db = toWorld(m, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
      if ((ya <= 0 && db[1] <= 0) || db[1] < -0.3 || !chartProject(db[0], db[1], db[2], cx, cy, R, q)) continue;
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      const gap = 3;
      if (len < 2 * gap + 1) continue;
      const ux = dx / len, uy = dy / len;
      g.moveTo(p.x + ux * gap, p.y + uy * gap);
      g.lineTo(q.x - ux * gap, q.y - uy * gap);
    }
    g.lineWidth = 1;
    g.strokeStyle = rgba(mixc(PAL.sage, PAL.ivory2, n), lerp(0.55, 0.32, n));
    g.stroke();

    // --- night halos for the brightest stars -----------------------------------------------------------------------------
    if (n > 0.01) {
      for (let i = 0; i < nStars && MAG[i] < 2.5; i++) {
        if (sa[i] <= 0) continue;
        const hr = sr[i] * 4.5;
        const grad = g.createRadialGradient(sx[i], sy[i], 0, sx[i], sy[i], hr);
        grad.addColorStop(0, rgba(PAL.ivory, 0.28 * n * sa[i]));
        grad.addColorStop(1, rgba(PAL.ivory, 0));
        g.fillStyle = grad;
        g.beginPath();
        g.arc(sx[i], sy[i], hr, 0, TAU);
        g.fill();
      }
    }

    // --- star discs, batched in six alpha buckets ----------------------------------------------------------------------------
    for (let b = 0; b < 6; b++) {
      const lo = b / 6, hi = (b + 1) / 6;
      g.beginPath();
      let any = false;
      for (let i = 0; i < nStars; i++) {
        const a = sa[i];
        if (a <= 0) continue;
        const u = Math.max(0, Math.min(1, (a - 0.45) / 0.55));
        if (u < lo - 1e-6 || (u >= hi && b < 5)) continue;
        g.moveTo(sx[i] + sr[i], sy[i]);
        g.arc(sx[i], sy[i], sr[i], 0, TAU);
        any = true;
      }
      if (any) { g.fillStyle = rgba(ink, lerp(0.45, 1, (lo + hi) / 2)); g.fill(); }
    }
    // The atlas ring on the brightest stars by day.
    if (n < 0.99) {
      g.beginPath();
      for (let i = 0; i < nStars && MAG[i] < 1.5; i++) {
        if (sa[i] <= 0) continue;
        g.moveTo(sx[i] + sr[i] + 2, sy[i]);
        g.arc(sx[i], sy[i], sr[i] + 2, 0, TAU);
      }
      g.lineWidth = 1;
      g.strokeStyle = rgba(ink, 0.8 * (1 - n));
      g.stroke();
    }

    // --- the focused named star: a 1 px ring in ink, 5 px outside the disc --------------------------------------------------
    const focus = store ? store.get().starFocus : -1;
    if (typeof focus === 'number' && focus >= 0 && focus < nStars && sa[focus] > 0) {
      g.beginPath();
      g.arc(sx[focus], sy[focus], sr[focus] + 5, 0, TAU);
      g.lineWidth = 1;
      g.strokeStyle = rgba(ink, 1);
      g.stroke();
    }

    // --- the Sun: a rayed disc (gilt-deep by day, gilt at night: the gilt slot's rule) ------------------------------------
    const sd = sky.sun.dir;
    if (sd[1] > -0.005 && chartProject(sd[0], sd[1], sd[2], cx, cy, R, p)) {
      const S = 9, col = rgba(mixc(PAL.giltDeep, PAL.gilt, n), 1);
      g.fillStyle = col;
      g.strokeStyle = col;
      g.beginPath();
      g.arc(p.x, p.y, S * 0.42, 0, TAU);
      g.fill();
      g.lineWidth = 1.5;
      g.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU, c = Math.cos(a), s = Math.sin(a);
        g.moveTo(p.x + c * S * 0.6, p.y + s * S * 0.6);
        g.lineTo(p.x + c * S * 0.9, p.y + s * S * 0.9);
      }
      g.stroke();
    }

    // --- the Moon with its phase: the bright limb faces the Sun on the chart ----------------------------------------------
    const md = sky.moon.dir;
    if (md[1] > -0.005 && chartProject(md[0], md[1], md[2], cx, cy, R, p)) {
      const rm = 6.5;
      // A point a little toward the Sun along the great circle gives the sunward direction on the chart.
      const dot = sd[0] * md[0] + sd[1] * md[1] + sd[2] * md[2];
      let vx = sd[0] - dot * md[0], vy = sd[1] - dot * md[1], vz = sd[2] - dot * md[2];
      const vl = Math.hypot(vx, vy, vz) || 1;
      vx = md[0] + (vx / vl) * 0.02; vy = md[1] + (vy / vl) * 0.02; vz = md[2] + (vz / vl) * 0.02;
      let ang = 0;
      if (chartProject(vx, vy, vz, cx, cy, R, q)) ang = Math.atan2(q.y - p.y, q.x - p.x);
      const k = sky.moon.illuminated;
      const dark = n < 0.5 ? rgba(PAL.pine, 0.7) : rgba(PAL.pineSurface, 1);
      const lit = rgba(PAL.ivory, 1);
      const rim = n < 0.5 ? rgba(PAL.pine, 1) : rgba(PAL.ivory2, 0.4 + 0.6 * (1 - n));
      g.save();
      g.translate(p.x, p.y);
      g.rotate(ang);
      g.fillStyle = dark;
      g.beginPath();
      g.arc(0, 0, rm, 0, TAU);
      g.fill();
      // Lit region: the sunward half-disc bounded by the terminator ellipse with x-radius rm·(1 − 2k).
      const e = rm * (1 - 2 * k);
      g.fillStyle = lit;
      g.beginPath();
      g.arc(0, 0, rm, -Math.PI / 2, Math.PI / 2, false);
      if (Math.abs(e) > 1e-3) g.ellipse(0, 0, Math.abs(e), rm, 0, Math.PI / 2, -Math.PI / 2, e > 0);
      else g.lineTo(0, -rm);
      g.closePath();
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = rim;
      g.beginPath();
      g.arc(0, 0, rm, 0, TAU);
      g.stroke();
      g.restore();
    }

    g.restore();
  }

  // --- activation, size, triggers ---------------------------------------------------------------------------------------
  function setActive(next) {
    if (next === active) return;
    active = next;
    if (active) {
      measure();
      ensureCatalog();
      schedule();
    } else {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      release();
    }
  }

  /** Free the bitmap while the chart is hidden (the 3D world is back); draw() sizes it again when needed. */
  function release() {
    if (canvas.width || canvas.height) { canvas.width = 0; canvas.height = 0; }
  }

  function measure() {
    const r = canvas.getBoundingClientRect();
    cssW = r.width; cssH = r.height;
  }

  const mo = new MutationObserver(() => {
    setActive(isActive());
    if (active) schedule();
  });
  mo.observe(html, { attributes: true, attributeFilter: ['class', 'data-theme'] });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver((entries) => {
      for (const e of entries) { cssW = e.contentRect.width; cssH = e.contentRect.height; }
      schedule();
    });
    ro.observe(canvas);
  }

  const offObserver = observer.onChange(() => schedule());
  const unsub = store ? store.subscribe((s, changed) => {
    if (changed.indexOf('night') >= 0 || changed.indexOf('starFocus') >= 0 || changed.indexOf('theme') >= 0) schedule();
  }) : null;

  setActive(isActive());
  if (!active) release();   // the 3D path never needs the markup's 480 × 480 bitmap

  return {
    redraw() { if (active) { measure(); schedule(); } },
    get active() { return active; },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      release();
      mo.disconnect();
      if (ro) ro.disconnect();
      offObserver();
      if (unsub) unsub();
    },
  };
}
