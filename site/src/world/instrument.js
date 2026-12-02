// The instrument on the ground (spec 1.2 "The rose", 2.11, 3.8, 3.12, 3.14): the compass rose, its graduated bezel,
// the five method waypoints and the method route with its loop, drawn analytically on one flat disc in one draw call.
//
// Geometry. A CircleGeometry(5.6, 128) laid flat at y = 0.005. The fragment shader works in world xz (p.x east,
// p.y = z, south positive), with az = atan(p.x, -p.y) from north through east, as in spec 2.1.
//
// - Rose. The eight kites of public/rose-on-ivory.svg (centre 50,50), mapped world x = (sx - 50) · 0.08 and
//   world z = (sy - 50) · 0.08, so the SVG's top is north and, seen from above with north up (station F), the drawing
//   is the SVG itself. Each kite is a 4-vertex polygon SDF (Inigo Quilez's sdPolygon) that also returns its gradient,
//   so the anti-aliasing is exact in screen space: coverage = 1 - smoothstep(-0.5, 0.5, sd / |∇screen sd|), where the
//   screen gradient comes from the world-space gradient and the pixel Jacobian (dFdx / dFdy of p), evaluated once in
//   uniform control flow. Kites 0-6 are ink (pine by day, ivory at night or inside a pine panel, via nightAt(0)); kite 7,
//   the long west point, is gilt in both themes. At night it carries a soft gilt light, exp(-max(sd7, 0) / 0.25) at
//   25 % peak. The kites are evaluated only where r < 4.0 (the gilt kite and its light where r < 5.4). The rose layer
//   is faded by × (1 - 0.85 · calm · (1 - uFooter)) so it never prints at full strength under a calm rect's copy
//   (review resp-05); at the footer it keeps full strength inside the calm mark band.
//   uRoseAngle rotates the rose (and its light) about the centre, and nothing else: positive angles turn it the way
//   azimuth increases (clockwise seen from above, north up); 0 puts the gilt point due west.
// - Bezel. Hairlines at r = 4.46 and 5.34; ticks hang inward from 5.34 every 5° (0.12 long), 15° (0.20), 45° (0.28)
//   and 90° (0.36, 1.75 px). Day pine 70 % / 60 %, night ivory-2 60 % / 50 %. Lines are 1 CSS px wide at any
//   distance: each distance is divided by the screen gradient of its own field. Ticks fade out where they would crowd
//   under 2.5 px apart (grazing views). Alpha × uBezelAlpha × (1 - min(1.15 · calm, 1)) × (1 - uFooter) × uInkGain:
//   8 % of its ink at the nominal calm peak (0.8), none under prefers-contrast: more (spec 6.6: lines in calm rects at
//   ≤ 20 %), and 50 % everywhere under prefers-contrast: more (uInkGain, spec 6.7).
// - Waypoints (04). Five at az = 90 + s · 45 · k (k = 0..4: Survey, Chart, Forge, Launch, Keep), r = 4.72, ring
//   radius 0.15 at 1.25 px; active: radius 0.19 at 1.75 px (eased over about 150 ms, instant under reduced motion);
//   signed: a filled ink disc inside the ring (the HTML's signed waypoint, components.css .leg.is-signed).
// - Method route (04). Leg 0 is radial at az 090 from r = 3.2 (just past the E tip) to the Survey waypoint; legs 1-4
//   are 45° arcs along r = 4.72 through the Sun's side (direction s). Round dots every 3° of arc (0.247 units; the
//   stub is divided into 6 equal steps of 0.253 so a dot lands on the waypoint), 3 CSS px across (the 1.5 px route
//   weight as dots), printed one by one as uMethod.x (progress 0..1, 0.2 per leg) passes them, in the gilt
//   slot (gilt-deep by day, gilt at night) weighted by uGiltMethod, ink otherwise. Dots that would fall inside a
//   waypoint ring are left out, so the route arrives at each ring. The loop is a dashed ink arc at 35 % from W back to
//   E through the pole side (continuing direction s), drawn as uMethod.y (0..1) grows.
// - uFooter fades the bezel, waypoints, route, loop and the night light to 0, leaving the bare rose: at station F the
//   ground is pine-deep (pine mask) and the rose is ivory with the gilt W, i.e. public/rose-mark-pine.svg.
// - The intro (uIntro) reveals the instrument with the ground contours (0.4 → 0.9).
//
// Owned uniforms (spec 7.3): uKite, uRoseAngle, uRoseAlpha, uBezelAlpha, uWp, uWpAlpha, uWpActive (eased 0..1 per
// waypoint), uWpSigned, uMethod, uSide, uRouteDotPx. Reads FrameState: method, rose, intro (footer, gilt slot, calm and
// night arrive through the shared uniforms).

import { CircleGeometry, Mesh, ShaderMaterial, Vector2 } from './three.js';
import { COMMON } from './glsl/common.js';

/** Render order of the instrument (spec 2.2). */
export const INSTRUMENT_RENDER_ORDER = -40;

/**
 * The eight kites of public/rose-on-ivory.svg in SVG units (viewBox 0 0 100 100, centre 50,50), four vertices each, in
 * the order of spec 2.11: SE, SW, NW, NE, N, E, S, W (gilt). Copied verbatim from the SVG paths.
 */
export const KITES_SVG = Object.freeze([
  [[66.97, 66.97], [51.27, 55.80], [50, 50], [55.80, 51.27]],   // 0 SE
  [[33.03, 66.97], [44.20, 51.27], [50, 50], [48.73, 55.80]],   // 1 SW
  [[33.03, 33.03], [48.73, 44.20], [50, 50], [44.20, 48.73]],   // 2 NW
  [[66.97, 33.03], [55.80, 48.73], [50, 50], [51.27, 44.20]],   // 3 NE
  [[50.00, 12.00], [55.60, 43.00], [50, 50], [44.40, 43.00]],   // 4 N
  [[88.00, 50.00], [57.00, 55.60], [50, 50], [57.00, 44.40]],   // 5 E
  [[50.00, 88.00], [44.40, 57.00], [50, 50], [55.60, 57.00]],   // 6 S
  [[1.00, 50.00], [43.00, 43.80], [50, 50], [43.00, 56.20]],    // 7 W (gilt)
].map((k) => Object.freeze(k.map((v) => Object.freeze(v)))));

/** Method route geometry (spec 2.11, 3.8). */
export const METHOD = Object.freeze({
  DOT_DEG: 3,            // route dot spacing along the arcs
  STUB_DOTS: 6,          // the radial stub (3.2 → 4.72) is divided into this many equal steps
  DOT_PX: 3.0,           // dot diameter, CSS px (a 1.5 px route weight drawn as round dots)
  LOOP_DASH_DEG: 6,      // loop dash period (half on)
  LOOP_ALPHA: 0.35,
});

/**
 * Azimuth of method waypoint k (0..4) in degrees: 90 + s · 45 · k (Survey E, Chart SE/NE, Forge S/N, Launch SW/NW, Keep W).
 * @param {number} k
 * @param {number} s traverse side, +1 or -1
 */
export const waypointAz = (k, s) => 90 + s * 45 * k;

/**
 * World position of method waypoint k on the bezel (y = INSTRUMENT_Y), or of its label anchor when r is given.
 * @param {number} k 0..4
 * @param {number} s +1 / -1
 * @param {number} [r=4.72] radius (LAYOUT.WAYPOINT_R; LAYOUT.WAYPOINT_LABEL_R = 6.3 for the labels)
 * @param {number[]} [out] reused [x, y, z]
 * @returns {number[]} out
 */
export function waypointWorld(k, s, r = 4.72, out = [0, 0, 0]) {
  const a = (waypointAz(k, s) * Math.PI) / 180;
  out[0] = Math.sin(a) * r; out[1] = 0.005; out[2] = -Math.cos(a) * r;
  return out;
}

const VERTEX = /* glsl */ `
uniform float uRoseAngle;
varying vec2 vP;   // world xz
varying vec2 vQ;   // rose-local xz: the world rotated by -uRoseAngle about the centre
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xz;
  // A turn by +a increases the azimuth: world = R(a) · local with R(a) = [cos a, -sin a; sin a, cos a] on (x, z).
  float c = cos(uRoseAngle), s = sin(uRoseAngle);
  vQ = vec2(c * vP.x + s * vP.y, -s * vP.x + c * vP.y);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// GLSL float literals of the METHOD constants.
const DASH_DEG = METHOD.LOOP_DASH_DEG.toFixed(1);
const LOOP_ALPHA = METHOD.LOOP_ALPHA.toFixed(2);
const STUB_DOTS = METHOD.STUB_DOTS.toFixed(1);
const DOT_DEG = METHOD.DOT_DEG.toFixed(1);

const FRAGMENT = /* glsl */ `
${COMMON}
uniform vec2 uKite[32];       // 8 kites × 4 vertices, world units, rose-local
uniform float uRoseAlpha;     // intro reveal of the rose
uniform float uBezelAlpha;    // intro reveal of the bezel
uniform vec2 uWp[5];          // waypoint centres, world xz
uniform float uWpAlpha;       // waypoints, route and loop
uniform float uWpActive[5];   // eased 0..1 per waypoint
uniform float uWpSigned[5];   // 0..1
uniform vec2 uMethod;         // (progress 0..1, loop 0..1)
uniform float uSide;          // +1 / -1
uniform float uRouteDotPx;    // route dot diameter, CSS px

varying vec2 vP;
varying vec2 vQ;

const float R_IN = 4.46;      // bezel hairlines
const float R_OUT = 5.34;
const float R_WP = 4.72;      // waypoint and route radius
const float STUB0 = 3.2;      // leg 0 starts just past the E tip (3.04)
const float WP_R = 0.15;      // waypoint ring radius (active 0.19)
const float WP_RA = 0.19;

// Pixel Jacobians (world units per device px), from uniform control flow.
vec2 Jx, Jy;                  // world p
vec2 Qx, Qy;                  // rose-local q

// World units per device px of a linear field with unit world gradient n.
float fwN(vec2 n){ return length(vec2(dot(n, Jx), dot(n, Jy))); }

// Premultiplied "over".
void over(inout vec4 acc, vec3 c, float a){ acc = vec4(c * a, a) + acc * (1.0 - a); }

// Signed distance to a 4-vertex polygon (Inigo Quilez, sdPolygon, MIT), plus its unit gradient g.
float sdKite(vec2 p, int k, out vec2 g){
  vec2 v0 = uKite[k * 4], v1 = uKite[k * 4 + 1], v2 = uKite[k * 4 + 2], v3 = uKite[k * 4 + 3];
  vec2 bb = p - v0;
  float d = dot(bb, bb);
  float s = 1.0;
  for (int i = 0; i < 4; i++) {
    vec2 vi = i == 0 ? v0 : i == 1 ? v1 : i == 2 ? v2 : v3;
    vec2 vj = i == 0 ? v3 : i == 1 ? v0 : i == 2 ? v1 : v2;
    vec2 e = vj - vi, w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    float bd = dot(b, b);
    if (bd < d) { d = bd; bb = b; }
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  float dist = sqrt(d);
  g = s * bb / max(dist, 1e-6);
  return s * dist;
}

// Coverage of a kite: the SDF divided by its own screen-space gradient (exact AA, any view).
float kiteCov(float sd, vec2 g){
  float fw = length(vec2(dot(g, Qx), dot(g, Qy)));
  return 1.0 - smoothstep(-0.5, 0.5, sd / max(fw, 1e-7));
}

// Coverage of a round dot of diameter uRouteDotPx (CSS px) centred at world c; Minv maps world offsets to device px.
float dotCov(vec2 c, mat2 Minv){
  float d = length(Minv * (vP - c));
  float rd = 0.5 * uRouteDotPx * uDpr;
  return 1.0 - smoothstep(rd - 0.5, rd + 0.5, d);
}

// Wrap an angle to [0, 2π).
float wrap2pi(float a){ return a - W_TAU * floor(a / W_TAU); }

void main(){
  Jx = dFdx(vP); Jy = dFdy(vP);
  Qx = dFdx(vQ); Qy = dFdy(vQ);

  float r = length(vP);
  float az = atan(vP.x, -vP.y);                 // -π..π, 0 = north, π/2 = east
  float n = nightAt(0.0);                       // ground level: theme sweep + pine panels
  float calm = calmMask();
  float keep = 1.0 - uFooter;
  vec3 ink = mix(uPine, uIvory, n);
  vec4 acc = vec4(0.0);

  // --- bezel: hairlines and ticks --------------------------------------------------------------------------------
  // Calm: lines in a calm rect stay at or under 20 % (spec 6.6): 8 % at the nominal calm peak 0.8, 0 under
  // prefers-contrast: more (0.95), so the arc never strikes through the 03 route list or the 01b name note.
  // uInkGain: the bezel is decorative ink, 50 % under prefers-contrast: more (spec 6.7); the rose, waypoints and route
  // keep full strength.
  float bezelA = uBezelAlpha * (1.0 - min(calm * 1.15, 1.0)) * keep * uInkGain;
  if (bezelA > 0.001 && r > 3.8) {
    vec2 nr = vP / max(r, 1e-6);
    float fwR = fwN(nr);
    float hair = max(aaLine(r - R_IN, fwR, 1.0), aaLine(r - R_OUT, fwR, 1.0));

    float stepT = radians(5.0);
    float k = floor(az / stepT + 0.5);
    float th = k * stepT;
    vec2 dir = vec2(sin(th), -cos(th));
    vec2 perp = vec2(cos(th), sin(th));
    float along = dot(vP, dir), across = dot(vP, perp);
    float len = 0.12, wid = 1.0, stepDeg = 5.0;
    if (mod(k + 0.5, 18.0) < 1.0) { len = 0.36; wid = 1.75; stepDeg = 90.0; }
    else if (mod(k + 0.5, 9.0) < 1.0) { len = 0.28; stepDeg = 45.0; }
    else if (mod(k + 0.5, 3.0) < 1.0) { len = 0.20; stepDeg = 15.0; }
    float fwA = fwN(perp), fwL = fwN(dir);
    float tick = aaLine(across, fwA, wid);
    float endD = max((R_OUT - len) - along, along - R_OUT) / max(fwL, 1e-7);
    tick *= 1.0 - smoothstep(-0.5, 0.5, endD);
    // Ticks of a class fade out where they would crowd under ~2.5 px apart (grazing views, far side).
    float spacing = R_OUT * radians(stepDeg) / max(fwA, 1e-7);
    tick *= smoothstep(2.5 * uDpr, 5.0 * uDpr, spacing);

    float hairA = mix(0.70, 0.60, n), tickA = mix(0.60, 0.50, n);
    vec3 bezelCol = mix(uPine, uIvory2, n);
    over(acc, bezelCol, max(hair * hairA, tick * tickA) * bezelA);
  }

  // --- method: loop, route dots, waypoints -----------------------------------------------------------------------
  float wpA = uWpAlpha * keep;
  if (wpA > 0.001 && r > 2.9) {
    float det = Jx.x * Jy.y - Jy.x * Jx.y;
    mat2 Minv = abs(det) > 1e-14 ? inverse(mat2(Jx, Jy)) : mat2(0.0);
    vec2 nr = vP / max(r, 1e-6);
    float fwR = fwN(nr);
    float azE = radians(90.0);

    // Loop: a dashed ink arc at 35 % from W (az 90 + 180 s) back to E, continuing in direction s (the pole side).
    if (uMethod.y > 0.0 && abs(r - R_WP) < 0.3) {
      float azW = azE + uSide * W_PI;
      float u = wrap2pi(uSide * (az - azW));                        // radians travelled from W
      float drawn = uMethod.y * W_PI;
      vec2 tang = vec2(cos(az), sin(az)) * uSide;
      float pxPerPeriod = R_WP * radians(${DASH_DEG}) / max(fwN(tang), 1e-7);
      float x = u / radians(${DASH_DEG});
      float dash = 1.0 - smoothstep(-0.5, 0.5, (abs(fract(x) - 0.5) - 0.25) * pxPerPeriod);
      float endPx = (u - drawn) * R_WP / max(fwN(tang), 1e-7);
      float cut = (1.0 - smoothstep(-0.5, 0.5, endPx)) * step(u, W_PI + 0.01);
      float clear = smoothstep(0.24, 0.26, min(length(vP - uWp[0]), length(vP - uWp[4])));
      over(acc, ink, aaLine(r - R_WP, fwR, 1.0) * dash * cut * clear * ${LOOP_ALPHA} * wpA);
    }

    // Route: round dots, printed in order as the progress passes them.
    if (uMethod.x > 0.0) {
      vec3 routeCol = mix(ink, giltSlot(n), uGiltMethod);
      float cov = 0.0;
      // Leg 0: the radial stub at az 090.
      if (abs(vP.y) < 0.3 && vP.x > STUB0 - 0.3 && vP.x < R_WP + 0.3) {
        float dS = (R_WP - STUB0) / ${STUB_DOTS};
        float drawn = (R_WP - STUB0) * clamp(uMethod.x / 0.2, 0.0, 1.0);
        float j = clamp(floor((vP.x - STUB0) / dS + 0.5), 0.0, ${STUB_DOTS} - 1.0);   // the last dot is the waypoint
        float a = clamp((drawn + 0.5 * dS - j * dS) / (0.5 * dS), 0.0, 1.0);
        cov = max(cov, dotCov(vec2(STUB0 + j * dS, 0.0), Minv) * a);
      }
      // Legs 1-4: arcs from E through the Sun's side.
      if (uMethod.x > 0.2 && abs(r - R_WP) < 0.3) {
        float stepR = radians(${DOT_DEG});
        float u = wrap2pi(uSide * (az - azE));                       // radians travelled from E
        float drawn = W_PI * clamp((uMethod.x - 0.2) / 0.8, 0.0, 1.0);
        float j = floor(u / stepR + 0.5);
        float per = 45.0 / ${DOT_DEG};                          // dots per leg
        if (j <= 4.0 * per && mod(j + 0.5, per) > 1.0) {             // skip the dots on the waypoints
          float th = azE + uSide * j * stepR;
          float a = clamp((drawn + 0.5 * stepR - j * stepR) / (0.5 * stepR), 0.0, 1.0);
          cov = max(cov, dotCov(R_WP * vec2(sin(th), -cos(th)), Minv) * a);
        }
      }
      over(acc, routeCol, cov * wpA);
    }

    // Waypoints: rings; active rings grow; signed ones hold a filled disc.
    if (abs(r - R_WP) < 0.4) {
      float cov = 0.0;
      for (int k = 0; k < 5; k++) {
        vec2 dw = vP - uWp[k];
        float d = length(dw);
        if (d > 0.4) continue;
        float fw = fwN(dw / max(d, 1e-6));
        float act = uWpActive[k];
        float R = mix(WP_R, WP_RA, act);
        float ring = aaLine(d - R, fw, mix(1.25, 1.75, act));
        float disc = 1.0 - smoothstep(-0.5, 0.5, (d - 0.6 * R) / max(fw, 1e-7));
        cov = max(cov, max(ring, disc * uWpSigned[k]));
      }
      over(acc, ink, cov * wpA);
    }
  }

  // --- rose: the gilt west point's night light, the seven ink kites, the gilt kite --------------------------------
  float rq = length(vQ);
  if (uRoseAlpha > 0.001 && rq < 5.4) {
    vec2 g7;
    float sd7 = sdKite(vQ, 7, g7);
    float glow = exp(-max(sd7, 0.0) / 0.25) * 0.25 * n * keep;
    // The kites are composited at full strength first and then faded as one layer, so while uRoseAlpha < 1 (the
    // intro) the NW / SW kites never show through the gilt point that overlaps them (as in the SVG, gilt on top).
    vec4 rose = vec4(0.0);
    over(rose, uGilt, glow);
    if (rq < 4.0) {
      float sdI = 1e6;
      vec2 gI = vec2(1.0, 0.0);
      for (int k = 0; k < 7; k++) {
        vec2 g;
        float sd = sdKite(vQ, k, g);
        if (sd < sdI) { sdI = sd; gI = g; }
      }
      over(rose, ink, kiteCov(sdI, gI));
    }
    over(rose, uGilt, kiteCov(sd7, g7));
    // Calm rects quiet the rose as a layer too (review resp-05: at narrow 07 the kites ran under the gilt italic of the
    // heading): 32 % at the nominal calm peak 0.8, 19 % under prefers-contrast: more. Not at the footer, where the
    // rose is the subject inside the calm mark band (keep = 1 - uFooter).
    float roseA = uRoseAlpha * (1.0 - 0.85 * calm * keep);
    acc = rose * roseA + acc * (1.0 - rose.a * roseA);
  }

  if (acc.a < 0.002) discard;
  gl_FragColor = vec4(acc.rgb / acc.a, acc.a);
  #include <colorspace_fragment>
}
`;

/**
 * Create the instrument module (spec 7.3).
 * @param {import('./index.js').WorldContext} ctx
 */
export function createInstrument(ctx) {
  const { u, layout } = ctx;
  const S = layout.ROSE_SCALE;

  const geometry = new CircleGeometry(layout.INSTRUMENT_RADIUS, 128);
  geometry.rotateX(-Math.PI / 2);                 // flat, facing up: (x, y, 0) → (x, 0, -y)

  // The kites in world units (rose-local): x = (sx - 50) · 0.08, z = (sy - 50) · 0.08.
  const kite = [];
  for (const k of KITES_SVG) for (const [sx, sy] of k) kite.push(new Vector2((sx - 50) * S, (sy - 50) * S));

  const wp = Array.from({ length: 5 }, () => new Vector2());
  const own = {
    uKite: { value: kite },
    uRoseAngle: { value: 0 },
    uRoseAlpha: { value: 1 },
    uBezelAlpha: { value: 1 },
    uWp: { value: wp },
    uWpAlpha: { value: 0 },
    uWpActive: { value: new Float32Array(5) },
    uWpSigned: { value: new Float32Array(5) },
    uMethod: { value: new Vector2(0, 0) },
    uSide: { value: 1 },
    uRouteDotPx: { value: METHOD.DOT_PX },
  };

  const material = new ShaderMaterial({
    name: 'instrument',
    uniforms: { ...u, ...own },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'instrument';
  mesh.position.y = layout.INSTRUMENT_Y;
  mesh.renderOrder = INSTRUMENT_RENDER_ORDER;
  mesh.updateMatrix();

  let side = 0;
  const xyz = [0, 0, 0];
  /** Place the five waypoints for traverse side s. */
  function setSide(s) {
    side = s < 0 ? -1 : 1;
    own.uSide.value = side;
    for (let k = 0; k < 5; k++) {
      waypointWorld(k, side, layout.WAYPOINT_R, xyz);
      wp[k].set(xyz[0], xyz[2]);
    }
  }
  setSide(ctx.s);

  const active = own.uWpActive.value;
  const signed = own.uWpSigned.value;

  return {
    object3d: mesh,
    parent: 'scene',

    /**
     * @param {number} t
     * @param {number} dt seconds
     * @param {import('../core/frame.js').FrameState} f
     */
    update(t, dt, f) {
      if (ctx.s !== side) setSide(ctx.s);
      const intro = typeof f.intro === 'number' ? f.intro : 1;
      const reveal = smoothstep(0.4, 0.9, intro);
      own.uRoseAlpha.value = reveal;
      own.uBezelAlpha.value = reveal;
      own.uRoseAngle.value = f.rose && Number.isFinite(f.rose.angle) ? f.rose.angle : 0;

      const m = f.method;
      if (m) {
        own.uWpAlpha.value = clamp01(m.alpha);
        own.uMethod.value.set(clamp01(m.progress), clamp01(m.loop));
        // Active ring: eased toward the target (about 150 ms), instant under reduced motion.
        const ease = f.reducedMotion ? 1 : 1 - Math.exp(-20 * Math.max(0, dt || 0));
        let moving = false;
        for (let k = 0; k < 5; k++) {
          signed[k] = m.signed ? clamp01(m.signed[k]) : 0;
          const target = m.active === k ? 1 : 0;
          const v = active[k] + (target - active[k]) * ease;
          active[k] = Math.abs(target - v) < 1e-3 ? target : v;
          if (active[k] !== target) moving = true;
        }
        if (moving) ctx.invalidate();
      } else {
        own.uWpAlpha.value = 0;
      }
    },

    setTheme() { /* reads uNight */ },
    setSide,

    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function clamp01(x) { return x > 0 ? (x < 1 ? x : 1) : 0; }
function smoothstep(a, b, x) { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
