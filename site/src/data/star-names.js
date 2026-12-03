// The 55 named bright stars (spec Appendix B) and the matcher that ties each name to a catalogue index.
// J2000 positions: RA in hours, Dec in degrees. Hover tags and the panel's "Bright stars above you now" list use them.

/** [name, RA hours, Dec degrees], J2000, roughly brightest first. */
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

/**
 * @typedef {object} NamedStar
 * @property {string} name
 * @property {number} index   catalogue index (catalog() order, brightest first)
 * @property {number} mag     catalogue V magnitude
 * @property {number} ra      J2000 RA of the list entry, radians
 * @property {number} dec     J2000 Dec of the list entry, radians
 * @property {number} sepDeg  separation between the list entry and the matched catalogue star, degrees
 */

/**
 * Match every entry once to the nearest catalogue star with magnitude <= maxMag within maxSepDeg (spec 2.7:
 * 3.0 and 0.2 deg; all 55 match within 0.015 deg). Entries without a match are left out.
 * @param {{ count: number, positions: Float32Array, mag: Float32Array }} cat  catalog()
 * @param {{ maxMag?: number, maxSepDeg?: number }} [opts]
 * @returns {NamedStar[]} in list order
 */
export function matchStarNames(cat, opts = {}) {
  const maxMag = opts.maxMag ?? 3.0;
  const minDot = Math.cos(((opts.maxSepDeg ?? 0.2) * Math.PI) / 180);
  // The catalogue is sorted brightest first, so the candidates are a prefix.
  let n = 0;
  while (n < cat.count && cat.mag[n] <= maxMag) n++;
  const out = [];
  for (const [name, raH, decD] of STAR_NAMES) {
    const ra = (raH * 15 * Math.PI) / 180, dec = (decD * Math.PI) / 180;
    const vx = Math.cos(dec) * Math.cos(ra), vy = Math.cos(dec) * Math.sin(ra), vz = Math.sin(dec);
    let best = -1, bestDot = -2;
    for (let i = 0; i < n; i++) {
      const d = vx * cat.positions[i * 3] + vy * cat.positions[i * 3 + 1] + vz * cat.positions[i * 3 + 2];
      if (d > bestDot) { bestDot = d; best = i; }
    }
    if (best < 0 || bestDot < minDot) continue;
    out.push({ name, index: best, mag: cat.mag[best], ra, dec, sepDeg: (Math.acos(Math.min(1, bestDot)) * 180) / Math.PI });
  }
  return out;
}

/**
 * Look a name up case-insensitively ('sirius', 'Rigil Kentaurus', 'rigil-kentaurus').
 * @param {string} name
 * @returns {[string, number, number] | null} the STAR_NAMES entry
 */
export function findStarName(name) {
  const k = String(name).toLowerCase().replace(/[-_]+/g, ' ').trim();
  for (const e of STAR_NAMES) if (e[0].toLowerCase() === k) return e;
  return null;
}
