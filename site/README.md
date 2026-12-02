# Anduril: the Westward Sky

The Anduril website, rebuilt as a standalone static site in Three.js. It keeps the West identity: the eight-point
compass rose with its gilt west point, ivory paper and pine ink, Fraunces, Instrument Sans and DM Mono, and survey
sheets 01 to 09. The page is drawn over the real sky above the visitor, right now.

Scrolling the page is a bearing traverse. Sheet 01 faces east and each sheet turns the view 22.5° along the Sun's path;
Sheet 09 faces west, where the long gilt point of the rose lies on the ground and points at the horizon. In the
footer, the rose rises into the mark. Each sheet makes one quiet gesture that helps the copy, such as the misregistered
plate on 02, a bearing per service on 03, the five waypoints of the method on 04 and the survey hills on 07. Those
figures answer back: point at a marker, a waypoint or a hill and its row in the copy responds; click or tap it to go
there.

All copy is real, selectable HTML. The canvas is decoration (`aria-hidden`), and the page is complete without it.

## Run it

```sh
cd site
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in site/dist
npm run preview    # serve the build
```

Node 20.19+ or 22.12+ (Vite 8).

For a review copy on a host with no form handling, build with `VITE_FORM_PREVIEW=1 npm run build`: the form then
sends nothing and says so, and the rest of the site behaves as live.

## Deploy

The build is a plain static folder (`site/dist`, relative paths) that runs on any static host.

- **Netlify** (recommended, because the contact form works with no backend): the repository root has a
  `netlify.toml` with base `site`, command `npm run build` and publish `dist`. Netlify Forms detects the `survey`
  form at deploy time (`data-netlify="true"`, honeypot field `website`). Turn on form notifications in the Netlify UI.
- **Vercel, Cloudflare Pages, GitHub Pages:** set the root directory to `site`, the build command to
  `npm run build` and the output folder to `dist`. These hosts have no form handling, so point `FORM_ENDPOINT` at a
  form service (Formspree, Basin, your own endpoint) that accepts `application/x-www-form-urlencoded` POSTs.

## Before launch

These are all in `src/config.js`, `index.html` and `privacy.html`:

| What | Where | Now |
|---|---|---|
| Public email | `EMAIL` in `src/config.js`, the `mailto:` link and the address in sheet 09 of `index.html`, and the questions line of `privacy.html` | `hello@your-domain.com` (placeholder) |
| Form endpoint | `FORM_ENDPOINT` in `src/config.js` | `/` (Netlify Forms) |
| Studio sky | `STUDIO` in `src/config.js`, e.g. `{ latDeg: 4.711, lonDeg: -74.0721, place: 'Bogotá' }` | `null` (the "Studio sky" button stays hidden) |
| Canonical URL, `og:url`, Open Graph image | `<head>` of `index.html` (a comment there lists the tags) and `<link rel="canonical">` in `privacy.html` | not set: they need the absolute production URL. The image is ready: `public/og-image.png`, 1200 × 630 (the hero at reference sky A) |
| LinkedIn | footer link in `index.html` (the Index list in the colophon) | `https://www.linkedin.com/` (placeholder: replace with the company page) |
| Field-notes disclaimer | the note under the case sheets in sheet 05 of `index.html` | "Illustrative examples for the preview. Replace with your own anonymised projects before publishing." (replace the three case sheets, then remove the note) |

The sky starts from a place guessed from the browser's time zone, never from the visitor's location. "Use my location"
asks only on click, and the position never leaves the browser.

## How it is built

```
index.html, privacy.html   All copy, semantic HTML; the sheets carry data-station / data-calm / data-copy attributes
src/main.js                Boot: store, observer, quality tier, UI modules, then the 3D world, lazily after load
src/core/                  state store, scroll (Lenis on wheel only), director (scroll → frame state), camera rig, tweens, quality
src/astro/                 astronomy (sidereal time, Sun, Moon, horizon frame), the star catalogue decoder, the observer
src/world/                 Three.js: sky, Milky Way, stars, constellation figures, Sun and Moon, ground and contours,
                           the compass instrument, markers, projected labels; one shared GLSL chunk
src/ui/                    theme, header and readout, sky controls, star tags, the figure pointer (03, 04, 07), tabs,
                           survey, rose drag, contact form, Plain map switch and the 2D planisphere fallback
src/styles/                tokens (day/night via @property), base, layout, components, fallbacks, print
src/data/sky-data.js       generated star catalogue (do not edit; see tools/make_sky_data.py)
docs/design-spec.md        the full design and build spec
dev.html                   3D harness: mount any module set at any station, theme, time or place (dev only)
tools/                     screenshot, acceptance-matrix and pixel-check scripts (Playwright), the data generator
```

Rendering is a single pass with hand-written shaders and no lights, textures, post-processing or model files, in about seven
draw calls. It renders only when something changes. Three quality tiers set the faintest star drawn (magnitude 6.0, 5.5
or 5.2), the Milky Way's day stipple (off on the low tier, which keeps the night haze) and the pixel budget. A governor steps down when frames run long (measured against the display's own refresh, so a 30 Hz or 50 Hz screen is not mistaken for a slow GPU). The canvas follows devicePixelRatio changes (zoom, another monitor) without a reload.

### Fallbacks and accessibility

- **No WebGL, or a lost context that will not come back:** the hero shows a 2D planisphere of the same sky, and every
  sheet keeps its layout and copy.
- **Plain map:** the footer switch turns the 3D sky off, releasing every GPU resource it held, and remembers the choice
  (`localStorage`) until it is switched back.
- **Reduced motion:** no camera flights, no intro and no smooth scrolling. Sheets switch with a short fade, and gestures
  show their end state.
- **No JavaScript:** every route panel is shown and the form posts natively.
- **Accessibility:** keyboard reachable, visible focus, ARIA tabs and disclosures, live regions only after the visitor
  acts, and contrast checked in both themes.

### Acceptance checks

With the dev server running:

```sh
node tools/shoot.mjs "http://127.0.0.1:5173/?time=2026-12-02T02:00:00Z&lat=4.711&lon=-74.0721" hero.png --theme night
node tools/shoot-all.mjs --target page --layouts wide --themes day,night   # stations × themes, console + palette checks
node tools/check-pixels.mjs <png> --swatch                                  # with dev.html?swatch=1
```

These need Playwright with Chromium, which is not a project dependency. Install it globally or point `NODE_PATH` at it.

## Credits

- Stars: Yale Bright Star Catalogue, 5th revised ed. (Hoffleit & Warren 1991; NASA HEASARC), V ≤ 6.0.
- Constellation figures, names and the Milky Way grid: [Hoshi Stars](https://johnmorrisdotca.github.io/hoshi-stars/) (`@johnmorrisdotca/hoshi-stars`) by
  John Morris, MIT licence (`src/data/LICENSE-hoshi-stars.txt`). That package draws on NASA HEASARC, IRAS/COBE and
  VizieR (CDS, Strasbourg).
- Three.js (MIT), Lenis (MIT).
- Fonts: Fraunces, Instrument Sans and DM Mono from Google Fonts (SIL Open Font License).
- Client logos are trademarks of their owners, shown as one-colour marks.
