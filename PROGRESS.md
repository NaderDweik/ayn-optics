# Hero character overhaul — progress (overnight run, 2026-12-20)

> RUN RULE (user, 2026-12-20): keep working until 10:00. When the task list is done, write the next list here and continue. Follow ~/.claude/commands/goat.md.

Rules: no commits / pushes. Heavy jobs under systemd-run memory caps (3G default, max 5G). Stop every server/browser started (the vite on :5173 is the user's own — reuse, don't kill).

## Design
- Head motion: LivePortrait (`../_vendor/LivePortrait`, py3.10 venv) re-poses the portrait on a 9 yaw x 7 pitch grid + smile + brow.
  RAFT flow (frame -> source) per pose, packed in `src/assets/head-flow.webp`; shader warps the ORIGINAL picture by the
  bilinear-interpolated flow (no frame blending = no doubling). Data in `src/three/grid.ts`. Tool: `tools/build-flow.py`.
- Eyes: `tools/build-eyes.py` paints irises out of `src/assets/hero-man.webp` (alpha 0 = eye opening), cuts a full iris
  (`src/assets/iris.png`), data `src/three/eyes.ts`. Original kept as `assets-src/hero-man-base.webp`.
- Shader (stage.ts): flow warp -> smile -> sliding lids (blink) -> eye layers (white, iris under lids, fixed shine) -> yaw shading.
- Motion (stage.ts heroPortrait): saccades (jump+hold), head follows on spring, eyes counter-rotate, random blinks, noise drift.
- Glasses: rotation from MediaPipe fit on frames (GRID.fit), position tracked through the flow (GRID.track).

## Steps
- [x] Code written: build-eyes.py, build-flow.py, stage.ts rewrite (not yet type-checked)
- [x] LivePortrait install verified (venv + weights + CUDA)
- [x] Run build-eyes.py, review tools/.eyes-debug/compare.png (clean whites + mirrored iris, real radius measured)
- [x] Run build-flow.py (+ person mask per frame in atlas blue), then tools/measure-pose.py (glasses anchors measured on the displayed warp); LP_YAW=-1, LP_PITCH=+1
- [x] tsc + screenshots (left/right/up/down/blink/smile), fix issues
- [x] Interactivity: smile on CTA hover (stage.cheer), brow lift on frame change, glance/tilt/idle already existed
- [x] Glasses realism: real tinted glass (multiply tint pass + additive reflections, graded tint), Poly Haven CC0 studio HDRI reflections (src/assets/studio.hdr), mirror-coating glow
- [x] Reduced motion (head x0.3), faceReady waits for all 3 textures, flow atlas 2/3 res (1.09 MB), `npm run build` OK
- [ ] Final report

## Log
- build-eyes done; LivePortrait weights downloading (install agent running)
- eyes: Laplace fill for the white; alpha 6/255 + webp exact (lossy webp destroyed RGB under alpha 0)
- blink rewritten: lash line slides, lid skin stretches, nothing above crease moves
- user report: doubled hair when looking down/sideways -> per-frame person mask (atlas b) cuts uncovered background
- glasses: flow-tracking was biased; now measured with MediaPipe on the python-rebuilt warp + quadratic fit;
  perspective fix (glasses slid along camera ray since the face is a flat plane now)
- dev hook: window.__face = {yaw,pitch,gx,gy,blink,smile,brow,bare}; screenshot harness: scratchpad/shot.cjs
- OPEN: thin horizontal line across Sahra (aviator) lenses at eye level; pre-existing, only that model
- OPEN: glasses geometry still procedural (only 1 CC0 real model exists: Poly Haven round_spectacles in _vendor/models idea)

## Night run 2026-12-20 (/goat, PLAN-next-level.md "Tonight")
- [x] T1 He copies you: stage.puppet + src/mirror.ts; verified with a fake camera (own renders fed back): yaw 13 -> 13, pitch 8 -> 8 after gains (yaw x1.6, pitch x-3); slow posture re-centring (20 s).
- [x] T2 Amman now: src/amman.ts (NOAA sun + Open-Meteo weather/dust), live line replaces the hero eyebrow, "Wear it" sets the lens; Arabic uses catalogue lens names.
- [x] T3 See it through Ayn: src/lensgrade.ts lens cursor (glass look tuned) + page grade + wipe on lens change.
- [x] T4 Lens on the world: src/lensview.ts, button in ride beat 4; transmissions set to real lens bases (ember brown base etc.). Not GPU-tested with a real camera yet.
- [x] T5 (part) Ride camera pass in stage.ts: speed radial blur, edge fringing, sun flare ghosts + streak in lens colour, vignette, grain.
- [~] T0 Real glasses (in progress, big wins done): flat drawn eyewire for metal rims (was fat round tube), brushed anisotropy, aviator double bar soldered onto rims, acetate fronts milled as ONE piece incl. bridge (src/three/contour.ts union+fillet), 2 hinge pins per corner, lens roughness 0.05. FIXED the old 'line across Sahra lens' bug: root cause = pinch folded the lens outline (now proportional). Studio HDR horizon turned into a seamless cove (orig in assets-src/studio-orig.hdr).
  Only free licence-clean real model = Poly Haven round_spectacles (CC0, _vendor/models/glasses/round_spectacles_polyhaven). Others -> accurate replicas from real measurements.
- [ ] T5 rest: road curves + bike lean. T6 lens dive.
- Dev hook: window.__stage (DEV only). Harness: scratchpad shot.cjs supports mouse/scroll/js/wait; shotcam.cjs + probe.cjs use fake.y4m camera.

### Next list (after T0)
- [x] T5b Ride: road curves (view-space bend, all materials) + lean into curves + head yaw; verified on screenshots
- [x] T7 Acetate: real tortoiseshell texture (layered, grain-stretched), crystal = transmission (reads frosted over the flat portrait)
- [x] T8 (part) lens edge band (2 mm, tint-coloured) in product views
- [x] T9 Hero breathing (uBreath, ~4.6 s cycle, chest/shoulders 2.6 px, head rides 30%)
- [~] T6 Lens dive: src/lensdive.ts + <section id=inside> after ride; stage rests (mode off) while it covers; visual pass 2 in progress (too busy in pass 1)
- [x] T10 Perf: permanent lens grade moved from full-screen backdrop-filter to a CSS filter on #gl only (text untouched); wipe stays as short transition; initial tint applied silently
### List 3
- N1 Arabic/RTL QA of new features (mirror, Amman line, lens view, dive captions)
- N2 Mobile QA 390x844 (hero, lens cursor off, lens view)
- N3 Ride follows Amman's real sun/night (amman event -> ride sky/mood)
- N4 Accessibility: mirror/lens view focus + keyboard + aria
- N5 Lazy-load mirror/lensview/lensdive (dynamic import) to cut initial JS
- [x] N1 Arabic RTL QA ok (hero, Amman line, dive captions). N2 mobile hero ok. N4 lens view: arrow keys move split, Tab trapped, Esc closes.
- [-] N3 skipped by decision: ride copy is "Ride into the dusk"; real night would contradict the story. N5 skipped: new modules are small, three.js dominates.
### List 4
- [x] P1+P2 try-on: head occluder, webcam reflections (lenses mirror your face), PD readout (verified 66 mm on fake cam), poster share (src/poster.ts; poster not visually checked yet)
- [-] P3 path-traced configurator: dropped tonight — path tracer cannot render the custom sun/lens shaders (look would jump on convergence) and cannot be verified on swiftshader; needs a real-GPU session. Package uninstalled.
- P4 Wadi Rum night sky (real stars) in the lens dive end / ride sky? -> evaluate
- [x] P5 glasses shadow + tinted lens light on his face: shadowRT (wear group as black frame / tinted lenses, 1/3 res) sampled in portrait shader, offset down, 5x5 soft
### List 5
- Q1 Poster visual check (call makePoster from a dev hook, view the JPEG)
- Q2 Mirror-mode + try-on: camera permission UX copy check EN/AR
- Q3 Lighthouse-style checks: build size, console errors across scroll, no RAF leaks when sections off
- Q4 Final pass: taste test of every section top to bottom (desktop + mobile)
- [x] Q1 poster: full-bleed campaign photo, Arabic wordmark mirrored (checked EN+AR renders). Q3 full scroll: no console errors. Q4 tour: all sections render (craft counters trigger at p>0.3, not a bug).
### List 6
- [x] W1 Wadi Rum leg DONE after builder iterated with real renders (walls flank road, warm side key, varnish streaks, soft round dust; T_HS .12, T_VS .3, T_XSQ .3). Earlier: DEM in, desert transition works (city sinks, sand road, warm haze), ride.desert = smoothstep(ride, .44, .6). Pass 2 (Sonnet): closer massifs, remove flat slab edge, warm-lit cliffs.
- [x] W2 "Made for you" milling moment on Add to bag (stage.mill(); clip-plane cut, raw blank, sparks, polish, caption "Milled for you · N g"). Verified mid-cut render.
- W1 note: 2 blind passes failed (rocks floating, massifs tiny) -> root cause: builder never saw renders; now iterating with the screenshot harness itself.
- [x] Reduced motion: ride curves/rise/lean off (CALM in ride.ts)
- [x] Rum shield: near-cylindrical (vertical bulge .05 -> .012), reflections now streaks
- Lesson: builders of visual work get the screenshot harness from the start (blind passes waste rounds).

## List 7 (07:05)
- [x] M1 Mobile pass on tonight's sections (desert ride, lens dive, Amman line, mill caption) at 390x844
- [x] M2 (2 dive lines made natural) Arabic pass on new UI strings (mill caption, lens view, dive beats)
- [x] M3 Terrain decode+build deferred to idle after 6 s (was during intro)

## List 8 (07:00)
- [x] F1 First 10 s checked: loader -> glasses fly onto face -> hero; Amman line now uses exact solar altitude for night (forecast is_day lags a slot). Note: Jordan is UTC+3 all year, Dec sunrise ~07:28, so "tonight" at 07:00 is correct.
- [x] F2 build ok, full scroll no console errors
- [ ] F3 Final report notes in PROGRESS.md

## List 9 (07:15)
- [x] R1 Real scanned glasses: 9th model "Balad" (Poly Haven Round Spectacles, CC0, credited in footer), temples split for fold, real normal/ORM maps, colour from finish (scan albedo was muddy brass). Verified hero + configurator.
- [!] OPEN: try-on stuck at "Loading the face tracker" in the headless test browser at 09:50 (worked earlier tonight; network was down for one run after the laptop slept). Not yet known if a real regression or swiftshader/CDN slowness. First thing to check next session in a real browser.

## Night run ended 09:50
Items for the user: paid scanned models (only CC0 eyewear on Poly Haven is used as Balad), real store details, brand fonts, real footage/scan of the face, native Arabic review of new copy, real-GPU session (path tracer idea), check try-on in a real browser.
