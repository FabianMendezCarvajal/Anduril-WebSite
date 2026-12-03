// The shared uniforms (spec 2.4): one object of THREE.Uniforms, created by world/index.js and handed to every module as
// ctx.u. world/index.js writes them once per rendered frame from the FrameState; modules never write them.
//
// Rule for modules: any material whose shader includes COMMON (glsl/common.js) declares ALL shared uniforms, so spread
// the whole object, then add your own:  uniforms: { ...ctx.u, uMagLimit: { value: 6 } }.
// The Uniform objects are shared by reference, so one write reaches every material. (Unused uniforms are optimised
// out by the GLSL compiler and cost nothing at upload.)

import { Uniform, Vector2, Vector4 } from './three.js';
import { createPalette, KEYS, UNIFORM_NAMES } from './palette.js';
import { SCREEN } from './layout.js';

/** Number of calm rect slots (uCalm[4]) and pine rect slots (uPineRect[2]). */
export const CALM_SLOTS = 4;
export const PINE_SLOTS = 2;

/**
 * @typedef {object} SharedUniforms
 * @property {Uniform<Vector2>} uRes          drawing-buffer size, device px
 * @property {Uniform<number>} uDpr           device pixel ratio actually used (drawing buffer / CSS size)
 * @property {Uniform<number>} uNight         theme, 0 day .. 1 night
 * @property {Uniform<number>} uNightSpread   0.35 (dusk falls from the zenith down); 0 under reduced motion
 * @property {Uniform<Vector4[]>} uCalm       4 calm rects in gl_FragCoord px (x0, y0, x1, y1, y up); empty when x1 <= x0
 * @property {Uniform<number>} uCalmFeather   64 CSS px × dpr
 * @property {Uniform<number>} uCalmStrength  0.8; 0.95 under prefers-contrast: more
 * @property {Uniform<Vector4[]>} uPineRect   2 pine panel rects in gl_FragCoord px (already inset 24 CSS px)
 * @property {Uniform<number>} uPineFeather   24 CSS px × dpr
 * @property {Uniform<number>} uIntro         0..1 first-load reveal; 1 when skipped or done
 * @property {Uniform<number>} uMisreg        0..1 out-of-register amount
 * @property {Uniform<Vector2>} uMisregPx     plate B offset in device px = uMisreg · (4, -2) · dpr (y up)
 * @property {Uniform<number>} uShear         0..1 sector shear
 * @property {Uniform<number>} uGiltSun       gilt slot weights; at most one is non-zero
 * @property {Uniform<number>} uGiltBearing
 * @property {Uniform<number>} uGiltRoute
 * @property {Uniform<number>} uGiltMethod
 * @property {Uniform<number>} uFooter        0..1 footer resolve
 * @property {Uniform<number>} uInkGain       decorative sky and ground ink gain: 1; 0.5 under prefers-contrast: more
 *                                            (spec 6.7). Feedback ink (active bearing and routes, waypoints, markers,
 *                                            survey hills) and the rose stay at full strength.
 * @property {Uniform} uIvory  palette, linear THREE.Color (vec3): uIvory, uVellum, uRule, uPine, uMoss, uSage, uGilt,
 *                             uGiltDeep, uPineDeep, uPineSurface, uPineRule, uIvory2
 */

/**
 * Create the shared uniforms with neutral initial values (day, intro done, no calm or pine rects, gilt slot on the Sun).
 * @param {ReturnType<typeof createPalette>} [palette]
 * @returns {SharedUniforms}
 */
export function createUniforms(palette = createPalette()) {
  const u = {
    uRes: new Uniform(new Vector2(1, 1)),
    uDpr: new Uniform(1),
    uNight: new Uniform(0),
    uNightSpread: new Uniform(SCREEN.NIGHT_SPREAD),
    uCalm: new Uniform(Array.from({ length: CALM_SLOTS }, () => new Vector4(0, 0, 0, 0))),
    uCalmFeather: new Uniform(SCREEN.CALM_FEATHER),
    uCalmStrength: new Uniform(SCREEN.CALM_STRENGTH),
    uPineRect: new Uniform(Array.from({ length: PINE_SLOTS }, () => new Vector4(0, 0, 0, 0))),
    uPineFeather: new Uniform(SCREEN.PINE_FEATHER),
    uIntro: new Uniform(1),
    uMisreg: new Uniform(0),
    uMisregPx: new Uniform(new Vector2(0, 0)),
    uShear: new Uniform(0),
    uGiltSun: new Uniform(1),
    uGiltBearing: new Uniform(0),
    uGiltRoute: new Uniform(0),
    uGiltMethod: new Uniform(0),
    uFooter: new Uniform(0),
    uInkGain: new Uniform(1),
  };
  for (const k of KEYS) u[UNIFORM_NAMES[k]] = new Uniform(palette[k].clone());
  return u;
}

/** Names of every shared uniform (the keys of createUniforms()). */
export const SHARED_UNIFORM_NAMES = Object.freeze(Object.keys(createUniforms()));
