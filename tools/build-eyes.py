# Layered eyes for the hero portrait (so the iris can move without dragging lids and lashes with it):
#  1. the painted irises are removed from the picture and the eyeball area is marked with alpha 0
#     (the rest of him keeps the person mask: ~0.5 = him, 1 = backdrop)
#  2. one clean, complete iris is cut out (the part under the lid is filled from the visible part, the shine removed)
#  3. eye geometry + shine position go to src/three/eyes.ts
# Input: assets-src/hero-man-base.webp (the portrait with the person mask; kept untouched)
# Run:   ../_vendor/LivePortrait/.venv/bin/python tools/build-eyes.py   (from ayn-optics/)
import json, pathlib
import numpy as np, cv2
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
base = ROOT / 'assets-src/hero-man-base.webp'
if not base.exists():
    base.write_bytes((ROOT / 'src/assets/hero-man.webp').read_bytes())
img = np.array(Image.open(base).convert('RGBA'))
H, W = img.shape[:2]
P = np.array(json.load(open(ROOT / 'tools/face-all.json')))[:, :2] * [W, H]
DBG = ROOT / 'tools/.eyes-debug'
DBG.mkdir(exist_ok=True)

EYES = [  # image left eye first (his right), same order as FACE landmarks 468 / 473
    dict(contour=[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], iris=468, ring=[469, 470, 471, 472]),
    dict(contour=[362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382], iris=473, ring=[474, 475, 476, 477]),
]
GROW = 1.12  # the landmark contour sits a little inside the painted lid line
SS = 4  # supersampling for smooth mask edges

out = img.copy()
rgb = img[:, :, :3].copy()
data = []
IRIS_PX = 96
irises = []
for e in EYES:
    poly = P[e['contour']]
    c = poly.mean(0)
    poly = c + (poly - c) * [GROW, GROW * 1.1]
    m = np.zeros((H * SS, W * SS), np.uint8)
    cv2.fillPoly(m, [np.round(poly * SS).astype(np.int32)], 255, cv2.LINE_AA)
    mask = cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    ic = P[e['iris']]
    ir = float(np.mean(np.linalg.norm(P[e['ring']] - ic, axis=1)))
    # MediaPipe's iris radius runs small on this painting: find the real edge (dark iris -> white) left and right
    lum0 = rgb.astype(np.float32).mean(2)
    prof = [(lum0[int(round(ic[1])) - 1:int(round(ic[1])) + 2, int(round(ic[0] - r))].mean() + lum0[int(round(ic[1])) - 1:int(round(ic[1])) + 2, int(round(ic[0] + r))].mean()) / 2 for r in range(4, int(ir * 2))]
    mid = (min(prof) + max(prof)) / 2
    ir = float(next(i + 4 for i, v in enumerate(prof) if i + 4 > ir * 0.7 and v > mid)) + 0.5
    yy, xx = np.mgrid[0:H, 0:W]
    d = np.hypot(xx - ic[0], yy - ic[1])
    lum = rgb.astype(np.float32).mean(2)
    # the shine: the brightest blob inside the iris
    inIris = (d < ir * 0.9) & (mask > 0.5)
    hl = inIris & (lum > max(150, np.percentile(lum[inIris], 97)))
    hl = cv2.dilate(hl.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    hy, hx = np.nonzero(hl)
    hlc = [float(hx.mean()), float(hy.mean())] if len(hx) else [ic[0] + ir * 0.35, ic[1] - ir * 0.35]
    hlr = float(max(1.5, np.sqrt(hl.sum() / np.pi)))
    hlcol = rgb[hl].astype(np.float32).max(0).tolist() if len(hx) else [255, 255, 255]
    # 2. the iris: polar resample, hidden (under the lid) or shine pixels are taken from the mirror angle, then the ring median
    vis = (cv2.erode((mask > 0.6).astype(np.uint8), np.ones((3, 3), np.uint8)) > 0) & ~hl
    R = IRIS_PX // 2
    v, u = (np.mgrid[0:IRIS_PX, 0:IRIS_PX] + 0.5 - R) / R
    rho = np.hypot(u, v)
    sx = (ic[0] + u * ir).astype(np.float32)
    sy = (ic[1] + v * ir).astype(np.float32)
    def samp(a, x, y, interp=cv2.INTER_LINEAR):
        return cv2.remap(a, x, y, interp, borderMode=cv2.BORDER_REPLICATE)
    # the lower half is lit and fully painted; mirror it upwards (the top is shadowed and hidden by the lid)
    my = (ic[1] + np.abs(v) * ir).astype(np.float32)
    col = samp(rgb.astype(np.float32), sx, my)
    ok = (samp(vis.astype(np.uint8), sx, my, cv2.INTER_NEAREST) > 0) & (np.abs(v) < 0.7)  # the lid edge sits beyond
    # ring colours (median per radius over the visible lower half) fill whatever is still missing, e.g. the shine
    rb = np.clip((rho * 16).astype(int), 0, 15)
    fill = col.copy()
    for k in range(16):
        good = (rb == k) & ok
        med = np.median(col[good], 0) if good.any() else np.median(col[ok], 0)
        fill[(rb == k) & ~ok] = med
    fill = np.where(ok[..., None], fill, cv2.GaussianBlur(fill, (0, 0), 2.0))
    alpha = np.clip((1 - rho) / 0.08, 0, 1)
    irises.append(np.dstack([fill, alpha * 255]).clip(0, 255).astype(np.uint8))
    # 1. paint the iris out of the eyeball: inpaint from the white of the eye and the lid edges
    hole = ((d < ir + 2.0) & (mask > 0.02)) | (hl & (mask > 0.02))
    hole = cv2.dilate(hole.astype(np.uint8), np.ones((3, 3), np.uint8))
    # the white behind the iris: a smooth membrane (Laplace) fill from the eye white around it; only pixels inside
    # the opening count as neighbours, so lashes and lids never bleed in, and there are no edges or boxes
    ys_h, xs_h = np.nonzero(hole)
    y0b, y1b, x0b, x1b = ys_h.min() - 2, ys_h.max() + 3, xs_h.min() - 2, xs_h.max() + 3
    sol = rgb[y0b:y1b, x0b:x1b].astype(np.float32)
    hb = hole[y0b:y1b, x0b:x1b] > 0
    inn = (mask[y0b:y1b, x0b:x1b] > 0.5).astype(np.float32)
    sol[hb] = sol[~hb & (inn > 0)].mean(0)
    for _ in range(1500):
        acc = np.zeros_like(sol); cnt = np.zeros(sol.shape[:2], np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            acc += np.roll(sol * inn[..., None], (dy, dx), (0, 1)); cnt += np.roll(inn, (dy, dx), (0, 1))
        sol[hb] = (acc[hb] / np.maximum(cnt[hb], 1)[:, None])
    full = rgb.astype(np.float32)
    full[y0b:y1b, x0b:x1b] = sol
    hw = cv2.GaussianBlur(hole.astype(np.float32), (0, 0), 0.8)[..., None]
    inside = mask[..., None]
    rgb = (rgb * (1 - hw * inside) + full * hw * inside).astype(np.uint8)
    # eye opening: alpha ~6/255 (not 0: encoders may throw away the colour of fully transparent pixels)
    out[:, :, 3] = np.where(mask > 0, (6 + (out[:, :, 3] - 6) * (1 - mask)).astype(np.uint8), out[:, :, 3])
    ys, xs = np.nonzero(mask > 0.5)
    white = (mask > 0.6) & (d > ir + 3) & ~hl
    lin = (rgb[white].astype(np.float32) / 255) ** 2.2
    white_lum = float(np.percentile(lin.mean(1), 90)) if white.any() else 0.5
    data.append(dict(
        c=[round(float(c[0]), 2), round(float(c[1]), 2)],
        ab=[round(float((xs.max() - xs.min()) / 2), 2), round(float((ys.max() - ys.min()) / 2), 2)],
        iris=[round(float(ic[0]), 2), round(float(ic[1]), 2), round(ir, 2)],
        shine=[round(hlc[0] - float(ic[0]), 2), round(hlc[1] - float(ic[1]), 2), round(hlr, 2)],
        shineCol=[round(x / 255, 3) for x in hlcol],
        white=round(white_lum, 4),
    ))
    cv2.imwrite(str(DBG / f'mask{len(data)}.png'), (mask * 255).astype(np.uint8))

out[:, :, :3] = rgb
Image.fromarray(out).save(ROOT / 'src/assets/hero-man.webp', lossless=False, quality=92, alpha_quality=100, method=6, exact=True)
atlas = np.concatenate(irises, 1)
Image.fromarray(atlas).save(ROOT / 'src/assets/iris.png')
(ROOT / 'src/three/eyes.ts').write_text(
    '// Generated by tools/build-eyes.py: per eye (image left first), in image pixels.\n'
    '// c/ab: eye opening centre + half size; iris: centre + radius; shine: offset from the iris centre + radius.\n'
    f'export const EYE_DATA = {json.dumps(data)};\n')
# debug: before / after crops, 4x
x0, y0, x1, y1 = 890, 275, 1150, 355
big = lambda a: cv2.resize(a[y0:y1, x0:x1], None, fx=4, fy=4, interpolation=cv2.INTER_NEAREST)
dbg = np.concatenate([big(img[:, :, :3]), big(out[:, :, :3]), big(np.dstack([out[:, :, 3]] * 3))], 0)
Image.fromarray(dbg).save(DBG / 'compare.png')
Image.fromarray(cv2.resize(atlas, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)).save(DBG / 'iris.png')
print(json.dumps(data))
