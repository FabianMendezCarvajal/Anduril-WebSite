# Anduril website

> **New: the standalone Three.js site lives in [`site/`](site/README.md)** ("the Westward Sky": the West identity drawn
> over the real sky). Build with `cd site && npm install && npm run build`; Netlify picks it up through `netlify.toml`.
> The Squarespace kit below is kept for reference.

Website kit for **Anduril**, an independent consultancy for digital transformation, CRM, data and custom software. The live site is built in Squarespace;
this repository holds the design preview and everything you paste into Squarespace to reproduce it.

```
site/                     Standalone Three.js site (Vite): see site/README.md
netlify.toml              Netlify build settings for site/
preview/index.html        Full design preview (open in a browser). Squarespace target, not a deployable site.
squarespace/
  01-SETUP-GUIDE.md       Step-by-step: plan, palette, fonts, header, pages, form, footer, launch checklist
  02-SITE-MAP.md          Every page and section, mapped to Squarespace 7.1 section and block types
  03-DESIGN-REFERENCES.md What was borrowed from current Awwwards winners, with sources
  copy/                   Paste-ready text for Home, Services, How we work, Platforms, About, Contact
  custom-css.css          Design → Custom CSS (all plans)
  code-injection/         Settings → Advanced → Code Injection (Core plan or higher)
  code-blocks/            HTML components for Code Blocks (all plans, no JavaScript)
  assets/                 The rose as SVG for the header logo, reversed, mono and favicon
```

Start with `squarespace/01-SETUP-GUIDE.md`.

## Design in one paragraph

The site applies Proposal B from the Anduril Visual Identity project, the West: a map-maker's identity. An
eight-point compass rose whose west point is lit in gilt, the wordmark written in Fraunces italic, ivory paper,
pine ink and one line of gilt. Every page is a sheet of the survey, with a frame, ticks and coordinates. The hero holds a working
celestial chart, the sky above the site's coordinates right now with the zodiac, Sun and Moon inside a calendar
ring; services carry legend symbols, each service has its route through the Westward Method (Survey, Chart,
Forge, Launch, Keep, each ending at a signed waypoint), and the field notes
count up. A star sky lies behind every sheet, printed faintly by day and lit by night. A sun and a moon in the header
switch the site between day and night, the pine set reversed. The
language follows: know the ground before you change it, transformation, mapped. Structure borrowed from
current award-winning agency sites (hover list, overlay menu, custom cursor) stays underneath.
