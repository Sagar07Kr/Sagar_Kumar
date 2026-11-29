/* =====================================================================
   scene.js — the world and the camera path.

   Everything is created once, at startup: geometry, materials, canvas
   textures, render targets. Scrolling only moves the camera and changes
   uniforms, visibility and opacity. Distances and sizes are artistically
   compressed, not to scale.
   ===================================================================== */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { band, ramp, sat, clamp, lerp } from './scroll.js';

const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);
const TAU = Math.PI * 2;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));

/* ------------------------------------------------------------ random + noise (CPU) */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function hash2(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/* value noise, periodic in x (so sphere textures wrap without a seam) */
function vnoise(x, y, px, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
  const a = hash2(x0, yi, s), b = hash2(x1, yi, s), c = hash2(x0, yi + 1, s), d = hash2(x1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, px, s, oct) {
  let f = 0, amp = 0.5, fr = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    f += amp * vnoise(x * fr, y * fr, px * fr, s + o * 17);
    norm += amp; amp *= 0.5; fr *= 2;
  }
  return f / norm;
}
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/* paint an equirectangular planet texture from a per-pixel colour function */
function planetCanvas(W, H, fn) {
  const c = canvas(W, H), x = c.getContext('2d');
  const img = x.createImageData(W, H), d = img.data;
  for (let j = 0; j < H; j++) {
    const v = j / H, lat = (0.5 - v) * 2; /* +1 north … -1 south */
    for (let i = 0; i < W; i++) {
      const u = i / W;
      const col = fn(u, v, lat);
      const k = (j * W + i) * 4;
      d[k] = col[0]; d[k + 1] = col[1]; d[k + 2] = col[2]; d[k + 3] = col[3] === undefined ? 255 : col[3];
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}

/* scatter craters onto a texture: dark floors, bright sunward rims, faint rays */
function craters(c, n, seed, minR, maxR) {
  const x = c.getContext('2d'), R = rng(seed), W = c.width, H = c.height;
  for (let i = 0; i < n; i++) {
    const r = minR + Math.pow(R(), 3) * (maxR - minR);
    const cx = R() * W, cy = H * (0.12 + R() * 0.76);
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(20,18,16,' + (0.25 + R() * 0.2).toFixed(2) + ')');
    g.addColorStop(0.72, 'rgba(30,28,26,0.18)');
    g.addColorStop(0.86, 'rgba(235,230,222,' + (0.18 + R() * 0.18).toFixed(2) + ')');
    g.addColorStop(1, 'rgba(235,230,222,0)');
    x.fillStyle = g;
    x.beginPath(); x.ellipse(cx, cy, r, r * (0.92 + R() * 0.1), 0, 0, TAU); x.fill();
    if (r > maxR * 0.6 && R() < 0.5) {               /* bright ray systems on the young ones */
      x.strokeStyle = 'rgba(230,226,218,0.07)'; x.lineWidth = 1;
      for (let k = 0; k < 10; k++) { const a = R() * TAU, L = r * (2 + R() * 3); x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * L, cy + Math.sin(a) * L); x.stroke(); }
    }
  }
  return c;
}

const TEX = {
  mercury: () => craters(planetCanvas(512, 256, (u, v, lat) => {
    const n = fbm(u * 10, v * 5, 10, 11, 6), cr = fbm(u * 30, v * 15, 30, 12, 3);
    const base = mix3(hex('#4f4a45'), hex('#a8a198'), n);
    return mix3(base, hex('#36322f'), sstep(0.64, 0.78, cr) * 0.6);
  }), 220, 12, 1.5, 16),
  venus: () => planetCanvas(512, 256, (u, v, lat) => {
    const w = fbm(u * 5, v * 5, 5, 21, 3);
    const n = fbm(u * 3 + w * 0.8, v * 16 + w * 3, 3, 22, 6);
    const c = mix3(hex('#a8743c'), hex('#f0d8a8'), n);
    return mix3(c, hex('#d9b47c'), sstep(0.3, 0.9, Math.abs(lat)) * 0.3);
  }),
  earth: () => planetCanvas(1024, 512, (u, v, lat) => {
    const wx = fbm(u * 3, v * 1.5, 3, 30, 3), wy = fbm(u * 3 + 5, v * 1.5 + 2, 3, 35, 3);
    const n = fbm(u * 4 + wx * 1.4, v * 2.2 + wy * 1.1, 4, 31, 6);
    const land = sstep(0.505, 0.545, n);
    const depth = sstep(0.515, 0.3, n);
    const ocean = mix3(hex('#103b66'), hex('#04142b'), depth);
    const g = fbm(u * 26, v * 13, 26, 33, 4);
    const arid = sstep(0.45, 0.75, fbm(u * 6, v * 3, 6, 36, 4)) * sstep(0.55, 0.15, Math.abs(Math.abs(lat) - 0.3));
    let ground = mix3(hex('#2c3a1f'), hex('#4b5a2c'), g);
    ground = mix3(ground, mix3(hex('#9c7b4c'), hex('#c8a56d'), g), arid);
    ground = mix3(ground, hex('#6b5f52'), sstep(0.6, 0.75, n) * 0.6);       /* highlands */
    let c = mix3(ocean, ground, land);
    const coast = sstep(0.5, 0.515, n) * (1 - land);
    c = mix3(c, hex('#1d6c8f'), coast * 0.6);                                 /* shallow shelves */
    const ice = sstep(0.76, 0.86, Math.abs(lat) + (n - 0.5) * 0.2);
    return mix3(c, hex('#eef3f5'), ice);
  }),
  clouds: () => planetCanvas(1024, 512, (u, v, lat) => {
    const w = fbm(u * 6, v * 6, 6, 40, 3);
    const n = fbm(u * 12 + w * 2.2, v * 9 + w * 1.6, 12, 42, 6);
    const band = 0.85 + 0.15 * Math.cos(lat * 9);
    const a = sstep(0.55, 0.78, n * band) * (1 - sstep(0.92, 1, Math.abs(lat)) * 0.4);
    return [255, 255, 255, Math.round(a * 230)];
  }),
  mars: () => {
    const c = planetCanvas(512, 256, (u, v, lat) => {
      const n = fbm(u * 8, v * 4, 8, 51, 6), m = fbm(u * 3, v * 1.6, 3, 52, 4);
      let col = mix3(hex('#6e2814'), hex('#c66a3c'), n);
      col = mix3(col, hex('#3a170d'), sstep(0.55, 0.7, m) * 0.7);
      return mix3(col, hex('#efe4dc'), sstep(0.85, 0.91, Math.abs(lat) + (n - 0.5) * 0.08));
    });
    const x = c.getContext('2d');
    x.strokeStyle = 'rgba(40,14,8,0.5)'; x.lineWidth = 3;                         /* a great canyon */
    x.beginPath(); x.moveTo(c.width * 0.3, c.height * 0.55); x.bezierCurveTo(c.width * 0.36, c.height * 0.53, c.width * 0.42, c.height * 0.56, c.width * 0.48, c.height * 0.54); x.stroke();
    return craters(c, 70, 53, 1, 7);
  },
  saturn: () => planetCanvas(512, 256, (u, v, lat) => {
    const w = fbm(u * 4, v * 10, 4, 61, 3);
    const b = Math.sin(lat * 26 + w * 2.2) * 0.5 + 0.5, b2 = Math.sin(lat * 61 + w * 3) * 0.5 + 0.5;
    let c = mix3(hex('#a6875a'), hex('#ead7a8'), b);
    c = mix3(c, hex('#8c6c44'), b2 * 0.25);
    return mix3(c, hex('#b49a6c'), sstep(0.75, 0.95, Math.abs(lat)) * 0.6);
  }),
  uranus: () => planetCanvas(512, 256, (u, v, lat) => {
    const b = Math.sin(lat * 10) * 0.5 + 0.5;
    return mix3(hex('#86c0ca'), hex('#c2e6ea'), b * 0.35 + fbm(u * 3, v * 9, 3, 71, 3) * 0.25);
  }),
  neptune: () => planetCanvas(512, 256, (u, v, lat) => {
    const w = fbm(u * 5, v * 6, 5, 81, 3);
    const b = Math.sin(lat * 18 + w * 2) * 0.5 + 0.5;
    let c = mix3(hex('#162c6c'), hex('#3c66c4'), b * 0.6 + 0.2);
    const streak = sstep(0.7, 0.85, fbm(u * 10, v * 40, 10, 82, 4)) * sstep(0.1, 0.5, Math.abs(lat));
    c = mix3(c, hex('#c8d8ff'), streak * 0.35);
    const du = (u - 0.35), dv = (v - 0.62) * 2.2;
    return mix3(c, hex('#0c1840'), sstep(0.06, 0.02, Math.sqrt(du * du + dv * dv)) * 0.85);
  }),
  moon: () => craters(planetCanvas(512, 256, (u, v) => {
    const n = fbm(u * 8, v * 4, 8, 91, 6), m = fbm(u * 3, v * 1.5, 3, 92, 4);
    return mix3(mix3(hex('#56534f'), hex('#a9a59f'), n), hex('#3b3936'), sstep(0.55, 0.65, m) * 0.6);
  }), 260, 93, 1.2, 14),
  ring: () => {
    /* Saturn's rings: a canvas radial gradient, banded */
    const S = 1024, c = canvas(S, S), x = c.getContext('2d');
    const r0 = S / 2 * (3.6 / 6.8);
    const g = x.createRadialGradient(S / 2, S / 2, r0, S / 2, S / 2, S / 2);
    const stops = [
      [0.00, 'rgba(120,104,80,0)'], [0.04, 'rgba(120,104,80,.25)'], [0.18, 'rgba(160,140,104,.45)'],
      [0.30, 'rgba(214,196,156,.85)'], [0.44, 'rgba(230,214,176,.95)'], [0.55, 'rgba(206,186,146,.9)'],
      [0.585, 'rgba(20,16,12,.05)'], [0.62, 'rgba(20,16,12,.05)'], /* Cassini division */
      [0.65, 'rgba(190,170,132,.75)'], [0.80, 'rgba(176,156,120,.65)'], [0.88, 'rgba(150,132,100,.35)'],
      [0.92, 'rgba(150,132,100,.08)'], [0.95, 'rgba(180,160,124,.35)'], [1.00, 'rgba(180,160,124,0)']
    ];
    stops.forEach(s => g.addColorStop(s[0], s[1]));
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    /* fine ringlets */
    x.globalCompositeOperation = 'destination-out';
    const R = rng(7);
    for (let i = 0; i < 220; i++) {
      const r = r0 + R() * (S / 2 - r0);
      x.strokeStyle = 'rgba(0,0,0,' + (R() * 0.35).toFixed(3) + ')';
      x.lineWidth = 0.5 + R() * 1.5;
      x.beginPath(); x.arc(S / 2, S / 2, r, 0, TAU); x.stroke();
    }
    return c;
  },
  /* 2×2 atlas for the Hand of God: two soft puffs and two wispy filaments */
  handAtlas: (size) => {
    const S = size, H = S / 2, c = canvas(S, S), x = c.getContext('2d');
    const img = x.createImageData(S, S), d = img.data;
    for (let cell = 0; cell < 4; cell++) {
      const ox = (cell % 2) * H, oy = Math.floor(cell / 2) * H, fil = cell >= 2;
      for (let j = 0; j < H; j++) for (let i = 0; i < H; i++) {
        const u = i / H - 0.5, v = j / H - 0.5;
        let dens;
        if (fil) {
          /* a strand along x: thin, frayed, tapering at both ends */
          const warp = fbm(i / H * 2, j / H * 2, 999, 300 + cell * 5, 3) - 0.5;
          const yy = v + warp * 0.18;
          const across = Math.exp(-(yy * yy) / 0.012);
          const along = sstep(0.5, 0.18, Math.abs(u));
          const fray = fbm(i / H * 3, j / H * 14, 999, 400 + cell * 11, 5);
          dens = clamp(across * along * (0.35 + fray * 1.1), 0, 1);
        } else {
          const r = Math.sqrt(u * u + v * v) * 2;
          const warp = fbm(i / H * 3, j / H * 3, 999, 100 + cell * 7, 3);
          const n = fbm(i / H * 4 + warp * 1.6, j / H * 4 + warp * 1.2, 999, 200 + cell * 13, 5);
          dens = clamp((n - 0.28) * 1.7, 0, 1) * sstep(1.0, 0.2, r + (warp - 0.5) * 0.45);
        }
        const k = ((oy + j) * S + ox + i) * 4, val = Math.round(dens * 255);
        d[k] = val; d[k + 1] = val; d[k + 2] = val; d[k + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    return c;
  },
  /* 2×2 atlas of soft cloud puffs for the nebula */
  cloudAtlas: (size) => {
    const S = size, H = S / 2, c = canvas(S, S), x = c.getContext('2d');
    const img = x.createImageData(S, S), d = img.data;
    for (let cell = 0; cell < 4; cell++) {
      const ox = (cell % 2) * H, oy = Math.floor(cell / 2) * H;
      for (let j = 0; j < H; j++) for (let i = 0; i < H; i++) {
        const u = i / H - 0.5, v = j / H - 0.5;
        const r = Math.sqrt(u * u + v * v) * 2;
        const warp = fbm(i / H * 3, j / H * 3, 999, 100 + cell * 7, 3);
        const n = fbm(i / H * 4 + warp * 1.6, j / H * 4 + warp * 1.2, 999, 200 + cell * 13, 5);
        const fall = sstep(1.0, 0.25, r + (warp - 0.5) * 0.5);
        const dens = clamp((n - 0.32) * 1.9, 0, 1) * fall;
        const k = ((oy + j) * S + ox + i) * 4;
        const val = Math.round(dens * 255);
        d[k] = val; d[k + 1] = val; d[k + 2] = val; d[k + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    return c;
  }
};

/* ------------------------------------------------------------ GLSL */
const NOISE = /* glsl */`
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm3(vec3 p){
  float f = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++){ f += a * snoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return f;
}
`;

/* ------------------------------------------------------------ world layout */
const SUN_R = 6;
const PLANETS = [
  { name: 'Mercury', au: '0.39 AU', r: 12, size: 0.55, a: 0.30, w: 0.0060, tex: 'mercury', atmo: [0, 0, 0], tilt: 0.02, bump: 0.45 },
  { name: 'Venus',   au: '0.72 AU', r: 16, size: 0.95, a: 0.62, w: 0.0045, tex: 'venus', atmo: [1.0, 0.75, 0.45], tilt: 0.05, halo: [[1.0, 0.78, 0.5], 1.1, 1.08] },
  { name: 'Earth',   au: '1.00 AU', r: 21, size: 1.00, a: 0.95, w: 0.0036, tex: 'earth', atmo: [0.25, 0.48, 0.95], tilt: 0.41, bump: 0.3, halo: [[0.35, 0.62, 1.0], 1.4, 1.035] },
  { name: 'Mars',    au: '1.52 AU', r: 27, size: 0.70, a: 1.10, w: 0.0029, tex: 'mars', atmo: [0.8, 0.42, 0.26], tilt: 0.44, bump: 0.8, halo: [[1.0, 0.55, 0.35], 0.45, 1.05] },
  { name: 'Jupiter', au: '5.20 AU', r: 46, size: 3.40, a: 0.50, w: 0.0016, jupiter: true, atmo: [0.9, 0.75, 0.55], tilt: 0.05, halo: [[1.0, 0.85, 0.65], 0.5, 1.05] },
  { name: 'Saturn',  au: '9.58 AU', r: 60, size: 2.90, a: 1.00, w: 0.0012, tex: 'saturn', atmo: [0.9, 0.8, 0.55], tilt: 0.47, rings: true },
  { name: 'Uranus',  au: '19.2 AU', r: 74, size: 1.90, a: 1.25, w: 0.0008, tex: 'uranus', atmo: [0.55, 0.85, 0.9], tilt: 1.7, halo: [[0.6, 0.9, 1.0], 0.9, 1.07] },
  { name: 'Neptune', au: '30.1 AU', r: 86, size: 1.85, a: 1.45, w: 0.0006, tex: 'neptune', atmo: [0.35, 0.5, 1.0], tilt: 0.49, halo: [[0.35, 0.55, 1.0], 1.0, 1.07] }
];
/* which planets each chapter features (narrow screens label only these) */
const FEATURED = { 1: [2, 4, 5, 7], 2: [0, 1, 2, 3], 3: [4, 5, 6, 7] };

const NEB_C = new V3(200, 50, 340);   /* nebula centre */
const BH_C = new V3(430, 70, 560);    /* black hole */
const BH_R = 3;                       /* horizon radius */
const DISK_IN = 4.3, DISK_OUT = 21;

function planetBase(i, out) {
  const p = PLANETS[i];
  return out.set(Math.cos(p.a) * p.r, 0, Math.sin(p.a) * p.r);
}
function planetAt(i, t, out) {
  const p = PLANETS[i];
  const a = p.a + p.w * t;
  return out.set(Math.cos(a) * p.r, 0, Math.sin(a) * p.r);
}

/* a composed shot around a subject: subject sits off-centre to the right */
function shot(subj, dir, dist, rise, off, fov, exp, offY = 0) {
  const d = dir.clone().normalize();
  const pos = subj.clone().addScaledVector(d, dist); pos.y += rise;
  const fwd = subj.clone().sub(pos).normalize();
  const right = new V3().crossVectors(fwd, UP).normalize();
  const look = subj.clone().addScaledVector(right, -off * dist);
  look.y += offY * dist;
  return { pos, look, subj: subj.clone(), fov, exp };
}

/* ------------------------------------------------------------ factory */
export async function createWorld({ canvas: el, reduced, debug, narrow, onStep }) {
  const coarse = matchMedia('(hover: none), (pointer: coarse)').matches;
  const mobile = narrow || coarse;
  const DPR_CAP = mobile ? 1.5 : 2;
  const PART = narrow ? 0.5 : 1;   /* particle counts halve on narrow viewports */

  onStep('Opening the dark', 0.1);
  const renderer = new THREE.WebGLRenderer({
    canvas: el, antialias: false, alpha: false, stencil: false,
    powerPreference: 'high-performance'
  });
  let dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x05070a, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.3, 6000);
  camera.position.set(0, 0, 30);
  scene.add(camera);

  const textures = [];
  const tex = (c, srgb = true) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    t.wrapS = THREE.RepeatWrapping;
    t.needsUpdate = true;
    textures.push(t);
    return t;
  };

  const U = { time: { value: 0 } };   /* shared time uniform */
  const animated = [];                /* objects whose particle counts can drop */

  /* ============================================================ starfield (at infinity) */
  const sky = new THREE.Group();
  scene.add(sky);
  const starMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uPx: { value: dpr }, uFade: { value: 1 } },
    vertexShader: /* glsl */`
      attribute float aSize; attribute vec3 aColor; attribute float aSeed;
      uniform float uTime; uniform float uPx;
      varying vec3 vC; varying float vA;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPx;
        vC = aColor;
        vA = 0.82 + 0.18 * sin(uTime * (0.4 + aSeed * 1.3) + aSeed * 40.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uFade; varying vec3 vC; varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d); a *= a;
        gl_FragColor = vec4(vC * a * vA * uFade, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  {
    const N = Math.round(7000 * PART), R = rng(3);
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), seed = new Float32Array(N);
    const tints = [[0.87, 0.91, 0.88], [0.7, 0.8, 1.0], [1.0, 0.78, 0.55], [1.0, 0.6, 0.45]];
    for (let i = 0; i < N; i++) {
      const u = R() * 2 - 1, th = R() * TAU, s = Math.sqrt(1 - u * u);
      /* a faint galactic band: denser near one great circle */
      let x = s * Math.cos(th), y = u, z = s * Math.sin(th);
      if (R() < 0.45) { y *= 0.18; }
      const v = new V3(x, y, z).normalize().applyAxisAngle(new V3(1, 0, 0.4).normalize(), 0.6);
      pos.set([v.x * 2000, v.y * 2000, v.z * 2000], i * 3);
      const m = Math.pow(R(), 7);
      const b = 0.25 + m * 2.2;
      const t = tints[R() < 0.7 ? 0 : Math.floor(R() * 4)];
      col.set([t[0] * b, t[1] * b, t[2] * b], i * 3);
      size[i] = 1.0 + m * 3.2;
      seed[i] = R();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const stars = new THREE.Points(g, starMat);
    stars.frustumCulled = false; stars.renderOrder = -10;
    sky.add(stars);
    animated.push({ geo: g, n: N });
  }

  onStep('Igniting the core', 0.2);
  await nextFrame();

  /* ============================================================ solar system (one shared group) */
  const solar = new THREE.Group();
  scene.add(solar);

  /* --- the Sun */
  const sunGroup = new THREE.Group();
  solar.add(sunGroup);
  const sunU = { uTime: U.time, uFade: { value: 1 }, uGain: { value: 1 } };
  const sunMat = new THREE.ShaderMaterial({
    uniforms: sunU,
    vertexShader: /* glsl */`
      varying vec3 vObj; varying vec3 vN; varying vec3 vW;
      void main(){
        vObj = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uTime; uniform float uFade; uniform float uGain;
      varying vec3 vObj; varying vec3 vN; varying vec3 vW;
      void main(){
        vec3 p = normalize(vObj);
        vec3 V = normalize(cameraPosition - vW);
        float mu = clamp(dot(normalize(vN), V), 0.0, 1.0);
        float t = uTime;
        float big = fbm3(p * 2.2 + vec3(0.0, t * 0.018, 0.0)) * 0.5 + 0.5;
        float gran = snoise(p * 34.0 + vec3(t * 0.05, -t * 0.03, t * 0.04)) * 0.5 + 0.5;
        float n = big * 0.72 + gran * 0.28;
        float spots = 0.6 * smoothstep(0.86, 0.9, snoise(p * 4.5 + vec3(13.0, 4.0, t * 0.004)) * 0.5 + 0.5);
        vec3 deep = vec3(0.80, 0.10, 0.025), amber = vec3(1.0, 0.42, 0.07), hot = vec3(1.0, 0.80, 0.48);
        vec3 col = mix(deep, amber, smoothstep(0.30, 0.62, n));
        col = mix(col, hot, smoothstep(0.66, 0.95, n) * (0.2 + 0.5 * mu));
        col *= 0.30 + 0.70 * pow(mu, 0.55);          /* limb darkening */
        col *= 1.0 - spots * 0.55;
        col += deep * pow(1.0 - mu, 2.5) * 0.9;       /* reddened limb */
        gl_FragColor = vec4(col * 1.25 * uGain * uFade, 1.0);
      }`
  });
  const sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 96, 64), sunMat);
  sunGroup.add(sun);

  /* corona: one camera-facing quad, rays and slow flares in the shader */
  const coronaU = {
    uTime: U.time, uFade: { value: 1 }, uScale: { value: SUN_R * 4.2 },
    uFlareA: { value: 0.8 }, uFlareK: { value: 0 }, uInner: { value: 0.96 },
    uColA: { value: new THREE.Vector3(1.0, 0.45, 0.10) }, uColB: { value: new THREE.Vector3(0.75, 0.07, 0.03) },
    uGain: { value: 1 }
  };
  const billboardVS = /* glsl */`
    uniform float uScale; varying vec2 vUv; varying float vFace;
    void main(){
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      vFace = smoothstep(0.35, 0.75, -normalize(mv.xyz).z) * smoothstep(uScale * 0.6, uScale * 1.2, -mv.z);
      mv.xy += position.xy * uScale;
      gl_Position = projectionMatrix * mv;
    }`;
  const coronaMat = new THREE.ShaderMaterial({
    uniforms: coronaU, vertexShader: billboardVS,
    fragmentShader: NOISE + /* glsl */`
      uniform float uTime, uFade, uScale, uFlareA, uFlareK, uInner, uGain; uniform vec3 uColA, uColB;
      varying vec2 vUv; varying float vFace;
      void main(){
        vec2 q = (vUv - 0.5) * 2.0;
        float r = length(q) * (uScale / ${SUN_R.toFixed(1)});      /* in solar radii */
        float ang = atan(q.y, q.x);
        vec2 dir = q / max(length(q), 1e-4);
        float rays = snoise(vec3(dir * 2.6, uTime * 0.035 + r * 0.22)) * 0.5 + 0.5;
        rays = mix(rays, snoise(vec3(dir * 7.0, uTime * 0.05 - r * 0.4)) * 0.5 + 0.5, 0.35);
        float x = max(r - 1.0, 0.0);
        float glow = exp(-x * 3.0) * 0.55 + exp(-x * 1.1) * 0.12;
        glow *= 0.62 + 0.75 * rays;
        float da = abs(atan(sin(ang - uFlareA), cos(ang - uFlareA)));
        glow += uFlareK * exp(-da * da * 30.0) * exp(-x * 1.4) * 1.6;
        glow *= smoothstep(uInner, 1.02, r);
        glow *= 1.0 - smoothstep(0.82, 1.0, length(q));
        vec3 col = mix(uColA, uColB, clamp(x * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(col * glow * uFade * uGain * vFace, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const quad = new THREE.PlaneGeometry(2, 2);
  const corona = new THREE.Mesh(quad, coronaMat);
  corona.frustumCulled = false; corona.renderOrder = 2;
  sunGroup.add(corona);

  /* prominences: a few arcs merged into one geometry, one draw call */
  const promMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uFade: sunU.uFade },
    vertexShader: /* glsl */`
      attribute float aSeed; varying vec2 vUv; varying float vSeed;
      void main(){ vUv = uv; vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uTime, uFade; varying vec2 vUv; varying float vSeed;
      void main(){
        float n = snoise(vec3(vUv.x * 9.0 + vSeed * 10.0, vUv.y * 3.0, uTime * 0.12 + vSeed)) * 0.5 + 0.5;
        float ends = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        float pulse = 0.65 + 0.35 * sin(uTime * 0.21 + vSeed * 6.0);
        float a = ends * smoothstep(0.25, 0.75, n) * pulse;
        vec3 col = mix(vec3(0.9, 0.12, 0.03), vec3(1.0, 0.5, 0.12), n);
        gl_FragColor = vec4(col * a * 1.1 * uFade, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  {
    const R = rng(17), parts = [];
    for (let k = 0; k < 5; k++) {
      const a = new V3(R() - 0.5, R() * 1.2 - 0.6, R() - 0.5).normalize();
      const tang = new V3().crossVectors(a, new V3(R(), R(), R()).normalize()).normalize();
      const span = 0.18 + R() * 0.25;
      const p0 = a.clone().addScaledVector(tang, -span).normalize().multiplyScalar(SUN_R * 0.98);
      const p1 = a.clone().addScaledVector(tang, span).normalize().multiplyScalar(SUN_R * 0.98);
      const pc = a.clone().multiplyScalar(SUN_R * (1.45 + R() * 0.45));
      const curve = new THREE.QuadraticBezierCurve3(p0, pc, p1);
      const tube = new THREE.TubeGeometry(curve, 48, 0.07 + R() * 0.08, 8, false);
      parts.push({ g: tube, seed: R() });
    }
    let nv = 0, ni = 0;
    parts.forEach(p => { nv += p.g.attributes.position.count; ni += p.g.index.count; });
    const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), seed = new Float32Array(nv), idx = new Uint32Array(ni);
    let ov = 0, oi = 0;
    parts.forEach(p => {
      pos.set(p.g.attributes.position.array, ov * 3);
      uv.set(p.g.attributes.uv.array, ov * 2);
      seed.fill(p.seed, ov, ov + p.g.attributes.position.count);
      const ix = p.g.index.array;
      for (let i = 0; i < ix.length; i++) idx[oi + i] = ix[i] + ov;
      ov += p.g.attributes.position.count; oi += ix.length;
      p.g.dispose();
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const prom = new THREE.Mesh(g, promMat);
    prom.renderOrder = 3;
    sunGroup.add(prom);
  }

  /* sunlight for the standard-material asteroids */
  const sunLight = new THREE.PointLight(0xffd6b0, 2.6, 0, 0);
  solar.add(sunLight);
  scene.add(new THREE.AmbientLight(0x2a3448, 0.35));

  onStep('Charting the orbits', 0.32);
  await nextFrame();

  /* --- planets: one shader family. Bump from the albedo's own relief,
     terminator scattering, sunlit rims; Earth adds ocean glint and city
     lights on its night side; Saturn receives the shadow of its rings. */
  const planetVS = /* glsl */`
    varying vec3 vN; varying vec3 vW; varying vec2 vUv;
    void main(){
      vUv = uv;
      vN = normalize(mat3(modelMatrix) * normal);
      vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`;
  const planetFS = (body) => NOISE + /* glsl */`
    uniform sampler2D uMap; uniform vec3 uAtmo; uniform float uTime; uniform float uAlpha; uniform float uBump;
    uniform vec3 uRingN; uniform vec3 uCenter; uniform vec2 uRingR; uniform sampler2D uRingMap;
    varying vec3 vN; varying vec3 vW; varying vec2 vUv;
    vec3 bumpN(vec3 N, float h){
      vec3 dpx = dFdx(vW), dpy = dFdy(vW);
      float dhx = dFdx(h), dhy = dFdy(h);
      vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
      float det = dot(dpx, r1);
      vec3 g = sign(det) * (dhx * r1 + dhy * r2);
      return normalize(abs(det) * N - g * uBump);
    }
    void main(){
      vec3 N0 = normalize(vN);
      vec3 L = normalize(-vW);                      /* the Sun sits at the origin */
      vec3 V = normalize(cameraPosition - vW);
      float h = 0.0; float ocean = 0.0;
      ${body}
      vec3 N = N0;
      #ifdef BUMP
        N = bumpN(N0, h);
      #endif
      float ndl = dot(N, L), ndl0 = dot(N0, L);
      float diff = smoothstep(-0.06, 0.45, ndl0) * (0.3 + 0.7 * max(ndl, 0.0));
      #ifdef SATURN
        /* the rings' shadow falling across the globe */
        float denom = dot(L, uRingN);
        if (abs(denom) > 1e-4) {
          float t = dot(uCenter - vW, uRingN) / denom;
          if (t > 0.0) {
            float rr = length(vW + L * t - uCenter);
            if (rr > uRingR.x && rr < uRingR.y) {
              float a = texture2D(uRingMap, vec2(0.5 + 0.5 * rr / uRingR.y, 0.5)).a;
              diff *= 1.0 - a * 0.85;
            }
          }
        }
      #endif
      vec3 sun = vec3(1.0, 0.93, 0.84) * 1.6;
      vec3 col = alb * diff * sun + alb * 0.01;
      /* light scattering along the terminator */
      col += uAtmo * exp(-pow(ndl0 / 0.16, 2.0)) * 0.10;
      float fres = pow(1.0 - max(dot(N0, V), 0.0), 3.0);
      col += uAtmo * fres * smoothstep(-0.3, 0.35, ndl0) * 0.85;
      #ifdef EARTH
        vec3 H = normalize(L + V);
        float glint = pow(max(dot(N0, H), 0.0), 90.0) * 1.8 + pow(max(dot(N0, H), 0.0), 14.0) * 0.12;
        col += vec3(1.0, 0.86, 0.66) * glint * ocean * step(0.0, ndl0);
        float lat = abs(vUv.y - 0.5) * 2.0;
        float city = snoise(vec3(vUv * vec2(220.0, 110.0), 7.0)) * 0.5 + 0.5;
        float region = snoise(vec3(vUv * vec2(18.0, 9.0), 3.0)) * 0.5 + 0.5;
        float lights = (1.0 - ocean) * smoothstep(0.62, 0.9, city) * smoothstep(0.35, 0.7, region) * (1.0 - smoothstep(0.62, 0.8, lat));
        col += vec3(1.0, 0.62, 0.26) * lights * smoothstep(0.08, -0.22, ndl0) * 1.2;
      #endif
      gl_FragColor = vec4(col, alpha * uAlpha);
    }`;
  const texBody = 'vec4 tx = texture2D(uMap, vUv); vec3 alb = tx.rgb; float alpha = 1.0; h = dot(alb, vec3(0.33));';
  const earthBody = /* glsl */`
    vec4 tx = texture2D(uMap, vUv); vec3 alb = tx.rgb; float alpha = 1.0;
    ocean = smoothstep(0.015, 0.06, alb.b - alb.r * 0.9 - 0.02);
    h = (1.0 - ocean) * dot(alb, vec3(0.5));`;
  const cloudBody = 'vec4 tx = texture2D(uMap, vUv); vec3 alb = vec3(0.74); float alpha = tx.a; h = tx.a;';
  const jupiterBody = /* glsl */`
    float lat = vUv.y;
    vec3 q = vec3(vUv.x * 9.0, lat * 26.0, uTime * 0.006);
    float warp = fbm3(q) * 0.035 + fbm3(q * 2.7 + 4.0) * 0.012;
    float l2 = lat + warp;
    float b = sin(l2 * 3.14159 * 17.0) * 0.5 + 0.5;
    float b2 = sin(l2 * 3.14159 * 43.0 + 1.3) * 0.5 + 0.5;
    float streak = fbm3(vec3(vUv.x * 30.0, l2 * 220.0, 2.0)) * 0.5 + 0.5;
    vec3 cream = vec3(0.90, 0.83, 0.70), tan_ = vec3(0.70, 0.50, 0.31), brown = vec3(0.40, 0.24, 0.14), pale = vec3(0.96, 0.93, 0.86);
    vec3 alb = mix(tan_, cream, smoothstep(0.25, 0.75, b));
    alb = mix(alb, brown, smoothstep(0.7, 1.0, b2) * 0.5 * smoothstep(0.1, 0.35, abs(lat - 0.5)));
    alb = mix(alb, pale, smoothstep(0.62, 0.9, streak) * 0.3);
    alb *= 0.82 + 0.3 * streak;
    /* the Great Red Spot, with a swirl around it */
    vec2 sp = vec2((fract(vUv.x - 0.22) - 0.5) * 2.0, (lat - 0.36) * 9.0) * vec2(4.2, 1.0);
    float rr = length(sp);
    float ang = atan(sp.y, sp.x) + rr * 3.0 - uTime * 0.05;
    float swirl = sin(ang * 3.0) * 0.5 + 0.5;
    float grs = smoothstep(0.42, 0.12, rr);
    alb = mix(alb, mix(vec3(0.66, 0.24, 0.12), vec3(0.82, 0.42, 0.24), swirl), grs * 0.9);
    alb = mix(alb, pale * 0.95, smoothstep(0.5, 0.42, rr) * smoothstep(0.38, 0.45, rr) * 0.5);
    alb *= 0.9;
    h = 0.0;
    float alpha = 1.0;`;
  /* sunlit atmosphere halos: back faces of a slightly larger sphere */
  const haloShellMat = (color, k) => new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Vector3(...color) }, uK: { value: k } },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vW;
      void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uK; varying vec3 vN; varying vec3 vW;
      void main(){
        vec3 N = normalize(vN), V = normalize(cameraPosition - vW), L = normalize(-vW);
        float g = 1.0 + dot(N, V);               /* 0 at the centre … 1 at the outer edge */
        float glow = pow(clamp(g, 0.0, 1.0), 5.0) * smoothstep(1.0, 0.82, g);
        float lit = smoothstep(-0.45, 0.6, dot(N, L));
        gl_FragColor = vec4(uColor * glow * lit * uK, 1.0);
      }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });

  const planetMeshes = [], planetPivots = [], planetMats = [];
  let earthClouds = null, moon = null, moonPivot = null, saturnRing = null;
  const sphere64 = new THREE.SphereGeometry(1, 64, 40);
  const sphere96 = new THREE.SphereGeometry(1, 128, 80);
  for (let i = 0; i < PLANETS.length; i++) {
    const P = PLANETS[i];
    const uniforms = {
      uMap: { value: null }, uAtmo: { value: new THREE.Vector3(...P.atmo) },
      uTime: U.time, uAlpha: { value: 1 }
    };
    if (P.tex) uniforms.uMap.value = tex(TEX[P.tex]());
    Object.assign(uniforms, {
      uBump: { value: P.bump || 0 }, uRingN: { value: new V3(0, 1, 0) }, uCenter: { value: new V3() },
      uRingR: { value: new THREE.Vector2(3.6, 6.8) }, uRingMap: { value: null }
    });
    const defines = {};
    if (P.bump) defines.BUMP = '';
    if (P.name === 'Earth') defines.EARTH = '';
    if (P.rings) defines.SATURN = '';
    const mat = new THREE.ShaderMaterial({
      uniforms, defines, vertexShader: planetVS,
      fragmentShader: planetFS(P.jupiter ? jupiterBody : P.name === 'Earth' ? earthBody : texBody)
    });
    planetMats.push(mat);
    const pivot = new THREE.Group();
    planetBase(i, pivot.position);
    const tilt = new THREE.Group();
    tilt.rotation.z = P.tilt;
    const mesh = new THREE.Mesh(P.name === 'Earth' || P.rings || P.jupiter ? sphere96 : sphere64, mat);
    mesh.scale.setScalar(P.size);
    tilt.add(mesh);
    if (P.halo) {
      const shell = new THREE.Mesh(sphere64, haloShellMat(P.halo[0], P.halo[1]));
      shell.scale.setScalar(P.size * (P.halo[2] || 1.1));
      shell.renderOrder = 2;
      tilt.add(shell);
    }
    pivot.add(tilt);
    solar.add(pivot);
    planetMeshes.push(mesh);
    planetPivots.push(pivot);

    if (P.name === 'Earth') {
      const cm = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: tex(TEX.clouds()) }, uAtmo: { value: new THREE.Vector3(0.35, 0.6, 1.0) }, uTime: U.time, uAlpha: { value: 0.9 }, uBump: { value: 0 } },
        vertexShader: planetVS, fragmentShader: planetFS(cloudBody),
        transparent: true, depthWrite: false
      });
      earthClouds = new THREE.Mesh(sphere64, cm);
      earthClouds.scale.setScalar(P.size * 1.015);
      tilt.add(earthClouds);
      const mm = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: tex(TEX.moon()) }, uAtmo: { value: new THREE.Vector3(0, 0, 0) }, uTime: U.time, uAlpha: { value: 1 }, uBump: { value: 0.35 } },
        defines: { BUMP: '' },
        vertexShader: planetVS, fragmentShader: planetFS(texBody)
      });
      moonPivot = new THREE.Group();
      moon = new THREE.Mesh(new THREE.SphereGeometry(0.27, 64, 40), mm);
      moon.position.set(2.4, 0.25, 0);
      moonPivot.add(moon);
      pivot.add(moonPivot);
    }
    if (P.rings) {
      const ringGeo = new THREE.RingGeometry(3.6 / 2.9, 6.8 / 2.9, 160, 1);
      const rm = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex(TEX.ring()) },
          uCenter: { value: new V3() }, uRad: { value: P.size }
        },
        vertexShader: /* glsl */`
          varying vec2 vUv; varying vec3 vW;
          void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
          uniform sampler2D uMap; uniform vec3 uCenter; uniform float uRad;
          varying vec2 vUv; varying vec3 vW;
          void main(){
            vec4 t = texture2D(uMap, vUv);
            vec3 L = normalize(-vW);
            vec3 oc = uCenter - vW;
            float b = dot(oc, L);
            float d2 = dot(oc, oc) - b * b;
            float lit = 1.0;
            if (b > 0.0) lit = mix(0.06, 1.0, smoothstep(uRad * uRad * 0.86, uRad * uRad * 1.08, d2));
            vec3 V = normalize(cameraPosition - vW);
            float fwd = pow(max(dot(-V, L), 0.0), 6.0);          /* rings glow when backlit */
            vec3 col = t.rgb * lit * vec3(1.0, 0.93, 0.84) * (1.25 + fwd * 1.4);
            gl_FragColor = vec4(col, t.a * (0.9 + fwd * 0.1));
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide
      });
      mat.uniforms.uRingMap.value = rm.uniforms.uMap.value;
      saturnRing = new THREE.Mesh(ringGeo, rm);
      saturnRing.rotation.x = -Math.PI / 2;
      mesh.add(saturnRing);           /* inherits the planet's scale and tilt */
    }
  }

  /* --- orbit lines: one shared material, faded on the timeline */
  const orbitMat = new THREE.LineBasicMaterial({ color: 0xdfe7e0, transparent: true, opacity: 0, depthWrite: false });
  const orbits = new THREE.Group();
  solar.add(orbits);
  PLANETS.forEach(P => {
    const pts = new Float32Array(256 * 3);
    for (let k = 0; k < 256; k++) { const a = k / 256 * TAU; pts.set([Math.cos(a) * P.r, 0, Math.sin(a) * P.r], k * 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    orbits.add(new THREE.LineLoop(g, orbitMat));
  });

  /* --- asteroid belt: InstancedMesh */
  const belt = new THREE.Group();
  solar.add(belt);
  {
    const rock = new THREE.IcosahedronGeometry(1, 1);
    const p = rock.attributes.position, R = rng(5);
    const seen = new Map();
    for (let i = 0; i < p.count; i++) {
      const key = p.getX(i).toFixed(3) + p.getY(i).toFixed(3) + p.getZ(i).toFixed(3);
      if (!seen.has(key)) seen.set(key, 0.7 + R() * 0.5);
      const s = seen.get(key);
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.8, p.getZ(i) * s);
    }
    rock.computeVertexNormals();
    const N = Math.round(1700 * PART);
    const im = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ color: 0x6f665c, roughness: 1, metalness: 0, flatShading: true }), N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new V3(), t = new V3();
    for (let i = 0; i < N; i++) {
      const a = R() * TAU;
      const g = (R() + R() + R()) / 3;
      const r = 30.5 + g * 7.5;
      t.set(Math.cos(a) * r, (R() - 0.5) * 1.4 * (0.4 + g), Math.sin(a) * r);
      e.set(R() * TAU, R() * TAU, R() * TAU); q.setFromEuler(e);
      const big = R() < 0.03 ? 2.2 : 1;
      const k = (0.05 + Math.pow(R(), 3) * 0.28) * big;
      s.set(k, k * (0.6 + R() * 0.5), k);
      m.compose(t, q, s); im.setMatrixAt(i, m);
    }
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    belt.add(im);
    animated.push({ inst: im, n: N });
  }

  /* --- Kuiper dust: sparse points */
  const dustMat = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: dpr }, uFade: { value: 1 } },
    vertexShader: /* glsl */`
      attribute float aSize; uniform float uPx; varying float vA;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uPx * 160.0 / -mv.z, 0.6, 3.0 * uPx); vA = aSize; }`,
    fragmentShader: /* glsl */`
      uniform float uFade; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.1, d);
        gl_FragColor = vec4(vec3(0.62, 0.68, 0.78) * a * (0.35 + vA) * uFade, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  {
    const N = Math.round(2600 * PART), R = rng(9);
    const pos = new Float32Array(N * 3), sz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = R() * TAU, r = 96 + Math.pow(R(), 0.7) * 30;
      pos.set([Math.cos(a) * r, (R() - 0.5) * 7, Math.sin(a) * r], i * 3);
      sz[i] = 0.2 + R() * 0.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    const dust = new THREE.Points(g, dustMat);
    dust.frustumCulled = false;
    solar.add(dust);
    animated.push({ geo: g, n: N });
  }

  onStep('Seeding the nursery', 0.5);
  await nextFrame();

  /* ============================================================ the Hand of God (PSR B1509-58)
     A pulsar at the wrist blows a wind of particles that glows as a hand:
     a warm palm, blue-violet fingers, and the red cloud RCW 89 at the
     fingertips. Built from a few dozen soft sprites, each stretched along
     its own finger, so the frame stays airy and cheap to fill. */
  const nebula = new THREE.Group();
  nebula.position.copy(NEB_C);
  scene.add(nebula);
  const atlas = tex(TEX.handAtlas(narrow ? 256 : 512), false);
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  const nebU = { uTime: U.time, uAtlas: { value: atlas }, uOpacity: { value: 0 } };
  const handMat = new THREE.ShaderMaterial({
    uniforms: nebU,
    vertexShader: /* glsl */`
      attribute vec3 iOffset; attribute vec3 iDir; attribute float iScale; attribute float iStretch;
      attribute float iCell; attribute float iTint; attribute float iBright; attribute float iSeed;
      uniform float uTime;
      varying vec2 vUv; varying float vTint; varying float vBright; varying float vNear; varying float vSeed;
      void main(){
        vec2 base = vec2(mod(iCell, 2.0), floor(iCell / 2.0)) * 0.5;
        vUv = base + uv * 0.5;
        vTint = iTint; vBright = iBright; vSeed = iSeed;
        vec3 o = iOffset + vec3(sin(uTime * 0.05 + iSeed * 9.0), cos(uTime * 0.04 + iSeed * 7.0), 0.0) * 0.35;
        vec4 mv = modelViewMatrix * vec4(o, 1.0);
        vec3 dv = (modelViewMatrix * vec4(iDir, 0.0)).xyz;
        float a = atan(dv.y, dv.x);
        vec2 p = position.xy * vec2(iScale * iStretch, iScale);
        mv.xy += vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a));
        vNear = smoothstep(iScale * 0.4, iScale * 1.4, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas; uniform float uOpacity; uniform float uTime;
      varying vec2 vUv; varying float vTint; varying float vBright; varying float vNear; varying float vSeed;
      vec3 palette(float k){
        vec3 gold = vec3(1.0, 0.70, 0.34), violet = vec3(0.52, 0.36, 1.0), blue = vec3(0.30, 0.46, 1.0), red = vec3(1.0, 0.18, 0.09);
        if (k < 0.33) return mix(gold, violet, k / 0.33);
        if (k < 0.66) return mix(violet, blue, (k - 0.33) / 0.33);
        return mix(blue, red, smoothstep(0.66, 1.0, k));
      }
      void main(){
        float t = texture2D(uAtlas, vUv).r;
        if (t < 0.01) discard;
        float shimmer = 0.9 + 0.1 * sin(uTime * 0.35 + vSeed * 20.0);
        float core = smoothstep(0.55, 1.0, t);
        vec3 col = palette(vTint) * pow(t, 1.4) + vec3(1.0, 0.92, 0.82) * core * 0.35;
        gl_FragColor = vec4(col * vBright * shimmer * uOpacity * vNear * 0.42, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  function sprites(list, order) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const n = list.length;
    const A = (k, size) => new Float32Array(n * size);
    const off = A('o', 3), dir = A('d', 3), sc = A('s', 1), st = A('st', 1), cell = A('c', 1), tint = A('t', 1), br = A('b', 1), sd = A('sd', 1);
    list.forEach((b, i) => {
      off.set([b.o.x, b.o.y, b.o.z], i * 3); dir.set([b.d.x, b.d.y, b.d.z], i * 3);
      sc[i] = b.s; st[i] = b.st; cell[i] = b.c; tint[i] = b.t; br[i] = b.b; sd[i] = b.sd;
    });
    g.setAttribute('iOffset', new THREE.InstancedBufferAttribute(off, 3));
    g.setAttribute('iDir', new THREE.InstancedBufferAttribute(dir, 3));
    g.setAttribute('iScale', new THREE.InstancedBufferAttribute(sc, 1));
    g.setAttribute('iStretch', new THREE.InstancedBufferAttribute(st, 1));
    g.setAttribute('iCell', new THREE.InstancedBufferAttribute(cell, 1));
    g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 1));
    g.setAttribute('iBright', new THREE.InstancedBufferAttribute(br, 1));
    g.setAttribute('iSeed', new THREE.InstancedBufferAttribute(sd, 1));
    g.instanceCount = n;
    const mesh = new THREE.Mesh(g, handMat);
    mesh.frustumCulled = false; mesh.renderOrder = order;
    nebula.add(mesh);
    return mesh;
  }
  const handPoints = { pulsar: new V3(), knots: [] };
  {
    const R = rng(1509);
    /* the hand is laid out in the plane that faces the chapter's camera */
    const toCam = new V3(40, 30, 160).sub(NEB_C).normalize();
    const fwdH = toCam.clone().negate();
    const rgt = new V3().crossVectors(fwdH, UP).normalize();
    const upH = new V3().crossVectors(rgt, fwdH).normalize();
    const F = new V3(14, -4, 10);                                    /* the chapter's focus, local */
    const at = (x, y, z = 0) => F.clone().addScaledVector(rgt, x * 0.86 + 12).addScaledVector(upH, y * 0.86 - 2).addScaledVector(toCam, z);
    const dirA = deg => { const a = THREE.MathUtils.degToRad(deg); return rgt.clone().multiplyScalar(Math.cos(a)).addScaledVector(upH, Math.sin(a)); };
    const list = [];
    const pulsar = at(-16, -24, 4);
    handPoints.pulsar.copy(pulsar);
    const palm = pulsar.clone().addScaledVector(dirA(62), 11);
    /* deep, faint dust behind everything for depth */
    for (let i = 0; i < (narrow ? 5 : 8); i++) {
      list.push({ o: at((R() - 0.5) * 150, (R() - 0.5) * 90, -40 - R() * 40), d: dirA(R() * 360), s: 46 + R() * 30, st: 1.3,
        c: Math.floor(R() * 2), t: 0.45 + R() * 0.2, b: 0.18 + R() * 0.12, sd: R() });
    }
    /* the palm: warm near the pulsar, cooling outward */
    for (let i = 0; i < (narrow ? 5 : 8); i++) {
      const a = R() * 360, r = R() * 9;
      list.push({ o: palm.clone().addScaledVector(dirA(a), r).addScaledVector(toCam, (R() - 0.5) * 6), d: dirA(a), s: 12 + R() * 9, st: 1.2 + R() * 0.5,
        c: Math.floor(R() * 2), t: r < 4 ? 0.06 : 0.2 + R() * 0.12, b: 0.62 - r * 0.03, sd: R() });
    }
    /* five fingers fanning up and to the right, each a chain of stretched strands */
    const fingers = [[24, 24, 0.75], [50, 40, 1.0], [68, 46, 1.0], [86, 42, 0.95], [104, 34, 0.85]];
    const tips = [];
    fingers.forEach(([ang, len, w], fi) => {
      const n = narrow ? 6 : 10;
      let p = palm.clone().addScaledVector(dirA(ang), 7);
      for (let k = 0; k < n; k++) {
        const f = k / (n - 1);
        const a = ang + f * 9 * (fi % 2 ? 1 : -1) + (R() - 0.5) * 6;
        const d = dirA(a);
        list.push({ o: p.clone().addScaledVector(toCam, (R() - 0.5) * 5), d, s: (6.4 - f * 2.2) * w, st: 2.1 + R() * 0.8,
          c: 2 + Math.floor(R() * 2), t: f < 0.2 ? 0.08 + f : 0.3 + f * 0.32 + R() * 0.06, b: (0.95 - f * 0.4) * w, sd: R() });
        p.addScaledVector(d, len / n);
      }
      tips.push(p.clone());
    });
    /* a faint jet running back from the pulsar toward the wrist */
    for (let k = 0; k < 3; k++) {
      list.push({ o: pulsar.clone().addScaledVector(dirA(236), 4 + k * 6), d: dirA(236), s: 3.2 - k * 0.6, st: 3.2,
        c: 2 + (k % 2), t: 0.55, b: 0.9 - k * 0.2, sd: R() });
    }
    /* RCW 89: the red cloud the fingertips reach into */
    const rcw = at(20, 34, -6);
    for (let i = 0; i < (narrow ? 7 : 12); i++) {
      const a = R() * 360, r = Math.sqrt(R()) * 15;
      const o = rcw.clone().addScaledVector(dirA(a), r).addScaledVector(toCam, (R() - 0.5) * 10);
      list.push({ o, d: dirA(a), s: 9 + R() * 10, st: 1.0 + R() * 0.3, c: Math.floor(R() * 2), t: 0.88 + R() * 0.12, b: 0.45 + R() * 0.45, sd: R() });
      if (i % 3 === 0) handPoints.knots.push(o.clone());
    }
    sprites(list, 4);
    nebula.userData.tips = tips;
  }
  /* the pulsar, bright knots in RCW 89, and a parallax star field inside the region */
  const nstarMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uPx: { value: dpr }, uOpacity: nebU.uOpacity },
    vertexShader: /* glsl */`
      attribute float aSize; attribute float aSeed; attribute vec3 aColor;
      uniform float uTime, uPx; varying vec3 vC; varying float vS;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float tw = aSize > 6.0 ? 0.8 + 0.2 * pow(0.5 + 0.5 * sin(uTime * 2.4), 6.0) : 0.85 + 0.15 * sin(uTime * (0.3 + aSeed) + aSeed * 30.0);
        gl_PointSize = clamp(aSize * uPx * 300.0 / -mv.z, 1.0, 160.0 * uPx) * tw; vC = aColor * tw; vS = aSize; }`,
    fragmentShader: /* glsl */`
      uniform float uOpacity; varying vec3 vC; varying float vS;
      void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q);
        float core = exp(-d * d * 140.0), halo = exp(-d * 9.0) * 0.3;
        float spike = (exp(-abs(q.x) * 70.0) * exp(-abs(q.y) * 5.0) + exp(-abs(q.y) * 70.0) * exp(-abs(q.x) * 5.0)) * step(4.0, vS) * 0.55;
        float a = (core + halo + spike) * smoothstep(0.5, 0.3, d);
        gl_FragColor = vec4(vC * a * uOpacity, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  {
    const R = rng(33);
    const special = [{ p: handPoints.pulsar, s: 9, c: [2.6, 2.4, 2.9] }].concat(handPoints.knots.map(k => ({ p: k, s: 4.5, c: [2.4, 0.9, 0.6] })));
    const N = Math.round(2400 * PART) + special.length;
    const pos = new Float32Array(N * 3), sz = new Float32Array(N), sd = new Float32Array(N), col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      if (i < special.length) {
        const sp = special[i];
        pos.set([sp.p.x, sp.p.y, sp.p.z], i * 3); sz[i] = sp.s; col.set(sp.c, i * 3);
      } else {
        pos.set([(R() - 0.5) * 320, (R() - 0.5) * 160, (R() - 0.5) * 300], i * 3);
        sz[i] = 0.25 + Math.pow(R(), 4) * 1.6;
        const w = R();
        col.set(w < 0.6 ? [0.85, 0.88, 0.95] : w < 0.85 ? [1.0, 0.7, 0.45] : [0.7, 0.75, 1.0], i * 3);
      }
      sd[i] = R();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(g, nstarMat);
    pts.frustumCulled = false; pts.renderOrder = 7;
    nebula.add(pts);
    animated.push({ geo: g, n: N, keep: special.length });
  }

  onStep('Bending the light', 0.66);
  await nextFrame();

  /* ============================================================ black hole */
  const bh = new THREE.Group();
  bh.position.copy(BH_C);
  scene.add(bh);
  const horizon = new THREE.Mesh(new THREE.SphereGeometry(BH_R, 64, 32), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  horizon.renderOrder = 1;
  bh.add(horizon);

  /* the disk plane: tilted toward the approach so its upper face shows */
  const diskPlane = new THREE.Group();
  bh.add(diskPlane);

  const bhU = { uTime: U.time, uOpacity: { value: 0 }, uFeed: { value: 0 }, uPulse: { value: 0 } };
  const TEMP = /* glsl */`
    vec3 temp(float k){                 /* 0 = outer (cool) … 1 = inner (hot) */
      vec3 verm = vec3(0.85, 0.10, 0.04), amber = vec3(1.0, 0.45, 0.10), white = vec3(1.0, 0.88, 0.72);
      return k < 0.55 ? mix(verm, amber, smoothstep(0.0, 0.55, k)) : mix(amber, white, smoothstep(0.55, 1.0, k));
    }`;
  const diskMat = new THREE.ShaderMaterial({
    uniforms: bhU,
    vertexShader: /* glsl */`
      varying vec2 vP; varying float vDop;
      void main(){
        vP = position.xy;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vec3 vel = normalize(mat3(modelMatrix) * vec3(-position.y, position.x, 0.0));
        vec3 toCam = normalize(cameraPosition - w.xyz);
        vDop = dot(vel, toCam);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: NOISE + TEMP + /* glsl */`
      uniform float uTime, uOpacity, uFeed, uPulse;
      varying vec2 vP; varying float vDop;
      void main(){
        float r = length(vP);
        float k = clamp(1.0 - (r - ${DISK_IN.toFixed(1)}) / ${(DISK_OUT - DISK_IN).toFixed(1)}, 0.0, 1.0);
        /* Keplerian shear: inner gas laps the outer gas, winding the
           turbulence into fine spiral filaments (noise in log-polar space) */
        float lr = log(r);
        float th = atan(vP.y, vP.x) - uTime * 2.4 / pow(r, 1.5) + lr * 2.6;
        vec2 cs = vec2(cos(th), sin(th));
        float n1 = snoise(vec3(cs * 2.0, lr * 6.0));
        float n2 = snoise(vec3(cs * 5.0, lr * 17.0 + 3.0));
        float n3 = snoise(vec3(cs * 11.0, lr * 44.0 + 7.0));
        float fil = pow(1.0 - abs(snoise(vec3(cs * 3.0, lr * 70.0 + 11.0))), 7.0);
        float dens = 0.55 + 0.26 * n1 + 0.15 * n2 + 0.08 * n3;
        dens *= 0.72 + 0.65 * fil;
        dens *= 0.8 + 0.2 * sin(r * 6.0 + n1 * 2.5);                 /* faint ring structure */
        float inner = smoothstep(${DISK_IN.toFixed(1)}, ${(DISK_IN + 0.35).toFixed(2)}, r);
        float outer = 1.0 - smoothstep(${(DISK_OUT - 10.0).toFixed(1)}, ${DISK_OUT.toFixed(1)}, r);
        float isco = exp(-pow((r - ${(DISK_IN + 0.5).toFixed(2)}) / 0.4, 2.0));  /* the hot innermost edge */
        /* relativistic beaming: brighter and bluer on the approaching side */
        float D = 1.0 + 0.6 * vDop;
        float beam = D * D * D;
        vec3 col = temp(k) * max(dens, 0.0) * pow(k, 1.35) * 0.5 + vec3(1.0, 0.9, 0.78) * isco * 0.55;
        col = mix(col, col * vec3(0.82, 0.92, 1.25), clamp(vDop, 0.0, 1.0) * 0.55);
        col = mix(col, col * vec3(1.2, 0.72, 0.6), clamp(-vDop, 0.0, 1.0) * 0.45);
        col *= beam * inner * outer * (1.0 + uFeed * 0.6 + uPulse * 1.2);
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const disk = new THREE.Mesh(new THREE.RingGeometry(DISK_IN, DISK_OUT, 200, 12), diskMat);
  disk.renderOrder = 3;
  diskPlane.add(disk);

  /* lensed arc over the top + photon ring: one camera-facing quad */
  const haloU = { uTime: U.time, uOpacity: bhU.uOpacity, uScale: { value: 16 }, uDop: { value: 1 }, uPulse: bhU.uPulse, uFeed: bhU.uFeed };
  const haloMat = new THREE.ShaderMaterial({
    uniforms: haloU, vertexShader: billboardVS,
    fragmentShader: NOISE + TEMP + /* glsl */`
      uniform float uTime, uOpacity, uScale, uDop, uPulse, uFeed;
      varying vec2 vUv; varying float vFace;
      void main(){
        vec2 q = (vUv - 0.5) * 2.0 * uScale;           /* world units around the hole */
        float r = length(q);
        float up = q.y / max(r, 1e-3);
        float R0 = ${BH_R.toFixed(1)};
        /* photon ring: a razor-thin bright circle with a faint second image inside */
        float ring = exp(-pow((r - R0 * 1.09) / 0.06, 2.0)) * 1.8
                   + exp(-pow((r - R0 * 1.09) / 0.32, 2.0)) * 0.35
                   + exp(-pow((r - R0 * 1.035) / 0.035, 2.0)) * 0.5;
        /* the far side of the disk, lensed up and over the hole, with the
           same spiral filaments as the disk itself */
        float lr = log(max(r, 0.1));
        float th = atan(q.y, q.x) - uTime * 0.25 + lr * 2.6;
        vec2 cs = vec2(cos(th), sin(th));
        float n = 0.55 + 0.28 * snoise(vec3(cs * 2.0, lr * 7.0)) + 0.15 * snoise(vec3(cs * 6.0, lr * 20.0 + 3.0));
        float fil = pow(1.0 - abs(snoise(vec3(cs * 3.0, lr * 60.0 + 9.0))), 6.0);
        n *= 0.75 + 0.6 * fil;
        float k = clamp(1.0 - (r - R0 * 1.18) / 7.0, 0.0, 1.0);
        float arcTop = smoothstep(-0.3, 0.6, up) * smoothstep(R0 * 1.12, R0 * 1.32, r) * (1.0 - smoothstep(R0 * 1.8, R0 * 3.0, r))
                     * (0.6 + 0.4 * smoothstep(0.2, 0.95, up));
        float arcBot = smoothstep(0.1, -0.7, up) * exp(-pow((r - R0 * 1.22) / 0.28, 2.0)) * 0.6;
        float side = 1.0 + 0.6 * uDop * clamp(q.x / max(r, 1e-3), -1.0, 1.0);
        vec3 col = temp(0.4 + 0.6 * k) * (arcTop + arcBot) * max(n, 0.0) * side * 0.62;
        col = mix(col, col * vec3(0.85, 0.93, 1.2), clamp(uDop * q.x / max(r, 1e-3), 0.0, 1.0) * 0.5);
        col += vec3(1.0, 0.88, 0.7) * ring * side * 0.75;
        col *= 1.0 + uFeed * 0.5 + uPulse * 1.2;
        col *= 1.0 - smoothstep(0.86, 1.0, length(vUv - 0.5) * 2.0);
        gl_FragColor = vec4(col * uOpacity * vFace, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const halo = new THREE.Mesh(quad, haloMat);
  halo.frustumCulled = false; halo.renderOrder = 4;
  bh.add(halo);

  /* the companion star: a small copy of the Sun's shader, stretched as it falls */
  const starU = { uTime: U.time, uFade: { value: 1 }, uGain: { value: 1.25 } };
  const compMat = new THREE.ShaderMaterial({ uniforms: starU, vertexShader: sunMat.vertexShader, fragmentShader: sunMat.fragmentShader });
  const companion = new THREE.Group();
  const compStar = new THREE.Mesh(new THREE.SphereGeometry(1.5, 48, 32), compMat);
  companion.add(compStar);
  const compGlowU = Object.assign({}, coronaU, {
    uFade: starU.uFade, uScale: { value: 7 }, uFlareK: { value: 0 }, uFlareA: { value: 0 }, uInner: { value: 0.0 },
    uColA: { value: new THREE.Vector3(1.0, 0.6, 0.25) }, uColB: { value: new THREE.Vector3(0.9, 0.12, 0.04) },
    uGain: { value: 0.6 }
  });
  const compGlow = new THREE.Mesh(quad, new THREE.ShaderMaterial({
    uniforms: compGlowU, vertexShader: billboardVS,
    fragmentShader: coronaMat.fragmentShader.replace('/ ' + SUN_R.toFixed(1) + ')', '/ 1.5)'),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  compGlow.frustumCulled = false; compGlow.renderOrder = 5;
  diskPlane.add(companion);
  diskPlane.add(compGlow);

  /* the tidal stream: positions computed in the shader from the star's progress */
  const STAR_GLSL = /* glsl */`
    float starR(float s){ return 4.6 + 44.0 * pow(1.0 - s, 1.5); }
    float starTh(float s){ return 0.6 + 5.0 * s + 4.0 * s * s; }
    float starZ(float s){ return 3.0 * (1.0 - s); }`;
  const starR = s => 4.6 + 44 * Math.pow(1 - s, 1.5);
  const starTh = s => 0.6 + 5 * s + 4 * s * s;
  const starZ = s => 3 * (1 - s);
  const streamU = { uTime: U.time, uProg: { value: 0 }, uPx: { value: dpr }, uOpacity: { value: 0 } };
  const streamMat = new THREE.ShaderMaterial({
    uniforms: streamU,
    vertexShader: STAR_GLSL + /* glsl */`
      attribute float aRel; attribute float aSeed; attribute float aSide;
      uniform float uProg, uTime, uPx;
      varying vec3 vC; varying float vA;
      void main(){
        float age = uProg - aRel;
        if (age <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; vC = vec3(0.0); return; }
        float r0 = starR(aRel) + aSide * (0.4 + aSeed * 1.6) * (1.0 + age * 4.0);
        float rIn = ${DISK_IN.toFixed(1)} + 0.3 + aSeed * 6.0;
        float r = rIn + (r0 - rIn) * exp(-age * (4.5 + aSeed * 4.0));
        float th = starTh(aRel) + age * (5.0 + aSeed * 3.0) + aSide * 0.05 + (r0 - r) * 0.05
                 + uTime * 0.35 / sqrt(r + 1.0);
        float z = starZ(aRel) * exp(-age * 5.0) + (aSeed - 0.5) * 0.25;
        vec3 p = vec3(cos(th) * r, sin(th) * r, z);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float k = clamp(age * 4.0, 0.0, 1.0);
        vec3 amber = vec3(1.0, 0.5, 0.12), white = vec3(1.0, 0.9, 0.78), verm = vec3(0.95, 0.14, 0.05);
        vC = k < 0.5 ? mix(amber, white, k * 2.0) : mix(white, verm, (k - 0.5) * 2.0);
        vA = smoothstep(0.0, 0.01, age) * mix(0.25, 1.0, 1.0 - smoothstep(0.3, 0.75, age));
        gl_PointSize = clamp((0.6 + aSeed * 1.2) * uPx * 120.0 / -mv.z, 1.0, 10.0 * uPx);
      }`,
    fragmentShader: /* glsl */`
      uniform float uOpacity; varying vec3 vC; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vC * a * vA * uOpacity * 0.7, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  {
    const N = Math.round(3600 * PART), R = rng(44);
    const rel = new Float32Array(N), sd = new Float32Array(N), side = new Float32Array(N), pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { rel[i] = 0.18 + R() * 0.78; sd[i] = R(); side[i] = R() < 0.5 ? -1 : 1; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRel', new THREE.BufferAttribute(rel, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    const stream = new THREE.Points(g, streamMat);
    stream.frustumCulled = false; stream.renderOrder = 6;
    diskPlane.add(stream);
    animated.push({ geo: g, n: N });
  }

  onStep('Laying the path', 0.78);
  await nextFrame();

  /* ============================================================ camera path */
  const tmp = new V3();
  const E0 = planetBase(2, new V3()), M0 = planetBase(0, new V3()), Ve0 = planetBase(1, new V3()), Ma0 = planetBase(3, new V3());
  const J0 = planetBase(4, new V3()), S0 = planetBase(5, new V3()), Ur0 = planetBase(6, new V3()), N0 = planetBase(7, new V3());
  const sunDir = p => p.clone().negate().normalize();
  const perp = p => { const s = sunDir(p); return new V3(-s.z, 0, s.x); };

  const dE = perp(E0).multiplyScalar(-1).addScaledVector(sunDir(E0), 0.42);
  const dE2 = perp(E0).multiplyScalar(-1).addScaledVector(sunDir(E0), 0.7);
  const dS = perp(S0).multiplyScalar(-1).addScaledVector(sunDir(S0), 0.3);
  const dS2 = perp(S0).multiplyScalar(-1).addScaledVector(sunDir(S0), -0.2);

  const nebFocus = NEB_C.clone().add(new V3(14, -4, 10));
  const toNeb = new V3(40, 30, 160).sub(NEB_C).normalize();     /* from the nebula back toward the system */
  const dN2 = toNeb.clone().applyAxisAngle(UP, 0.12);
  const viaBH = new V3(330, 110, 470);
  const fromBH = viaBH.clone().sub(BH_C).normalize();             /* camera side of the hole */

  const K = [
    /* 01 Ignition */
    { pos: new V3(2.5, 0.0, 30), look: new V3(-8.5, -2.2, 0), subj: new V3(0, 0, 0), fov: 36, exp: 0.95 },
    { pos: new V3(2.0, 0.4, 23.5), look: new V3(-7.2, -1.8, 0), subj: new V3(0, 0, 0), fov: 35, exp: 0.95 },
    /* 02 Overview */
    { pos: new V3(40, 128, 168), look: new V3(-34, -8, 6), subj: new V3(6, 0, 12), fov: 40, exp: 1.25 },
    { pos: new V3(31, 121, 160), look: new V3(-30, -8, 4), subj: new V3(6, 0, 12), fov: 40, exp: 1.25 },
    /* 03 Inner worlds: Earth and the Moon */
    shot(E0, dE, 6.8, 1.3, 0.3, 38, 1.3),
    shot(E0, dE2, 6.0, 1.0, 0.27, 37, 1.3),
    /* 04 Giants: Saturn, sliding sideways past the rings */
    shot(S0, dS, 24, 4.2, 0.3, 38, 1.35),
    shot(S0, dS2, 21, 3.0, 0.3, 38, 1.35),
    /* 05 Nursery */
    shot(nebFocus, toNeb, 128, 10, 0.2, 50, 1.25),
    shot(nebFocus, dN2, 108, 7, 0.2, 48, 1.25),
    /* 06 Event horizon */
    shot(BH_C, fromBH.clone().setY(0.12), 40, 4.5, 0.22, 40, 1.0),
    shot(BH_C, fromBH.clone().setY(0.1), 33, 3.6, 0.2, 39, 1.0),
    /* manifesto: the hole sits low in the frame */
    { pos: BH_C.clone().addScaledVector(fromBH.clone().setY(0).normalize(), 50).add(new V3(0, 19, 0)), look: BH_C.clone().add(new V3(0, 17, 0)), subj: BH_C.clone().add(new V3(0, 10, 0)), fov: 44, exp: 1.0 },
    { pos: BH_C.clone().addScaledVector(fromBH.clone().setY(0).normalize(), 52).add(new V3(0, 20, 0)), look: BH_C.clone().add(new V3(0, 17.6, 0)), subj: BH_C.clone().add(new V3(0, 10, 0)), fov: 44, exp: 1.0 }
  ];
  /* via points shape each transition (position, look) */
  const VIA = {
    1: [[new V3(24, 34, 80), new V3(-14, -4, 2)]],
    3: [
      [M0.clone().add(new V3(5.2, 2.6, -2.2)), M0.clone()],
      [Ve0.clone().add(new V3(5.0, 1.6, 0.8)), Ve0.clone()]
    ],
    5: [
      [Ma0.clone().add(new V3(4.2, 1.4, 1.8)), Ma0.clone()],
      [new V3(22, 2.4, 31), new V3(36, 0, 30)],
      [J0.clone().add(new V3(-1, 4.5, 13)), J0.clone()]
    ],
    7: [
      [Ur0.clone().add(new V3(6.5, 2.2, -1.5)), Ur0.clone()],
      [N0.clone().add(new V3(6.5, 2.8, 1.0)), N0.clone()],
      [new V3(40, 30, 160), new V3(10, 4, 20)],
      [new V3(80, 44, 214), new V3(150, 48, 250)]
    ],
    9: [
      [new V3(205, 128, 300), new V3(290, 90, 470)],
      [viaBH.clone(), BH_C.clone()]
    ]
  };
  const posPts = [], lookPts = [], kfCtrl = [];
  for (let k = 0; k < K.length; k++) {
    kfCtrl[k] = posPts.length;
    posPts.push(K[k].pos.clone()); lookPts.push(K[k].look.clone());
    (VIA[k] || []).forEach(v => { posPts.push(v[0].clone()); lookPts.push(v[1].clone()); });
  }
  const curveP = new THREE.CatmullRomCurve3(posPts, false, 'centripetal');
  const curveL = new THREE.CatmullRomCurve3(lookPts, false, 'centripetal');
  curveP.arcLengthDivisions = 6000; curveL.arcLengthDivisions = 6000;
  /* arc-length position (u) of every control point on each curve */
  const ctrlU = (curve, n) => {
    const div = (n - 1) * 400;
    const L = curve.getLengths(div), total = L[L.length - 1];
    const out = new Float64Array(n);
    for (let j = 0; j < n; j++) out[j] = L[j * 400] / total;
    curve.getLengths(curve.arcLengthDivisions);    /* restore the cache used by getPointAt */
    return out;
  };
  const uP = ctrlU(curveP, posPts.length), uL = ctrlU(curveL, lookPts.length);

  /* where each planet's motion pulls the camera along (c-space windows) */
  const FOLLOW = [
    [0, 1.80, 1.95, 1.98, 2.10], [1, 1.95, 2.08, 2.12, 2.25],
    [2, 2.05, 2.25, 2.75, 2.92], [3, 2.80, 2.90, 2.93, 3.02],
    [4, 2.98, 3.08, 3.12, 3.22], [5, 3.10, 3.25, 3.75, 3.85],
    [6, 3.78, 3.86, 3.88, 3.95], [7, 3.86, 3.93, 3.95, 4.05]
  ];

  /* debug: keyframe markers and the path itself */
  const markers = new THREE.Group();
  if (debug) {
    const mg = new THREE.SphereGeometry(1, 8, 6);
    const mm = new THREE.MeshBasicMaterial({ color: 0x9fe8b0, wireframe: true });
    const vm = new THREE.MeshBasicMaterial({ color: 0xe0231c, wireframe: true });
    posPts.forEach((p, j) => {
      const m = new THREE.Mesh(mg, kfCtrl.includes(j) ? mm : vm);
      m.position.copy(p); m.scale.setScalar(0.6 + p.length() * 0.004);
      markers.add(m);
    });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curveP.getSpacedPoints(1500)),
      new THREE.LineBasicMaterial({ color: 0x9fe8b0, transparent: true, opacity: 0.5 }));
    markers.add(line);
    scene.add(markers);
  }

  /* ============================================================ post-processing */
  onStep('Developing the film', 0.86);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const lensPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, uCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uRs: { value: 0.05 }, uStrength: { value: 0 }, uAspect: { value: 1 }
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform vec2 uCenter; uniform float uRs, uStrength, uAspect;
      varying vec2 vUv;
      void main(){
        vec2 p = vUv - uCenter; p.x *= uAspect;
        float r = length(p);
        float rs = uRs;
        float defl = uStrength * rs * rs * 1.6 / max(r, rs * 0.6);
        defl *= 1.0 - smoothstep(rs * 9.0, rs * 22.0, r);
        vec2 q = p - (p / max(r, 1e-5)) * min(defl, r);
        q.x /= uAspect;
        vec3 col = texture2D(tDiffuse, uCenter + q).rgb;
        /* a soft shadow just inside the photon ring */
        col *= mix(1.0, smoothstep(rs * 1.0, rs * 1.35, r), min(1.0, uStrength * 1.6));
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  lensPass.enabled = false;
  composer.addPass(lensPass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.55, 0.62);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const gradePass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, uTime: { value: 0 }, uGrain: { value: 0.05 }, uVig: { value: 1 },
      uHaze: { value: 0.2 }, uRes: { value: new THREE.Vector2(1, 1) },
      uBH: { value: new THREE.Vector3(0.5, 0.5, 0) }, uBHOn: { value: 0 }
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVig, uHaze; uniform vec2 uRes; uniform vec3 uBH; uniform float uBHOn;
      varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        /* the black hole's shadow stays black even under bloom */
        vec2 bd = (vUv - uBH.xy) * vec2(uRes.x / uRes.y, 1.0);
        c *= mix(1.0, smoothstep(uBH.z * 0.92, uBH.z * 1.12, length(bd)), uBHOn);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(c, c * vec3(0.88, 1.0, 1.12), (1.0 - smoothstep(0.0, 0.45, l)) * 0.4);   /* cool shadows */
        c = mix(c, c * vec3(1.04, 1.0, 0.95), smoothstep(0.55, 1.0, l) * 0.3);           /* warm highs */
        /* depth haze: a faint blue-charcoal lift that rises toward the top of frame */
        c += vec3(0.020, 0.028, 0.042) * uHaze * (0.5 + 0.5 * vUv.y) * (1.0 - l);
        vec2 d = vUv - 0.5;
        float v = smoothstep(1.05, 0.28, length(d * vec2(1.0, 0.92)) * 1.35);
        c *= mix(1.0, v, uVig);
        float g = hash(floor(vUv * uRes) + fract(uTime * 7.13) * 91.0);
        c += (g - 0.5) * uGrain;
        gl_FragColor = vec4(c, 1.0);
      }`
  });
  composer.addPass(gradePass);

  /* ============================================================ sizing + quality */
  let W = 1, H = 1;
  function resize() {
    W = window.innerWidth;
    H = el.clientHeight || window.innerHeight;
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    composer.setPixelRatio(dpr);
    composer.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    gradePass.uniforms.uRes.value.set(W * dpr, H * dpr);
    starMat.uniforms.uPx.value = dpr;
    dustMat.uniforms.uPx.value = dpr;
    nstarMat.uniforms.uPx.value = dpr;
    streamU.uPx.value = dpr;
  }
  function setQuality(level) {
    if (level === 1) { dpr = Math.max(1, dpr * 0.75); resize(); }
    if (level === 2) {
      animated.forEach(a => {
        if (a.inst) a.inst.count = Math.floor(a.n / 2);
        else a.geo.setDrawRange(0, Math.max(a.keep || 0, Math.floor(a.n / 2)));
      });
    }
    if (level === 3) { bloom.enabled = false; }
    if (level === 4) { dpr = Math.max(0.75, dpr * 0.8); resize(); }
    console.info('[last-light] quality level', level, 'dpr', dpr.toFixed(2));
  }

  /* ============================================================ per-frame */
  const camPos = new V3(), camLook = new V3(), camSubj = new V3(), offset = new V3(), dispTmp = new V3(), baseTmp = new V3();
  const fwd = new V3(), right = new V3(), camUp = new V3(), proj = new V3();
  const starPos = new V3(), starNext = new V3(), vel = new V3(), qTmp = new THREE.Quaternion(), XAXIS = new V3(1, 0, 0), ZAXIS = new V3(0, 0, 1);
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  if (!coarse && !reduced) addEventListener('pointermove', e => {
    mouse.tx = e.clientX / window.innerWidth * 2 - 1;
    mouse.ty = e.clientY / window.innerHeight * 2 - 1;
  }, { passive: true });

  const labelInfo = PLANETS.map(p => ({ name: p.name, au: p.au }));
  const labels = PLANETS.map(() => ({ x: 0, y: 0, opacity: 0, visible: false }));
  const extra = { labels, debugText: '' };

  let orbitT = 0;
  let pulse = { t: 99, last: -99, prevSp: 0 };
  let flare = { t: 0, next: 4, dur: 7, ang: 0 };

  const chapterParam = (arr, c) => {
    let v = arr[0];
    for (let i = 0; i < arr.length - 1; i++) v += (arr[i + 1] - arr[i]) * ramp(c, i + 0.85, i + 1.15);
    return v;
  };
  const BLOOM = [0.55, 0.5, 0.45, 0.45, 0.6, 0.5, 0.45];
  const BLOOM_T = [0.82, 0.8, 0.8, 0.8, 0.7, 0.75, 0.75];
  const HAZE = [0.25, 0.2, 0.25, 0.25, 0.6, 0.35, 0.35];

  function evalCamera(s) {
    const a = kfCtrl[s.segFrom], b = kfCtrl[s.segTo];
    const e = s.segE;
    const u = lerp(uP[a], uP[b], e);
    curveP.getPointAt(Math.min(u, 1), camPos);
    /* keep the look curve in step with the position curve at every control point */
    let j = a;
    while (j < b - 1 && u > uP[j + 1]) j++;
    const span = uP[Math.min(j + 1, b)] - uP[j];
    const f = b === a ? 0 : span > 1e-9 ? clamp((u - uP[j]) / span, 0, 1) : 0;
    const ul = b === a ? uL[a] : lerp(uL[j], uL[Math.min(j + 1, b)], f);
    curveL.getPointAt(Math.min(ul, 1), camLook);
    const A = K[s.segFrom], B = K[s.segTo];
    camSubj.lerpVectors(A.subj, B.subj, e);
    return { fov: lerp(A.fov, B.fov, e), exp: lerp(A.exp, B.exp, e) };
  }

  function update(s, dt, time) {
    U.time.value = time;
    const c = s.c;
    if (!reduced) orbitT += dt;

    /* --- planets: slow orbits, spin, the Moon */
    for (let i = 0; i < PLANETS.length; i++) {
      planetAt(i, orbitT, planetPivots[i].position);
      planetMeshes[i].rotation.y = time * (i === 4 || i === 5 ? 0.05 : 0.03);
    }
    if (earthClouds) earthClouds.rotation.y = time * 0.006;
    if (moonPivot) moonPivot.rotation.y = orbitT * 0.05 + 0.6;
    belt.rotation.y = orbitT * 0.0022;
    sunGroup.rotation.y = time * 0.008;
    if (saturnRing) {
      saturnRing.material.uniforms.uCenter.value.copy(planetPivots[5].position);
      const su = planetMats[5].uniforms;
      su.uCenter.value.copy(planetPivots[5].position);
      saturnRing.updateWorldMatrix(true, false);
      su.uRingN.value.set(0, 0, 1).transformDirection(saturnRing.matrixWorld);
    }

    /* --- slow solar flares (one at a time, never strobing) */
    flare.t += dt;
    if (flare.t > flare.next + flare.dur) { flare.t = 0; flare.next = 5 + Math.random() * 6; flare.ang = Math.random() * TAU; }
    const fk = flare.t > flare.next ? Math.sin(Math.PI * (flare.t - flare.next) / flare.dur) : 0;
    coronaU.uFlareA.value = flare.ang;
    coronaU.uFlareK.value = reduced ? 0 : fk * fk;

    /* --- camera */
    const cam = evalCamera(s);
    /* follow the planets' slow orbital motion near their shots */
    offset.set(0, 0, 0);
    let wsum = 0;
    for (let k = 0; k < FOLLOW.length; k++) {
      const F = FOLLOW[k];
      const w = band(c, F[1], F[2], F[3], F[4]);
      if (w <= 0) continue;
      planetAt(F[0], orbitT, dispTmp).sub(planetBase(F[0], baseTmp));
      offset.addScaledVector(dispTmp, w);
      wsum += w;
    }
    if (wsum > 1) offset.multiplyScalar(1 / wsum);
    camPos.add(offset); camLook.add(offset); camSubj.add(offset);

    /* aspect fit: tall frames step back, widen a little and centre the subject higher */
    let fov = cam.fov;
    const aspect = W / H;
    if (aspect < 1.5) {
      const kk = 1.5 / aspect;
      const t0 = Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const fov2 = Math.min(THREE.MathUtils.radToDeg(2 * Math.atan(t0 * Math.sqrt(kk))), 74);
      const t1 = Math.tan(THREE.MathUtils.degToRad(fov2 / 2));
      const remain = kk * t0 / t1;
      const w = clamp((1.25 - aspect) / 0.6, 0, 1);
      fwd.subVectors(camPos, camSubj);
      const dist = fwd.length();
      camPos.copy(camSubj).addScaledVector(fwd.normalize(), dist * (1 + (remain - 1) * 0.55));
      camLook.lerp(camSubj, w * 0.85);
      fwd.subVectors(camLook, camPos).normalize();
      right.crossVectors(fwd, UP).normalize();
      camUp.crossVectors(right, fwd).normalize();
      camLook.addScaledVector(camUp, -camPos.distanceTo(camLook) * t1 * 0.34 * w);
      fov = fov2;
    }
    /* a hand-held drift with the pointer, never enough to break the frame */
    mouse.x += (mouse.tx - mouse.x) * (1 - Math.exp(-2.5 * dt));
    mouse.y += (mouse.ty - mouse.y) * (1 - Math.exp(-2.5 * dt));
    fwd.subVectors(camLook, camPos);
    const dd = fwd.length();
    fwd.normalize(); right.crossVectors(fwd, UP).normalize(); camUp.crossVectors(right, fwd);
    camPos.addScaledVector(right, mouse.x * dd * 0.008).addScaledVector(camUp, -mouse.y * dd * 0.005);

    camera.position.copy(camPos);
    camera.lookAt(camLook);
    if (Math.abs(camera.fov - fov) > 1e-3) { camera.fov = fov; camera.updateProjectionMatrix(); }
    renderer.toneMappingExposure = cam.exp;
    sky.position.copy(camPos);
    sky.rotation.y += dt * (reduced ? 0 : 0.002 + 0.008 * ramp(c, 6.0, 6.5));
    camera.updateMatrixWorld();

    /* --- chapter-driven visibility and fades (eased, overlapping) */
    const sunFade = 1 - ramp(c, 3.95, 4.3);
    sunU.uFade.value = sunFade; coronaU.uFade.value = sunFade;
    solar.visible = c < 4.4;
    orbitMat.opacity = Math.max(band(c, 0.82, 1.18, 1.85, 2.2) * 0.34, band(c, 1.9, 2.25, 3.8, 4.15) * 0.09);
    orbits.visible = orbitMat.opacity > 0.002;
    dustMat.uniforms.uFade.value = band(c, 0.7, 1.1, 3.9, 4.3);
    belt.visible = c > 0.72;

    const neb = band(c, 3.85, 4.2, 5.15, 5.55);
    nebU.uOpacity.value = neb;
    nebula.visible = neb > 0.001;

    const bhOn = ramp(c, 4.55, 5.1);
    bhU.uOpacity.value = bhOn;
    bh.visible = bhOn > 0.001;

    /* --- black hole: companion star, stream, collision pulse */
    if (bh.visible) {
      /* tilt the disk toward the camera's side of the hole */
      fwd.copy(fromBH).setY(0).normalize();
      dispTmp.copy(UP).addScaledVector(fwd, 0.08).normalize();
      qTmp.setFromUnitVectors(ZAXIS, dispTmp);
      diskPlane.quaternion.copy(qTmp);
      const sp = clamp((c - 5.0) / 0.72, 0, 1);
      streamU.uProg.value = sp;
      streamU.uOpacity.value = bhOn * (1 - ramp(c, 5.8, 6.25));
      bhU.uFeed.value = ramp(sp, 0.45, 1.0) * 0.5;
      const alive = sp > 0 && sp < 0.965;
      companion.visible = alive; compGlow.visible = alive;
      if (alive) {
        const r = starR(sp), th = starTh(sp);
        starPos.set(Math.cos(th) * r, Math.sin(th) * r, starZ(sp));
        const s2 = Math.min(sp + 0.004, 1);
        starNext.set(Math.cos(starTh(s2)) * starR(s2), Math.sin(starTh(s2)) * starR(s2), starZ(s2));
        vel.subVectors(starNext, starPos).normalize();
        companion.position.copy(starPos);
        compGlow.position.copy(starPos);
        companion.quaternion.setFromUnitVectors(XAXIS, vel);
        const st = Math.pow(sp, 2.2);
        const shrink = 1 - ramp(sp, 0.86, 0.965);
        companion.scale.set((1 + st * 3.2) * shrink, (1 - st * 0.45) * shrink, (1 - st * 0.45) * shrink);
        compGlowU.uScale.value = 7 * (0.6 + 0.4 * shrink);
        starU.uFade.value = shrink;
      }
      /* one slow bloom pulse when the star reaches the disk — at most one every 2.5 s */
      if (sp >= 0.93 && pulse.prevSp < 0.93 && time - pulse.last > 2.5 && !reduced) { pulse.t = 0; pulse.last = time; }
      pulse.prevSp = sp;
      pulse.t += dt;
      const pk = pulse.t < 3.2 ? (1 - Math.exp(-pulse.t * 3.0)) * Math.exp(-pulse.t * 1.1) * 1.6 : 0;
      bhU.uPulse.value = pk;

      /* doppler side for the lensed arc, as seen on screen */
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      dispTmp.set(0, 0, 1).applyQuaternion(diskPlane.quaternion);           /* disk normal */
      vel.crossVectors(dispTmp, right);                                      /* orbital velocity at the right-hand edge */
      proj.subVectors(camera.position, BH_C).normalize();
      haloU.uDop.value = Math.sign(vel.dot(proj)) || 1;
    }

    /* --- lensing pass, only in chapter 6 and the footer */
    const lens = ramp(c, 4.95, 5.35);
    lensPass.enabled = lens > 0.001 && bh.visible;
    if (!lensPass.enabled) gradePass.uniforms.uBHOn.value = 0;
    if (lensPass.enabled) {
      proj.copy(BH_C).project(camera);
      const inFront = proj.z < 1;
      const cx = proj.x * 0.5 + 0.5, cy = proj.y * 0.5 + 0.5;
      camUp.setFromMatrixColumn(camera.matrixWorld, 1);
      dispTmp.copy(BH_C).addScaledVector(camUp, BH_R).project(camera);
      const rs = Math.abs(dispTmp.y - proj.y) * 0.5;
      lensPass.uniforms.uCenter.value.set(cx, cy);
      lensPass.uniforms.uRs.value = rs;
      lensPass.uniforms.uAspect.value = W / H;
      lensPass.uniforms.uStrength.value = inFront ? lens * 0.7 : 0;
      gradePass.uniforms.uBH.value.set(cx, cy, rs * 1.18);
      gradePass.uniforms.uBHOn.value = inFront ? lens : 0;
    }

    /* --- post values on the same timeline */
    bloom.strength = chapterParam(BLOOM, c) + bhU.uPulse.value * 0.9;
    bloom.threshold = chapterParam(BLOOM_T, c);
    gradePass.uniforms.uTime.value = time;
    gradePass.uniforms.uHaze.value = chapterParam(HAZE, c);

    /* --- planet labels */
    const narrowNow = W < 700;
    const aAll = band(c, 0.95, 1.2, 1.78, 1.95);
    const aInner = band(c, 2.0, 2.22, 2.8, 2.98);
    const aGiant = band(c, 2.96, 3.2, 3.8, 3.98);
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    for (let i = 0; i < PLANETS.length; i++) {
      const L = labels[i];
      let op = narrowNow ? (FEATURED[1].includes(i) ? aAll : 0) : aAll;
      /* sections 03 and 04 carry dense content, so only the overview is labelled */
      L.opacity = op;
      if (op < 0.01 || !solar.visible) { L.visible = false; continue; }
      const P = planetPivots[i].position;
      dispTmp.subVectors(P, camera.position);
      if (dispTmp.dot(fwd) < PLANETS[i].size * 1.5) { L.visible = false; continue; }
      proj.copy(P).project(camera);
      const sx = (proj.x * 0.5 + 0.5) * W, sy = (-proj.y * 0.5 + 0.5) * H;
      dispTmp.copy(P).addScaledVector(right, PLANETS[i].size * (i === 5 ? 2.4 : 1.15)).project(camera);
      const rx = Math.max(6, (dispTmp.x * 0.5 + 0.5) * W - sx);
      L.x = sx + rx + 6; L.y = sy;
      if (L.x + 140 > W) L.x = sx - rx - 146;   /* flip to the left near the right edge */
      L.visible = L.x > 4 && L.x < W - 40 && sy > 70 && sy < (narrowNow ? H * 0.4 : H - 20);
    }

    return extra;
  }

  function render() { composer.render(); }

  /* ============================================================ warm-up
     Every object is made visible, every texture is uploaded and every
     program compiled behind the loader, then one full composer frame is
     drawn with every pass on — so nothing compiles mid-scroll. */
  async function warm(state, time) {
    const groups = [solar, orbits, nebula, bh, companion, compGlow];
    groups.forEach(g => { g.visible = true; });
    lensPass.enabled = true; bloom.enabled = true;
    orbitMat.opacity = 0.2;
    textures.forEach(t => renderer.initTexture(t));
    camera.position.set(0, 300, 600); camera.lookAt(200, 40, 300);
    camera.updateMatrixWorld();
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
    composer.render();
    await nextFrame();
    update(state, 0, time);
    composer.render();
    await nextFrame();
  }

  resize();
  return { update, render, resize, warm, setQuality, labelInfo, renderer };
}
