// The director (spec 3, 4, 5.4, 7.4, 7.6): store + scroll sample → the FrameState, once per tick.
//
// It owns every section driver and its timing: the camera traverse (through core/camera-rig.js), the first-load
// intro, the charting sweep (01b), the out-of-register springs and the snap into register (02), the bearing fan and
// its draw-on (03), the method route signed leg by leg from the leg cards and the terrain crossfades (04), the
// meridian ruler (05), the survey hills (07), the rose angle (08, owned by ui/rose-drag.js), the contact legs and the
// Sheet 10 waypoint (09), the footer resolve (F), the gilt slot rule with its 300 ms crossfade, the projected labels,
// and the reduced-motion behaviour (no flights: the station switches at the anchors behind a 250 ms sheet-turn dip;
// no draw-on animations; instant springs).
//
// Usage (main.js, spec 7.8):
//   const director = createDirector({ store, rig });
//   director.planIntro(true);                 // at boot, when the first-load intro will play (else intro = 1)
//   director.startIntro(0.4);                 // once the world has rendered (after the 400 ms canvas fade-in)
//   director.skipIntro();                     // any wheel, touch, key or click
//   each tick: const f = director.frame(t, dt, scroll.sample());
// FrameState extras beyond spec 7.6: `turning` (true while the reduced-motion sheet turn hides the canvas, so main.js
// can toggle #world.is-turning) and `introRunning`.
// The open hero sky panel (store.skyPanelOpen, ui/sky-controls.js; review int-02): while the hero holds, the look
// direction moves to the free band beside the open card on wide (store.skyPanelSx), and on a narrow bottom sheet the
// horizon is lowered to just above the sheet's top (store.skyPanelTop). Both blend out with the 01 → 01b turn (by
// 1 - w) before the rig's damping, which eases them in and out.
// The live time on the sky (spec 4 #2): each turn by the visitor (store.skyTurn, ui/sky-controls.js: a new seq) shows
// one projected label, its text as given ('+3 H · 05:00 · SUN −12°'), just above the horizon while the hero holds
// (index 0, w < 0.5): during a drag at the pointer's x (a pinned x on the horizon line), hanging toward the look point,
// i.e. into the open band and away from an open card; for the slider and the buttons over the look point where the sky
// is open beside the card (wide), else hanging left from just beside the open card (store.skyPanelLeft, medium; on the
// narrow sheet they show none, below). It always stays inside the free band, the viewport less the open card (labels.js
// slide, maxX = store.skyPanelLeft − 12 px): when the side it hangs to does not fit it hangs to the other, and when
// neither fits (a drag ending mid-screen on a phone) it is centred on the pointer and slid along the horizon until it
// fits, with a tick at the pointer's x (review round 2). It is ink, never gilt; under a calm rect, or within 8 px of one
// (calmPad: on a phone it would otherwise read as a third line of the sky note), it drops just below the horizon
// (labels.js calmAlt), and hides when both spots are; the cardinal E yields to it. It holds while a drag is held
// (store.skyTurn.holding) and 1.2 s after the last turn or the drag's release, then gets .is-fading (CSS fades it) and is
// hidden 0.4 s later: two rendered frames, nothing in between. Reduced motion: hidden at 1.2 s, no fade. While the
// narrow bottom sheet is open (store.skyPanelTop > 0), the slider and the buttons show no label: the sheet shows the
// same values live, right below where it would stand (review AD2-09); drags still do.
// The 03 service label stands on the horizon at its marker's bearing, its foot 6 px above the line (a centred label:
// labels.js draws a centre tick down to the horizon; review AD2-08), slid inside the free band (labels.js slide: the
// frame less 8 px, or the page gutter on a phone). The 04 waypoint labels stand at r = 6.3 beside their waypoints.
// They keep off the calm rects and, on wide and medium, off the whole 04 copy column (labels.js calmRects: its route
// tabs and leg cards are opaque but not calm; round 3, review R3V-01), and off the other waypoints' rings (labels.js
// avoid; review R3AD-03). A blocked one hangs to the other side of its anchor (01 SURVEY on a landscape phone), else
// stands right over its ring (labels.js calmAlt with its own world point, the ring's top; its rule runs down to it),
// rising clear of a ring it would cover (above 02 CHART's row at 800 × 600), and hides where none of that fits. The
// active waypoint's label (method.active: the leg card holding the reading line, or the leg hovered, focused or pointed
// at in the figure) gets the class is-active (ink, never gilt; review AD2-06).
// The 07 hill label stands centred 6 px over the far point of the hill's outer ring, its centre tick down to the ring,
// and slides inside the free band where it would run off the screen (the outer hills on a phone; review R3V-02), its
// tick staying at the ring; where that box meets a calm rect (the lede at 1024 × 768, whatever pointed the hill: the
// figure, its row or the keyboard) it hangs right of its anchor instead, its rule down to it (labels.js calmAlt), and
// hides when that is calm too. The Sheet 10 label hides where it would pass under the 09 pine panel during the turn to F
// (labels.js calmHide with the pine rects; review R3AD-06).
// No three.js import and no allocation per frame (label texts are cached strings, rebuilt only when their value
// changes).

import { STATIONS, LAYOUT, SERVICES, sheetBearing, stationAz } from '../world/layout.js';
import { createFrameState, copyCam } from './frame.js';
import { tween, spring, smoothstep, clamp01, easeOutCubic, easeInOutCubic, linear } from './tween.js';

const D2R = Math.PI / 180;
const INTRO_S = 1.6;              // spec 3.3
const TURN_DIP_S = 0.12;          // reduced-motion sheet turn: 120 ms out, swap, 130 ms in (CSS)
const GILT_S = 0.3;               // gilt slot crossfade (half out, half in, so at most one slot is non-zero)
const BEAR_IN_S = 0.6;            // 03 bearing re-ink, easeOutCubic
const BEAR_OUT_S = 0.3;           // 03 bearing restore
const MORPH_S = 0.9;              // 04 tab change terrain crossfade, easeInOutCubic
const MORPH_REDUCED_S = 0.2;
const SCORE_S = 0.3;              // 07 hill heights follow the sliders
const LEG_RATE = 1 / 0.4;         // 09 contact legs per second (400 ms per leg)
const DONE_S = 0.6;               // 09 last leg to the Sheet 10 waypoint
const SIGN_AT = 0.85;             // 04 a leg is signed once the reading line passes 85 % of its card
const LOOP_VH = 0.25;             // 04 the loop draws over this much reading travel after Keep is signed
const SHEET_HORIZON_GAP = 12;     // 01 narrow: CSS px between the horizon and the top of the open sky sheet
const SHEET_SY_MIN = 0.12;        // 01 narrow: the lowest look-point fraction the sheet may ask for
const TURN_HOLD_S = 1.2;          // 01 the live time label holds this long after the last turn of the sky
const TURN_FADE_S = 0.4;          // then fades (CSS, components.css .world-label.is-fading) and is hidden after this
const TURN_CARD_GAP = 12;         // 01 CSS px between that label and the open card's left edge
const TURN_CALM_PAD = 8;          // 01 that label keeps this far from a calm rect (the sky note), CSS px
const HILL_TICK = 6;              // 07 the hill label's foot stands this far above the far point of the hill's outer ring
const WP_ALT_DY = 4;              // 04 a waypoint label at its calmAlt (over its ring) stands this far above the ring's top
const HORIZON_LIFT = 6;           // 03 the service label's foot stands this far above the horizon (its tick's length)

/** Projected label texts (DM Mono, uppercase; components.css .world-label). */
const SERVICE_LABEL = ['TRANSFORMATION', 'CRM', 'DATA & ANALYTICS', 'CUSTOM', 'INTEGRATIONS', 'MANAGED SERVICES'];
const WAYPOINT_LABEL = ['01 SURVEY', '02 CHART', '03 FORGE', '04 LAUNCH', '05 KEEP'];
const HILL_LABEL = ['DATA QUALITY', 'INTEGRATION HEALTH', 'SECURITY & ACCESS', 'ADOPTION', 'REPORTING TRUST'];
const SHEET10_LABEL = 'SHEET 10 · YOUR SURVEY BEGINS';
/** Horizon directions of the cardinal labels (world frame: +X east, -X west). */
const DIR_E = Object.freeze([1, 0, 0]);
const DIR_W = Object.freeze([-1, 0, 0]);

const fmtBearing = (az) => {
  const a = (((Math.round(az * 10) / 10) % 360) + 360) % 360;
  return (a >= 359.95 ? 0 : a).toFixed(1).padStart(5, '0');
};

/**
 * Create the director.
 * @param {{
 *   store: ReturnType<typeof import('./state.js').createStore>,
 *   rig: ReturnType<typeof import('./camera-rig.js').createRig>,
 * }} opts
 * @returns {{
 *   frame: (t: number, dt: number, sample: import('./scroll.js').ScrollSample) => import('./frame.js').FrameState,
 *   planIntro: (on: boolean) => void,
 *   startIntro: (delay?: number) => void,
 *   skipIntro: () => void,
 *   readonly f: import('./frame.js').FrameState,
 *   readonly animating: boolean,
 * }}
 *   animating is true while any director-owned tween, spring or crossfade still moves (the FrameState then changes
 *   from frame to frame, which already keeps world/index.js rendering; main.js may use it for diagnostics).
 */
export function createDirector({ store, rig }) {
  const f = createFrameState();
  f.turning = false;
  f.introRunning = false;
  let t = 0;

  // --- intro (spec 3.3) ---------------------------------------------------------------------------------------------
  let introPlanned = false, introStart = -1, introDone = true;

  // --- reduced-motion sheet turn (spec 3.1) -------------------------------------------------------------------------
  let camIndex = -1, dipT = 0;

  // --- 02 springs (ω = 14, critically damped) ----------------------------------------------------------------------
  const misreg = spring({ omega: 14 }), shear = spring({ omega: 14 }), stall = spring({ omega: 14 });

  // --- 03 bearings ----------------------------------------------------------------------------------------------------
  let bearActive = -1, bearLeaving = false;
  const bearDraw = tween({ value: 0 });

  // --- 04 terrain -----------------------------------------------------------------------------------------------------
  let shownRoute = SERVICES[0], morphFrom = SERVICES[0], morphTo = SERVICES[0];
  const morph = tween({ value: 1 });

  // --- 07 hills -------------------------------------------------------------------------------------------------------
  const scoreT = [0, 1, 2, 3, 4].map((k) => tween({ value: f.survey.scores[k] }));
  const scoreTarget = new Float64Array(5);
  for (let k = 0; k < 5; k++) scoreTarget[k] = f.survey.scores[k];

  // --- 09 contact -----------------------------------------------------------------------------------------------------
  let legs = 0;
  const done = tween({ value: 0 });

  // --- gilt slot ------------------------------------------------------------------------------------------------------
  const gilt = f.gilt;
  gilt.sun = 1; gilt.bearing = 0; gilt.route = 0; gilt.method = 0;
  const SLOTS = ['sun', 'bearing', 'route', 'method'];

  // --- labels (spec 7.6; at most 10 visible) --------------------------------------------------------------------------
  const L = LAYOUT;
  // The 03 service label stands on the horizon over its marker (the horizon point at the marker's bearing; the markers
  // stand just below the horizon), its foot 6 px above the line and a centre tick down to it (review AD2-08: hung
  // 14 px over the marker, it straddled the horizon rule). On a phone the outer markers' labels would run off the
  // screen: it slides inside the free band, its tick staying at the marker's x (labels.js slide).
  const labelService = { id: 'service', text: '', dir: [0, 0, -1], offset: [0, -HORIZON_LIFT], align: [0.5, 1], slide: true, visible: false };
  // The 04 waypoint labels: at r = 6.3 beside their waypoint. They keep off the copy: the calm rects and, in wide and
  // medium, the whole 04 copy column (its route tabs and leg cards are opaque but not calm; round 3, review R3V-01:
  // past the hold 01 SURVEY slid under the leg cards), and off the other waypoints' rings (avoid; review R3AD-03). A
  // blocked label hangs to the other side of its anchor (01 SURVEY on a landscape phone), else stands right over its
  // ring (calmAlt: its foot 6 px over the ring's top, its rule down to it), rising clear of a ring it would cover (above
  // 02 CHART's row on medium widths), and hides where none of that fits (the HTML ledger names it). The active
  // waypoint's label is marked (is-active, ink, never gilt; review AD2-06).
  const wpRing = WAYPOINT_LABEL.map(() => [0, L.INSTRUMENT_Y, 0]);
  const copyColumn = [{ x0: -1e5, y0: -1e5, x1: -1e5, y1: 1e5 }];   // x1 set per frame (empty: x1 <= x0)
  const labelWaypoints = WAYPOINT_LABEL.map((text, k) => ({
    id: `wp${k}`, text, world: [0, L.INSTRUMENT_Y, 0], visible: false, signed: false, className: '',
    calmHide: true, calmRects: copyColumn, avoid: wpRing.filter((_, j) => j !== k),
    calmAlt: { world: [0, L.INSTRUMENT_Y, 0], offset: [0, -WP_ALT_DY], align: [0, 1] },
  }));
  // The 07 hill label: centred over the far point of the hill's outer ring; slid inside the free band where it would
  // run off the screen (the outer hills on a phone; review R3V-02), its tick staying at the ring; under a calm rect it
  // hangs right of the point instead, its rule down to it (calmAlt).
  const labelHill = {
    id: 'hill', text: '', world: [0, 0, 0], offset: [0, -HILL_TICK], align: [0.5, 1], slide: true, visible: false,
    calmHide: true, calmAlt: { offset: [0, -HILL_TICK], align: [0, 1] },
  };
  // The Sheet 10 label hides where it would slide under the 09 pine panel during the turn to F (calmHide with the pine
  // rects; review R3AD-06).
  const labelSheet10 = {
    id: 'sheet10', text: SHEET10_LABEL, world: [-L.CONTACT.end, 0.02, 0], offset: [0, -16], align: [0.5, 1], visible: false, gilt: false,
    calmHide: true, calmRects: null,
  };
  // The cardinal letter over the horizon mark the view faces: E in the hero, W at 09, where the long gilt point and its
  // resting bearing aim at it (review art-06). A bare DM Mono letter (components.css .world-label.is-cardinal). It
  // gives way under a calm rect (labels.js calmHide): the hero's sky note at medium widths, the buttons on landscape phones;
  // and it yields to the live time label (labels.js yields), which comes before it.
  const labelCardinal = { id: 'cardinal', text: 'E', dir: DIR_E, offset: [0, -6], align: [0.5, 1], className: 'is-cardinal', flip: false, calmHide: true, yields: true, visible: false };
  // The live time while the visitor turns the sky (spec 4 #2): above the horizon, or just below it near a calm rect
  // (there, among the ruler's ticks, its slip is opaque: components.css .is-turn.is-alt), kept inside the free band
  // (slide, maxX).
  const labelTurn = {
    id: 'turn', text: '', dir: DIR_E, x: NaN, offset: [0, -6], align: [0, 1], className: 'is-turn', slide: true, maxX: NaN,
    calmHide: true, calmAlt: { offset: [0, 8], align: [0, 0] }, calmPad: TURN_CALM_PAD, visible: false,
  };
  let turnSeq = 0, turnAt = -Infinity;
  f.labels = [labelService, ...labelWaypoints, labelHill, labelSheet10, labelTurn, labelCardinal];
  let labelSide = 0;
  const serviceText = new Array(6).fill('');
  let hillTextK = -1, hillTextV = -1;

  /** Recompute the side-dependent label anchors and texts (spec 2.11, 2.12, 3.7). */
  function layoutLabels(s) {
    labelSide = s;
    // The ring's top on screen: its far point from the 04 camera, which looks along the station's azimuth.
    const az4 = stationAz(STATIONS[4], s) * D2R, fx = Math.sin(az4), fz = -Math.cos(az4), rr = L.WAYPOINT_SIZE;
    for (let k = 0; k < 5; k++) {
      const az = (90 + s * 45 * k) * D2R, r = L.WAYPOINT_LABEL_R, rw = L.WAYPOINT_R;
      const w = labelWaypoints[k].world, a = labelWaypoints[k].calmAlt.world, g = wpRing[k];
      w[0] = r * Math.sin(az); w[1] = L.INSTRUMENT_Y; w[2] = -r * Math.cos(az);
      g[0] = rw * Math.sin(az); g[1] = L.INSTRUMENT_Y; g[2] = -rw * Math.cos(az);
      a[0] = g[0] + rr * fx; a[1] = L.INSTRUMENT_Y; a[2] = g[2] + rr * fz;
    }
    for (let k = 0; k < 6; k++) {
      serviceText[k] = `${SERVICE_LABEL[k]} · ${fmtBearing(sheetBearing(3, s) + (k - 2.5) * L.SERVICE_STEP_DEG)}°`;
    }
  }

  /** The horizon direction at service k's bearing (its marker stands just below it). */
  function serviceDir(k, s, out) {
    const az = (sheetBearing(3, s) + (k - 2.5) * L.SERVICE_STEP_DEG) * D2R;
    out[0] = Math.sin(az); out[1] = 0; out[2] = -Math.cos(az);
  }

  function hillAnchor(k, s, score, out) {
    // The anchor is the far point of the hill's outer ring (screen-up from the camera behind the rose); the label stands
    // 6 px above it, its centre tick down to the ring.
    const H = L.HILLS;
    const az = (sheetBearing(7, s) + (k - 2) * H.stepDeg) * D2R;
    const ring = score > H.interval ? H.sigma * Math.sqrt(2 * Math.log(score / H.interval)) : 0.3;
    const r = H.r + ring;
    out[0] = r * Math.sin(az); out[1] = 0; out[2] = -r * Math.cos(az);
  }

  // --- helpers ----------------------------------------------------------------------------------------------------------
  /** Move the gilt slot toward `target`: the old slot fades out over 150 ms, then the new one fades in over 150 ms. */
  function stepGilt(target, dt, instant) {
    if (instant) { for (let i = 0; i < SLOTS.length; i++) gilt[SLOTS[i]] = SLOTS[i] === target ? 1 : 0; return; }
    const d = dt / (GILT_S * 0.5);
    let othersOn = false;
    for (let i = 0; i < SLOTS.length; i++) {
      const k = SLOTS[i];
      if (k === target) continue;
      if (gilt[k] > 0) { gilt[k] = Math.max(0, gilt[k] - d); if (gilt[k] > 0) othersOn = true; }
    }
    if (!othersOn) gilt[target] = Math.min(1, gilt[target] + d);
  }

  let animating = false;

  function frame(tNow, dt, S) {
    t = tNow;
    const st = store.get();
    const reduced = !!st.reducedMotion;
    const s = rig.side;
    if (s !== labelSide) layoutLabels(s);

    f.t = tNow; f.dt = dt;
    f.layout = S.layout;
    f.reducedMotion = reduced;
    animating = false;

    // --- index, w, p (with the reduced-motion sheet turn) -----------------------------------------------------------
    if (camIndex < 0 || !reduced) { camIndex = S.index; dipT = 0; f.turning = false; }
    else if (S.index !== camIndex) {
      f.turning = true;
      dipT += dt;
      if (dipT >= TURN_DIP_S) { camIndex = S.index; dipT = 0; f.turning = false; }
      animating = true;
    } else { dipT = 0; f.turning = false; }
    const idx = camIndex;
    const same = idx === S.index;
    const w = reduced || !same ? 0 : S.w;
    const p = same ? S.p : idx < S.index ? 1 : 0;
    const turn = same ? S.turn : idx < S.index ? 1 : 0;
    f.index = idx; f.w = w; f.p = p;

    // --- camera and readout (spec 2.13) -----------------------------------------------------------------------------
    const target = rig.sample(idx, w, S);
    if (idx === 0 && st.skyPanelOpen) {
      const k = 1 - w;
      if (S.layout === 'wide' && st.skyPanelSx > 0) target.sx += (st.skyPanelSx - target.sx) * k;
      else if (S.layout === 'narrow' && st.skyPanelTop > 0 && S.vh > 0) {
        // The horizon sits tan(pitch) / (2 tan(fov / 2)) of the height below the look point.
        const below = Math.tan(target.pitch * D2R) / (2 * Math.tan(target.fov * D2R * 0.5));
        const sy = Math.max(SHEET_SY_MIN, Math.min(target.sy, (st.skyPanelTop - SHEET_HORIZON_GAP) / S.vh - below));
        target.sy += (sy - target.sy) * k;
      }
    }
    copyCam(f.cam, rig.damp(target, dt));
    if (rig.moving) animating = true;
    const c = st.contact;
    const contactDone = !!(c && c.done);
    f.sheet = contactDone && idx >= 9 ? '10' : STATIONS[idx].sheet;
    f.readout = rig.readout(f.cam, f.sheet);

    // --- theme, focus, rose -------------------------------------------------------------------------------------------
    f.night = st.night;
    f.starHover = st.starFocus >= 0 ? st.starFocus : -1;
    f.rose.angle = st.rose ? st.rose.angle : 0;

    // --- intro (spec 3.3) ---------------------------------------------------------------------------------------------
    if (!introDone && introStart >= 0) {
      const v = clamp01((t - introStart) / INTRO_S);
      f.intro = v;
      if (v >= 1) { introDone = true; f.introRunning = false; } else { f.introRunning = true; animating = true; }
    } else {
      f.intro = introDone ? 1 : 0;
      f.introRunning = false;
    }

    // --- rects ----------------------------------------------------------------------------------------------------------
    f.calm = S.calm;
    f.pine = S.pine;
    f.plates = S.plates;

    // --- 01b: the ground gets charted (spec 3.5) -------------------------------------------------------------------
    if (reduced) f.charted = idx >= 1 ? L.CHART_R_MAX : 0;
    else f.charted = idx === 0 ? 0 : idx === 1 ? L.CHART_R_MAX * smoothstep(0.30, 0.80, p) : L.CHART_R_MAX;

    // --- 02: out of register, then one map (spec 3.6) ---------------------------------------------------------------
    let tm = 0, ts = 0, tst = 0;
    if (idx === 2 && turn < 0.5) {                       // before A3 - W2/2: the snap into register
      const sym = st.symptom | 0;
      if (sym === 1) tm = 1;
      else if (sym === 2) { tm = 0.15; ts = 1; }
      else if (sym === 3) { tm = 0.15; tst = 1; }
      else tm = smoothstep(0.15, 0.65, p);
    }
    misreg.target = tm; shear.target = ts; stall.target = tst;
    if (reduced) { misreg.set(tm); shear.set(ts); stall.set(tst); }
    else { misreg.step(dt); shear.step(dt); stall.step(dt); }
    if (misreg.active || shear.active || stall.active) animating = true;
    f.misreg = misreg.value < 1e-4 ? 0 : misreg.value;
    f.shear = shear.value < 1e-4 ? 0 : shear.value;
    f.stall = stall.value < 1e-4 ? 0 : stall.value;

    // --- 03: six bearings, one map (spec 3.7) -----------------------------------------------------------------------
    const B = f.bearings;
    B.alpha = idx === 2 ? w : idx === 3 ? 1 - w : 0;
    const hover = st.hoverService | 0, open = st.openService | 0;
    const want = hover >= 0 ? hover : open >= 0 ? open : -1;
    if (want >= 0) {
      if (want !== bearActive) {
        bearActive = want; bearLeaving = false;
        bearDraw.set(0);
        bearDraw.to(1, reduced ? 0 : BEAR_IN_S, easeOutCubic);
      } else if (bearLeaving) {
        bearLeaving = false;
        bearDraw.to(1, reduced ? 0 : BEAR_IN_S * (1 - bearDraw.value), easeOutCubic);
      }
    } else if (bearActive >= 0) {
      if (!bearLeaving) { bearLeaving = true; bearDraw.to(0, reduced ? 0 : BEAR_OUT_S, linear); }
      if (!bearDraw.active && bearDraw.value <= 0) { bearActive = -1; bearLeaving = false; }
    }
    bearDraw.step(dt);
    if (bearDraw.active) animating = true;
    if (bearActive >= 0 && !bearDraw.active && bearDraw.value <= 0 && bearLeaving) { bearActive = -1; bearLeaving = false; }
    B.active = bearActive;
    for (let k = 0; k < 6; k++) B.draw[k] = k === bearActive ? bearDraw.value : 0;

    // --- 04: sign the waypoint (spec 3.8) ---------------------------------------------------------------------------
    const M = f.method;
    M.alpha = idx === 3 ? w : idx === 4 ? 1 - w : 0;
    const yv = S.reading - S.scroll;                     // the reading line in viewport px
    let scrollActive = -1, progress = 0, signedCount = 0, drawnCount = 0;
    const nLegs = S.legCount;
    for (let k = 0; k < 5; k++) {
      if (k >= nLegs) { M.signed[k] = 0; continue; }
      const r = S.legs[k], h = Math.max(1, r.y1 - r.y0);
      const frac = clamp01((yv - r.y0) / (SIGN_AT * h));
      const signed = frac >= 1 ? 1 : 0;
      M.signed[k] = signed;
      signedCount += signed;
      if (yv >= r.y0 && yv < r.y1) scrollActive = k;
      if (signed || (yv >= r.y0 && yv < r.y1)) drawnCount = k + 1;
      progress += frac;
    }
    const legFocus = st.legFocus >= 0 && idx === 4 ? st.legFocus : -1;
    M.active = legFocus >= 0 ? legFocus : idx === 4 ? scrollActive : -1;
    let loop = 0;
    if (nLegs === 5) {
      const r = S.legs[4];
      const signLine = r.y0 + SIGN_AT * (r.y1 - r.y0);
      loop = clamp01((yv - signLine) / (LOOP_VH * S.vh));
    }
    if (reduced) {                                       // no draw-on: legs appear whole as they turn on
      M.progress = drawnCount / 5;
      M.loop = signedCount === 5 ? 1 : 0;
    } else {
      M.progress = clamp01(progress / 5);
      M.loop = loop;
    }

    // Terrain: base → the selected route with the 03 → 04 turn, back to base with the 04 → 05 turn; a tab change
    // crossfades route → route over 900 ms (200 ms reduced) while the instrument never moves.
    const scrollMix = idx === 3 ? w : idx === 4 ? 1 - w : 0;
    const routeId = SERVICES[st.route | 0] || SERVICES[0];
    if (routeId !== morphTo) {
      if (scrollMix > 0.999 && !reduced) {
        morphFrom = morph.active ? (morph.value < 0.5 ? morphFrom : morphTo) : shownRoute;
        morphTo = routeId;
        morph.set(0);
        morph.to(1, MORPH_S, easeInOutCubic);
      } else if (scrollMix > 0.999) {
        morphFrom = shownRoute; morphTo = routeId;
        morph.set(0);
        morph.to(1, MORPH_REDUCED_S, linear);
      } else {
        morphFrom = morphTo = shownRoute = routeId;
        morph.set(1);
      }
    }
    morph.step(dt);
    if (morph.active) {
      animating = true;
      f.terrain.a = morphFrom; f.terrain.b = morphTo; f.terrain.mix = morph.value;
    } else {
      shownRoute = morphTo;
      f.terrain.a = 'base'; f.terrain.b = shownRoute; f.terrain.mix = scrollMix;
    }

    // --- 05: the noon line (spec 3.9) --------------------------------------------------------------------------------
    if (reduced) f.meridian = idx === 5 ? 1 : 0;
    else f.meridian = idx === 5 ? smoothstep(0, 0.35, p) * (1 - w) : 0;

    // --- 07: survey rings (spec 3.11) --------------------------------------------------------------------------------
    const V = f.survey;
    V.mix = idx === 6 ? w : idx === 7 ? 1 - w : 0;
    const sv = st.survey;
    if (sv && sv.scores) {
      for (let k = 0; k < 5; k++) {
        const target = +sv.scores[k] || 0;
        if (target !== scoreTarget[k]) { scoreTarget[k] = target; scoreT[k].to(target, reduced ? 0 : SCORE_S, easeOutCubic); }
        V.scores[k] = scoreT[k].step(dt);
        if (scoreT[k].active) animating = true;
      }
      V.focus = sv.focus >= 0 && sv.focus <= 4 ? sv.focus : -1;
    }

    // --- 09: your route west (spec 3.13) -----------------------------------------------------------------------------
    const K = f.contact;
    K.alpha = idx === 8 ? w : idx >= 9 ? 1 : 0;
    let valid = 0;
    if (c && c.valid) for (let k = 0; k < 5; k++) if (c.valid[k]) valid++;
    if (reduced) legs = valid;
    else if (legs !== valid) {
      const d = LEG_RATE * dt;
      legs = legs < valid ? Math.min(valid, legs + d) : Math.max(valid, legs - d);
      animating = true;
    }
    K.legs = legs;
    if (contactDone && done.value < 1 && !done.active) done.to(1, reduced ? 0 : DONE_S, linear);
    if (!contactDone && done.value > 0) done.set(0);
    done.step(dt);
    if (done.active) animating = true;
    K.done = done.value;
    K.symbol = c && Number.isFinite(c.symbol) ? c.symbol : 6;

    // --- F: resolve to the mark (spec 3.14) --------------------------------------------------------------------------
    f.footer = idx === 9 ? w : idx === 10 ? 1 : 0;

    // --- the gilt slot (spec 1.2, 7.6) -------------------------------------------------------------------------------
    const near = w >= 0.5 ? idx + 1 : idx;
    let slot = 'sun';
    if (near === 3 && bearActive >= 0) slot = 'bearing';
    else if (near === 4) slot = 'method';
    else if (near === 9 && (legs > 0 || K.done > 0)) slot = 'route';
    stepGilt(slot, dt, reduced);
    for (let i = 0; i < SLOTS.length; i++) { const g = gilt[SLOTS[i]]; if (g > 0 && g < 1) animating = true; }

    // --- labels -----------------------------------------------------------------------------------------------------------
    const visBear = bearActive >= 0 && B.alpha > 0.5 && bearDraw.value > 0.2;
    labelService.visible = visBear;
    if (visBear) {
      labelService.text = serviceText[bearActive];
      serviceDir(bearActive, s, labelService.dir);
    }
    const visWp = M.alpha > 0.5;
    copyColumn[0].x1 = visWp && S.layout !== 'narrow' && S.copyRights[4] > 0 ? S.copyRights[4] : -1e5;
    for (let k = 0; k < 5; k++) {
      labelWaypoints[k].visible = visWp;
      labelWaypoints[k].signed = M.signed[k] > 0.5;
      labelWaypoints[k].className = M.active === k ? 'is-active' : '';
    }
    const hf = V.focus;
    const visHill = hf >= 0 && V.mix > 0.5;
    labelHill.visible = visHill;
    if (visHill) {
      const v = Math.round(V.scores[hf]);
      if (hf !== hillTextK || v !== hillTextV) { hillTextK = hf; hillTextV = v; labelHill.text = `${HILL_LABEL[hf]} · ${v}`; }
      hillAnchor(hf, s, V.scores[hf], labelHill.world);
    }
    labelSheet10.visible = idx >= 9 && K.done > 0.95 && f.footer < 0.3;
    labelSheet10.gilt = false;
    labelSheet10.calmRects = f.pine;
    // The live time on the sky: placed when a turn comes in, then held, faded and hidden by the clock alone.
    const turnSt = st.skyTurn;
    if (turnSt && turnSt.seq !== turnSeq && !(turnSt.x >= 0) && st.skyPanelOpen && st.skyPanelTop > 0) {
      // The slider or a button with the narrow sheet open: the sheet shows the same values live, right under where
      // the label would stand (review AD2-09), so no label; one still up from a drag goes too.
      turnSeq = turnSt.seq;
      turnAt = -Infinity;
    } else if (turnSt && turnSt.seq !== turnSeq) {
      turnSeq = turnSt.seq;
      turnAt = t;
      labelTurn.text = turnSt.text;
      let x = NaN, ax = 0.5;                             // over the look point (where the E stands)
      if (turnSt.x >= 0) { x = turnSt.x; ax = x > f.cam.sx * S.vw ? 1 : 0; }
      else if (st.skyPanelLeft > 0 && !(st.skyPanelSx > 0)) { x = st.skyPanelLeft - TURN_CARD_GAP; ax = 1; }
      labelTurn.x = x;
      labelTurn.align[0] = ax;
      labelTurn.calmAlt.align[0] = ax;
      labelTurn.maxX = st.skyPanelLeft > 0 ? st.skyPanelLeft - TURN_CARD_GAP : NaN;
    }
    if (turnSt && turnSt.holding) turnAt = t;            // a held drag keeps it up; the hold counts from the release
    const turnAge = t - turnAt;
    labelTurn.visible = idx === 0 && w < 0.5 && turnAge < TURN_HOLD_S + (reduced ? 0 : TURN_FADE_S);
    labelTurn.className = labelTurn.visible && turnAge >= TURN_HOLD_S ? 'is-turn is-fading' : 'is-turn';
    // Cardinal letter: E while the hero holds (after the intro), W while 09 holds; the Sheet 10 label takes its place.
    if (idx === 0 && w < 0.5 && f.intro >= 1) { labelCardinal.text = 'E'; labelCardinal.dir = DIR_E; labelCardinal.visible = true; }
    else if (idx === 9 && f.footer < 0.3 && !labelSheet10.visible) { labelCardinal.text = 'W'; labelCardinal.dir = DIR_W; labelCardinal.visible = true; }
    else labelCardinal.visible = false;

    return f;
  }

  return {
    frame,
    planIntro(on) {
      introPlanned = !!on;
      introDone = !introPlanned;
      introStart = -1;
      f.intro = introDone ? 1 : 0;
    },
    startIntro(delay = 0) {
      if (!introPlanned || introDone) return;
      introStart = t + Math.max(0, delay);
    },
    skipIntro() {
      if (introDone) return;
      introDone = true;
      introPlanned = false;
      f.intro = 1;
    },
    get f() { return f; },
    get animating() { return animating; },
  };
}
