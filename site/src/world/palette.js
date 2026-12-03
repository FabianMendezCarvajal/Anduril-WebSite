// The brand palette (spec 1.2) as linear THREE.Colors and their uniform names.
// ColorManagement is enabled (world/index.js), so `new Color('#F4EFE4')` holds LINEAR values; every ShaderMaterial
// mixes in linear and ends with `#include <colorspace_fragment>`, and the renderer outputs sRGB with no tone mapping,
// so a flat area renders the brand hex exactly (checked by tools/check-pixels.mjs on dev.html?swatch=1).

import { Color, ColorManagement } from './three.js';

ColorManagement.enabled = true;

/** The twelve brand hexes, in the order of the palette uniforms (spec 2.4). */
export const HEX = Object.freeze({
  ivory: '#F4EFE4',        // paper (day sky zenith, day ink-on-paper lit side)
  vellum: '#E9E2D0',       // paper-2 (day horizon band, day ground)
  rule: '#D3CAB4',         // rules
  pine: '#143D31',         // day ink
  moss: '#3F6D58',         // day secondary ink (ecliptic, contours)
  sage: '#6E8A7D',         // faint ink (equator, figures, plate B)
  gilt: '#C9A14B',         // the rose's west point; the night gilt slot
  giltDeep: '#7A5D18',     // the day gilt slot
  pineDeep: '#0E2B23',     // night sky zenith, night ground, footer
  pineSurface: '#123529',  // night horizon band
  pineRule: '#22493D',     // night rules
  ivory2: '#BFD0C6',       // night secondary ink
});

/** Palette key → shared uniform name (world/uniforms.js; declared in glsl/common.js). */
export const UNIFORM_NAMES = Object.freeze({
  ivory: 'uIvory', vellum: 'uVellum', rule: 'uRule', pine: 'uPine', moss: 'uMoss', sage: 'uSage',
  gilt: 'uGilt', giltDeep: 'uGiltDeep', pineDeep: 'uPineDeep', pineSurface: 'uPineSurface',
  pineRule: 'uPineRule', ivory2: 'uIvory2',
});

/** Palette keys in uniform order. */
export const KEYS = Object.freeze(Object.keys(HEX));

/**
 * Create the palette: one linear THREE.Color per brand hex (fresh objects; do not mutate them).
 * @returns {Record<keyof typeof HEX, Color>}
 */
export function createPalette() {
  const p = {};
  for (const k of KEYS) p[k] = new Color(HEX[k]);
  return p;
}

/**
 * '#RRGGBB' → [r, g, b] bytes (sRGB).
 * @param {string} hex
 */
export function hexToBytes(hex) {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
