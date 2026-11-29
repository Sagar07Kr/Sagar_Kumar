/* =====================================================================
   main.js — boot, render loop and automatic quality.
   ===================================================================== */
import { ScrollModel } from './scroll.js';
import { Chapters } from './chapters.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const NOGL = params.has('nogl');
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const preEl = document.getElementById('pre');
const preFill = document.getElementById('pre-fill');
const prePct = document.getElementById('pre-pct');
const preStep = document.getElementById('pre-step');
const canvas = document.getElementById('gl');

const scroll = new ScrollModel({ reduced: REDUCED });
const ui = new Chapters({ scroll, reduced: REDUCED, debug: DEBUG });

let world = null;
let running = false;
let rafId = 0;
let last = 0;
let time = 0;
let booted = false;
let snapFrames = 0;

/* ------------------------------------------------ quality governor
   Frame time is averaged over one-second windows. Two consecutive slow
   windows (> 24 ms) step quality down one level: DPR first, then
   particles, then bloom. Quality only ever goes down, with a cooldown
   between steps, so it can never oscillate. */
const QUALITY = { level: 0, max: 4, acc: 0, n: 0, slow: 0, cooldown: 3, frames: [] };
function sampleQuality(raw) {
  if (!world || ui.jumping || raw > 0.25) return;    /* ignore stalls (tab switches, jumps) */
  if (QUALITY.cooldown > 0) { QUALITY.cooldown -= raw; return; }
  QUALITY.acc += raw; QUALITY.n++;
  if (QUALITY.acc < 1) return;
  const avg = QUALITY.acc / QUALITY.n;
  QUALITY.acc = 0; QUALITY.n = 0;
  QUALITY.slow = avg > 0.024 ? QUALITY.slow + 1 : 0;
  if (QUALITY.slow >= 2 && QUALITY.level < QUALITY.max) {
    QUALITY.level++;
    QUALITY.slow = 0;
    QUALITY.cooldown = 3;
    world.setQuality(QUALITY.level);
  }
}

/* frame-time stats per chapter (debug + verification) */
const STATS = { per: Array.from({ length: 7 }, () => ({ sum: 0, n: 0, max: 0 })) };
window.__lastLight = { stats: STATS, quality: QUALITY, scroll, get world() { return world; } };

/* ------------------------------------------------ loop */
function frame(now) {
  rafId = requestAnimationFrame(frame);
  const raw = last ? (now - last) / 1000 : 1 / 60;
  last = now;
  const dt = Math.min(raw, 1 / 30);
  time += REDUCED ? dt * 0.15 : dt;

  const state = scroll.update(dt);
  if (snapFrames > 0) { scroll.snap(); scroll.resolve(scroll.current * scroll.maxY); snapFrames--; }

  const extra = world ? world.update(state, dt, time) : null;
  if (DEBUG && extra) extra.debugText = 'quality  ' + QUALITY.level + '\nframe    ' + (raw * 1000).toFixed(1) + ' ms';
  ui.update(state, dt, extra);
  if (world) world.render();

  if (booted && raw < 0.25) {
    const s = STATS.per[state.chapter];
    s.sum += raw; s.n++; if (raw > s.max) s.max = raw;
  }
  sampleQuality(raw);
}

function start() {
  if (running) return;
  running = true;
  last = 0;
  rafId = requestAnimationFrame(frame);
}
function stop() {
  running = false;
  cancelAnimationFrame(rafId);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop(); else start();
});

/* ------------------------------------------------ resize
   Width changes and large height changes re-measure; the mobile address
   bar (height-only changes under ~120 px) is ignored entirely. */
let lastW = window.innerWidth, lastH = window.innerHeight, resizeT = 0;
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  if (w === lastW && Math.abs(h - lastH) < 120) return;
  lastW = w; lastH = h;
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    scroll.measure();
    if (world) world.resize();
    scroll.update(0); scroll.snap();
  }, 120);
}
addEventListener('resize', onResize, { passive: true });

/* ------------------------------------------------ boot */
function step(label, p) {
  preStep.textContent = label;
  preFill.style.transform = 'scaleX(' + p.toFixed(3) + ')';
  prePct.textContent = Math.round(p * 100);
}

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch (e) { return false; }
}

function fallback(reason) {
  document.documentElement.classList.add('no-webgl');
  if (reason) console.info('[last-light] running without WebGL:', reason);
}

async function boot() {
  step('Gathering the dark', 0.05);
  if (NOGL || !webglAvailable()) {
    fallback(NOGL ? '?nogl' : 'WebGL2 unavailable');
  } else {
    try {
      const { createWorld } = await import('./scene.js');
      world = await createWorld({
        canvas, reduced: REDUCED, debug: DEBUG,
        narrow: window.innerWidth < 768,
        onStep: step
      });
      ui.buildLabels(world.labelInfo);
    } catch (err) {
      console.error('[last-light] WebGL start failed', err);
      world = null;
      fallback('init error');
    }
  }

  if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true }));
  if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]);
  scroll.measure();
  if (world) world.resize();

  /* start where the page was restored, with current = target: no fly-in */
  scroll.update(0); scroll.snap(); scroll.resolve(scroll.current * scroll.maxY);
  snapFrames = 20;
  if (world) {
    step('Warming the light', 0.96);
    await world.warm(scroll.state, time);
  }
  step('Ready', 1);
  start();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    preEl.classList.add('is-done');
    preEl.setAttribute('aria-hidden', 'true');
    booted = true;
  }));
}

boot();
