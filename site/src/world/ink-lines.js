// Instanced screen-space ink ribbons between directions at infinity (spec 2.8). One draw call for any number of
// segments; used by the constellation figures.
//
// Each instance is one segment between two unit directions A and B (in the parent's frame, e.g. equatorial inside
// eqGroup). The vertex shader rotates both ends into the world, shortens each end by the atlas gap (uGap, along the
// great circle), projects both as directions (camera rotation only, so translation never moves the sky) and extrudes
// a quad in screen space by (width · dpr / 2 + 1) px along the screen normal. A great circle lies in a plane through
// the eye, so its perspective image is a straight line: the ribbon is exact for any segment whose ends are in front of
// the camera. A segment with an end near or behind the eye plane (clip.w < 0.05) is collapsed (it is far outside the
// field of view).
//
// The fragment shader anti-aliases across the ribbon analytically (1 CSS px stays 1 CSS px at any DPR and distance),
// colours it by the local night amount (day ink → night ink), fades it by altitude, calm (× (1 - min(1.15 · calm, 1)):
// 8 % inside a calm rect, 0 under prefers-contrast: more) and the footer, and reveals it during the intro in drawing
// order (aOrder), cutting the segment being drawn at the reveal point.
//
// Misregistration (spec 2.8): the instance buffer holds every segment twice (aPlate 0 / 1). instanceCount is the
// segment count normally and twice it while out of register; plate 1 is offset by uMisregPx and drawn in sage.

import {
  InstancedBufferGeometry, InstancedBufferAttribute, Float32BufferAttribute, Uint16BufferAttribute,
  Mesh, ShaderMaterial, NormalBlending, Vector2,
} from './three.js';
import { COMMON, COMMON_VERTEX } from './glsl/common.js';

const D2R = Math.PI / 180;

const VERTEX = /* glsl */ `
${COMMON_VERTEX}
uniform float uWidth;      // line width, CSS px
uniform float uGap;        // gap at each end, radians
uniform vec2 uReveal;      // the intro window in which the ink draws itself
uniform float uOrderStep;  // 1 / segment count: the share of the reveal each segment takes

attribute vec3 aA;         // end A (direction, parent frame)
attribute vec3 aB;         // end B
attribute float aOrder;    // 0..1 drawing order (segment start)
attribute float aPlate;    // 0 plate A, 1 plate B (misregistration)

varying float vAcross;     // signed distance across the ribbon, device px
varying float vAlong;      // 0 at end A .. 1 at end B
varying float vCut;        // drawn fraction of the segment (intro)
varying float vY;          // world y of the point on the segment (sine of the altitude)
varying float vPlate;

vec4 projDir(vec3 d){ return projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0); }

void collapse(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }   // outside the clip volume: nothing is rasterised

void main(){
  vPlate = aPlate; vAlong = position.x; vAcross = 0.0; vY = 0.0;

  // Intro reveal: segments ink in order; the current one is cut at the reveal point (in the fragment shader).
  float reveal = smoothstep(uReveal.x, uReveal.y, uIntro);
  vCut = clamp((reveal - aOrder) / uOrderStep, 0.0, 1.0);
  if (vCut <= 0.0) { collapse(); return; }

  vec3 a = normalize(mat3(modelMatrix) * aA);
  vec3 b = normalize(mat3(modelMatrix) * aB);
  float c = clamp(dot(a, b), -1.0, 1.0);
  vec3 ta = b - a * c, tb = a - b * c;
  float s = length(ta);
  if (s < 1e-6) { collapse(); return; }
  ta /= s; tb /= s;                                // |b - a c| = |a - b c| = sin(angle)

  // The atlas gap at each star, never more than a third of a short segment.
  float g = min(uGap, acos(c) / 3.0);
  vec3 a2 = a * cos(g) + ta * sin(g);
  vec3 b2 = b * cos(g) + tb * sin(g);
  // Entirely below the horizon (the altitude fade is 0 there): skip the fill.
  if (max(a2.y, b2.y) < -0.0088) { collapse(); return; }

  vec4 ca = projDir(a2), cb = projDir(b2);
  if (ca.w < 0.05 || cb.w < 0.05) { collapse(); return; }

  vec2 halfRes = 0.5 * uRes;
  vec2 sa = ca.xy / ca.w * halfRes, sb = cb.xy / cb.w * halfRes;   // device px from the centre, y up
  vec2 dir = sb - sa;
  float len = length(dir);
  dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = 0.5 * uWidth * uDpr + 1.0;             // half-width plus one pixel of anti-aliasing
  vec2 p = mix(sa, sb, position.x) + nrm * (position.y * hw);
  if (aPlate > 0.5) p += uMisregPx;                 // plate B: the misregistered copy
  gl_Position = vec4(p / halfRes, 0.0, 1.0);        // w = 1: varyings interpolate linearly in screen space
  vAcross = position.y * hw;
  vY = mix(a2.y, b2.y, position.x);
}
`;

const FRAGMENT = /* glsl */ `
${COMMON}
uniform float uWidth;
uniform vec3 uDayInk;
uniform float uDayAlpha;
uniform vec3 uNightInk;
uniform float uNightAlpha;
uniform vec3 uPlateInk;
uniform float uPlateAlpha;

varying float vAcross;
varying float vAlong;
varying float vCut;
varying float vY;
varying float vPlate;

void main(){
  if (vAlong > vCut) discard;                        // the ink has not reached this part of the segment yet
  float hw = 0.5 * uWidth * uDpr;
  float cov = 1.0 - smoothstep(hw - 0.5, hw + 0.5, abs(vAcross));
  float alt = asin(clamp(vY, -1.0, 1.0));
  float n = nightAt(alt01(alt));
  vec3 col = mix(uDayInk, uNightInk, n);
  float a = mix(uDayAlpha, uNightAlpha, n);
  if (vPlate > 0.5) { col = uPlateInk; a *= uPlateAlpha * smoothstep(0.0, 0.15, uMisreg); }
  // Calm: 8 % at the nominal calm peak (0.8), 0 under prefers-contrast: more (0.95), as the sky's rings (review art-03).
  a *= cov * smoothstep(radians(-0.5), radians(2.0), alt) * (1.0 - min(calmMask() * 1.15, 1.0)) * (1.0 - uFooter) * uInkGain;
  if (a < 0.002) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}
`;

/**
 * @typedef {object} InkStyle
 * @property {string} color   a palette key (world/palette.js), e.g. 'sage', 'ivory2'
 * @property {number} alpha   0..1
 */

/**
 * Create one instanced ribbon mesh for a set of segments between directions.
 * @param {object} opts
 * @param {import('./index.js').WorldContext} opts.ctx  the world context (palette and shared uniforms)
 * @param {Float32Array} opts.pairsA   end A directions, count × 3 (unit vectors in the parent's frame)
 * @param {Float32Array} opts.pairsB   end B directions, count × 3
 * @param {Float32Array} [opts.order]  drawing order 0..1 per segment (its start); default i / count
 * @param {number} [opts.widthCss=1]   line width, CSS px
 * @param {number} [opts.gapDeg=0.6]   gap at each end, degrees (capped at a third of the segment)
 * @param {'eq'|'scene'} [opts.parent='eq']
 * @param {InkStyle} [opts.day]        default sage at 38 % (spec 1.2, constellation figures)
 * @param {InkStyle} [opts.night]      default ivory-2 at 20 %
 * @param {InkStyle} [opts.plate]      misregistered plate B; alpha is relative to plate A (default sage, 0.7)
 * @param {[number, number]} [opts.reveal=[0.5, 0.95]]  the uIntro window in which the lines draw themselves
 * @param {number} [opts.renderOrder=-95]
 * @param {string} [opts.name='ink-lines']
 * @returns {{ object3d: Mesh, parent: 'eq'|'scene', count: number, material: ShaderMaterial,
 *   geometry: InstancedBufferGeometry, setWidth: (css: number) => void, setPlates: (two: boolean) => void,
 *   dispose: () => void }}
 */
export function createInkLines(opts) {
  const {
    ctx, pairsA, pairsB, order,
    widthCss = 1, gapDeg = 0.6, parent = 'eq',
    day = { color: 'sage', alpha: 0.38 },
    night = { color: 'ivory2', alpha: 0.2 },
    plate = { color: 'sage', alpha: 0.7 },
    reveal = [0.5, 0.95],
    renderOrder = -95,
    name = 'ink-lines',
  } = opts;
  if (!ctx) throw new Error('createInkLines: ctx is required');
  const count = Math.min(pairsA.length, pairsB.length) / 3 | 0;
  const { u, palette } = ctx;

  // Instance data: every segment twice (plate A, then plate B).
  const A = new Float32Array(count * 6), B = new Float32Array(count * 6);
  const O = new Float32Array(count * 2), P = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      A[i * 3 + k] = A[(count + i) * 3 + k] = pairsA[i * 3 + k];
      B[i * 3 + k] = B[(count + i) * 3 + k] = pairsB[i * 3 + k];
    }
    O[i] = O[count + i] = order ? order[i] : i / Math.max(1, count);
    P[i] = 0; P[count + i] = 1;
  }

  const geometry = new InstancedBufferGeometry();
  // The quad: position.x ∈ {0, 1} along the segment, position.y ∈ {-1, 1} across it.
  geometry.setAttribute('position', new Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
  geometry.setIndex(new Uint16BufferAttribute([0, 1, 2, 2, 1, 3], 1));
  geometry.setAttribute('aA', new InstancedBufferAttribute(A, 3));
  geometry.setAttribute('aB', new InstancedBufferAttribute(B, 3));
  geometry.setAttribute('aOrder', new InstancedBufferAttribute(O, 1));
  geometry.setAttribute('aPlate', new InstancedBufferAttribute(P, 1));
  geometry.instanceCount = count;

  const color = (key) => (palette[key] || palette.sage).clone();
  const material = new ShaderMaterial({
    name,
    uniforms: {
      ...u,
      uWidth: { value: widthCss },
      uGap: { value: gapDeg * D2R },
      uReveal: { value: new Vector2(reveal[0], reveal[1]) },
      uOrderStep: { value: 1 / Math.max(1, count) },
      uDayInk: { value: color(day.color) },
      uDayAlpha: { value: day.alpha },
      uNightInk: { value: color(night.color) },
      uNightAlpha: { value: night.alpha },
      uPlateInk: { value: color(plate.color) },
      uPlateAlpha: { value: plate.alpha },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    blending: NormalBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;   // identity inside its parent

  let two = false;
  return {
    object3d: mesh,
    parent,
    count,
    material,
    geometry,
    /** Line width in CSS px (the tier's lineWidth). */
    setWidth(css) { material.uniforms.uWidth.value = css; },
    /** Draw plate B too (while out of register). No allocation; only the instance count changes. */
    setPlates(on) {
      if (on === two) return;
      two = on;
      geometry.instanceCount = on ? count * 2 : count;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
