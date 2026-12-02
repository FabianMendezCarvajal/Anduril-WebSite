// The star field (spec 1.2 "Stars", 2.7): the 5,080 catalogue stars as one Points draw call in the equatorial group.
//
// Day: pine ink discs, 1.7 to 7.5 CSS px across by magnitude, alpha 60 to 100 %; stars brighter than magnitude 1.5 get
// the star-atlas hairline ring 2 px outside the disc. Night: ivory cores, 1.9 to 9 CSS px, with a soft gaussian halo
// for stars brighter than magnitude 3.5; blue stars (B-V < 0) lean to ivory-2. No twinkle. The size curve is
// pow(t, 1.25) of the magnitude rank, so the middle magnitudes (3-4) read clearly above the Milky Way stipple and the
// atlas hierarchy holds (review art-01; the first draft's 1.4-6.5 / 1.6-8 px, pow 1.6, made them dust).
//
// Dusk falls from the zenith down (nightSweep), and the stars light brightest first: a star of magnitude m lights when
// the local night amount passes th = 0.75 · (m + 1.5) / (magLimit + 1.5), while unlit ink fades out between 0.2 and
// 0.6. The same threshold against the intro prints the stars brightest first on first load. Inside a pine panel the
// stars are at local night (pine mask).
//
// Everything that depends only on the star (night amount, calm, sizes, alphas) is computed once per vertex: a point
// has one vertex, so the glyph is never split between two states. The calm and pine masks are evaluated at the star's
// projected centre with vertex-side copies of the shared mask functions (the shared ones read gl_FragCoord).
//
// Calm: spec 6 / Appendix A require stars at ≤ 15 % inside a calm rect. calmMask() peaks at uCalmStrength (0.8, or
// 0.95 under prefers-contrast: more), so the factor is 1 - 0.85 · calm / 0.8 (15 % at 0.8, 0 at 0.95), which is the
// spec's (1 - 0.85 · calm) with calm normalised to its nominal peak.
//
// Uniforms owned (spec 7.3): uMagLimit (tier magnitude limit) and uHover (catalogue index of the hovered star or -1).
// Reads FrameState: starHover.

import {
  BufferGeometry, BufferAttribute, Float32BufferAttribute, Points, ShaderMaterial, NormalBlending,
} from './three.js';
import { COMMON, COMMON_VERTEX } from './glsl/common.js';

/** Render order of the star Points (spec 2.2). */
export const STARS_RENDER_ORDER = -90;

/**
 * Number of catalogue stars with magnitude <= limit. The catalogue is sorted brightest first, so this is the draw
 * range prefix (6.0 → 5,080; 5.5 → 3,018; 5.2 → 2,195).
 * @param {Float32Array} mag catalogue magnitudes
 * @param {number} limit
 */
export function starCountForMag(mag, limit) {
  // Binary search on the sorted magnitudes (first index with mag > limit).
  let lo = 0, hi = mag.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (mag[mid] <= limit) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** GLSL: the calm factor for dots (stars, Sun, Moon): 15 % at the nominal calm peak 0.8, 0 under contrast-more. */
export const DOT_CALM_GLSL = /* glsl */ `
float dotCalm(float calm){ return clamp(1.0 - 0.85 * calm / 0.8, 0.0, 1.0); }
`;

/**
 * GLSL (vertex stage): the shared calm and pine masks evaluated at a point given in gl_FragCoord px (y up), for
 * glyphs whose state is decided once per vertex. Same maths as rectDist / calmMask / pineMask in glsl/common.js.
 */
export const POINT_MASKS_GLSL = /* glsl */ `
float ptRectDist(vec4 r, vec2 p){
  if (r.z <= r.x) return 1e6;
  vec2 d = max(r.xy - p, p - r.zw);
  return max(d.x, d.y);
}
float ptCalm(vec2 p){
  float m = 0.0;
  for (int i = 0; i < 4; i++) m = max(m, 1.0 - smoothstep(0.0, uCalmFeather, ptRectDist(uCalm[i], p)));
  return m * uCalmStrength;
}
float ptPine(vec2 p){
  float m = 0.0;
  for (int i = 0; i < 2; i++) m = max(m, 1.0 - smoothstep(-uPineFeather, 0.0, ptRectDist(uPineRect[i], p)));
  return m;
}
`;

const VERTEX = /* glsl */ `
${COMMON_VERTEX}
${POINT_MASKS_GLSL}
${DOT_CALM_GLSL}
uniform float uMagLimit;   // faintest magnitude drawn (tier)
uniform float uHover;      // catalogue index of the hovered / focused star, or -1
uniform float uMaxPoint;   // the GPU's largest point size, device px

attribute float aMag;
attribute float aBV;
attribute float aIndex;

varying vec4 vRadii;   // x ink disc radius, y night core radius, z halo sigma, w sprite size (device px)
varying vec4 vAlpha;   // x ink alpha, y lit alpha, z hover ring alpha, w day ring (0/1)
varying vec2 vHalo;    // x halo peak alpha, y hover ring radius (device px)
varying vec3 vCore;    // night core colour (linear)
varying float vInk;    // night amount at the star (theme and pine panel), for the hover ring's --ink colour

void main(){
  // A direction placed 1 unit in front of the camera projects like a point at infinity (spec 2.7).
  vec3 dW = normalize(mat3(modelMatrix) * position);
  vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * dW, 1.0);
  gl_Position = clip;
  vRadii = vec4(0.0); vAlpha = vec4(0.0); vHalo = vec2(0.0); vCore = uIvory; vInk = 0.0;
  // Behind the camera: outside the clip volume, so nothing is rasterised.
  if (clip.w <= 1e-4) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; return; }

  vec2 frag = (clip.xy / clip.w * 0.5 + 0.5) * uRes;           // the star's centre in gl_FragCoord px
  float alt = asin(clamp(dW.y, -1.0, 1.0));
  float n = max(nightSweep(alt01(alt)), ptPine(frag));         // nightAt() at the star
  float calm = ptCalm(frag);

  // Size by magnitude (CSS px diameters).
  float t = clamp((uMagLimit - aMag) / (uMagLimit + 1.5), 0.0, 1.0);
  float tp = pow(t, 1.25);
  float dayD = mix(1.7, 7.5, tp);
  float nightD = mix(1.9, 9.0, tp);

  // Brightest first: lit in order of magnitude as the local night deepens; the intro prints them the same way.
  float th = 0.75 * (aMag + 1.5) / (uMagLimit + 1.5);
  float lit = smoothstep(th, th + 0.12, n);
  float intro = smoothstep(th, th + 0.12, smoothstep(0.3, 0.85, uIntro));
  float altFade = smoothstep(radians(-0.5), radians(2.0), alt) * (1.0 - uFooter);
  float fade = altFade * dotCalm(calm) * intro * uInkGain;   // uInkGain: 50 % under prefers-contrast: more

  float inkA = mix(0.6, 1.0, t) * (1.0 - smoothstep(0.2, 0.6, n)) * fade;
  float litA = mix(0.55, 1.0, t) * lit * fade;

  // Night halo for stars brighter than magnitude 3.5, stronger and wider for brighter stars.
  float hb = clamp((3.5 - aMag) / 5.0, 0.0, 1.0);
  float sigma = mix(1.5, 4.5, hb);                              // CSS px
  float ringOn = aMag < 1.5 ? 1.0 : 0.0;                         // the atlas ring (day)

  // Hover / focus: a 1 px ring 5 px outside the visible disc, in --ink (not gilt).
  float hover = abs(aIndex - uHover) < 0.5 ? 1.0 : 0.0;
  float visD = mix(dayD, nightD, lit);

  // Sprite: the largest of the glyphs, plus the plate-B offset, the hover ring and an anti-aliasing margin.
  float glyph = max(dayD + ringOn * 6.0, max(nightD, hb > 0.0 ? 6.0 * sigma : 0.0));
  glyph = max(glyph, hover * (visD + 12.0));
  float spriteCss = glyph + 2.0 * length(uMisregPx) / uDpr + 2.0;
  float sprite = min(spriteCss * uDpr, uMaxPoint);
  gl_PointSize = sprite;
  // Nothing to draw (below the horizon, not yet printed, under the footer): cull the sprite instead of shading it.
  if (inkA + litA + hover * altFade <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

  vRadii = vec4(0.5 * dayD * uDpr, 0.5 * nightD * uDpr, sigma * uDpr, sprite);
  vAlpha = vec4(inkA, litA, hover * altFade * (1.0 - 0.5 * calm), ringOn);
  vHalo = vec2(0.55 * hb, (0.5 * visD + 5.0) * uDpr);
  // Blue stars (B-V < 0) lean to ivory-2; never saturated.
  vCore = mix(uIvory, uIvory2, clamp(-aBV / 0.3, 0.0, 1.0) * 0.7);
  vInk = n;
}
`;

const FRAGMENT = /* glsl */ `
${COMMON}
varying vec4 vRadii;
varying vec4 vAlpha;
varying vec2 vHalo;
varying vec3 vCore;
varying float vInk;

// Coverage of a disc of radius r (px) at distance d (px), anti-aliased over one pixel; the smallest discs (r near
// the 1 px footprint) get a slightly wider ramp so they read as round dots rather than plus signs.
float disc(float d, float r){ float aa = mix(0.8, 0.5, smoothstep(1.0, 2.0, r)); return 1.0 - smoothstep(r - aa, r + aa, d); }
// Coverage of a ring of radius r and half-width hw (px).
float ring(float d, float r, float hw){ return 1.0 - smoothstep(hw - 0.5, hw + 0.5, abs(d - r)); }
// Premultiplied "over": paint colour c at alpha a over the accumulator.
vec4 over(vec4 acc, vec3 c, float a){ return vec4(c * a + acc.rgb * (1.0 - a), a + acc.a * (1.0 - a)); }

void main(){
  if (vAlpha.x + vAlpha.y + vAlpha.z <= 0.0) discard;
  // gl_PointCoord runs top-left → bottom-right; p is in device px from the centre, y down.
  vec2 p = (gl_PointCoord - 0.5) * vRadii.w;
  float d = length(p);

  // Tiny discs keep a 1 device-px footprint with their ink conserved (no shimmer as the sky turns).
  float rInk = max(vRadii.x, 1.0), kInk = (vRadii.x * vRadii.x) / (rInk * rInk);
  float rLit = max(vRadii.y, 1.0), kLit = (vRadii.y * vRadii.y) / (rLit * rLit);

  vec4 acc = vec4(0.0);

  // Plate B (misregistration): the same disc in sage, offset by uMisregPx (y up → y down here), under plate A.
  if (uMisreg > 0.001) {
    float db = length(p - vec2(uMisregPx.x, -uMisregPx.y));
    float b = vAlpha.x * kInk * disc(db, rInk) + vAlpha.y * kLit * disc(db, rLit);
    acc = over(acc, uSage, min(b, 1.0) * 0.7 * smoothstep(0.0, 0.15, uMisreg));
  }

  // Plate A, day: the pine ink disc, plus the hairline atlas ring 2 px outside it for the brightest stars.
  float inkCov = disc(d, rInk) * kInk;
  if (vAlpha.w > 0.5) inkCov = max(inkCov, ring(d, vRadii.x + 2.0 * uDpr, 0.5 * uDpr));
  acc = over(acc, uPine, vAlpha.x * inkCov);

  // Night: the ivory core and its gaussian halo.
  float halo = vHalo.x * exp(-d * d / (2.0 * vRadii.z * vRadii.z));
  acc = over(acc, vCore, vAlpha.y * max(disc(d, rLit) * kLit, halo));

  // Hover / focus ring in --ink (pine by day, ivory by night).
  if (vAlpha.z > 0.0) acc = over(acc, mix(uPine, uIvory, vInk), vAlpha.z * ring(d, vHalo.y, 0.5 * uDpr));

  if (acc.a < 0.002) discard;
  gl_FragColor = vec4(acc.rgb / acc.a, acc.a);
  #include <colorspace_fragment>
}
`;

/**
 * Create the star field module (spec 7.3).
 * @param {import('./index.js').WorldContext} ctx
 */
export function createStars(ctx) {
  const { cat, u, renderer } = ctx;

  const geometry = new BufferGeometry();
  // Positions are the catalogue's equatorial unit vectors, shared (not copied).
  geometry.setAttribute('position', new BufferAttribute(cat.positions, 3));
  geometry.setAttribute('aMag', new BufferAttribute(cat.mag, 1));
  geometry.setAttribute('aBV', new BufferAttribute(cat.bv, 1));
  const index = new Float32Array(cat.count);
  for (let i = 0; i < cat.count; i++) index[i] = i;
  geometry.setAttribute('aIndex', new Float32BufferAttribute(index, 1));

  // The largest point size the GPU draws; glyphs are cropped rather than mis-scaled beyond it.
  let maxPoint = 256;
  try {
    const gl = renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    if (range && range[1] > 0) maxPoint = range[1];
  } catch (e) { /* keep the default */ }

  const material = new ShaderMaterial({
    name: 'stars',
    uniforms: {
      ...u,
      uMagLimit: { value: ctx.q.magLimit },
      uHover: { value: -1 },
      uMaxPoint: { value: maxPoint },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    blending: NormalBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const points = new Points(geometry, material);
  points.name = 'stars';
  points.renderOrder = STARS_RENDER_ORDER;
  points.frustumCulled = false;
  points.matrixAutoUpdate = false;   // identity inside eqGroup

  /** Apply a tier: the draw range is the prefix of stars at or above the tier's magnitude limit. */
  function setQuality(q) {
    const lim = q && typeof q.magLimit === 'number' ? q.magLimit : 6.0;
    material.uniforms.uMagLimit.value = lim;
    geometry.setDrawRange(0, starCountForMag(cat.mag, lim));
  }
  setQuality(ctx.q);

  return {
    object3d: points,
    parent: 'eq',
    /** @param {number} t @param {number} dt @param {import('../core/frame.js').FrameState} f */
    update(t, dt, f) {
      const h = f && typeof f.starHover === 'number' ? f.starHover : -1;
      material.uniforms.uHover.value = h;
    },
    setTheme() { /* the shader reads uNight */ },
    setQuality,
    /** The number of stars drawn (draw range), for QA. */
    get count() { return geometry.drawRange.count; },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
