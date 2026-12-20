# Head motion for the hero portrait, learnt from LivePortrait (open source, KwaiVGI/LivePortrait):
#  1. LivePortrait re-poses the portrait on a grid of head turns (yaw) x nods (pitch), plus a smile and a brow raise
#     (expression offsets from PowerHouseMan/ComfyUI-AdvancedLivePortrait, calc_fe).
#  2. RAFT optical flow (torchvision) measures, for every pixel of each generated frame, where it came from in the
#     original picture. The site ships only these flow fields and warps the original, sharp picture with them:
#     no blending between frames, so nothing doubles, and the eyes / glasses ride on exactly the same motion.
#  3. For the glasses: where the eyes / nose land in every frame, followed through the flow, and the head rotation
#     that follows from them. MediaPipe's person mask per frame hides background the moving head uncovers.
# Output: src/assets/head-flow.webp (atlas: rows = pitch, cols = yaw, last row = expressions), src/three/grid.ts
# Run (from ayn-optics/): systemd-run --user --scope -p MemoryMax=6G -- ../_vendor/LivePortrait/.venv/bin/python tools/build-flow.py
import sys, json, pathlib, math
ROOT = pathlib.Path(__file__).resolve().parent.parent
LP = ROOT.parent / '_vendor/LivePortrait'
sys.path.insert(0, str(LP))
import numpy as np, cv2, torch
from PIL import Image
from src.config.inference_config import InferenceConfig
from src.config.crop_config import CropConfig
from src.live_portrait_wrapper import LivePortraitWrapper
from src.utils.cropper import Cropper
from src.utils.camera import get_rotation_matrix
from src.utils.crop import prepare_paste_back

YAWS = [-20, -15, -10, -5, 0, 5, 10, 15, 20]
PITCHES = [-10, -5, 0, 5, 10, 15, 20]
EXPR = {'smile': dict(smile=1.0), 'brow': dict(eyebrow=12.0)}
FLOW_SCALE = 2  # flow stored at half resolution (it is smooth)
DEBUG = ROOT / 'tools/.flow-debug'
DEBUG.mkdir(exist_ok=True)

src = np.array(Image.open(ROOT / 'assets-src/hero-man-base.webp').convert('RGB'))
H, W = src.shape[:2]

inf_cfg = InferenceConfig()
crop_cfg = CropConfig()
crop_cfg.scale = 2.6  # a wide crop: the whole head, hair and neck move together (we only use the motion, not the pixels)
crop_cfg.vy_ratio = -0.06
lp = LivePortraitWrapper(inference_cfg=inf_cfg)
cropper = Cropper(crop_cfg=crop_cfg)
crop = cropper.crop_source_image(src, crop_cfg)
I_s = lp.prepare_source(crop['img_crop_256x256'])
info = lp.get_kp_info(I_s)
f_s = lp.extract_feature_3d(I_s)
x_s = lp.transform_keypoint(info)
mask = prepare_paste_back(inf_cfg.mask_crop, crop['M_c2o'], dsize=(W, H))  # HxWx3 float 0..1
mask1 = mask[..., 0] if mask.ndim == 3 else mask


def calc_fe(e, smile=0.0, eyebrow=0.0):
    # from ComfyUI-AdvancedLivePortrait calc_fe (only the parts we use)
    e[0, 20, 1] += smile * -0.01
    e[0, 14, 1] += smile * -0.02
    e[0, 17, 1] += smile * 0.0065
    e[0, 17, 2] += smile * 0.003
    e[0, 13, 1] += smile * -0.00275
    e[0, 16, 1] += smile * -0.00275
    e[0, 3, 1] += smile * -0.0035
    e[0, 7, 1] += smile * -0.0035
    if eyebrow > 0:
        e[0, 1, 1] += eyebrow * 0.001
        e[0, 2, 1] += eyebrow * -0.001
    return e


@torch.no_grad()
def render(dyaw, dpitch, **expr):
    R = get_rotation_matrix(info['pitch'] + dpitch, info['yaw'] + dyaw, info['roll'])
    delta = calc_fe(torch.zeros_like(info['exp']), **expr)
    t = info['t'].clone()
    t[..., 2] = 0  # as LivePortrait does: no depth shift
    x_d = info['scale'] * (info['kp'] @ R + info['exp'] + delta) + t
    x_d = lp.stitching(x_s, x_d)
    out = lp.parse_output(lp.warp_decode(f_s, x_s, x_d)['out'])[0]
    full = cv2.warpAffine(out, crop['M_c2o'][:2, :], dsize=(W, H), flags=cv2.INTER_LINEAR)
    return np.clip(mask * full + (1 - mask) * src, 0, 255).astype(np.uint8)


# RAFT
from torchvision.models.optical_flow import raft_large, Raft_Large_Weights
dev = 'cuda' if torch.cuda.is_available() else 'cpu'
raft = raft_large(weights=Raft_Large_Weights.DEFAULT).eval().to(dev)
h2, w2 = H // FLOW_SCALE, W // FLOW_SCALE
def tt(a):
    a = cv2.resize(a, (w2, h2), interpolation=cv2.INTER_AREA)
    return (torch.from_numpy(a).permute(2, 0, 1)[None].float() / 127.5 - 1).to(dev)
S_t = tt(src)
m2 = cv2.resize(mask1, (w2, h2), interpolation=cv2.INTER_AREA)


@torch.no_grad()
def flow(frame):
    f = raft(tt(frame), S_t, num_flow_updates=20)[-1][0].permute(1, 2, 0).cpu().numpy()  # frame(x) ~ src(x + f)
    return f * FLOW_SCALE * m2[..., None]  # in full-res source pixels; zero where LivePortrait did not paint


def track(F, p):
    # where the source point p shows in the frame: solve x + F(x) = p
    x = np.array(p, np.float64)
    for _ in range(30):
        u, v = x[0] / FLOW_SCALE, x[1] / FLOW_SCALE
        i, j = int(u), int(v)
        a, b = u - i, v - j
        fx = (F[j, i] * (1 - a) + F[j, i + 1] * a) * (1 - b) + (F[j + 1, i] * (1 - a) + F[j + 1, i + 1] * a) * b
        x = np.array(p) - fx
    return x


# MediaPipe person segmentation per frame
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
seg_task = ROOT.parent / '_vendor/selfie_multiclass.tflite'
if not seg_task.exists():
    import urllib.request
    urllib.request.urlretrieve('https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite', seg_task)
seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(base_options=BaseOptions(model_asset_path=str(seg_task)), output_confidence_masks=True))
def person(img):
    # where the frame shows him (1) or the backdrop (0), half resolution
    bg = seg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img))).confidence_masks[0].numpy_view()
    return cv2.resize(1 - bg, (w2, h2), interpolation=cv2.INTER_LINEAR)

P = np.array(json.load(open(ROOT / 'tools/face-all.json')))[:, :2] * [W, H]
EYES_MID = (P[33] + P[133] + P[263] + P[362]) / 4
ANCH = {'eyes': EYES_MID, 'bridge': P[168], 'l': (P[33] + P[133]) / 2, 'r': (P[263] + P[362]) / 2, 'nose': P[1]}

flows, tracks, masks = [], [], []
jobs = [(y, p, {}) for p in PITCHES for y in YAWS] + [(0, 0, e) for e in EXPR.values()]
for k, (y, p, e) in enumerate(jobs):
    fr = render(y, p, **e)
    F = flow(fr)
    flows.append(F)
    masks.append(person(fr))
    tr = {n: track(F, a) for n, a in ANCH.items()}
    tracks.append({n: [round(float(v[0] - ANCH[n][0]), 2), round(float(v[1] - ANCH[n][1]), 2)] for n, v in tr.items()})
    if (y in (-20, 0, 20) and p in (-10, 0, 20)) or e:
        Image.fromarray(fr).resize((W // 2, H // 2)).save(DEBUG / f'frame_y{y}_p{p}{"_" + "_".join(e) if e else ""}.jpg', quality=85)
    print(k + 1, '/', len(jobs), 'yaw', y, 'pitch', p, e, 'max flow', round(float(np.abs(F).max()), 1), flush=True)

# atlas: crop to where anything moves
mv = np.max([np.abs(F).max(2) for F in flows], 0) > 0.15
ys, xs = np.nonzero(mv)
pad = 4
x0, y0 = max(0, xs.min() - pad), max(0, ys.min() - pad)
x1, y1 = min(w2, xs.max() + pad + 1), min(h2, ys.max() + pad + 1)
tw, th = x1 - x0, y1 - y0
RANGE = float(math.ceil(max(np.abs(F).max() for F in flows) + 1))
cols, rows = len(YAWS), len(PITCHES) + 1
atlas = np.full((rows * th, cols * tw, 3), 128, np.uint8)
for k, F in enumerate(flows):
    r, c = (k // cols, k % cols) if k < len(YAWS) * len(PITCHES) else (rows - 1, k - len(YAWS) * len(PITCHES))
    enc = np.clip(np.round((F[y0:y1, x0:x1] / RANGE * 0.5 + 0.5) * 255), 0, 255).astype(np.uint8)
    atlas[r * th:(r + 1) * th, c * tw:(c + 1) * tw, :2] = enc
    atlas[r * th:(r + 1) * th, c * tw:(c + 1) * tw, 2] = np.clip(masks[k][y0:y1, x0:x1] * 255, 0, 255).astype(np.uint8)
# stored at 2/3 of the flow resolution: the motion is smooth, this halves the download
ds = 2 / 3
tw, th = int(round(tw * ds)), int(round(th * ds))
atlas = np.concatenate([np.concatenate([cv2.resize(atlas[r * (y1 - y0):(r + 1) * (y1 - y0), c * (x1 - x0):(c + 1) * (x1 - x0)], (tw, th), interpolation=cv2.INTER_AREA) for c in range(cols)], 1) for r in range(rows)], 0)
Image.fromarray(atlas).save(ROOT / 'src/assets/head-flow.webp', lossless=True, method=6)

# head rotation per frame, from the same flow that moves the face (so the glasses cannot disagree with it):
# the nose tip sits D pixels in front of the eye plane (MediaPipe depth), so its shift against the eyes gives the turn / nod;
# the eye line gives the roll. Three.js convention: pitch + = face points down, yaw + = towards image right, roll + = CCW.
Z = np.array(json.load(open(ROOT / 'tools/face-all.json')))[:, 2] * W
D = float((Z[33] + Z[263]) / 2 - Z[1])
def pose(tr):
    pos = {n: ANCH[n] + np.array(tr[n]) for n in ANCH}
    rel = pos['nose'] - (pos['l'] + pos['r']) / 2
    rel0 = ANCH['nose'] - (ANCH['l'] + ANCH['r']) / 2
    d = pos['r'] - pos['l']; d0 = ANCH['r'] - ANCH['l']
    yaw = math.asin(max(-1, min(1, (rel[0] - rel0[0]) / D)))
    pitch = math.asin(max(-1, min(1, (rel[1] - rel0[1]) / D)))
    roll = -(math.atan2(d[1], d[0]) - math.atan2(d0[1], d0[0]))
    return [round(pitch, 4), round(yaw, 4), round(roll, 4)]
rot = [pose(t) for t in tracks]
print('D', round(D, 1), 'rot yaw+20/-20:', rot[2 * len(YAWS) + 8], rot[2 * len(YAWS)], 'pitch+20:', rot[6 * len(YAWS) + 4])

(ROOT / 'src/three/grid.ts').write_text(
    '// Generated by tools/build-flow.py: head motion learnt from LivePortrait, as optical flow over the portrait.\n'
    '// Atlas src/assets/head-flow.webp: rows = PITCHES, cols = YAWS (degrees as given to LivePortrait), last row = expressions.\n'
    '// box: where the flow applies, in image pixels; flow = (rg * 2 - 1) * range, image pixels, frame -> source; b = him (1) or backdrop (0) in that frame.\n'
    '// track[k]: how far each anchor moved in frame k (image pixels); rot[k]: head rotation [pitch, yaw, roll] rad (three.js).\n'
    'export const GRID = ' + json.dumps(dict(
        yaws=YAWS, pitches=PITCHES, expr=list(EXPR), cols=cols, rows=rows,
        box=[int(x0 * FLOW_SCALE), int(y0 * FLOW_SCALE), int((x1 - x0) * FLOW_SCALE), int((y1 - y0) * FLOW_SCALE)], tile=[int(tw), int(th)], range=RANGE,
        rot=rot, track=tracks)) + ';\n')
print('box', x0 * 2, y0 * 2, tw * 2, th * 2, 'tile', tw, th, 'range', RANGE, 'atlas', atlas.shape, 'bytes', (ROOT / 'src/assets/head-flow.webp').stat().st_size)
