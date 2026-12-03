// The constellation figures (spec 1.2, 2.8): the catalogue's 545 segments as faint atlas lines with a 0.6-degree gap
// at each star, drawn by world/ink-lines.js in one draw call inside the equatorial group.
//
// Day: sage at 46 %; night: ivory-2 at 30 %; 1 CSS px (1.25 on the Low tier). (Spec 1.2 drafted 38 % / 20 %; review
// art-01 raised them so the figures read in the hero. Inside a calm rect they drop to 8 % of that, 3.7 % / 2.4 %,
// review art-03.) During the intro the figures ink themselves segment by segment, in catalogue order (constellation
// by constellation, then by segment within it).
// While the chart is out of register (02) a second plate is drawn in sage, offset by uMisregPx.
//
// Uniforms owned (spec 7.3): uWidth, uGap (and the instance count). Reads FrameState: misreg.

import { createInkLines } from './ink-lines.js';

/** Render order of the figures (spec 2.2): above the sky backdrop, under the stars. */
export const CONSTELLATIONS_RENDER_ORDER = -95;

/**
 * Create the constellation figures module (spec 7.3).
 * @param {import('./index.js').WorldContext} ctx
 */
export function createConstellations(ctx) {
  const { cat } = ctx;
  const seg = cat.segments, P = cat.positions;
  const n = seg.length / 2;

  // End directions (equatorial unit vectors) and the drawing order. The catalogue lists segments grouped by
  // constellation, so the index order is "by constellation, then by index within it".
  const pairsA = new Float32Array(n * 3), pairsB = new Float32Array(n * 3), order = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = seg[i * 2] * 3, b = seg[i * 2 + 1] * 3;
    pairsA[i * 3] = P[a]; pairsA[i * 3 + 1] = P[a + 1]; pairsA[i * 3 + 2] = P[a + 2];
    pairsB[i * 3] = P[b]; pairsB[i * 3 + 1] = P[b + 1]; pairsB[i * 3 + 2] = P[b + 2];
    order[i] = i / n;
  }

  const lines = createInkLines({
    ctx,
    pairsA,
    pairsB,
    order,
    widthCss: ctx.q.lineWidth || 1,
    gapDeg: ctx.layout.STAR_GAP_DEG,
    parent: 'eq',
    day: { color: 'sage', alpha: 0.46 },
    night: { color: 'ivory2', alpha: 0.30 },
    plate: { color: 'sage', alpha: 0.7 },
    reveal: [0.5, 0.95],
    renderOrder: CONSTELLATIONS_RENDER_ORDER,
    name: 'constellations',
  });

  return {
    object3d: lines.object3d,
    parent: 'eq',
    /** @param {number} t @param {number} dt @param {import('../core/frame.js').FrameState} f */
    update(t, dt, f) {
      lines.setPlates(!!f && f.misreg > 0.001);
    },
    setTheme() { /* the shader reads uNight */ },
    setQuality(q) {
      if (q && typeof q.lineWidth === 'number') lines.setWidth(q.lineWidth);
    },
    /** Segment count (545), for QA. */
    get count() { return lines.count; },
    dispose() {
      lines.dispose();
    },
  };
}
