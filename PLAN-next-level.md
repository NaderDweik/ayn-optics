# Ayn Optics — next-level plan (agreed 2026-12-20)

Core idea: "See it through Ayn" — the lens you pick is how you see the whole site.

## Order of work
1. He copies you: opt-in webcam (MediaPipe, already in tryon.ts) drives hero yaw/pitch/blink/smile live.
2. Lens on the world: live phone/webcam feed graded through Ember/Ice/Amber (colour, glare cut, contrast); Amman photo set as fallback.
3. Amman's real time + weather: sun position now (suncalc), weather from Open-Meteo (free, no key) sets the ride mood; "Today in Amman: 34°, dusty. Wear Amber."
4. Dive into the lens: scroll from the road into the lens — hard coat, anti-glare layers, polarising film blocking glare, into the eye.
5. Site-wide lens grading + lens cursor (glare cut under the cursor).
6. Real glasses: bevelled acetate with core wire, procedural tortoiseshell, brushed metal, 5-barrel hinges, nose pads, lens thickness; frame shadow + lens-tinted light on the face; mirror lenses reflect the user's webcam.
7. Path tracing (three-gpu-pathtracer, MIT): configurator becomes photoreal when idle; offline renders + 36-frame spins for shop cards.
8. Ride: Wadi Rum from real terrain (Copernicus DEM) with sandstone shader; road curves, bike lean, gloved hands; pmndrs postprocessing (bloom, lens-tinted flare, motion blur, heat shimmer, grain); physics-based polarised glare demo; real cockpit model (licence-checked).
9. Hero: breathing, shoulders follow head, wider pose range, reacts to scroll/lens, lit by the ride's sun.
10. Try-on: head occluder hides temples behind ears, webcam as reflection map, PD measurement (iris ≈ 11.7 mm), two frames side by side.
11. Extra: Watch your frame being made (CNC, polish, Arabic name engraving), shareable campaign poster, real Wadi Rum night sky, Dead Sea + Amman (OpenStreetMap) rides, Rainbow Street map, sound.
12. Art direction: Arabic/Latin type pairing, editorial grid, one continuous camera story, lens-wipe transitions.
13. Engineering: lazy sections, KTX2 + meshopt, adaptive resolution, 60 fps mid phones, WCAG AA, reduced motion, RTL, SEO, Lighthouse 90+.

## Needs the user (skip, report)
Money for 8 bought frame models (optional), real store details, brand fonts, bike footage / store scan video.

## Tonight (3-hour run, started 2026-12-20)
Theme: the site knows **you** and **Amman, right now**.
- T1 He copies you — stage.puppet hook (done) + src/mirror.ts (webcam -> his head, eyes, blinks, smile, brows).
- T2 Amman now — src/amman.ts: real sun position + Open-Meteo weather/UV/dust -> "lens of the day" chip, ride night/day.
- T3 See it through Ayn — src/lensgrade.ts: whole page graded by the chosen lens + lens cursor (glare cut under it).
- T4 Lens on the world — src/lensview.ts: back camera (or Amman photo) seen live through each lens, drag split before/after.
- T5 Ride camera: bloom, lens-tinted flare, speed blur, curves + lean (after T1–T4 land; stage.ts/ride.ts).
- T6 Lens dive (if time).
Each: new module, wired by lead, verified by screenshot + tsc + build.
- T0 (TOP PRIORITY, user request): replace the procedural glasses with REAL glasses — models of real frames people buy and wear
  (real proportions e.g. 58-14-140 aviator, real hinges, nose pads, acetate/titanium, real lens curvature).
  Step 1: find free, licence-clean (CC0/CC-BY, no brand logos/trademarks), photoreal glTF models downloadable without an account.
  Step 2: if not enough, model accurate replicas of real frame archetypes from real measurements (no trademarks).
  Step 3: load them in glasses.ts, keep finish/tint system via material overrides, refit on the hero + try-on.
  Needs the user (optional): budget for bought scanned models.
