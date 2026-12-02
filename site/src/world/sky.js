// The sky backdrop (spec 2.6): one fullscreen triangle drawn first (renderOrder -100, opaque), composing in order
//   1. the paper: ivory at the zenith to vellum over the lowest 12 deg by day, pine-deep to pine-surface by night,
//      with dusk falling from the zenith down (nightAt) and local night inside the pine panels; below the horizon the
//      ground colour, so any sliver between the ground disc's far edge and the horizon matches. Day and night mix in
//      sRGB (paperMix), as the CSS tokens transition, so the sky tracks the HTML paper through the toggle;
//   2. the Milky Way (milkyway.js): sage stipple by day, an ivory-2 haze by night (13 % peak); the low tier keeps the
//      haze and skips the stipple (uMilkyStipple 0), and the stipple is skipped wherever the sky is fully night;
//   3. the ink rings (rings.js): horizon rule and ticks, altitude ticks, equator, ecliptic calendar ring, the Sun's
//      day arc, and the meridian ruler at 05; a second plate in sage when out of register (02), sector shear (02);
//   4. calm rects (ink × (1 - min(1.15 · calm, 1)): 8 % at the nominal peak, 0 under contrast-more), the intro reveal
//      and the footer fade on all ink;
//   5. dithering of the gradients only, after the colour-space conversion, so flat paper stays byte-exact.
//
// The view ray is computed per vertex from uniform matrices (camera.projectionMatrixInverse with the lens shift, and
// camera.matrixWorld), so there is no per-pixel inverse. The ray is affine in screen space, so its screen derivatives
// are exact constants: the rings use them for analytic anti-aliasing, and the misregistered plate samples the ray of
// the pixel 4 px left and 2 px up (so the sage copy sits exactly 4 px right and 2 px down everywhere in the frame).
//
// Module contract (spec 7.3): createSky(ctx) → { object3d, parent: 'scene', update, setTheme, setQuality, onSky,
// setSide, dispose }. Owns uProjInv, uCamWorld, uHorToEq, uEqToGal, uObl, uMonthLon, uSunDec, uSide, uMeridian, uMilky,
// uMilkyOn, uMilkyStipple, plus uEqDashN / uArcDotN (whole dash and dot counts). Reads f.meridian; f.misreg, f.shear, calm, intro,
// footer, night and uInkGain (sky ink at 50 % under prefers-contrast: more, spec 6.7) arrive through the shared
// uniforms (world/index.js). No per-frame allocation.

import { BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Matrix3, NoBlending } from './three.js';
import { COMMON } from './glsl/common.js';
import { RINGS_GLSL } from './rings.js';
import { createMilkyWayTexture, MILKY_GLSL } from './milkyway.js';
import { EQUATORIAL_TO_GALACTIC } from '../astro/astro.js';

const D2R = Math.PI / 180;
const TAU = Math.PI * 2;
/** Equator dash period and day-arc dot spacing, CSS px (spec 2.6). */
const DASH_PERIOD_PX = 12;
const ARC_DOT_PX = 8;
/** Relative change of the ideal dash count needed before the count is changed (keeps the dashes sky-fixed while the
 *  field of view eases between stations; it changes on resizes and layout changes). */
const DASH_HYSTERESIS = 0.12;

const VERTEX = /* glsl */ `
uniform mat4 uProjInv;     // camera.projectionMatrixInverse (includes the setViewOffset lens shift)
uniform mat4 uCamWorld;    // camera.matrixWorld
varying vec3 vRay;
void main(){
  vec4 v = uProjInv * vec4(position.xy, 1.0, 1.0);
  vRay = mat3(uCamWorld) * (v.xyz / v.w);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${COMMON}
${RINGS_GLSL}
${MILKY_GLSL}
varying vec3 vRay;

void main(){
  // The ray is affine in screen space, so these derivatives are exact (and the only derivatives taken here).
  vec3 rayX = dFdx(vRay), rayY = dFdy(vRay);
  RingRay A = ringRay(vRay, rayX, rayY);
  vec3 d = A.d;

  float alt = asin(clamp(d.y, -1.0, 1.0));
  float gAlt = length(vec2(A.dX.y, A.dY.y)) * inversesqrt(max(1.0 - d.y * d.y, 1e-8));
  float n = nightAt(alt01(alt));
  float calm = calmMask();

  // 1. Paper. Sky above the horizon, ground colour below, blended over the one px at the horizon. Day and night mix in
  // sRGB (paperMix), as the CSS --paper and --paper-2 tokens do, so the sky tracks the HTML through the toggle; the
  // zenith ends are --paper's and the band's horizon ends --paper-2's (review art-10). The band itself stays linear.
  float band = 1.0 - smoothstep(0.0, radians(12.0), alt);
  vec3 sky = paperMix(mix(uIvory, uVellum, band), mix(uPineDeep, uPineSurface, band), n);
  float n0 = nightAt(0.0);
  vec3 ground = paperMix(uVellum, uPineDeep, n0);
  float above = clamp(alt / gAlt + 0.5, 0.0, 1.0);
  vec3 col = mix(ground, sky, above);
  float nPaper = mix(n0, n, above);
  // Gradient mask for dithering: 0 wherever the paper is flat (pure brand colour).
  float grad = max(band * (1.0 - band) * above, nPaper * (1.0 - nPaper)) * 12.0;

  // Calm (review art-03): ink inside a calm rect drops to 8 % of its strength at the nominal calm peak (0.8) and to 0
  // under prefers-contrast: more (0.95), as the bezel and the contours. The shaders mix in linear light, so a nominal
  // 20 % line read at about 23 % of the full swing on the night sky, straight through the hero H1.
  float inkFade = (1.0 - min(calm * 1.15, 1.0)) * (1.0 - uFooter) * uInkGain;
  float introInk = smoothstep(0.2, 0.5, uIntro);

  // 2. Milky Way. The day stipple (the costly part: a 2 × 2 cell loop) runs only where some day remains and the tier
  // allows it; the night haze is one texture fetch and runs on every tier.
  if (uMilkyOn > 0.5) {
    float dens = milkyDensity(A.e);
    float fade = inkFade * introInk * smoothstep(0.0, radians(3.0), alt);
    if (uMilkyStipple > 0.5 && n < 0.999) {
      float pxA = 0.5 * (length(A.dX) + length(A.dY));             // radians per device px
      float dots = milkyStipple(A.e, dens, pxA);
      col = mix(col, uSage, dots * 0.6 * (1.0 - n) * fade);
    }
    // Night haze: 13 % at the galactic centre, a legible band along the plane, faint elsewhere (review art-01: the
    // spec's 8 % peak measured only 4-5 % in the hero frame, too faint to read as the Milky Way).
    float haze = pow(dens, 1.2) * 0.13 * n * fade;
    col = mix(col, uIvory2, haze);
    grad = max(grad, step(1e-5, haze));
  }

  // 3. Ink rings: plate B (sage, out of register) under plate A; 4. calm, intro and footer via inkFade / introInk.
  vec4 inkA = ringsPlate(A, n);
  inkA *= vec4(1.0, introInk, introInk, introInk) * inkFade;
  if (uMisreg > 0.001) {
    // The ray of the pixel offset by -uMisregPx (device px, y up): plate B appears shifted by +uMisregPx.
    RingRay B = ringRay(vRay - rayX * uMisregPx.x - rayY * uMisregPx.y, rayX, rayY);
    vec4 inkB = ringsPlate(B, n) * vec4(1.0, introInk, introInk, introInk) * inkFade;
    float bA = max(max(inkB.x, inkB.y), max(inkB.z, inkB.w)) * 0.7;
    col = mix(col, uSage, bA);
  }
  col = mix(col, uSage, inkA.w);
  col = mix(col, mix(uMoss, uIvory2, n), inkA.z);
  col = mix(col, mix(uPine, uIvory2, n), max(inkA.x, inkA.y));

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
  // 5. Dither the gradients only (± 0.45 / 255 in sRGB): flat areas stay byte-exact.
  gl_FragColor.rgb += (hash12(gl_FragCoord.xy) - 0.5) * (0.9 / 255.0) * clamp(grad, 0.0, 1.0);
}
`;

/**
 * Create the sky backdrop.
 * @param {import('./index.js').WorldContext} ctx
 */
export function createSky(ctx) {
  const { u, camera } = ctx;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

  const milky = createMilkyWayTexture(ctx.cat);

  const own = {
    // By reference: three updates these matrices in place whenever the camera is applied, so every rendered frame
    // uploads the current ones with no copy.
    uProjInv: { value: camera.projectionMatrixInverse },
    uCamWorld: { value: camera.matrixWorld },
    uHorToEq: { value: new Matrix3() },
    uEqToGal: { value: new Matrix3().set(...EQUATORIAL_TO_GALACTIC) },
    uObl: { value: 23.44 * D2R },
    uMonthLon: { value: new Float32Array(12) },
    uSunDec: { value: 0 },
    uSide: { value: ctx.s },
    uMeridian: { value: 0 },
    uEqDashN: { value: 0 },  // 0 = not yet set: the first update() sets both counts from the view
    uArcDotN: { value: 0 },
    uMilky: { value: milky },
    uMilkyOn: { value: 1 },
    uMilkyStipple: { value: 1 },
  };

  const material = new ShaderMaterial({
    name: 'sky-backdrop',
    uniforms: { ...u, ...own },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    depthTest: false,
    depthWrite: false,
    transparent: false,      // the only opaque material: it paints every pixel first
    blending: NoBlending,
    toneMapped: false,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  mesh.matrixAutoUpdate = false;

  /** Apply a tier config (spec 5.2): haze on unless milkyWay is false; stipple only when milkyStipple is not false. */
  function setQuality(q) {
    own.uMilkyOn.value = q && q.milkyWay === false ? 0 : 1;
    own.uMilkyStipple.value = own.uMilkyOn.value > 0 && !(q && q.milkyStipple === false) ? 1 : 0;
  }
  setQuality(ctx.q);

  // --- the observer -------------------------------------------------------------------------------------------
  let skyVersion = -1;
  function onSky(sky) {
    const m = sky.eqToHor;   // row-major world = M · equatorial; the shader needs Mᵀ (world → equatorial)
    own.uHorToEq.value.set(m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]);
    own.uObl.value = sky.obliquity;
    own.uSunDec.value = sky.sun.dec;
    own.uMonthLon.value.set(sky.monthLon);
    skyVersion = sky.version;
  }
  onSky(ctx.sky);

  // --- whole dash and dot counts ------------------------------------------------------------------------------
  // The equator's dashes and the day arc's dots are phase-locked to right ascension (they turn with the sky) and come
  // in a whole number around the circle (no seam at RA 0 h). The count follows the pixel scale with hysteresis, so it
  // holds while the field of view eases between stations and changes on resizes and layout changes.
  function updateCounts(fovDeg) {
    const pxPerRad = ctx.view.h / (2 * Math.tan(0.5 * fovDeg * D2R));   // CSS px per radian at the centre
    const eq = Math.max(24, Math.round((TAU * pxPerRad) / DASH_PERIOD_PX));
    const cur = own.uEqDashN.value;
    if (!cur || Math.abs(eq - cur) > cur * DASH_HYSTERESIS) {
      own.uEqDashN.value = eq;
      own.uArcDotN.value = 0;   // recompute below with the same scale
    }
    const scale = (own.uEqDashN.value * DASH_PERIOD_PX) / TAU;       // the px-per-radian the dash count stands for
    const arc = Math.max(12, Math.round((TAU * Math.cos(own.uSunDec.value) * scale) / ARC_DOT_PX));
    const curA = own.uArcDotN.value;
    if (!curA || Math.abs(arc - curA) > curA * DASH_HYSTERESIS) own.uArcDotN.value = arc;
  }

  return {
    object3d: mesh,
    parent: 'scene',

    /** Per rendered frame: the meridian ruler, side and the dash counts. */
    update(t, dt, f) {
      if (ctx.sky.version !== skyVersion) onSky(ctx.sky);
      own.uMeridian.value = f.meridian || 0;
      own.uSide.value = ctx.s;
      updateCounts(f.cam && f.cam.fov ? f.cam.fov : 40);
    },

    /** The backdrop reads uNight (shared uniform) directly. */
    setTheme() {},

    /** The tier's Milky Way: the night haze (milkyWay) and the day stipple (milkyStipple; off on the low tier). */
    setQuality,

    /** The observer changed (time, place or the 30 s tick). */
    onSky,

    /** The traverse side flipped: the meridian ruler moves to the other side. */
    setSide(s) {
      own.uSide.value = s;
    },

    dispose() {
      geometry.dispose();
      material.dispose();
      milky.dispose();
    },
  };
}
