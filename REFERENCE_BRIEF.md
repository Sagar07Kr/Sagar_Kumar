# Last Light — Reference Brief

Source: `/Users/ayushkumar/Desktop/Reference` (75 files). It is a Vite build of a personal
portfolio sitting on the "Kage" engine, a night walk through a Kyoto temple under a vermilion
moon. Its `PROMPT.md` is a sibling of our prompt with the same editorial-art-book DNA.
What I inspected:

- `index.html`, both stylesheets, `sanctuaryEngine.js` (3.6k lines: scene, camera rig,
  post, governor, boot), `portfolioApp.js` and `portfolioData.js` (portfolio content only),
  the tests, two Python asset scripts, and `fonts.css` (Onest, NotoJP, Wordmark faces
  embedded as base64).
- All 25 images: 4 generated stills, 10 foreground cut-outs, 9 project plates and 2 OG/preview
  cards.

None of it gets copied or shipped. The personal data, the portfolio copy, the Japanese type,
the raster cut-outs and the vendored `three.min.js` all stay out.

## Palette (taken from the reference tokens)
| Role | Value | Use in Last Light |
|---|---|---|
| Void / page | `#05070a`, raised `#0a0e12`, fog `#050a0e` | clear colour, body, scrims |
| Bone (sage white) | `#dfe7e0`, dim `#aab4ad`, muted `#78837c` | type, rules, labels |
| Rules | `rgba(223,231,224,.13)` / `.07` | hairlines, card borders |
| Vermilion (signature) | `#e0231c`, ember `#ff5a3c` | chapter numbers, active nav underline, Sun limb, stream tail |
| Warm amber | `#ff8a26` / `#ffa049` (lamp light) | Sun core, nebula rims, disk inner edge |
| Gold (sparingly) | `#c9a24a` | gauge ticks, scale bar |
| Blue-charcoal / indigo | grade pushes shadows toward teal-blue; I'll add indigo `#1b1838` / `#2a2456` for the nebula | nebula body, deep space |

Grading is the key to the mood. Shadows are cooled toward blue-teal, highlights are warmed
slightly, saturation is about 1.05, and contrast pivots low (0.30) so blacks deepen without
crushing the lit areas. Overall exposure is restrained (about 0.62 before ACES). Most of the
frame is near-black, and the light comes from one large warm disc plus small amber points.

## Typography
- Reference uses **Onest** (sans, weight 300 body / 400 display, all-caps display) and NotoJP.
  Our prompt mandates **a display serif and a monospace**. I'll use **Fraunces** (variable, OFL)
  and **JetBrains Mono** (OFL), but keep the reference's *treatment*:
  - Display is uppercase, line-height about 1.05, tracking −0.012em, with a soft dark
    text-shadow (`0 2px 34px rgba(3,6,8,.72)`).
  - Labels are 10px uppercase mono, tracked .20–.24em, muted colour, with the chapter
    number in vermilion (`01 — Ignition`).
  - Body is 14–17px light, line-height about 1.7, in a dim bone tone.
- Vertical display word: the reference sets small, widely tracked vertical type (.62em) on the
  right edge. Ours is the English chapter name, rotated 90°, in **thin/outlined Fraunces**
  (weight 100, `-webkit-text-stroke`), large but low-contrast, along the right edge.

## Layout & spacing rhythm
- Gutter `--pad: clamp(20px, 3.4vw, 56px)`, nav height 84px, section padding
  `clamp(88px, 15vh, 190px)`.
- Every chapter opens with a section head: mono label, then a flexible 1px rule, then a
  right-aligned label (we'll put distance or temperature there). Then a left-aligned heading
  (max ~16ch) and a short body (max ~46ch). Cards follow on a 6- or 12-column grid with
  plenty of empty space.
- Text protection: a radial dark scrim behind each text block
  (`rgba(4,7,10,.88)` → transparent), masked off at the top so it never seams. No glass panels.
- Hero: copy in the top-left column (≤560px). At the foot, a hairline-topped row of 4 "chips"
  with large light numerals and tiny captions. A vertical word sits on the right edge, with a
  "Scroll" cue and an animated 54px track. Hero elements leave one at a time as scroll leaves 0,
  each over its own smoothstep window.
- Rail: fixed on the right edge, 1px dashes 14px wide (22px and bone-white when active).
  We'll add a progress fill inside the active dash.
- Cursor: a 26px hairline ring that lerps at 0.18 and grows to 52px over interactive elements.
  Fine pointers only.

## Motion feel
- Easing: `cubic-bezier(.22,.61,.36,1)` as the default, `(.16,1,.3,1)` for reveals and
  `(.65,0,.35,1)` for in-out moves. No bounce anywhere.
- Reveals: words sit in overflow-hidden masks and rise from 112% (0.82s transform, 0.5s
  opacity). Supporting elements rise 26px (0.9s opacity / 1.05s transform), each staggered
  by about 85ms. I'll tighten the word stagger to **55ms** per our spec.
- Foreground layers sit in a fixed bottom plane, `min(56svh, 680px)` tall:
  - On enter, each piece slides in from the edge it's anchored to (13% up or 11% sideways),
    staggered 90ms, over 1.2–1.5s.
  - The two lightest pieces sway ±0.45° over 21 seconds.
  - On exit they drop 8vh, scale to 0.98 and fade over about 0.7s.
  - The reference blurs them by 18px on exit; I'll swap that for a cheap fade with a small
    scale change, per our spec.
- Ambient drift is always slow, roughly 0.06–0.18 rad/s sines. The haze slides sideways and
  halos "breathe" by ±5% opacity.

## Scroll pacing & camera
- One CatmullRom path through 9 waypoints (tension 0.42), with a separate look-at curve and
  per-waypoint FOV (36–48°). Section centres map to waypoints, and current progress is damped
  at rate 5.2 per second.
- **Aspect fit** (worth adopting): on tall or narrow frames the rig steps back along its view
  axis (up to about 8 units), rises slightly and widens the FOV by up to 40%. That way phone
  shots keep their composition instead of cropping it.
- Opening dolly: the hero shot eases in from further back with a longer lens over about 2.4s.
- Pointer parallax: a small hand-held drift that fades out after the hero.
- What we change: the reference uses `getPoint` (not arc-length), hard-maps sections to
  waypoints, and reads scroll inside scroll listeners. We'll use `getPointAt`, the
  enter/hold/exit smootherstep timeline, and a single `scrollY` read per frame, as specified.

## Shader / particle techniques worth matching
- **Post**: a custom bloom with a bright-pass at threshold 0.86 and a 0.5 soft knee, run at
  half resolution. The composite does subtle chromatic aberration, scaled by distance from
  centre, then ACES, the split-tone grade, a vignette and per-pixel grain. Bloom strength is
  restrained, about 0.34. We'll get the same result with UnrealBloomPass at half resolution
  plus one grade ShaderPass and an OutputPass.
- **Haze slabs**: large planes using a canvas radial-gradient texture, drawn additively with
  `depthWrite: false` at opacity 0.05–0.12. They're billboarded and drift slowly on a sine.
  This is the basis for the nebula billboards. We'll add a noise mask in the shader, keep
  edges soft and keep sizes limited.
- **Embers**: Points with a seed attribute, shader-side motion and size attenuated by depth,
  textured with a glow sprite and tinted warm. Counts are halved on low quality. This is the
  basis for the starfields, the newborn-star glints and the tidal stream.
- **Moon disc**: built on canvas with fbm mottle, overlay-composited maria and a brighter limb,
  plus a breathing halo sprite and a red point light that ties it into the scene. This guides
  the Sun: a large warm disc with a limb, a soft halo and restrained bloom, not a yellow
  cartoon ball.
- **Quality governor**: averages real frame time over about 40 frames. Above 23ms it scales
  DPR down; below 13.8ms it scales back up. We'll add hysteresis and a fixed order
  (DPR → particles → bloom) so quality never flips back and forth.
- Boot: a quiet preloader on near-black with a 1px progress bar, poetic step names and a
  fade-in from 0 over 700ms. We'll reuse the idea for shader warm-up, with steps like
  "Igniting the core" and "Charting the orbits".
- Fallback (`.no-webgl`): fixed radial gradients that suggest the scene, such as a red disc
  upper-right and a warm glow below. Content stays fully readable.

## Composition notes per chapter (derived)
- **Sun**: this is the reference's vermilion-moon role. Place it upper-right of centre, large,
  with the type in the left column. Amber core, vermilion limb, a dark-red corona falling to
  black, and slow prominences.
- **Overview / planets**: cool blue key light against warm Sun light (cold key, warm lamps),
  hairline orbit lines in bone at low alpha, and mono labels that echo `sec-head .k`.
- **Nebula**: haze slabs in indigo and charcoal, lit at their edges by amber and vermilion,
  with ember-style newborn stars. Drift only.
- **Black hole**: the warm disc returns as the accretion ring, set low in the frame for the
  footer the way the reference's colophon tilts the camera down.

## Conflicts & how I'll resolve them
1. Our prompt specifies the font families, so I'll use serif + mono while keeping the
   reference's treatment of them.
2. The reference's headings are restrained (30–60px), while our prompt asks for oversized
   ones. I'll split the difference with `clamp(40px, 6.2vw, 104px)` and the same tight caps
   treatment.
3. The reference's nav uses `backdrop-filter`, which our spec forbids. I'll use a solid dark
   gradient wash instead.
4. Reveals come from the scroll timeline (hold phase) rather than an IntersectionObserver
   with timeouts. IntersectionObserver is kept only for discrete state.
5. Foreground silhouettes become inline SVG (antenna dish, solar-panel edge, debris), not WebP
   cut-outs.
6. Location: the reference lives at `~/Desktop/Reference`, not `./reference`. It stays outside
   the project and nothing from it gets shipped.
