// Byte-exact colour checks on screenshots (spec 8.5, 8.21). No dependencies: a small PNG decoder on node:zlib.
//
// Usage: node tools/check-pixels.mjs <shot.png> [checks…] [--swatch] [--tol 1] [--scale 1] [--json]
//   x,y=#RRGGBB                    one pixel (image px)
//   @fx,fy=#RRGGBB                 one pixel at fractions of the image size
//   rect:x0,y0,x1,y1=#RRGGBB       the dominant (most frequent) colour of a region (image px) must match
//   @rect:fx0,fy0,fx1,fy1=#RRGGBB  the same in fractions
//   --swatch                       the twelve squares of dev.html?swatch=1: every pixel of a 9 × 9 patch at each centre
//   --tol N                        per-channel tolerance (default 1)
//   --scale S                      device pixels per CSS px of the screenshot (swatch geometry; default 1)
//   --json                         print a JSON report instead of lines
// Exit code 0 when every check passes, 1 otherwise, 2 on usage errors.
//
// As a module: import { decodePng, readPixel, dominant, runChecks, SWATCH, BRAND } from './check-pixels.mjs'.

import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { HEX } from '../src/world/palette.js';

/** Brand hexes in palette order (src/world/palette.js). */
export const BRAND = HEX;

/** Swatch geometry in CSS px; keep in sync with src/dev/harness.js SWATCH. Squares in palette order, 6 per row. */
export const SWATCH = Object.freeze({ x: 80, y: 240, cell: 160, gap: 48, cols: 6, rows: 2 });

/**
 * Decode an 8-bit, non-interlaced PNG (grey, grey+alpha, RGB, RGBA, or palette) to RGBA bytes.
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, data: Uint8Array }}
 */
export function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('not a PNG');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0, plte = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      depth = body[8]; type = body[9]; interlace = body[12];
    } else if (kind === 'PLTE') plte = body;
    else if (kind === 'tRNS') trns = body;
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error(`unsupported PNG bit depth ${depth}`);
  if (interlace) throw new Error('interlaced PNGs are not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels) throw new Error(`unsupported PNG colour type ${type}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[i - channels] : 0, b = prev[i], c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = v & 255;
    }
    prev = out;
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    let r, g, b, al = 255;
    if (type === 0) { r = g = b = px[j]; }
    else if (type === 4) { r = g = b = px[j]; al = px[j + 1]; }
    else if (type === 2) { r = px[j]; g = px[j + 1]; b = px[j + 2]; }
    else if (type === 6) { r = px[j]; g = px[j + 1]; b = px[j + 2]; al = px[j + 3]; }
    else { const k = px[j] * 3; r = plte[k]; g = plte[k + 1]; b = plte[k + 2]; al = trns && px[j] < trns.length ? trns[px[j]] : 255; }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = al;
  }
  return { width, height, data };
}

/** '#RRGGBB' → [r, g, b]. */
export function hexToRgb(hex) {
  const v = parseInt(String(hex).replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
/** [r, g, b] → '#RRGGBB'. */
export const rgbToHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

/** Pixel at integer image coordinates (clamped). */
export function readPixel(img, x, y) {
  const xi = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const yi = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const k = (yi * img.width + xi) * 4;
  return [img.data[k], img.data[k + 1], img.data[k + 2]];
}

/** The most frequent colour in a region (image px, inclusive-exclusive) and its share of the region. */
export function dominant(img, x0, y0, x1, y1) {
  const counts = new Map();
  let n = 0;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(img.height, Math.ceil(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(img.width, Math.ceil(x1)); x++) {
      const k = (y * img.width + x) * 4;
      const key = (img.data[k] << 16) | (img.data[k + 1] << 8) | img.data[k + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
      n++;
    }
  }
  let best = 0, bestN = -1;
  for (const [key, c] of counts) if (c > bestN) { best = key; bestN = c; }
  return { rgb: [(best >> 16) & 255, (best >> 8) & 255, best & 255], share: n ? bestN / n : 0 };
}

const within = (a, b, tol) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;

/** The swatch checks: name, expected hex and a 9 × 9 patch around each square's centre (image px). */
export function swatchChecks(scale = 1) {
  const keys = Object.keys(BRAND), list = [];
  keys.forEach((key, i) => {
    const col = i % SWATCH.cols, row = Math.floor(i / SWATCH.cols);
    const cx = (SWATCH.x + col * (SWATCH.cell + SWATCH.gap) + SWATCH.cell / 2) * scale;
    const cy = (SWATCH.y + row * (SWATCH.cell + SWATCH.gap) + SWATCH.cell / 2) * scale;
    list.push({ label: `swatch ${key}`, kind: 'all', x0: cx - 4, y0: cy - 4, x1: cx + 5, y1: cy + 5, hex: BRAND[key] });
  });
  return list;
}

/** Parse a CLI check spec (see the header) into a check object for an image of the given size. */
export function parseCheck(spec, img) {
  const m = /^(@?)(rect:)?([-\d.,\s]+)=(#?[0-9a-fA-F]{6})$/.exec(spec.trim());
  if (!m) throw new Error(`cannot parse check "${spec}"`);
  const frac = m[1] === '@', isRect = !!m[2];
  const nums = m[3].split(',').map(Number);
  const hex = m[4].startsWith('#') ? m[4] : '#' + m[4];
  const sx = frac ? img.width : 1, sy = frac ? img.height : 1;
  if (isRect) {
    if (nums.length !== 4) throw new Error(`rect needs 4 numbers: "${spec}"`);
    return { label: spec, kind: 'dominant', x0: nums[0] * sx, y0: nums[1] * sy, x1: nums[2] * sx, y1: nums[3] * sy, hex };
  }
  if (nums.length !== 2) throw new Error(`point needs 2 numbers: "${spec}"`);
  return { label: spec, kind: 'point', x: nums[0] * sx, y: nums[1] * sy, hex };
}

/**
 * Run checks on a decoded image.
 * @param {{width:number,height:number,data:Uint8Array}} img
 * @param {object[]} checks  from parseCheck / swatchChecks, or { kind:'point'|'dominant'|'all', …, hex, label }
 * @param {number} [tol=1]
 * @returns {{ pass: boolean, results: { label: string, pass: boolean, expected: string, got: string, note?: string }[] }}
 */
export function runChecks(img, checks, tol = 1) {
  const results = [];
  for (const c of checks) {
    const want = hexToRgb(c.hex);
    if (c.kind === 'point') {
      const got = readPixel(img, c.x, c.y);
      results.push({ label: c.label, pass: within(got, want, tol), expected: c.hex.toUpperCase(), got: rgbToHex(got) });
    } else if (c.kind === 'dominant') {
      const d = dominant(img, c.x0, c.y0, c.x1, c.y1);
      results.push({ label: c.label, pass: within(d.rgb, want, tol), expected: c.hex.toUpperCase(), got: rgbToHex(d.rgb), note: `${Math.round(d.share * 100)} % of the region` });
    } else {
      let worst = null, worstD = -1;
      for (let y = Math.floor(c.y0); y < Math.ceil(c.y1); y++) for (let x = Math.floor(c.x0); x < Math.ceil(c.x1); x++) {
        const got = readPixel(img, x, y);
        const d = Math.max(Math.abs(got[0] - want[0]), Math.abs(got[1] - want[1]), Math.abs(got[2] - want[2]));
        if (d > worstD) { worstD = d; worst = got; }
      }
      results.push({ label: c.label, pass: worstD <= tol, expected: c.hex.toUpperCase(), got: rgbToHex(worst), note: `max channel error ${worstD}` });
    }
  }
  return { pass: results.every((r) => r.pass), results };
}

// --- CLI -------------------------------------------------------------------------------------------------------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && /\.png$/i.test(a));
  if (!file) {
    console.error('usage: node tools/check-pixels.mjs <shot.png> [x,y=#hex | @fx,fy=#hex | rect:x0,y0,x1,y1=#hex …] [--swatch] [--tol 1] [--scale 1] [--json]');
    process.exit(2);
  }
  const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
  const tol = +opt('tol', 1), scale = +opt('scale', 1);
  const img = decodePng(readFileSync(file));
  const checks = [];
  if (args.includes('--swatch')) checks.push(...swatchChecks(scale));
  const skip = new Set(['--tol', '--scale']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === file || a.startsWith('--')) { if (skip.has(a)) i++; continue; }
    try { checks.push(parseCheck(a, img)); } catch (e) { console.error(e.message); process.exit(2); }
  }
  if (!checks.length) { console.error('no checks given'); process.exit(2); }
  const report = runChecks(img, checks, tol);
  if (args.includes('--json')) console.log(JSON.stringify({ file, size: [img.width, img.height], tol, ...report }, null, 2));
  else {
    for (const r of report.results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}  expected ${r.expected}  got ${r.got}${r.note ? `  (${r.note})` : ''}`);
    console.log(report.pass ? `all ${report.results.length} checks pass (±${tol})` : `${report.results.filter((r) => !r.pass).length} of ${report.results.length} checks FAIL (±${tol})`);
  }
  process.exit(report.pass ? 0 : 1);
}
