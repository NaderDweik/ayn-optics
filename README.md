# AYN · Eyewear from Amman

An interactive 3D shop for a (fictional) sunglasses studio in Amman. Everything you see is built in code with three.js. There are no photos and no downloaded 3D models.

- **Hero:** a floating product in front of a red sun. Pick a model from the rail to switch it.
- **Scroll to ride:** the camera dives into the lens and you ride through a dusk city *wearing* the frame. You can switch the lens tint live.
- **Craft:** the frame comes apart as you scroll, with labels that follow each part.
- **Make yours:** drag to rotate. Choose the model, frame finish and lens. Laser engraving is shown on the temple in close-up. Fold and X-ray views.
- **Shop:** product shots made by the 3D engine on load, filters, quick add.
- **Collection lookbook:** a pinned sideways scroll through five large renders, each in front of its own lens-coloured glow.
- **Works offline and installs as an app:** a service worker keeps one cache per deploy. The page also includes Product and Store structured data.
- **Live try-on:** your webcam and MediaPipe face landmarks put the 3D frame on your face. A hidden head shape hides the temples when you turn, it suggests a frame from your face shape, and you can save a photo. Video never leaves the device.
- **Glare comparison:** a wipe during the ride shows the world without a lens next to the polarised view.
- **Hold to boost:** hold click or Shift during the ride for speed, field of view and engine climb. Each lens also changes the weather (dust haze for amber, sea mist for ice).
- **Sound:** an engine note and wind that follow your scroll speed, plus a studio drone, all made in Web Audio. Off by default.
- **Share design:** a link that opens the exact frame, finish, lens and engraving.
- **Shop turntables:** move across a card to spin the frame (frames are pre-rendered when the browser is idle).
- **Bag:** kept on your device, with a free-delivery meter, cash-on-delivery checkout and an order confirmation.
- **Eye test booking** at the Rainbow Street studio.
- **English and Arabic** (full right-to-left layout).

## Run

```bash
npm install
npm run dev
```

`npm run build` type-checks and builds to `dist/`. Every push to `main` deploys to GitHub Pages (`.github/workflows/deploy.yml`).
