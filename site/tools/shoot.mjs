// Screenshot a page of the dev server and report console errors.
// Usage: node tools/shoot.mjs <url> <out.png> [--w 1440] [--h 900] [--wait 2500] [--scroll 0..1 | --scrollY px]
//        [--theme day|night] [--reduced] [--mobile] [--eval "js"] [--full]
import { createRequire } from 'node:module';
// Playwright is installed globally here (NODE_PATH); ESM ignores NODE_PATH, so load it through require.
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const args = process.argv.slice(2);
const url = args[0], out = args[1];
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
if (!url || !out) { console.error('usage: node tools/shoot.mjs <url> <out.png> [options]'); process.exit(2); }

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = opt('mobile', false)
  ? { ...devices['iPhone 13'] }
  : { viewport: { width: +opt('w', 1440), height: +opt('h', 900) }, deviceScaleFactor: 1 };
if (opt('reduced', false)) ctxOpts.reducedMotion = 'reduce';
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
const theme = opt('theme', null);
// The init script runs before <html> exists: store the choice (the head script reads it) and set data-theme once the
// root element appears.
if (theme) await page.addInitScript((t) => {
  try { localStorage.setItem('anduril-theme', t); } catch (e) {}
  const apply = () => { if (document.documentElement) document.documentElement.dataset.theme = t === 'night' ? 'dark' : 'light'; };
  if (document.documentElement) apply();
  else new MutationObserver((_, mo) => { if (document.documentElement) { apply(); mo.disconnect(); } }).observe(document, { childList: true });
}, theme);
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(+opt('wait', 2500));
const sc = opt('scroll', null), sy = opt('scrollY', null);
if (sc !== null || sy !== null) {
  await page.evaluate(([s, y]) => {
    const max = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo(0, y !== null ? +y : max * +s);
  }, [sc, sy]);
  await page.waitForTimeout(+opt('settle', 1800));
}
const ev = opt('eval', null);
if (ev) { const r = await page.evaluate(ev); if (r !== undefined) console.log('eval:', JSON.stringify(r)); await page.waitForTimeout(800); }
await page.screenshot({ path: out, fullPage: !!opt('full', false) });
console.log(errors.length ? errors.join('\n') : 'no console errors');
await browser.close();
