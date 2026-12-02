# Anduril: The Westward Sky. Final build spec

Status: final, binding for the build. Owner decision: standalone site, keep the West identity, build the sky concept ("celestial"), instrument and sky first. Grafts from "terrain" and "paper" are listed where used. Every objection the judges raised against the celestial concept is answered in Appendix A.

Stack: Vite + three@0.187.0 (WebGL2, `WebGLRenderer`, hand-written `ShaderMaterial`s) + lenis@1.3.30 (wheel smoothing only). The frame loop is a small requestAnimationFrame ticker (`core/ticker.js`, gsap.ticker's API and clock); gsap@3.15.1 was planned for it but no longer ships (review perf-06; it is still listed in package.json until the lockfile is regenerated). Vanilla ES modules. No other runtime dependencies, no model files, no image textures, no render targets, no post-processing.

---

## 1. The concept and the visual language

### 1.1 The concept in one paragraph

The visitor stands at their own place on the Earth, inside the real sky above them right now, on a quiet patch of surveyed ground. The sky is printed like a star atlas: 5,080 real stars as ink dots sized by magnitude, faint constellation figures, the Milky Way as engraver's stipple, the Sun and Moon where they really are, the horizon ruled and ticked like the edge of an instrument, the celestial equator, and the ecliptic as a calendar ring with month ticks. Under the visitor's feet the compass rose is drawn flat on the ground inside a graduated bezel, and the ground around it carries faint contour lines: the client's systems are terrain, and the sky is the reference you survey it by. Scrolling the page is a bearing traverse. Sheet 01 faces east, where the survey begins at sunrise; each sheet turns the view 22.5 degrees along the Sun's path through the equator side of the sky; Sheet 09 and the footer face west, where the long gilt point of the rose lies on the ground and points at the horizon, the Flame of the West. Each sheet holds still while it is read and turns between sheets. Each section makes one legible gesture that helps a buyer understand the copy, and never competes with it.

### 1.2 Visual language

**Medium.** Ink on paper by day, starlight on pine by night. Everything in 3D is either flat colour or a line. No metal, no PBR, no lights, no shadows, no environment maps, no engraved textures. Lines and dots are anti-aliased analytically in shaders (fwidth) or drawn as screen-space ribbons, so they are the same weight at any distance.

**Line weights (CSS px; multiplied by the device pixel ratio in shaders).**

| Element | Weight | Day colour | Night colour |
|---|---|---|---|
| Horizon rule | 1.25 | pine #143D31 at 70 % | ivory-2 #BFD0C6 at 60 % |
| Horizon azimuth ticks (5/15/45/90 deg) | 1.0 / 1.0 / 1.0 / 1.5 | pine 55 % (cardinals 80 %) | ivory-2 45 % (cardinals 70 %) |
| Altitude ticks (every 10 deg on the four cardinal verticals) | 1.0, 8 px long | pine 35 % | ivory-2 25 % |
| Celestial equator, dashed 6 on / 6 off | 1.0 | sage #6E8A7D 35 % | sage 35 % |
| Ecliptic (calendar ring) and month ticks (14 px) | 1.0 | moss #3F6D58 55 % | ivory-2 32 % |
| Sun's day arc (today's path), dotted | 1.0 | sage 50 % | sage 40 % |
| Constellation figures (gaps of 0.6 deg at each star) | 1.0 | sage 38 % | ivory-2 20 % |
| Ground contours / index contours (every 5th) | 0.8 / 1.5 | moss 26 % / pine 38 % | ivory-2 12 % / ivory-2 24 % |
| Bezel hairlines and ticks | 1.0 (cardinals 1.75) | pine 70 % / 60 % | ivory-2 60 % / 50 % |
| Bearing lines, routes (dotted) | 1.0 rest, 1.75 active | sage 45 % rest | sage 40 % rest |

**Stars.** Day: pine ink discs, 1.4 to 6.5 CSS px by magnitude, alpha 45 to 100 %; stars brighter than magnitude 1.5 get a hairline ring 2 px outside the disc (the star-atlas convention). Night: ivory #F4EFE4 cores, 1.6 to 8 CSS px, with a soft gaussian halo for stars brighter than magnitude 2.5; blue stars (B-V < 0) lean to ivory-2. Never a rainbow, never saturated. No twinkle (the idle page renders nothing).

**Milky Way.** Day: sage stipple dots on a sky-fixed hash grid (an engraved halftone that does not swim). Night: an ivory-2 haze at 8 % peak. The Low tier keeps the night haze and drops the day stipple.

**Paper.** Day: sky ivory #F4EFE4 at the zenith blending to vellum #E9E2D0 over the lowest 12 degrees; ground vellum #E9E2D0. Night: sky pine-deep #0E2B23 at the zenith blending to pine-surface #123529 at the horizon; ground pine-deep #0E2B23. Flat areas render the brand hex exactly (verified by pixel test, tolerance 1/255).

**The rose.** The exact geometry of `public/rose-on-ivory.svg`, drawn flat on the ground with analytic anti-aliasing. Seven points in pine (day) or ivory (night). The long west point is gilt #C9A14B in both themes. At night the west point carries a soft gilt light (an SDF falloff around the kite, 25 % peak), because gilt is a light, not a material. Where the rose runs under a calm rect (narrow 07, where it lies beneath the heading) the whole rose layer fades to about a third, except at the footer, where it is the subject.

**Gilt budget (binding).** In any frame, the 3D scene contains at most two gilt elements:
1. the rose's long west point (whenever the rose is in frame), and
2. one "gilt slot", given by the director to exactly one of: the Sun glyph, the active bearing line (03), the method route (04), or the contact route (09).

Gilt in the slot is drawn gilt-deep #7A5D18 by day (5.4:1 on ivory) and gilt #C9A14B by night, the same rule the HTML uses for the italic turn of phrase. Nothing else in 3D is ever gilt. The Moon is never gilt.

**No astrology.** No zodiac glyphs, no sign names, no constellation art. The ecliptic is a calendar ring: a line with a tick at the Sun's longitude on the first day of each month of the current year. The caption reports the Sun's and Moon's altitude and the Moon's phase, never a sign.

**Type and HTML.** Fraunces (display; the italic turn of phrase in every heading is `--gilt-text`), Instrument Sans (body), DM Mono (small uppercase coordinates, labels, readouts). All copy is HTML. The handful of labels that sit on the 3D scene are projected DOM elements, never textures.

**Day / night tokens (HTML).** Registered with `@property` as `<color>` and transitioned over 1,200 ms: `--paper`, `--paper-2` and `--rule` on `cubic-bezier(.65,0,.35,1)`; the text tokens (`--ink`, `--ink-2`, `--label`, `--gilt-text`, `--focus`) in one step at the midpoint (`steps(2, jump-none)`), where the paper is halfway, so text never crosses the paper's tone (review art-10: crossfading both reached 1.1:1 at 600 ms; with the flip ink stays at 3:1 or more). The canvas mixes its day and night paper in sRGB, as CSS interpolates these tokens.

| Token | Day | Night | Use |
|---|---|---|---|
| `--paper` | #F4EFE4 | #0E2B23 | page and body background |
| `--paper-2` | #E9E2D0 | #123529 | cards, slips, legend band |
| `--rule` | #D3CAB4 | #22493D | rules, borders |
| `--ink` | #143D31 | #F4EFE4 | text (10.5:1 / 13.9:1) |
| `--ink-2` | #37614E | #BFD0C6 | secondary text (6.1:1 on ivory, 5.4:1 on vellum / 9.4:1); a deeper moss than the identity's #3F6D58 (still the 3D line colour), which had no margin over the ground (review a11y-06) |
| `--label` | #37614E | #BFD0C6 | DM Mono labels (never sage for text: sage is 3.3:1) |
| `--gilt-text` | #7A5D18 | #C9A14B | italic turn of phrase (5.4:1 / 6.2:1) |
| `--focus` | #7A5D18 | #C9A14B | focus rings |

Pine sections (06, 09) in both themes: background `rgba(20,61,49,.94)` (#143D31), text #F4EFE4, secondary and labels #BFD0C6 (7.5:1), turn of phrase gilt #C9A14B (5.0:1), rules #22493D, focus ring gilt. Footer: pine-deep #0E2B23 in both themes (see 3.12).

---

## 2. The persistent 3D world

### 2.1 Frames and units

- World = the observer's horizon frame, exactly as `astro.js` defines it: +Y zenith, +X east, -Z north, +Z south, -X west.
- Azimuth `az` is measured from north through east: direction `(cos(alt)·sin(az), sin(alt), -cos(alt)·cos(az))`; inverse `az = atan2(x, -z)`.
- 1 world unit is about 1 m of ground. The camera's eye height at sky stations is 1.7.
- Sky objects (sky backdrop, stars, constellations, Sun, Moon) are directions only. They are projected from the camera's rotation alone (`mat3(viewMatrix)`), so camera translation never moves the sky.
- `s` is the traverse side: `s = +1` when the observer's latitude is >= 0 (the view sweeps through the south), `s = -1` otherwise (through the north).
- Sheet bearing: `sheetBearing(k) = 90 + s · 22.5 · (k - 1)` for k = 1..9. North: 090, 112.5, 135, 157.5, 180, 202.5, 225, 247.5, 270. South: 090, 067.5, 045, 022.5, 000, 337.5, 315, 292.5, 270.

### 2.2 Scene graph and draw order (single pass)

One `renderer.render(scene, camera)` per dirty frame. No depth buffer is used: every material has `depthTest: false, depthWrite: false`, and order is set with `renderOrder`. The ground hides below-horizon sky by painting over it, and every sky shader also fades by altitude.

| renderOrder | Object | Module | Geometry | Parent | Draw calls |
|---|---|---|---|---|---|
| -100 | Sky backdrop: paper, horizon and ticks, altitude ticks, equator, ecliptic calendar ring, Sun's day arc, meridian ruler (05), Milky Way | `world/sky.js` (+ `rings.js`, `milkyway.js`) | fullscreen triangle | scene | 1 |
| -95 | Constellation figures (545 segments, plus a second plate when misregistered) | `world/constellations.js` via `ink-lines.js` | instanced quad ribbons | `eqGroup` | 1 |
| -90 | Stars (draw range by tier) | `world/stars.js` | `Points` | `eqGroup` | 1 |
| -85 | Sun and Moon glyphs | `world/sun-moon.js` | `Points`, 2 vertices | scene | 1 |
| -50 | Ground: paper, contours, charting sweep, misregistration, sector shear, bearing lines (03), routes (02, 09), survey hills (07) | `world/ground.js` (+ `terrain.js`) | `CircleGeometry(600, 128)` flat at y = 0 | scene | 1 |
| -40 | Instrument: rose (SDF), bezel, waypoints, method route and loop, gilt light | `world/instrument.js` | `CircleGeometry(5.6, 128)` flat at y = 0.005 | scene | 1 |
| -20 | Markers: six legend symbols (03), stalled-route end ring (02), five form waypoints and the Sheet 10 waypoint (09) | `world/markers.js` | `Points`, 13 vertices | scene | 1 |

Typical: 7 draw calls. Hard cap: 10. All sky objects and markers set `frustumCulled = false`.

`eqGroup` is a `THREE.Group` with `matrixAutoUpdate = false`; its `matrix` is `equatorialToHorizon(latRad, lstRad)` loaded with `Matrix4.set(m0,m1,m2,0, m3,m4,m5,0, m6,m7,m8,0, 0,0,0,1)`, followed by `matrixWorldNeedsUpdate = true`.

### 2.3 Renderer and colour

- `new WebGLRenderer({ canvas, antialias: !coarsePointer, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true })`.
- `outputColorSpace = SRGBColorSpace`, `toneMapping = NoToneMapping`. `ColorManagement.enabled = true`, so `new Color('#F4EFE4')` holds linear values.
- Every `ShaderMaterial`: `toneMapped: false`, `transparent: true` (except the backdrop), `depthTest/depthWrite: false`. The fragment shader ends with `#include <colorspace_fragment>`. Write GLSL in three's default dialect (`attribute`, `varying`, `gl_FragColor`, `texture2D`); three compiles it as GLSL ES 3.00 on WebGL2, so `fwidth`/`dFdx` work without extensions.
- Gradient dithering: in the backdrop only, after the colorspace include, add `(hash12(gl_FragCoord.xy) - 0.5) * 0.9 / 255.0` scaled by the gradient mask (0 in flat paper), so flat areas stay byte-exact.
- The canvas is `position: fixed; inset: 0; width: 100vw; height: 100lvh; pointer-events: none` and `aria-hidden="true"`. On touch devices it is resized only when the width changes, the height changes by more than 120 CSS px (address-bar jumps are ignored) or the device pixel ratio changes. On every device the drawing buffer follows a devicePixelRatio change (zoom, a monitor of another density) without a reload.
- Context loss: `webglcontextlost` calls `preventDefault()`, stops rendering and adds `html.world-lost` (shows the fallback figures); `webglcontextrestored` rebuilds the world. After a second loss in one session, the fallback becomes permanent (`html.no-webgl`). `main.js` also watches the canvas's context itself, since it outlives each world: a world is never built on a lost context (the Plain map switched off during a loss keeps `html.world-lost` and boots the world on `webglcontextrestored`), and disposing the world clears `world-lost`.

### 2.4 Shared uniforms (`world/uniforms.js`)

One object of `THREE.Uniform`s; every material spreads the subset it uses into its `uniforms`. The values are written once per frame by `world/index.js` from the FrameState (section 7.6).

| Uniform | Type | Meaning |
|---|---|---|
| `uRes` | vec2 | drawing-buffer size, device px |
| `uDpr` | float | device pixel ratio actually used |
| `uNight` | float | theme, 0 day .. 1 night (tweened 1.2 s, 0.2 s under reduced motion) |
| `uNightSpread` | float | 0.35 (dusk falls from the zenith down); 0 under reduced motion |
| `uCalm[4]` | vec4[] | calm rects in `gl_FragCoord` space (x0, y0, x1, y1, y up); empty rect = x1 <= x0 |
| `uCalmFeather` | float | 64 CSS px × dpr |
| `uCalmStrength` | float | 0.8; 0.95 under `prefers-contrast: more` |
| `uPineRect[2]` | vec4[] | pine panel rects (already inset 24 CSS px) where the scene renders at local night |
| `uPineFeather` | float | 24 CSS px × dpr |
| `uIntro` | float | 0..1 first-load reveal; 1 when skipped or done |
| `uMisreg` | float | 0..1 out-of-register amount (02) |
| `uMisregPx` | vec2 | plate B screen offset in device px = `uMisreg · (4, -2) · dpr` |
| `uShear` | float | 0..1 sector shear (02, "systems that disagree") |
| `uGiltSun`, `uGiltBearing`, `uGiltRoute`, `uGiltMethod` | float | the gilt slot; at most one is non-zero (crossfade 300 ms) |
| `uFooter` | float | 0..1 footer resolve |
| palette | vec3 × 12 | `uIvory, uVellum, uRule, uPine, uMoss, uSage, uGilt, uGiltDeep, uPineDeep, uPineSurface, uPineRule, uIvory2` (linear) |

### 2.5 Shared GLSL (`world/glsl/common.js`)

Exports one string chunk declaring the shared uniforms and these functions:

```glsl
float rectDist(vec4 r){ if (r.z <= r.x) return 1e6; vec2 p = gl_FragCoord.xy;
  vec2 d = max(r.xy - p, p - r.zw); return max(d.x, d.y); }            // < 0 inside, px
float calmMask(){ float m = 0.0; for (int i = 0; i < 4; i++)
  m = max(m, 1.0 - smoothstep(0.0, uCalmFeather, rectDist(uCalm[i]))); return m * uCalmStrength; }
float pineMask(){ float m = 0.0; for (int i = 0; i < 2; i++)
  m = max(m, 1.0 - smoothstep(-uPineFeather, 0.0, rectDist(uPineRect[i]))); return m; }
// a01: 0 at the horizon and on the ground, 1 at the zenith. Dusk falls from the zenith down.
float nightAt(float a01){
  float n = clamp(uNight * (1.0 + uNightSpread) - uNightSpread * (1.0 - a01), 0.0, 1.0);
  return max(n, pineMask()); }
// anti-aliased line of a given CSS width; d and fw in the same unit
float aaLine(float d, float fw, float widthCss){ float px = abs(d) / max(fw, 1e-7);
  float hw = 0.5 * widthCss * uDpr; return 1.0 - smoothstep(hw - 0.5, hw + 0.5, px); }
// seam-safe derivative of an angle (radians) that wraps at ±PI
float angleFw(float a){ return min(fwidth(a), fwidth(mod(a + 3.14159265, 6.28318531))); }
float hash11(float n); float hash12(vec2 p); float hash13(vec3 p);   // Dave Hoskins hashes
vec3 giltSlot(float n){ return mix(uGiltDeep, uGilt, n); }          // day gilt-deep, night gilt
```

### 2.6 Sky backdrop (`world/sky.js`, `world/rings.js`, `world/milkyway.js`)

**Ray, without a per-pixel inverse.** Fullscreen triangle `(-1,-1), (3,-1), (-1,3)`. Vertex shader:
```glsl
uniform mat4 uProjInv, uCamWorld;      // camera.projectionMatrixInverse, camera.matrixWorld (per frame)
varying vec3 vRay;
void main(){ vec4 v = uProjInv * vec4(position.xy, 1.0, 1.0);
  vRay = mat3(uCamWorld) * (v.xyz / v.w); gl_Position = vec4(position.xy, 0.0, 1.0); }
```
The projection matrix carries the `setViewOffset` lens shift, so rays are correct off-axis.

**Fragment composition, in order.**
1. `d = normalize(vRay)`, `alt = asin(d.y)`, `az = atan(d.x, -d.z)` (wrapped to 0..2π), `fwAz = angleFw(az)`, `e = uHorToEq * d` (equatorial; `uHorToEq` is the transpose of the eqGroup rotation, a `mat3` uniform), `a01 = clamp((alt + 0.1745) / 1.7453, 0, 1)`, `n = nightAt(a01)`, `calm = calmMask()`.
2. Paper. Above the horizon: `mix(mix(uIvory, uVellum, band), mix(uPineDeep, uPineSurface, band), n)` with `band = 1 - smoothstep(0, radians(12), alt)`. Below the horizon: the ground colour `mix(uVellum, uPineDeep, nightAt(0))`, so any sliver between the ground disc's far edge and the horizon matches.
3. Milky Way (`milkyway.js`). A `DataTexture` from `catalog().milkyWay` (180 × 60, `RedFormat`, `UnsignedByteType`, `LinearFilter`, no mipmaps, `RepeatWrapping` on S, `ClampToEdge` on T). Column c covers galactic longitude 2c .. 2c+2 deg (the brightest columns are 0 and 179, the galactic centre); row r covers latitude -30 + r .. -29 + r deg. Sample: `g = uEqToGal * e; u = atan(g.y, g.x) / 6.2832 (wrapped to 0..1); v = (degrees(asin(g.z)) + 30) / 60`; zero outside |b| > 30. Day: `stipple = step(hash13(floor(e * 900.0)), density * 0.55)` drawn in sage at 60 %; night: `mix(col, uIvory2, density * 0.08)`. Multiply by `(1 - calm)` and by `smoothstep(0, radians(3), alt)`. Skip when `uMilkyOn == 0`; skip the day stipple when `uMilkyStipple == 0` (low tier) or where the sky is fully night.
4. Ink rings (`rings.js` exports GLSL that returns coverage per class; `sky.js` colours them). Each line uses `aaLine` with a smooth signed angular distance, so there is no seam:
   - Horizon rule: `d = alt`. Reveal during the intro: shown where the azimuth distance from 090 is less than `180° · smoothstep(0, 0.35, uIntro)`.
   - Azimuth ticks hang below the horizon line like a ruler edge: `below = -alt / fwidth(alt)` (px below the line); tick distance `t = abs(fract(a / step + 0.5) - 0.5) · step` for steps 5/15/45/90 deg with lengths 6/10/14/20 px. With shear (02): `a = az + uShear · (hash11(floor(az / radians(30))) - 0.5) · radians(3)`, and each 30-degree sector's line is offset vertically by `uShear · (hash11(k + 7.0) - 0.5) · 0.6°`, so ticks and the rule fail to meet at the sector seams.
   - Altitude ticks: on the four cardinal vertical circles (distance `asin(d.x)` for N/S, `asin(d.z)` for E/W, on the correct side), 8 px long at every 10 deg of altitude from 10 to 80.
   - Celestial equator: `d = asin(e.z)`, dashed by `fract(atan(e.y, e.x) / angleFw(...) / 12.0) < 0.5` (6 px on, 6 px off).
   - Ecliptic: pole `P = (0, -sin ε, cos ε)`, `β = asin(dot(e, P))`, line `aaLine(β, fwidth(β), 1.0)`. Month ticks: for each of 12 longitudes `λk` (uniform `uMonthLon[12]`, the Sun's ecliptic longitude at 00:00 UTC on the 1st of each month of the current year), with `Pk = (cos λk, sin λk cos ε, sin λk sin ε)` and `Nk = (-sin λk, cos λk cos ε, cos λk sin ε)`: a tick where `dot(e, Pk) > 0.99`, `abs(β)` is within 7 px, and `aaLine(dot(e, Nk), fwidth(...), 1.0)`. Only evaluated when `abs(β) < radians(2)`.
   - Sun's day arc: `d = asin(e.z) - uSunDec`, only where `alt > 0`, dotted every 8 px.
   - Meridian ruler (05 only): the vertical circle at the equator side (`uSide` = s; distance `asin(d.x)`, on the side `d.z · s > 0`), drawn from the horizon up to altitude `uMeridian · 90°`, with 12 px ticks every 10 deg.
   - Misregistration: when `uMisreg > 0.001` (uniform branch), evaluate the ink rings a second time with `d2 = normalize(d + uMisregDir)` (`uMisregDir` = camera right · 4 px + camera up · -2 px, in radians at the current pixel scale, times `uMisreg`) and draw that plate in sage at 70 % of plate A's alpha.
   - All ink coverage is multiplied by `(1 - min(1.15 · calm, 1))` (8 % at the nominal calm peak, 0 under contrast-more; 6.6), by an intro factor (`smoothstep(0.2, 0.5, uIntro)` for everything except the horizon rule), and by `(1 - uFooter)`.
5. Colours: day ink pine or moss or sage per the table in 1.2; night ivory-2 or sage; mixed per fragment by `n`.

Uniform updates: `uProjInv`, `uCamWorld` every rendered frame; `uHorToEq`, `uSunDec`, `uObl` when the observer changes; `uMonthLon` once per year (and on time scrubs that cross a year).

### 2.7 Stars (`world/stars.js`)

- `BufferGeometry` with `position` = `catalog().positions` (equatorial unit vectors, brightest first), `aMag`, `aBV`, `aIndex` (float star index). Parent `eqGroup`. `setDrawRange(0, n)` where n = number of stars with magnitude <= the tier limit (6.0 → 5,080; 5.5 → 3,018; 5.2 → 2,195; the catalogue is sorted, so this is a prefix).
- Vertex: `dW = normalize(mat3(modelMatrix) * position); gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * dW, 1.0);` (a direction placed 1 unit in front of the camera projects like a point at infinity). `t = clamp((uMagLimit - aMag) / (uMagLimit + 1.5), 0, 1)`; `size = mix(1.4, 6.5, pow(t, 1.6))` CSS px by day and `mix(1.6, 8.0, pow(t, 1.6))` at night; `gl_PointSize = (size + halo + 2·|uMisregPx|/dpr + hover·10) · dpr`.
- Fragment: draw from `gl_PointCoord` in px. Day: disc plus a 1 px ring at r + 2 px when `aMag < 1.5`. Night: core plus `exp(-r²/(2σ²))` halo when `aMag < 2.5`.
- Brightest first: `nLocal = nightAt(a01(alt))`; threshold `th = 0.75 · (aMag + 1.5) / (uMagLimit + 1.5)`; `lit = smoothstep(th, th + 0.12, nLocal)`. An unlit star fades as the paper darkens (`ink alpha × (1 - smoothstep(0.2, 0.6, nLocal))`), and lit stars appear in order of magnitude. The same threshold against `smoothstep(0.3, 0.85, uIntro)` prints the stars brightest first on first load.
- Alpha × `smoothstep(radians(-0.5), radians(2), alt)` × `(1 - 0.85 · calm)` × `(1 - uFooter)`.
- Misregistration: a second disc offset by `uMisregPx` in sage.
- Hover / focus: when `aIndex == uHover` (± 0.5) draw a 1 px ring 5 px outside the disc in `--ink` colour (not gilt).
- Named stars: `data/star-names.js` (Appendix B) is matched once at load to catalogue indices (nearest star with magnitude <= 3.0 within 0.2 deg). All 55 entries match within 0.015 deg.

### 2.8 Constellations (`world/constellations.js`, `world/ink-lines.js`)

- `ink-lines.js` exports `createInkLines({ pairsA, pairsB, order, widthCss, parent })`: an `InstancedBufferGeometry` of a 4-vertex quad (`position.x` in {0,1} along, `position.y` in {-1,1} across), per-instance `aA`, `aB` (directions) and `aOrder` (0..1). One draw call.
- Vertex: rotate both ends into world (`mat3(modelMatrix)`), shorten each end by `uGap = radians(0.6)` (the atlas gap around stars), project both as directions; if either `clip.w < 0.05`, collapse the quad (the segment is far outside the field of view). Extrude in screen space by `(widthCss · dpr / 2 + 1)` px along the screen normal; pass the signed across-distance in px to the fragment.
- Fragment: `1 - smoothstep(hw - 0.5, hw + 0.5, abs(vAcross))`, colour per 1.2, × altitude fade × `(1 - min(1.15 · calm, 1))` (6.6), × reveal `step(aOrder, smoothstep(0.5, 0.95, uIntro))` with the partial segment cut at the reveal point (ink drawing itself).
- Misregistration: the instance buffer holds the 545 segments twice (`aPlate` 0/1); `instanceCount` is 545 normally and 1,090 while `uMisreg > 0`. Plate 1 is offset by `uMisregPx` and drawn in sage.
- `aOrder`: segments sorted by constellation (catalogue order), then by index within it, normalised 0..1.

### 2.9 Sun and Moon (`world/sun-moon.js`)

- `Points` with 2 vertices, positions = world directions of the Sun and Moon (from `observer`, rewritten when it changes), attribute `aKind` (0 Sun, 1 Moon). Same at-infinity projection as stars. Drawn at 2.0 deg angular diameter (about 4× true size, like an atlas), clamped to 18..40 CSS px.
- Sun: disc of radius 0.42 plus eight rays from 0.55 to 0.85 of the sprite radius, 1.5 px wide, by SDF. Colour: `mix(ink, giltSlot(n), uGiltSun)`, where ink = pine by day, ivory by night.
- Moon: the sphere normal for a sprite pixel is `N = normalize(pc.x·X + pc.y·Y + sqrt(1 - r²)·Z)`, where X, Y, Z (uniforms, computed on the CPU each frame) are the view x and y axes orthogonalised against the Moon direction m, and Z = -m. `lit = smoothstep(-0.03, 0.03, dot(N, uSunView))`. Day: the lit part is paper ivory, the dark part pine at 70 %, with a 1 px pine rim. Night: the lit part ivory, the dark part pine-surface, with a 1 px ivory-2 rim at 40 %. The illuminated fraction then equals `moonPosition().illuminated` by construction.
- Both fade below the horizon (`alt < -0.5°` → 0) and with `(1 - 0.85 · calm)`.

### 2.10 Ground (`world/ground.js`, `world/terrain.js`)

**Height fields (`terrain.js`).** On the CPU, a 256 × 256 field covering x, z in [-128, 128] (one texel per unit), uploaded as `DataTexture(RGBA, HalfFloatType, LinearFilter, MirroredRepeatWrapping, no mipmaps)` through `DataUtils.toHalfFloat`. Channels: R height (0..10 units), G dh/dx, B dh/dz, A unused. The noise is a self-contained 2D simplex noise (about 40 lines, seeded, no dependency). Seven fields are baked lazily on the main thread (about 6 ms each) and cached:

| id | Character (all positions defined relative to `sheetBearing(4)` so features fall in the 04 view) |
|---|---|
| `base` | 4-octave fBm, frequency 1/48, domain warp 8 units, amplitude 6 |
| `transform` | rolling hills: 3-octave fBm, frequency 1/40, amplitude 5 |
| `crm` | stepped terraces: base fBm quantised in 1-unit steps with a `smoothstep(0.75, 1, fract)` riser |
| `data` | braided channels: `6 - 5·|ridged fBm|` plus a 1/80 tilt toward the view direction, so channels converge |
| `custom` | a canyon no route crosses: base fBm minus `7·exp(-dist²/8)` to a meandering line 14 units out, across the view |
| `integrate` | two basins joined by a pass: `7 - 5·exp(-|p-A|²/600) - 5·exp(-|p-B|²/600) + 2·fBm`, A and B 14 units left and right of the view axis at 20 units out |
| `managed` | a loop basin: `3 + 2.5·cos(r/9) + 0.8·fBm`, concentric around the observer |

**Ground shader.**
- Height: `h = mix(texture2D(uHA, uv).r, texture2D(uHB, uv).r, uMorph) · uBaseMix` with `uv = p / 256 + 0.5` and `p = vWorld.xz`.
- Contours: `c = h / 0.5; fw = fwidth(c); dist = abs(fract(c - 0.5) - 0.5)`; index contour every 5th (`mod(floor(c + 0.5), 5) < 0.5`); line width 0.8 or 1.5 px via `aaLine(dist, fw, w)`. Moiré control: intermediate lines fade with `1 - smoothstep(0.08, 0.25, fw)`, index lines with `1 - smoothstep(0.3, 0.6, fw)`.
- Fades: `smoothstep(6.0, 7.5, r)` (calm plate under the instrument), `1 - smoothstep(150, 380, r)` (distance), `(1 - calm)`, `smoothstep(0.4, 0.9, uIntro)`, `(1 - uFooter)`.
- Charting (graft from "terrain"): uncharted ground has dashed (approximate) contours. The tangent is `normalize(vec2(-g.y, g.x))` from the G and B channels (fallback `vec2(0.7071)` where `|g| < 1e-4`); `s = dot(p, tangent) / (0.6 + 0.02 · distanceToCamera)`; `fs = fwidth(s)`; `dash = 1 - smoothstep(0.25 - fs, 0.25 + fs, abs(fract(s) - 0.5))` (half on, half off). `uncharted = smoothstep(uChartR - 3.0, uChartR + 3.0, r)`; `line *= mix(1.0, dash, uncharted)`. `uChartR` runs 0 → 400 during the manifesto (section 3), so the dashes close into solid lines sweeping outward from the observer.
- Misregistration: plate B samples at `p + dFdx(p)·uMisregPx.x + dFdy(p)·uMisregPx.y` (a true screen-space offset) and is drawn in sage.
- Sector shear: `k = floor(azP / radians(30))`, `p' = p + uShear · (hash11(k) - 0.5) · 6.0`, `h' = h + uShear · (hash11(k + 3.0) - 0.5) · 0.45`; seams drawn as faint ink radial lines while `uShear > 0`.
- Bearing lines (03): six uniforms `uBearAz[6]` (radians), `uBearDraw[6]` (0..1), `uBearAlpha`, `uBearActive` (index or -1). For each k: `along = dot(p, dir)`, `across = dot(p, perp)`; on where `5.6 <= along <= 5.6 + 64.4 · draw`; dotted with period `0.5 + 0.03 · along`; `aaLine(across, fwidth(across), active ? 1.75 : 1.0)`. At rest all six are sage at 45 % and fully drawn (`uBearDraw = 1`); the active one is redrawn over it from the bezel outward in `giltSlot(n)` × `uGiltBearing`.
- Route line (02 stall and 09 contact; one line at a time): `uRoute = vec4(azRad, r0, r1, drawn)`, `uRouteAlpha`, `uRouteInk` (0 ink, 1 gilt slot), dotted like the bearings.
- Survey hills (07): `uHills[5]` = vec4(x, z, score, sigma), `uHillMix`, `uHillFocus` (index or -1). `H = Σ score_k · exp(-|p - c_k|² / (2σ²))`; contours at every 10 score units where `H > 5`, index at 50; the hill nearest to p is the "owner" of a fragment; when a focus is set, the focused hill's lines are full ink and the others 45 %. `uBaseMix = 1 - uHillMix` flattens the base terrain while the hills are shown.
- Ground paper colour: `mix(uVellum, uPineDeep, nightAt(0))`.

### 2.11 Instrument: rose and bezel (`world/instrument.js`)

One flat disc (`CircleGeometry(5.6, 128)`, rotated flat, y = 0.005) whose fragment shader draws everything analytically in polar coordinates `r = length(p)`, `az = atan(p.x, -p.y)` (p = world xz), with fwidth anti-aliasing. One draw call.

- **Rose.** Eight kites from `public/rose-on-ivory.svg` (centre 50,50), mapped `world x = (sx - 50) · 0.08`, `world z = (sy - 50) · 0.08`, rotated by `uRoseAngle` about the centre. Kites as uniform `vec2 uKite[32]` (4 vertices each, in this order):

  | # | Point | SVG vertices |
  |---|---|---|
  | 0 | SE | (66.97,66.97) (51.27,55.80) (50,50) (55.80,51.27) |
  | 1 | SW | (33.03,66.97) (44.20,51.27) (50,50) (48.73,55.80) |
  | 2 | NW | (33.03,33.03) (48.73,44.20) (50,50) (44.20,48.73) |
  | 3 | NE | (66.97,33.03) (55.80,48.73) (50,50) (51.27,44.20) |
  | 4 | N | (50,12) (55.60,43) (50,50) (44.40,43) |
  | 5 | E | (88,50) (57,55.60) (50,50) (57,44.40) |
  | 6 | S | (50,88) (44.40,57) (50,50) (55.60,57) |
  | 7 | W (gilt) | (1,50) (43,43.80) (50,50) (43,56.20) |

  Signed distance with the standard 4-vertex polygon SDF (Inigo Quilez `sdPolygon`), evaluated only where `r < 4.0`. Coverage `1 - smoothstep(-0.5, 0.5, sd / fwidth(sd))`. Kites 0-6: `mix(uPine, uIvory, nightAt(0))`. Kite 7: `uGilt` always. Night gilt light: `glow = exp(-max(sd7, 0) / 0.25) · 0.25 · nightAt(0) · (1 - uFooter)` added in gilt. The W tip is 3.92 units from the centre; N/E/S 3.04; intercardinals 1.92.
- **Bezel** (alpha × `uBezelAlpha` × `(1 - 0.85 · calm)`): hairlines at r = 4.46 and 5.34; ticks hanging inward from 5.34 every 5 deg (0.12 long), 15 deg (0.20), 45 deg (0.28), 90 deg (0.36, 1.75 px).
- **Waypoints (04).** Five at `az_k = 90 + s · 45 · k` (k = 0..4: Survey E, Chart SE/NE, Forge S/N, Launch SW/NW, Keep W), r = 4.72, ring radius 0.15, 1.25 px. Uniforms `uWpAlpha`, `uWpActive` (index), `uWpSigned[5]` (0..1). Active: ring radius 0.19, 1.75 px. Signed: filled ink disc.
- **Method route (04).** `uMethod = vec2(progress 0..1, loop 0..1)`. Leg 0 is radial at az 090 from r = 3.2 to 4.72 (from the tip of the E point to the Survey waypoint); legs 1-4 are 45-degree arcs along r = 4.72 through the Sun's side. Dotted every 3 deg, 1.5 px, colour `giltSlot(n) · uGiltMethod` (ink when the slot is elsewhere). The loop is a dashed ink arc at 35 % from W back to E through the pole side, drawn with `loop`.
- `uFooter` fades the bezel, waypoints, route and glow to 0, leaving the bare rose.

### 2.12 Markers (`world/markers.js`)

`Points`, 13 vertices with static attributes `aPos` (world xyz, y = 0.02), `aSymbol`, `aGroup`. Per-point state comes from uniforms; no attribute is updated at run time.

| Group | Points | Positions |
|---|---|---|
| 0 stall (02) | 1 hollow waypoint ring | az `sheetBearing(2)`, r = 24 |
| 1 services (03) | 6 legend symbols in row order: transform dot, crm ring, data square, custom x, integrate triangle, managed target | az `sheetBearing(3) + (k - 2.5) · 6°`, r = 70 (increasing azimuth is always screen-right, so the order reads left to right in both hemispheres) |
| 2 contact (09) | 5 form waypoints + 1 Sheet 10 waypoint | az 270, r = 8, 14, 22, 34, 52, then 90 |

Symbols by SDF on `gl_PointCoord` (in [-1, 1]): dot `r < 0.55`; ring `|r - 0.55| < stroke`; square `max(|x|,|y|) < 0.5`; x two diagonals within `max(|x|,|y|) < 0.6`; triangle equilateral SDF; target ring 0.6 + dot 0.22; waypoint open ring 0.5; waypoint signed (filled 0.5 + ring 0.75). Size 14 CSS px (active 20). Uniforms: `uGroupAlpha[3]`, `uServiceActive`, `uContactLegs` (0..5 float), `uContactDone` (0..1), `uFinalSymbol` (0..6). Colour: ink by default; the active service and the Sheet 10 waypoint use the gilt slot of their section.

### 2.13 Camera rig (`core/camera-rig.js`)

One `PerspectiveCamera(fov, aspect, 0.1, 1000)`, `rotation.order = 'YXZ'`. A station is `{ az, pitch, dist, height, fov, sx, sy }`:
- `rotation.y = -az`, `rotation.x = pitch` (radians; positive looks up), `rotation.z = 0`.
- `position = (-sin(az) · dist, height, cos(az) · dist)`: the camera stands `dist` behind the origin, opposite its facing. Sky stations have `dist = 0`: the camera stands at the observer's place, on the rose.
- Lens shift: `camera.setViewOffset(W, H, (0.5 - sx) · W, (0.5 - sy) · H, W, H)` with W, H in CSS px. The look direction lands at screen fraction (sx, sy) from the top-left. The busy sky sits on one side and a calm area is left for the text by design.
- Interpolation between stations i and i+1 with weight w: linear in az (stations are stored unwrapped), pitch, dist, height, fov, sx, sy. A sky→ground blend therefore rises and pulls back.
- Damping: applied params follow the target with `k = 1 - exp(-10 · dt)`. There is none under reduced motion.
- **Auto-fit (wide and medium layouts, ground stations 04, 07, 08, 09).** On resize the rig solves a factor f in [1, 2] (bisection, 8 steps) that multiplies dist and height until the projected bounds of the station's subject (04 and 08: the bezel circle r = 5.4, 16 samples; 07: the five hills' outer rings; 09: the rose plus the route to r = 52) clear the copy column's right edge by 32 px and stay 24 px inside the right viewport edge.
- Readout text: `SHEET nn · ddd.d° NAME`, where az is the blended az clamped to the traverse (the footer reads 270), displayed modulo 360 with one decimal and zero-padded to three integer digits, and NAME is the nearest of the 32 compass points (N, N BY E, NNE, NE BY N, NE, NE BY E, ENE, E BY N, E, E BY S, ESE, SE BY E, SE, SE BY S, SSE, S BY E, S, S BY W, SSW, SW BY S, SW, SW BY W, WSW, W BY S, W, W BY N, WNW, NW BY W, NW, NW BY N, NNW, N BY W). Examples: `SHEET 01 · 090.0° E`, `SHEET 04 · 157.5° SSE`. The rig is pure maths with no three.js import, so the readout also works in the no-WebGL fallback.

### 2.14 Lighting and post-processing

None. Every colour is computed in its shader from the palette. No lights, no shadow maps, no environment maps, no tone mapping, no post-processing passes. The CSS grain overlay (4 %) stays as the paper texture.

---

## 3. Section-by-section choreography

### 3.1 Scroll mapping (exact)

- Anchors: `[data-station="0".."10"]`. Wide and medium layouts use the section elements. The narrow layout uses each section's `.plate` element where one exists (see 5.1), otherwise the section.
- The reading line is `y = scroll + 0.5 · vh`, where `scroll = lenis.animatedScroll` when Lenis is on, else `window.scrollY`.
- Anchor tops `A0..A10` (document px) are cached and re-measured on `ResizeObserver(main)` (debounced 100 ms), `document.fonts.ready`, every `<details>` toggle in 03, every tab change in 04, the 07 try mode, and the form success. The frame loop never reads layout.
- Index `i` = the last anchor with `Ai <= y`. Section progress `p = (y - Ai) / (A(i+1) - Ai)`.
- Turn window `Wi = min(0.3 · (A(i+1) - Ai), 0.6 · vh)`. The camera holds station i while `y < A(i+1) - Wi`, then turns over `[A(i+1) - Wi, A(i+1))` with `w = easeInOutSine((y - (A(i+1) - Wi)) / Wi)`.
- The document is never pinned and never snapped.
- Under reduced motion `w` is always 0. When `i` changes, the canvas does a 250 ms "sheet turn" (CSS opacity 1 → 0 in 120 ms, swap station, 0 → 1 in 130 ms; the body's `--paper` shows behind).

| i | Station | Anchor (wide) | Section | Holds (north / south bearing) | Section drivers (functions of p or w) |
|---|---|---|---|---|---|
| 0 | 01 | `#top` | Hero + legend strip | 090 E / 090 E | `uIntro` (time-based, first load) |
| 1 | 01b | `#manifesto` | Manifesto + name note | 101.25 E by S / 078.75 E by N | `uChartR = 400 · smoothstep(0.30, 0.80, p)` (0 before, 400 after) |
| 2 | 02 | `#terrain` | 02 Terrain | 112.5 ESE / 067.5 ENE | `misreg = smoothstep(0.15, 0.65, p)` unless a symptom is active |
| 3 | 03 | `#services` | 03 Routes | 135 SE / 045 NE | `uBearAlpha` = in: w of 2→3, out: 1 - w of 3→4 |
| 4 | 04 | `#method` | 04 The method | 157.5 SSE / 022.5 NNE | legs from cached leg rects; terrain base→route with w of 3→4 |
| 5 | 05 | `#field-notes` | 05 Field notes | 180 S / 000 N | `uMeridian = smoothstep(0.0, 0.35, p)` |
| 6 | 06 | `#clients` | 06 Charted (pine) | 202.5 SSW / 337.5 NNW | none (pine panel) |
| 7 | 07 | `#survey` | 07 The free survey | 225 SW / 315 NW | `uHillMix` = in: w of 6→7, out: 1 - w of 7→8 |
| 8 | 08 | `#about` | 08 The map-maker | 247.5 WSW / 292.5 WNW | rose drag live while i == 8 |
| 9 | 09 | `#contact` | 09 Coordinates (pine) | 270 W / 270 W | contact legs |
| 10 | F | `#colophon` | Footer | plan view, north up | `uFooter` = w of 9→10 |

### 3.2 Station table

Wide layout (>= 1200 px), north values (`azN`). Live az: `az = 90 + s · (azN - 90)`, except F, which is `az09 + 90` (360 in the north, 0 in the south). Medium layout: fov + 4, `sx' = 0.5 + 0.75 · (sx - 0.5)`, then auto-fit. Narrow layout: see 5.1.

| Station | azN | pitch | dist | height | fov | sx | sy | Position (north) | Target (north) |
|---|---|---|---|---|---|---|---|---|---|
| 01 | 90 | +12 | 0 | 1.7 | 42 | 0.70 | 0.50 | (0, 1.7, 0) | (9.78, 3.78, 0) |
| 01b | 101.25 | -2 | 0 | 1.7 | 40 | 0.66 | 0.42 | (0, 1.7, 0) | (9.80, 1.35, 1.95) |
| 02 | 112.5 | +4 | 0 | 1.7 | 40 | 0.68 | 0.50 | (0, 1.7, 0) | (9.22, 2.40, 3.82) |
| 03 | 135 | -6 | 0 | 1.7 | 40 | 0.72 | 0.42 | (0, 1.7, 0) | (7.03, 0.66, 7.03) |
| 04 | 157.5 | -36 | 16 | 11.5 | 38 | 0.73 | 0.55 | (-6.12, 11.5, -14.78) | (-0.07, 0, -0.16) |
| 05 | 180 | +12 | 0 | 1.7 | 40 | 0.86 | 0.50 | (0, 1.7, 0) | (0, 3.78, 9.78) |
| 06 | 202.5 | +8 | 0 | 1.7 | 40 | 0.50 | 0.50 | (0, 1.7, 0) | (-3.79, 3.09, 9.15) |
| 07 | 225 | -44 | 4 | 16 | 38 | 0.72 | 0.50 | (2.83, 16, -2.83) | (-8.89, 0, 8.89) |
| 08 | 247.5 | -42 | 13 | 11.7 | 36 | 0.74 | 0.50 | (12.01, 11.7, -4.98) | (0, 0, 0) |
| 09 | 270 | -10 | 7 | 2.6 | 40 | 0.78 | 0.52 | (7, 2.6, 0) | (-7.74, 0, 0) |
| F | 360 | -90 | 0 | solved | 30 | win | win | (0, H, 0) | (0, 0, 0) |

F solve (each frame while i >= 9): the rose window `#rose-window` is a square of P CSS px whose centre is at (cx, cy) in the viewport. `sx = cx / vw`, `sy = cy / vh`, `H = (8 · vh) / (2 · P · tan(fov / 2))` (8 world units = the SVG's 100-unit box at 0.08). At 1440 × 900 with P = 160, H ≈ 84.

Key derived screen facts at 1440 × 900 (aspect 1.6), used by the acceptance checks: 01 horizon at y = 0.777 with due east at x = 0.70; 01b horizon at y = 0.37 with the bezel arc across the bottom 22 %; 03 horizon at y = 0.28, bezel arc at y 0.70-0.79, markers at y ≈ 0.31 spread over x 0.49-0.95; 04 bezel spans about x 0.48-0.98 before auto-fit; 05 horizon at y = 0.79, meridian at x = 0.86; 09 horizon at y = 0.28, the W tip at y ≈ 0.60 and the Sheet 10 waypoint at (0.78, 0.32).

### 3.3 Hero · Sheet 01 (station 01, facing E)

- **Camera.** Standing on the rose, eye height 1.7, facing due east, pitched up 12 deg; the horizon lies at 78 % of the height with due east at 70 % of the width. The bezel is just out of frame below.
- **Visible.** The real eastern sky now: horizon rule with ticks hanging below it, E heaviest; the celestial equator rising from the exact E point at 90 - |lat| deg; the ecliptic with its month ticks; the Sun's dotted day arc; stars, constellation figures, the Milky Way where it is; the Sun in the gilt slot if it is up in the east; the Moon with its true phase. On the ground (lower 22 %), faint dashed contours: uncharted ground.
- **First-load intro** (once per session, 1.6 s, skipped by any wheel, touch, key or click; none under reduced motion): `uIntro` 0→1 linear. The horizon rule draws outward from E (0-35 %); ticks and rings fade in (20-50 %); stars print brightest first (30-85 %); constellation figures ink themselves segment by segment (50-95 %); contours fade in (40-90 %); Sun and Moon appear last (85-100 %). The canvas fades in over 400 ms first. The flag is kept in `sessionStorage` inside try/catch.
- **HTML layout (wide).** Columns 1-6: DM Mono kicker "Sheet 01 · Digital transformation · CRM · Data · Custom software"; H1 "Know the ground *before you change it.*" (Fraunces 500, clamp(52px, 7.4vw, 116px)); buttons Book a survey (solid pine) and Read the field notes (ruled). The kicker and H1 block is a calm rect (`data-calm` on `.hero-copy`). A DM Mono note "The sky above the survey, *right now* · Transformation, *mapped.*" sits on the left just above the horizon line, 23vh above the hero's foot: in the hero grid's second row with a 23lvh bottom margin, so a copy taller than the room above (short windows, 200 % zoom, text spacing) pushes it below the buttons instead of under them; under 720 px tall it follows the buttons by 20 px, and under 820 px the space above the kicker shrinks to clamp(24px, 4vh, 120px). The note is a second calm rect (`data-calm`) and takes no pointer events. The H1 also follows the height: clamp(52px, min(7.4vw, 12vh), 116px) (review art-03, a11y-02, resp-01). The "Celestial sheet · Controls" panel is a `<details>` at the bottom right (columns 9-12), opening upward as an opaque vellum card (section 4.2). It scrolls with the hero; once its top comes within 8 px of the header's foot (or of the medium readout tab) it fades out instead of showing sliced under the header, and returns when it is whole below that line (`.is-tucked`, `ui/sky-controls.js`). Opacity only: it stays in the tab order and the accessibility tree, and keyboard focus (`:focus-visible`) shows it again; a summary or chip left focused by a click or a tap does not. The 2D fallbacks tuck it too where it stays at the hero's foot (wide); where it sits in the page flow (medium and narrow) it scrolls under the header like the copy.
- **Interactions.** Turn the sky (drag across the right half, the slider, ±1 h, Now, keys), with the live time on the horizon while it turns (4 #2); bright-star tags on hover, focus or a tap (4 #4); Use my location; Lat/Lon + Chart; the theme toggle. A DM Mono slip "Drag the sky · turn the hours" (`.sky-hint`, `aria-hidden`, no pointer events) cues the drag: on the right, level with the note, on wide and medium; centred in the open sky band under the buttons on narrow. It fades out after the first turn of the sky (drag, slider, ±1 h, Now; `sessionStorage` `anduril-sky-hint`, read by the head script before first paint), while the panel is open, and in every fallback (review art-11).

### 3.4 Legend strip

- **Camera.** Part of station 01's span. It holds; the turn to 01b begins over the last 30 % of the hero and strip together.
- **3D.** No gesture.
- **HTML.** A full-width opaque band (`--paper-2`, rules top and bottom), so moving type never sits over the sky. Ten capabilities in Instrument Sans 15 px uppercase (letter-spacing .08em), each preceded by its inline SVG legend symbol: Digital transformation and Process design (dot), CRM and Salesforce (ring), Data platforms and Analytics & BI (square), Integrations and Automation & AI (triangle), Custom software and Web & mobile apps (x). A CSS transform marquee at 40 px/s, track duplicated and `aria-hidden`; the real list is a visually hidden `<ul>`. A DM Mono "Pause the legend" button (`aria-pressed`) at the right end. The marquee also pauses on hover and focus-within. Reduced motion: a static wrapped list. No hidden side effects on other sections.

### 3.5 Manifesto and the note on the name (station 01b, facing E by S)

- **Camera.** Still on the rose, pitched 2 deg down, so the ground fills the lower 63 % and the bezel's arc runs across the bottom of the frame: the instrument at the visitor's feet.
- **Gesture: the ground gets charted** (graft from "terrain"). As the paragraph is read (p 0.30 → 0.80), `uChartR` sweeps outward from the observer and the dashed approximate contours close into solid lines, ending on "we chart it before we change it". The ground stays charted for the rest of the page. Reduced motion: dashed before this section's station, solid from it on (a step).
- **HTML.** The manifesto in Fraunces 400, clamp(28px, 3vw, 40px)/1.25, max 34ch, columns 1-7, with *settled,* and *we chart it before we change it.* italic in `--gilt-text`. A calm rect covers the paragraph. Below it, the name note in Instrument Sans 17 px, columns 1-6, with a 40 px inline rose (rose-on-ivory or its pine version by theme) to its left under a hairline rule.
- **Interactions.** None. This is the reading pause.

### 3.6 02 Terrain: Three signs the ground *has shifted.* (station 02, facing ESE)

- **Camera.** On the rose, pitched up 4 deg: sky in the upper half, ground in the lower half, bezel just out of frame.
- **Gesture: the chart prints out of register** (from "celestial"). With no symptom active, scroll progress drives `misreg` 0 → 1: a second ink plate in sage drifts 4 px right and 2 px down from the pine plate across the horizon ticks, rings, stars, constellation figures and contours.
- **Symptom isolation.** Hover, focus or press a symptom; the targets ease with a critically damped spring (ω = 14 rad/s):
  1. Reports nobody trusts: `misreg 1, shear 0, stall 0`. Two versions of one truth.
  2. Systems that disagree: `misreg 0.15, shear 1, stall 0`. The horizon and the ground split into 30-degree sectors whose ticks and contours fail to edge-match, with faint seam lines.
  3. A roadmap that never starts: `misreg 0.15, shear 0, stall 1`. A dotted ink route leaves the bezel toward the view (az of station 02, r 5.6 → 24) and stops at a hollow waypoint ring (marker group 0), 31 % up the frame. It never reaches the horizon.
- **Snap into register.** When the reading line passes `A3 - W2/2` (halfway through the turn into 03, "one map"), all three targets go to 0 and the spring snaps everything back into register in about 250 ms. It is reversible on scroll-up. Reduced motion: instant.
- **HTML.** Columns 1-5: kicker "02 Terrain", H2, then an ordered ledger of the three symptoms. Each title is an `<h3>` containing `<button type="button" aria-pressed="false" data-symptom="1|2|3">`; the body copy follows (Instrument Sans 17 px). Ledger rows are separated by hairline rules; the active row gets a 2 px ink rule on its left and its number in `--gilt-text`. A calm rect covers the whole column. The scene is on the right (sx 0.68).

### 3.7 03 Routes: Six routes, *one map.* (station 03, facing SE)

- **Camera.** On the rose, pitched 6 deg down. The horizon is high (28 %), the bezel's arc lies across the lower quarter, and the ground between them is open.
- **Gesture: six bearings, one map.** The six legend symbols stand as survey markers on the far ground just below the horizon, 6 deg apart around the 135 bearing, in the order of the rows. Six faint sage dotted bearing lines run from the bezel's outer edge to the markers: six routes fanning out from where you stand. Hover or focus a service row and its bearing re-inks from the bezel outward over 600 ms (easeOutCubic) in the gilt slot (the Sun drops to ink). Its marker grows to 20 px, and one projected DM Mono label stands on the horizon over the marker, its foot 6 px above the line and a centre tick down to it, at the marker's bearing: e.g. `CRM · 132.0°` (review AD2-08: hung 14 px over the marker it straddled the horizon rule). Where it would run off the screen or into the frame (the outer markers on a phone, Managed services at 1440 and 1024) it slides inside the free band, 8 px inside the sheet frame (20 px from the viewport's sides) on wide and medium and inside the 16 px page gutter on a phone (round 3, review R3AD-01), its tick staying at the marker's x. Leaving restores in 300 ms unless the row is open. Active = hovered or focused row, else the most recently opened row, else none.
- **HTML.** Columns 1-6: kicker "03 Routes", H2, the lede paragraph (calm rect). Then six native `<details class="route-row" data-service="…">`. The `<summary>` holds the legend symbol (inline SVG `<use href="#s-dot">` etc.), the service name in Fraunces 28 px, its "When…" line in Instrument Sans, and a "+" that turns into "−" when open. The open content sits on an opaque `--paper-2` card: paragraph, four ruled bullets, and "See the route" (`href="#route-<id>"`). The collapsed list is a calm rect. Six service ids: `transform, crm, data, custom, integrate, managed`.
- **Interactions.** "See the route" selects that route's tab in 04 (hash `#route-<id>`) and scrolls to `#method` with Lenis (native jump under reduced motion). The bearing stays inked until the 03 → 04 turn completes.

### 3.8 04 The method: Five bearings, *six terrains.* (station 04, facing SSE, looking down)

- **Camera.** It rises and pulls back to a surveyor's high stand, 11.5 above the ground and 16 behind the rose, pitched 36 deg down. The bezel's far half (the Sun's half) faces the camera on the right of the frame, with the five waypoints reading from E on the left over S at the top to W on the right (mirrored in the south, where the Sun's path runs through the north: the HTML order stays the reading order). The station holds for the whole section, because the turn window is only the last 0.6 vh.
- **Gesture: sign the waypoint.** Five waypoints on the bezel along the Sun's arc: Survey E, Chart SE, Forge S, Launch SW, Keep W. Five projected DM Mono labels sit at r = 6.3: `01 SURVEY` … `05 KEEP`. Where the bezel is small (landscape phones), a label that would overlap another moves up clear of it and keeps its rule running down to its anchor as a leader; the label that moves is the one whose leader stays clear of the other (on an 844 × 390 phone, 02 CHART rises above 03 FORGE, whose anchor lies under it; `world/labels.js`). No waypoint label covers another waypoint's ring (5 px around its centre; `avoid`, round 3, review R3AD-03): where it would, it hangs to the other side of its anchor (01 SURVEY on landscape phones, where it hid 02 CHART's ring). On the smallest landscape phone (568 × 320) no clean layout exists: CHART rises over FORGE, and 04 LAUNCH's box then overlaps FORGE's by 1.6 px while FORGE cannot rise (CHART holds the row above, the header the one above that, and a label below its anchor would cover the waypoints), so LAUNCH rises and its 42 px leader passes under FORGE's slip; every rule still reaches its anchor, and from 600 × 338 up the layout is clean. No waypoint label prints over copy: on wide and medium the whole 04 copy column counts, since its route tabs and leg cards are opaque but not calm rects (round 3, review R3V-01: past the hold 01 SURVEY slid under the leg cards). Where a label's box meets the copy (on medium widths 01 SURVEY's anchor lies inside the copy column) it stands right over its waypoint instead, its foot 4 px above the ring's top and its rule down to the ring; where that box would cover 02 CHART's ring (800 × 600, 960 × 640) it rises above CHART's row, its rule running down to the ring as a leader, and gives way (hides) later in the section if a signed, wider CHART must rise into that row; and it hides where the waypoint itself is at or under the copy (900 × 700, 768 × 768) (`calmHide`, `calmRects`, `calmAlt`, `avoid`). The label's estimated width counts the signed tick, so a signed label flips or stacks in time. The active waypoint's label is marked with it, in ink, never gilt: a 2 px rule (1.5 px drew as 1 px at screen scale 1; round 3, review R3AD-05), the text in `--ink` at DM Mono 500 and an opaque slip (`.is-active`; review AD2-06). As the reading line moves through the five leg cards of the visible route, the method route draws in the gilt slot: leg 1 is a short radial stub from the rose's E tip to the Survey waypoint, legs 2-5 are 45-degree arcs. Leg k's waypoint is active while its card holds the reading line, and is signed (filled ink disc; the label gains a CSS tick) once the reading line passes 85 % of the card. After Keep, a dashed ink arc returns through the pole side to Survey: "the route loops". Everything is reversible with scroll.
- **Six terrains.** Entering 04 crossfades the ground from `base` to the selected route's terrain with the 03 → 04 turn. Changing tabs crossfades the terrain over 900 ms (`uMorph`, easeInOutCubic) while the bezel, waypoints and route never move: "The terrain changes with the route. The method does not." Reduced motion: a 200 ms crossfade.
- **HTML.** Columns 1-5 (instrument sections use the narrower copy column). Kicker "04 The method", H2, intro (calm rect). A five-row bearing ledger (`01 Survey · Walk the ground` + line). The definitions `<dl>` (Waypoint / Sheet). The ARIA tablist "Choose a route" with six tabs. Six `role="tabpanel"` sections (`id="route-<id>"`), each containing: a route header (DM Mono "Route 02 · CRM", the question as an `<h3>`, and the duration scale "0 —— 8 to 16 weeks to go-live"); an ordered list of five leg cards, opaque `--paper-2`, each with "01 Survey" (DM Mono), the leg title (`<h4>`, Fraunces 24 px), text, and a DM Mono `<dl>` of Sheet / Time / Waypoint (the Waypoint row gets a gilt-deep tick when signed); "We measure" (four ruled items); and "Start this route" (`href="#contact"`, `data-start-route="<id>"`, which also preselects the form's focus select). All 30 legs are in the DOM; inactive panels are `hidden`.
- **Interactions.** Tabs: click, Left/Right, Home/End, automatic activation; the hash updates with `history.replaceState`. Clicking a ledger row scrolls to that leg card of the active route. Hovering or focusing a leg card highlights its waypoint (active ring) without changing the scroll-driven signing.

### 3.9 05 Field notes: What the work looks like *in numbers.* (station 05, facing S)

- **Camera.** Back on the rose, facing the meridian (due south, or due north in the south), pitched up 12 deg, with the meridian at 86 % of the width.
- **Gesture: the noon line.** In the first 35 % of the section, the meridian ruler inks itself from the horizon upward with ticks every 10 deg. It is a measuring scale in the right margin and the only motion. The numbers stay big HTML type; the 3D does not depict them.
- **HTML.** Kicker and H2 in columns 1-8 (calm rect). The three numbers in one row across columns 1-9: Fraunces 300, clamp(72px, 9vw, 128px), with the unit ("%", "min") in italic `--gilt-text`, each with its sentence below (calm rect over the row). No count-up animation: values are final in the DOM. Below, three case sheets on opaque `--paper-2` cards in columns 1-12 (3 × 4 columns): "Sheet 05·1 · CRM rescue · Salesforce", the client line as `<h3>`, then a DM Mono `<dl>` of Terrain / Route / Finding. Then the DM Mono note "Illustrative examples for the preview. Replace with your own anonymised projects before publishing."
- **Interactions.** None.

### 3.10 06 Charted: Teams whose systems *we have charted.* (station 06, facing SSW, pine)

- **Camera.** On the rose, pitched up 8 deg. The section is a full-bleed pine panel at 86 % (09's form panel stays at 94 %); the scene behind it renders at local night through `uPineRect` (inset 24 px, 24 px feather; the panel's 48 px edge carries an opaque inset shadow in #133A2F, the 86 % panel over local night, so the day sky never shows through there as a light band and the edge leaves no seam, review art-05, art-13), so the real night sky glimmers through the pine at about 14 % (at 6 % the figures sat within 1-3 levels of the pine, a flat block; review art-13). Outside the panel the scene keeps the visitor's theme. One pass, no scissor.
- **Gesture.** None beyond the glimmer. Logos never react in 3D and no geography is implied.
- **HTML.** Columns 1-7: kicker, H2, paragraph. A 3 × 2 grid of ruled cells (columns 1-12 on wide; 2 × 3 on medium; 1 × 6 on narrow), each with a white one-colour logo `<img src="clients/<name>-white.svg" alt="<Client name>">` (max-height 44 px) and a DM Mono caption: Sport · Canada, Mexico, USA / Entertainment · Worldwide / Airline · Mexico / Development bank · The Americas / Family compensation fund · Colombia / Public employment service · Colombia. Then the trademark note and "Read the field notes" (ruled, ivory).

### 3.11 07 The free survey: Thirty minutes. Three fixes *before anything new.* (station 07, facing SW, looking down)

- **Camera.** It rises to 16 above the ground, 4 behind the rose, pitched 44 deg down, so the bezel's far arc frames the bottom of the view and five hills stand in a row on the right.
- **Gesture: the survey as countable rings** (from "celestial"). The base terrain flattens (`uBaseMix` → 0) as five gaussian hills rise (`uHillMix` with the 06 → 07 turn) at `az = sheetBearing(7) + (k - 2) · 12°`, r = 13, σ = 0.75, with heights equal to the example scores in row order: Data quality 41, Integration health 33, Security & access 68, Adoption 52, Reporting trust 27. With a contour interval of 10 points, the rings can be counted: 4, 3, 6, 5, 2, with the index contour at 50. The weak dimensions are literally the low ground.
- **HTML.** Columns 1-5: kicker, H2, paragraph, "Book the survey" (`href="#contact"`). Below them, still in columns 1-5 (six columns on medium), the example card on opaque `--paper-2` with the survey frame: "Systems survey · Sheet 01" and "Example output"; the client line; five rows (legend symbol, name, a CSS bar `--v: 41`, the number in a `<data>` element); Top finding; Recommendation. Under the card: "Try your own reading" (`aria-pressed`), and in try mode "Back to the example" and "Carry this reading into the form". The note "Your reading is a sketch, not a measurement." shows in try mode.
- **Interactions.** Hovering or focusing a row focuses its hill: its rings in full ink, the others at 45 %, and one projected label `DATA QUALITY · 41` above the hill (centred 6 px over the far point of its outer ring, with a centre tick down to it; slid inside the free band where it would run off the screen, the outer hills on a phone, its tick staying at the ring, round 3, review R3V-02; where its box meets the copy, as for hills 0 and 1 at 1024 × 768, it hangs right of that point instead, its rule running down to it, and hides when that is under the copy too). Try your own reading swaps each bar for a labelled native `<input type="range" min="0" max="100" step="1">` with an `<output>`; hill heights tween to the values in 300 ms (instant under reduced motion). The finding and recommendation stay the example's text. "Carry this reading into the form" pre-fills the 09 message (visible and editable) with "My own reading: Data quality NN, Integration health NN, Security & access NN, Adoption NN, Reporting trust NN.", then scrolls to `#contact` and focuses the message field.

### 3.12 08 The map-maker: Founder-led, and *small on purpose.* (station 08, facing WSW, looking down at the rose)

- **Camera.** It moves to 13 behind and 11.7 above the rose, pitched 42 deg down, so the rose fills the right half. The long gilt point lies toward the upper right, pointing away toward the west.
- **Gesture: the compass that points west.** Drag the rose (a fixed, `aria-hidden` handle `#rose-handle`, kept over the rose's projected bounds every frame while i == 8; `touch-action: pan-y`; it claims the gesture only when it is x-dominant after 8 px). The handle lies above the copy, so a `clip-path: inset()` leaves it only where the rose can be seen and no HTML lies over it: on narrow, inside the plate that shows most of the rose (the copy panels are opaque); everywhere, clear of every calm and pine rect (each cut keeps the largest piece; both orders are tried). The copy and the "Turn the rose" button take their own taps and selections at every scroll position (round 3: on a phone the handle covered the 08 copy and swallowed taps on the button; on medium it reached 108 px into the copy column). Horizontal drag rotates the rose (0.01 rad per CSS px). On release, a damped spring `θ'' = -40·sin(θ) - 7·θ'` swings it past west once and settles with the gilt point on true west. Reduced motion: the critically damped variant (c = 12.6), no overshoot. The "Turn the rose" button applies an impulse `θ' = 9 rad/s` (about one turn, then home to west). At night the gilt point's soft light follows it.
- **HTML.** Columns 1-5: kicker "08 The map-maker", H2, the paragraph (calm rect). Then the rose note: DM Mono 'The rose · Andúril, "Flame of the West"', H3 "A compass that points *west.*", its paragraph, and the "Turn the rose" button. The four principles follow in a 2 × 2 grid in columns 1-6 (each an `<h3>` in Fraunces 22 px plus a paragraph, under an ink rule), behind a calm rect.

### 3.13 09 Coordinates: Let's *chart it.* (station 09, facing W)

- **Camera.** It comes down behind the rose on its east side (7 east of it, eye height 2.6), facing due west, pitched 10 deg down. The rose lies in the foreground, its long gilt point aimed at the W mark on the horizon. This is the Flame of the West. A bare DM Mono `W` (`world/labels.js`, like the hero's `E`) stands over that mark; it hides where it would run under the header (a 568 × 320 phone; round 3, review R3V-03).
- **Gesture: your route west.** The five form waypoints (markers, group 2) stand along the 270 bearing, r = 8 to 52, as faint ink rings. Each field that becomes valid (name, company, work email, focus, message; any order) inks one more leg of a dotted route from the gilt tip toward the horizon, in the gilt slot, over 400 ms per leg, and fills its waypoint. Invalid or empty fields show nothing: no pencil dashes, no error look. Only on a confirmed successful submission (HTTP 2xx) does the last leg run to r = 90 (600 ms), where a final waypoint appears with the legend symbol of the chosen focus (a ring for "Not sure yet") and a projected label `SHEET 10 · YOUR SURVEY BEGINS` (it hides where it would pass under the pine panel during the turn to F; round 3, review R3AD-06); the header readout turns to `SHEET 10 · 270.0° W`. A failed or unsent submission never triggers it.
- **HTML.** A pine panel (94 %) over columns 1-7, with local night behind it through `uPineRect`. On narrow, where it runs edge to edge after its plate, it is opaque pine #143D31 without the 48 px edge shadow, one field: at 94 % its interior, inside that opaque edge, let the rose's rings, the contours and, wherever the canvas was not drawn, the paper through, a rectangle around the email row (round 3). Inside: kicker "09 Coordinates", H2, the email as a large Fraunces link (`mailto:`), the three contact lines as DM Mono label + value (Response time / Working with / Next availability), and the form: labels above the fields; inputs ivory text on #123529 with 1 px #22493D borders that turn to an ivory underline and a 2 px gilt focus ring; "Where should we start?" select (transform, crm, data, custom, integrate, managed, unsure); textarea "What is not working today?"; the submit "Book the survey"; "No newsletter, no sequence. One reply from a consultant."; and a `role="status"` line. The Squarespace preview note is removed. Columns 8-12 stay open to the west.
- **Submission.** `fetch(FORM_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })` with `form-name=survey` (Netlify Forms by default: `data-netlify="true"`, honeypot `netlify-honeypot="website"`). Success: the status line reads "Thank you. A consultant will reply within one business day." and the form becomes read-only. Error: "That did not go through. Please write to hello@your-domain.com." Without JS, the form posts natively to `action="/?sent=1#form-status"`, and the page shows the thank-you line when `?sent=1` is present: the fragment lands the return page on the status line, which JS focuses (and a `.no-js .form-status:target` rule prints when JS is off).

### 3.14 Footer (station F: plan view, the mark)

- **Camera.** It rises straight above the rose and pitches to -90 deg, the yaw continuing +90 deg to north-up, so the gilt point swings to the left exactly as in the mark. Height and lens shift are solved every frame so the rose lands in `#rose-window`. `uFooter` fades the bezel, waypoints, route, contours, sky ink and night glow to 0. The ground inside the footer is at local night (pine mask), so what remains in the window is flat pine-deep #0E2B23 with the ivory and gilt rose: the 3D instrument becomes the 2D mark.
- **Handoff.** When `uFooter > 0.98` and the projected rose centre is within 1 px of the window centre, `#rose-window` gets `is-resolved` and the inline SVG rose (ivory points, gilt W, no background) fades to opacity 1 over 200 ms, covering the canvas rose exactly. Hovering or focusing the wordmark row gives the rose a 6 rad/s impulse (one turn, home to west; the SVG hides while the spring runs). Reduced motion: no impulse.
- **HTML.** Band 1 (opaque #0E2B23): link columns Survey (`#survey`), Services, The method, Field notes, Clients, About, Contact, LinkedIn (external), Privacy (`privacy.html`). Band 2 (transparent; the scene there is flat pine-deep): `#rose-window` (160 px wide, 96 px narrow) and the giant italic wordmark "Anduril" in Fraunces (clamp(96px, 18vw, 300px), #F4EFE4), with a calm rect on the band. Band 3 (opaque): legal lines in Instrument Sans 13 px #BFD0C6 (8.3:1): "© 2026 Anduril. All rights reserved. Transformation, mapped." with the Tolkien Estate line, and the Salesforce/MuleSoft trademark line; "Sheet 09 of 09 · Transformation, mapped." in DM Mono; and the "Plain map" switch (`<button id="plain-map" aria-pressed="false">Plain map: turn off the 3D sky</button>`). Band 3's bottom padding is 40 px plus the foot mat (`--frame-foot`, 0 on narrow), so at the end of the page the switch keeps 40 px of pine above the paper band; on wide the sheet line and the switch sit right-aligned in columns 8-12, on medium and narrow left-aligned under the legal lines (round 3: on medium the switch stood indented). The footer is at least 60vh tall so the reading line can reach its anchor.

---

## 4. Signature interactions (final list)

| # | Interaction | Trigger | 3D response | HTML response |
|---|---|---|---|---|
| 1 | **The bearing traverse** | Scroll | Each sheet holds its bearing while read and turns 22.5 deg over the last 30 % (≤ 0.6 vh): E at Sheet 01 through the Sun's side to W at Sheet 09 | Header readout `SHEET 04 · 157.5° SSE` ticks continuously (aria-hidden); at 09 it turns `--gilt-text` |
| 2 | **Turn the sky** | Horizontal drag on the hero's right half (1 px = 2 min; claimed only when x-dominant after 8 px, so a tap never turns it); the slider `#sky-time` (native range, -168..168 h, arrows ±1 h, PageUp/Down ±24 h); ±1 h and Now buttons | Stars, figures, Milky Way, rings, Sun and Moon (with phase) and the Sun's day arc move together through one matrix update. While the hero holds, every turn by the visitor (never the 30 s tick or a change of place) shows one projected DM Mono label just above the horizon, `+3 H · 05:00 · SUN −12°`: the offset (or `NOW`), the local time at the observer and the Sun's altitude, from the caption's own values (`observer.localTime()`: the place's local mean time where the caption gives one, else the clock). During a drag it stands at the pointer's x, hanging toward the look point (into the open band, away from an open card); for the slider and the buttons it is centred over the look point where the sky beside the card is open (wide), with a centre tick down to the horizon in place of a side rule (`.is-centred`, review AD2-07), else it hangs left from just beside the card (medium). On the narrow bottom sheet, which shows the same values live just below it, the slider and the buttons show no label (review AD2-09); drags still do. Its side rule runs on to the horizon as a leader (6 px down from its foot; 8 px up from its spot below the horizon; round 3, reviews R3V-05, R3AD-04), as the centred label's tick does. It always stays inside the free band, the viewport less the sheet's side mats and 8 px (20 px from the viewport's sides on wide and medium; the 16 px page gutter on narrow; round 3, review R3AD-01) and less an open card (12 px from its left edge): when its side does not fit it hangs to the other, and when neither does (a drag ending mid-screen on a phone) it is centred on the pointer and slid along the horizon until it fits, with no side rule and a short tick at the pointer's x instead (`slide`, `maxX`). Ink, never gilt; under a calm rect or within 8 px of one (on a phone it would otherwise read as a third line of the sky note) it drops just below the horizon on an opaque slip, so the ruler's ticks and the cardinal's long tick do not show through it, and hides if that spot is calm too (`calmHide`, `calmAlt`, `calmPad`); the cardinal E yields to it. It holds while a drag is held, then 1.2 s after the last turn or the drag's release CSS fades it (0.36 s) and it is hidden at 0.4 s: two rendered frames, none while it holds; reduced motion: it simply hides at 1.2 s (`ui/sky-controls.js` `store.skyTurn`, `core/director.js`, `world/labels.js`) | Offset readout (`+3 h`), caption (date, time, place, Sun altitude, Moon phase and % lit), slider `aria-valuetext` = caption; announcements go to a separate polite live region only after user actions. The live time label is `aria-hidden` (the labels layer): the caption and the live region already speak |
| 3 | **Your own sky** | Default `guessObserver()`; "Use my location" (geolocation on click only, never stored or sent); Lat/Lon + Chart; "Studio sky" (only when `STUDIO` is set in config) | Re-charts the sky; the traverse side `s` flips if the latitude changes hemisphere (stations recomputed) | Caption names the place, "(approx.)" when guessed; frame coordinates update |
| 4 | **Bright-star tags** | Pointer within 14 px of a named star (pointermove, skipped over text and controls); on touch, a tap (a primary touch whose pointerup comes within 300 ms and 8 px of its pointerdown) on the hero's open sky within 26 px of a named star, which holds it as a hover would until the next tap (another star: that one; anywhere else: none), a scroll of more than 4 px, a turn of the sky (#2: the live time label takes the horizon), or 6 s. A drag or a vertical swipe is not a tap (it moves further, or ends in pointercancel) and shows nothing; a tap never starts the sky drag; nothing calls preventDefault on pointerdown or touchstart. Hover or focus a button in the panel's "Bright stars above you now" list (up to 8 named stars with altitude > 5 deg, brightest first) | A 1 px ink ring around the star. The pointer and a tap take only an open star: visible, not under the header, the hero copy, the sky note's text lines or the panel (nor, past the hero, under a calm rect), and with a spot for its tag; so neither rings a star under copy or draws a ring with no name, and a tap near such a star takes the next open one, or nothing | A DM Mono tag next to the star: `VEGA · MAG 0.0 · ALT 41° · AZ 302° NW` (beside it; or centred above or below it, or 8 px below the horizon for a low star whose sky is all copy, while the tick to the star stays within 42 px (two tag heights; round 2 let it reach 71 px across the horizon), slid inside the page gutter (16 px) where neither side has room, as on a phone, with a short tick at the star's x in place of its side rule; never under the header, the hero copy, the sky note's text, the panel or its chip, the horizon line or the cardinal letter, nor the cardinal's tick, except the below-horizon tag, whose slip is opaque there); when the star is out of view, the same text appears inside the panel |
| 5 | **Night falls** | Theme toggle (`aria-pressed`) | `uNight` tweens 1.2 s: dusk falls from the zenith down; ink stars fade and lit stars appear brightest first; the gilt point gains its light; the paper mixes day and night in sRGB (`paperMix`), as the CSS tokens do, so the sky tracks the HTML | `@property` colour tokens transition over the same 1.2 s with the same curve, started in the same frame: the paper tokens glide, the text tokens flip at the midpoint (review art-10) |
| 6 | **The ground gets charted** | Reading the manifesto | Dashed approximate contours close into solid ones, sweeping outward from the observer | None |
| 7 | **Out of register → one map** | Scroll through 02; symptom hover, focus or press | Two-plate misregistration, sector shear, or the stalled route; everything snaps into register as 03 begins | Active ledger row marked; `aria-pressed` reflects a pressed symptom |
| 8 | **Six bearings, one map** | Hover, focus or open a service row; point at its marker (#15) | The service's bearing inks in the gilt slot from the bezel to its marker; marker grows; label `CRM · 132.0°` | Row expanded; "See the route" deep-links into 04 with the tab selected |
| 9 | **Sign the waypoint** | Scroll through the leg cards; tabs; hover or focus a leg card, or point at its waypoint (#15) | The method route draws leg by leg; waypoints become active (the ring grows and its label is marked in ink) and then signed; the loop closes after Keep; tabs change the terrain, never the waypoints | Waypoint line of each leg card gains a tick; tab state and hash |
| 10 | **Survey rings** | Hover or focus a survey row, or point at its hill (#15); try mode sliders | Five hills with countable rings; focus inks one hill with its label, centred over its far ring, or hung right of it where that would print into a copy block (a calm rect; e.g. hills 0 and 1 beside the lede at 1024 × 768), hidden if that is calm too; sliders reshape them live | Bars and numbers (the accessible data); "Carry this reading into the form" |
| 11 | **The compass that points west** | Drag the rose (08); "Turn the rose" button; hover the footer wordmark | Damped spring back to true west with one small overshoot | None (button labelled) |
| 12 | **Your route west** | Valid form fields; confirmed submission | Legs ink toward the W horizon; Sheet 10 waypoint and label on success only | Status line; readout `SHEET 10` |
| 13 | **Resolve to the mark** | Scroll into the footer | Plan view, north up; the rose lands in the window beside the wordmark; bezel and contours fade | The SVG rose takes over the window |
| 14 | **Plain map** | Footer switch (or `?plain`) | The world is disposed with every GL object it made, three's own included (switching off and on again returns to the same live counts); nothing renders | `html.plain-map`, stored in `localStorage` (try/catch); the 2D fallback sky appears in the hero |
| 15 | **The figure answers back** | Pointer on a 03 service marker, an 04 waypoint or an 07 survey hill while that station holds (index = the station, w < 0.5): within 18 CSS px of its projected point (26 px for touch), a hill anywhere inside its outer ring; the point not under a calm or pine rect, the header or (narrow) the text panel, and the pointer not over text or a control (the test of #4). Mouse and pen hover; a click, or a tap (pointerup within 300 ms and 8 px of pointerdown), activates. On narrow the figures are tapped in their plates | Hover writes the store field the row itself writes on hover or focus (`hoverService`, `legFocus`, `survey.focus`), so that row's response plays: the bearing inks in the gilt slot with its label (#8), the waypoint lifts and its label is marked (#9), the hill inks with its label (#10). Nothing renders unless the hit changes | The row is marked `.is-pointed` (a class, never focus) and the cursor is a pointer. A click or tap opens the 03 row, or brings the 04 leg card (tab and hash unchanged) or the 07 survey row (its range in try mode) into view through `scrollTo` (Lenis, native, instant under reduced motion) when it is not wholly on screen, and focuses it. Nothing calls preventDefault on pointerdown or touchstart, so a swipe that starts on a target scrolls and the 08 rose drag works; an activating tap cancels only its touchend. No live region: the HTML row is the accessible equivalent (`ui/figure-pointer.js`) |

---

## 5. Responsive tiers, quality, performance, reduced motion, fallback

### 5.1 Layout modes

| Mode | Condition | Grid and copy | 3D |
|---|---|---|---|
| wide | width >= 1200 | 12 columns, max 1360 px, gutter 24 px, margins clamp(16px, 4vw, 56px); sky sections copy in columns 1-6 (manifesto 1-7), instrument sections in columns 1-5; sheet frame inset 12 px, with paper mats in all four margins, so the map ends at the neatline on every side as on a printed survey sheet (review art-09, round 2); the foot margin is 24 px, the bottom neatline its top edge, with the tick ruler and the coordinates and clock chips below it | Stations as in 3.2 |
| medium | 768 <= width < 1200, aspect >= 1 and height >= 500 (a landscape phone is narrow, review resp-02) | Copy in columns 1-7; logo grid 2 × 3; the header readout hangs below the header rule as a tab (to 107 px), and anchors and focus scrolling clear it (`--anchor-offset` 115 px) | fov + 4, `sx` pulled 25 % toward the centre (07 and 09 keep their wide `sx`), auto-fit |
| narrow | otherwise (phones, portrait tablets) | Single column, 16 px gutters, no horizontal scroll; sheet frame and foot mat hidden; header readout hidden; the full-width header clips its paper to the padding box, the bottom rule below it (a full-width opaque background made Chromium's compositor leave a header-high band at the canvas's foot undrawn) | "Figure between texts" (below) |

**Narrow: figure between texts.** Sections 01b, 02, 03, 04, 07, 08, 09 begin with a transparent `.plate` (52svh, `aria-hidden`), which is that section's scroll anchor. The camera reaches the station when the plate's top passes the reading line, so the figure is framed while the plate is on screen. Station overrides: `sx = 0.5`, `sy = 0.45`; fov 58 for sky stations and 54 for ground stations; ground stations' dist and height × 1.3, except 09: × 1.9 (the whole rose fits a phone's width) with `sy = clamp(0.21 + 128 / canvas height, 0.32, 0.42)`, which centres the rose in a plate whose top sits 128 px down (`(sy - 0.21)` of the canvas height where clamped; review resp-13). The `#contact` anchor lands its plate there (`scroll-margin-top: max(72px, clamp(11lvh, 128px, 21lvh))` instead of the 72 px anchor offset, which left the near rose tip about 30 px inside the opaque pine panel), so the tip stays clear of the panel and the horizon inside the plate both at the anchor landing and at the 0.2 vh hold. The section's kicker and heading sit at the bottom of the plate over a calm rect. The copy follows on an opaque text panel (`--paper` at 0.97), so long copy never sits over the sky; the camera turns while panels cover the canvas. The hero has no plate: H1 at the top over a strong calm rect (clamp(40px, 11vw, 48px), the two buttons on one row), then a band of open sky: station 01 narrow uses `sy = 0.58`, so the horizon falls at 0.813 of the canvas, the note sits in the flow just above it and the "Turn the sky" chip on the ground band below (review art-08, resp-03), and the sky controls collapse to a "Turn the sky" chip that opens the panel as a compact bottom sheet (caption, slider, ±1 h, Now; "Place and stars" folds into a nested section). While it is open the hero copy fades to 15 % and gives up its calm rect, the director lowers the horizon to just above the sheet, and the sheet closes on a scroll of 0.3 vh, a tap on the sky, or keyboard focus leaving it (review int-02, int-04, a11y-03). On wide, the open card moves the hero's look direction to the free band between the copy and the card. Sections 05 and 06 have no plate. The footer keeps its rose window (96 px).

### 5.2 Quality tiers (`core/quality.js`)

The tier is chosen before the renderer is created (antialias must be known) and refined after creation from `WEBGL_debug_renderer_info` when available.

| Tier | Selection | DPR cap | Pixel budget | Stars | Milky Way | MSAA | Constellation width |
|---|---|---|---|---|---|---|---|
| high | fine pointer, and the renderer string matches NVIDIA, AMD, Radeon or Apple M | 2.0 | 3.7 MP | mag <= 6.0 (5,080) | on | on | 1.0 CSS px |
| medium | default for fine pointers | 1.5 | 2.6 MP | mag <= 5.5 (3,018) | on | on | 1.0 |
| low | coarse pointer with min(screen w, h) < 820, or `deviceMemory <= 4`, or `hardwareConcurrency <= 4` | 1.5 (1.25 when `deviceMemory <= 4`) | 1.6 MP | mag <= 5.2 (2,195) | night haze only (no day stipple; review art-02) | off | 1.25 |

`dpr = min(devicePixelRatio, cap, sqrt(budget / (cssW · cssH)))`.

**Governor.** While frames render continuously, keep a rolling mean of the last 60 frame times. Above max(20 ms, 1.25 × the display's own tick interval, learned from ticks that rendered nothing, so a 30 Hz or 50 Hz rAF is not read as a slow GPU) for 2 s: lower the DPR by 0.25 (floor 1.0); once at the floor, drop one tier (star draw range; on low the Milky Way's day stipple turns off). It never steps back up within a session, so quality cannot oscillate. Override with `?quality=high|medium|low`.

### 5.3 Performance budget

- **Render on demand.** A dirty flag is set by scroll movement, resize, camera damping not yet converged (|Δ| > 1e-4), active tweens or springs, star-hover pointer moves, a change of the figure's pointer hit (4 #15; pointer moves within one hit render nothing), label changes (the live time label of 4 #2 renders two frames for its fade, which CSS plays), and the observer's 30-second tick (only that one frame). An idle page issues zero draws. The frame ticker keeps running; when idle, its callback does no work beyond the dirty check. Everything pauses on `document.hidden`.
- **Draw calls.** 7 typical, cap 10.
- **Geometry.** Under 6,000 triangles plus at most 5,080 points. Ground disc 128 segments, instrument disc 128, constellations 1,090 quads at most.
- **GPU memory.** Under 8 MB beyond the framebuffer: at most 7 height fields × 512 KB (typically 2-3 resident), Milky Way 10 KB, no render targets.
- **Fill.** The sky backdrop is the only full-screen shader: analytic lines with uniform-branch early-outs plus one texture fetch. The ground covers the lower part with 2-4 fetches. The instrument disc evaluates the kite SDFs only for r < 4. Target: GPU ≤ 4 ms at 1440 × 900 with DPR 1.5 on Intel Iris Xe; 60 fps on a 2023 mid-range phone on the low tier.
- **Per frame (CPU, when dirty), under 1.5 ms on a mid laptop.** `lenis.raf`; scroll sample (a linear search over 11 cached anchors, rects from the cache minus scroll); director (FrameState and springs); camera params and damping; at most 40 uniform writes; label projection (at most 10 visible; transforms written only when moved more than 0.25 px); one `renderer.render`. No allocation in the loop (pooled vectors), no layout reads, and no shader compilation after boot (every state is a uniform, never a define; `renderer.compileAsync(scene, camera)` runs before the first frame).
- **Observer work.** Astronomy runs only when time or place changes, plus once every 30 s.
- **Loading.**
  1. An inline head script sets the theme, the plain-map flag, `js`, and probes for WebGL2 with `failIfMajorPerformanceCaveat` (and releases the probe context).
  2. CSS and fonts load (`display=swap`, preconnect). The H1 is the LCP.
  3. `main.js` initialises the UI.
  4. After `load` plus `requestIdleCallback` (timeout 1,200 ms), `import('./world/index.js')` loads three and the star data.
  5. Then `compileAsync`, the first render, and the canvas fading in over 400 ms above a CSS poster (paper with the hero's horizon line at 78 %).
- **Bundle (gzip).** three tree-shaken about 140 KB, lenis 5 KB (no gsap: the ticker is `core/ticker.js`), app about 35 KB, sky-data about 45 KB (in the lazy world chunk; the fallback imports it lazily too).

### 5.4 Reduced motion (`prefers-reduced-motion: reduce`, followed live via `matchMedia`)

- No Lenis (native scroll). No intro. No camera flights: the station switches when the reading line crosses an anchor, with the 250 ms sheet-turn dip.
- No marquee motion (static wrapped list). No draw-on animations: bearings, routes and the meridian appear fully drawn when their state turns on. No spring overshoot: the rose settles critically damped.
- Theme: a 200 ms crossfade of tokens and `uNight`, with `uNightSpread = 0` and all stars at once.
- Tabs, sliders and symptoms: instant, or a 200 ms crossfade at most.
- The user-driven controls (time, rose, sliders, form legs) still work, without inertia.
- Every station is still a composed, finished frame: nine plates of an atlas.

### 5.5 No WebGL, Plain map, JS off

- **`html.no-webgl`** (no WebGL2, a major performance caveat, or two context losses) and **`html.plain-map`** (the switch) share one fallback:
  - The canvas is hidden; body `--paper`; every section gets a CSS sheet treatment (1 px neatline in `--rule`, survey ticks from `repeating-linear-gradient`, corner coordinates).
  - The hero shows `ui/fallback-sky.js`: a 2D-canvas planisphere 480 px across (88vw narrow), stereographic from the zenith, north up, east on the left (the sky-chart convention). It draws the horizon circle, altitude circles at 30 and 60, the ecliptic with month ticks, the equator dashed, stars to magnitude 5.0 as ink dots by magnitude (ivory with halos at night), constellation figures, the Sun and Moon with phase. Colours come from the CSS tokens and are redrawn on theme change. The same observer and the same controls drive it.
  - 07 shows an inline SVG of the five ring sets, drawn by `ui/survey.js` from the current scores.
  - 08 and the footer window show the SVG rose. The footer's band 2 gets an opaque #0E2B23 background.
  - The pine panels (06, 09) are opaque #143D31 with no edge shadows, one field (also under `html.world-lost`): the shadows carry the translucent pine's colour over local night, one to three levels off the opaque pine, and framed 09 as a lighter rectangle and banded 06 (round 3).
  - The header readout still ticks (pure maths from scroll).
- **JS off (`html.no-js`).** All six tabpanels are shown, stacked; `<details>` rows work natively; the marquee is a static list; the sky controls are hidden and a static rose figure shows in the hero; the form posts natively.

---

## 6. Accessibility rules

1. All copy is real HTML in `index.html`: `<header>`, `<nav aria-label="Primary">`, `<main id="main">`, one `<h1>`, an `<h2>` per sheet, `<h3>`/`<h4>` below. `lang="en"`. A "Skip to content" link first in the tab order.
2. The canvas, the labels layer, the readout, the sheet frame, the marquee track, the drag surfaces (`.sky-drag`, `#rose-handle`) and the plates are `aria-hidden="true"`. Nothing essential is conveyed only in 3D.
3. Every 3D reaction to hover also fires on focus. Every drag has a keyboard or button equivalent: the time slider and ±1 h / Now, the star list buttons, "Turn the rose", the range inputs in 07.
4. Native controls first: `<details>/<summary>` (03), `<input type="range">` (sky time, 07 scores), `<button aria-pressed>` (theme, symptoms, marquee pause, try mode, Plain map), the ARIA tabs pattern with roving tabindex (04).
5. Focus visible everywhere: a 2 px outline in `--focus` with 3 px offset (gilt-deep on ivory 5.4:1, gilt on pine 5.0:1). Never removed. Exceptions keep it clear of their neighbours: the footer wordmark and the 04 route panels draw it 8 px out; the 04 bearing links, whose 44 px box runs past their line, draw it just inside the box (round 3, review R3AD-07: at 3 px out it sat on the text below). The browser's own tap flash is off (`-webkit-tap-highlight-color: transparent`; Chrome on Android's blue is off the palette, review R3AD-08): controls answer a tap with their own states.
6. Contrast: body and labels meet AA in both themes (token table in 1.2). Sage is never used for text. Gilt is never used for text on ivory. Text over the sky is always inside a calm rect (lines: grid, rings, Milky Way, figures, contours and the bezel at ≤ 8 % of their strength, i.e. × (1 - min(1.15 · calm, 1)), and 0 under `prefers-contrast: more`; stars, Sun and Moon at ≤ 15 %); long copy is always on opaque cards or panels. (Review art-03: the 20 % first drafted for lines read at about 23 % of the full swing on the night sky, because the shaders mix in linear light, so a ruled line crossed the hero H1 visibly.)
7. `prefers-contrast: more`: `uCalmStrength = 0.95`, panels and cards fully opaque, sky ink at 50 % globally.
8. Live regions: the form status (`role="status"`); `#sky-announce` (visually hidden, `aria-live="polite"`) receives the caption only after user actions, never on the 30-second refresh.
9. Moving content: the marquee has a pause button (WCAG 2.2.2) and pauses on hover and focus; nothing else moves on its own after the 1.6 s intro, which any input skips.
10. Touch targets at least 44 × 44 px. Drag surfaces use `touch-action: pan-y` and never block vertical scrolling.
11. Scrolling: never pinned or snapped. Anchors and focus scrolling go through Lenis (`anchors: { offset: -88 }`), and Lenis is off for touch and reduced motion. `scroll-margin-top: 88px` on all targets (`--anchor-offset`; 72 px narrow; 115 px medium, where the readout tab hangs to 107 px), focusable elements 8 px more; they also take `scroll-margin-bottom: 32px` on wide and medium, so a control tabbed to at the foot of the window scrolls clear of the foot mat, focus ring included (0 on narrow). The two rings drawn 8 px out (the footer wordmark, the 04 route panels) take 5 px more at both ends (`base.css`; round 3, review R3V-04). Chrome scrolls a focused textarea only until its caret shows, so after a Tab onto a form control `ui/contact.js` scrolls it into view the nearest way when it is not wholly inside those margins (round 3). Find-in-page and the browser back button work, because the tab hash uses `replaceState` and "See the route" uses real `href`s.
12. Images: client logos have `alt` set to the client's name; decorative SVGs are `aria-hidden`; the inline rose in the name note has `role="img" aria-label="The Anduril compass rose, its west point in gilt"`.
13. Forms: visible labels, `required`, `autocomplete` (name, organization, email), `aria-describedby` for errors and hints, errors in text and not colour alone. The 3D route legs are decorative mirrors of native validation.
14. Location: geolocation is requested only on click; coordinates stay in the page, are rounded to 0.01 deg for display, and are never stored or sent.

---

## 7. Module architecture

### 7.1 File tree (one responsibility per file; line estimates include GLSL)

```
site/
├─ index.html                 ALL copy, semantic, the DOM contract (7.7). Written by one person.        ~950
├─ privacy.html               Stub privacy page (location never leaves the browser; form handling).       ~60
├─ dev.html                   Dev-only module harness page (not in the build input).                       ~20
├─ vite.config.js             (exists) add build.rollupOptions.input = { main: index.html, privacy: privacy.html }
├─ public/                    (exists) + rose-mark-pine.svg (ivory points, gilt W, no background)
├─ tools/
│  ├─ shoot.mjs               (exists) screenshot one page state
│  ├─ shoot-all.mjs           station × theme × layout × reduced-motion matrix into site/qa/             ~90
│  └─ check-pixels.mjs        byte-exact palette checks on harness renders                                ~80
└─ src/
   ├─ main.js                 boot order, feature flags, ticker loop, lazy world import                    ~150
   ├─ config.js               STUDIO (null), FORM_ENDPOINT ('/'), EMAIL, STORAGE keys                       ~25
   ├─ astro/
   │  ├─ astro.js             (exists) use as is
   │  ├─ catalog.js           (exists) use as is
   │  └─ observer.js          observer + time offset; derived SkyState; change events; 30 s tick          ~190
   ├─ data/
   │  ├─ sky-data.js          (exists) generated; do not edit
   │  └─ star-names.js        55 named stars (Appendix B) + matcher                                        ~80
   ├─ core/                   (no three.js imports)
   │  ├─ state.js             tiny store: get/set/subscribe                                                ~70
   │  ├─ tween.js             tween(), spring(), easings (no animation library)                           ~100
   │  ├─ ticker.js            the rAF frame loop: add/remove/sleep/wake, gsap.ticker's clock               ~110
   │  ├─ scroll.js            Lenis, anchor cache, reading line, calm/pine/window rects, leg rects         ~220
   │  ├─ camera-rig.js        stations, interpolation, damping, auto-fit, footer solve, readout text       ~220
   │  ├─ director.js          store + scroll sample → FrameState; springs; gilt slot                       ~280
   │  └─ quality.js           tier detection, pixel budget, governor                                       ~110
   ├─ world/
   │  ├─ index.js             createWorld(): renderer, ctx, modules, uniforms from FrameState, render      ~200
   │  ├─ three.js             re-exports only the three classes used (tree-shaking boundary)               ~20
   │  ├─ layout.js            LAYOUT constants + STATIONS + sheetBearing()                                 ~120
   │  ├─ palette.js           brand hexes → linear THREE.Color + uniform vec3s                             ~50
   │  ├─ uniforms.js          shared Uniform objects (2.4)                                                 ~60
   │  ├─ glsl/common.js       shared GLSL chunk (2.5)                                                      ~120
   │  ├─ rings.js             GLSL: horizon, ticks, alt ticks, equator, ecliptic+months, day arc, meridian ~170
   │  ├─ milkyway.js          DataTexture from the catalogue grid + GLSL sampler                           ~60
   │  ├─ sky.js               fullscreen backdrop composing paper + Milky Way + rings + misreg             ~170
   │  ├─ ink-lines.js         instanced screen-space ribbons at infinity                                   ~130
   │  ├─ stars.js             star Points                                                                  ~170
   │  ├─ constellations.js    figures via ink-lines                                                        ~70
   │  ├─ sun-moon.js          Sun and Moon glyphs                                                          ~150
   │  ├─ terrain.js           simplex noise, 7 height-field recipes, half-float bake + cache               ~200
   │  ├─ ground.js            ground disc shader                                                           ~320
   │  ├─ instrument.js        rose SDF + bezel + waypoints + method route                                  ~260
   │  ├─ markers.js           SDF legend symbols and waypoints                                             ~150
   │  └─ labels.js            projected HTML label pool                                                    ~120
   ├─ ui/
   │  ├─ theme.js             toggle, tokens, storage, uNight tween start                                  ~90
   │  ├─ header.js            readout, menu overlay, frame coordinates and clock                           ~130
   │  ├─ sky-controls.js      panel: slider, ±1 h, Now, Lat/Lon, locate, studio, caption, star list        ~240
   │  ├─ star-tags.js         pointer → nearest named star; tag element                                    ~110
   │  ├─ figure-pointer.js    pointer on the 03 / 04 / 07 figure → its HTML row (4 #15)                    ~220
   │  ├─ marquee.js           pause, hover/focus pause, reduced-motion static                              ~50
   │  ├─ symptoms.js          02 ledger hover/focus/press → store.symptom                                  ~50
   │  ├─ routes.js            03 rows hover/focus/open → store; See the route                              ~90
   │  ├─ method.js            04 tabs (ARIA), hash, Start this route → form preset                         ~150
   │  ├─ survey.js            07 row focus, try mode, sliders, carry into form, fallback SVG               ~170
   │  ├─ rose-drag.js         08 handle, pointer capture, Turn the rose, footer wordmark impulse           ~110
   │  ├─ contact.js           validation legs, fetch submit, success/error, ?sent=1                        ~170
   │  ├─ plain-map.js         footer switch; dispose and restore the world                                 ~40
   │  └─ fallback-sky.js      2D planisphere for no-WebGL and Plain map                                    ~200
   ├─ dev/
   │  └─ harness.js           mounts chosen world modules at a fixed station, time, theme, FrameState      ~140
   └─ styles/
      ├─ tokens.css           @property registrations, palette, theme tokens, type scale
      ├─ base.css             reset, body, typography, focus, skip link, grain, sr-only
      ├─ layout.css           grid, header, sheet frame, sections, plates, panels, z-index stack
      ├─ components.css       buttons, kicker, ledger, rows, tabs, leg cards, cards, numbers, logo grid,
      │                       survey card, form, marquee, sky panel, labels, tags, readout
      └─ fallback.css         .no-webgl / .plain-map / .no-js / .world-lost
```

Total hand-written JS including GLSL is about 5,000 lines.

Z-index stack: `.world-poster` 0, `#world` canvas 1, `#world-labels` 2, drag surfaces 3, `main` 4, the paper mats (`body::before`: the band above the header and frame, the 12 px side margins, and the 24 px foot margin below the bottom neatline that holds the frame's bottom ticks and chips, which copy scrolls under as it does under the header; review art-09) 19, `.sheet-frame` 20, `.site-header` 30 (opaque `--paper`, no backdrop blur), menu overlay 40, grain 50 (`pointer-events: none`).

### 7.2 Shared layout constants (`world/layout.js`)

```js
export const LAYOUT = {
  EYE_HEIGHT: 1.7,
  GROUND_RADIUS: 600, GROUND_SEGMENTS: 128,
  TERRAIN_SIZE: 256, TERRAIN_RES: 256,          // field covers x,z ∈ [-128,128], mirrored beyond
  CONTOUR_INTERVAL: 0.5, INDEX_EVERY: 5,
  CALM_PLATE: [6.0, 7.5],                        // contours fade in between these radii
  CONTOUR_FADE: [150, 380],
  CHART_R_MAX: 400,
  ROSE_SCALE: 0.08,                              // world units per SVG unit; SVG box 100 → 8 units
  ROSE_TIP: { W: 3.92, NES: 3.04, INTER: 1.92 },
  INSTRUMENT_RADIUS: 5.6, INSTRUMENT_Y: 0.005,
  BEZEL_HAIRLINES: [4.46, 5.34],
  BEZEL_TICKS: [[5, 0.12], [15, 0.20], [45, 0.28], [90, 0.36]], // [step deg, length]
  WAYPOINT_R: 4.72, WAYPOINT_SIZE: 0.15, WAYPOINT_ACTIVE_SIZE: 0.19,
  METHOD_STUB: [3.2, 4.72],                      // leg 1 radial at az 090
  WAYPOINT_LABEL_R: 6.3, BEZEL_LABEL_R: 6.0,
  BEARING_START: 5.6, BEARING_END: 70, SERVICE_STEP_DEG: 6,
  STALL: { r0: 5.6, r1: 24 },
  HILLS: { r: 13, stepDeg: 12, sigma: 0.75, interval: 10, index: 50 },
  CONTACT: { r0: 3.92, waypoints: [8, 14, 22, 34, 52], end: 90 },
  SUN_MOON_DEG: 2.0, SUN_MOON_PX: [18, 40],
  STAR_GAP_DEG: 0.6,
  NEAR: 0.1, FAR: 1000,
  SHEET_STEP: 22.5,
  WINDOW_BOX_UNITS: 8,                           // footer solve
};
export const sheetBearing = (k, s) => 90 + s * 22.5 * (k - 1);   // k = 1..9
export const STATIONS = [ /* the table in 3.2, as { key, azN, pitch, dist, height, fov, sx, sy, ground } */ ];
```

### 7.3 Contexts and contracts

```js
// world/index.js
export async function createWorld({ canvas, labelsEl, store, observer, quality })
  → Promise<{
      ctx,
      frame(f /* FrameState */),     // write uniforms, update modules, camera, labels; render if dirty
      resize(view /* {w,h,dpr} */),
      setQuality(tierConfig),
      projectRose() → { x, y, r },  // CSS px, for #rose-handle and the footer handoff check
      projectNamedStars() → [{ index, name, x, y, visible }],
      dispose(),
    }>

// ctx: built once by createWorld and passed to every module factory
ctx = {
  THREE,                 // from world/three.js
  renderer, scene, camera,
  eqGroup,               // Group, matrixAutoUpdate=false, matrix = equatorialToHorizon(lat, lst)
  clock: { t: 0, dt: 0 },// seconds
  tier, q,               // 'high'|'medium'|'low' and its config { dprCap, budget, magLimit, milkyWay, lineWidth }
  palette,               // world/palette.js
  u,                     // world/uniforms.js
  sky,                   // live SkyState (7.5); same object observer.get() returns
  cat,                   // catalog()
  names,                 // [{ name, index }] matched named stars
  layout: LAYOUT, sheetBearing,
  s,                     // +1 / -1
  view: { w, h, dpr },
  invalidate(),          // mark dirty
};

// Every 3D module exports one factory with this shape:
export function createStars(ctx) {
  return {
    object3d,             // THREE.Object3D; world/index.js adds it to `parent`
    parent: 'eq',         // 'eq' → ctx.eqGroup, 'scene' → ctx.scene
    update(t, dt, f),     // read FrameState f; write only this module's uniforms
    setTheme(n),          // n = 0 day .. 1 night. Most modules: no-op (they read u.uNight)
    setQuality(q),        // optional: e.g. stars set the draw range, sky toggles the Milky Way
    dispose(),
  };
}
```

| Module | Factory | parent | Reads from FrameState | Owns uniforms |
|---|---|---|---|---|
| sky.js | `createSky(ctx)` | scene | `meridian`, `misreg`, `shear`, camera | `uProjInv, uCamWorld, uHorToEq, uEqToGal, uObl, uMonthLon, uSunDec, uSide, uMeridian, uMisregDir, uMilky, uMilkyOn, uMilkyStipple` |
| stars.js | `createStars(ctx)` | eq | `starHover` | `uMagLimit, uHover` |
| constellations.js | `createConstellations(ctx)` | eq | `misreg` | `uWidth, uGap` (instanceCount) |
| sun-moon.js | `createSunMoon(ctx)` | scene | camera | `uMoonX, uMoonY, uMoonZ, uSunView` (+ positions on observer change) |
| ground.js | `createGround(ctx)` | scene | `charted, terrain, bearings, stall, contact, survey` | `uHA, uHB, uMorph, uBaseMix, uChartR, uBear*, uRoute*, uHills, uHillMix, uHillFocus` |
| instrument.js | `createInstrument(ctx)` | scene | `method, rose, footer` | `uKite, uRoseAngle, uBezelAlpha, uWp*, uMethod` |
| markers.js | `createMarkers(ctx)` | scene | `stall, bearings, contact` | `uGroupAlpha, uServiceActive, uContactLegs, uContactDone, uFinalSymbol` |
| labels.js | `createLabels(ctx, el)` → `{ set(id, spec), hide(id), update(), dispose() }` | n/a | `labels` | n/a |

The other modules: `terrain.js` exports `getField(id) → DataTexture` (cached) and `fieldIds`; `milkyway.js` exports `createMilkyWayTexture(cat)` and `MILKY_GLSL`; `rings.js` exports `RINGS_GLSL`; `ink-lines.js` exports `createInkLines(opts)`.

### 7.4 Core contracts

```js
// core/state.js
createStore(initial) → { get(), set(patch), subscribe(fn) → unsubscribe }
// fields: theme 'light'|'dark', night 0..1 (tweened), reducedMotion, contrastMore, layout,
// introDone, symptom 0..3, hoverService -1..5, openService -1..5, route 0..5,
// survey { mode 'example'|'own', scores[5], focus -1..4 },
// rose { dragging, angle, velocity }, contact { valid[5], done, symbol }, starFocus -1|index, plainMap

// core/scroll.js
createScroll({ store }) → { raf(ms), sample() → ScrollSample, remeasure(), scrollTo(target), destroy() }
ScrollSample = { scroll, vw, vh, reading, index, w, p, anchors: number[],
                 calm: Rect[≤4], pine: Rect[≤2], plates: Rect[11], window: Rect|null, copyRight: number, legs: Rect[5] }
// Rect = { x0, y0, x1, y1 } in viewport CSS px. calm = the ≤4 [data-calm] rects with the largest visible area.
// plates = each station's narrow .plate (empty rects outside narrow), for the 08 rose handle's clip.

// core/camera-rig.js
createRig() → { setMode('wide'|'medium'|'narrow'), setSide(s), fit(view, copyRight, projectFn),
                sample(index, w, sample) → CamParams, damp(params, dt) → CamParams, readout(params, sheet) → string }
CamParams = { az, pitch, dist, height, fov, sx, sy }   // degrees for angles

// core/director.js
createDirector({ store, rig }) → { frame(t, dt, sample) → FrameState }
```

### 7.5 SkyState (`astro/observer.js`)

```js
createObserver({ studio }) → { get() → SkyState, setOffsetHours(h), stepHours(dh), now(),
                               setPlace(latDeg, lonDeg, source, place?), locate() → Promise, onChange(fn) }
SkyState = {
  latDeg, lonDeg, place, guessed, source: 'timezone'|'geolocation'|'manual'|'studio',
  offsetHours, date, jd, lstRad, s,
  eqToHor: number[9],                      // row-major, from equatorialToHorizon
  obliquity, monthLon: Float32Array(12),
  sun:  { ra, dec, lambda, alt, az, dir: [x, y, z] },          // dir in the world (horizon) frame
  moon: { ra, dec, alt, az, dir, illuminated, waxing, phaseName },
  version,                                 // increments on every change
};
```
Phase names: illuminated < 0.03 new; < 0.47 waxing/waning crescent; 0.47-0.53 first/last quarter; < 0.97 waxing/waning gibbous; otherwise full. Caption format: `Tue 1 Dec 2026, 21:14 · Bogotá (approx.) · 4.7° N, 74.1° W · Sun 46° below the horizon · Moon waning crescent, 41 % lit`.

### 7.6 FrameState (built by the director each frame; plain object, reused)

```js
{
  t, dt, layout, reducedMotion,
  index, w, p,                              // scroll mapping
  cam: CamParams,                           // damped
  sheet: '01'..'10', readout: 'SHEET 04 · 157.5° SSE',
  night,                                    // 0..1
  intro,                                    // 0..1
  calm: Rect[], pine: Rect[], plates: Rect[],  // plates: the scroll sample's, for the 08 rose handle
  charted,                                  // uChartR in world units, 0..400
  misreg, shear, stall,                     // 0..1 (springs)
  terrain: { a: 'base', b: 'crm', mix: 0..1 },
  bearings: { alpha, active, draw: Float32Array(6) },
  method: { alpha, active, signed: Float32Array(5), progress, loop },
  meridian,                                 // 0..1
  survey: { mix, scores: Float32Array(5), focus },
  rose: { angle },                          // radians, 0 = west point due west
  contact: { alpha, legs /*0..5 float*/, done /*0..1*/, symbol },
  footer,                                   // 0..1
  gilt: { sun, bearing, route, method },    // at most one non-zero
  starHover,                                // catalogue index or -1
  labels: [{ id, text, world | dir, offset, visible }],
}
```

Gilt slot rule: index 3 with an active bearing → bearing; index 4 → method; index 9 → route (when legs > 0 or done); otherwise → sun. Crossfade 300 ms.

### 7.7 DOM contract (`index.html`)

- `<html lang="en" class="no-js">`. An inline head script replaces `no-js` with `js`; sets `data-theme` from `localStorage['anduril-theme']` (accepts `light`/`dark` and the aliases `day`/`night` that `tools/shoot.mjs` writes; otherwise `prefers-color-scheme`); sets `plain-map` from `localStorage['anduril-plain-map']` or `?plain`; adds `no-webgl` when the WebGL2 probe fails. Every storage access is wrapped in try/catch.
- Fixed layers: `<div class="world-poster" aria-hidden="true">`, `<canvas id="world" aria-hidden="true">`, `<div id="world-labels" class="world-labels" aria-hidden="true">`, `<div class="sheet-frame" aria-hidden="true">` with `#frame-coords` and `#frame-clock`.
- Header: `.site-header` with the brand link (inline rose + "Anduril", `href="#top"`), `<nav aria-label="Primary">` (Services `#services`, The method `#method`, Field notes `#field-notes`, Clients `#clients`, About `#about`, Contact `#contact`), `<p id="readout" class="readout" aria-hidden="true">`, `<button id="theme-toggle" aria-pressed="false" aria-label="Night sky">`, `<a class="btn btn-solid" href="#contact">Book a survey</a>`, and `<button id="menu-toggle" aria-expanded="false" aria-controls="site-menu">Menu</button>` (narrow only). `<nav id="site-menu" aria-label="Sheets" hidden>` lists 01 The sky (`#top`) through 09 Coordinates.
- An SVG sprite (hidden) with `#s-dot`, `#s-ring`, `#s-square`, `#s-x`, `#s-tri`, `#s-target`, `#rose` (the existing paths from the preview).
- Sections (in this order; `data-station`, `data-sheet`; `data-calm` on copy blocks; `data-copy` on the copy column used by auto-fit; `data-pine` on pine panels; `.plate` elements are hidden except in narrow mode):
  - `#top` (0, 01): `.hero-copy[data-calm]`, `.sky-note[data-calm]`, `details#sky-panel` containing `input#sky-time[type=range]`, `#sky-back`, `#sky-fwd`, `#sky-now`, `output#sky-offset`, `form#sky-place` (`#sky-lat`, `#sky-lon`, Chart), `#sky-locate`, `#sky-studio[hidden]`, `p#sky-caption`, `ul#sky-stars`; `#sky-announce.sr-only[aria-live=polite]`; `.sky-drag[aria-hidden]`; `canvas#sky-fallback[aria-hidden]`; `img.hero-figure` (no-JS rose).
  - `.legend-strip` (no station), `#manifesto` (1, 01), `#terrain` (2, 02, buttons `[data-symptom]`), `#services` (3, 03, `details.route-row[data-service]`), `#method` (4, 04, `#route-tabs`, tabs `#tab-<id>`, panels `#route-<id>`, legs `.leg[data-leg="0..4"]`, `[data-start-route]`), `#field-notes` (5, 05), `#clients` (6, 06, `[data-pine]`), `#survey` (7, 07, `#survey-card`, `.survey-row[data-dim="0..4"]`, `#survey-try`, `#survey-reset`, `#survey-carry`), `#about` (8, 08, `#rose-turn`, `#rose-handle[aria-hidden]`), `#contact` (9, 09, `.contact-panel[data-pine]`, `form#survey-form` with `#f-name`, `#f-company`, `#f-email`, `#f-focus`, `#f-message`, honeypot `website`, `#form-status[role=status]`), `<footer id="colophon">` (10, `[data-pine]`, `#rose-window` with the inline mark SVG, `.wordmark`, `#plain-map`).

### 7.8 Main loop (`main.js`)

```js
import { ticker } from './core/ticker.js';   // gsap.ticker's API and clock (lagSmoothing(0)), no GSAP
ticker.add((time, deltaMs) => {
  const dt = Math.min(deltaMs / 1000, 0.1);
  scroll.raf(time * 1000);
  const sample = scroll.sample();
  const f = director.frame(time, dt, sample);
  header.frame(f);                 // readout, sheet number (works without WebGL)
  world?.frame(f);                 // uniforms, modules, camera, labels, render if dirty
});
```

---

## 8. Build order and acceptance checks

Every check runs through `dev.html?modules=…&station=…&theme=day|night&time=ISO&lat=&lon=&quality=&f.<field>=<value>` (FrameState overrides) and `tools/shoot.mjs` at 1440 × 900, DPR 1, unless stated otherwise. Reference sky A: `time=2026-12-02T02:00:00Z&lat=4.711&lon=-74.0721` (Bogotá, 21:00 local, LST 1.79 h). Values from `astro.js`: Betelgeuse alt 28.4° az 84.1°; Rigel 36.8° / 103.9°; Sirius 13.5° / 108.4°; Aldebaran 47.1° / 70.7°; Capella 28.8° / 38.9°; Canopus 8.6° / 145.1°; Sun alt -46.4°; Moon alt -52.6° (41 % lit, waning). Reference sky B: `time=2026-12-02T12:00:00Z`, same place: Sun alt 15.3° az 114.3°; Moon alt 84.1° az 203.8°, 37 % lit, waning. A dev flag `debugStar=<name>` draws a red crosshair at the CPU-projected position (`altAz` + the camera) as a check for the GPU.

### Phase 0: the page without 3D (days 1-3)

1. **index.html + styles.** Check: with `?plain`, every section reads as a finished sheet in both themes at 1440, 1024 and 390 px wide; no horizontal scroll at 390; axe-core reports 0 violations; the tab order runs through all controls with visible focus.
2. **ui/theme.js, header.js, marquee.js, routes.js, method.js, symptoms.js, survey.js (SVG figure), contact.js, plain-map.js.** Check: tabs pass the ARIA tabs keyboard pattern; `#route-crm` in the URL opens the CRM tab; the form shows success only on a mocked 200 and an error on a 500; Plain map persists across reloads.
3. **astro/observer.js + ui/sky-controls.js + ui/fallback-sky.js.** Check: with sky A, the planisphere shows Orion low in the east (left side) with Betelgeuse at 28° altitude; ±1 h moves it by 15°; the caption matches 7.5's format; the slider announces only after user actions.
4. **core/scroll.js + core/camera-rig.js + director (readout only).** Check: scrolling the plain page ticks the readout from `SHEET 01 · 090.0° E` to `SHEET 09 · 270.0° W`; holds and turns follow 3.1 (log `index, w` against anchors); in the south (`lat=-33.87`) the readout passes `000.0° N` at Sheet 05.

### Phase 1: the sky (days 4-8)

5. **world/index.js, three.js, palette.js, uniforms.js, glsl/common.js, core/quality.js.** Check: a swatch harness renders twelve squares that `check-pixels.mjs` reads back as the exact brand hexes (±1); the tier and DPR are logged; `?quality=low` sets DPR ≤ 1.5.
6. **sky.js + rings.js.** Check (sky A, station 01, day): the zenith area pixel is #F4EFE4; the horizon at y = 0.777 ± 0.003 with E (the heaviest tick, 20 px) at x = 0.70; ticks hang below the line; the equator rises from the E point at 85.3° to the horizon; the ecliptic shows month ticks; no seam line anywhere (look at az 0/360 by setting station `az=0`). Night: zenith #0E2B23, horizon band #123529. With `f.calm=[[40,100,700,600]]` the lines inside drop to ≤ 20 %. With `f.misreg=1` a sage copy of every line sits 4 px right and 2 px down. With `f.shear=1` the ticks break at 30° sector seams.
7. **milkyway.js.** Check: with sky A at station 01 the stipple band rises from the ESE horizon (Monoceros and Auriga side); at `station=custom&az=180&pitch=60&time=2026-08-01T04:00:00Z` the brightest part sits in Sagittarius; night shows a soft haze, no dots.
8. **stars.js.** Check (sky A, station 01): the GPU stars sit inside the `debugStar` crosshairs for Betelgeuse and Sirius; 5,080 / 3,018 / 2,195 stars by tier (`drawRange`); day ink discs with rings on the eight brightest; night ivory cores with halos; toggling the theme in the harness shows the brightest stars appearing first.
9. **ink-lines.js + constellations.js.** Check: Orion's figure with visible gaps at each star; 1 CSS px at DPR 1 and 2; with `f.intro=0.7` some figures are partly drawn; misregistration doubles them in sage.
10. **sun-moon.js.** Check (sky B, station 01): the Sun at alt 15.3° az 114.3°, drawn gilt-deep with rays (gilt slot = sun); with `station=custom&az=204&pitch=70` the Moon shows a 37 % lit waning crescent whose bright limb faces the Sun's direction.
11. **world/labels.js + ui/star-tags.js.** Check: hovering Sirius shows `SIRIUS · MAG −1.5 · ALT 14° · AZ 108° ESE`; focusing the Sirius button in the panel shows the same; labels never sit above opaque cards.

### Phase 2: ground, instrument, choreography (days 9-15)

12. **terrain.js + ground.js.** Check: station 01b shows dashed contours with `f.charted=0` and solid ones with `f.charted=400`, the boundary sweeping outward at intermediate values; contours vanish inside r < 6 and fade toward the horizon without moiré; index lines every 5th; `f.terrain.b=<id>&f.terrain.mix=1` at station 04 shows each of the six characters.
13. **instrument.js.** Check: at station F (plan view) the rose matches `public/rose-on-ivory.svg` rendered in the same box (IoU > 0.98 by pixel diff); the bezel ticks every 5° with heavier cardinals; at station 04 the waypoints read E-SE-S-SW-W from left to right with `f.method.signed=[1,1,0,0,0]`; at night the gilt point carries a soft light; `f.rose.angle=1` rotates only the rose.
14. **markers.js.** Check: at station 03 the six symbols match the HTML legend symbols at 14 px and sit just below the horizon in row order, left to right, in both hemispheres; at station 09 five rings recede toward the W horizon.
15. **core/director.js (full).** Check, scrolling the full page in the browser:
    - each section shows exactly the gesture in section 3;
    - 02 snaps into register as 03 begins;
    - the 03 hover inks one bearing in gilt while the Sun turns to ink;
    - the 04 waypoints sign as the leg cards pass and the loop draws after Keep;
    - a 04 tab change morphs the terrain only;
    - the 07 rings count 4, 3, 6, 5, 2;
    - the 08 rose springs back to west;
    - the 09 legs ink with valid fields, and Sheet 10 appears only after a mocked 2xx;
    - the footer lands the rose in the window within 1 px and hands off to the SVG.
    The gilt audit (a dev overlay counting gilt pixels by region) never finds more than two gilt elements in any frame.
16. **ui/rose-drag.js.** Check: horizontal drags rotate the rose; vertical swipes still scroll on touch; "Turn the rose" works from the keyboard.

### Phase 3: hardening (days 16-20)

17. **Responsive and auto-fit.** Check: a dev overlay outlines the calm rects and the projected instrument bounds; across 1440 × 900, 1920 × 1080, 1280 × 800, 1024 × 768 and 390 × 844 no bound intersects a calm rect; narrow plates frame each station.
18. **Reduced motion and contrast.** Check `--reduced`: no intro, no flights (station jumps with a 250 ms dip), static marquee, instant states, 200 ms theme crossfade; `prefers-contrast: more` gives opaque panels and stronger calm.
19. **Performance.** Check: Chrome performance trace on an Iris Xe laptop at 1440 × 900 shows GPU ≤ 4 ms and CPU ≤ 1.5 ms per frame while scrolling; zero draws while idle (`renderer.info.render.calls` unchanged over 5 s); 7 draw calls typical, never above 10; the governor steps down under a CPU-throttled trace and never steps back up.
20. **Fallbacks.** Check: a forced `no-webgl` (or `failIfMajorPerformanceCaveat` in software GL) shows the complete fallback; JS disabled shows all tabpanels and a working native form; two simulated context losses switch to the permanent fallback.
21. **CI matrix (`tools/shoot-all.mjs` + `check-pixels.mjs`).** 11 stations × 2 themes × 3 layouts × 2 motion settings, with zero console errors; the pixel checks pass: day zenith #F4EFE4, night zenith #0E2B23, far ground #E9E2D0 / #0E2B23, the footer band #0E2B23, the 06 panel within ±2 of `rgba(20,61,49,.94)` composited over the night sky.

---

## Appendix A. The judges' objections to the sky concept, and how this spec answers each

| Objection (judge) | Answer in this spec |
|---|---|
| A brass instrument floods the frame with gilt and breaks the 78/18/4 balance and "the only flame the mark carries" (AD, engineer, UX) | No brass, no metal, no PBR. The instrument is ink on paper: a flat rose and a hairline bezel. Written gilt budget: the west point plus one slot (1.2, 7.6) |
| Armillary + plane table + alidade + vial + tripod read as steampunk decor (AD, UX) | All removed. What remains: the sky graticule, a flat rose, a bezel ring and ground contours |
| An orbit around one object is a product turntable; the terrain metaphor shrinks to a small disc (AD, engineer, UX) | The camera stands inside the sky at the observer's place; the ground with contours runs to the horizon; the terrain changes per route in 04 and becomes the survey hills in 07 |
| Engraved DM Mono text in a 4096 × 512 atlas blurs and shimmers (AD, engineer) | No baked text. At most 10 projected HTML labels at once |
| Heaviest build: scissor double render, shadow maps, three PMREMs, A*, up to 40 draws and 64 MB (all) | Single pass, no depth buffer, no shadows, no environment maps, no render targets, no A*; 7 draws typical, 10 cap; under 8 MB of GPU memory |
| Scissor-split night sheets show seams (engineer, UX) | Pine panels are HTML; the scene renders local night in their rects through a screen-space mask in the same pass, inset 24 px so a frame of lag never shows (2.4, 3.10) |
| It rebuilds a 9,100-star pipeline and a 420-zone table the repo already has (AD, engineer) | Uses `catalog()` (5,080 stars, 545 segments, Milky Way grid) and `guessObserver()` as they are |
| Time-zone centroid vs "the sky above the site's coordinates" (AD, UX) | Lead decision: the visitor's sky by default, the caption says "(approx.)", the studio is a config constant that adds a "Studio sky" button when set |
| Client bearings "from the studio" depend on placeholder coordinates and may be false (AD, UX) | Removed. 06 has no geographic claims; logos never react in 3D |
| The traverse breaks in the southern hemisphere (all) | Decided: the traverse goes through the equator side, mirrored (2.1, 3.1); the method waypoints follow the real Sun; service markers keep the left-to-right reading order in both hemispheres |
| 05 numbers as arcs on an hour ring do not read (AD, UX) | The numbers are big HTML type; the 3D only rules a meridian scale in the margin |
| The zodiac reads as astrology (AD, engineer) | No glyphs, no sign names; the ecliptic is a calendar ring with month ticks; the caption reports altitude and phase only |
| Readouts like "157.5° SSE" mean nothing to a buyer (UX) | The readout is a small decorative header element (aria-hidden); the buyer-facing labels are plain (`CRM · 132.0°`, `01 SURVEY`, `DATA QUALITY · 41`), and every gesture is explained by the HTML beside it |
| A full-screen star field behind hero text, dimmed only to 25 % (UX) | Calm rects take stars to ≤ 15 % and lines to ≤ 20 %; the lens shift puts the busy sky on the other side; long copy is always on opaque cards or panels |
| The per-pixel `inverse(projection·view)` in the sky shader (engineer) | The ray is computed per vertex from uniform matrices (2.6) |
| Safari half-float render targets (concept's own risk) | No render targets at all; half-float textures are only sampled (filterable in WebGL2) |
| The phone version collapses into "figure between texts" and loses the concept (AD) | Kept on purpose, but each plate frames that section's station and gesture at full strength, so the traverse is intact; copy never sits over the sky on phones |
| 09 seals for each field gamify the form; pencil dashes look like errors (UX) | Faint rings only; legs ink on valid fields only; nothing looks like an error; Sheet 10 only on a confirmed 2xx |
| Six forced-night regions and PMREM swaps make day/night the most complex system (engineer) | One `nightAt()` function: theme sweep plus the pine mask, read by every shader |
| A* over a 64 × 64 grid for six decorative routes (engineer) | Straight bearings from the observer: the true geometry of a bearing |
| Monotony of one object seen from twelve bearings (UX) | Each sheet changes subject: eastern sky, charted ground, misregistered chart, bearing fan, method bezel from above, meridian, pine night, survey hills, rose macro, the west route, the mark |
| No persistent CTA or section index (UX) | "Book a survey" is always in the header; the menu lists sheets 01-09 |
| Pins and scroll-jacking (all, for the other concepts) | Never pinned, never snapped; Lenis on wheel only; anchors and focus through Lenis |

## Appendix B. `data/star-names.js` (J2000, RA in hours, Dec in degrees)

Match each entry once to the nearest catalogue star with magnitude <= 3.0 within 0.2 deg (all 55 match within 0.015 deg). Hover tags use these names; the panel's list shows up to 8 that are above 5 deg altitude.

```js
export const STAR_NAMES = [
  ['Sirius', 6.7525, -16.716], ['Canopus', 6.3992, -52.696], ['Rigil Kentaurus', 14.6601, -60.834],
  ['Arcturus', 14.2610, 19.183], ['Vega', 18.6156, 38.784], ['Capella', 5.2782, 45.998],
  ['Rigel', 5.2423, -8.202], ['Procyon', 7.6550, 5.225], ['Achernar', 1.6286, -57.237],
  ['Betelgeuse', 5.9195, 7.407], ['Hadar', 14.0637, -60.373], ['Altair', 19.8464, 8.868],
  ['Acrux', 12.4433, -63.099], ['Aldebaran', 4.5987, 16.509], ['Antares', 16.4901, -26.432],
  ['Spica', 13.4199, -11.161], ['Pollux', 7.7553, 28.026], ['Fomalhaut', 22.9608, -29.622],
  ['Deneb', 20.6905, 45.280], ['Mimosa', 12.7954, -59.689], ['Regulus', 10.1395, 11.967],
  ['Adhara', 6.9771, -28.972], ['Castor', 7.5766, 31.888], ['Shaula', 17.5601, -37.104],
  ['Gacrux', 12.5194, -57.113], ['Bellatrix', 5.4189, 6.350], ['Elnath', 5.4382, 28.608],
  ['Miaplacidus', 9.2200, -69.717], ['Alnilam', 5.6036, -1.202], ['Alnair', 22.1372, -46.961],
  ['Alnitak', 5.6793, -1.943], ['Alioth', 12.9005, 55.960], ['Dubhe', 11.0621, 61.751],
  ['Mirfak', 3.4054, 49.861], ['Wezen', 7.1399, -26.393], ['Kaus Australis', 18.4029, -34.385],
  ['Avior', 8.3752, -59.509], ['Alkaid', 13.7923, 49.313], ['Atria', 16.8111, -69.028],
  ['Alhena', 6.6285, 16.399], ['Peacock', 20.4275, -56.735], ['Polaris', 2.5303, 89.264],
  ['Alphard', 9.4598, -8.659], ['Hamal', 2.1196, 23.462], ['Nunki', 18.9211, -26.297],
  ['Menkent', 14.1114, -36.370], ['Denebola', 11.8177, 14.572], ['Rasalhague', 17.5822, 12.560],
  ['Alpheratz', 0.1398, 29.091], ['Algol', 3.1361, 40.956], ['Mintaka', 5.5334, -0.299],
  ['Saiph', 5.7959, -9.670], ['Markab', 23.0794, 15.205], ['Schedar', 0.6751, 56.537],
  ['Mirach', 1.1622, 35.621],
];
```
