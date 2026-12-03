// Survey markers on the ground (spec 2.12, 3.6, 3.7, 3.13): the stalled route's end ring (02), the six legend symbols
// of the services (03) and the contact waypoints with the Sheet 10 waypoint (09). One Points draw call, 13 vertices.
//
// Positions are static attributes (world xyz, y = 0.02), rewritten only when the traverse side s flips (a rare
// re-charting event, never per frame); every per-point state comes from uniforms.
//
// | group | points                                    | position                                              |
// |-------|-------------------------------------------|-------------------------------------------------------|
// | 0     | 1 hollow waypoint ring (02 stall)         | az sheetBearing(2), r = 24                            |
// | 1     | 6 legend symbols, row order (03)          | az sheetBearing(3) + (k - 2.5) · 6°, r = 70           |
// | 2     | 5 form waypoints + the Sheet 10 waypoint  | az 270, r = 8, 14, 22, 34, 52, then 90                |
// Increasing azimuth is always screen-right from the observer, so the six symbols read left to right in row order in
// both hemispheres.
//
// Symbols. The six legend symbols are the exact shapes of the HTML sprite in index.html (#s-dot, #s-ring, #s-square,
// #s-x, #s-tri, #s-target; viewBox 14 × 14), drawn by SDF in sprite units on gl_PointCoord with analytic AA, so at
// 14 CSS px they match the HTML symbols pixel for pixel in shape (the active service grows to 20 px, scaling the
// strokes as an SVG would):
//   dot     circle r 5                                   ring    circle r 4.5, stroke 1.2
//   square  9 × 9 square                                 x       two diagonals 2.5 → 11.5, stroke 1.4, butt caps
//   tri     (7,2) (12.5,12) (1.5,12)                     target  circle r 5, stroke 1.2, plus a dot r 1.8
// Waypoints (spec 2.12, in [-1, 1] sprite coordinates): open ring 0.5; signed = a filled disc 0.5 inside a ring 0.75
// (the HTML's signed waypoint, components.css .leg.is-signed), strokes 1.25 px. The Sheet 10 waypoint is the legend
// symbol of the chosen focus (a ring for "Not sure yet") inside a waypoint ring, 20 px across.
//
// Colour: ink (pine by day, ivory at night, via nightAt(0)); the active service takes the gilt slot weighted by
// uGiltBearing, the Sheet 10 waypoint by uGiltRoute (gilt-deep by day, gilt at night). Unsigned contact waypoints are
// faint (60 %). Everything fades with (1 - uFooter).
//
// Owned uniforms (spec 7.3): uGroupAlpha[3], uServiceActive[6] (eased 0..1 per service, so the active marker grows
// over about 150 ms; instant under reduced motion), uContactLegs (0..5), uContactDone (0..1), uFinalSymbol (0..6),
// uMaxPoint. Reads FrameState: stall, bearings.alpha / active, contact.alpha / legs / done / symbol.

import { BufferAttribute, BufferGeometry, Points, ShaderMaterial } from './three.js';
import { COMMON, COMMON_VERTEX } from './glsl/common.js';
import { sheetBearing } from './layout.js';

/** Render order of the markers (spec 2.2). */
export const MARKERS_RENDER_ORDER = -20;

/** Symbol ids (aSymbol). 0..5 follow the service row order: transform, crm, data, custom, integrate, managed. */
export const SYMBOL = Object.freeze({ dot: 0, ring: 1, square: 2, x: 3, tri: 4, target: 5, waypoint: 6, final: 7 });

/** Marker layout (spec 2.12). */
export const MARKERS = Object.freeze({
  COUNT: 13,
  Y: 0.02,
  STALL_R: 24,
  SERVICE_R: 70,
  SERVICE_STEP_DEG: 6,
  CONTACT_AZ: 270,
  CONTACT_R: Object.freeze([8, 14, 22, 34, 52]),
  FINAL_R: 90,
  SIZE_PX: 14,
  ACTIVE_PX: 20,
});

/**
 * World positions of the 13 markers for traverse side s, as [x, y, z] triples in marker order:
 * 0 stall, 1-6 services (row order), 7-11 contact waypoints, 12 the Sheet 10 waypoint.
 * Use it (or the same formulas) to anchor the projected labels: e.g. the 03 label sits above marker 1 + k.
 * @param {number} s +1 / -1
 * @param {Float32Array|number[]} [out] length >= 39
 * @returns {Float32Array|number[]} out
 */
export function markerPositions(s, out = new Float32Array(MARKERS.COUNT * 3)) {
  const D2R = Math.PI / 180;
  let i = 0;
  const put = (azDeg, r) => {
    const a = azDeg * D2R;
    out[i++] = Math.sin(a) * r; out[i++] = MARKERS.Y; out[i++] = -Math.cos(a) * r;
  };
  put(sheetBearing(2, s), MARKERS.STALL_R);
  for (let k = 0; k < 6; k++) put(sheetBearing(3, s) + (k - 2.5) * MARKERS.SERVICE_STEP_DEG, MARKERS.SERVICE_R);
  for (const r of MARKERS.CONTACT_R) put(MARKERS.CONTACT_AZ, r);
  put(MARKERS.CONTACT_AZ, MARKERS.FINAL_R);
  return out;
}

const VERTEX = /* glsl */ `
${COMMON_VERTEX}
attribute float aSymbol;   // SYMBOL id
attribute float aGroup;    // 0 stall, 1 services, 2 contact
attribute float aSlot;     // index within the group

uniform float uGroupAlpha[3];
uniform float uServiceActive[6];
uniform float uContactLegs;
uniform float uContactDone;
uniform float uFinalSymbol;
uniform float uMaxPoint;

varying float vSym;        // symbol to draw (0..6; the Sheet 10 waypoint resolves to its legend symbol)
varying float vFinal;      // 1 for the Sheet 10 waypoint (symbol inside a waypoint ring)
varying float vUnit;       // device px per sprite unit (a 14-unit symbol box)
varying float vSprite;     // sprite size, device px
varying float vAlpha;
varying float vFill;       // waypoint signed 0..1
varying float vGilt;       // gilt-slot weight of this point

void main(){
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = clip;

  int g = int(aGroup + 0.5);
  int slot = int(aSlot + 0.5);
  float alpha = g == 0 ? uGroupAlpha[0] : g == 1 ? uGroupAlpha[1] : uGroupAlpha[2];
  float size = ${MARKERS.SIZE_PX.toFixed(1)};
  float extent = 7.0;                  // half extent of the drawing, sprite units
  float sym = aSymbol, fin = 0.0, fill = 0.0, gilt = 0.0;

  if (g == 1) {
    float act = uServiceActive[slot];
    size = mix(${MARKERS.SIZE_PX.toFixed(1)}, ${MARKERS.ACTIVE_PX.toFixed(1)}, act);
    gilt = act * uGiltBearing;
  } else if (g == 2) {
    if (aSymbol > 6.5) {
      // The Sheet 10 waypoint: the chosen focus's symbol ("Not sure yet" = 6 → the ring) inside a waypoint ring.
      sym = uFinalSymbol > 5.5 ? 1.0 : floor(uFinalSymbol + 0.5);
      fin = 1.0;
      extent = 10.0;
      alpha *= smoothstep(0.8, 1.0, uContactDone);
      gilt = uGiltRoute;
    } else {
      // Waypoint k fills as its leg arrives (legs reaches k + 1).
      fill = clamp((uContactLegs - aSlot - 0.8) / 0.2, 0.0, 1.0);
      alpha *= mix(0.6, 1.0, fill);
    }
  }
  alpha *= 1.0 - uFooter;

  vSym = sym;
  vFinal = fin;
  vUnit = size / 14.0 * uDpr;
  vSprite = min(2.0 * extent * vUnit + 2.0 * uDpr, uMaxPoint);
  vAlpha = alpha;
  vFill = fill;
  vGilt = gilt;
  gl_PointSize = vSprite;
  // Behind the camera or invisible: outside the clip volume, so nothing is rasterised.
  if (clip.w <= 1e-4 || alpha <= 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${COMMON}
varying float vSym;
varying float vFinal;
varying float vUnit;
varying float vSprite;
varying float vAlpha;
varying float vFill;
varying float vGilt;

float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

// Signed distance to a triangle (Inigo Quilez, MIT).
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2){
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}

// The legend symbols of the HTML sprite, in sprite units (viewBox 14 × 14 centred on 7,7; y down).
float legendSD(int sym, vec2 q){
  float l = length(q);
  if (sym == 0) return l - 5.0;                                   // #s-dot
  if (sym == 1) return abs(l - 4.5) - 0.6;                        // #s-ring
  if (sym == 2) return sdBox(q, vec2(4.5));                       // #s-square
  if (sym == 3) {                                                 // #s-x: two strokes along the diagonals
    vec2 u = vec2(q.x + q.y, q.y - q.x) * 0.70710678;
    vec2 h = vec2(4.5 * 1.41421356, 0.7);
    return min(sdBox(u, h), sdBox(u.yx, h));
  }
  if (sym == 4) return sdTri(q, vec2(0.0, -5.0), vec2(5.5, 5.0), vec2(-5.5, 5.0));   // #s-tri
  return min(abs(l - 5.0) - 0.6, l - 1.8);                        // #s-target
}

float cov(float sd){ return 1.0 - smoothstep(-0.5, 0.5, sd * vUnit); }

void main(){
  vec2 q = (gl_PointCoord - 0.5) * vSprite / vUnit;   // sprite units from the centre, y down (as the SVG)
  float l = length(q);
  int sym = int(vSym + 0.5);
  float hw = 0.625 * uDpr / vUnit;                    // half of a 1.25 CSS px stroke, in sprite units
  float c;
  if (sym == 6) {
    // Waypoint: open ring 0.5 (3.5 units); signed adds a disc 0.5 and a ring 0.75 (5.25 units). Strokes 1.25 px.
    // The open ring gives way to the disc as it fills, keeping a clear 1.1 px gap inside the outer ring.
    float ring = cov(abs(l - 3.5) - hw);
    float signedC = max(cov(l - 3.5), cov(abs(l - 5.25) - hw));
    c = max(ring * (1.0 - vFill), signedC * vFill);
  } else {
    c = cov(legendSD(sym, q));
    if (vFinal > 0.5) c = max(c, cov(abs(l - 9.35) - hw));    // the waypoint ring, 20 px across
  }
  float a = c * vAlpha;
  if (a < 0.002) discard;
  float n = nightAt(0.0);
  vec3 ink = mix(uPine, uIvory, n);
  gl_FragColor = vec4(mix(ink, giltSlot(n), vGilt), a);
  #include <colorspace_fragment>
}
`;

/**
 * Create the markers module (spec 7.3).
 * @param {import('./index.js').WorldContext} ctx
 */
export function createMarkers(ctx) {
  const { u, renderer } = ctx;
  const N = MARKERS.COUNT;

  const pos = new Float32Array(N * 3);
  const symbol = new Float32Array(N), group = new Float32Array(N), slot = new Float32Array(N);
  symbol[0] = SYMBOL.waypoint; group[0] = 0; slot[0] = 0;
  for (let k = 0; k < 6; k++) { symbol[1 + k] = k; group[1 + k] = 1; slot[1 + k] = k; }
  for (let k = 0; k < 5; k++) { symbol[7 + k] = SYMBOL.waypoint; group[7 + k] = 2; slot[7 + k] = k; }
  symbol[12] = SYMBOL.final; group[12] = 2; slot[12] = 5;

  const geometry = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aSymbol', new BufferAttribute(symbol, 1));
  geometry.setAttribute('aGroup', new BufferAttribute(group, 1));
  geometry.setAttribute('aSlot', new BufferAttribute(slot, 1));

  let maxPoint = 256;
  try {
    const gl = renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    if (range && range[1] > 0) maxPoint = range[1];
  } catch (e) { /* keep the default */ }

  const own = {
    uGroupAlpha: { value: new Float32Array(3) },
    uServiceActive: { value: new Float32Array(6) },
    uContactLegs: { value: 0 },
    uContactDone: { value: 0 },
    uFinalSymbol: { value: 6 },
    uMaxPoint: { value: maxPoint },
  };

  const material = new ShaderMaterial({
    name: 'markers',
    uniforms: { ...u, ...own },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const points = new Points(geometry, material);
  points.name = 'markers';
  points.frustumCulled = false;
  points.renderOrder = MARKERS_RENDER_ORDER;

  let side = 0;
  /** Place the markers for traverse side s (rewrites the static positions; called only when s flips). */
  function setSide(s) {
    side = s < 0 ? -1 : 1;
    markerPositions(side, pos);
    posAttr.needsUpdate = true;
  }
  setSide(ctx.s);

  const alpha = own.uGroupAlpha.value;
  const active = own.uServiceActive.value;

  return {
    object3d: points,
    parent: 'scene',

    /**
     * @param {number} t
     * @param {number} dt seconds
     * @param {import('../core/frame.js').FrameState} f
     */
    update(t, dt, f) {
      if (ctx.s !== side) setSide(ctx.s);
      const b = f.bearings, c = f.contact;
      alpha[0] = clamp01(f.stall);
      alpha[1] = b ? clamp01(b.alpha) : 0;
      alpha[2] = c ? clamp01(c.alpha) : 0;
      // The active service grows from 14 to 20 px over about 150 ms (instant under reduced motion).
      const ease = f.reducedMotion ? 1 : 1 - Math.exp(-20 * Math.max(0, dt || 0));
      const act = b ? b.active : -1;
      let moving = false;
      for (let k = 0; k < 6; k++) {
        const target = act === k ? 1 : 0;
        const v = active[k] + (target - active[k]) * ease;
        active[k] = Math.abs(target - v) < 1e-3 ? target : v;
        if (active[k] !== target) moving = true;
      }
      if (moving) ctx.invalidate();
      own.uContactLegs.value = c ? Math.max(0, Math.min(5, c.legs || 0)) : 0;
      own.uContactDone.value = c ? clamp01(c.done) : 0;
      own.uFinalSymbol.value = c && Number.isFinite(c.symbol) ? Math.max(0, Math.min(6, c.symbol)) : 6;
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
