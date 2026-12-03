// The ground (spec 2.10): one flat disc, CircleGeometry(600, 128) at y = 0, renderOrder -50, drawn over the sky's
// below-horizon half. Its fragment shader paints the ground paper and every ground gesture analytically:
//   - the contours of the current terrain (terrain.js height fields, crossfaded A → B by uMorph), with an index line
//     every 5th; widths exact in device px from the surface's analytic gradient; dense lines fade before they can alias
//     and every line thins out as the ground grazes toward the horizon (no moiré, no fragments); faded in past the calm
//     plate under the instrument (r 6 → 7.5) and out with distance (r 150 → 380);
//   - charting (01b): uncharted ground has dashed "approximate" contours; the dashes close into solid lines inside
//     uChartR, which sweeps outward from the observer;
//   - misregistration (02): a sage second plate of the contours, offset by a true screen-space 4 px right, 2 px down;
//   - sector shear (02): each 30-degree sector slides and lifts so its contours fail to edge-match, with faint seams;
//   - bearing lines (03): six dotted sage bearings from the bezel to the service markers; the active one re-inked over
//     it in the gilt slot from the bezel outward;
//   - one route line (02 stall, 09 contact): dotted, ink or the gilt slot; under it at 09, the resting bearing west: a
//     faint dotted sage line from the gilt tip to r = 90, so the long point visibly aims at the W horizon;
//   - survey hills (07): five gaussian hills with a contour every 10 score points (index at 50), countable rings; a
//     focused hill in full ink, the others at 45 %; the base terrain flattens (uBaseMix = 1 - uHillMix).
// Paper: paperMix(vellum, pine-deep, nightAt(0)) (the sRGB mix of glsl/common.js), the same colour the sky backdrop paints below the horizon, so the far edge
// of the disc is invisible and flat ground renders the brand hex exactly. From the horizon down to 24 CSS px below it
// the paper is transparent (fading back in by 32 px), so the sky's horizon ruler shows through on identical paper: its
// azimuth ticks hang up to 20 px below the rule, and a sheared sector's rule drops up to 6.5 px (02). Ink is composited
// premultiplied over the paper, so lines still draw in that band.
//
// Height surface. The shader fetches the four texels around a point (texelFetch, mirrored beyond ±128 with the slope
// signs flipped) and evaluates a C1 cubic Hermite patch from their heights and slopes (terrain.js stores
// central-difference slopes in G and B). Contours of that surface are smooth curves with no kinks at the texel grid,
// and the analytic gradient of the same patch gives the exact line width (no fwidth of a bilinear surface, which would
// make widths jump at texel edges). Four fetches per field; the second field only while a crossfade runs.
//
// Module contract (spec 7.3): createGround(ctx) → { object3d, parent: 'scene', update, setTheme, setSide, dispose }.
// Owns uHA, uHB, uMorph, uBaseMix, uChartR, uSide, uBearAz[6], uBearDraw[6], uBearAlpha, uBearActive, uRoute,
// uRouteAlpha, uRouteInk, uRouteRest, uHills[5], uHillMix, uHillFocus. Reads from the FrameState:
//   charted                      uChartR (0..400 world units)
//   terrain { a, b, mix }        field ids (terrain.js fieldIds) and the crossfade A → B
//   bearings { alpha, active, draw[6] }
//                                rest lines: all six, full length (5.6 → 70), sage, × alpha;
//                                overlay: only bearing `active` (0..5, -1 none), drawn from the bezel to
//                                5.6 + 64.4 · draw[active], 1.75 px, ink or gilt (gilt.bearing)
//   stall                        0..1: the 02 stalled route at sheetBearing(2), r 5.6 → 5.6 + 18.4 · stall, ink
//   contact { alpha, legs, done } the 09 route west from the gilt tip (r 3.92) through the waypoints r = 8, 14, 22, 34, 52
//                                (legs 0..5), then to r = 90 with done; in the gilt slot (gilt.route), else ink.
//                                It takes precedence over the stall route when both are set (one route at a time).
//                                contact.alpha also draws the resting bearing west (uRouteRest), sage, r 3.92 → 90.
//   survey { mix, scores[5], focus }   hills: heights = scores, rising with mix; focus -1..4
// misreg, shear, calm, intro, footer, night and the gilt slot arrive through the shared uniforms.
// No per-frame allocation: update() writes uniforms in place and touches a texture only when a field id changes.

import { CircleGeometry, Mesh, ShaderMaterial, Vector4, FrontSide } from './three.js';
import { COMMON } from './glsl/common.js';
import { getField, fieldIds, prebakeFields, releaseFieldTextures } from './terrain.js';

const D2R = Math.PI / 180;
/** GPU-resident height fields kept at most (spec 5.3: typically 2-3 of the 7 × 512 KB). */
const MAX_RESIDENT = 3;
/** Line alphas (spec 1.2). [day, night]. */
const ALPHA = {
  contour: [0.26, 0.12],        // intermediate contours: moss / ivory-2
  index: [0.38, 0.24],          // index contours: pine / ivory-2
  bearing: [0.45, 0.40],        // rest bearings: sage
};

/** CSS px below the horizon over which the ground paper fades in (transparent above the first, opaque below the second),
 *  leaving the band under the horizon to the sky's ruler edge. */
const HORIZON_BAND = [24, 32];

/** GLSL float literal. */
const glf = (x) => (Number.isInteger(x) ? `${x}.0` : String(x));

/**
 * Create the ground.
 * @param {import('./index.js').WorldContext} ctx
 */
export function createGround(ctx) {
  const L = ctx.layout;

  const VERTEX = /* glsl */ `
varying vec2 vP;            // world (x, z) on the ground plane
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

  const FRAGMENT = /* glsl */ `
${COMMON}
uniform sampler2D uHA;      // height field A (terrain.js): R height, G dh/dx, B dh/dz, A rounding residual of R
uniform sampler2D uHB;      // height field B
uniform float uMorph;       // 0 = A .. 1 = B
uniform float uBaseMix;     // 1 - uHillMix: the base terrain flattens under the survey hills
uniform float uChartR;      // charted radius, world units (dashes close into solid lines inside it)
uniform float uSide;        // traverse side s: the fields are mirrored (z → -z) in the south
uniform float uBearAz[6];   // bearing azimuths, radians
uniform float uBearDraw[6]; // active overlay length, 0..1 of the bearing
uniform float uBearAlpha;
uniform float uBearActive;  // index of the active bearing, or -1
uniform vec4 uRoute;        // (az radians, r0, r1, drawn 0..1)
uniform float uRouteAlpha;
uniform float uRouteInk;    // 0 ink, 1 the gilt slot (× uGiltRoute)
uniform float uRouteRest;   // 0..1: the 09 resting bearing west, a faint sage line from the gilt tip to r = 90
uniform vec4 uHills[5];     // (x, z, score, sigma)
uniform float uHillMix;
uniform float uHillFocus;   // focused hill index, or -1
varying vec2 vP;

#define G_INTERVAL ${glf(L.CONTOUR_INTERVAL)}
#define G_INDEX_EVERY ${glf(L.INDEX_EVERY)}
#define G_PLATE0 ${glf(L.CALM_PLATE[0])}
#define G_PLATE1 ${glf(L.CALM_PLATE[1])}
#define G_FADE0 ${glf(L.CONTOUR_FADE[0])}
#define G_FADE1 ${glf(L.CONTOUR_FADE[1])}
#define G_BEAR0 ${glf(L.BEARING_START)}
#define G_BEAR1 ${glf(L.BEARING_END)}
#define G_HILL_STEP ${glf(L.HILLS.interval)}
#define G_HILL_INDEX ${glf(L.HILLS.index)}
#define G_SECTOR ${glf(30 * D2R)}
#define G_CONTACT_AZ ${glf(270 * D2R)}
#define G_CONTACT_R0 ${glf(L.CONTACT.r0)}
#define G_CONTACT_END ${glf(L.CONTACT.end)}

// --- height surface ------------------------------------------------------------------------------------------
// One texel at integer lattice index i (texel i is centred on world i - 127.5), mirrored beyond the field's edges like
// MirroredRepeatWrapping, with the slope signs flipped in mirrored copies. x = height (R + residual A), yz = slope.
vec3 gTexel(sampler2D t, ivec2 i){
  ivec2 m = i & 511;
  vec2 sgn = vec2(1.0);
  if (m.x > 255) { m.x = 511 - m.x; sgn.x = -1.0; }
  if (m.y > 255) { m.y = 511 - m.y; sgn.y = -1.0; }
  vec4 v = texelFetch(t, m, 0);
  return vec3(v.r + v.a, v.g * sgn.x, v.b * sgn.y);
}

// Height and gradient (x = h, yz = dh/dx, dh/dz, world units) of a field at q: a C1 cubic Hermite patch through the four
// surrounding texels' heights and slopes (zero twist), so contours are smooth across texel edges.
vec3 gField(sampler2D t, vec2 q){
  vec2 x = q + 127.5;
  vec2 i0f = floor(x);
  vec2 f = x - i0f;
  ivec2 i0 = ivec2(i0f);
  vec3 c00 = gTexel(t, i0);
  vec3 c10 = gTexel(t, i0 + ivec2(1, 0));
  vec3 c01 = gTexel(t, i0 + ivec2(0, 1));
  vec3 c11 = gTexel(t, i0 + ivec2(1, 1));
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 H1 = 3.0 * f2 - 2.0 * f3, H0 = 1.0 - H1;            // value basis at corner 0 / 1
  vec2 G0 = f - 2.0 * f2 + f3, G1 = f3 - f2;                 // slope basis at corner 0 / 1
  vec2 dH1 = 6.0 * (f - f2), dH0 = -dH1;
  vec2 dG0 = 1.0 - 4.0 * f + 3.0 * f2, dG1 = 3.0 * f2 - 2.0 * f;
  // Rows: corner values, x slopes, z slopes, each weighted by its basis along x then z.
  vec4 hv = vec4(c00.x, c10.x, c01.x, c11.x);
  vec4 gx = vec4(c00.y, c10.y, c01.y, c11.y);
  vec4 gz = vec4(c00.z, c10.z, c01.z, c11.z);
  vec4 Hx = vec4(H0.x, H1.x, H0.x, H1.x), Hz = vec4(H0.y, H0.y, H1.y, H1.y);
  vec4 Gx = vec4(G0.x, G1.x, G0.x, G1.x), Gz = vec4(G0.y, G0.y, G1.y, G1.y);
  vec4 dHx = vec4(dH0.x, dH1.x, dH0.x, dH1.x), dHz = vec4(dH0.y, dH0.y, dH1.y, dH1.y);
  vec4 dGx = vec4(dG0.x, dG1.x, dG0.x, dG1.x), dGz = vec4(dG0.y, dG0.y, dG1.y, dG1.y);
  float h  = dot(hv, Hx * Hz)  + dot(gx, Gx * Hz)  + dot(gz, Hx * Gz);
  float hx = dot(hv, dHx * Hz) + dot(gx, dGx * Hz) + dot(gz, dHx * Gz);
  float hz = dot(hv, Hx * dHz) + dot(gx, Gx * dHz) + dot(gz, Hx * dGz);
  return vec3(h, hx, hz);
}

// The base terrain at world point p: A → B by uMorph, flattened by uBaseMix; mirrored z in the south.
vec3 gTerrain(vec2 p){
  vec2 q = vec2(p.x, p.y * uSide);
  vec3 t;
  if (uMorph < 0.0005) t = gField(uHA, q);
  else if (uMorph > 0.9995) t = gField(uHB, q);
  else t = mix(gField(uHA, q), gField(uHB, q), uMorph);
  t.z *= uSide;
  return t * uBaseMix;
}

// Sector shear (02): the 30-degree sector of p (the sector index the sky's horizon ruler uses) slides up to ±3 units and
// lifts up to ±0.225 (about half a contour interval), so its contours fail to edge-match its neighbours'.
vec3 gSheared(vec2 p){
  if (uShear < 0.001) return gTerrain(p);
  float a = atan(p.x, -p.y);
  if (a < 0.0) a += W_TAU;
  float k = floor(a / G_SECTOR);
  vec3 t = gTerrain(p + uShear * (vec2(hash11(k), hash11(k + 13.0)) - 0.5) * 6.0);
  t.x += uShear * (hash11(k + 3.0) - 0.5) * 0.45;
  return t;
}

// --- lines ---------------------------------------------------------------------------------------------------
// Contour coverage of terrain t (h, gradient) for a pixel whose world footprint is (dpx, dpy) and whose larger
// footprint axis is foot world units per CSS px: x = intermediate line (0.8 px), y = index line (every 5th, 1.5 px).
// Moiré control, two ways:
//   - by line density: intermediate lines fade while they close from 12.5 to 4 device px apart, index lines from 16 to
//     8 px apart (spec 2.10);
//   - by footprint: as the ground grazes toward the horizon, a pixel covers more and more ground in depth and small
//     contour loops collapse into specks whose density depends on their orientation; every line fades smoothly with
//     the footprint first (intermediate 0.3 → 0.75 units per CSS px, index 0.45 → 1.1), so lines thin out toward the
//     horizon instead of breaking into fragments. The footprint is camera relative: the high stands (04, 07) never
//     reach it.
// Lines also fade out on nearly flat ground (where a level line would smear into a filled area).
vec2 gContours(vec3 t, vec2 dpx, vec2 dpy, float foot){
  float c = t.x / G_INTERVAL;
  vec2 gc = t.yz / G_INTERVAL;
  float fw = length(vec2(dot(gc, dpx), dot(gc, dpy)));          // contour units per device px
  float d = abs(fract(c - 0.5) - 0.5);
  float flatFade = smoothstep(0.006, 0.03, length(gc));
  if (mod(floor(c + 0.5), G_INDEX_EVERY) < 0.5)
    return vec2(0.0, aaLine(d, fw, 1.5) * (1.0 - smoothstep(0.3, 0.6, fw)) * (1.0 - smoothstep(0.45, 1.1, foot)) * flatFade);
  return vec2(aaLine(d, fw, 0.8) * (1.0 - smoothstep(0.08, 0.25, fw)) * (1.0 - smoothstep(0.3, 0.75, foot)) * flatFade, 0.0);
}

// Charting dashes (spec 2.10): half on, half off along the local contour tangent, the period growing with the
// distance to the camera; 1 inside the charted radius (solid), the dashes outside it.
float gChartDash(vec2 p, vec2 g, float r, float camDist){
  if (uChartR > ${glf(L.CHART_R_MAX - 1)}) return 1.0;           // uniform: charted everywhere
  vec2 tng = dot(g, g) > 1e-8 ? normalize(vec2(-g.y, g.x)) : vec2(0.7071);
  float s = dot(p, tng) / (0.6 + 0.02 * camDist);
  float fs = fwidth(s);
  float dash = 1.0 - smoothstep(0.25 - fs, 0.25 + fs, abs(fract(s) - 0.5));
  float uncharted = smoothstep(uChartR - 3.0, uChartR + 3.0, r);
  return mix(1.0, dash, uncharted);
}

// A dotted line on the ground along bearing az (radians) from radius r0 to r1, widthCss CSS px wide. The dot period is
// 0.5 + 0.03 · along world units (the phase is its integral, so the spacing is even), each dot a short round-capped dash;
// where the period falls under about 3 device px the dots blend into a continuous line of the same mean ink.
// Analytic derivatives only (dpx, dpy), so it is safe in any control flow.
float gDotted(vec2 p, vec2 dpx, vec2 dpy, float az, float r0, float r1, float widthCss){
  vec2 dir = vec2(sin(az), -cos(az));
  vec2 nrm = vec2(cos(az), sin(az));
  float along = dot(p, dir);
  if (r1 <= r0 || along < r0 - 4.0 || along > r1 + 4.0) return 0.0;
  float gA = max(length(vec2(dot(dpx, dir), dot(dpy, dir))), 1e-6);   // world units along the line per device px
  float gN = max(length(vec2(dot(dpx, nrm), dot(dpy, nrm))), 1e-6);
  float acrossPx = dot(p, nrm) / gN;
  float hw = 0.5 * widthCss * uDpr;
  float solid = 1.0 - smoothstep(hw - 0.5, hw + 0.5, abs(acrossPx));
  if (solid <= 0.0) return 0.0;
  float per = 0.5 + 0.03 * along;
  float phase = log(per) / 0.03;
  float fP = gA / per;                                              // periods per device px
  float u = (fract(phase) - 0.5) / fP;                              // px from the nearest dot centre
  float hl = clamp(0.22 / fP, hw, hw + 1.5 * uDpr);                 // half dash length, px
  float dots = 1.0 - smoothstep(hw - 0.5, hw + 0.5, length(vec2(max(abs(u) - (hl - hw), 0.0), acrossPx)));
  float cov = mix(dots, solid * clamp(2.0 * hl * fP, 0.0, 1.0), smoothstep(0.2, 0.4, fP));
  return cov * clamp((along - r0) / gA + 0.5, 0.0, 1.0) * clamp((r1 - along) / gA + 0.5, 0.0, 1.0);
}

// Premultiplied "over": lay ink colour c at coverage a over the accumulated (colour · alpha, alpha).
void gOver(inout vec4 acc, vec3 c, float a){ acc = vec4(c * a, a) + acc * (1.0 - a); }

void main(){
  vec2 p = vP;
  vec2 dpx = dFdx(p), dpy = dFdy(p);       // world footprint of one device px
  float foot = max(length(dpx), length(dpy)) / uDpr;   // larger footprint axis, world units per CSS px
  float r = length(p);
  float n = nightAt(0.0);                  // the ground is at a01 = 0; pine panels give local night
  float calm = calmMask();
  float intro = smoothstep(0.4, 0.9, uIntro);
  // Calm: 8 % of the ink at the nominal calm peak (0.8), none under prefers-contrast: more (0.95), as the bezel.
  float fade = (1.0 - min(calm * 1.15, 1.0)) * (1.0 - uFooter) * intro;
  // Decorative ink (contours, seams, the resting bearings and route) at 50 % under prefers-contrast: more (spec 6.7);
  // feedback ink (the active bearing, the routes, the survey hills) keeps full strength.
  float inkFade = fade * uInkGain;
  float camDist = distance(cameraPosition, vec3(p.x, 0.0, p.y));

  // Paper: exactly the colour the sky backdrop paints below the horizon (mixed in sRGB through the toggle, paperMix, as
  // the CSS tokens are; review art-10). Transparent from the horizon down to 24 CSS px
  // (opaque again by 32 px), so the sky's ruler edge shows through on the same paper: the azimuth ticks hang up to
  // 20 px below the rule, and a sheared sector's rule drops up to 6.5 px (02). The ink below is laid over it as usual.
  vec3 toP = vec3(p.x, 0.0, p.y) - cameraPosition;
  float dep = atan(-toP.y, length(toP.xz));                       // depression below the horizon, radians
  float depPx = dep / max(length(vec2(dFdx(dep), dFdy(dep))), 1e-9) / uDpr;
  vec4 acc = vec4(paperMix(uVellum, uPineDeep, n), 1.0) * smoothstep(${glf(HORIZON_BAND[0])}, ${glf(HORIZON_BAND[1])}, depPx);
  vec3 ink = mix(uPine, uIvory, n);
  vec3 inkLine = mix(uPine, uIvory2, n);

  // 1. Terrain contours: plate B (sage, out of register) under plate A.
  if (uBaseMix > 0.001) {
    float cf = inkFade * smoothstep(G_PLATE0, G_PLATE1, r) * (1.0 - smoothstep(G_FADE0, G_FADE1, r));
    float aMinor = mix(${glf(ALPHA.contour[0])}, ${glf(ALPHA.contour[1])}, n) * cf;
    float aIndex = mix(${glf(ALPHA.index[0])}, ${glf(ALPHA.index[1])}, n) * cf;
    vec3 tA = gSheared(p);
    vec2 cA = gContours(tA, dpx, dpy, foot) * gChartDash(p, tA.yz, r, camDist);
    if (uMisreg > 0.001) {
      // Plate B shows what lies uMisregPx (device px, y up) back, so it appears shifted by +uMisregPx: 4 px right, 2 down.
      vec2 pB = p - dpx * uMisregPx.x - dpy * uMisregPx.y;
      vec3 tB = gSheared(pB);
      vec2 cB = gContours(tB, dpx, dpy, foot) * gChartDash(pB, tB.yz, length(pB), camDist);
      gOver(acc, uSage, 0.7 * max(cB.x * aMinor, cB.y * aIndex));
    }
    gOver(acc, mix(uMoss, uIvory2, n), cA.x * aMinor);
    gOver(acc, mix(uPine, uIvory2, n), cA.y * aIndex);
  }

  // 2. Sector seams (02): faint radial ink lines on the 30-degree boundaries while sheared.
  if (uShear > 0.001) {
    float a = atan(p.x, -p.y);
    float ak = floor(a / G_SECTOR + 0.5) * G_SECTOR;
    vec2 nrm = vec2(cos(ak), sin(ak));
    float acrossPx = dot(p, nrm) / max(length(vec2(dot(dpx, nrm), dot(dpy, nrm))), 1e-6);
    float along = dot(p, vec2(sin(ak), -cos(ak)));
    float seam = aaLine(acrossPx, 1.0, 1.0) * smoothstep(G_BEAR0, G_BEAR0 + 1.0, along) * (1.0 - smoothstep(G_FADE0, G_FADE1, r));
    gOver(acc, inkLine, seam * 0.3 * uShear * inkFade);
  }

  // 3. Survey hills (07): a contour every 10 score points where H > 5, the index at 50. H is the highest of the five
  //    gaussians rather than their sum, so the outer 10 and 20 rings of neighbouring hills never merge and every hill
  //    keeps exactly floor(score / 10) countable rings (4, 3, 6, 5, 2 for the example). The dominant hill owns a
  //    fragment, so a focused hill inks in full and the others drop to 45 %.
  if (uHillMix > 0.001) {
    float H = 0.0, owner = 0.0;
    vec2 gH = vec2(0.0);
    for (int k = 0; k < 5; k++) {
      vec4 hk = uHills[k];
      vec2 d = p - hk.xy;
      float dd = dot(d, d);
      float s2 = hk.w * hk.w;
      float e = hk.z * exp(-dd / (2.0 * s2));
      if (e > H) { H = e; gH = -e * d / s2; owner = float(k); }
    }
    H *= uHillMix; gH *= uHillMix;
    float c = H / G_HILL_STEP;
    vec2 gc = gH / G_HILL_STEP;
    float fw = length(vec2(dot(gc, dpx), dot(gc, dpy)));
    float lev = floor(c + 0.5);
    float isIndex = step(abs(lev * G_HILL_STEP - G_HILL_INDEX), 0.5);
    float line = aaLine(abs(fract(c - 0.5) - 0.5), fw, mix(1.0, 1.5, isIndex))
               * smoothstep(4.0, 6.0, H) * (1.0 - smoothstep(0.35, 0.7, fw));
    float focus = uHillFocus < -0.5 ? 0.8 : (abs(owner - uHillFocus) < 0.5 ? 1.0 : 0.45);
    gOver(acc, inkLine, line * mix(0.85, 1.0, isIndex) * focus * fade);
  }

  // 4. Bearing lines (03): six dotted sage bearings at rest, the active one re-inked over it from the bezel outward.
  if (uBearAlpha > 0.001) {
    float rest = 0.0, act = 0.0;
    for (int k = 0; k < 6; k++) {
      rest = max(rest, gDotted(p, dpx, dpy, uBearAz[k], G_BEAR0, G_BEAR1, 1.0));
      if (abs(float(k) - uBearActive) < 0.5)
        act = gDotted(p, dpx, dpy, uBearAz[k], G_BEAR0, G_BEAR0 + (G_BEAR1 - G_BEAR0) * uBearDraw[k], 1.75);
    }
    gOver(acc, uSage, rest * mix(${glf(ALPHA.bearing[0])}, ${glf(ALPHA.bearing[1])}, n) * uBearAlpha * inkFade);
    gOver(acc, mix(ink, giltSlot(n), uGiltBearing), act * 0.95 * uBearAlpha * fade);
  }

  // 5a. The resting bearing west (09): from the gilt tip (r 3.92) through the five form waypoints to the Sheet 10 point
  //     (r 90), a faint dotted sage line like the 03 rest bearings, so the long point visibly aims at the W horizon
  //     before any field is filled. The contact route below re-inks it leg by leg in the gilt slot.
  if (uRouteRest > 0.001) {
    float rc = gDotted(p, dpx, dpy, G_CONTACT_AZ, G_CONTACT_R0, G_CONTACT_END, 1.0);
    gOver(acc, uSage, rc * mix(${glf(ALPHA.bearing[0])}, ${glf(ALPHA.bearing[1])}, n) * uRouteRest * inkFade);
  }

  // 5. The route (02 stall in ink, 09 contact in the gilt slot): dotted, 1.75 px.
  if (uRouteAlpha > 0.001) {
    float cov = gDotted(p, dpx, dpy, uRoute.x, uRoute.y, mix(uRoute.y, uRoute.z, uRoute.w), 1.75);
    gOver(acc, mix(ink, giltSlot(n), uRouteInk * uGiltRoute), cov * 0.9 * uRouteAlpha * fade);
  }

  gl_FragColor = vec4(acc.rgb / max(acc.a, 1e-6), acc.a);   // straight colour for NormalBlending
  #include <colorspace_fragment>
}
`;

  // --- geometry and material ------------------------------------------------------------------------------------
  const geometry = new CircleGeometry(L.GROUND_RADIUS, L.GROUND_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);                              // flat at y = 0, facing up

  let idA = 'base', idB = 'base';
  const base = getField('base');
  const own = {
    uHA: { value: base },
    uHB: { value: base },
    uMorph: { value: 0 },
    uBaseMix: { value: 1 },
    uChartR: { value: L.CHART_R_MAX },
    uSide: { value: ctx.s },
    uBearAz: { value: new Float32Array(6) },
    uBearDraw: { value: new Float32Array(6) },
    uBearAlpha: { value: 0 },
    uBearActive: { value: -1 },
    uRoute: { value: new Vector4(0, L.STALL.r0, L.STALL.r1, 0) },
    uRouteAlpha: { value: 0 },
    uRouteInk: { value: 0 },
    uRouteRest: { value: 0 },
    uHills: { value: Array.from({ length: 5 }, () => new Vector4(0, 0, 0, L.HILLS.sigma)) },
    uHillMix: { value: 0 },
    uHillFocus: { value: -1 },
  };

  const material = new ShaderMaterial({
    name: 'ground',
    uniforms: { ...ctx.u, ...own },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: FrontSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'ground';
  mesh.renderOrder = -50;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;

  // --- side-dependent placements (spec 2.10, 2.12, 3.6, 3.11, 3.13) ----------------------------------------------
  let side = 0, stallAz = 0;
  const contactAz = 270 * D2R;
  const WP = [L.CONTACT.r0, ...L.CONTACT.waypoints];          // 3.92 (the gilt tip), 8, 14, 22, 34, 52
  function applySide(s) {
    side = s;
    own.uSide.value = s;
    for (let k = 0; k < 6; k++) own.uBearAz.value[k] = (ctx.sheetBearing(3, s) + (k - 2.5) * L.SERVICE_STEP_DEG) * D2R;
    for (let k = 0; k < 5; k++) {
      const a = (ctx.sheetBearing(7, s) + (k - 2) * L.HILLS.stepDeg) * D2R;
      own.uHills.value[k].set(Math.sin(a) * L.HILLS.r, -Math.cos(a) * L.HILLS.r, own.uHills.value[k].z, L.HILLS.sigma);
    }
    stallAz = ctx.sheetBearing(2, s) * D2R;
  }
  applySide(ctx.s);

  // --- height fields: GPU residency (an LRU of MAX_RESIDENT uploaded fields) ----------------------------------------
  const resident = [base];
  function bind(tex) {
    const i = resident.indexOf(tex);
    if (i > 0) { resident.splice(i, 1); resident.unshift(tex); }
    else if (i < 0) {
      resident.unshift(tex);
      while (resident.length > MAX_RESIDENT) {
        const old = resident.pop();
        if (old !== own.uHA.value && old !== own.uHB.value) old.dispose();   // frees the GPU copy; re-uploaded on reuse
      }
    }
    return tex;
  }

  // Bake the other fields while the page is idle, so a later tab change never stalls a frame.
  const cancelPrebake = prebakeFields(fieldIds);

  const clamp01 = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);

  return {
    object3d: mesh,
    parent: 'scene',

    /** Per rendered frame: write this module's uniforms from the FrameState. */
    update(t, dt, f) {
      if (ctx.s !== side) applySide(ctx.s);

      // Terrain crossfade (04) and flattening under the hills (07).
      const tr = f.terrain;
      const a = (tr && tr.a) || 'base';
      const b = (tr && tr.b) || a;
      if (a !== idA) { idA = a; own.uHA.value = getField(a); bind(own.uHA.value); }
      if (b !== idB) { idB = b; own.uHB.value = getField(b); bind(own.uHB.value); }
      own.uMorph.value = own.uHA.value === own.uHB.value ? 0 : clamp01(tr ? tr.mix : 0);
      const survey = f.survey;
      const hillMix = survey ? clamp01(survey.mix) : 0;
      own.uBaseMix.value = 1 - hillMix;
      own.uChartR.value = typeof f.charted === 'number' ? f.charted : L.CHART_R_MAX;

      // Bearings (03).
      const br = f.bearings;
      own.uBearAlpha.value = br ? clamp01(br.alpha) : 0;
      own.uBearActive.value = br && br.active >= 0 ? br.active : -1;
      if (br && br.draw) for (let k = 0; k < 6; k++) own.uBearDraw.value[k] = clamp01(br.draw[k]);

      // The 09 resting bearing west: with the contact section (w of the 08 → 09 turn, then 1; uFooter fades it out).
      const c = f.contact;
      own.uRouteRest.value = c ? clamp01(c.alpha) : 0;

      // One route at a time: the 09 contact route when it has legs, else the 02 stall.
      const route = own.uRoute.value;
      if (c && c.alpha > 0 && (c.legs > 0 || c.done > 0)) {
        const legs = Math.max(0, Math.min(5, c.legs));
        const k = Math.min(4, Math.floor(legs));
        let r1 = WP[k] + (WP[k + 1] - WP[k]) * (legs - k);
        if (c.done > 0) r1 = L.CONTACT.waypoints[4] + (L.CONTACT.end - L.CONTACT.waypoints[4]) * clamp01(c.done);
        route.set(contactAz, L.CONTACT.r0, r1, 1);
        own.uRouteAlpha.value = clamp01(c.alpha);
        own.uRouteInk.value = 1;
      } else if (f.stall > 0) {
        route.set(stallAz, L.STALL.r0, L.STALL.r1, clamp01(f.stall));
        own.uRouteAlpha.value = clamp01(f.stall * 4);
        own.uRouteInk.value = 0;
      } else {
        own.uRouteAlpha.value = 0;
      }

      // Survey hills (07).
      own.uHillMix.value = hillMix;
      own.uHillFocus.value = survey && survey.focus >= 0 ? survey.focus : -1;
      if (survey && survey.scores) {
        for (let k = 0; k < 5; k++) own.uHills.value[k].z = Math.max(0, Math.min(100, survey.scores[k] || 0));
      }
    },

    /** The ground reads uNight (shared uniform) through nightAt(0). */
    setTheme() {},

    /** The traverse side flipped: mirror the fields and move the bearings, hills and stall route. */
    setSide(s) { applySide(s); },

    dispose() {
      cancelPrebake();
      geometry.dispose();
      material.dispose();
      releaseFieldTextures();
      resident.length = 0;
    },
  };
}
