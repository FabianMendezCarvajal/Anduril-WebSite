// The shared GLSL (spec 2.5). Written in three's default dialect (attribute / varying / gl_FragColor / texture2D);
// three compiles it as GLSL ES 3.00 on WebGL2, so fwidth / dFdx work without extensions.
//
// Exports:
//   COMMON            fragment-shader chunk: every shared uniform (world/uniforms.js) + the helpers below.
//                     Include it at the top of a fragment shader:  `${COMMON}\nvoid main(){ … #include <colorspace_fragment> }`
//   COMMON_UNIFORMS   the shared uniform declarations only (also valid in vertex shaders)
//   COMMON_VERTEX     vertex-shader chunk: COMMON_UNIFORMS + constants + hashes + nightSweep() + alt01()
//                     (everything that does not need gl_FragCoord or derivatives)
//
// Helpers in COMMON (fragment only where noted):
//   float rectDist(vec4 r)                 signed px distance from gl_FragCoord to rect r (< 0 inside; 1e6 if empty)  [frag]
//   float calmMask()                       0..uCalmStrength: how much the calm rects quiet this pixel                 [frag]
//   float pineMask()                       0..1: inside a pine panel (feathered inward)                               [frag]
//   float nightSweep(float a01)            theme with dusk falling from the zenith down, no pine mask
//   float nightAt(float a01)               max(nightSweep(a01), pineMask()); a01 = 0 at the horizon / ground, 1 zenith [frag]
//   float alt01(float altRad)              a01 for an altitude: clamp((alt + 10°) / 100°, 0, 1)
//   float aaLine(float d, float fw, float widthCss)   anti-aliased line coverage; d and fw in the same unit
//   float angleFw(float a)                 seam-safe fwidth of an angle that wraps at ±PI                             [frag]
//   float hash11(float), hash12(vec2), hash13(vec3)   Dave Hoskins "hash without sine", 0..1
//   vec3  giltSlot(float n)                gilt-deep by day, gilt by night
//   vec3  dayNight(vec3 day, vec3 night, float n)   = mix(day, night, n)
//   W_PI, W_TAU, W_DEG                     constants (named so they never clash with three's PI defines)
//
// Include exactly one chunk per stage (COMMON_VERTEX in the vertex shader, COMMON in the fragment shader); the two
// declare the same uniforms, which GLSL allows across stages. End every fragment shader with
// `#include <colorspace_fragment>` so the linear palette is written as exact sRGB.

export const COMMON_UNIFORMS = /* glsl */ `
uniform vec2 uRes;
uniform float uDpr;
uniform float uNight;
uniform float uNightSpread;
uniform vec4 uCalm[4];
uniform float uCalmFeather;
uniform float uCalmStrength;
uniform vec4 uPineRect[2];
uniform float uPineFeather;
uniform float uIntro;
uniform float uMisreg;
uniform vec2 uMisregPx;
uniform float uShear;
uniform float uGiltSun;
uniform float uGiltBearing;
uniform float uGiltRoute;
uniform float uGiltMethod;
uniform float uFooter;
uniform float uInkGain;
uniform vec3 uIvory;
uniform vec3 uVellum;
uniform vec3 uRule;
uniform vec3 uPine;
uniform vec3 uMoss;
uniform vec3 uSage;
uniform vec3 uGilt;
uniform vec3 uGiltDeep;
uniform vec3 uPineDeep;
uniform vec3 uPineSurface;
uniform vec3 uPineRule;
uniform vec3 uIvory2;
`;

/** Helpers that are valid in both stages. */
const SHARED_FUNCS = /* glsl */ `
#define W_PI 3.14159265358979
#define W_TAU 6.28318530717959
#define W_DEG 0.0174532925199433

// Dave Hoskins, "Hash without Sine" (MIT), https://www.shadertoy.com/view/4djSRW
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }

// a01 for an altitude in radians: 0 at -10 deg (and on the ground), 1 at the zenith.
float alt01(float altRad){ return clamp((altRad + 0.1745) / 1.7453, 0.0, 1.0); }

// The theme with dusk falling from the zenith down (no pine mask).
float nightSweep(float a01){
  return clamp(uNight * (1.0 + uNightSpread) - uNightSpread * (1.0 - a01), 0.0, 1.0);
}

// anti-aliased line of a given CSS width; d and fw in the same unit
float aaLine(float d, float fw, float widthCss){
  float px = abs(d) / max(fw, 1e-7);
  float hw = 0.5 * widthCss * uDpr;
  return 1.0 - smoothstep(hw - 0.5, hw + 0.5, px);
}

vec3 giltSlot(float n){ return mix(uGiltDeep, uGilt, n); }   // day gilt-deep, night gilt
vec3 dayNight(vec3 day, vec3 night, float n){ return mix(day, night, n); }
`;

/** Helpers that need gl_FragCoord or derivatives (fragment stage only). */
const FRAG_FUNCS = /* glsl */ `
// < 0 inside, px (gl_FragCoord space)
float rectDist(vec4 r){
  if (r.z <= r.x) return 1e6;
  vec2 p = gl_FragCoord.xy;
  vec2 d = max(r.xy - p, p - r.zw);
  return max(d.x, d.y);
}
float calmMask(){
  float m = 0.0;
  for (int i = 0; i < 4; i++) m = max(m, 1.0 - smoothstep(0.0, uCalmFeather, rectDist(uCalm[i])));
  return m * uCalmStrength;
}
float pineMask(){
  float m = 0.0;
  for (int i = 0; i < 2; i++) m = max(m, 1.0 - smoothstep(-uPineFeather, 0.0, rectDist(uPineRect[i])));
  return m;
}
// a01: 0 at the horizon and on the ground, 1 at the zenith. Dusk falls from the zenith down.
float nightAt(float a01){ return max(nightSweep(a01), pineMask()); }

// seam-safe derivative of an angle (radians) that wraps at ±PI
float angleFw(float a){ return min(fwidth(a), fwidth(mod(a + 3.14159265, 6.28318531))); }
`;

/** Vertex-stage chunk: shared uniforms + stage-neutral helpers. */
export const COMMON_VERTEX = COMMON_UNIFORMS + SHARED_FUNCS;

/** Fragment-stage chunk (spec 2.5): shared uniforms + every helper. */
export const COMMON = COMMON_UNIFORMS + SHARED_FUNCS + FRAG_FUNCS;

export default COMMON;
