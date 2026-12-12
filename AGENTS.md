# WebGL Dice Roller — Agent Documentation

## Project Overview

This is a **WebGL-based 3D dice roller application** built with Three.js. It simulates a tavern-themed environment where users can spawn, throw, and interact with various gaming dice (d4, d6, d8, d10, d12, d20) using realistic rigid-body physics. The project was originally built using the CubicVR engine (preserved in `legacy/`) and has been migrated to a modern Three.js + Vite stack.

> **Renderer default:** The default runtime is `THREE.WebGPURenderer` (with a TSL post stack) on browsers that expose `navigator.gpu`; it automatically falls back to `THREE.WebGLRenderer` when WebGPU is unavailable or init fails. `?webgl` forces the stable WebGL baseline path (kept as the supported fallback for older browsers and testing). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the renderer selection table.

**Further reading:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (scheduler, tiers, props, renderer, error boundary, lazy chunks) · [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) (budgets, soak, device baselines) · [`docs/EDGE_CASES.md`](docs/EDGE_CASES.md) · [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (cache policy, redeploy) · [`docs/RELEASE.md`](docs/RELEASE.md) (release, rollback) · [`docs/WASM_ENGINE.md`](docs/WASM_ENGINE.md) (physics) · [`docs/XR.md`](docs/XR.md) (WebXR seated spike) · [GitHub Issues](https://github.com/ford442/webgl-diceroller/issues) (roadmap)

## Technology Stack

| Component       | Technology                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------- |
| 3D Engine       | Three.js (`^0.181.2`)                                                                          |
| Physics         | Custom `DicePhysicsEngine` WASM (SAT polyhedral) — the only backend; ammo.js was retired       |
| Build Tool      | Vite (`^7.3.1`)                                                                                |
| Rendering       | WebGPURenderer by default (auto-fallback to WebGLRenderer); `?webgl` forces the WebGL baseline |
| Module System   | ES Modules                                                                                     |
| Test Automation | Playwright (`^1.58.2`, ad-hoc Node.js scripts only)                                            |

## Project Structure

```
webgl-diceroller/
├── src/                        # Main source code
│   ├── main.js                 # Entry point: scene setup, render loop, camera, loading tiers
│   ├── dice.js                 # Dice public API barrel (implementation under src/dice/)
│   ├── core/                   # FrameScheduler, LoadingTiers, BootTrace / SpawnBudget / ShaderPrecompile, RendererFactory (+ PixelRatioPolicy, WebGpuDevice, WebGlContext, RendererRecovery), textures, culling
│   ├── interaction.js          # Mouse/raycaster interaction (drag, levitate)
│   ├── interaction/            # Dice cup / tower / tray / jail + shared WasmDieGrab helper + throwKinematics (pure throw maths)
│   ├── xr/                     # WebXR: seated VR (?xr), AR table placement (?ar), hands, world-space chrome
│   ├── ui.js                   # DOM-based UI controls (panel dock, roll bar) and crosshair
│   ├── scenes/                 # Scene documents (data): tavern, chart-room; ?scene= picks one
│   ├── shaders/                # Shader graphs, built as GLSL (WebGL) and TSL (WebGPU)
│   │   ├── graph/ShaderKit.js  # One op vocabulary, GLSL-string + TSL-node backends
│   │   ├── GodRayGraph.js      # Moonlight beam graph + GOD_RAY_PARAMS
│   │   ├── PostStackParams.js  # Vignette graph + bloom / vignette / chromatic params
│   │   ├── VignetteShader.js   # WebGL post vignette pass (GLSL generated from the graph)
│   │   ├── GodRayShader.js     # WebGL beam ShaderMaterial (GLSL generated from the graph)
│   │   └── GodRayNodeMaterial.js # WebGPU beam (TSL built from the same graph)
│   └── environment/            # Scene environment (~95 prop modules)
│       ├── PropRegistry.js     # Auto-discovers prop factories + tier definitions
│       ├── propKit.js          # createProp / materials / mesh helpers (required for new props)
│       ├── Table.js            # Main dice table (36×36 surface with velvet dice zone)
│       └── …                   # TavernWalls, Lamp, Clutter, Bookshelf, etc.
├── docs/
│   ├── ARCHITECTURE.md         # Scheduler phases, tier loading, prop registry, renderer
│   ├── WASM_ENGINE.md          # Custom WASM physics
│   ├── XR.md                   # WebXR seated-table spike
│   ├── MULTIPLAYER.md          # Optional signaling / rooms
│   └── DEPLOYMENT.md           # Fresh checkout → dist/, deploy.py, COOP/COEP host config
├── tests/                      # Playwright smoke / a11y scripts (see Testing Instructions)
├── scripts/                    # Asset conversion + verify-* harnesses
├── public/                     # Static assets (dice GLB, draco, basis, wasm)
├── raw_models/                 # Source Blender / legacy Collada inputs
├── legacy/                     # Original CubicVR implementation
├── index.html
├── vite.config.js
├── package.json
├── deploy.py                   # Upload dist/ via Contabo storage manager API (see docs/DEPLOYMENT.md)
├── git.sh                      # Ad-hoc pull/add/commit/push helper (not CI)
├── plan.md                     # Pointer to docs/ + GitHub Issues (historical roadmap retired)
└── claude.md                   # Pointer to AGENTS.md (avoid doc drift)
```

## Build and Development Commands

```bash
# Install dependencies
npm install

# Start development server (opens browser, hot reload on http://localhost:5173)
npm run dev

# Build the custom WASM physics module (requires Emscripten).
# Default release emits public/wasm/ (SIMD) and public/wasm-scalar/.
npm run build:wasm

# Debug WASM build (same output paths; overwrites release artifacts)
npm run build:wasm:debug

# Native C++ solver unit + fuzz tests (g++/clang only, no browser)
npm run test:solver

# Convert dice Collada sources to Draco GLB (requires Playwright)
npm run convert:dice

# Convert prop meshes (lamp OBJ) + shared JPG textures to Draco GLB / KTX2
npm run convert:props

# Build for production (outputs to dist/)
npm run build

# Preview production build locally (http://localhost:4173)
npm run preview

# Lint and format (required before PR — also enforced in CI)
npm run lint
npm run lint:fix          # auto-fix imports + safe ESLint fixes
npm run format              # Prettier write
npm run format:check        # Prettier check (CI)
```

- ammo.js was retired — WASM is the only physics backend, and there is no fallback rigid-body implementation left in `src/`. `?no-wasm` (or missing/broken `public/wasm/` artifacts) no longer loads a different simulation; it forces `WasmPhysicsBridge.ts`'s existing no-op JS stub, `isWasmAvailable()` reports `false`, and `PhysicsBootstrap.showLoadFailure()` shows an honest error banner. The tavern (table, walls, props) still loads and `window.__app.ready` still becomes `true` — dice are simply never spawned.
- `npm run dev` without compiled WASM artifacts (`public/wasm/`) hits that same failure path. Run `npm run build:wasm` (needs Emscripten) first to get real physics locally.
- The `?dual-physics`, `?ammo-drag`, and `?wasm-drag` flags were removed earlier and remain gone; there is no dual-authority sync in `src/dice/`.
- `?worker-physics` (no value) is an explicit opt-in for the (already-default) worker backend; `?no-worker` / `?worker-physics=off` forces the main-thread WASM bridge instead. That bridge steps once per frame through `SimClock.catchUp()` (wall time owed, paid within a share of the frame, the rest carried); while it is behind, the settle watch does not count wall time toward its backstop, so a slow frame makes a roll slower, never cut short (`__app.physics.behind()`).
- `?no-drag` disables quadratic air resistance.
- `?fair-dice` disables the pipping COM bias.
- `?scene=<id>` picks the place the table is set in (`tavern`, the default, or `chart-room`); an unknown id logs and loads the tavern. See [Scenes](#scenes-where-the-table-is-set).
- Render/perf flags:
    - WebGPU is the default; `?webgpu` / `?wgpu` are redundant but still force it explicitly.
    - `?webgl` forces the stable WebGL baseline path (escape hatch / older browsers). It is no longer needed to get a working boot: a missing or software/fallback WebGPU adapter routes to the classic `WebGLRenderer` on its own (`?webgpu` keeps a software adapter for testing).
    - Context creation options come from one `ContextProfile` table (`src/core/ContextProfile.ts`: `desktop`, `mobile`, `xr`, `software`, `overlay`, `preview`). `?context=<profile>` forces a row; `?overlay` selects the transparent #315 overlay profile (alpha canvas, no shadows, no post). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Context profiles).
    - `?xr` / `?xr-emulator` enable seated WebXR (forces WebGL + no-post). `?ar` enables `immersive-ar` table placement (hit-test + anchors; implies everything `?xr` does). `?xr-hands=off` stops requesting `hand-tracking`; `?xr-webgpu` is an experimental opt-out of the forced WebGL (three r181's XRManager still refuses a WebGPU backend, and the session reports that). Every XR check goes through `isXrRequested()` in `src/xr/XrFlags.js` — never `params.has('xr')`. See [`docs/XR.md`](docs/XR.md).
    - `?xr-snap=45` sets VR snap-turn degrees (15–90) when `?xr` is active.
    - `?pr=N` sets render pixel ratio (clamped to `[0.5, 3]`); default is `min(devicePixelRatio, 2)`. At `pr=1` MSAA is enabled; above 1.0 FXAA is used in the post chain instead.
    - Pixel ratio auto step-down: when sustained frame times exceed ~32 ms, ratio steps down toward 1.0 (skipped when `?pr=` forces a ratio).
    - Software WebGL rasterizers (SwiftShader, llvmpipe, etc.) auto-enable the `low-post` profile.
    - Context attributes come from the boot `DeviceSession` (`src/core/DeviceSession.ts`): `?xr`, touch, low core count, or a software rasterizer request `low-power`; desktop stays `high-performance`. The WebGL software probe (`low-power` WebGL2, awaited `webglcontextlost`) never runs on the WebGPU path, and a failed curated WebGPU device falls back to WebGL instead of a device-less `WebGPURenderer`. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Device session).
    - GPU context/device loss surfaces the renderer badge and attempts WebGL fallback recovery.
    - Boot budget (see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), Boot budget): `?spawn-budget=<ms>` sets the per-frame spawn slice for every tier (`0` = never yield, the old run-it-all-at-once boot; default 16 ms tier 0 / 6 ms later tiers). `?no-precompile` skips the shader precompile and the render hold (the old boot: shaders link at first draw, which blocks the main thread). `?boot-trace` shows the boot trace under the loading bar without the rest of `?debug`. `window.__app.bootTrace()` (under `?test` / `?debug`) returns tiers, props, compiles, the first frame and long tasks.
    - `?no-post` disables the composer entirely (both renderers).
    - `?low-post` keeps post enabled but lowers bloom quality (both renderers).
    - `?no-bloom` disables only bloom (both renderers).
    - `?no-godrays` disables the tavern window volumetric beam meshes (both renderers).
    - `?renderer-info` shows a small badge with the active renderer type.
    - `?debug` / `?debug-perf` shows render stats (incl. renderer type + fallback); `debug-perf` also logs slow frame systems.
    - `?audio-pan=stereo|hrtf` forces the audio pan mode; `?audio-fallback` forces the ScriptProcessor synth path; `?no-reverb` disables the generated room reverb.
    - Multiplayer always speaks protocol v2 (commit-reveal: a hash before the throw, the seed after). `?fair-commit` used to opt in and is now ignored; a v1 client is refused at join with `protocol_version_mismatch`.

### Session layer

Initiative / turn tracking and durable multiplayer rooms are wired through **`AppContext`** + **`AppEvents`** (not `main.js`):

- [`src/session/SessionState.ts`](src/session/SessionState.ts) — seat list, current actor, last expression; `localStorage` per room code.
- [`src/app/SessionWiring.js`](src/app/SessionWiring.js) + [`src/ui/SessionStrip.js`](src/ui/SessionStrip.js) — desktop strip (`session:initiative`, `session:turn`).
- [`signaling/src/RoomDurableObject.js`](signaling/src/RoomDurableObject.js) — persisted room state + hibernating WebSockets; `solverBuildId` mismatch rejected at join.
- [`packages/dice-core/src/net/CommitReveal.ts`](packages/dice-core/src/net/CommitReveal.ts) — SHA-256 commit-reveal (every room; binds seed, source and partial-throw slots).
- [`packages/dice-core/src/net/InputLog.ts`](packages/dice-core/src/net/InputLog.ts) / [`RollbackSim.ts`](packages/dice-core/src/net/RollbackSim.ts) — lockstep core (#366, slice 1, headless only): tick-stamped inputs in `(tick, seat, seq)` order, applied by `applyTableInput.ts`. A late input rewinds a snapshot ring (`rewindState`, snapshot v5) and re-runs. Validate every peer record with `parseTickInput`. The interaction layer (drag, cup, jail, tower) still calls the engine directly until slice 2 routes it through the log.
- [`src/xr/XrResultsHud.js`](src/xr/XrResultsHud.js) / [`src/xr/XrChrome.js`](src/xr/XrChrome.js) — world-space totals and initiative / pass-turn / tower-drop panel on the rig's `xrTableAnchor`; the DOM HUD and session strip hide while presenting (`xr:presenting`).

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Session layer) and [`docs/MULTIPLAYER.md`](docs/MULTIPLAYER.md).

### Table games

- Games are pure `GameRules` modules in `dice-core` ([`packages/dice-core/src/game/`](packages/dice-core/src/game/)): no Three, no DOM, no scene reads. Physics supplies a `SettledRoll`; `apply` is pure; a game replays from `(seats, seed, action log)`. Farkle and its expected-value bot are the first; play one headlessly with `playGame` + `createRngRoller` (no WASM) or `createHeadlessRoller` (real solver).
- **On the table:** `GameSession` (`src/app/GameSession.ts`) is the only thing that joins a `GameRules` module to the scene, through the small `GameTable` interface; `GameWiring.ts` is the real table and `FarklePanel.ts` / `farklePanelModel.ts` the panel (a `createHudPanel`, no rules of its own). Import rules by package subpath (`dice-core/game/Farkle`). Scoring stays in `dice-core` — never in `DiceThrow.ts`, the panel or the WASM step. Solo only for now: games refuse to start inside a `?room=`. Test hook: `window.__app.game`.
- New games go next to `Farkle.ts` with `fast-check` property tests under `packages/dice-core/test/`. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Table games).

## Architecture Details

### Scenes (where the table is set)

A scene is a **document**, not code: [`src/scenes/SceneDocument.ts`](src/scenes/SceneDocument.ts) (`id`, `gravity`, `table`, `lighting`, `props[]` of `{ factory, tier, position?, rotationY?, scale?, randomPool?, cull?, id? }`). [`tavern.ts`](src/scenes/tavern.ts) and [`chartRoom.ts`](src/scenes/chartRoom.ts) are the two shipped; [`index.ts`](src/scenes/index.ts) registers them and resolves `?scene=`. The old hand-written tier arrays are gone — `tierDefinitions.js` just compiles the tavern document, and `LoadingTiers` compiles whichever one `main.js` resolved (`app.sceneDocument`).

- **To add a prop to a room:** add a line to that scene's `props`, using an existing factory. Do not edit `main.js`, and do not fork a factory per scene. Array order is slot order for the decor list (tiers 2 + 3) and feeds each prop's seeded RNG, so **append** unless you mean to move scatter and the collider-world hash (`tests/golden/tavern-entries.json` pins the tavern's order).
- **Behaviour is a named hook, not a branch in the document:** anything beyond "a factory at a pose" (`update`, click handlers, `interactables`, the dice cup/tower/tray/jail controllers, the table's WASM bounds, the lamp's ceiling hang) lives in [`propHooks.js`](src/environment/propRegistry/propHooks.js), keyed by factory name, as `create(ctx, entry)` / `afterCreate(result, ctx, entry)`.
- **To add a room:** a new `src/scenes/<id>.ts` + one line in `SCENES`; `validateSceneDocument` (run by `compileScene`) rejects unknown factories / lighting ids, duplicate ids, a missing `Table`, and `randomPool` outside tiers 2/3. Physics numbers come from the document (`bootstrapPhysics(app, sceneDocument)`); the tavern and chart-room use `dice-core`'s `PHYSICS_*` constants, which `rollHeadless` and seeded throws also assume — a scene with different numbers is a different simulation from the headless core's.
- **Lighting is a preset id** ([`LightingPresets.ts`](src/core/LightingPresets.ts)): numbers for the rig `setupScene` builds. A preset retunes lights or hides the moon; it never duplicates the candle flicker or the god-ray beam (the beam belongs to `TavernWalls`, so a scene without it has none).
- A share link starts from the current URL, so it carries `scene=`; the `w=` world hash differs between scenes.
- Tests: `tests/unit/scenes.test.js` (in `npm run test:unit`) and `npm run test:scene-select` (browser, needs WASM).

### Audio system

- All tavern audio is procedural (no sound assets): dice collisions, prop accents, ambient bed, flute melody hook, and a generated room reverb. Keep it that way — no sample packs, and no `tone` / `howler` / `pixi-sound`.
- **Façade:** `src/audio/DiceCollisionAudio.ts` owns the `AudioContext`, mute/volume (`localStorage`), the camera listener, per-pair cooldowns and the `minAudibleEnergy` floor. It subscribes to `dice:collision` via `RollWiring` and only **posts messages**; props call `playPropImpact` / `playFluteMelody` and never import the worklet.
- **Synthesis runs in an AudioWorklet:** `src/audio/worklet/TavernProcessor.ts` (bundled via `?worker&url`, loaded with `audioWorklet.addModule`) hosts the pure engine in `src/audio/worklet/tavernDsp.ts` — voice allocator, envelopes, Web-Audio-spec biquads, material recipes, ambient bed, flute. The main thread creates no `OscillatorNode`s / buffer sources; the graph is built once (worklet → panner slots → mix → dry + convolver send → master), so a 20-die dump cannot grow it. `maxVoices` is enforced in the processor (the façade keeps a cheap estimate to avoid posting doomed messages).
- **Spatialisation:** `hrtf` pan mode (desktop) feeds each worklet slot output into one of `maxVoices` pre-allocated HRTF `PannerNode`s tracking the camera `AudioListener`. `stereo` pan mode (quality profiles `mobile` / `xr`, `?audio-pan=stereo`, or the fallback) pans inside the engine with the same equal-power + inverse-distance law from listener messages — no panners run. Pan mode is fixed when the context is first unlocked.
- **Fallback:** without `AudioWorklet` (insecure context, old Safari) or on load failure, the same engine runs in a `ScriptProcessorNode` on the main thread (`?audio-fallback` forces it; chunk `tavernDsp-*.js` is demand-loaded). `resume()` never throws.
- **Room reverb:** `src/audio/roomImpulse.ts` generates a ~0.6 s velvet-room IR (decaying darkened noise + early reflections) per session for a `ConvolverNode` send. Disabled by the `mobile` / `xr` profiles and `?no-reverb`; those profiles also drop `maxVoices` to 4 (`setQualityProfile`, called from the adaptive-quality hooks).
- Collision events from WASM (`pollPhysicsCollisionEvents`) are enriched in `dice.js` (`enrichCollisionEventForAudio`) with world position, die sides, and surface hints before playback.
- Kinetic energy `E_k = 1/2*m*v^2 + 1/2*I*omega^2` drives volume and brightness (`impactLevels` in `tavernDsp.ts`); material voices distinguish die-on-die clack, velvet table thump, leather cup rattle, wood, metal/glass props. Die sides map to pitch (d20 lower than d4).
- Prop one-shots (gong, bell, cauldron bubble, skull bone knock, lamp click, the throw `whoosh`) and flute notes go through the same worklet, so voice caps apply to them too.
- Ambient bed: looping room rumble, irregular fire crackle, rare wood creak; louder in pointer-lock FPS mode via `setAmbientIntensity`.
- Master volume slider + mute toggle in `ui.js` (persisted in `localStorage`). Hard impacts near the billiard lamp trigger a shade jiggle + faint chain click.
- Audio starts suspended and resumes on the first pointer or key event. Under `?test` the engine's noise/jitter PRNG is seeded deterministically.
- The `AudioContext` is created with the `DeviceSession` audio options (`latencyHint: 'interactive'`, `sampleRate: 48000`), falling back to the device rate if the browser rejects it; the worklet and room IR always use the context's actual rate. `getStats()` reports `sampleRate`, `requestedSampleRate`, `latencyHint`, and `baseLatency`.
- `getStats()` reports `played` (collisions accepted), `synth` (`worklet` / `script-processor` / `pending` / `none`), `panMode`, `reverb`, and `engine` (processor-side `started` / `dropped` / `stolen` / `active` / `peakActive`).
- Tests: `tests/unit/tavernDsp.test.ts` (energy→gain, voice cap, pan law, IR, processor with mocked worklet globals) and `npm run test:audio-worklet` (browser: fixed graph, no main-thread oscillators, audible output on each synth path; no WASM needed).

### `src/main.js`

- Initializes Three.js `Scene` plus the renderer selected by `src/core/RendererFactory.js`.
- Uses `FrameScheduler` to run named phases: `preStep` → `physicsStep` → `postPhysicsSync` → `updates` → `preRender` → `render` → `postRender`.
- Sets up lighting:
    - Warm flickering candle `PointLight` (`0xff9933`, intensity 2.5, distance 20, casts shadow)
    - Cool moonlight `SpotLight` (`0x4444dd`, intensity 5.0, outside window)
    - Very low ambient light (`0xffffff`, intensity 0.05)
- WebGL post pipeline: `RenderPass` → `UnrealBloomPass` → `ShaderPass(VignetteShader)` → `OutputPass`.
- WebGPU post pipeline: TSL `PostProcessing` scene pass with bloom, vignette, and a subtle chromatic aberration pass in high quality mode.
- Loads a PMREM environment map from `TavernEnvironment.js` for PBR reflections.
- Loads `src/wasm/PhysicsBridge.js` asynchronously — the custom WASM engine is the only dice simulation, drag, and levitation backend. `?no-wasm` (or missing/broken `public/wasm/` artifacts) forces the bridge's no-op JS stub instead of a different engine: no dice spawn and `PhysicsBootstrap.showLoadFailure()` shows an error, while the rest of the tavern still loads.
- Implements **tiered async loading** with a loading overlay and progress bar:
    - **Tier 0 (Critical, 10–40%):** Physics engine, core environment (walls, room, table, candle), dice models, UI, interaction. Rendering starts immediately after this tier.
    - **Tier 1 (Important, 55–70%):** Furniture and background props (bookshelf, chairs, chest, rug, atmosphere, billiard lamp, floating candles, runecircle).
    - **Tier 2 (Secondary, ~85%):** Tabletop props arranged around the dice zone edges (dice tower, tray, jail, bag, bell, meal, hourglass, map, scroll, crystal ball, potions, skull, scale, lantern, spellbook, mug, tankard).
    - **Tier 3 (Decorative, 95%):** Background/decorative props (dagger, sword, shield, axe, pocket watch, compass, chalice, miniature, character sheet, bounty poster, pencil, coin pouch, lute, runestones, candelabra, smoking pipe, gemstones, writing set, cheese wheel, wax seal, crown, helmet, gong, mystic orb, DM screen, dragon scale, spyglass, playing cards, key, padlock, lockpicks, spectacles, leather journal, drinking horn, wand, coin, amulet, abacus, dart, scroll case, magnifying glass, rope, goblet, crossbow, waterskin, astrolabe, sundial, ale keg, flute, apple).
    - **Finalizing (100%):** Disables `castShadow` on small decorative props by name, releases the boot hold on the `render` phase (every tier's shaders are linked by now), fades out loading overlay, sets `app.ready = true` (exposed as `window.__app.ready` under `?test` / `?debug`).
- Implements an **"Eye-Head" FPS camera** with pointer lock (right-click to enter, ESC to exit). WASD moves, Space jumps.
- Manages the **dice focus state machine** after a roll:
  `IDLE` → `WAITING_FOR_STOP` → `FOCUSING` → `HOLDING` (2s) → `RETURNING` → `IDLE`
  When focusing, the camera dynamically calculates distance based on dice spread.
  A natural max or min on a thrown die inserts `CRIT_REPLAY` before `HOLDING`: the roll theatre replays the last 1.5 s at ¼× from a low angle (skippable). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Roll theatre).
  `WAITING_FOR_STOP` always ends: a `SettleWatch` ([`packages/dice-core/src/roll/SettleWatch.ts`](packages/dice-core/src/roll/SettleWatch.ts), shared with notation rolls in `RollSession`) reports `settled`, or `timedOut` after 12 s of simulated time, when the engine stops ticking with dice awake, or when the table has dice the engine never registered. A timed-out roll reads faces from the mesh orientation, marks dice that never lay flat as **cocked** in the results HUD, and offers a re-roll; `ROLL_SETTLED` carries `{ results, timedOut, reason }`.
- Exposes `app.stats` (shim `window.__renderStats` under test/debug flags) for scheduler timings / renderer info when `?debug-perf` is enabled.
- **Error boundary** (`src/core/ErrorBoundary.ts`, installed first in `main.js`): `FrameScheduler` isolates every system (a throw is reported once and does not stop the frame; three consecutive throws switch the system off, never the `render` phase), global `error` / `unhandledrejection` / `vite:preloadError` handlers feed one `ErrorReporter` (logged once, repeats counted) and one banner, a failed lazy chunk reloads the page once. New per-frame code needs no try/catch of its own. `window.__app.errors` / `__app.injectFault(phase, name)` under `?test` / `?debug`. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Error boundary).
- **Keep the entry chunk lean** (`index` ≤ 175 kB gzip, enforced by `check:bundle-size`): features not needed to draw the tavern load behind `import()` (`MultiplayerWiring.ts` → `MultiplayerRoom.ts`, `GameWiring.ts` → `GameTable.ts`, the `?debug` HUD, XR). Import types from the lazy module with `import type` only.
- Under `?test` / `?debug` / `?debug-perf`, installs `window.__app` (stable API) plus deprecated flat shims. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### `src/dice.js` (barrel) and `src/dice/`

- Public API re-exported from focused modules: `DiceModels.js` (load/pool), `DiceSpawn.js`, `DiceThrow.js`, `DiceResults.js`, `DiceSync.js`, `DicePhysicsPresets.js`.
- Loads Draco-compressed glTF (`.glb`) dice models from `public/images/dice/` using `GLTFLoader` + `DRACOLoader`.
- `spawnObjects(scene, world, config)` — spawns WASM dice (the `world` param is unused, kept for call-site compatibility). `LoadingTiers.js` only calls this when `isWasmAvailable()`, so no dice mesh exists at all when physics failed to load.
- `updateDiceVisuals()` — reads the WASM transform buffer.
- `throwDice(scene, world, seed)` — WASM-authoritative throws; seeded replay uses the WASM PRNG/worker path.
- `clearDice(scene, world)` — removes dice and tears down WASM ids.

### `src/interaction.js`

- `initInteraction(camera, scene, physicsWorld)` — sets up `Raycaster`, pre-warms shaders for levitation effects (hidden sphere + light at y=-1000, compiled then disposed after 500ms). The `physicsWorld` param is unused, kept for call-site compatibility.
- `registerInteractiveObject(mesh, callback)` — API for static props (e.g., lamp, skull, gong) to receive click events.
- Left-click on a die starts a **tactile** WASM kinematic grab (`setDieKinematic`, driven by transform). The die lifts off the felt and slides on a horizontal plane at its hold height — **scroll wheel** or **Shift + vertical drag** raises / lowers it for high lobs, and it stays over the table while held. On release the throw comes from a ~90 ms recency-weighted pointer trail (a brief pause before mouse-up keeps most of the flick), a flick away from the camera is lofted into an arc, and swirling the die builds orbital speed plus spin: both a linear impulse and an `applyTorqueImpulse`. High-energy throws play a soft procedural `whoosh` and a brief warm glow. The maths is pure (`src/interaction/throwKinematics.ts` + the lazy `throwRelease.ts`, all numbers in `THROW_TUNING`); XR grabs keep the older per-frame release; tabletop props use the same tactile grab (see Tabletop props below). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Tactile mouse throws).
- Double-clicking a die (within 300ms) triggers **levitation** in WASM: the die rises with a blue glow (`0x0088ff` PointLight), spins, then is released with a random throw after 1.5s.
- **Dice cup (`DiceCup` prop):** WASM-only scoop/shake/pour ritual. Click the cup to scoop nearby dice, hold and wiggle to rattle (interior container planes + muffled leather audio), release or press `T` to pour onto the velvet zone. Cup pours use `seed = null` and are excluded from share URLs. Test hook: `window.__app.interactables.diceCup`.
- **Dice tower (`DiceTower` prop):** WASM-only hopper drop. Click the tower (or `interactables.diceTower.drop()`) to pose every spawned die at the hopper mouth and send it down the zig-zag chute into the catch tray. Unlike a cup pour, a drop **is** a seeded roll: pose, lateral kick and tumble all come from the engine PRNG via the `seededHopperDrop` worker command, so a drop mints a seed, shares as `?seed=…&v=2&src=tower`, and replays identically for a guest in a `?room=`. Geometry lives in [`src/environment/diceTowerLayout.ts`](src/environment/diceTowerLayout.ts) so the headless replay harness loads the same chute the tavern builds; every ramp leaves `CHUTE_MIN_CLEARANCE` (2.4, above a d20's 2.22 circumscribed diameter) to the opposite wall, checked by `computeChuteClearances()` in a unit test. Test hook: `window.__app.interactables.diceTower`.
- **Tabletop props (hover, pick up, actions):** every tier-2/3 prop shows a ring + name label on hover; a press on one is a click (its action) unless it moves, which picks it up with the same tactile, table-bounded grab dice use. A static prop is swapped to one dynamic box only on its first drag, so the boot collider world / `worldHash()` is unchanged until a player moves something. Actions: click, tap or `E` — hourglass flip (one-minute sand timer), tarot draw, dice bag → Dice & Presets, rulebook → Controls, leather journal → roll history, merchant scale weighs nearby dice, drinkware clinks, and every existing click handler (bell, gong, tower drop, …). New actions go in `PROP_ACTIONS` in [`src/interaction/propRuntime.ts`](src/interaction/propRuntime.ts) (a lazy chunk), keyed by factory name. Test hook: `window.__app.tabletopProps`. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Tabletop props).
- **Dice jail (`DiceJail` prop):** the _kept set_. `hold(ids | 'nearby')` parks dice in stable slots around the cage and makes them kinematic (the click toggle holds nearby dice; a game holds exactly what its rules set aside); `release(ids?)` clears kinematic and leaves them where they lie; `getState().heldIds` names the held physics ids. `setLocked(reason)` makes the click toggle a no-op while a game owns the jail. No engine method beyond `setDieKinematic`. Test hook: `window.__app.interactables.diceJail`.
    - A share link for a tower drop carries `v=2`; plain throws still write `v=1`, so links shared before `src=` existed (and new throw links) keep replaying on older clients, while a tower link is rejected rather than silently replayed as a throw.
    - Share links also carry the table layout (`layout-seed`, `density`, `theme`): the clutter around the dice zone is part of the collider world, so a replay must rebuild the same table. All three are written, since a missing one falls back to the receiver's stored preference. Replays await `whenDiceRegistered()` (every spawned die visible in the engine) before throwing.
- **A throw can name its dice:** `throwDice(scene, world, seed, { ids })` throws exactly those physics ids; with no `ids` it throws every die that is **not kinematic**, so a die held in the dice jail is never re-posed (R still throws every dynamic die, and with any die held it names them as a partial throw via `heldThrowSubset`, so its share link and room commitment carry `ids`). `setDieWasmKinematic` is the only writer of `SpawnedDie.kinematic`. Share links carry the subset as `?ids=` (table **slots**, `v=3`; absent = all dice, older links unchanged) and the `commit` / `reveal` messages as `ids` (bound into the hash); a replay parks the dice it leaves out in the jail first. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Table games).
- The WASM control primitives live in `src/dice.js`: `driveDieWasmTransform`, `setDieWasmVelocity`, `getDieWasmTransform` (alongside `applyWasmImpulseForDie`).
- `getHoveredDie(camera, normX, normY)` — returns the die under the cursor for hover cursor changes.
- `updateInteraction(deltaTime)` — drives the active WASM grab and updates levitation state each frame.

### `src/ui.js`

- `initUI(onUpdateDice, onRollAll, …)` — builds the HUD's controls and returns `{ dock, updateCounts, updateLayoutStatus }`. **Nothing but the canvas, the Current Roll HUD, the Roll All button and the dock's pills is open on first load.** Roll All is a pill-shaped button at the bottom centre on every device (`.hud-roll-dock`). Everything else is a panel the player opens from a pill at the top right (a `PanelDock`, `src/ui/PanelDock.ts`): **Dice & Presets** (`#dice-controls-panel`: counts, presets, notation, system, share roll, volume), **Dice Case** (starts closed; its code is a lazy chunk and its preview GL context exists only while open), **Table Layout** (`#table-layout-panel`: density, theme, New Table, Copy Table Link), **Room** (multiplayer, only when a signaling URL resolves) and **Controls** (`#dice-help-panel`, Left Click grab, Right Click FPS mode, WASD, ESC, R, …). Open / closed state is saved in `localStorage` (`diceRoller.panels.v1`, `src/ui/panelPrefs.ts`); on a compact viewport (≤719 px) only one panel — including the 📜 history — is open at a time. Add a new panel with `createHudPanel({ anchor: 'none', parent: null })` + `dock.add(...)`, not a new absolutely positioned box. Closed panels stay in the DOM (`hidden`), so ids such as `#dice-count-d6` resolve regardless. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (HUD dock).
- `createCrosshair()` — creates a centered circular crosshair for FPS mode.

### Environment System

Environment components are modular factory functions, typically:

```js
export function createXxx(scene, physicsWorld, position, rotation) {
    // ... build group/mesh ...
    return { group, update?, physicsBody?, interact?, toggle? };
}
```

- Props that need per-frame animation provide an `update(deltaTime, elapsedTime)` function.
- `LoadingTiers.js` wires these into `FrameScheduler` through the prop registry; do not add ad-hoc per-frame calls in `main.js`. Which props a room has, and where, is its scene document (above), not `LoadingTiers`.
- Interactive props return callbacks (e.g., `interact`, `toggleGlow`) that are registered in the prop entry’s `afterCreate` hook.
- Registered props use `createProp` + declarative `colliders` via [`StaticColliderBridge.ts`](src/core/StaticColliderBridge.ts), which registers every collider type (box, plane, cylinder/openCylinder, convexHull, compound) directly on the WASM engine — there is no other collider backend.
- Shadows are aggressively optimized: small decorative props are listed in `SHADOW_DISABLED_PROP_NAMES` in `src/environment/PropRegistry.js`.

### Rendering Notes

- WebGPU is the default on supported browsers; WebGL is the automatic fallback and the most compatible baseline (force it with `?webgl`).
- WebGPU uses `WebGPURenderer` plus the TSL post pipeline (bloom, vignette, optional chromatic aberration in high quality).
- The tavern window god rays render on both paths: WebGL uses the GLSL `GodRayShader.js` `ShaderMaterial`; WebGPU uses the TSL `MeshBasicNodeMaterial` in `src/shaders/GodRayNodeMaterial.js`. Toggle with `?no-godrays` independent of renderer.
- `GodRayShader.js` is used for the scene-space moonlight beam mesh in `TavernWalls.js`; it is not part of the fullscreen composer pipeline.
- **Never hand-write a shader twice.** Dice surface, god rays and vignette are each one graph written against `src/shaders/graph/ShaderKit.js` and built by both backends (GLSL for `WebGLRenderer`, TSL for `WebGPURenderer`); the `*Shader.js` / `*NodeMaterial.js` modules only wire outputs into uniforms or material slots. A new marking term, inclusion or post effect goes in the graph (`DiceSurfaceGraph.js`, `GodRayGraph.js`, `PostStackParams.js`). Post-stack numbers (bloom, vignette, chromatic) live in `PostStackParams.js` for both pipelines. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (One shader graph, two backends).
- `npm run verify:shader-parity` renders every die marking style / inclusion, a beam and a vignette card on WebGL and WebGPU and diffs them (WebGPU skipped under `DICE_CI_NO_WEBGPU=1`).
- Flame lights never use `Math.random()`: use `flameFlicker` / `flameTime` from `src/core/LightingSystems.js` (deterministic, frozen under `?test`), and do not jitter the position of a shadow-casting light.

## Asset Pipeline

### Dice Models

- **Format**: Draco-compressed binary glTF (`.glb`) in `public/images/dice/` (`die_4.glb` … `die_20.glb`).
- **Source**: Blender files in `raw_models/`; the legacy Collada exports are kept (un-shipped) in `raw_models/dae/` as the conversion input.
- **Loader**: `GLTFLoader` + `DRACOLoader` in `src/dice.js`. The Draco decoder (wasm) is self-hosted in `public/draco/` (copied from `node_modules/three/examples/jsm/libs/draco/`) and referenced via `setDecoderPath('./draco/')` — no CDN dependency.
- **Conversion**: `npm run convert:dice` runs `scripts/convert-dice-to-glb.mjs`, which drives a headless Chromium (Playwright) to load each `.dae` with `ColladaLoader` and re-export it via `GLTFExporter`, then post-processes with `@gltf-transform` (dedup → weld → prune → quantize) and applies `KHR_draco_mesh_compression`. The world matrix is baked into the geometry so the runtime transform in `dice.js` (`center → applyMatrix4 → rotateX(-π/2) → center`) is mathematically identical to the old Collada path — physics hulls and `readDiceValue` face clustering are preserved.
- **Payload**: ~243 KB total (~227 KB gzipped), down from ~4 MB of raw `.dae` XML. `weld()` also collapses the heavily-duplicated Collada vertices (e.g. d4 34 470 → 5 747 verts).
- Geometry is centered and rotated on load to ensure proper center of mass for physics.
- To regenerate after editing a source model: export the `.blend` to `raw_models/dae/die_N.dae`, then `npm run convert:dice`.

### Textures

- PBR workflow: diffuse, roughness, normal, AO, bump maps.
- **Runtime loader**: `src/core/TexturePipeline.js` preloads shared sets via `KTX2Loader` (Basis transcoder in `public/basis/`) with automatic JPG fallback when a `.ktx2` sibling is missing.
- **Conversion**: `npm run convert:props` runs `scripts/convert-textures-to-ktx2.mjs`, encoding JPGs with the `basisu` CLI (`-ktx2`, `-linear` for normal/roughness/bump/AO). JPGs remain in `public/images/` for fallback.
- **KTX2-fallback policy**: KTX2 is the path every modern browser actually takes (the Basis transcoder is precached — see `CRITICAL_PRELOADS` in `vite.config.js`); the JPG fallback exists only for the rare KTX2-decode failure. The fallback JPGs are therefore kept at quality 80 (mozjpeg) rather than the near-lossless originals they used to be shipped at — `npm run optimize:fallback-jpgs` (`scripts/reencode-fallback-jpgs.mjs`) re-derives them from whatever is currently in `public/images/`. This cut the shared PBR JPG payload from ~8.5 MB to ~2.1 MB. Re-running `convert:props` after this re-derives KTX2 from the quality-80 JPGs too, which is an accepted tradeoff (basisu's own ETC1S encoding is lossy regardless of source quality).
- Table uses `table_diff.jpg` / `table_diff.ktx2`, `table_rough`, `table_nor`, `table_ao`.
- Wood props share `wood_diffuse`, `wood_roughness`, `wood_bump`.
- Brick walls use `brick_diffuse`, `brick_bump`, `brick_roughness`.
- Lamp textures live in `public/images/lamp/` (JPG + KTX2).
- All textures use `RepeatWrapping` with appropriate repeat counts.
- `colorSpace` is explicitly set: `SRGBColorSpace` for diffuse/albedo, `NoColorSpace` for normal/roughness/ao/bump data textures.

### Prop Meshes (environment)

- **External mesh sources** are listed in `scripts/prop-asset-manifest.mjs`. Currently only the billiard lamp OBJ (`raw_models/lamp/…`, a conversion input — not shipped) ships a derived asset; ~80 other environment props use inline `BufferGeometry` (procedural) and are documented in the manifest but not exported by the conversion pipeline.
- **Conversion**: `npm run convert:props` runs `scripts/convert-props-to-glb.mjs` (Playwright + `OBJLoader` → `GLTFExporter` → `@gltf-transform` dedup/weld/prune/quantize + Draco), reading `raw_models/lamp/RenderStuff_Breckenridge_triple_billiard_lamp.obj` (~9.1 MB, kept out of `public/` since it is a build-time input only) and outputting `public/images/props/billiard_lamp.glb` (~344 KB).
- **Runtime loader**: `src/core/PropAssetLoader.js` (`GLTFLoader` + `DRACOLoader`, no fallback — the GLB is the only shipped path since the prop conversion pipeline landed; a load failure surfaces to the caller). `Lamp.js` uses the visual-wrapper group pattern — never mutate loaded geometry scale directly.
- **Audit report**: `scripts/prop-asset-audit.json` records before/after byte sizes (re-generated each `convert:props` run).
- Re-run `npm run convert:props` after editing `raw_models/lamp/*.obj` or shared JPG textures.

### Finish Asset Optimization Pipeline

- Dice: ✅ Draco GLB (`npm run convert:dice`).
- Shared PBR textures: ✅ KTX2 via `basisu` + JPG fallback (`TexturePipeline.js`).
- External prop mesh (lamp): ✅ Draco GLB + loader migration (`PropAssetLoader.js`).
- Procedural props: remain inline geometry; export to GLB would require artist `.blend` sources or a geometry-exporter pass (not in repo today).

## Development Conventions

### Code Style

- **ESLint + Prettier** enforce a minimal ruleset (`eslint:recommended`, unused imports/vars, `eqeqeq`, import resolution). Config: [`eslint.config.js`](eslint.config.js), [`.prettierrc`](.prettierrc).
- Run `npm run lint` before committing; CI blocks merge on lint/format failures.
- **TypeScript policy:** `npm run typecheck` (`tsc --noEmit`, `checkJs` over remaining JS). `npm run typecheck:strict` is `strict: true` + `noUncheckedIndexedAccess` on `src/**/*.ts`. Headless seams live in the **`dice-core` workspace package** ([`packages/dice-core/`](packages/dice-core/): WASM façade, `AssetSource`, `SimClock`, notation, dice-set format, `rollHeadless()`). Import it by package name (`dice-core`, `dice-core/wasm/…`) — ESLint rejects relative paths into `packages/dice-core/src`, and the package rejects `three` and imports back into the app. Its own tsconfig compiles with **no DOM lib** (`npm run typecheck` runs it); `npm run check:dice-core` also greps for `three` / `window.` / `document.` and re-export barrels. Vite, vitest, `tsc` and `tsx --conditions=source` read the package's TS sources (`source` export condition); plain Node reads `dist/` (`npm run build:core`). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Headless core). **Environment props stay JavaScript** with JSDoc until individually migrated through `propKit`; do not bulk-convert the ~99 prop modules. `src/main.js` / `src/ui.js` / `src/results.js` stay JS until a panel kit exists. No `tsc` emit — Vite bundles `.ts` directly.
- Native solver tests always write `src/wasm/build-native/compile_commands.json` (`npm run test:solver`; no `bear`/`compiledb` needed), and `src/wasm/.clangd` points clangd at the _merged_ native + emcc database that `npm run wasm:clangd-db` produces. Without a local EMSDK, download the `clangd-compile-commands` artifact from CI's `wasm-toolchain` job into `src/wasm/compile_commands.json` — otherwise `__EMSCRIPTEN__` / `__wasm_simd128__` branches read as dead code in the editor. CMake also exports `compile_commands.json` (`CMAKE_EXPORT_COMPILE_COMMANDS`) and Debug builds use `emcc_flags.sh` debug profile (`-O0 -g`), not release `-O3 -flto`.
- **C++ gates:** `npm run test:solver` compiles with `-Werror` and `-ffp-contract=off` (`SOLVER_NO_WERROR=1` to opt out locally) and must pass under both g++ and clang — CI's `test-solver-matrix` runs clang, ASan + UBSan (`test:solver:san`), TSan over the island tests (`test:solver:tsan`) and the libFuzzer targets (`fuzz:solver`). `step()` must not allocate after a warm-up step (a counting `operator new` in the native suite fails the build), and the contact solve must not depend on island order or thread: the native "Islands" test compares `serializeState()` across sequential, reversed, shuffled and threaded runs. Never pass two RNG draws as arguments to one call in the solver or its tests: argument evaluation order is unspecified and g++/clang differ. `npm run lint:cpp` runs clang-tidy over `src/wasm/dice_physics/**` with `WarningsAsErrors: '*'`. The engine is clean under both, so a new diagnostic is a regression. Disabling a clang-tidy check means editing `src/wasm/.clang-tidy` with a reason next to the existing ones — not a `NOLINT` comment.
- **Do not hand-edit CMake's source list or flags.** `engine_sources.txt` is the only place a new `dice_physics/*.cpp` gets registered, and `emcc_flags.inc.sh` is the only place flags live. CI's `wasm-toolchain` job byte-diffs CMake's `dice_physics.wasm` against `build.sh`'s, so a flag added in one place and not the other fails the build.
- **Format on save (Cursor / VS Code):** enable Prettier as the default formatter and `"editor.formatOnSave": true` so agent edits match project style. ESLint fixes on save: `"editor.codeActionsOnSave": { "source.fixAll.eslint": "explicit" }`.
- Optional local hook: `npm install` runs `husky` + `lint-staged` (ESLint fix + Prettier on staged `*.{js,mjs}`).
- Prefix intentionally unused bindings with `_` (e.g. `_elapsedTime`, `catch (_e)`).
- ES6 modules with named exports (`export function`, `export const`). The root `package.json` is `"type": "module"`: every `.js` file, including the `tests/*.js` Playwright runners, is ESM.
- Factory functions for environment props use `camelCase`.
- Constants are `UPPER_SNAKE_CASE`.
- Physics-related objects store references in `userData` (e.g., `mesh.userData.body`).

### Physics Tuning

- Gravity: -15 Y
- Dice mass: 5
- Friction: 0.6
- Rolling friction: 0.1
- Restitution: 0.2
- Linear damping: 0.05, Angular damping: 0.1
- Collision margin: 0.01

### Pipping bias (mass-asymmetric dice)

- Real dice lose material to recessed numbers, so the low-number face ("1") is heaviest and the high-number face is lightest.
- The WASM engine owns the bias: each die's centre-of-mass offset is its value-1 face normal (from the face table every caller already uploads) times its hull height times `0.75%` (`DEFAULT_MASS_BIAS_RATIO`), and `integrate()` applies the resulting `r × mg` torque every substep from the solver's own orientation. Nothing in the render loop touches it — the old per-frame `applyDiceMassBiases` (frame-rate dependent, and it woke every die every frame) is gone. See "Pipping bias" in [`docs/WASM_ENGINE.md`](docs/WASM_ENGINE.md).
- Toggle (parsed in `packages/dice-core/src/wasm/physicsFlags.ts`, forwarded like `?no-drag`):
    - `?fair-dice` disables the bias entirely (perfect Platonic-solid COM) — engine flag `FLAG_FAIR_DICE`.
    - `?bias-ratio=0.01` overrides the default magnitude (clamped to `[0, 0.05]`) — `setMassBiasRatio`.
    - `rollHeadless()` takes `fairDice` / `massBiasRatio` options and defaults to bias on, like the app. In Node it reads artifacts through `fsAssetSource` (repo `public/` by default); in a browser pass `assets: fetchAssetSource()`.

### Quadratic drag (air resistance)

- Dice experience velocity-squared drag in addition to linear/angular damping and collision friction.
- `src/dice.js` defines a per-type `dragFactor` in `PHYSICS_PRESETS`.
- The WASM engine applies drag in `DicePhysicsEngine::integrate` via `setDieDrag` (`F_drag ~ -Cd * |v|^2 * v_hat`).
- Disable with `?no-drag` for testing idealised friction-only behaviour.

### Adding New Environment Props

**New props must use `propKit`.** The prop catalogue migration to declarative colliders is complete; `PropPhysics.js` and `physics.js` no longer exist — colliders always go through `StaticColliderBridge.js`.

#### Authoring recipe

1. Create `src/environment/PropName.js` using `createProp` from [`src/environment/propKit.js`](src/environment/propKit.js).
2. Export a factory: `(scene, physicsWorld?, position?, rotation?, options?)`. Accept `{ scale = 1 } = {}` as the fifth argument and pass it to `createProp` if the prop should also be usable as tabletop clutter.
3. Build geometry inside the `build({ group, materials, mesh, rng })` callback; use `materials.*` from the kit (backed by [`MaterialPalette.js`](src/core/MaterialPalette.js)) instead of inline `MeshStandardMaterial`.
4. Declare colliders as a spec array — routed through [`StaticColliderBridge.ts`](src/core/StaticColliderBridge.ts). `colliders` may also be a function `({ group, rng }) => spec[]` when the layout depends on random numbers.
5. Return `{ group }` plus optional `update`, `interact`, `body`, etc.
6. Place it with a line in a scene document under [`src/scenes/`](src/scenes/) (tier + pose).
7. Wire per-frame updates or click handlers as a named hook in [`propHooks.js`](src/environment/propRegistry/propHooks.js), keyed by the factory name.
8. For small/decorative props, add the factory name to `SHADOW_DISABLED_PROP_NAMES` in `PropRegistry.js` (shadow policy lives in the registry, not in the prop module).

Tabletop positions in tier entries may still use legacy `y: -2.75`; `resolveEntryPosition` applies `toCurrentTabletopY` at spawn. Use `footOffsetY` in `createProp` when the mesh origin is not at the resting foot (e.g. a cylinder whose center is mid-height).

#### A factory runs inside a spawn slice

`spawnTier` / `spawnTierWithRandomPool` hand the thread back to a frame **between** props once a slice's budget is spent (`SpawnBudget`); they cannot interrupt one. So keep a factory's synchronous work small (build geometry and materials; load big assets with `await`, not in a loop), and do not call `renderer.render` / `renderer.compile` from a prop — the boot holds the `render` phase and links every program itself (`ShaderPrecompile.ts`). A prop that is slow shows up as `longestProp` in `window.__app.bootTrace().tiers`.

#### No `Math.random` — draw from the kit's `rng`

A share link's `layout-seed` is a replay contract only if every collider is a pure function of it (#369), so **nothing under `src/environment/` (or `packages/dice-core/src`) may call `Math.random()` or `Date.now()`** — `npm run lint` rejects both (`no-restricted-properties`). Use:

- `rng` from `build({ rng })` / `colliders: ({ rng }) => …` for anything per-instance (positions, yaw, scatter, particle seeds). It is a `() => [0,1)` stream derived from `(layout seed, registry key, slot, ordinal)`, so two instances never share a scatter.
- `const rng = propRng('Name')` (from `propKit.js`) at the top of a factory that needs numbers before it can declare colliders or that does not use `createProp`; call it synchronously (before any `await`) and pass it back as `createProp({ rng })`. Per-frame `update` code closes over the same `rng`.
- `createSeededRng(CONSTANT)` (`src/core/SeededRng.js`) for canvas-texture noise, so a cached texture does not depend on which instance built it first.
- An `// eslint-disable-next-line no-restricted-properties` is only for something that provably never reaches a collider or a material shared across the scene, and needs the reason beside it.

`createProp` names the group after the registry entry when you give no `name`; keep any explicit `name` equal to the factory name (`Mug`, not `EnhancedMug`) so shadow policy, culling and tests match on one name. `tests/unit/propDeterminism.test.js` spawns every tabletop tier entry under two different `Math.random` sequences and fails if a prop's colliders differ.

#### Never fork a prop for clutter

`RandomClutter.js`'s `CLUTTER_REGISTRY` and `PropRegistry`'s tier entries spawn the
**same** modules. To make a named prop available as scattered clutter, add a registry
entry wrapping it in `asClutter()` from
[`src/environment/clutter/adaptProp.js`](src/environment/clutter/adaptProp.js):

```js
{ id: 'mug', create: asClutter(createMug, { x: 5, z: 5, scale: 0.85 }), weight: 1 }
```

`asClutter` resolves the seeded slot, converts the legacy tabletop `y`, and reports the
root via `options.track`. Pass `placed: false` for a prop that should stay pinned at its
default spot instead of taking a scatter slot.

Do **not** hand-roll a second geometry under `clutter/*.js` — that fork is what left the
tavern with two mugs, two pencils and two keys that could not be themed together. The
remaining `clutter/*.js` factories (coins, candle, book, parchment, quill, tarot cards,
wanted poster, gemstone, potion bottle, d20 holder) are the ones with no named twin yet;
promote one to `src/environment/` rather than adding another.

`createProp`'s `scale` scales the group _and_ the collider spec — lengths and offsets by
`scale`, mass by `scale³` — because `StaticColliderBridge` reads shape dimensions from
the spec and ignores `group.scale`.

#### Collider spec examples

```js
// Box — half-extents in group-local space
colliders: [{ type: 'box', halfExtents: [1.0, 0.15, 1.0] }];

// Cylinder — Y-axis convention; rotate to match mesh orientation
colliders: [
    {
        type: 'cylinder',
        radius: 0.08,
        halfHeight: 1.0,
        rotation: { z: Math.PI / 2 },
    },
];

// Compound — child parts with local offset/rotation
colliders: [
    {
        type: 'compound',
        parts: [{ type: 'box', halfExtents: [hx, hy, hz], offset: { y: hy } }],
    },
];
```

#### Minimal example (migrated Horseshoe)

```js
import * as THREE from 'three';
import { createProp, materials, mesh } from './propKit.js';

export function createHorseshoe(
    scene,
    physicsWorld,
    position = { x: 0, y: 0, z: 0 },
    rotation = 0
) {
    return createProp(scene, physicsWorld, {
        name: 'Horseshoe',
        position,
        rotation,
        colliders: [{ type: 'box', halfExtents: [1.0, 0.15, 1.0] }],
        build({ group }) {
            group.add(
                mesh(
                    new THREE.TorusGeometry(0.8, 0.15, 8, 24, Math.PI * 1.4),
                    materials.rustedIron(),
                    { rotation: { x: Math.PI / 2, z: Math.PI / 2 } }
                )
            );
        },
    });
}
```

#### Migration policy

- **New props:** `propKit` + `materials.*` + `StaticColliderBridge` collider specs (required).
- **Existing props:** convert when you edit them for other reasons; no mass migration pass.
- **Do not** hand-build collision shapes in a prop module — declare them as a spec array through `StaticColliderBridge`; there is no ammo/`physics.js` seam left to bypass it with.

#### Registry checklist

1. Add a line for the prop to the scene document(s) that should have it (`src/scenes/*.ts`), in the right tier.
2. If it has per-frame behavior, add an `afterCreate` hook in `propHooks.js` that registers `result.update`.
3. If it is interactive, register the callback in that same hook.
4. If it is small/decorative, add its name to `SHADOW_DISABLED_PROP_NAMES`.

### Memory Management

- When removing dice, `clearDice`/`updateDiceSet` remove the WASM engine's die id (`engine.removeDie`) alongside releasing the mesh.
- When removing dice visuals, call `geometry.dispose()` and `material.dispose()`.

### Shadow Best Practices

- Prefer disabling `castShadow` at prop registration time via `PropRegistry` instead of relying on a late full-scene traverse.
- Keep `renderer.shadowMap.autoUpdate = false` by default; motion systems should temporarily re-enable shadow updates during rolls, drags, or levitation.
- If a prop includes tiny accent meshes, default them to `castShadow = false` unless the shadow is visually important.

## Testing Instructions

There is **no formal unit or integration test suite** (no Jest/Vitest runner), but several ad-hoc scripts exist under [`tests/`](tests/) and [`scripts/`](scripts/). Browser smoke tests target the **preview server** (`http://127.0.0.1:4173/?no-post`), not the dev server.

> **Always bind and probe `127.0.0.1`, never `localhost`.** `vite` / `vite preview` with no `--host` binds to whatever `localhost` resolves to; on GitHub-hosted runners that is `[::1]`, so a probe against `127.0.0.1` can never connect. Do not hand-roll a server boot — use [`tests/helpers/server.js`](tests/helpers/server.js), which passes `--host 127.0.0.1`, polls readiness, and (importantly) kills vite's whole process group on teardown. Leaking that group is what left two CI jobs hanging for the full six-hour default per run.

```bash
# 1. Build and start the preview server in one terminal
npm run build          # or: npx vite build  (when WASM build is unavailable)
npm run preview

# 2. In another terminal — npm scripts wrap tests/ entries
npm run test:debug            # Polls window.__app.ready (tests/debug.js)
npm run test:playingcards     # PlayingCards prop in scene graph
npm run test:flute            # Flute prop in scene graph
npm run test:lamp             # Lamp prop smoke
npm run test:cauldron         # Cauldron interactable
npm run test:mobile-touch     # Touch input smoke
npm run test:wasm-authoritative  # Visual sync + interaction with physicsWorld === null (#250)
npm run test:wasm-gameplay-loop  # Full-app: visual sync, drag interaction, collision audio (getStats().played)
npm run test:share-roll-replay   # Two visits (the second re-navigates the same page, after leaveAndWaitForGpuQuiet) of the same share URL settle to identical readAllDiceValues()
npm run test:roll-timeout     # forceNoSettle: a roll that never settles still ends (timedOut, HUD result, re-roll)
npm run test:no-worker-throttled  # ?no-worker under 6× CPU throttling still settles (timedOut=false; needs WASM)
npm run test:partial-throw    # R leaves a held die alone; a partial-throw share link (?ids=, v=3) settles the same faces twice
npm run test:roll-theatre     # Crit cam on a natural max/min + skip; seek a settled roll twice (identical transforms); play then "live"; refused mid-roll (needs WASM)
npm run test:game-farkle      # Solo Farkle vs the bot played to an outcome on the real table (needs WASM)
npm run test:multiplayer-commit-reveal  # Host + guest through `npm run signal:dev`: commit-reveal throws match (needs WASM; not in CI)
npm run test:default-route    # `/` without ?webgl reaches ready on SwiftShader (classic WebGL); ?overlay has real alpha (no WASM needed)
npm run test:error-boundary   # an injected throwing system is contained, logged once, one banner; a 404ing lazy chunk reloads once; a failed boot says so (no WASM needed)
npm run test:edge-cases       # blocked storage, no/blocked audio, malformed share URL, dead ?room= server, rotation/resize, context loss, offline reload; roll cases SKIP without WASM (REQUIRE_WASM=1 fails instead)
npm run test:sw-redeploy      # builds two commits, serves them from one swappable host, checks the service worker updates A -> B with no 404s/errors (no WASM needed)
npm run verify:perf-soak      # 200 rolls of 20 dice on a production build: frame p50/p95/p99, heap, renderer.info, audio voices; fails on growth (needs WASM; --url for a deployed build)
npm run verify:cache-headers -- <url>   # Cache-Control / content-type per path class against the documented policy (docs/DEPLOYMENT.md)
npm run verify:boot-budget    # cold then warm load of `/` on SwiftShader: fails if the main thread is blocked past BOOT_TASK_BUDGET_MS (default 2000) before `ready`; writes boot-budget/report.json + Chromium traces (CI uploads them)
npm run test:scene-select     # ?scene=chart-room builds its own props, inits physics from its document, replays a seeded throw; an unknown id falls back to the tavern (needs WASM)
npm run test:a11y             # axe accessibility scan (opens every dock panel first)
npm run test:panel-dock       # HUD dock: first load shows only HUD + roll button + pills, no overlap on desktop / phone, Dice Case preview GL only while open, state persists across reload (no WASM needed)
npm run test:audio-worklet    # AudioWorklet graph: fixed size, no main-thread oscillators, audible (no WASM needed)
npm run test:unit             # vitest: `dice-core` project (node env) + `app` project (happy-dom)
npm run test:core             # just packages/dice-core/test — WASM tests skip locally without a build, fail under $CI
npm run test:core:coverage    # CI unit-wasm: dice-core coverage floor (70% lines) + no skipped tests allowed
npm run golden:rolls          # rewrite tests/golden/rolls.json from Node (after a SOLVER_REVISION bump)
npm run golden:lockstep       # rewrite tests/golden/lockstep.json (after a SOLVER_REVISION bump or a serializeState() format change)
npm run verify:headless-parity  # Chromium reproduces tests/golden/rolls.json (`-- --update` rewrites it from the browser)
npm run test:notation         # Roll notation parser (Node, no browser)
npm run test:share-roll       # Shareable roll encoding (Node)
npm run test:simd-support     # WASM SIMD probe + artifact-dir picker (Node)
npm run test:breadloaf        # BreadLoaf prop in scene graph
npm run test:dicecup          # DiceCup interactable (needs WASM for available:true)
npm run test:prop-interaction # Real mouse: prop hover label, click draws a tarot card, E flips the hourglass, a drag picks it up (drag needs WASM)

# Physics / renderer harnesses (scripts/)
npm run test:solver                 # Native C++ unit + fuzz, -Werror (see docs/WASM_ENGINE.md); CXX=clang++ for the other compiler
npm run test:solver:san             # Same run under ASan + UBSan (SOLVER_SANITIZE=1)
npm run test:solver:tsan            # Island tests under ThreadSanitizer (SOLVER_SANITIZE=thread)
npm run fuzz:solver                 # libFuzzer over deserializeState + collider registration (FUZZ_TIME=secs)
npm run lint:cpp                    # clang-tidy over src/wasm/dice_physics/**
npm run verify:cmake-wasm           # CMake vs build.sh .wasm byte parity (needs an EMSDK)
node scripts/verify-wasm-primitives.mjs
npm run verify:wasm-interaction     # drag + levitation on the WASM-only path (needs a build)
npm run verify:worker-replay        # Worker-module replay determinism (seededPhysicsThrow) — isolated from the app UI
npm run verify:tower-drop-replay    # Dice-tower drops replay from a seed and settle in the tray (--no-require-settle to relax)
npm run test:tavern-world           # 200 WASM rolls into tests/fixtures/tavern-world.json settle within 12 s sim (#341)
npm run fixture:world               # Re-export the tavern collider fixture ({ hash, world }) from the built app (needs build:wasm + build:js); byte-identical run to run
npm run check:world-fixture         # Fails if the checked-in fixture no longer matches what the app registers (reports hash drift first)
npm run verify:bundle-loading       # ?webgl never fetches three.webgpu; ?no-wasm spawns no dice
node scripts/verify-renderer-factory.mjs
npm run verify:shader-parity        # Dice / god-ray / vignette graphs: WebGL vs WebGPU pixel diff (no WASM needed)
npm run verify:render-regression    # WebGL vs WebGPU screenshot compare (when baselines exist)
```

### CI notes

- **No GPU on the runners.** CI sets `DICE_CI_NO_WEBGPU=1`; harnesses that probe `?webgpu` (`verify:godrays`, `render-regression`) report that profile as skipped instead of hanging on it. Leave the variable unset locally, where a GPU exists, so the WebGPU path stays a hard requirement.
- **Boot budget.** `verify:boot-budget` (its own CI job, `boot-budget`, currently `BOOT_BUDGET_REPORT_ONLY=1` until calibrated on the runner: a 2 s task is not reachable on SwiftShader yet, see ARCHITECTURE.md; the script itself fails by default) loads `/` cold, then re-navigates the same page warm, and fails if any main-thread task passes `BOOT_TASK_BUDGET_MS` before `ready` or `load` takes longer than `BOOT_LOAD_BUDGET_MS`. A failure uploads `boot-budget/` (`report.json` plus `trace-cold.json` / `trace-warm.json`; open the traces in `chrome://tracing` or ui.perfetto.dev — the app's `boot:*` measures are on the `blink.user_timing` track beside the tasks). To measure a baseline without failing, run it with `BOOT_BUDGET_REPORT_ONLY=1`; to compare against another build, `BOOT_BUDGET_OUT_DIR=<dir with a vite build>`. Do not raise the budget to make it pass — find the span in the trace that blocks. The warm visit first calls `leaveAndWaitForGpuQuiet` ([`tests/helpers/browser.js`](tests/helpers/browser.js)), which leaves for `about:blank` and waits until a fresh WebGL context is created promptly; on a software rasterizer the GPU process spends 100–300 s tearing the previous document's context down and the next document's first GPU call (even the navigation commit) queues behind it. The wait is reported on its own line and not counted against the budget — it is Chromium's cleanup, not boot work (see ARCHITECTURE.md, Boot budget). Use the helper in any test that re-navigates a WebGL page; do not hand-roll an `about:blank` hop.
- **Screenshots.** Never `page.screenshot()` a live scene — the rAF loop keeps the compositor busy and the call burns its timeout. Use `capturePng()` from [`tests/helpers/browser.js`](tests/helpers/browser.js), which stops the loop, renders one frame, and grabs the surface over CDP.
- **Refreshing render baselines.** `tests/baselines/*.png` are compared at a 4% pixel-diff tolerance by `scripts/compare-render-baseline.mjs`. When a scene change legitimately moves them, regenerate and commit:

    ```bash
    npm run build:wasm            # baselines must be captured with WASM physics present
    npm run baselines:update      # writes tests/baselines/render-regression-*.png
    git add tests/baselines
    ```

    Capture on a machine with the same SwiftShader path CI uses; a capture taken without `public/wasm/` present will not match the runner's.

- **Every job has a `timeout-minutes`.** GitHub's default is six hours. Keep new jobs at 15 minutes so a hang fails fast instead of burning the account's CI budget. Current exceptions: 20 for `test-solver` (the fuzz run plus a clang-tidy pass), and 30 for `build-wasm`, `render-regression`, and `wasm-toolchain` (the last links both wasm profiles twice for the CMake parity diff).

- `test:wasm-gameplay-loop`, `test:wasm-authoritative`, `test:share-roll-replay`, `test:roll-timeout`, `test:no-worker-throttled`, `test:partial-throw`, `test:roll-theatre`, `test:game-farkle` and `check:world-fixture` run in CI (`verify-tests` matrix); `verify:worker-replay`, `verify:tower-drop-replay`, `verify:headless-parity` and `test:tavern-world` run in the `verify` matrix.
- **Unit tests in two vitest projects.** `build-js` runs only the `app` project (`tests/unit/`, happy-dom, no WASM). The `unit-wasm` job (needs `build-wasm`) runs the `dice-core` project (`packages/dice-core/test/`, node env) with the artifacts: under `$CI` a missing artifact is a failing test ([`wasmGate.ts`](packages/dice-core/test/wasmGate.ts)), `test:core:coverage` rejects any skipped test, and the job imports `rollHeadless` from the built `dist/` in plain Node. Put a test that needs only `dice-core` under `packages/dice-core/test/`, and wrap anything that needs the compiled engine in `describeWasm` — never `it.skipIf(!hasWasm)`. All of them need the `wasm-artifacts` build (`npm run build:wasm`) to exercise the WASM-authoritative path rather than skipping.
- **Settle waits.** Use `waitForRollFinished()` (a roll's own `settled | timedOut`, via `__app.getRollState()`) or `waitForSettle()` from [`tests/helpers/browser.js`](tests/helpers/browser.js) — never a hand-rolled `waitForFunction(areDiceSettled)`. `ready` fires before a share-URL replay spawns its dice, so `areDiceSettled()` alone can pass on an empty table, and both helpers append the engine's sleep diagnostics to a timeout.

**Automation hooks** (require `?test`, `?debug`, or `?debug-perf`):

- `window.__app` — stable API (`ready`, `scene`, `camera`, `renderer`, `interactables`, `replayRoll`, …). All Playwright scripts use this exclusively.
- `window.__app.tabletopProps` — async `list()` (factory, grabbable, dynamic, action, position), `hovered()`, `screenPoint(factory)` (NDC to aim a Playwright mouse at), `probe(x, y)` (hover at an NDC point, returns the cursor).
- `window.__app.getRollState()` — `{ phase: idle | rolling | settled | timedOut, startedCount, settledCount, lastTimeoutReason, lastResults }`.
- `window.__app.seekRoll(tick)` / `window.__app.theatre` — roll theatre: re-simulate the last settled seeded roll to a fixed tick and read `{ tick, ids, transforms }` (null mid-roll or when the table changed); `play(rate)`, `live()`, `skip()`. Playback advances per rendered frame, so a software-rendered harness waits on ticks moving, not on wall time.
- `window.__app.physics.getSleepDiagnostics()` — engine vs spawned die counts plus one record per awake body ("why is it awake?"); `physics.forceNoSettle(bool)` forces the settle timeout; `physics.exportWorld()` / `physics.getDieLog()` (`?test` only) return the recorded collider world and recent die adds/removes; `physics.worldHash()` is the hash of that world (`hashWorld`, 16 hex digits) — equal across clients that rebuilt the same table. Share links carry it as `w=` and a `?room=` join compares it beside `solverBuildId` (mismatch → badge / `world_hash_mismatch`). See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Deterministic table).
- Smoke scripts use `?no-post` (and often `?webgl&fair-dice&test` in headless CI) to reduce GPU load.
- `?test` also **freezes candle and fireplace flicker** at a fixed sample, so a render-regression capture never races the flame. Without it the flicker still runs, but it is a pure function of elapsed time (`LightingSystems.js`), not `Math.random()` — two runs of the same scene light identically at the same timestamp.

## Deployment

Full recipe, host header snippets and token handling live in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). In short:

```bash
npm ci && npm run build && npm run gates   # needs an EMSDK (build:wasm); gates = bundle/deploy size, cycles, typecheck, lint, format
export DEPLOY_TOKEN=...                    # env only; deploy.py exits if unset
python deploy.py --target staging          # or: --target production --confirm-production
```

- `dist/build-info.json` (`{ version, commit, shortCommit, dirty, buildTime }`) is emitted by every build; the short SHA shows in the `?debug` HUD and `window.__app.buildInfo`. `deploy.py` prints it, uploads by content hash (never size alone), and reads it back from the live URL after upload.
- **Remote target:** `staging` is site `test` (`https://test.1ink.us/dice-roller/`); `production` needs `DEPLOY_PRODUCTION_SITE`.
- The host must send COOP/COEP (+ CORP); check with `npm run verify:production-isolation -- <url>`.

**`git.sh`** is a personal convenience wrapper (`git pull`, `git add .`, commit, push). It is not part of CI and should not be treated as project documentation.

## Security Considerations

- `deploy.py` may contain a deploy token or legacy credentials in local copies — prefer environment variables or a secrets manager for production use.
- No server-side user input processing (pure client-side application).
- Physics simulation runs locally only.

## Known Limitations

- **Dice result determination** is implemented in `src/dice.js` via `_computeFaceNormals` and `readDiceValue()`.
- **ColladaLoader migration is complete** — dice models now load as Draco-compressed `.glb` files from `public/images/dice/`.
- **WASM die-to-die contacts are now SAT-based polyhedral** (Phase 3). Bounding spheres remain as a fallback when hulls are not loaded.
- **No automated test coverage** beyond ad-hoc Playwright scripts in `tests/` and verify harnesses in `scripts/`.
- **GodRayShader** drives the scene-space moonlight beam mesh in `TavernWalls.js` (not the fullscreen composer); WebGPU uses `GodRayNodeMaterial.js`, built from the same `GodRayGraph.js`. Toggle with `?no-godrays`.
- **Roadmap** lives in [GitHub Issues](https://github.com/ford442/webgl-diceroller/issues); `plan.md` is a pointer only.

## Cursor Cloud specific instructions

Setup is just `npm install` (the startup update script). Run `npm run test:solver` for native C++ physics tests (no browser). Playwright smoke scripts target the preview server on `:4173` — see "Testing Instructions" above.

Running/verifying the app in this headless, software-rendered, WASM-absent environment has a few non-obvious gotchas:

- **The default route works without a GPU.** With no WebGPU adapter (or a software/fallback one) `RendererFactory` picks the classic `WebGLRenderer` itself, so `/` reaches `ready` on SwiftShader (`npm run test:default-route` checks this). `?webgl` still skips the WebGPU probe entirely. Never construct a device-less `WebGPURenderer`: that is the path that lands on Three's WebGL2 _TSL_ backend, which throws `Cannot read properties of undefined (reading 'buffers')` under SwiftShader and never finishes loading.
- **No WASM here means no dice, not a different engine.** Emscripten is not installed, so there are no `public/wasm/` artifacts; ammo.js was retired, so there is no rigid-body fallback any more either. `PhysicsBootstrap.showLoadFailure()` shows an error banner and the scene still finishes loading and becomes ready (`window.__app.ready === true` under `&test`) as a static tavern with zero dice. `?fair-dice` is unrelated to this now — it only disables the pipping COM-bias torque and has nothing to do with whether the scene loads. Building the WASM module (`npm run build:wasm`, needs Emscripten) is the only way to get real dice/physics in this environment.
- So a reliable local URL is e.g. `http://localhost:5173/?webgl&no-post&test&renderer-info` (dev) or the same on `:4173` (preview) — dice just won't be present without a WASM build. Trigger a roll programmatically with `window.__app.replayRoll(seed)` or via the top-right "Roll All" button / `R` key once WASM is built.
- **Multiplayer (optional):** run `npm run signal:dev` (Cloudflare Worker on `:8787`), then `VITE_SIGNALING_URL=http://127.0.0.1:8787 npm run dev`. See [`docs/MULTIPLAYER.md`](docs/MULTIPLAYER.md). Guests need WASM for deterministic replay.
- **Browser WebGL needs software flags.** Launch Chrome/Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`; rendering is slow but functional. At the default viewport a frame can take seconds; harnesses that need many frames use a small viewport (e.g. 320×240) and wait on counters, not wall time. If Playwright reports its own browser missing, point `PW_CHROMIUM_PATH` at the preinstalled one (`/opt/pw-browsers/chromium`).
- **`npm run build` needs a toolchain**: it runs `build:wasm` first, and `src/wasm/build.sh` makes `em++` the version pinned in `src/wasm/EMSDK_VERSION`, installing it into the git-ignored `<repo>/.emsdk` (git + python3 + network, ~1.5 min first time; your own emsdk is never touched). Where that cannot download it fails with instructions (`EMSDK_AUTO_INSTALL=0` forces that; `EMSDK_ALLOW_MISMATCH=1` builds with another toolchain on purpose). To build only the frontend bundle, run `npm run build:js:allow-missing-wasm` (plain `npm run build:js` now fails fast if `public/wasm/` is missing, which is exactly this environment) — that's what `npm run preview` then serves, with no dice.
- **Dev server + low-resource browsers:** Vite dev serves 160+ unbundled ES modules, which can trip `net::ERR_INSUFFICIENT_RESOURCES` in a resource-constrained browser. Playwright's chromium and the bundled preview server (fewer requests) both load fine.
