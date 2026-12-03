// The Milky Way (spec 2.6 step 3): a DataTexture from the catalogue's galactic brightness grid, and the GLSL that
// samples it and prints it. Used only by world/sky.js, which composes it into the backdrop.
//
// Grid (catalog().milkyWay): 180 × 60 bytes in galactic coordinates. Column c covers longitude 2c .. 2c+2 deg (the
// brightest columns, 0 and 179, meet at the galactic centre); row r covers latitude -30 + r .. -29 + r deg. Outside
// |b| > 30 deg the brightness is zero. The texture repeats in longitude (S) and clamps in latitude (T), so there is no
// seam at l = 0 / 360.
//
// Day: an engraver's stipple in sage. The dots sit on a sky-fixed grid (a cube-sphere grid in the equatorial frame,
// 720 × 720 cells per face, each cell about 0.125 deg), so they turn with the sky and never swim when the camera moves.
// Each cell holds at most one round, analytically anti-aliased dot whose radius is in CSS px (the same ink weight at
// any field of view); the dot is kept inside its cell, so cube-face edges never cut one. A cell is inked when its
// hash is below density · 0.55 (spec), a stochastic halftone.
// Night: an ivory-2 haze, 8 % at the brightest (spec), no dots.
//
// GLSL contract (MILKY_GLSL; include after COMMON, which provides W_PI, W_TAU, hash13 and uDpr):
//   uniform sampler2D uMilky;  uniform float uMilkyOn;  uniform float uMilkyStipple;  uniform mat3 uEqToGal;
//   float milkyDensity(vec3 e)                      0..1 printed density at an equatorial unit direction
//   float milkyStipple(vec3 e, float dens, float pxA)  0..1 day dot coverage; pxA = radians per device px here
// Neither function uses screen derivatives (pxA is passed in), so both are safe in non-uniform control flow.

import { DataTexture, RedFormat, UnsignedByteType, LinearFilter, RepeatWrapping, ClampToEdgeWrapping, NoColorSpace } from './three.js';

/**
 * Upload the catalogue's Milky Way grid as a single-channel texture (about 10 KB of GPU memory).
 * The caller owns it and disposes it.
 * @param {{ milkyWay: { columns: number, rows: number, data: Uint8Array } }} cat  catalog()
 * @returns {DataTexture}  R8, LinearFilter, no mipmaps, RepeatWrapping on S, ClampToEdge on T
 */
export function createMilkyWayTexture(cat) {
  const mw = cat.milkyWay;
  const tex = new DataTexture(mw.data, mw.columns, mw.rows, RedFormat, UnsignedByteType);
  tex.name = 'milky-way';
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.colorSpace = NoColorSpace;
  tex.flipY = false;
  tex.unpackAlignment = 1;       // one byte per texel: never pad rows
  tex.needsUpdate = true;
  return tex;
}

/** Grid size, mirrored in the GLSL below (catalog().milkyWay is 180 × 60). */
export const MILKY_GRID = Object.freeze({ columns: 180, rows: 60, latitudeDeg: 30 });

export const MILKY_GLSL = /* glsl */ `
uniform sampler2D uMilky;   // catalogue brightness grid (R8), galactic longitude × latitude
uniform float uMilkyOn;     // 0: the backdrop skips the Milky Way entirely (no tier does by default)
uniform float uMilkyStipple; // 0 on the low tier: the night haze only, no day stipple (review art-02)
uniform mat3 uEqToGal;      // J2000 equatorial → galactic (astro.js EQUATORIAL_TO_GALACTIC)

#define MW_COLS 180.0
#define MW_ROWS 60.0
#define MW_CELLS 640.0      // stipple cells per cube face (about 0.14 deg each)

// Raw grid brightness 0..1. One fetch; the fractional texel position is smoothed (C1 across texel borders), so the
// 2 × 1 deg grid never shows bilinear creases in the night haze.
float milkyRaw(vec3 e){
  vec3 g = uEqToGal * e;
  float b = asin(clamp(g.z, -1.0, 1.0));
  float l = atan(g.y, g.x - 1e-10);                       // -pi..pi; the guard avoids atan(0, 0) at the poles
  vec2 p = vec2(l / W_TAU * MW_COLS, degrees(b) + 30.0) - 0.5;   // texel-centre space
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (i + f + 0.5) / vec2(MW_COLS, MW_ROWS);       // S repeats: no seam at l = 0 / 360
  float v = textureLod(uMilky, uv, 0.0).r;
  return v * step(abs(b), radians(30.0));
}

// Printed density 0..1: the faint galactic background (below about 9 % of the peak) stays clear paper, so no stray
// specks sit far from the band; the band itself is lifted so the anticentre (Auriga, Monoceros) still reads, and the
// galactic centre saturates.
float milkyDensity(vec3 e){
  float raw = milkyRaw(e);
  float t = clamp((raw - 0.09) / 0.45, 0.0, 1.0);
  return pow(t, 0.8) * smoothstep(0.0, 0.12, t);         // soft edge: the band fades out, it is not cut
}

// Day stipple coverage 0..1 at equatorial direction e (unit), for printed density dens and pixel size pxA
// (radians per device px). Cube-sphere grid with an equal-angle warp: each face spans 90 deg in MW_CELLS cells.
float milkyStipple(vec3 e, float dens, float pxA){
  if (dens <= 0.0) return 0.0;
  vec3 a = abs(e);
  vec2 st;
  float face;
  if (a.x >= a.y && a.x >= a.z) { st = e.yz / a.x; face = e.x > 0.0 ? 0.0 : 1.0; }
  else if (a.y >= a.z)          { st = e.xz / a.y; face = e.y > 0.0 ? 2.0 : 3.0; }
  else                          { st = e.xy / a.z; face = e.z > 0.0 ? 4.0 : 5.0; }
  st = atan(st) * (4.0 / W_PI);                           // equal-angle cube map, -1..1
  vec2 q = (st * 0.5 + 0.5) * MW_CELLS;                   // face edges fall on cell edges
  float cellPx = (0.5 * W_PI / MW_CELLS) / max(pxA, 1e-7);  // cell size in device px
  float rBase = min(0.7 * uDpr, 0.22 * cellPx);           // dot radius: about 0.7 CSS px, capped on very wide views
  float faceKey = face * 997.0 + 13.0;
  float thresh = dens * 0.55;                             // stochastic halftone (spec: hash < density · 0.55)
  // Each cell's dot is jittered across most of its cell (an irregular, hand-stippled look, no visible grid), so the
  // pixel looks at the 2 × 2 nearest cells. Cells beyond this face's edge are skipped: a dot never straddles faces.
  vec2 base = floor(q - 0.5);
  float cov = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= MW_CELLS || cell.y >= MW_CELLS) continue;
      vec3 key = vec3(cell, faceKey);
      if (hash13(key) >= thresh) continue;
      vec2 c = cell + 0.5 + (vec2(hash13(key + 3.17), hash13(key + 7.73)) - 0.5) * 0.7;
      float rPx = rBase * (0.8 + 0.4 * hash13(key + 5.31));   // engraved stipple: slightly uneven dots
      float r = length(q - c) * cellPx;
      cov = max(cov, 1.0 - smoothstep(rPx - 0.5, rPx + 0.5, r));
    }
  }
  return cov;
}
`;
