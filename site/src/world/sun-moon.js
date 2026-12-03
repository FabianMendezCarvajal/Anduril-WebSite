// The Sun and the Moon (spec 1.2, 2.9): two atlas glyphs where the bodies really are, one Points draw call.
//
// Both are drawn at 2.0 degrees of angular diameter (about four times true size, like an atlas), clamped to 18..40
// CSS px, with the same at-infinity projection as the stars (camera rotation only).
// - Sun: a disc of radius 0.42 plus eight rays from 0.55 to 0.85 of the glyph radius, 1.5 px wide, by SDF. Its colour
//   is ink (pine by day, ivory by night) blended into the gilt slot by uGiltSun (gilt-deep by day, gilt by night).
// - Moon: a lit sphere. For each sprite pixel the sphere normal is N = normalize(x·X + y·Y + sqrt(1 - r²)·Z), where X
//   and Y are the camera's right and up axes orthogonalised against the Moon direction m and Z = -m (computed on the
//   CPU each rendered frame); lit = smoothstep(-0.03, 0.03, N · sun). The bright limb therefore faces the Sun's
//   direction on screen, and the lit share of the disc equals moonPosition().illuminated by construction.
//   Day: lit part paper ivory, dark part pine at 70 % (composited over the paper colour, so the disc stays opaque and
//   occults the stars), 1 px pine rim. Night: lit part ivory, dark part pine-surface, 1 px ivory-2 rim at 40 %. The
//   Moon is never gilt.
// Both fade below the horizon (0 at alt -0.5°), under calm rects (≤ 15 %, as the stars), with the footer, and appear
// last in the intro (85-100 %).
//
// Uniforms owned (spec 7.3): uMoonX, uMoonY, uMoonZ, uSunView, plus the two positions (rewritten when the sky changes).

import {
  BufferGeometry, BufferAttribute, Points, ShaderMaterial, Vector2, Vector3, NormalBlending,
} from './three.js';
import { COMMON, COMMON_VERTEX } from './glsl/common.js';
import { DOT_CALM_GLSL } from './stars.js';

/** Render order of the Sun and Moon glyphs (spec 2.2). */
export const SUN_MOON_RENDER_ORDER = -85;

const VERTEX = /* glsl */ `
${COMMON_VERTEX}
uniform float uSizeDeg;    // angular diameter, degrees
uniform vec2 uSizePx;      // clamp, CSS px
uniform float uMaxPoint;   // the GPU's largest point size, device px

attribute float aKind;     // 0 Sun, 1 Moon

varying float vKind;
varying float vR;          // glyph radius, device px
varying float vSprite;     // sprite size, device px
varying float vAlt;        // altitude, radians
varying float vFade;

void main(){
  vec3 d = normalize(position);
  vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0);
  gl_Position = clip;
  vKind = aKind;
  vAlt = asin(clamp(d.y, -1.0, 1.0));
  // CSS px per unit of tangent at the image centre: projectionMatrix[1][1] = 1 / tan(fov / 2).
  float pxPerTan = projectionMatrix[1][1] * 0.5 * uRes.y / uDpr;
  float diam = clamp(2.0 * tan(radians(0.5 * uSizeDeg)) * pxPerTan, uSizePx.x, uSizePx.y);
  vR = 0.5 * diam * uDpr;
  vSprite = min((diam + 2.0) * uDpr, uMaxPoint);
  vFade = smoothstep(radians(-0.5), radians(0.5), vAlt) * smoothstep(0.85, 1.0, uIntro) * (1.0 - uFooter);
  gl_PointSize = vSprite;
  // Behind the camera or faded out: outside the clip volume, so nothing is rasterised.
  if (clip.w <= 1e-4 || vFade <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${COMMON}
${DOT_CALM_GLSL}
uniform vec3 uMoonX;       // camera right, orthogonal to the Moon direction (world)
uniform vec3 uMoonY;       // camera up, orthogonal to the Moon direction (world)
uniform vec3 uMoonZ;       // -(Moon direction): the sphere's face toward the observer
uniform vec3 uSunView;     // Sun direction (world)

varying float vKind;
varying float vR;
varying float vSprite;
varying float vAlt;
varying float vFade;

void main(){
  if (vFade <= 0.0) discard;
  vec2 p = (gl_PointCoord - 0.5) * vSprite;   // device px from the centre
  p.y = -p.y;                                   // y up, like the camera's up axis
  float d = length(p);
  float n = nightAt(alt01(vAlt));
  float fade = vFade * dotCalm(calmMask()) * uInkGain;   // 50 % under prefers-contrast: more
  float R = vR;
  vec4 col;

  if (vKind < 0.5) {
    // The Sun: disc plus eight rays, folded onto the nearest ray.
    float disc = 1.0 - smoothstep(-0.5, 0.5, d - 0.42 * R);
    float step8 = W_PI * 0.25;
    float k = floor(atan(p.y, p.x) / step8 + 0.5) * step8;
    float ck = cos(k), sk = sin(k);
    vec2 q = vec2(ck * p.x + sk * p.y, -sk * p.x + ck * p.y);
    float rd = length(q - vec2(clamp(q.x, 0.55 * R, 0.85 * R), 0.0));
    float hw = 0.75 * uDpr;                     // 1.5 CSS px wide
    float rays = 1.0 - smoothstep(hw - 0.5, hw + 0.5, rd);
    vec3 ink = mix(uPine, uIvory, n);
    col = vec4(mix(ink, giltSlot(n), uGiltSun), max(disc, rays) * fade);
  } else {
    // The Moon: a sphere lit by the Sun.
    vec2 q = p / R;
    float r2 = dot(q, q);
    float cov = 1.0 - smoothstep(-0.5, 0.5, d - R);
    vec3 N = normalize(q.x * uMoonX + q.y * uMoonY + sqrt(max(1.0 - r2, 0.0)) * uMoonZ);
    float lit = smoothstep(-0.03, 0.03, dot(N, uSunView));
    // Body colours (opaque, so the Moon occults the stars behind it): day dark = pine at 70 % over the paper the sky
    // backdrop paints at this altitude, night dark = pine-surface; lit = paper ivory.
    float band = 1.0 - smoothstep(0.0, radians(12.0), vAlt);
    vec3 paperDay = mix(uIvory, uVellum, band);
    vec3 dark = mix(mix(paperDay, uPine, 0.7), uPineSurface, n);
    vec4 body = vec4(mix(dark, uIvory, lit), 1.0) * cov;
    // The 1 px rim just inside the edge: pine by day, ivory-2 at 40 % by night.
    float rimHw = 0.5 * uDpr;
    float rim = (1.0 - smoothstep(rimHw - 0.5, rimHw + 0.5, abs(d - (R - rimHw)))) * cov;
    vec4 rimC = mix(vec4(uPine, 1.0), vec4(uIvory2, 0.4), n);
    float ra = rimC.a * rim;
    vec4 acc = vec4(rimC.rgb * ra + body.rgb * (1.0 - ra), ra + body.a * (1.0 - ra));
    if (acc.a < 0.002) discard;
    col = vec4(acc.rgb / acc.a, acc.a * fade);
  }

  if (col.a < 0.002) discard;
  gl_FragColor = col;
  #include <colorspace_fragment>
}
`;

/**
 * Create the Sun and Moon module (spec 7.3).
 * @param {import('./index.js').WorldContext} ctx
 */
export function createSunMoon(ctx) {
  const { u, renderer, camera, layout } = ctx;

  const pos = new Float32Array(6);
  const geometry = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aKind', new BufferAttribute(new Float32Array([0, 1]), 1));

  let maxPoint = 256;
  try {
    const gl = renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    if (range && range[1] > 0) maxPoint = range[1];
  } catch (e) { /* keep the default */ }

  const uMoonX = new Vector3(1, 0, 0), uMoonY = new Vector3(0, 1, 0), uMoonZ = new Vector3(0, 0, 1);
  const uSunView = new Vector3(0, 1, 0);
  const material = new ShaderMaterial({
    name: 'sun-moon',
    uniforms: {
      ...u,
      uSizeDeg: { value: layout.SUN_MOON_DEG },
      uSizePx: { value: new Vector2(layout.SUN_MOON_PX[0], layout.SUN_MOON_PX[1]) },
      uMaxPoint: { value: maxPoint },
      uMoonX: { value: uMoonX },
      uMoonY: { value: uMoonY },
      uMoonZ: { value: uMoonZ },
      uSunView: { value: uSunView },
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
  points.name = 'sun-moon';
  points.renderOrder = SUN_MOON_RENDER_ORDER;
  points.frustumCulled = false;
  points.matrixAutoUpdate = false;

  let version = -1;
  /** Rewrite the two directions from the SkyState (world frame). */
  function writeSky(sky) {
    const s = sky.sun.dir, m = sky.moon.dir;
    pos[0] = s[0]; pos[1] = s[1]; pos[2] = s[2];
    pos[3] = m[0]; pos[4] = m[1]; pos[5] = m[2];
    posAttr.needsUpdate = true;
    uSunView.set(s[0], s[1], s[2]);
    version = sky.version;
  }
  writeSky(ctx.sky);

  const right = new Vector3(), up = new Vector3(), moon = new Vector3();
  /** The Moon's shading frame from the current camera (no allocation). */
  function writeMoonFrame() {
    const e = camera.matrixWorld.elements;
    right.set(e[0], e[1], e[2]);
    up.set(e[4], e[5], e[6]);
    moon.set(pos[3], pos[4], pos[5]).normalize();
    uMoonZ.copy(moon).negate();
    // X: the camera's right axis without its component along the Moon direction.
    uMoonX.copy(right).addScaledVector(moon, -moon.dot(right));
    if (uMoonX.lengthSq() < 1e-8) uMoonX.copy(up).addScaledVector(moon, -moon.dot(up)).cross(uMoonZ);
    uMoonX.normalize();
    // Y = Z × X completes the right-handed frame (X right, Y up, Z toward the observer).
    uMoonY.crossVectors(uMoonZ, uMoonX).normalize();
  }

  return {
    object3d: points,
    parent: 'scene',
    /** @param {number} t @param {number} dt @param {import('../core/frame.js').FrameState} f */
    update() {
      if (ctx.sky.version !== version) writeSky(ctx.sky);
      writeMoonFrame();
    },
    /** The observer changed (time, place or the 30 s tick). */
    onSky(sky) { writeSky(sky); },
    setTheme() { /* the shader reads uNight */ },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
