# Solar System 3D Explorer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Built with Three.js](https://img.shields.io/badge/Built%20with-Three.js-blue)](https://threejs.org/)
[![Runs in the browser](https://img.shields.io/badge/Runtime-Browser-green)](https://github.com/wang09590677-lgtm/Solar-System-3D-Explorer)

An interactive 3D solar-system sandbox that runs entirely in the browser: real ephemerides, two scale modes, 32 real spacecraft missions, hands-on space-station robotic-arm control, and a flyable **Shenlong-X** aerospace vehicle — from a heavy-lift rocket launch into orbit all the way to a circular orbit around any planet or moon you choose.

Pure front end plus a tiny local static server. No build step, no backend, and no runtime internet access required.

*Chinese documentation: [README_CN.md](README_CN.md)*

![Main view](docs/screenshots/overview.png)

| Shenlong-X in low Earth orbit | CZ-12B-H launch-to-orbit cutscene |
| --- | --- |
| ![Shenlong-X flight](docs/screenshots/pilot.png) | ![Launch cutscene](docs/screenshots/cutscene.png) |

---

## ✨ Features

### Bodies and ephemerides
- Sun + 8 planets + 22 moons + 2 dwarf planets (Ceres and Pluto). Orbital elements come from the NASA/JPL Planetary Fact Sheet; positions are computed for the current time, with a single unified rotation-time formula.
- **Two scale modes**: *Observational* (planets visually enlarged for exploration) and *True Scale* (real radii and distances compressed to an AU-scale scene), switchable with one click.
- Preset views for the inner solar system, outer solar system, full-system overview, and individual planets. Focus any body to orbit it, inspect data, and read its profile. 8K planet maps, Saturn's rings, Jupiter's Great Red Spot and cloud belts, and solar surface activity are all included.

### Spacecraft missions
- 32 real spacecraft: Voyager 1/2, New Horizons, Pioneer 10/11, Parker Solar Probe, Juno, Cassini, Galileo, Europa Clipper, Lucy, Psyche, Perseverance, Curiosity, Chang'e 5, Chang'e 4, Chandrayaan-3, Tianwen-1, the ISS, Tiangong, and more.
- Mission trajectories (launch → gravity assist → flyby → orbit insertion) replay on a timeline, with dates and events at each node. Detail pages include NASA/JPL imagery and mission links.

### Space-station control (ISS / Tiangong)
- Enter control mode to inspect the station up close in orbit and drive **both robotic arms joint by joint** (shoulder yaw/pitch, elbow, wrist).
- Real-geometry **collision protection** stops an arm segment or end effector the instant it approaches a module or solar array — no clipping through the hull.
- Click any **module** to read its description in the right-hand panel, then return to the overall station profile at any time. The station itself does not spin; it only follows its orbit around Earth.

### Shenlong-X flight
- Click **🚀 Pilot Shenlong-X** in the top bar to begin:
  1. **CZ-12B-H heavy-lift rocket launch cutscene** (~93 s, skippable): ignition sequence → thrust ramp → tower clear → dense atmosphere → max-Q → upper atmosphere → Kármán line → main engine cutoff → stage separation → second-stage vacuum ignition → split screen (booster recovery / fairing separation → payload release → orbit insertion) → mission complete.
  2. **In-orbit flight**: after insertion the solar arrays are folded and energy is at zero. Deploy them and charge for about 10 seconds before the controls unlock.
     - `W A S D` translation, `Q/E` yaw, `R/F` pitch, `Z/C` roll, `Space` main engine.
     - Constant thrust → constant acceleration → linear velocity growth. Space has no drag, so velocity persists when you let go. Attitude control uses the same model, with reverse thrust braking linearly to a stop.
     - Newtonian gravity is added inside a body's influence. Every orbit is calibrated to roughly **5 minutes per revolution**.
     - **Chase camera**: the view follows the vehicle's nose direction. Hold the left mouse button to look around; release to smoothly return to the trailing camera. The scroll wheel changes distance.
     - Pick any planet or moon as a destination and press **Set Sail**: autonomous cruise → retrograde braking → insertion into a near-circular orbit around the target.
     - Mechanisms inherited from the debug build: arm stow/deploy, solar-array folding, energy-module separation and docking, attitude reference rings, attitude indicator, and HUD.

### Extras
- Two-level left navigation: Bodies, Spacecraft, Scale Modes, Distance Measurement, Display Options, and Time Speed. Time can be paused or accelerated; "Look at Earth" is always one click away.
- Point-to-point distance measurement and display toggles (labels, orbit lines, mission routes, etc.) are grouped in one place.
- Dedicated Jupiter and Saturn detail views (Great Red Spot, aurorae, rings) are built from the same source tree.
- **English / Chinese UI**: use the `EN / 中` button in the top bar. The interface, body and spacecraft profiles, station-control panels, Shenlong-X HUD, and launch-cutscene subtitles all switch together. The choice is saved locally and restored on the next visit. Any untranslated text falls back to Chinese instead of going blank.

---

## 🚀 Quick start

**Requirements**: Chrome or Edge with WebGL2 and ES Modules; Python 3 (only used to serve static files).

```bash
# The first positional argument is the port (8791 in this example)
python server.py 8791

# Then open
# http://127.0.0.1:8791/index.html
```

On Windows you can also double-click **`启动太阳系.bat`**; it locates Python and opens the browser for you.

> ⚠️ Do not open `index.html` directly with `file://` — browsers block ES modules and texture loading with CORS. Always use the local HTTP server.
> The first load includes roughly 300 MB of models and 8K textures, so allow the progress bar to finish.

---

## 🎮 Controls

| Context | Controls |
| --- | --- |
| Global | Left-drag to orbit · right-drag to pan · scroll to zoom (toward the cursor) |
| Left navigation | Click a top-level category to expand its panel; click a body or spacecraft to focus and read its profile |
| Station control | Select an arm joint or module in the left panel; selecting a module shows its description on the right, with a button to return to the station overview |
| Shenlong-X | `WASD` translate · `Q/E` yaw · `R/F` pitch · `Z/C` roll · `Space` main engine · `Esc` exit; drag to look around, release to recenter |

---

## 📁 Project layout

```
index.html                  Main page (importmap maps three → vendor/)
styles.css                  Global styles
server.py                   Local multithreaded static server
启动太阳系.bat               Windows one-click launcher
src/
  app.js                    App controller: navigation, panels, selection, camera, main loop
  scene.js                  Scene and body construction, scale modes, ephemerides
  data.js                   Planet / moon / spacecraft data
  ephemeris.js / dynamics.js / leo-orbit.js   Orbit and position calculations
  pilot.js                  Shenlong-X flight mode (dynamics, navigation, camera, cutscene bridge)
  shenlongx-detail.js       Shenlong-X model mechanisms (arrays, arm, engine plumes)
  station-control.js        Station control (arm joints, collision detection, modules)
  jupiter-view.js / saturn-ring.js / sun-code.js / jupiter-code.js   Planet details
  info/                     Detail-page content data
  spacecraft-models.js / spacecraft-events.js   Spacecraft models and mission events
  i18n.js / i18n/           English/Chinese dictionaries and dynamic DOM translation
models/                     GLB models for planets, moons, stations, and Shenlong-X (8K maps embedded)
textures/                   Planet, moon, starfield, and spacecraft imagery
vendor/                     Three.js r160 and official addons (OrbitControls / GLTFLoader / DRACO)
航天飞行器/
  重型火箭_发射入轨_过场动画.html   Self-contained launch cutscene, played as an overlay during flight
tools/                      Development scripts (headless screenshots, asset conversion, checks)
docs/screenshots/           README screenshots
```

---

## 🔧 Technical notes

- **Three.js r160** from local `vendor/`, loaded through an importmap. ES Modules, zero build.
- Planet bodies use GLB models with embedded PBR maps; moons use 8K maps with normal/specular detail; Saturn's rings use a custom ring shader.
- Orbit/pan/zoom is handled by OrbitControls. Focus transitions use a 0.9 s smoothstep camera tween with a locked scale.
- Ephemerides: planets and moons are solved from Keplerian elements in real time; spacecraft follow real mission timelines with gravity-assist route interpolation.
- Shenlong-X dynamics: constant-thrust integration + Newtonian gravity (μ calibrated so every body has a 5-minute circular orbit) + near-circular orbit constraint. The launch segment is a self-contained iframe page with an independent renderer, a procedural high-detail rocket, and an embedded Shenlong-X payload model; it hands control back to the main app through `postMessage` when finished.
- Station arm collision guard: ray-parity testing (Möller–Trumbore, two mutually perpendicular rays, both must cross an odd number of faces) with mesh-AABB broad phase, stepped in 4° increments and stopped at the first hit.
- Bilingual runtime: Chinese source strings are dictionary keys, with a MutationObserver layer for dynamic DOM and long-key partial replacement for composed HUD strings. Missing translations fall back to Chinese.

---

## 📜 Assets and credits

- Planetary and moon science data / ephemerides: NASA/JPL Planetary Fact Sheet, IAU, NASA Eyes on the Solar System, and other public sources.
- Textures, spacecraft imagery, and 3D models come from public channels including NASA/JPL and Solar System Scope. They are used for non-commercial learning and demonstration only; copyright remains with their respective owners. Contact the author if any use is inappropriate.
- Source code is released under the **MIT License** — see [LICENSE](LICENSE).

---

## ⚠️ Not included in this repository

The following oversized standalone demo pages and source assets are intentionally excluded (they are not required to run the project): `ISS_照片写实版.html` (131 MB), `天宫_照片写实版.html`, `神龙X_调试版.html`, `jupiter-standalone.html`, `行星_动态16K/` (~590 MB of source models), the `assets_dl/` and `assets_src/` download caches, and development screenshots in `shots/`.
