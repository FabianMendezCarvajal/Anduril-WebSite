// The legend strip (spec 3.4, 6.9): ten capabilities as a CSS transform marquee at 40 px/s.
//
// The motion is pure CSS (components.css: .legend-track animates translate3d(-50%) over --legend-duration). This module
// - measures one .legend-run and sets --legend-duration = run width / 40 px/s, so the speed is exact at any font size
//   (re-measured on resize and once the web fonts are ready);
// - drives the "Pause the legend" button (aria-pressed; CSS pauses on [aria-pressed=true], hover and focus-within);
// - adds .is-paused while the strip is off screen (no compositor work for an invisible band).
// Reduced motion: the CSS shows a static wrapped list and hides the button; nothing here needs to change.
//
// Signature (wired by main.js):
//   import { initMarquee } from './ui/marquee.js';
//   const marquee = initMarquee({ store });      // store is accepted for symmetry and not used
//   marquee.destroy();
//
// Options: { store?, root = document.querySelector('.legend-strip'), speed = 40 (CSS px/s) }.

/**
 * @param {{ store?: object, root?: HTMLElement | null, speed?: number }} [opts]
 * @returns {{ destroy: () => void }}
 */
export function initMarquee({ root = document.querySelector('.legend-strip'), speed = 40 } = {}) {
  if (!root) return { destroy() {} };
  const track = root.querySelector('.legend-track');
  const run = root.querySelector('.legend-run');
  const button = root.querySelector('.legend-pause');
  const ac = new AbortController();
  let destroyed = false;

  function measure() {
    if (destroyed || !track || !run) return;
    const w = run.getBoundingClientRect().width;
    if (w > 0) track.style.setProperty('--legend-duration', `${(w / speed).toFixed(2)}s`);
  }

  measure();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure, () => {});
  let ro = null;
  if (typeof ResizeObserver === 'function' && run) {
    ro = new ResizeObserver(measure);
    ro.observe(run);
  }

  if (button) {
    button.addEventListener('click', () => {
      const pressed = button.getAttribute('aria-pressed') === 'true';
      button.setAttribute('aria-pressed', pressed ? 'false' : 'true');
    }, { signal: ac.signal });
  }

  let io = null;
  if (typeof IntersectionObserver === 'function') {
    // On the landing view the strip's top sits exactly on the fold, and an edge-adjacent target reports
    // isIntersecting = true with a ratio of 0: only a positive ratio counts as on screen. The 0.01 threshold makes the
    // callback fire again on the first pixel of reveal (with [0] alone the threshold index would not change; review
    // perf-10).
    io = new IntersectionObserver((entries) => {
      for (const e of entries) root.classList.toggle('is-paused', !(e.isIntersecting && e.intersectionRatio > 0));
    }, { threshold: [0, 0.01] });
    io.observe(root);
  }

  return {
    destroy() {
      destroyed = true;
      ac.abort();
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      root.classList.remove('is-paused');
    },
  };
}
