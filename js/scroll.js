/* =====================================================================
   scroll.js — the scroll model and the shot timeline.

   Native scrolling only. window.scrollY is read exactly once per frame
   (in update), turned into one global `target` progress in 0…1 and
   smoothed into `current` with frame-rate independent damping. Every
   continuous animation in the page reads values derived from `current`.

   Timeline vocabulary
   - chapter i (0…5) plus the manifesto footer (index 6)
   - each chapter: enter 25% · hold 50% · exit 25% of its scroll span
   - keyframes: chapter i owns A = 2i (hold start) and B = 2i + 1 (hold end);
     the footer owns 12 / 13
   - segments: hold (A→B, a slow drift) and transition (B_i → A_{i+1},
     spanning the exit of one chapter and the enter of the next), each
     eased with smootherstep so shots ease in and out without lurching.
   ===================================================================== */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const sat = v => clamp(v, 0, 1);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smootherstep = t => { t = sat(t); return t * t * t * (t * (t * 6 - 15) + 10); };
/* eased ramp from e0 → e1 */
export const ramp = (x, e0, e1) => smootherstep((x - e0) / (e1 - e0));
/* eased band: rises over [a,b], holds, falls over [c,d] */
export const band = (x, a, b, c, d) => Math.min(ramp(x, a, b), 1 - ramp(x, c, d));

export const CHAPTERS = 6;

export class ScrollModel {
  constructor({ reduced = false, lambda = 11 } = {}) {
    this.reduced = reduced;
    this.lambda = lambda;
    this.target = 0;
    this.current = 0;
    this.y = 0;
    this.maxY = 1;
    this.svh = window.innerHeight;
    this.width = window.innerWidth;
    this.sections = [...document.querySelectorAll('[data-chapter]')];
    this.footer = document.getElementById('contact');
    this.pin = new Float64Array(7);       /* y where each section's text settles */
    this.rel = new Float64Array(7);       /* y where it starts to slide away */
    this.holdMid = new Float64Array(7);
    /* the state object is reused every frame: nothing allocates while scrolling */
    this.state = {
      target: 0, current: 0, c: 0, chapter: 0, local: 0.25, phase: 'hold',
      segFrom: 0, segTo: 1, segE: 0, kind: 'hold', reduced, chapterLocal: new Float32Array(7)
    };
    this._probe = document.createElement('div');
    this._probe.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:100vh;height:100svh;visibility:hidden;pointer-events:none';
    document.body.appendChild(this._probe);
    this.measure();
  }

  /* Cache section offsets. Called on load, on width changes and on large
     height changes only — mobile address-bar moves never land here. */
  measure() {
    this.svh = this._probe.offsetHeight || window.innerHeight;
    const navEl = document.getElementById('nav');
    this.navH = navEl ? navEl.offsetHeight : 72;
    this.width = window.innerWidth;
    const top = el => el.getBoundingClientRect().top + window.scrollY;
    /* stages taller than the window stick only once fully scrolled into view */
    [...this.sections, this.footer].forEach(sec => {
      const st = sec.querySelector('.stage, .manifesto__in');
      if (!st) return;
      st.style.setProperty('--stick', Math.min(0, this.svh - st.offsetHeight) + 'px');
    });
    const tops = this.sections.map(top);
    /* section boxes in page coordinates, for the DOM layer's reveal logic;
       each also records its stage's height and how it sticks, so the stage's
       on-screen position can be computed without reading layout per frame */
    this.boxes = [...this.sections, this.footer].map(el => {
      const st = el.querySelector('.stage, .manifesto__in');
      const cs = st ? getComputedStyle(st) : null;
      return {
        top: top(el), height: el.offsetHeight,
        stageH: st ? st.offsetHeight : 0,
        stick: st ? parseFloat(cs.top) || 0 : 0,
        bottomStick: !!cs && cs.top === 'auto',
        padTop: cs ? parseFloat(cs.paddingTop) || 0 : 0
      };
    });
    const docH = document.documentElement.scrollHeight;
    /* svh-based so the address bar showing or hiding never changes it */
    this.maxY = Math.max(1, docH - this.svh);
    /* For every section: the scroll position where its text settles (pin)
       and where it starts to slide away (release). The camera holds between
       the two and travels exactly while the text slides, so the scene and
       the page always move together, scrolling down or up. */
    const vh = this.svh;
    for (let i = 0; i < 7; i++) {
      const b = this.boxes[i];
      let pin, rel;
      if (b.bottomStick) { pin = b.top - vh + b.stageH; rel = b.top + b.height - vh; }
      else { pin = b.top - b.stick; rel = b.top + b.height - b.stageH - b.stick; }
      this.pin[i] = i === 0 ? 0 : clamp(pin, 0, this.maxY);
      this.rel[i] = i === 6 ? this.maxY : clamp(Math.max(rel, this.pin[i] + 1), 0, this.maxY);
    }
    for (let i = 1; i < 7; i++) if (this.pin[i] <= this.rel[i - 1]) this.pin[i] = this.rel[i - 1] + 1;
    for (let i = 0; i < 7; i++) this.holdMid[i] = i === 0 ? 0 : i === 6 ? this.maxY : (this.pin[i] + this.rel[i]) * 0.5;
  }

  /* chapter coordinate for a scroll position: i + 0.25 … i + 0.75 while
     section i holds, i + 0.75 … i + 1.25 while it hands over to i + 1 */
  cAt(y) {
    const P = this.pin, R = this.rel;
    if (y <= R[0]) return 0.25 + 0.5 * sat(y / Math.max(1, R[0]));
    for (let i = 0; i < 6; i++) {
      if (y < P[i + 1]) return i + 0.75 + 0.5 * sat((y - R[i]) / Math.max(1, P[i + 1] - R[i]));
      if (y <= R[i + 1] || i + 1 === 6) {
        const span = Math.max(1, R[i + 1] - P[i + 1]);
        return i + 1 + 0.25 + (i + 1 === 6 ? 0.75 : 0.5) * sat((y - P[i + 1]) / span);
      }
    }
    return 7;
  }

  /* y that shows chapter i at the middle of its hold */
  holdY(i) { return clamp(this.holdMid[clamp(i, 0, 6)], 0, this.maxY); }

  /* the chapter whose span contains y */
  chapterAt(y) { return clamp(Math.floor(this.cAt(y) + 1e-6), 0, 6); }

  snap() { this.current = this.target; }

  update(dt) {
    const y = window.scrollY;               /* the one layout read per frame */
    this.y = y;
    this.target = clamp(y / this.maxY, 0, 1);
    if (this.reduced) {
      this.current = this.target;
    } else {
      const k = 1 - Math.exp(-this.lambda * Math.min(dt, 1 / 30));
      this.current += (this.target - this.current) * k;
      if (Math.abs(this.target - this.current) < 1e-5) this.current = this.target;
    }
    this.resolve(this.current * this.maxY);
    return this.state;
  }

  /* map a (smoothed) scroll position onto chapter, phase and shot segment */
  resolve(yc) {
    const s = this.state;
    s.target = this.target; s.current = this.current;
    const c = this.cAt(yc);
    const i = clamp(Math.floor(c + 1e-6), 0, 6);
    const local = c - i;
    s.c = c; s.chapter = i; s.local = local;
    s.phase = local < 0.25 ? 'enter' : (local > 0.75 && i < 6) ? 'exit' : 'hold';
    for (let k = 0; k < 7; k++) s.chapterLocal[k] = c - k;

    if (this.reduced) {
      /* reduced motion: the camera sits on each section's composed hold */
      s.kind = 'hold'; s.segFrom = 2 * i; s.segTo = 2 * i + 1; s.segE = i === 6 ? 0 : 0.5;
      return s;
    }
    if (s.phase === 'hold') {
      s.kind = 'hold';
      s.segFrom = 2 * i; s.segTo = 2 * i + 1;
      s.segE = smootherstep(i === 6 ? (local - 0.25) / 0.75 : (local - 0.25) / 0.5);
    } else {
      /* the handover from section j to j + 1, eased so the camera eases out of one shot and into the next */
      const j = s.phase === 'enter' ? i - 1 : i;
      s.kind = 'move';
      s.segFrom = 2 * j + 1; s.segTo = 2 * (j + 1);
      s.segE = smootherstep((c - (j + 0.75)) / 0.5);
    }
    return s;
  }
}
