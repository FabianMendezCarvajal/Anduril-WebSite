// FrameState (spec 7.6): the one plain object the director rebuilds in place every frame and world/index.js reads.
// createFrameState() returns it with neutral defaults: Sheet 01 at station 01, day, intro done, ground charted, every
// gesture off. Nothing here allocates per frame; the director writes into these fields and arrays.

/**
 * A rectangle in viewport CSS px, y down (as getBoundingClientRect). Empty when x1 <= x0.
 * @typedef {{ x0: number, y0: number, x1: number, y1: number }} Rect
 */

/**
 * Camera parameters (spec 7.4). Angles in degrees.
 * @typedef {object} CamParams
 * @property {number} az     azimuth of the look direction, from north through east, unwrapped
 * @property {number} pitch  positive looks up
 * @property {number} dist   world units behind the origin, opposite the facing
 * @property {number} height eye height, world units
 * @property {number} fov    vertical field of view
 * @property {number} sx     screen fraction from the left where the look direction lands (lens shift)
 * @property {number} sy     screen fraction from the top
 * @property {number} [bearing] traverse bearing for the readout (core/camera-rig.js; = az except at the footer)
 */

/**
 * A projected HTML label request (world/labels.js reads these).
 * @typedef {object} LabelSpec
 * @property {string} id
 * @property {string} text
 * @property {number[]} [world]   [x, y, z] world point (ground features), or
 * @property {number[]} [dir]     [x, y, z] world direction (sky objects; projected at infinity)
 * @property {number[]} [offset]  [dx, dy] CSS px from the projected point
 * @property {boolean} visible
 */

/**
 * @typedef {object} FrameState
 * @property {number} t              seconds (frame ticker time, core/ticker.js)
 * @property {number} dt             seconds since the previous frame, clamped to 0.1
 * @property {'wide'|'medium'|'narrow'} layout
 * @property {boolean} reducedMotion
 * @property {number} index          scroll index 0..10 (STATIONS index)
 * @property {number} w              turn weight toward index + 1, 0..1 (eased)
 * @property {number} p              section progress 0..1
 * @property {CamParams} cam         damped camera parameters
 * @property {string} sheet          '01'..'10'
 * @property {string} readout        e.g. 'SHEET 04 · 157.5° SSE'
 * @property {number} night          0 day .. 1 night
 * @property {number} intro          0..1 first-load reveal (1 when skipped or done)
 * @property {Rect[]} calm           up to 4 calm rects, viewport CSS px (world/index.js converts to gl_FragCoord)
 * @property {Rect[]} pine           up to 2 pine panel rects, viewport CSS px, NOT inset (world/index.js insets 24 px)
 * @property {Rect[]} plates         each station's narrow .plate, viewport CSS px (empty rects outside narrow; ui/rose-drag.js)
 * @property {number} charted        uChartR, world units 0..400
 * @property {number} misreg         0..1 out-of-register amount (02)
 * @property {number} shear          0..1 sector shear (02)
 * @property {number} stall          0..1 stalled route (02)
 * @property {{ a: string, b: string, mix: number }} terrain   height-field ids (terrain.js fieldIds) and crossfade 0..1
 * @property {{ alpha: number, active: number, draw: Float32Array }} bearings   03; active -1..5; draw[6] 0..1
 * @property {{ alpha: number, active: number, signed: Float32Array, progress: number, loop: number }} method
 *           04; active -1..4 (waypoint); signed[5] 0..1; progress 0..1 over the five legs; loop 0..1
 * @property {number} meridian       0..1 (05)
 * @property {{ mix: number, scores: Float32Array, focus: number }} survey      07; scores[5] 0..100; focus -1..4
 * @property {{ angle: number }} rose  radians, 0 = west point due west
 * @property {{ alpha: number, legs: number, done: number, symbol: number }} contact
 *           09; legs 0..5 (float); done 0..1 (Sheet 10 leg); symbol 0..6 (legend symbol of the chosen focus)
 * @property {number} footer         0..1 footer resolve
 * @property {{ sun: number, bearing: number, route: number, method: number }} gilt   the gilt slot; at most one non-zero
 * @property {number} starHover      catalogue index or -1
 * @property {LabelSpec[]} labels    at most 10 visible
 */

/**
 * A FrameState with neutral defaults: index 0, station 01's camera (wide, north), Sheet 01, day, intro 1,
 * charted 400, the gilt slot on the Sun (the slot rule's default), every other gesture off.
 * @returns {FrameState}
 */
export function createFrameState() {
  return {
    t: 0,
    dt: 0,
    layout: 'wide',
    reducedMotion: false,
    index: 0,
    w: 0,
    p: 0,
    cam: { az: 90, pitch: 14.5, dist: 0, height: 1.7, fov: 50, sx: 0.68, sy: 0.50, bearing: 90 },
    sheet: '01',
    readout: 'SHEET 01 · 090.0° E',
    night: 0,
    intro: 1,
    calm: [],
    pine: [],
    plates: [],
    charted: 400,
    misreg: 0,
    shear: 0,
    stall: 0,
    terrain: { a: 'base', b: 'base', mix: 0 },
    bearings: { alpha: 0, active: -1, draw: new Float32Array(6) },
    method: { alpha: 0, active: -1, signed: new Float32Array(5), progress: 0, loop: 0 },
    meridian: 0,
    survey: { mix: 0, scores: new Float32Array([41, 33, 68, 52, 27]), focus: -1 },
    rose: { angle: 0 },
    contact: { alpha: 0, legs: 0, done: 0, symbol: 0 },
    footer: 0,
    gilt: { sun: 1, bearing: 0, route: 0, method: 0 },
    starHover: -1,
    labels: [],
  };
}

/**
 * Copy camera params (no allocation).
 * @param {CamParams} dst
 * @param {CamParams} src
 * @returns {CamParams} dst
 */
export function copyCam(dst, src) {
  dst.az = src.az; dst.pitch = src.pitch; dst.dist = src.dist; dst.height = src.height;
  dst.fov = src.fov; dst.sx = src.sx; dst.sy = src.sy;
  dst.bearing = typeof src.bearing === 'number' ? src.bearing : src.az;
  return dst;
}
