# AYN · Eyewear from Amman

An interactive 3D shop for a (fictional) sunglasses studio in Amman. Everything you see is built in code with three.js. There are no photos and no downloaded 3D models.

- **Hero:** a floating product in front of a red sun. Pick a model from the rail to switch it.
- **Scroll to ride:** the camera dives into the lens and you ride through a dusk city *wearing* the frame. You can switch the lens tint live.
- **Craft:** the frame comes apart as you scroll, with labels that follow each part.
- **Make yours:** drag to rotate. Choose the model, frame finish and lens. Laser engraving is shown on the temple in close-up. Fold and X-ray views.
- **Shop:** product shots made by the 3D engine on load, filters, quick add.
- **Bag:** kept on your device, with a free-delivery meter and cash-on-delivery checkout.
- **Eye test booking** at the Rainbow Street studio.
- **English and Arabic** (full right-to-left layout).

## Run

```bash
npm install
npm run dev
```

`npm run build` type-checks and builds to `dist/`. Every push to `main` deploys to GitHub Pages (`.github/workflows/deploy.yml`).
