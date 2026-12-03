// The CI matrix (spec 8.21): 11 stations × 2 themes × 3 layouts × 2 motion settings, screenshots into site/qa/, zero
// console errors, and the palette pixel checks of check-pixels.mjs.
//
// Usage: node tools/shoot-all.mjs [--target page|harness] [--base http://127.0.0.1:5173] [--out qa]
//          [--stations 01,03,F] [--themes day,night] [--layouts wide,medium,narrow] [--motion normal,reduced]
//          [--modules all] [--time ISO] [--lat 4.711] [--lon -74.0721] [--quality medium] [--wait 2500] [--settle 1500]
//          [--no-checks]
//   --target page     (default) index.html, scrolled so the reading line sits inside each station's hold
//   --target harness  dev.html?modules=…&station=<key> (the footer F gets f.footer=1 and a full-screen pine rect)
//   time / lat / lon default to reference sky A (spec 8) and are passed to both targets as URL parameters.
//   --quality high|medium|low|auto (default medium) appends &quality=<tier> to both targets, so the matrix does not
//   depend on the QA machine (a 4-thread box auto-detects the low tier); auto leaves the tier to the page. Shoot the
//   phone layout's low pass separately: --layouts narrow --quality low (phones are always low).
// Exit code 0 when every shot has no console errors and every pixel check passes.

import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, runChecks } from './check-pixels.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');   // installed globally (NODE_PATH), like tools/shoot.mjs

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const list = (k, d) => String(opt(k, d)).split(',').map((s) => s.trim()).filter(Boolean);

const TARGET = opt('target', 'page');
const BASE = opt('base', 'http://127.0.0.1:5173').replace(/\/$/, '');
const OUT = resolve(here, '..', opt('out', 'qa'), TARGET);
const WAIT = +opt('wait', 2500);
const SETTLE = +opt('settle', 1500);
const CHECKS = !args.includes('--no-checks');
const SKY = { time: opt('time', '2026-12-02T02:00:00Z'), lat: opt('lat', '4.711'), lon: opt('lon', '-74.0721') };
const QUALITY = opt('quality', 'medium');
if (!['high', 'medium', 'low', 'auto'].includes(QUALITY)) { console.error(`--quality must be high, medium, low or auto (got ${QUALITY})`); process.exit(2); }

const STATION_KEYS = ['01', '01b', '02', '03', '04', '05', '06', '07', '08', '09', 'F'];
const stations = list('stations', STATION_KEYS.join(','));
const themes = list('themes', 'day,night');
const layouts = list('layouts', 'wide,medium,narrow');
const motions = list('motion', 'normal,reduced');
const modules = opt('modules', 'all');

const LAYOUTS = {
  wide: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  medium: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 },
  narrow: { ...devices['iPhone 13'] },
};

// Expected colours (spec 1.2, 8.21).
const PAPER = { day: '#F4EFE4', night: '#0E2B23' };      // sky above the 12° band
const GROUND = { day: '#E9E2D0', night: '#0E2B23' };     // ground paper
const FOOTER = '#0E2B23';
const PANEL_06 = '#143C30';                               // rgba(20,61,49,.94) over the night sky (pine-deep), ±2

/**
 * Pixel checks for one shot, as check-pixels.mjs check objects (image px). `geo` carries in-page rects for the page.
 * Regions are chosen where the scene shows flat paper; the dominant colour must match (stars and lines are a minority).
 */
function checksFor(key, theme, layout, img, geo) {
  const W = img.width, H = img.height, out = [];
  const region = (label, fx0, fy0, fx1, fy1, hex) => out.push({ label, kind: 'dominant', x0: fx0 * W, y0: fy0 * H, x1: fx1 * W, y1: fy1 * H, hex });
  const pageNarrow = TARGET === 'page' && layout === 'narrow';
  if (['01', '02', '05'].includes(key) && !pageNarrow) region(`${theme} zenith paper`, 0.76, 0.12, 0.97, 0.22, PAPER[theme]);
  if (key === '06' && TARGET === 'harness') region(`${theme} zenith paper`, 0.76, 0.12, 0.97, 0.22, PAPER[theme]);
  if (key === '03' && !pageNarrow) region(`${theme} far ground`, 0.80, 0.44, 0.97, 0.56, GROUND[theme]);
  if (key === 'F' && geo && geo.window) {
    const s = geo.scale, w = geo.window, p = 12;
    const corners = [[w.x0 + 3, w.y0 + 3], [w.x1 - 3 - p, w.y0 + 3], [w.x0 + 3, w.y1 - 3 - p], [w.x1 - 3 - p, w.y1 - 3 - p]];
    corners.forEach(([x, y], i) => out.push({ label: `footer window corner ${i + 1}`, kind: 'dominant', x0: x * s, y0: y * s, x1: (x + p) * s, y1: (y + p) * s, hex: FOOTER }));
  }
  if (key === '06' && TARGET === 'page' && geo && geo.panel) {
    const s = geo.scale, r = geo.panel;
    const x0 = r.x0 + (r.x1 - r.x0) * 0.82, x1 = r.x1 - 30, y0 = Math.max(r.y0, 0) + 90, y1 = y0 + 60;
    if (x1 > x0 && y1 < r.y1) out.push({ label: '06 panel over the night sky', kind: 'dominant', x0: x0 * s, y0: y0 * s, x1: x1 * s, y1: y1 * s, hex: PANEL_06, tol: 2 });
  }
  return out;
}

function harnessUrl(key, theme) {
  const q = new URLSearchParams({ modules, station: key, theme, time: SKY.time, lat: SKY.lat, lon: SKY.lon, hud: '0' });
  if (QUALITY !== 'auto') q.set('quality', QUALITY);
  if (key === 'F') { q.set('f.footer', '1'); q.set('f.pine', '[[0,0,100000,100000]]'); }
  return `${BASE}/dev.html?${q}`;
}

function pageUrl() {
  const q = new URLSearchParams({ time: SKY.time, lat: SKY.lat, lon: SKY.lon });
  if (QUALITY !== 'auto') q.set('quality', QUALITY);
  return `${BASE}/?${q}`;
}

/** In the page: scroll so the reading line (scroll + 0.5 vh) sits early in station i's hold; return check geometry. */
async function scrollToStation(page, index, layout) {
  return page.evaluate(([i, narrow]) => {
    const vh = innerHeight;
    const els = [...document.querySelectorAll('[data-station]')]
      .map((el) => ({ el, i: +el.dataset.station }))
      .filter((e) => Number.isFinite(e.i))
      .sort((a, b) => a.i - b.i);
    const anchorEl = (e) => (narrow && e.el.querySelector('.plate')) || e.el;
    const top = (e) => anchorEl(e).getBoundingClientRect().top + scrollY;
    const max = document.documentElement.scrollHeight - vh;
    const cur = els.find((e) => e.i === i);
    if (!cur) return { ok: false, reason: `no [data-station="${i}"]` };
    let y;
    if (i === 10) y = max;
    else {
      const next = els.find((e) => e.i === i + 1);
      const a = top(cur), b = next ? top(next) : a + vh;
      y = Math.min(max, Math.max(0, a + Math.min(0.25 * (b - a), 0.3 * vh) - 0.5 * vh));
    }
    window.scrollTo(0, y);
    return { ok: true, y };
  }, [index, layout === 'narrow']);
}

async function pageGeometry(page) {
  return page.evaluate(() => {
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x0: b.left, y0: b.top, x1: b.right, y1: b.bottom }; };
    return { window: r('#rose-window'), panel: r('#clients'), scale: devicePixelRatio };
  });
}

async function harnessGeometry(page, layout) {
  return page.evaluate((narrow) => {
    const P = narrow ? 96 : 160, cx = innerWidth / 2, cy = innerHeight / 2;
    return { window: { x0: cx - P / 2, y0: cy - P / 2, x1: cx + P / 2, y1: cy + P / 2 }, scale: devicePixelRatio };
  }, layout === 'narrow');
}

async function main() {
  if (TARGET === 'page' && !existsSync(resolve(here, '..', 'index.html'))) {
    console.error('index.html does not exist yet: run with --target harness, or build the page first.');
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = [];
  let failures = 0;

  for (const layout of layouts) for (const theme of themes) for (const motion of motions) {
    const ctxOpts = { ...LAYOUTS[layout] };
    if (motion === 'reduced') ctxOpts.reducedMotion = 'reduce';
    const context = await browser.newContext(ctxOpts);
    await context.addInitScript((t) => {
      try { localStorage.setItem('anduril-theme', t); sessionStorage.setItem('anduril-intro', '1'); } catch (e) { /* ignore */ }
      // The init script runs before <html> exists: set data-theme as soon as it does.
      const apply = () => { if (document.documentElement) document.documentElement.dataset.theme = t === 'night' ? 'dark' : 'light'; };
      if (document.documentElement) apply(); else new MutationObserver((_, mo) => { if (document.documentElement) { apply(); mo.disconnect(); } }).observe(document, { childList: true });
    }, theme);
    const page = await context.newPage();
    let errors = [];
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

    if (TARGET === 'page') {
      await page.goto(pageUrl(), { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: WAIT * 4 }).catch(() => {});
      // The page lays a 3-4 % paper grain (base.css body::after) over everything; the palette checks measure the
      // colours under it, so the grain is hidden for these shots.
      if (CHECKS) await page.addStyleTag({ content: 'body::after { display: none !important; }' });
      await page.waitForTimeout(WAIT);
    }

    for (const key of stations) {
      const index = STATION_KEYS.indexOf(key);
      if (index < 0) { console.error(`unknown station ${key}`); continue; }
      const name = `${layout}-${theme}-${motion}-${key}`;
      const file = resolve(OUT, `${name}.png`);
      let geo = null, note = '';
      if (TARGET === 'harness') {
        errors = [];
        await page.goto(harnessUrl(key, theme), { waitUntil: 'load' });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: WAIT * 4 }).catch(() => { note = 'harness never reported ready'; });
        await page.waitForTimeout(300);
        geo = await harnessGeometry(page, layout);
      } else {
        const r = await scrollToStation(page, index, layout);
        if (!r.ok) note = r.reason;
        await page.waitForTimeout(SETTLE);
        geo = await pageGeometry(page);
      }
      await page.screenshot({ path: file });
      const shotErrors = errors.slice();
      if (TARGET === 'page') errors.length = 0;

      let checks = { pass: true, results: [] };
      if (CHECKS) {
        const img = decodePng(readFileSync(file));
        const list = checksFor(key, theme, layout, img, geo);
        const tolOf = (c) => (c.tol != null ? c.tol : 1);
        const results = [];
        for (const c of list) results.push(...runChecks(img, [c], tolOf(c)).results);
        checks = { pass: results.every((r) => r.pass), results };
      }
      const ok = !shotErrors.length && checks.pass && !note;
      if (!ok) failures++;
      report.push({ name, file, ok, note, errors: shotErrors, checks: checks.results });
      const failed = checks.results.filter((r) => !r.pass).map((r) => `${r.label}: expected ${r.expected} got ${r.got}`);
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}${shotErrors.length ? `  ${shotErrors.length} console error(s): ${shotErrors[0]}` : ''}${failed.length ? `  ${failed.join('; ')}` : ''}`);
    }
    await context.close();
  }
  await browser.close();
  writeFileSync(resolve(OUT, 'report.json'), JSON.stringify({ target: TARGET, base: BASE, sky: SKY, quality: QUALITY, failures, shots: report }, null, 2));
  console.log(`\n${report.length - failures} / ${report.length} shots pass · report: ${resolve(OUT, 'report.json')}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
