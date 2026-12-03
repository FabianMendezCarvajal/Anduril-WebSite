// Tweens, springs and easings for the per-frame paths (spec 7.4). No three.js, no DOM, no allocation in step().
// There is no animation library: ui/theme.js's night tween and everything driven by the director use these, on the
// frame ticker's clock (core/ticker.js).
//
//   const t = tween({ value: 0 });           t.to(1, 0.6, easeOutCubic);   each frame: t.step(dt) → value
//   const s = spring({ omega: 14 });         s.target = 1;                 each frame: s.step(dt) → value
//   const r = pendulum({ k: 40, c: 7 });     r.velocity = 9;               each frame: r.step(dt) → angle
// All three expose `active` (still moving) so the director can keep the dirty flag set while anything animates.

/** Clamp to [0, 1]. */
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Linear interpolation. */
export const lerp = (a, b, t) => a + (b - a) * t;
/** GLSL-style smoothstep. */
export function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
/**
 * Frame-rate independent exponential approach: moves `current` toward `target` by 1 - exp(-lambda · dt).
 * The camera rig damps with lambda = 10 (spec 2.13).
 */
export const damp = (current, target, lambda, dt) => current + (target - current) * (1 - Math.exp(-lambda * dt));

// Easings: f(0) = 0, f(1) = 1, input clamped.
export const linear = (t) => clamp01(t);
export const easeInOutSine = (t) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInCubic = (t) => Math.pow(clamp01(t), 3);
export const easeInOutCubic = (t) => {
  t = clamp01(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/**
 * A CSS cubic-bezier(x1, y1, x2, y2) easing function (Newton iterations with a bisection fallback).
 * @returns {(t: number) => number}
 */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (u) => ((ax * u + bx) * u + cx) * u;
  const sy = (u) => ((ay * u + by) * u + cy) * u;
  const dsx = (u) => (3 * ax * u + 2 * bx) * u + cx;
  return (t) => {
    const x = clamp01(t);
    if (x === 0 || x === 1) return x;
    let u = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(u) - x;
      if (Math.abs(e) < 1e-7) return sy(u);
      const d = dsx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= e / d;
    }
    let lo = 0, hi = 1;
    u = x;
    for (let i = 0; i < 30; i++) {
      const v = sx(u);
      if (Math.abs(v - x) < 1e-7) break;
      if (v < x) lo = u; else hi = u;
      u = (lo + hi) / 2;
    }
    return sy(u);
  };
}

/** The site's theme curve, cubic-bezier(.65, 0, .35, 1), used by the 1.2 s day / night transition (spec 1.2). */
export const easeTheme = cubicBezier(0.65, 0, 0.35, 1);

/**
 * A time-based tween of one number.
 * @param {{ value?: number, ease?: (t: number) => number }} [opts]
 * @returns {{
 *   value: number, active: boolean,
 *   to: (target: number, duration: number, ease?: (t: number) => number) => void,
 *   set: (v: number) => void,
 *   step: (dt: number) => number,
 * }}
 *   to() starts from the current value (duration <= 0 jumps). step(dt) advances by dt seconds and returns the value.
 */
export function tween(opts = {}) {
  let from = opts.value ?? 0, target = from, elapsed = 0, duration = 0;
  let ease = opts.ease ?? easeInOutCubic;
  const t = {
    value: from,
    active: false,
    to(nextTarget, dur, e) {
      if (e) ease = e;
      if (!(dur > 0)) { t.set(nextTarget); return; }
      if (nextTarget === target && t.active) return;
      from = t.value; target = nextTarget; elapsed = 0; duration = dur;
      t.active = from !== target;
      if (!t.active) t.value = target;
    },
    set(v) {
      from = target = t.value = v;
      elapsed = duration = 0;
      t.active = false;
    },
    step(dt) {
      if (!t.active) return t.value;
      elapsed += dt;
      const k = elapsed >= duration ? 1 : elapsed / duration;
      t.value = from + (target - from) * ease(k);
      if (k >= 1) { t.value = target; t.active = false; }
      return t.value;
    },
  };
  return t;
}

/**
 * A damped spring toward `target`. zeta = 1 (default) is critically damped and integrated in closed form, so it is
 * exact and stable at any dt; other zeta values are integrated with semi-implicit Euler in steps of at most 1/240 s.
 * The 02 symptom targets use omega = 14 rad/s (about 250 ms to settle).
 * @param {{ omega?: number, zeta?: number, value?: number, target?: number, precision?: number }} [opts]
 * @returns {{ value: number, velocity: number, target: number, active: boolean, step: (dt: number) => number, set: (v: number) => void }}
 *   Write `target` (and optionally `velocity`) directly. set(v) jumps to v at rest (reduced motion). active is false once
 *   |value - target| and |velocity| are under `precision` (default 1e-4), and the value is then snapped to the target.
 */
export function spring(opts = {}) {
  const omega = opts.omega ?? 14;
  const zeta = opts.zeta ?? 1;
  const eps = opts.precision ?? 1e-4;
  const s = {
    value: opts.value ?? 0,
    velocity: 0,
    target: opts.target ?? opts.value ?? 0,
    active: false,
    set(v) { s.value = s.target = v; s.velocity = 0; s.active = false; },
    step(dt) {
      const x0 = s.value - s.target, v0 = s.velocity;
      if (Math.abs(x0) < eps && Math.abs(v0) < eps) {
        s.value = s.target; s.velocity = 0; s.active = false;
        return s.value;
      }
      s.active = true;
      if (zeta === 1) {
        const e = Math.exp(-omega * dt);
        const c2 = v0 + omega * x0;
        s.value = s.target + (x0 + c2 * dt) * e;
        s.velocity = (c2 - omega * (x0 + c2 * dt)) * e;
      } else {
        let x = x0, v = v0, left = dt;
        while (left > 1e-9) {
          const h = left > 1 / 240 ? 1 / 240 : left;
          v += (-omega * omega * x - 2 * zeta * omega * v) * h;
          x += v * h;
          left -= h;
        }
        s.value = s.target + x; s.velocity = v;
      }
      return s.value;
    },
  };
  s.active = s.value !== s.target;
  return s;
}

/**
 * The rose's pendulum spring (spec 3.12): θ'' = -k · sin(θ - target) - c · θ'. Defaults k = 40, c = 7 (one small
 * overshoot past west). Reduced motion uses c = 12.6 (critically damped, no overshoot): pass `c` or set `r.c`.
 * Angles in radians; integrated in steps of at most 1/240 s. While `held` is true the spring does not move (dragging).
 * @param {{ k?: number, c?: number, value?: number, target?: number, precision?: number }} [opts]
 * @returns {{ value: number, velocity: number, target: number, k: number, c: number, held: boolean, active: boolean,
 *             step: (dt: number) => number, set: (v: number) => void, impulse: (w: number) => void }}
 *   impulse(w) adds angular velocity w (rad/s): "Turn the rose" uses 9, the footer wordmark 6.
 */
export function pendulum(opts = {}) {
  const eps = opts.precision ?? 1e-4;
  const p = {
    value: opts.value ?? 0,
    velocity: 0,
    target: opts.target ?? 0,
    k: opts.k ?? 40,
    c: opts.c ?? 7,
    held: false,
    active: false,
    set(v) { p.value = v; p.velocity = 0; p.active = false; },
    impulse(w) { p.velocity += w; p.active = true; },
    step(dt) {
      if (p.held) { p.velocity = 0; return p.value; }
      // Bring the angle back near the target first, so a full turn settles on west instead of unwinding.
      let x = p.value - p.target;
      x -= Math.round(x / (2 * Math.PI)) * 2 * Math.PI;
      let v = p.velocity;
      if (Math.abs(x) < eps && Math.abs(v) < eps) {
        p.value = p.target; p.velocity = 0; p.active = false;
        return p.value;
      }
      p.active = true;
      let left = dt;
      while (left > 1e-9) {
        const h = left > 1 / 240 ? 1 / 240 : left;
        v += (-p.k * Math.sin(x) - p.c * v) * h;
        x += v * h;
        left -= h;
      }
      p.value = p.target + x; p.velocity = v;
      return p.value;
    },
  };
  return p;
}
