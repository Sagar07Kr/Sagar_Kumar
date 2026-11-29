# Sagar Kumar — Portfolio

A cinematic, scroll-driven portfolio built from scratch with **WebGL** (Three.js). Every planet, star and nebula is drawn in code — no raster images, no frameworks, just vanilla JS modules and hand-written GLSL.

> **Live site →** (https://sagar-steel.vercel.app/)

---

## About Me

I'm **Sagar Kumar**, a second-year **B.Tech CSE (AI & ML)** student at **Mirai School of Technology**, Delhi NCR. I think in C++ and ship in JavaScript.

- 🏆 **ICPC Regionalist** — qualified for the ICPC Asia Regionals (Kanpur site, 2026) with **Team HariAnanta** (Vikash Kumar, Shubham Kumar, Sagar Kumar).
- 💻 **1,000+ problems solved** across LeetCode, Codeforces and CodeChef — nearly every solution in C++.
- 🌐 **Full-stack MERN developer** who builds products that actually ship.
- 🔓 **Open-source contributor** — 24 pull requests across 12 repositories, with merged PRs in projects like **podman-desktop**, **openslop**, **dreamcoder** and **apogee**.

### Competitive Programming

| Platform | Handle | Solved | Rating | Contests |
|---|---|---|---|---|
| [LeetCode](https://leetcode.com/u/SagarKr01/) | @SagarKr01 | 511 | 1,502 (top 44%) | 12 |
| [Codeforces](https://codeforces.com/profile/Sagar01Kr) | @Sagar01Kr | 522 | 1,048 (max 1,161) | 38 |
| [CodeChef](https://www.codechef.com/users/sagar07_kr) | @sagar07_kr | 77 | 1,375 (max 1,448 · 2★) | 21 |

### Connect

[GitHub](https://github.com/Sagar07Kr) · [LinkedIn](https://www.linkedin.com/in/sagar-kumar-07a652381/) · [Resume (PDF)](./resume/Sagar_Kumar_Resume.pdf)

---

## Projects

### Lambda Earth _(flagship — under production)_

A competitive programming and contest platform with rated contests in the Codeforces tradition, plus structured learning alongside. Built with a mentor and [Manikesh](https://github.com/Manikesh).

**Stack:** Next.js · Fastify · TypeScript · PostgreSQL · Docker Compose · Grafana
**Link:** [lambdaearth.com](https://www.lambdaearth.com/)

### Gas Turbine Maintenance Assistant

RAG-based Q&A assistant that answers only from a 60-page GE manual, cites the page and section, and says "Not found" instead of hallucinating. 92% accuracy (11/12 answers correct, 5/5 out-of-scope rejected).

**Stack:** Python · LangChain · ChromaDB · Gemini · FastAPI · pytest
**Code:** [GitHub](https://github.com/Sagar07Kr/gas-turbine-maintenance-assistant)

### EduFlow

Course, batch and enrollment platform with JWT auth, admin/student roles, live seat counts and an admin analytics API. 17 REST endpoints.

**Stack:** React 19 · Vite · Node.js · Express 5 · MongoDB · JWT
**Live:** [Vercel](https://assignment-06-web-sem3.vercel.app) · **Code:** [GitHub](https://github.com/Sagar07Kr/Assignment_06_web_sem3)

---

## How the Site Works

### Visual Engine

The 3D scene runs on **Three.js** (r170, vendored — no CDN, no bundler). It draws:

- A sun with procedural noise textures, coronal glow and animated prominences
- An accretion disk, orbiting planets with labels, a nebula backdrop and star fields
- SVG silhouette foreground layers (observatory, solar panels, debris, probe) that parallax and sway

Post-processing is done with `EffectComposer`: **UnrealBloomPass** at half resolution, then a custom grade **ShaderPass** (ACES tone-mapping, split-tone grading, chromatic aberration, vignette, film grain) and an **OutputPass**.

### Scroll Architecture

Scrolling is the only interaction model — no clicks change the scene. The camera follows a **CatmullRom spline** through 9 waypoints with per-waypoint FOV, damped at 5.2/s. Each chapter maps to an enter/hold/exit timeline with smootherstep easing.

```
index.html          → markup, SVG foreground layers, icon sprite, case-study dialogs
css/style.css       → all styles, transform+opacity animations only
js/main.js          → boot sequence, render loop, quality governor
js/scene.js         → Three.js world: geometry, materials, camera path, post-processing
js/chapters.js      → DOM reveals, nav, rail, foreground parallax, case studies
js/scroll.js        → scroll model, section timelines, easing utilities
```

### Quality Governor

Frame time is averaged over one-second windows. Two consecutive slow windows (>24 ms) step quality down — DPR first, then particles, then bloom. Quality only ever goes down, with a cooldown between steps, so it can never oscillate.

### Responsive Design

On tall or narrow viewports the camera rig steps back along its view axis, rises slightly and widens the FOV, so the composition adapts instead of cropping. The mobile address bar (small height-only changes) is ignored to avoid layout thrashing.

### Stats Pipeline

A Node.js script ([`scripts/update-stats.mjs`](./scripts/update-stats.mjs)) fetches live data from the LeetCode, Codeforces, CodeChef and GitHub APIs and writes [`data/stats.json`](./data/stats.json). A GitHub Action runs it daily to keep the numbers current.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **3D / Visual** | Three.js (r170), custom GLSL shaders, EffectComposer |
| **Frontend** | Vanilla JS (ES modules), HTML5, CSS3 (custom properties, `clamp()`, `svh`) |
| **Typography** | Fraunces (variable, OFL) · JetBrains Mono (OFL) |
| **Data** | Node.js script → LeetCode / Codeforces / CodeChef / GitHub APIs |
| **CI** | GitHub Actions (daily stats refresh) |

---

## Run Locally

```bash
# Clone
git clone https://github.com/Sagar07Kr/<repo-name>.git
cd <repo-name>

# Serve (any static server works — no build step)
python3 -m http.server 8000
# or
npx serve .

# Open
open http://localhost:8000
```

> **Requirements:** A browser with WebGL2 support. The site gracefully degrades with a `?nogl` fallback. Add `?debug` for frame-time stats and quality-level overlay.

### Update Stats

```bash
node scripts/update-stats.mjs
```

Requires Node 20+. The GitHub Action in [`.github/workflows/update-stats.yml`](./.github/workflows/update-stats.yml) runs this automatically.

---

## License

© 2026 Sagar Kumar. All rights reserved.
