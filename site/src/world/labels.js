// Projected HTML labels (spec 1.2 "Type and HTML", 5.3, 7.3, 7.6): the handful of DM Mono labels that sit on the 3D
// scene (`CRM · 132.0°`, `01 SURVEY`, `DATA QUALITY · 41`, `SHEET 10 · YOUR SURVEY BEGINS`, …) are DOM elements in
// #world-labels, never textures. This module keeps a small pool of absolutely positioned elements and, on every
// rendered frame, projects each requested anchor (a world point on the ground or a world direction in the sky) with the
// current camera and moves its element there.
//
// Contract (world/index.js): createLabels(ctx, el) is called once; labels.update(f) runs on every rendered frame after
// the camera is applied, and reads f.labels (LabelSpec[], spec 7.6) itself. A LabelSpec is
//   { id, text, world?: [x,y,z] | dir?: [x,y,z], offset?: [dx,dy], visible }
// with these optional extras: signed (adds .is-signed: the CSS tick of a signed waypoint), gilt (adds .is-gilt),
// className (extra classes), align: [ax, ay] (the point of the label box placed on the anchor, as fractions of its own
// size; default [0, 1] = bottom-left, so the label's left rule rises from the anchor; ax 1 hangs the label to the left,
// its rule on the right edge: class is-flip), flip (default true), width / height (CSS px hints for the edge flip),
// x (viewport CSS px: pins the anchor's x, while world / dir still give its y and visibility; with a horizontal dir that
// is a point on the horizon line, which is level on screen because the camera never rolls), slide and maxX (below),
// calmHide, calmAlt and calmPad (below), and yields (below).
// set(id, spec) / hide(id) add or remove labels outside the FrameState (they are drawn after f.labels and request a
// frame through ctx.invalidate()).
//
// Rules: at most 10 labels are shown; a label is hidden when its anchor is behind the camera, off the canvas, or (for a
// sky direction) below the horizon; elements are reused by id, so a label keeps its element while it stays up; DOM
// writes happen only on change (text, classes, visibility) and transforms are written only when the label moved by more
// than 0.25 px. No layout is read and nothing is allocated per frame except the transform strings of labels that moved.
// Edges: a label that would run past the viewport edge flips to the other side of its anchor (offset and alignment
// mirrored); one that then hangs to the left of its anchor gets the class is-flip. Its size is estimated from the text
// length in the .world-label type (DM Mono 10.5 px, .14em tracking), or given as spec.width, so no layout is read;
// flip: false turns this off.
// Sliding (spec 4 #2, round 2): a spec with slide: true is kept inside the free band [8 px, min(viewport width − 8 px,
// maxX)] (maxX: viewport CSS px, e.g. just left of an open card) instead of the edge flip: it hangs to the side its align
// asks for when that side fits, else to the other side, and when neither fits (a 250 px label beside a pointer in the
// middle of a phone) it is centred on its anchor and slid along its line until it fits. A slid label (class is-slid)
// has no side rule, since that would mark the wrong point: a short tick at the anchor's x runs from its box to the
// anchor's y instead (--anchor-dx from the box's centre, --tick, is-tick-up when it rises from the box's top).
// Centred labels (round 3, review AD2-07): a label placed with align x 0.5 and not slid (the 03 service label, the 07
// hill label, the Sheet 10 label, the live time label over the look point) gets the class is-centred and the same tick,
// at its centre, instead of a side rule that would mark nothing.
// Collisions (review resp-02): labels are placed in candidate order (the FrameState's first). When a label's estimated
// box overlaps one placed before it (by more than 1 px), one of the two moves up so its foot sits 2 px above the other's head (below it
// instead when that would leave the viewport): the new label, unless its rule (the edge at its anchor) runs through the
// other label's box while the other's rule does not run through its own; then the earlier label moves and the new one
// keeps its place (unless the earlier label would then overlap a third one). A moved label's rule keeps running to its
// anchor as a leader below (or above) its box: the class has-leader (plus is-leader-up) and the custom property --leader
// (CSS px), drawn by components.css beneath the other labels. Choosing the label whose leader stays clear means no
// leader crosses the label it cleared. This happens where the bezel is small, e.g. 04's waypoint labels on a landscape
// phone, where 03 FORGE's anchor lies under 02 CHART (round 2: the stacked label's rule no longer reached its
// waypoint). Centred labels (align x 0.5) have no rule at their anchor and get no leader.
// Known limit (round 3, v2-forge-568): on the smallest landscape phone (568 × 320) the bezel is too small for a clean
// layout. 02 CHART's anchor lies under 01 SURVEY's box and 03 FORGE's under 02 CHART's, so SURVEY rises over CHART and
// FORGE must rise too: CHART cannot rise over FORGE, since SURVEY already holds the row above and the header the one
// above that, and a label below its anchor would cover the waypoints. FORGE's 23 px leader then passes under CHART's
// slip (it paints beneath the others). Every rule still reaches its anchor. From 600 × 338 up the layout is clean (boxes
// that only touch, within 1 px, no longer count as overlapping: at 600 × 338 and 620 × 350 01 SURVEY and 02 CHART did).
// Calm rects (final regression pass): a spec with calmHide: true is hidden while its estimated box overlaps one of the
// FrameState's calm rects (f.calm, viewport CSS px). The cardinal E uses it: on medium widths under about 860 px it
// otherwise lands on the end of the hero's sky note, and on landscape phones between the hero's buttons. With calmAlt:
// { world?, offset, align } such a label first tries that second placement (e.g. below the horizon instead of above it;
// with world, at another anchor) and is hidden only when both lie under a calm rect; at its calmAlt it gets the class
// is-alt. The live time label of "Turn the sky" (spec 4 #2) uses it, where the hero's sky note sits just above the
// horizon; so does the 07 hill label (it hangs right of its anchor instead of centred over it, review round 2: at
// 1024 × 768 the centred label of hills 0 and 1 printed over the lede), and so do the 04 waypoint labels (round 3: on
// medium widths the anchor of 01 SURVEY lies inside the copy column, so its label stands right over its waypoint, its
// rule down to the ring, and hides where the waypoint itself is under the copy). calmPad (CSS px) makes a calm rect
// count from that far around it: the time label keeps 8 px from the sky note, so on a phone it never reads as a third
// line of the note.
// Yielding (spec 4 #2): a spec with yields: true gives way to the labels placed before it: while its box overlaps one of
// them it is hidden (its element given back) instead of either label moving. The cardinal E yields to the live time
// label, which comes before it in f.labels and takes the horizon while the visitor turns the sky.

/** Most labels shown at once (spec 5.3). */
export const MAX_VISIBLE = 10;
/** Pool size: world/index.js watches the first 12 entries of f.labels. */
export const POOL_SIZE = 12;
/** Transforms are rewritten only when a label moved by more than this, CSS px. */
const MOVE_EPS = 0.25;
/** A sky label is hidden below this altitude (sin of -0.5°, where the sky ink has faded out). */
const SKY_MIN_Y = -0.0088;
/** Estimated label box for the edge flip (components.css .world-label): advance per character, padding, height. */
const CHAR_PX = 7.8;
const PAD_PX = 16;
const LINE_PX = 21;
/** Labels flip away from an edge closer than this, CSS px. */
const EDGE_PX = 8;
/** Gap between two labels stacked to avoid an overlap, CSS px. */
const STACK_GAP = 2;
/** Estimated boxes that overlap by no more than this count as touching, CSS px (the 21 px estimate is 0.3 px taller
 *  than the slip, so two slips stacked edge to edge, e.g. 01 SURVEY under 02 CHART at 620 × 350, would else collide). */
const TOUCH_PX = 1;
/** At most this many stacking moves per label and frame (the label set is small). */
const STACK_TRIES = 4;

const BASE_CLASS = 'world-label';

/** Does a box from `left`, `w` wide, lie inside [lo, hi]? */
const inBand = (left, w, lo, hi) => left >= lo && left + w <= hi;

/**
 * Create the label layer.
 * @param {import('./index.js').WorldContext} ctx  needs ctx.projectPoint and ctx.projectDir (viewport CSS px)
 * @param {HTMLElement} el  #world-labels (position: fixed; inset: 0)
 * @returns {{
 *   update: (f: import('../core/frame.js').FrameState) => void,
 *   set: (id: string, spec: object) => void,
 *   hide: (id: string) => void,
 *   readonly shown: number,
 *   dispose: () => void,
 * }}
 */
export function createLabels(ctx, el) {
  if (!el) throw new Error('createLabels: the labels element is required');
  const doc = el.ownerDocument || document;

  /**
   * @typedef {object} Slot
   * @property {HTMLElement} el
   * @property {string|null} id     the label it showed last (kept while hidden, so it comes back to the same element)
   * @property {string} text
   * @property {number} x
   * @property {number} y
   * @property {number} ax
   * @property {number} ay
   * @property {boolean} shown
   * @property {number} used        frame number of its last use
   * @property {boolean} signed
   * @property {boolean} gilt
   * @property {string} extra
   * @property {boolean} flipped     hangs to the left of its anchor (class is-flip)
   * @property {number} lead        leader length written to --leader (0: none)
   * @property {boolean} leadUp      the leader rises from the box's top (the label moved below its anchor)
   * @property {boolean} slid        centred and slid along its line (class is-slid: a tick at the anchor, no rule)
   * @property {boolean} centred     centred on its anchor, not slid (class is-centred: the same tick, no rule)
   * @property {boolean} ticked      slid or centred (--tick and --anchor-dx written)
   * @property {number} tick        that tick's length (--tick), CSS px
   * @property {boolean} tickUp      the tick rises from the box's top
   * @property {number} adx         the anchor's x from the box's centre (--anchor-dx), CSS px
   * @property {boolean} alt         placed at its calmAlt (class is-alt)
   */
  /** @type {Slot[]} */
  const slots = [];

  // Labels set outside the FrameState: parallel arrays (no Map iteration per frame).
  const manualIds = [];
  const manualSpecs = [];

  // Per-frame scratch (fixed size, reused).
  const candSpec = new Array(MAX_VISIBLE).fill(null);
  const candX = new Float64Array(MAX_VISIBLE);
  const candY = new Float64Array(MAX_VISIBLE);
  const candSlot = new Int16Array(MAX_VISIBLE);
  // Placement of each candidate (scratch): anchor point after the offset, alignment, flip and the estimated box.
  const plX = new Float64Array(MAX_VISIBLE), plY = new Float64Array(MAX_VISIBLE);
  const plAx = new Float64Array(MAX_VISIBLE), plAy = new Float64Array(MAX_VISIBLE);
  const plFlip = new Uint8Array(MAX_VISIBLE);
  const plSlid = new Uint8Array(MAX_VISIBLE);   // centred and slid inside the free band (slide: true)
  const plAlt = new Uint8Array(MAX_VISIBLE);    // placed at its calmAlt (class is-alt)
  const boxL = new Float64Array(MAX_VISIBLE), boxT = new Float64Array(MAX_VISIBLE);
  const boxW = new Float64Array(MAX_VISIBLE), boxH = new Float64Array(MAX_VISIBLE);
  const plY0 = new Float64Array(MAX_VISIBLE);   // the anchor point's y before any stacking move (the leader's end)
  const proj = { x: 0, y: 0, visible: false };
  let frameNo = 0;
  let shown = 0;
  let disposed = false;

  function makeSlot() {
    const e = doc.createElement('div');
    e.className = BASE_CLASS;
    e.hidden = true;
    // Layout-critical properties inline, so the layer works with or without the site stylesheet (dev harness).
    const s = e.style;
    s.position = 'absolute';
    s.left = '0';
    s.top = '0';
    s.whiteSpace = 'nowrap';
    s.pointerEvents = 'none';
    el.appendChild(e);
    const slot = {
      el: e, id: null, text: '', x: NaN, y: NaN, ax: 0, ay: 1, shown: false, used: 0,
      signed: false, gilt: false, extra: '', flipped: false, lead: 0, leadUp: false,
      slid: false, centred: false, ticked: false, tick: 0, tickUp: false, adx: 0, alt: false,
    };
    slots.push(slot);
    return slot;
  }

  /**
   * Project a spec's anchor into proj. Returns false when the label cannot be shown this frame.
   * @param {object} spec
   */
  function project(spec) {
    if (!spec || spec.visible === false || spec.text == null || spec.text === '') return false;
    const w = spec.world, d = spec.dir;
    if (w && w.length >= 3) {
      ctx.projectPoint(w[0], w[1], w[2], proj);
    } else if (d && d.length >= 3) {
      if (d[1] < SKY_MIN_Y) return false;
      ctx.projectDir(d, proj);
    } else {
      return false;
    }
    const px = spec.x;
    if (typeof px === 'number' && px === px) {   // a pinned x (NaN: none)
      if (px < 0 || px > ctx.view.w) return false;
      proj.x = px;
    }
    return proj.visible && proj.x === proj.x && proj.y === proj.y;   // (NaN-safe)
  }

  /** Add a spec to this frame's candidates (first come, first served, up to MAX_VISIBLE; duplicate ids skipped). */
  function consider(spec, n) {
    if (n >= MAX_VISIBLE || !project(spec)) return n;
    for (let i = 0; i < n; i++) if (candSpec[i].id === spec.id) return n;
    candSpec[n] = spec;
    candX[n] = proj.x;
    candY[n] = proj.y;
    candSlot[n] = -1;
    return n + 1;
  }

  /**
   * Place candidate k: offset and alignment (the spec's, or those of `alt`, its calmAlt), mirrored away from a viewport
   * edge the label would cross (or, with slide, kept inside the free band), and its estimated box (no layout read).
   * An alt with its own world point moves the anchor there (candX / candY); false when that point cannot be shown.
   */
  function place(k, alt) {
    const spec = candSpec[k];
    const aw = alt && alt.world;
    if (aw && aw.length >= 3) {
      ctx.projectPoint(aw[0], aw[1], aw[2], proj);
      if (!proj.visible || proj.x !== proj.x || proj.y !== proj.y) return false;
      candX[k] = proj.x; candY[k] = proj.y;
    }
    plAlt[k] = alt ? 1 : 0;
    const al = (alt || spec).align, o = (alt || spec).offset;
    let ax = al ? +al[0] || 0 : 0, ay = al ? (al[1] == null ? 1 : +al[1] || 0) : 1;
    let dx = o ? +o[0] || 0 : 0, dy = o ? +o[1] || 0 : 0;
    const bw = spec.width > 0 ? spec.width : String(spec.text).length * CHAR_PX + PAD_PX;
    const bh = spec.height > 0 ? spec.height : LINE_PX;
    const vw = ctx.view.w, vh = ctx.view.h, ox = candX[k];
    if (spec.flip !== false) {
      const left = ox + dx - ax * bw, top = candY[k] + dy - ay * bh;
      if (!spec.slide && ((left + bw > vw - EDGE_PX && ax < 0.5) || (left < EDGE_PX && ax > 0.5))) { ax = 1 - ax; dx = -dx; }
      if ((top < EDGE_PX && ay > 0.5) || (top + bh > vh - EDGE_PX && ay < 0.5)) { ay = 1 - ay; dy = -dy; }
    }
    let slid = 0;
    if (spec.slide) {
      // The free band: the viewport less its edges, and less whatever lies right of maxX (an open card).
      const lo = EDGE_PX, mx = spec.maxX, hi = mx > 0 && mx < vw - EDGE_PX ? mx : vw - EDGE_PX;
      if (!inBand(ox + dx - ax * bw, bw, lo, hi)) {
        if (ax !== 0.5 && inBand(ox - dx - (1 - ax) * bw, bw, lo, hi)) { ax = 1 - ax; dx = -dx; }
        else { ax = 0.5; dx = Math.max(lo + bw / 2, Math.min(hi - bw / 2, ox)) - ox; slid = 1; }
      }
    }
    const x = ox + dx, y = candY[k] + dy;
    // is-flip: the label hangs to the left of its anchor (edge-flipped, or aligned so), its rule on the right edge.
    plX[k] = x; plY[k] = y; plY0[k] = y; plAx[k] = ax; plAy[k] = ay; plFlip[k] = ax > 0.5 ? 1 : 0; plSlid[k] = slid;
    boxL[k] = x - ax * bw; boxT[k] = y - ay * bh; boxW[k] = bw; boxH[k] = bh;
    return true;
  }

  /** The first shown candidate in [0, last] other than c whose box overlaps c's, or -1. */
  function hitOf(c, last) {
    for (let j = 0; j <= last; j++) {
      if (j === c || candSlot[j] < 0) continue;
      if (boxL[c] < boxL[j] + boxW[j] - TOUCH_PX && boxL[j] < boxL[c] + boxW[c] - TOUCH_PX &&
          boxT[c] < boxT[j] + boxH[j] - TOUCH_PX && boxT[j] < boxT[c] + boxH[c] - TOUCH_PX) return j;
    }
    return -1;
  }

  /** Does candidate c's rule (its box edge at the anchor; none for a centred label) run through j's box columns? */
  function ruleCrosses(c, j) {
    const ax = plAx[c];
    if (ax !== 0 && ax !== 1) return false;
    const r = boxL[c] + ax * boxW[c];
    return r > boxL[j] && r < boxL[j] + boxW[j];
  }

  /** Move candidate c clear of j: its foot STACK_GAP above j's head, or below j where that would leave the viewport. */
  function lift(c, j) {
    let top = boxT[j] - STACK_GAP - boxH[c];
    if (top < EDGE_PX) top = boxT[j] + boxH[j] + STACK_GAP;
    plY[c] += top - boxT[c];
    boxT[c] = top;
  }

  /**
   * Clear candidate k of the shown candidates placed before it. Normally k moves. When k's rule runs through the other
   * label j and j's rule does not run through k, j moves instead, so neither leader crosses the other label; unless j
   * would then overlap a third label, in which case j stays and k moves after all.
   */
  function unstack(k) {
    for (let t = 0; t < STACK_TRIES; t++) {
      const j = hitOf(k, k - 1);
      if (j < 0) return;
      if (ruleCrosses(k, j) && !ruleCrosses(j, k)) {
        const y = plY[j], top = boxT[j];
        lift(j, k);
        if (hitOf(j, k) < 0) continue;
        plY[j] = y; boxT[j] = top;
      }
      lift(k, j);
    }
  }

  /** Does candidate k's estimated box overlap (or come within pad CSS px of) one of the frame's calm rects? */
  function underCalm(f, k, pad) {
    const rects = f && f.calm;
    if (!rects) return false;
    const l = boxL[k] - pad, t = boxT[k] - pad, r = boxL[k] + boxW[k] + pad, b = boxT[k] + boxH[k] + pad;
    for (let i = 0; i < rects.length; i++) {
      const q = rects[i];
      if (q && q.x1 > q.x0 && l < q.x1 && q.x0 < r && t < q.y1 && q.y0 < b) return true;
    }
    return false;
  }

  /** Write placed candidate k into its slot, touching the DOM only where something changed. */
  function write(slot, spec, k) {
    slot.used = frameNo;
    if (slot.id !== spec.id) slot.id = spec.id;
    const text = String(spec.text);
    if (slot.text !== text) { slot.text = text; slot.el.textContent = text; }
    const x = plX[k], y = plY[k], ax = plAx[k], ay = plAy[k], flipped = plFlip[k] === 1;

    // Classes: is-signed (CSS tick), is-gilt, is-flip (the label hangs to the left of its anchor, edge-flipped or with
    // align x > 0.5: the rule moves to the right edge), plus the spec's own.
    const signed = !!spec.signed, gilt = !!spec.gilt, extra = spec.className || '';
    // Leader: a label moved clear of another keeps its rule running from its box to the anchor's y (labels with their
    // rule at the anchor only: align x 0 or 1).
    let lead = 0, leadUp = false;
    const top = y - ay * boxH[k], bottom = top + boxH[k];
    if (ax === 0 || ax === 1) {
      const ay0 = plY0[k];
      if (ay0 > bottom + 0.5) lead = ay0 - bottom;
      else if (ay0 < top - 0.5) { lead = top - ay0; leadUp = true; }
    }
    // A slid label (is-slid) or a centred one (align x 0.5, is-centred): no side rule; a tick at the anchor's x, from
    // its box to the anchor's y.
    const slid = plSlid[k] === 1, centred = !slid && ax === 0.5, ticked = slid || centred, alt = plAlt[k] === 1;
    let tick = 0, tickUp = false;
    if (ticked) {
      const y0 = candY[k];
      if (y0 > bottom + 0.5) tick = y0 - bottom;
      else if (y0 < top - 0.5) { tick = top - y0; tickUp = true; }
    }
    if (signed !== slot.signed || gilt !== slot.gilt || extra !== slot.extra || flipped !== slot.flipped
        || (lead > 0) !== (slot.lead > 0) || leadUp !== slot.leadUp || slid !== slot.slid || centred !== slot.centred
        || tickUp !== slot.tickUp || alt !== slot.alt) {
      slot.signed = signed; slot.gilt = gilt; slot.extra = extra; slot.flipped = flipped; slot.leadUp = leadUp;
      slot.slid = slid; slot.centred = centred; slot.tickUp = tickUp; slot.alt = alt;
      slot.el.className = BASE_CLASS + (signed ? ' is-signed' : '') + (gilt ? ' is-gilt' : '') + (flipped ? ' is-flip' : '')
        + (lead > 0 ? (leadUp ? ' has-leader is-leader-up' : ' has-leader') : '')
        + (slid ? ' is-slid' : centred ? ' is-centred' : '') + (tickUp ? ' is-tick-up' : '') + (alt ? ' is-alt' : '')
        + (extra ? ` ${extra}` : '');
    }
    if (Math.abs(lead - slot.lead) > MOVE_EPS || (lead === 0) !== (slot.lead === 0)) {
      slot.lead = lead;
      if (lead > 0) slot.el.style.setProperty('--leader', `${lead.toFixed(2)}px`);
      else slot.el.style.removeProperty('--leader');
    }
    const adx = ticked ? candX[k] - x : 0;
    if (Math.abs(tick - slot.tick) > MOVE_EPS || Math.abs(adx - slot.adx) > MOVE_EPS || (tick === 0) !== (slot.tick === 0)
        || ticked !== slot.ticked) {
      slot.tick = tick; slot.adx = adx; slot.ticked = ticked;
      if (ticked) {
        slot.el.style.setProperty('--tick', `${tick.toFixed(2)}px`);
        slot.el.style.setProperty('--anchor-dx', `${adx.toFixed(2)}px`);
      } else {
        slot.el.style.removeProperty('--tick');
        slot.el.style.removeProperty('--anchor-dx');
      }
    }
    if (Math.abs(x - slot.x) > MOVE_EPS || Math.abs(y - slot.y) > MOVE_EPS || ax !== slot.ax || ay !== slot.ay || !slot.shown) {
      slot.x = x; slot.y = y; slot.ax = ax; slot.ay = ay;
      slot.el.style.transform =
        `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) translate(${(-ax * 100).toFixed(1)}%, ${(-ay * 100).toFixed(1)}%)`;
    }
    if (!slot.shown) { slot.shown = true; slot.el.hidden = false; }
  }

  function update(f) {
    if (disposed) return;
    frameNo++;

    // 1. Candidates: the FrameState's labels first, then the manual ones.
    let n = 0;
    const list = f && f.labels;
    if (list) for (let i = 0; i < list.length && i < POOL_SIZE; i++) n = consider(list[i], n);
    for (let i = 0; i < manualSpecs.length; i++) n = consider(manualSpecs[i], n);

    // 2. Keep each label on the element it had (matched by id).
    for (let c = 0; c < n; c++) {
      const id = candSpec[c].id;
      for (let s = 0; s < slots.length; s++) {
        if (slots[s].id === id && slots[s].used !== frameNo) { candSlot[c] = s; slots[s].used = frameNo; break; }
      }
    }
    // 3. New labels take a free element (one not used this frame), or a new one while the pool has room.
    for (let c = 0; c < n; c++) {
      if (candSlot[c] >= 0) continue;
      let pick = -1;
      for (let s = 0; s < slots.length; s++) {
        if (slots[s].used === frameNo) continue;
        if (pick < 0 || (!slots[s].shown && slots[pick].shown)) pick = s;   // prefer an element already hidden
      }
      if (pick < 0 && slots.length < POOL_SIZE) { makeSlot(); pick = slots.length - 1; }
      if (pick < 0) continue;
      candSlot[c] = pick;
      slots[pick].used = frameNo;
    }

    // 4. Place the shown labels in order, clear of the ones before them (which may move an earlier one); then write
    //    them and hide the rest.
    shown = 0;
    for (let c = 0; c < n; c++) {
      if (candSlot[c] < 0) continue;
      const spec = candSpec[c];
      place(c);
      // A calmHide label under a calm rect tries its calmAlt placement; still under one, it gives its element back
      // (hidden below) and is skipped by later unstacks. So does a yielding label that overlaps an earlier one.
      let drop = false;
      const pad = spec.calmPad > 0 ? spec.calmPad : 0;
      if (spec.calmHide && underCalm(f, c, pad)) {
        drop = !spec.calmAlt || !place(c, spec.calmAlt) || underCalm(f, c, pad);
      }
      if (!drop && spec.yields && hitOf(c, c - 1) >= 0) drop = true;
      if (drop) { slots[candSlot[c]].used = 0; candSlot[c] = -1; continue; }
      unstack(c);
    }
    for (let c = 0; c < n; c++) {
      if (candSlot[c] < 0) continue;
      write(slots[candSlot[c]], candSpec[c], c);
      shown++;
    }
    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s];
      if (slot.used !== frameNo && slot.shown) { slot.shown = false; slot.el.hidden = true; }
    }
    for (let c = 0; c < n; c++) candSpec[c] = null;   // drop references to the director's objects
  }

  return {
    update,
    /**
     * Show (or replace) a label outside the FrameState until hide(id).
     * @param {string} id
     * @param {{ text: string, world?: number[], dir?: number[], offset?: number[], visible?: boolean,
     *           signed?: boolean, gilt?: boolean, className?: string, align?: number[], flip?: boolean,
     *           width?: number, height?: number, x?: number, slide?: boolean, maxX?: number, calmHide?: boolean,
     *           calmAlt?: { world?: number[], offset?: number[], align?: number[] }, calmPad?: number,
     *           yields?: boolean }} spec
     */
    set(id, spec) {
      if (disposed) return;
      const s = Object.assign({ visible: true }, spec, { id });
      const i = manualIds.indexOf(id);
      if (i >= 0) manualSpecs[i] = s; else { manualIds.push(id); manualSpecs.push(s); }
      ctx.invalidate();
    },
    /** Remove a label added with set(). */
    hide(id) {
      const i = manualIds.indexOf(id);
      if (i < 0) return;
      manualIds.splice(i, 1);
      manualSpecs.splice(i, 1);
      ctx.invalidate();
    },
    /** How many labels the last frame showed. */
    get shown() { return shown; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const slot of slots) slot.el.remove();
      slots.length = 0;
      manualIds.length = 0;
      manualSpecs.length = 0;
    },
  };
}
