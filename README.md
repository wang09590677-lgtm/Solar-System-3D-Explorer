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

![Tiangong upgraded close-up](docs/screenshots/tiangong-detail.png)

---

## ✨ Features

### Bodies and ephemerides
- Sun + 8 planets + 22 moons + 2 dwarf planets (Ceres and Pluto). Orbital elements come from the NASA/JPL Planetary Fact Sheet; positions are computed for the current time, with a single unified rotation-time formula.
- **Two scale modes**: *Observational* (planets visually enlarged for exploration) and *True Scale* (real radii and distances compressed to an AU-scale scene), switchable with one click.
- Preset views for the inner solar system, outer solar system, full-system overview, and individual planets. Focus any body to orbit it, inspect data, and read its profile. 8K planet maps, Saturn's rings, Jupiter's Great Red Spot and cloud belts, and solar surface activity are all included.

### Visual upgrade (2026-12)
- **Earth**: NASA Blue Marble 8K day map + 4K terrain normal + ocean/land roughness mask (oceans glint, land stays matte); a separate cloud shell with a warm sunrise/sunset terminator, whose cloud map is **regenerated at every launch**: the algorithm of the Earth cloud generator `4k_8k_地球.html` (3D seamless FBM + domain warping + ITCZ / mid-latitude storm belts + rotating tropical cyclones with clear eyes) is ported to `src/earth-clouds.js` and baked at startup into a fresh 2048×1024 map from a random weather seed, so every launch shows a different weather system (append `?cloudseed=123` to the URL to reproduce one); **Black Marble city lights** that only appear on the night side (extracted from the warm channel, ocean background forced to zero so the night side stays truly black).
- **Saturn**: the north polar **hexagon** is the real Cassini natural-colour image (PIA21611), the south polar vortex comes from Cassini's PIA11214 mosaic, both colour-matched into the surrounding golden bands.
- **Mars**: thin water-ice clouds from an **8K cloud map** `textures/mars_clouds_8k.png` (8192×4096) baked by the Mars cloud generator `4k_8k.html` (3D seamless FBM noise + domain warping) and exported with `tools/marsgen_export.js`: polar hoods, the aphelion equatorial cloud belt, the Tharsis orographic cloud cluster and mid-latitude cirrus wisps, sparse enough that ~three quarters of the surface stays clear.
- **Venus**: smooth, creamy cloud tops from a 4K cloud-deck map re-graded to natural colour (no bump map — the real cloud deck is soft, not plaster).
- **Neptune**: Voyager 2-derived deep ultramarine map plus a custom ring shader (Galle, Leverrier, Lassell, Arago, Adams and the Adams arc).
- **Pluto**: New Horizons 4K map with a gentle terrain normal.
- **Small moons**: Phobos, Deimos, Mimas and Proteus use NASA shape models; focusing any moon or dwarf planet now zooms right down to the surface, with a dedicated fill light so they are readable.

### 2026-12-25 refinement
- **Pluto**: the south polar cap is rebuilt from NASA New Horizons **PIA11707** with a wide latitude-blend that preserves the real longitude colour (dark Cthulhu vs. pale highlands), fills every unimaged black wedge, and fades the terrain normal where the albedo is synthesized — no hard polygon seam or grey patch.
- **Moon imagery consistency**: Phobos, Deimos and Amalthea now show their real irregular NASA/ESA photographs (not circular crops); intro images for Ariel, Titania, Oberon, Io, Europa, Ganymede, Titan, Rhea, Enceladus and Pluto were regenerated from the exact maps used in the 3D scene. Io's Galileo mosaic was cleaned of its graticule lines and black annotation polygons; south-pole synthesis for Ariel, Miranda and Triton was filled with contrast-matched real crater detail.
- **Ice-moon exposure**: Europa and Rhea are lit by a radius-tiered fill light with corrected albedo, so their bright ice shells keep crisp cracks and craters instead of clipping to white.
- **Enceladus plumes**: eight fan-shaped volumetric jets from the south-polar tiger stripes plus 2,800 GPU particles — 80% blue-white ice crystals and 20% warm silicate / organic grains — visualizing the water-vapour plume that feeds Saturn's E ring.
- **Spacecraft key components**: every one of the 32 spacecraft has a **"Show key equipment / components"** toggle in the right-hand panel. Turning it on places radial 3D callouts on the model; hovering a part shows its name, function and a *scientific-history innovation* note, and the panel lists all major instruments with their breakthroughs. Selecting / focusing a spacecraft freezes its display rotation so the part callouts stay pointed at the right hardware; deselecting resumes spin smoothly from the current angle.
- **Real surface landings**: nine landers / rovers (Apollo 11, Chang'e 4, Chang'e 5, Chandrayaan-3, Tianwen-1, Perseverance, Curiosity, Opportunity, InSight) now sit at their actual lat/lon on the Moon or Mars, standing along the local surface normal with footpads/wheels touching the ground and camera anti-clipping. Hayabusa2 and OSIRIS-REx no longer hover in Earth orbit but cruise at their heliocentric positions.
- **Rebuilt landers**: Chang'e 4 + Yutu-2, Chang'e 5, Tianwen-1 + Zhurong and Chandrayaan-3 were remodeled from scratch without disc bases — gold MLI octagonal bodies, landing legs and crushable struts, ramps, panorama camera masts, LPR antennas, rocker-bogie wheels and national flags.

### Spacecraft missions
- 32 real spacecraft entries in data: Voyager 1/2, New Horizons, Pioneer 10/11, Parker Solar Probe, Juno, Cassini, Galileo, Europa Clipper, Lucy, Psyche, Perseverance, Curiosity, Chang'e 5, Chang'e 4, Chandrayaan-3, Tianwen-1, and more. The ISS and Tiangong are **not** mixed into the Spacecraft list — they live in their own top-level category together with Shenlong-X (see below).
- Mission trajectories (launch → gravity assist → flyby → orbit insertion) replay on a timeline, with dates and events at each node. Detail pages include NASA/JPL imagery and mission links.

### Stations & Vehicles (top-level category) and station control
- The left navigation has a dedicated top-level item **`🏗 空间站与飞行器操作` / `Stations & Vehicles`** alongside *Bodies* and *Spacecraft*. It groups **Tiangong (Chinese Space Station)**, **the International Space Station**, and **Shenlong-X**, each with an *Operate › / Pilot ›* button. Neither space station appears in the Spacecraft list or picker.
- Enter control mode to inspect the station up close in orbit and drive **both robotic arms joint by joint** (shoulder yaw/pitch, elbow, wrist).
- Real-geometry **collision protection** stops an arm segment or end effector the instant it approaches a module or solar array — no clipping through the hull.
- Click any **module** to read its description, separate it from the station, and re-dock it. (Fixed a pre-existing bug where a separated module immediately bounced back to *docked* on the next frame.)

### 2026-12-26 detail, responsiveness and rendering pass
- **Tiangong model upgrade** (`tools/upgrade_tiangong.py`): 2048² WebP hull textures rebuilt with panel seams, rivets, thermal-control patches, hatch covers, streaks and matching normal/roughness maps; solar wings rebuilt with blue PV cells, silver busbars, sub-grid lines and amber Kapton backs; radiators get dense heat-pipe ribs. Added 26 detail sub-nodes (+12,552 tris, file only 16.4 MB → 17.2 MB): wing frames, cross-ribs, hinge blocks, tension struts, EVA handrails fitted to hull radii, cable runs, gold MLI payload boxes, a parabolic high-gain antenna dish with feed and tripod, whip antennas, RCS thruster clusters and truss cross-bracing. Original node names/hierarchy are untouched, so array folding, arm joints and module separation carry all new details with them.
- **No see-through hollow views**: station, Shenlong-X and spacecraft GLB materials render `DoubleSide` (and the GLBs carry `doubleSided: true`), so back, belly and thruster angles no longer look into an empty shell.
- **Instant feel + progress modal**: startup no longer preloads all spacecraft GLBs (~100 MB+) or the Shenlong-X model. Stations, probes and Shenlong-X load on demand; whenever a load takes real time a modal progress dialog (`src/progress.js`) shows MB downloaded and percentage (or an indeterminate spinner during scene parsing), and textures/shaders are pre-warmed once loaded.
- **3D labels switch language**: body name sprites rebuild their `CanvasTexture` on language change, so switching to English updates the labels floating over planets in the 3D scene (previously only the HTML UI changed).
- **Realistic cloud motion (Earth, Mars, Venus)**: clouds no longer rotate rigidly with the ground. Earth clouds follow a three-cell circulation wind profile (mid-latitude westerly jets blow clouds eastward, tropical trade winds westward, weak polar easterlies), plus meandering Rossby-wave undulation, three eastward-travelling cyclonic/anticyclonic Gaussian vortices, and gentle convection thickening/thinning (the cloud map underneath is freshly baked at every launch by `src/earth-clouds.js`, so each run drifts a different weather system). Moving cloud shadows fall on Earth's land and oceans directly beneath the drifting clouds, and night-side city-light dimming samples the same wind field so passing clouds shade the lights below. Mars now uses an 8K procedural cloud map (`textures/mars_clouds_8k.png`, exported from the `4k_8k.html` generator with density 0.46 / polar 0.58 / belt 0.52 / warp 0.80 / contrast 1.35 / tint 0.55 / seed 1337). The whole cloud deck circulates slowly eastward (about one lap around Mars in 16 minutes — a rigid zonal shift that never accumulates shear, so the map is not stretched into streaks even after long runs or high time-warp), modulated by bounded band-to-band oscillations (mid-latitude westerly jet, equatorial trades, polar easterlies), meandering Rossby waves, three eastward-travelling vortices, and an anchored orographic cloud over the Tharsis–Olympus region (in-place back-and-forth drift plus formation/dissipation breathing, never blown away by the circulation). The cloud shell shader adds limb brightening (the slanted line of sight crosses a longer cloud path near the limb, as seen on real Mars), day/night gating and a cool-white ice tint. Venus's sulphuric acid cloud deck super-rotates retrograde relative to its slow 243-day surface spin (~4-day atmosphere period). All wind motion is driven by a shared wind clock that speeds up with time-warp and stops when time is paused.

### Shenlong-X flight
- Click **🚀 Pilot Shenlong-X** in the top bar to begin:
  1. **CZ-12B-H heavy-lift rocket launch cutscene** (~93 s, skippable): ignition sequence → thrust ramp → tower clear → dense atmosphere → max-Q → upper atmosphere → Kármán line → main engine cutoff → stage separation → second-stage vacuum ignition → split screen (booster recovery / fairing separation → payload release → orbit insertion) → mission complete.
  2. **In-orbit flight**: after insertion the solar arrays are folded and energy is at zero. Deploy them and charge for about 10 seconds before the controls unlock.
     - `W A S D` translation, `Q/E` yaw, `R/F` pitch, `Z/C` roll, `Space` main engine.
     - Constant thrust → constant acceleration → linear velocity growth. Space has no drag, so velocity persists when you let go. Attitude control uses the same model, with reverse thrust braking linearly to a stop.
     - Newtonian gravity is added inside a body's influence. Every orbit is calibrated to roughly **5 minutes per revolution**.
     - **Chase camera**: the default view is an elevated rear-starboard 3/4 angle about **10 m** from the tail (measured 11.4 m), much easier to read than a straight-on rear view. Dragging with the left mouse button changes the viewing angle and **keeps your chosen angle** afterwards (it no longer snaps back on release); the `↺ 重置视角 / Reset view` button in the pilot panel restores the default framing. The scroll wheel changes distance.
     - Pick any planet or moon as a destination and press **Set Sail**: autonomous cruise → retrograde braking → insertion into a near-circular orbit around the target.
     - Mechanisms inherited from the debug build: arm stow/deploy, solar-array folding, energy-module separation and docking, attitude reference rings, attitude indicator, and HUD.

### Extras
- Two-level left navigation: Bodies, Spacecraft, **Stations & Vehicles** (`空间站与飞行器操作`), Scale Modes, Distance Measurement, Display Options, and Time Speed. On narrow screens the secondary panel is offset so long labels never get covered. Time can be paused or accelerated; "Look at Earth" is always one click away.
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
> Planet GLBs were slimmed offline to ~18 MB total and spacecraft/station/Shenlong GLBs load on demand, so the initial scene becomes interactive much sooner; a modal progress bar appears whenever an on-demand model download takes noticeable time.

---

## 🎮 Controls

| Context | Controls |
| --- | --- |
| Global | Left-drag to orbit · right-drag to pan · scroll to zoom (toward the cursor) |
| Left navigation | Click a top-level category to expand its panel; click a body or spacecraft to focus and read its profile |
| Stations & Vehicles | Left-nav top-level item (`空间站与飞行器操作`): click an entry to focus, or `Operate ›` for station control / `Pilot ›` to fly Shenlong-X |
| Station control | Select an arm joint or module in the left panel; selecting a module shows its description on the right, with separate / re-dock controls |
| Shenlong-X | `WASD` translate · `Q/E` yaw · `R/F` pitch · `Z/C` roll · `Space` main engine · `Esc` exit; drag to change camera angle (persists), `↺ Reset view` restores default |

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
  progress.js               Modal progress dialog for on-demand model loading (MB / %)
  jupiter-view.js / saturn-ring.js / sun-code.js / jupiter-code.js   Planet details
  info/                     Detail-page content data
  spacecraft-models.js / spacecraft-events.js   Spacecraft models and mission events
  i18n.js / i18n/           English/Chinese dictionaries and dynamic DOM translation
models/                     GLB models for planets, moons, stations, and Shenlong-X
  tiangong.glb              Upgraded Tiangong (2048² WebP PBR detail maps + structural sub-nodes, ~17 MB)
  probes/                   30 spacecraft GLBs (23 NASA Eyes models + 7 procedurally built PBR models)
  moons_glb/                NASA shape models for Phobos, Deimos, Mimas, Proteus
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
- **Night-side gate & soft terminator**: `applyNightSideGate()` multiplies the surface colour by `mix(nightMin, 1, day)` in the fragment shader (and scales direct specular), so ambient/hemisphere lights can never grey out the night hemisphere; `applySoftTerminator()` adds a narrow gaussian scatter band instead of brightening the whole dark side.
- **Small-body focus**: moons/dwarfs cache a fixed world radius while focused (`_moonFocusWorldR`) so zooming in does not fight the screen-size compensation; the wheel floor is computed from the bounding sphere (`max(1.26 r, 1.22 R_bound)`) and a fill light tiered by body radius (0.35 / 0.85 / 1.65) tracks the focused body so bright ice moons never clip to white.
- **On-demand spacecraft / station GLBs**: `buildSpacecraft` only records `entry.glbUrl` and leaves a placeholder dot/octahedron; `scene.ensureGLBModel(id, onProgress)` loads, normalises (by measured bounding span, turntable pivot at geometric centre) and pre-compiles materials once per model (`_glbPromise` deduplication) and reports byte-level progress to the modal dialog. Shenlong-X likewise loads its GLB on entering pilot mode, then pre-uploads hull textures and compiles its materials before flying.
- **Geometry & LOD budget**: the 7 FBX-derived planet GLBs were rebuilt as 128×72 equirectangular spheres preserving exact UV orientation and embedded maps (`tools/slim_planet_glbs.py`, ~85 MB → ~18 MB total, 18,432 tris each); the 1.05M-tri Moon high-poly GLB is only drawn when focused or wider than 110 px on screen, otherwise a matching 48×32 LOD sphere is drawn. Spacecraft models attached to host bodies hide their mesh bodies when their projected height drops below 10 px (instead of forcing them visible in panoramic views). Sun, Saturn ring and Enceladus plume segment counts were trimmed and the scale-comparison overlay refreshes every 6th frame outside pilot mode.
- **Launch cutscene GPU suspension**: the launch iframe previously kept rendering its rocket scene behind the main canvas even after `pause()` whenever engine plume parameters were non-zero. It now exposes `suspend()` / `wake()` on `window.__cutscene` to halt its rAF render loop completely while flying; if skipped before the iframe is ready, its `src` is unloaded and lazily reloaded on the next flight. Combined with the LOD work this lifted measured overview performance (headless GPU Chrome, 1440×900, Radeon 780M) from **3.5–4.4 fps** (~1,600 draw calls / 5M tris) to **60 fps** (~278 calls / ~0.28M tris) and pilot mode from **1.6–5 fps** to **~60 fps**.
- **3D label texture refresh**: in this vendored Three.js r160 setup, mutating an existing sprite canvas and setting `texture.needsUpdate = true` did not re-upload to the GPU; `relabelSprite` now draws on the same canvas and assigns a fresh `THREE.CanvasTexture` (disposing the old one), which updates the on-screen label reliably in both languages.
- **Cloud wind architecture**: `CLOUD_FLOW_GLSL` in `src/dynamics.js` defines `earthCloudUV` / `marsCloudUV` / `sampleEarthCloud` / `sampleMarsCloudRGB` shared by the cloud shells, Earth surface shadow injection (`applyEarthCloudShadows`, chained via `onBeforeCompile` and `customProgramCacheKey`), and night-light cloud occlusion. Since Earth GLB vertex UV (`u=atan2(x,z)/2π`, north pole `v=0`, `flipY=false`) and `THREE.SphereGeometry` UV (`u+0.25`, north pole `v=1`) differ by `(+0.25, 1-v)`, surface shadow sampling converts via `sUv = (glbUv.x + 0.25, 1 - glbUv.y)`. Venus super-rotation shifts `mat.map.offset.x` (positive offset moves pattern toward `-u`, matching Venus's negative `rotation` retrograde spin). Wind clock: `dt * (timeScale<=0 ? 0 : 1 + min(80, (timeScale-1)/2400))`. For Mars, the 8K map is a standard equirectangular Mars map (row 0 = north pole, +u east) while the `SphereGeometry` cloud shell uses `u_sph = 0.25 − lon/360`; the shader therefore converts `mapUv = (0.75 − shellU.x, shellU.y)` first and runs the wind field in map-UV space (do not `fract` `mapUv.x` before sampling — the derivative jump at the seam makes the GPU pick the lowest mip and leaves a blurry line; let `RepeatWrapping` close the seam). The Mars flow is a rigid eastward circulation plus bounded band oscillation / planetary waves / vortices instead of a latitude-dependent wind-speed profile, because a cumulative latitude shear eventually stretches the clouds into streaks; the Tharsis region blends in a second, anchored sample weighted by a Gaussian.
- **Switch smoothness**: the renderer pre-uploads every texture and compiles the whole scene during the loading overlay (`_prewarmRenderer`), then re-runs an incremental compile after late assets land. Measured on a Radeon 780M (D3D11, 1440×900): repeated switching between planets/moons holds a 16–19 ms frame (p50 16.6 ms, p95 19.7 ms for probes); the very first visit to a planet still pays a one-off shader-compile hitch of roughly 0.2–0.8 s.
- **Procedural probe modelling**: `tools/pbr_glb.py` is a small numpy+PIL PBR mesh/GLB writer (PV cells, crinkled MLI, radiators, dishes, heatshields, regolith pads, lathes, flag decals); `tools/build_probe_glbs.py` assembles the seven spacecraft that NASA Eyes has no model for (BepiColombo, Solar Orbiter, Chandrayaan-3, Chang'e-5, Chang'e-4, Tianwen-1, Vega 1).

---

## 📜 Assets and credits

- Planetary and moon science data / ephemerides: NASA/JPL Planetary Fact Sheet, IAU, NASA Eyes on the Solar System, and other public sources.
- **Earth**: day map from NASA Blue Marble (8K), night lights from NASA Earth Observatory Black Marble (4K, warm-channel city extraction), normal and ocean-roughness maps derived locally; the cloud map is **procedural and runtime-generated** — every launch bakes a new 2048×1024 cloud map with `src/earth-clouds.js` (the `4k_8k_地球.html` Earth cloud generator algorithm, 3D seamless FBM + domain warping + ITCZ / storm belts / cyclones, random seed; `?cloudseed=123` reproduces one). The static `textures/earth_clouds_4k.jpg` is only a fallback if generation fails.
- **Saturn**: band base from a Cassini/SwRI reference map; north polar hexagon from NASA/JPL Cassini **PIA21611** (natural colour, right half); south polar vortex from Cassini **PIA11214** (grayscale mosaic, tinted); both were composited and colour-matched locally by `tools/prep_upgrade_textures.py` and `tools/warm_saturn_pole.py`.
- **Mars**: albedo map from the public 8K set; the 8K water-ice cloud map `textures/mars_clouds_8k.png` is purely procedural, baked by the in-project Mars cloud generator `4k_8k.html` (3D seamless FBM noise + domain warping) and exported with `tools/marsgen_export.js` (not a photo).
- **Venus**: 4K cloud-deck texture re-graded to natural creamy colour; **Neptune**: Voyager 2-derived 4K map; **Pluto**: New Horizons 4K map (**PIA11707**), with its unimaged south polar cap synthesized locally by `tools/round6_pluto_io_fix.py` from real cratered northern plains (not a photo of the unseen southern hemisphere).
- **Moon imagery**: Io mosaic from Galileo **PIA00585** (graticule/annotation cleaned); Phobos from ESA Mars Express **PIA10367**, Deimos from Viking 2 **PIA11826**, Amalthea from Galileo **PIA01073**, Titania from Voyager 2 **PIA01979**, Oberon from Voyager 2 **PIA00034**; Ariel, Miranda and Triton south polar caps are contrast-matched 2D crater synthesis from `tools/round5_synth2d.py` / `tools/round6_pluto_io_fix.py`.
- **Small moons**: shape models and maps for Phobos, Deimos, Mimas and Proteus from NASA Eyes on the Solar System.
- **Spacecraft**: 23 GLBs (Voyager, Cassini, Curiosity, Perseverance, Opportunity, InSight, New Horizons, Pioneer 10/11, JUICE, Europa Clipper, Psyche, Lucy, Parker Solar Probe, Dawn, Juno, Galileo, Mariner 2, Hayabusa2, OSIRIS-REx, Apollo 11) come from NASA Eyes on the Solar System, downloaded and repacked by `tools/fetch_nasa_models.py`; the other 7 are original procedural models generated by `tools/build_probe_glbs.py`. ISS and Tiangong models are original builds.
- Textures, spacecraft imagery, and 3D models come from public channels including NASA/JPL and Solar System Scope. They are used for non-commercial learning and demonstration only; copyright remains with their respective owners. Contact the author if any use is inappropriate.
- Source code is released under the **MIT License** — see [LICENSE](LICENSE).

---

## ⚠️ Not included in this repository

The following oversized standalone demo pages and source assets are intentionally excluded (they are not required to run the project): `ISS_照片写实版.html` (131 MB), `天宫_照片写实版.html`, `神龙X_调试版.html`, `jupiter-standalone.html`, `行星_动态16K/` (~590 MB of source models), the `assets_dl/` and `assets_src/` download caches, and development screenshots in `shots/`.
