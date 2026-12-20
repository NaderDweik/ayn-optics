# Where the glasses go in every pose: rebuild each pose exactly as the shader shows it (the original picture warped by
# the stored, quantised flow), find the face on it with MediaPipe, and smooth over the grid (quadratic fit) so the
# glasses never jitter. Writes track (anchor shifts, image px) and rot ([pitch, yaw, roll] rad, three.js) into grid.ts.
# Run after build-flow.py (from ayn-optics/):
#   systemd-run --user --scope -p MemoryMax=3G -- ../_vendor/LivePortrait/.venv/bin/python tools/measure-pose.py
import json, math, pathlib
import numpy as np, cv2, mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
task = ROOT.parent / '_vendor/face_landmarker.task'
if not task.exists():
    import urllib.request
    urllib.request.urlretrieve('https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', task)
lm = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(task)), num_faces=1))
gpath = ROOT / 'src/three/grid.ts'
s = gpath.read_text()
G = json.loads(s[s.index('GRID = ') + 7:s.rindex(';')])
A = np.array(Image.open(ROOT / 'src/assets/head-flow.webp').convert('RGB')).astype(np.float32)
src = np.array(Image.open(ROOT / 'assets-src/hero-man-base.webp').convert('RGB'))
H, W = src.shape[:2]
x0, y0, bw, bh = G['box']
tw, th = G['tile']
mx0, my0 = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
Z = np.array(json.load(open(ROOT / 'tools/face-all.json')))[:, 2] * W
D = float((Z[33] + Z[263]) / 2 - Z[1])  # nose tip in front of the eye plane, px


def warp(col, row):
    t = A[row * th:(row + 1) * th, col * tw:(col + 1) * tw, :2] / 255 * 2 - 1
    F = cv2.resize(t * G['range'], (bw, bh), interpolation=cv2.INTER_LINEAR)
    mx, my = mx0.copy(), my0.copy()
    mx[y0:y0 + bh, x0:x0 + bw] += F[..., 0]
    my[y0:y0 + bh, x0:x0 + bw] += F[..., 1]
    return cv2.remap(src, mx, my, cv2.INTER_LINEAR)


def points(im):
    r = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(im))).face_landmarks[0]
    P = lambda i: np.array([r[i].x * W, r[i].y * H])
    l, rr = (P(33) + P(133)) / 2, (P(263) + P(362)) / 2
    return {'eyes': (l + rr) / 2, 'l': l, 'r': rr, 'bridge': P(168), 'nose': P(1)}


base = points(src)
rows = []
for k in range(len(G['pitches']) * G['cols']):
    q = points(warp(k % G['cols'], k // G['cols']))
    rel = q['nose'] - q['eyes'] - (base['nose'] - base['eyes'])
    d, d0 = q['r'] - q['l'], base['r'] - base['l']
    rot = [math.asin(np.clip(rel[1] / D, -1, 1)), math.asin(np.clip(rel[0] / D, -1, 1)), -(math.atan2(d[1], d[0]) - math.atan2(d0[1], d0[0]))]
    rows.append(np.concatenate([q[n] - base[n] for n in ('eyes', 'l', 'r', 'bridge', 'nose')] + [rot]))
rows = np.array(rows)
# smooth over the grid: quadratic in (yaw, pitch), and exactly 0 at the neutral pose
yy, pp = np.meshgrid(G['yaws'], G['pitches'])
y, p = yy.ravel() / 20.0, pp.ravel() / 20.0
X = np.stack([y, p, y * y, y * p, p * p, y * y * p, y * p * p], 1)
coef = np.linalg.lstsq(X, rows, rcond=None)[0]
fit = X @ coef
print('fit residual (px / rad):', np.round(np.sqrt(((fit - rows) ** 2).mean(0)), 3))
names = ('eyes', 'l', 'r', 'bridge', 'nose')
track = [{n: [round(float(f[2 * i]), 2), round(float(f[2 * i + 1]), 2)] for i, n in enumerate(names)} for f in fit]
track += [{n: [0.0, 0.0] for n in names} for _ in G['expr']]
G['track'] = track
G['rot'] = [[round(float(v), 4) for v in f[10:13]] for f in fit] + [[0.0, 0.0, 0.0] for _ in G['expr']]
gpath.write_text(s[:s.index('GRID = ') + 7] + json.dumps(G) + ';\n')
k = lambda yw, pt: G['pitches'].index(pt) * G['cols'] + G['yaws'].index(yw)
print('LP yaw -20:', G['track'][k(-20, 0)]['eyes'], G['rot'][k(-20, 0)], ' pitch 20:', G['track'][k(0, 20)]['eyes'], G['rot'][k(0, 20)])
