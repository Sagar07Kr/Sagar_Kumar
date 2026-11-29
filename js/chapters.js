/* =====================================================================
   chapters.js — DOM, UI and reveals.
   Continuous values (stage fades, foreground layers, rail progress,
   planet labels) are written once per frame from the scroll model's
   `current`. IntersectionObserver is used only for discrete state:
   which chapter is active, nav/rail highlighting and ARIA.
   ===================================================================== */
import { band, ramp, sat, clamp } from './scroll.js';

const WORD_STAGGER = 40;   /* ms between heading words */
const ITEM_STAGGER = 55;   /* ms between supporting elements */

export class Chapters {
  constructor({ scroll, reduced, debug }) {
    this.scroll = scroll;
    this.reduced = reduced;
    this.debug = debug;
    this.sections = [...document.querySelectorAll('[data-chapter]')];
    this.footer = document.getElementById('contact');
    this.blocks = [...this.sections, this.footer];
    this.stages = this.blocks.map(b => b.querySelector('.stage, .manifesto__in'));
    this.fgLayers = [...document.querySelectorAll('.fg__layer')];
    this.railFills = [...document.querySelectorAll('.rail__bar i')];
    this.veil = document.getElementById('veil');
    this.nav = document.getElementById('nav');
    this.toggle = document.getElementById('nav-toggle');
    this.menu = document.getElementById('nav-menu');
    this.labelsRoot = document.getElementById('labels');
    this.debugEl = document.getElementById('debug');
    this.labels = [];
    this.active = -1;
    this.jumping = false;
    this.jumpUntil = 0;
    this.pendingFocus = null;

    /* last written values, so unchanged frames write nothing */
    this._op = new Float32Array(7).fill(-1);
    this._in = new Int8Array(7).fill(-1);
    this._fg = new Float32Array(6).fill(-1);
    this._fgT = new Float32Array(6).fill(-1);
    this._rail = new Float32Array(6).fill(-1);

    if (reduced) document.documentElement.classList.add('reduced');
    this.splitHeadings();
    this.staggerItems();
    this.wireActive();
    this.wireAnchors();
    this.wireMenu();
    this.wireCursor();
    this.wireCases();
    this.wireContact();
    this.loadStats();
    if (debug) this.debugEl.hidden = false;
  }

  /* ------------------------------------------------ word-by-word headings */
  splitHeadings() {
    document.querySelectorAll('[data-words]').forEach(h => {
      const text = h.textContent.replace(/\s+/g, ' ').trim();
      h.setAttribute('aria-label', text);
      const words = text.split(' ');
      h.textContent = '';
      words.forEach((w, i) => {
        if (i) h.appendChild(document.createTextNode(' '));
        const mask = document.createElement('span');
        mask.className = 'word-mask';
        mask.setAttribute('aria-hidden', 'true');
        const inner = document.createElement('span');
        inner.className = 'word';
        inner.textContent = w;
        inner.style.setProperty('--d', (i * WORD_STAGGER) + 'ms');
        mask.appendChild(inner);
        h.appendChild(mask);
      });
      h.dataset.wordCount = words.length;
    });
  }

  /* supporting elements reveal one at a time after their heading */
  staggerItems() {
    this.blocks.forEach(block => {
      const h = block.querySelector('[data-words]');
      const base = h ? (+h.dataset.wordCount) * WORD_STAGGER + 60 : 0;
      let n = 0;
      block.querySelectorAll('[data-rv]').forEach(el => {
        /* the section head arrives with the heading, everything else after it */
        const isHead = el.classList.contains('sec-head') || el.classList.contains('k');
        el.style.setProperty('--d', (isHead ? 0 : Math.min(base + (n++) * ITEM_STAGGER, 650)) + 'ms');
      });
    });
  }

  /* ------------------------------------------------ discrete chapter state */
  wireActive() {
    this.navLinks = [...document.querySelectorAll('.nav__menu a[data-chapter-link]')];
    this.railLinks = [...document.querySelectorAll('.rail a[data-chapter-link]')];
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        const idx = this.blocks.indexOf(e.target);
        if (idx !== -1) this.setActive(idx);
      });
    }, { rootMargin: '-50% 0px -50% 0px', threshold: 0 });
    this.blocks.forEach(b => io.observe(b));
  }

  setActive(idx) {
    if (idx === this.active) return;
    this.active = idx;
    const mark = link => {
      const on = +link.dataset.chapterLink === idx;
      if (on) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current');
    };
    this.navLinks.forEach(mark);
    this.railLinks.forEach(mark);
  }

  /* ------------------------------------------------ anchor navigation */
  indexForHash(hash) {
    const el = hash && hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
    if (!el) return -1;
    return this.blocks.indexOf(el);
  }

  wireAnchors() {
    document.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a) return;
      const hash = a.getAttribute('href');
      const idx = this.indexForHash(hash);
      if (idx === -1) return;
      e.preventDefault();
      this.closeMenu(false);
      this.goTo(idx, hash);
    });
  }

  goTo(idx, hash) {
    const s = this.scroll;
    const y = s.holdY(idx);
    const from = s.chapterAt(window.scrollY);
    if (hash) history.replaceState(null, '', hash);
    const heading = this.blocks[idx].querySelector('h1, h2');
    /* focus once the chapter's stage is actually visible (hidden elements can't take focus) */
    const focus = () => { this.pendingFocus = heading ? { el: heading, k: idx } : null; };

    if (this.reduced) {
      window.scrollTo({ top: y, behavior: 'instant' });
      s.update(0); s.snap();
      focus();
      return;
    }
    if (Math.abs(idx - from) <= 1) {
      /* neighbouring chapter: a real smooth scroll to its hold point */
      window.scrollTo({ top: y, behavior: 'smooth' });
      focus();
      return;
    }
    /* long jump: fade to near black, jump, snap, fade back in */
    if (this.jumping) return;
    this.jumping = true;
    const v = this.veil;
    v.style.transition = 'opacity 300ms cubic-bezier(.65,0,.35,1)';
    v.style.opacity = '0.94';
    setTimeout(() => {
      window.scrollTo({ top: y, behavior: 'instant' });
      s.update(0); s.snap();
      focus();
      requestAnimationFrame(() => {
        v.style.transition = 'opacity 500ms cubic-bezier(.22,.61,.36,1)';
        v.style.opacity = '0';
        setTimeout(() => { this.jumping = false; }, 520);
      });
    }, 310);
  }

  /* ------------------------------------------------ mobile menu */
  wireMenu() {
    const t = this.toggle;
    t.addEventListener('click', () => {
      if (this.nav.classList.contains('is-open')) this.closeMenu(true);
      else this.openMenu();
    });
    document.addEventListener('keydown', e => {
      if (!this.nav.classList.contains('is-open')) return;
      if (e.key === 'Escape') { e.preventDefault(); this.closeMenu(true); return; }
      if (e.key === 'Tab') {
        const items = [t, ...this.menu.querySelectorAll('a')];
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    matchMedia('(min-width: 981px)').addEventListener('change', m => { if (m.matches) this.closeMenu(false); });
  }
  openMenu() {
    this.nav.classList.add('is-open');
    this.toggle.setAttribute('aria-expanded', 'true');
    this.toggle.querySelector('.nav__toggle-label').textContent = 'Close';
    const first = this.menu.querySelector('a');
    if (first) setTimeout(() => { if (this.nav.classList.contains('is-open')) first.focus(); }, 60);
  }
  closeMenu(returnFocus) {
    if (!this.nav.classList.contains('is-open')) return;
    this.nav.classList.remove('is-open');
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.querySelector('.nav__toggle-label').textContent = 'Menu';
    if (returnFocus) this.toggle.focus();
  }

  /* ------------------------------------------------ custom cursor (fine pointers only) */
  wireCursor() {
    this.cursor = null;
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const el = document.getElementById('cursor');
    document.documentElement.classList.add('has-cursor');
    this.cursor = { el, x: -100, y: -100, tx: -100, ty: -100, act: false };
    addEventListener('pointermove', e => {
      const c = this.cursor;
      c.tx = e.clientX; c.ty = e.clientY;
      if (!el.classList.contains('is-on')) { c.x = c.tx; c.y = c.ty; el.classList.add('is-on'); }
    }, { passive: true });
    document.addEventListener('pointerover', e => {
      const hit = e.target.closest && e.target.closest('a, button, .plabel');
      el.classList.toggle('is-act', !!hit);
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => el.classList.remove('is-on'));
  }

  /* ------------------------------------------------ project case studies (native <dialog>) */
  wireCases() {
    const root = document.documentElement;
    document.querySelectorAll('[data-case]').forEach(btn => {
      const dlg = document.getElementById(btn.dataset.case);
      if (!dlg || !dlg.showModal) return;
      btn.addEventListener('click', () => {
        dlg.showModal();
        dlg.scrollTop = 0;
        root.classList.add('is-modal');
      });
    });
    document.querySelectorAll('dialog.case').forEach(dlg => {
      dlg.addEventListener('close', () => root.classList.remove('is-modal'));
      dlg.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dlg.close()));
      /* a click on the dimmed backdrop closes the panel */
      dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    });
  }

  /* ------------------------------------------------ contact: only the icons are visible.
     The address and number are never in the page text; they are assembled on tap. */
  wireContact() {
    const K = 0x5a;
    const dec = a => String.fromCharCode(...a.map(c => c ^ K));
    const M = [41, 59, 61, 59, 40, 106, 104, 106, 108, 55, 59, 50, 40, 59, 52, 26, 61, 55, 59, 51, 54, 116, 57, 53, 55], T = [113, 99, 107, 109, 110, 107, 105, 99, 108, 109, 110, 110, 99];
    const toast = document.getElementById('toast');
    let tt = 0;
    const say = msg => {
      toast.textContent = msg; toast.classList.add('is-on');
      clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('is-on'), 2400);
    };
    const copy = v => (navigator.clipboard && navigator.clipboard.writeText(v).then(() => true, () => false)) || Promise.resolve(false);
    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    document.querySelectorAll('[data-reveal]').forEach(a => {
      a.addEventListener('click', e => {
        e.preventDefault();
        if (a.dataset.reveal === 'mail') {
          const v = dec(M);
          copy(v).then(ok => say(ok ? 'Email address copied · opening mail' : 'Opening your mail app'));
          window.location.href = 'mailto:' + v + '?subject=' + encodeURIComponent('Hello Sagar');
        } else {
          const v = dec(T);
          if (fine) copy(v).then(ok => say(ok ? 'Phone number copied' : 'Open this page on a phone to call'));
          else window.location.href = 'tel:' + v;
        }
      });
    });
  }

  /* ------------------------------------------------ coding + GitHub numbers
     data/stats.json is refreshed daily by a GitHub Action; Codeforces and
     GitHub are then read live in the visitor's browser when they answer. */
  async loadStats() {
    const fmt = (k, v) => k === 'lc.top' ? Number(v).toFixed(1) : typeof v === 'number' ? v.toLocaleString('en-US') : v;
    const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
    const apply = data => {
      document.querySelectorAll('[data-stat]').forEach(el => {
        const k = el.dataset.stat;
        if (k === 'updated') { if (data.updated) el.textContent = 'Updated ' + new Date(data.updated).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); return; }
        const v = get(data, k);
        if (v != null && v !== '') el.textContent = fmt(k, v);
      });
      const lc = data.lc;
      if (lc && lc.solved) ['easy', 'medium', 'hard'].forEach(d => {
        const b = document.querySelector('[data-bar="lc.' + d + '"]');
        if (b) b.style.setProperty('--w', (lc[d] / lc.solved * 100).toFixed(1) + '%');
      });
      if (data.cf && data.cf.rating) document.documentElement.style.setProperty('--cf-w', Math.min(100, data.cf.rating / 20) + '%');
    };
    const total = d => {
      d.total = {
        solved: (d.lc.solved || 0) + (d.cf.solved || 0),
        contests: (d.lc.contests || 0) + (d.cf.contests || 0) + (d.cc.contests || 0)
      };
    };
    const timed = (url, ms = 6000) => {
      const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
      return fetch(url, { signal: c.signal }).finally(() => clearTimeout(t));
    };
    let data;
    try { data = await (await timed('./data/stats.json')).json(); } catch (e) { return; }
    total(data); apply(data);
    /* Codeforces: official API, CORS enabled */
    try {
      const [info, rating] = await Promise.all([
        timed('https://codeforces.com/api/user.info?handles=Sagar01Kr').then(r => r.json()),
        timed('https://codeforces.com/api/user.rating?handle=Sagar01Kr').then(r => r.json())
      ]);
      if (info.status === 'OK' && rating.status === 'OK') {
        const u = info.result[0];
        Object.assign(data.cf, { rating: u.rating, maxRating: u.maxRating, rank: u.rank, contests: rating.result.length });
        total(data); apply(data);
        const live = document.querySelector('[data-live="cf"]');
        if (live) { live.textContent = 'live'; live.classList.add('is-live'); }
      }
    } catch (e) { /* keep the cached numbers */ }
    /* GitHub: pull requests to other people's repositories */
    try {
      const q = 'https://api.github.com/search/issues?per_page=1&q=' + encodeURIComponent('type:pr author:Sagar07Kr -user:Sagar07Kr');
      const [all, merged, open] = await Promise.all(['', ' is:merged', ' is:open'].map(x =>
        timed(q + encodeURIComponent(x)).then(r => (r.ok ? r.json() : Promise.reject()))));
      Object.assign(data.gh, { prs: all.total_count, merged: merged.total_count, open: open.total_count });
      apply(data);
    } catch (e) { /* keep the cached numbers */ }
  }

  /* ------------------------------------------------ planet labels */
  buildLabels(list) {
    this.labels = list.map(p => {
      const el = document.createElement('div');
      el.className = 'plabel';
      el.innerHTML = '<b></b><i></i>';
      el.firstChild.textContent = p.name;
      el.lastChild.textContent = p.au;
      this.labelsRoot.appendChild(el);
      return { el, shown: false, op: -1, x: 0, y: 0 };
    });
  }

  applyLabels(data) {
    for (let i = 0; i < this.labels.length; i++) {
      const L = this.labels[i], d = data[i];
      const op = d.visible ? d.opacity : 0;
      if (op < 0.01) {
        if (L.shown) { L.el.style.visibility = 'hidden'; L.el.style.opacity = '0'; L.shown = false; L.op = 0; }
        continue;
      }
      if (!L.shown) { L.el.style.visibility = 'visible'; L.shown = true; }
      if (Math.abs(op - L.op) > 0.004) { L.el.style.opacity = op.toFixed(3); L.op = op; }
      const x = Math.round(d.x * 2) / 2, y = Math.round(d.y * 2) / 2;
      if (x !== L.x || y !== L.y) {
        L.el.style.transform = 'translate3d(' + x + 'px,' + (y - 8) + 'px,0)';
        L.x = x; L.y = y;
      }
    }
  }

  /* ------------------------------------------------ per-frame update */
  update(state, dt, extra) {
    const loc = state.chapterLocal;
    if (this.isStatic === undefined || this.isStatic === false) this.isStatic = document.documentElement.classList.contains('no-webgl');

    /* Text never fades between sections. Each stage is pinned (sticky) while
       its shot holds, then scrolls away like a page while the next one
       rises from below, so something about Sagar is always on screen.
       Reveals are driven by where the section really is on screen (native
       scroll position), so content is already revealed as it slides in. */
    const y = this.scroll.y, vh = this.scroll.svh, boxes = this.scroll.boxes || [];
    for (let k = 0; k < 7; k++) {
      if (this._op[k] !== 1) {
        const st = this.stages[k];
        st.style.opacity = '1'; st.style.visibility = 'visible';
        this._op[k] = 1;
      }
      const bx = boxes[k];
      if (!bx) continue;
      const entering = y + vh * 0.92 > bx.top && y < bx.top + bx.height - vh * 0.08;
      const gone = y + vh < bx.top - 2 || y > bx.top + bx.height + 2;
      const v = entering ? 1 : gone ? 0 : this._in[k];
      if (v !== this._in[k]) {
        this.blocks[k].classList.toggle('is-in', !!v);
        this._in[k] = v;
      }
    }

    /* The nav gets a dark backing only while some section's text is passing
       underneath it (a stage scrolling off the top, or a stage taller than
       the window). At rest the scene shows straight through. */
    let solid = false;
    for (let k = 0; k < boxes.length && !solid; k++) {
      const b = boxes[k];
      const natural = b.top + b.height - b.stageH - y;           /* stage at the end of its section */
      let st;
      if (b.bottomStick) st = Math.max(b.top - y, Math.min(natural, vh - b.stageH));
      else st = Math.min(Math.max(b.top - y, b.stick), natural);
      /* solid while the stage's first line of text is above the bottom of the bar */
      if (st + b.padTop < (this.scroll.navH || 72) - 2 && st + b.stageH > 0) solid = true;
    }
    if (solid !== this._solid) { this.nav.classList.toggle('is-solid', solid); this._solid = solid; }

    /* foreground: full opacity during enter, pinned through hold, softens away on exit */
    for (let k = 0; k < 6; k++) {
      const l = loc[k];
      const inT = k === 0 ? 1 : ramp(l, 0.02, 0.22);
      const outT = ramp(l, 0.74, 0.96);
      let op = Math.min(inT, 1 - outT);
      if (this.reduced) op = op > 0.02 ? 1 : 0;
      const t = inT * 3 + outT; /* change detector for the transform */
      if (Math.abs(op - this._fg[k]) > 0.002 || Math.abs(t - this._fgT[k]) > 0.002) {
        const el = this.fgLayers[k];
        el.style.opacity = op < 0.002 ? '0' : op.toFixed(3);
        const ty = (1 - inT) * 46 + outT * 26;
        const sc = 1 + outT * 0.05;
        el.style.transform = this.reduced ? 'none' : 'translate3d(0,' + ty.toFixed(1) + 'px,0) scale(' + sc.toFixed(4) + ')';
        el.style.visibility = op < 0.002 ? 'hidden' : 'visible';
        this._fg[k] = op; this._fgT[k] = t;
      }
    }

    /* chapter rail: progress within each chapter */
    for (let k = 0; k < 6; k++) {
      const l = k === 0 ? (loc[0] - 0.25) / 0.75 : loc[k];
      const p = sat(l);
      if (Math.abs(p - this._rail[k]) > 0.002) {
        this.railFills[k].style.transform = 'scaleX(' + p.toFixed(3) + ')';
        this._rail[k] = p;
      }
    }

    if (this.pendingFocus && this._op[this.pendingFocus.k] > 0.5) {
      this.pendingFocus.el.focus({ preventScroll: true });
      this.pendingFocus = null;
    }

    if (extra && extra.labels) this.applyLabels(extra.labels);

    if (this.cursor) {
      const c = this.cursor, k = 1 - Math.exp(-18 * dt);
      c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k;
      c.el.style.transform = 'translate3d(' + c.x.toFixed(1) + 'px,' + c.y.toFixed(1) + 'px,0)';
    }

    if (this.debug) {
      this.debugEl.textContent =
        'target   ' + state.target.toFixed(4) + '\n' +
        'current  ' + state.current.toFixed(4) + '\n' +
        'c        ' + state.c.toFixed(3) + '\n' +
        'chapter  ' + (state.chapter === 6 ? 'footer' : '0' + (state.chapter + 1)) + '  ' + state.phase + '\n' +
        'segment  ' + state.kind + ' ' + state.segFrom + '→' + state.segTo + ' e=' + state.segE.toFixed(3) + '\n' +
        (extra && extra.debugText ? extra.debugText : '');
    }
  }
}
