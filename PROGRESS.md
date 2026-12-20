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

# Performance pass (2026-12-20, /goat) — goal: smoother + faster, keep every animation
Method: prod build (vite preview :4173), headless Chrome on the Intel iGPU (ANGLE gl-egl), wheel-scroll the whole page;
harness `scratchpad/perf.cjs` (fps, p95/p99, janky>25ms, long tasks, per-screen bins, CPU profile with PROF=1).
A/B: original commit built in a git worktree (`scratchpad/base`, :4174), `scratchpad/ab.sh` interleaves runs (desktop is noisy).
Baseline prod: 46 fps, p95 50, p99 83, 201 janky, 8.9 s long tasks.

Done (type-checked + built):
- [x] stage.snapshot: persistent rig (glasses cached per model, reused RTs/quad -> no shader recompiles), GPU flip +
      un-premultiply, async PBO read-back, WebP encode in a worker (`src/three/shot-worker.ts`). API is now async.
- [x] checkShaderErrors only in DEV (3 renderers); stage.warm() compileAsync studio+ride after boot; lensdive compileAsync on idle
- [x] Look gallery: drop-shadow baked into the 1280x760 shots (worker), will-change on moving layers -> 0 janky there
- [x] Bars animate scaleX not width (RTL origin), kmh/cursor text + #dive style written only on change, cursor loop sleeps
- [x] Stage canvas antialias off (composer output = one quad, MSAA resolve was waste), bloom mip chain from 1/4 res
- [x] Background shots wait for a quiet moment (not scrolling)
After step 1 alone: 54 fps, p99 33, long tasks 0.95 s.
- [x] lensdive adaptive pixel ratio (fill-bound full-screen layers), starts only when on screen
- [x] lens-grade CSS filter on #gl moved into a stage ShaderPass (spec matrices, clamped per step, CSS ease 0.6s)
- [x] lens cursor loop sleeps; .dot-live pulse = scaled ring, sound bars scaleY (no repaint/layout per frame)
- [x] scroll handler: cached section boxes + lenis.scroll (no getBoundingClientRect per frame)
- [x] Sonnet review fixes: shot env refresh after HDR, quiet() no stale velocity, baked shadow blur 140 (CSS blur = sigma)
- [x] Fixed old bugs: Balad card thumbnail was blank (shot before glTF loaded -> Glasses.ready); semi-transparent
      frames in shots were darkened (double premultiply in the old blit)
Result, interleaved A/B on a busy desktop (Intel iGPU): fps 20-24 -> 34.5, p95 167-250 -> 67 ms, long tasks 27-36 s -> 1.8 s.
Visual check (Sonnet, 7 screens): no regressions. Load/ready time unchanged.
Next ideas (not done): lazy-load lensdive/tryon/mirror chunks (917 KB JS), defer Wadi Rum DEM decode, preload hero textures.

# Hero close-up + four frames (2026-12-20, user request with reference screenshot)
- [x] Portrait framed closer on wide screens: HERO_CLOSE 1.38, eyes at +11% / +5% of the view (stage.ts consts)
- [x] Rail: four picks (sahra, rum, jerash, dana) as 136x92 tiles + "All sunglasses →" (#shop, AR i18n), centred
      under his face (left: 50% + 8vw); finish swatches moved to a column in the corner
- [x] Picking a frame: stage.tryLook -> head down 18.5 deg (grid max 20) and turned towards the tile (±18 deg,
      38 deg per NDC); his idle rail glances use the same deep look
- [x] Composer MSAA x4 (rims crawled in the close-up; canvas never had geometry), off during the ride and on light
      devices, and dropped for good (before resolution) when frames are slow after the first 8 s
Verified on screenshots (dev :5173): close-up framing, Sahra -> turns left/down, Dana -> right/down, clean rims.

## Hero: whole-head motion on the frames (2026-12-20)
- Hovering a tile (mouse) turns his whole head to it and down; leaving the rail he looks back. Click keeps the look while hovered.
- Head-turn gain to the tiles 38 -> 72 (tiles sit close together, so the old gain gave only about 9 deg); clamp +/-20 (full pose grid).
- New neck lean in the portrait shader (uLean roll/shift, pivot under the collar): the head and neck tilt towards the turn (about 4 deg) and shift, and the head drops when looking down. It runs on a slower spring than the head, so the body trails the head. Worn glasses get the same map, so they stay on.
- Mouse follow: the head takes 75% of the gaze (was 50%), up to +/-19 deg.
- Checked: screenshots of rest, Sahra hover and Dana hover; no stretching at the neck; tsc and build pass.

## Test hero: real 3D head (?hero=walter) (2026-12-20)
- src/three/walter.ts: loads public/models/walter/walter.glb (the user's download, simplified to 450k tris, 6.7 MB, meshopt + webp). His own glasses are measured, then removed; our frames are fitted to that box.
- The neck bends in the vertex shader around a pivot below the collar (shoulders stay still); the frames ride on the same matrix. Driven by the existing head spring (pointer, hover/tryLook, idle routine).
- Frames: frame-a.glb (Madaba), frame-b.glb (Aqaba, Oakley Meta: logo hidden), frame-c.glb (Ajloun). The names are placeholders. Rail thumbnails come from the shot rig (shoot() now takes an Object3D).
- Gotcha: meshopt-quantised attributes are normalised ints; convert them to float before applyMatrix4, or they clamp to [-1, 1].
- Left: the CC-BY credit lines (Walter: Roberto Domínguez; the glasses: check their Sketchfab pages); no blinking or eye movement (single mesh); the default hero is unchanged.
- Neck rig v2: two joints (head nod at the top of the spine about 70%, neck base about 30% plus the lean); the shoulders never move. The chest and the cut shoulders darken into shadow (no hard bust edge).

## Original 3D head (?hero=3d) (2026-12-20)
- The user asked to stop using the Walter model for eyes and neck (a studio-owned character); we switched to the Lee Perry-Smith head scan (Infinite Realities, CC BY 3.0: credit required), in public/models/head/.
- src/three/head3d.ts: a settings block per head (HEADS). Eye corners, iris and chin come from MediaPipe face landmarks on an orthographic front render, measured once and hard-coded (no tracker download for visitors).
- Eyes: the scan's closed lids are cut open as an almond between the MediaPipe corners, with a lash-line darkening. Eyeballs (procedural iris) follow the gaze, a shade shell darkens their top, and the upper-lid shells blink and ride down with a downward look.
- Neck: the head joint's boundary slants (low under the chin, high at the skull base) so the jaw stays rigid; the neck base takes about 36%; the shoulders stay still; the chest fades into shadow.
- Frames moved to public/models/frames/. ?hero=walter still loads the earlier test, left as is.

## Walter: eyes on landmarks + spring neck (?hero=walter)
- Eyes placed from MediaPipe landmarks (EYES_AT in walter.ts), almond cut; left eye (viewer's) made smaller and nudged right on request; resting upper lid lowered (-0.5).
- Neck: head joint and neck base each run their own spring (head fast with slight overshoot, neck late and heavy), breathing + faint sway at rest, chin pokes forward on look-down, slanted head boundary so the jaw no longer squashes.
- Shoulders: modelled in Blender (via Blender MCP) as a lofted torso under his collar, shirt colour sampled from the scan; exported in the glasses' frame to public/models/walter/shoulders.glb and placed from walter.glb's own lens centres. Chest fade moved down to -2.3..-1.7.

## 2026-12-20 late — Walter head rebuilt clean (Blender: walter-shoulders.blend)
- Baked HeadOne dropped. `HeadClean` = fresh import of source/Mr Whit.glb; Color/ORM/Normal images and UVMap untouched.
- Geometry only: merge by distance, collar shell + specks deleted, normals recalculated, flared bottom rim trimmed (neck_waist.py).
- Scan has NO photo data (pure black) on his right temple/jaw/ear and the whole back of the skull. Material fix (head_fix.py, side_gain.py):
  SideGain colour attribute brightens his darker right cheek; 2nd UV map `UVMirror` reads his left side where the right is black;
  back of skull = tiling skin tile in his scalp tone. Masks in colour attribute `FixMask`.
- Neck = separate `NeckSkin` mesh (neck_geo.py + neck_ring.py), top ring tucked inside the head rim, tilted 17°, tapers wider at the base;
  tiling albedo + pore normal map (NeckSkin_albedo/normal), tone matched to the scalp.
- Shirt: back notch fixed (hole shallower at the back), front V restored.
- Black triangles were the preview cameras' "up" markers (now hidden in the viewport).
- Renders: ~/Downloads/walter-white-breaking-bad/head-clean-5views.png
- Open: faint join line neck/head (right side + back), small jagged edge at the back of the collar, GLB export (needs a final
  bake of the material fixes into NEW images for glTF), site wiring.
- 23:xx fix pass (checked in Material Preview via mp.py capture): face brightening replaced by mirrored left side wherever gain>2
  (mirror_boost.py, no centre seam); back of skull + neck = real scalp patch from the scan (scalp_tile.py, ScalpTile.png);
  head rim smoothed (rim_clean.py), neck follows the skull curve (neck_ring.py Hermite), join faded (join_blend.py);
  chest V cut removed (collar opening only). Views: ~/Downloads/walter-white-breaking-bad/head-fixed-6views.png
- Still visible: jagged stubble edge on his right jaw/side, small hole under the collar at the back, pale neck tab at the front.
- User decision: face = ORIGINAL scan texture, untouched (no gain, no mirror; FixMask R=0, SideGain bypassed).
  Fill (real scalp tile) only behind the ears. LensFrame empty axes shrunk (its axis line looked like a seam).
- 2026-12-20: user asked again to fix the black right side -> restored the blend fix (restore_right.py: gain on own skin + mirror only
  where the scan has no photo, never the face centre). Jaw edge smoothed (edge_smooth.py), neck reaches under the whole edge.
  Open: small notch under the right chin (beard_neck.py written, not run); back collar gap.
- 2026-12-20: smooth neck follow (?hero=walter): head target now from the continuous pointer angle (not the eye-saccade
  targets), head spring K 11 critically damped; walter.ts joints: head 0.55 / neck 0.45 of the yaw, springs 60/0.88 + 24/0.98.
  Checked headless: turns left/right, looks up, nods down. Not committed.
- 2026-12-20: nose only (nose_fix.py): his right half of the nose mirrored from the left (FixMask R), soft at the centre line; old R in nose_old_R.npy.

## 2026-12-21 — Walter bust is the default hero
- Blender: web_bake.py bakes HeadClean's Material Preview colour (all fixes) into NEW image HeadBaked (4096, cache/prev/HeadBaked.png);
  web_export.py makes HeadWeb (decimated 0.2 -> 262k tris, baked colour + original ORM/normal) and exports HeadWeb, NeckSkin,
  shirt (Torso/Collar/Placket/Buttons) and his glasses in the old walter.glb space (lenses on +X, face +Z, same scale).
  Re-export: in Blender run web_export.py with REUSE=True; then scratchpad opt.mjs (webp q86, face 4096, rest 2048, meshopt).
- public/models/walter/walter2.glb (5.9 MB). walter.ts: loads walter2.glb, no shoulders.glb; head/neck/collar opaque, chest fades
  (BUST desktop, BUST_TALL phones via setTall); neck toned to the cheeks + jaw shadow (NECK_SHADE).
- stage.ts: Walter is the default hero (?hero=portrait for the old portrait, ?hero=3d for the other head).
- Checked headless (desktop 1440x900 rest + turns; phone 390x844). Not committed.
- Unused now (not deleted): public/models/walter/walter.glb, shoulders.glb, bust.glb.

## 2026-12-21 — MESA rebrand (desert / lab-noir theme) — PLAN
Goal: the whole site becomes one original desert lab-noir world. Original names and copy only: no show names, quotes, logos, characters;
no drug references; no Jordan/Amman. The user's own models (Walter bust, RV, drum, bucket) are the hero props.
Brand: MESA (wordmark "MESA", descriptor "Desert optics"). Currency USD ($240). Bilingual EN/AR kept (AR: ميسا).
Palette: bg #0c0b09 asphalt · ink #efe6d2 bleached sand · accent #f2c230 hazard yellow (dark text on it) · rust #c4622d · lab #36b39a (tiny dots only).
Tone: dry, terse, precise like a lab notebook; heat, glare, night roads, measurements.
Names (ids unchanged): sahra Arroyo · wadi Caliche · qamar Isotope · petra Gypsum · rum Playa · aqaba Catalyst · jerash Reagent · dana Halide · balad Beaker.
Modelled frames (hero rail, WALTER_FRAMES): frame-a Mirage · frame-b Sidewinder · frame-c Nightshift (user will add more).
Tints: ember Flare mirror · ice Cold-flame mirror · smoke Graphite G-15 · amber Dusk amber · clear Lab clear.
Finishes: titanium Raw titanium · gold Burnt brass · onyx Carbon black · gunmetal Gunmetal · tortoise Mesquite tortoise · crystal Lab glass.
Place widget: HIGH DESERT clock/weather (Mojave 35.0,-116.0, America/Los_Angeles). Checkout regions: AZ, NV, NM, UT, CA, TX.
Packages:
- [x] A props compressed -> public/models/props/{rv 972k, drum 79k, bucket 130k}.glb (webp + meshopt)
- [ ] B+C (Sonnet) copy/names/currency/place/logo/palette across index.html, i18n.ts, data.ts, amman.ts, bag.ts, main.ts, poster.ts, style.css, README, WALTER_FRAMES names
- [ ] D (Sonnet) new section "After hours": src/three/camp.ts + src/camp.css, separate lazy canvas: RV, drum, bucket, frame on the drum, night desert
- [ ] E (Opus) hero sun/backdrop + tint hues in stage.ts to the new palette
- [ ] F (Opus) wire camp, build, screenshots desktop + phone, final pass

## 2026-12-21 — MESA v2: new flow under the hero (user: "change the whole flow", products = the GLB frames)
Order: hero (Walter + rail) -> #specimens (the 6 GLB frames: shop) -> #ride "Night run" (RV on the desert road, no city/motorbike)
-> #lab "Solvent test" (drum: a frame goes in and comes out intact, live readouts) -> #camp "After hours" -> #visit "The workshop" -> footer.
Old sections (#inside, #craft, #look, #configure, old #shop, live try-on button) are COMMENTED OUT, not deleted (user's rule).
Single product source: src/products.ts (PRODUCTS, productById, usd). WALTER_FRAMES derives from it.
Contracts: initSpecimens(after, { bag, onTry(id) }) in src/specimens.ts; initLabTest(after, { getFrameId() }) in src/three/labtest.ts;
initCamp(after) in src/three/camp.ts. Original copy only; no franchise names/quotes/logos; no drug references.
