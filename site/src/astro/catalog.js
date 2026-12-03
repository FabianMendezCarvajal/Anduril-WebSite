// Decodes the packed star catalogue (src/data/sky-data.js) into typed arrays ready for BufferGeometry.
import {
  STAR_COUNT, STARS_B64, SEGMENT_COUNT, SEGMENTS_B64, CONSTELLATIONS, MILKY_WAY, MILKY_WAY_B64,
} from '../data/sky-data.js';

const TAU = Math.PI * 2;

function bytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let cached = null;

/**
 * The catalogue, decoded once.
 * - count: number of stars (brightest first)
 * - positions: Float32Array(count*3), unit vectors in the equatorial frame (see astro.js)
 * - ra, dec: Float32Array(count), radians
 * - mag: Float32Array(count), V magnitude (about -1.5 .. 6.0)
 * - bv: Float32Array(count), B-V colour index
 * - segments: Uint16Array(segmentCount*2), star index pairs of the constellation figures
 * - constellations: [{ abbr, latin, english, ra, dec, position: [x,y,z] }]
 * - milkyWay: { columns, rows, latitudeDeg, data: Uint8Array(columns*rows) } in galactic coordinates
 */
export function catalog() {
  if (cached) return cached;
  const raw = bytes(STARS_B64);
  const view = new DataView(raw.buffer);
  const count = STAR_COUNT;
  const positions = new Float32Array(count * 3);
  const ra = new Float32Array(count);
  const dec = new Float32Array(count);
  const mag = new Float32Array(count);
  const bv = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 6;
    const r = (view.getUint16(o, true) / 65535) * TAU;
    const d = (view.getInt16(o + 2, true) / 32767) * (Math.PI / 2);
    ra[i] = r;
    dec[i] = d;
    mag[i] = view.getInt8(o + 4) / 10;
    bv[i] = view.getInt8(o + 5) / 50;
    const c = Math.cos(d);
    positions[i * 3] = c * Math.cos(r);
    positions[i * 3 + 1] = c * Math.sin(r);
    positions[i * 3 + 2] = Math.sin(d);
  }
  const segRaw = bytes(SEGMENTS_B64);
  const segments = new Uint16Array(segRaw.buffer, 0, SEGMENT_COUNT * 2);
  const constellations = CONSTELLATIONS.map(([abbr, latin, english, r, d]) => ({
    abbr, latin, english, ra: r, dec: d,
    position: [Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)],
  }));
  const milkyWay = { ...MILKY_WAY, data: bytes(MILKY_WAY_B64) };
  cached = { count, positions, ra, dec, mag, bv, segments, constellations, milkyWay };
  return cached;
}
