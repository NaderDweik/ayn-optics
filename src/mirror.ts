// "He copies you": opt-in webcam; the visitor's head drives the hero's head live.
// MediaPipe loads only when someone switches it on.
import type { FaceLandmarker as FL } from '@mediapipe/tasks-vision';
import { getLang, onLang } from './i18n';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

/** Flip to -1 if he turns/nods the wrong way. Applied to yaw, pitch and horizontal gaze. */
export const MIRROR_SIGN = 1;

type Puppet = { yaw: number; pitch: number; gx: number; gy: number; blink: number; smile: number; brow: number };
type StageLike = { puppet: Puppet | null };

const KEYS = ['yaw', 'pitch', 'gx', 'gy', 'blink', 'smile', 'brow'] as const;
const CALIB_MS = 800;
const FRAME_MS = 1000 / 30;

const TXT = {
  on: { en: "He's copying you", ar: 'يقلّدك الآن' },
  blocked: { en: 'Camera blocked', ar: 'الكاميرا محجوبة' },
  loading: { en: 'Waking him up…', ar: 'لحظة…' },
} as const;

// ---- One Euro filter ----
class OneEuro {
  private x = 0; private dx = 0; private t = 0; private init = false;
  constructor(private minCut = 1.2, private beta = 0.02, private dCut = 1) {}
  private static alpha(cut: number, dt: number) { const r = 2 * Math.PI * cut * dt; return r / (r + 1); }
  reset() { this.init = false; }
  filter(v: number, tMs: number): number {
    if (!this.init) { this.init = true; this.x = v; this.dx = 0; this.t = tMs; return v; }
    const dt = Math.max((tMs - this.t) / 1000, 1e-3);
    this.t = tMs;
    const d = (v - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCut, dt) * (d - this.dx);
    const cut = this.minCut + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cut, dt) * (v - this.x);
    return this.x;
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const remap = (v: number, a: number, b: number) => clamp01((v - a) / (b - a));

const CSS = `
.mirror-self{position:absolute;left:clamp(14px,2.4vw,32px);bottom:clamp(14px,2.4vw,32px);z-index:30;display:flex;flex-direction:column;align-items:center;gap:7px;pointer-events:none}
.mirror-self[hidden]{display:none}
.mirror-self .mirror-ring{width:96px;height:96px;border-radius:50%;overflow:hidden;padding:0;border:0;background:var(--bg,#0c0b09);box-shadow:0 0 0 1px var(--mute,#8a8580);cursor:pointer;pointer-events:auto;transition:box-shadow .4s}
.mirror-self.is-tracking .mirror-ring{box-shadow:0 0 0 1px var(--red,#f2c230),0 0 14px rgba(242,194,48,.35);animation:mirror-pulse 2.4s ease-in-out infinite}
.mirror-self.is-error .mirror-ring{opacity:.35}
.mirror-self video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1);display:block}
.mirror-self .mirror-cap{font-family:var(--body,system-ui,sans-serif);font-size:10px;letter-spacing:.08em;color:var(--ink,#efe6d2);opacity:.75;white-space:nowrap;text-shadow:0 1px 6px rgba(0,0,0,.6)}
@keyframes mirror-pulse{0%,100%{box-shadow:0 0 0 1px var(--red,#f2c230),0 0 8px rgba(242,194,48,.2)}50%{box-shadow:0 0 0 1px var(--red,#f2c230),0 0 20px rgba(242,194,48,.5)}}
@media (max-width:700px){.mirror-self .mirror-ring{width:72px;height:72px}}
@media (prefers-reduced-motion:reduce){.mirror-self.is-tracking .mirror-ring{animation:none}}
`;

export function initMirror(stage: StageLike, opts: { button: HTMLElement }): void {
  const { button } = opts;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'mirror-self';
  root.hidden = true;
  const ring = document.createElement('button');
  ring.type = 'button';
  ring.className = 'mirror-ring';
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  ring.appendChild(video);
  const cap = document.createElement('div');
  cap.className = 'mirror-cap';
  cap.setAttribute('aria-live', 'polite');
  root.append(ring, cap);
  (document.querySelector('.hero') ?? document.querySelector('section') ?? document.body).appendChild(root);

  let capKey: keyof typeof TXT = 'on';
  const setCap = (k: keyof typeof TXT) => { capKey = k; cap.textContent = TXT[k][getLang()]; };
  const syncLabel = () => {
    ring.setAttribute('aria-label', getLang() === 'ar' ? 'إيقاف التقليد' : 'Turn off mirror');
    cap.textContent = TXT[capKey][getLang()];
  };
  onLang(syncLabel);

  let on = false;
  let token = 0;
  let stream: MediaStream | null = null;
  let landmarker: FL | null = null;
  let raf = 0;
  let lastRun = 0;
  let lastVideoTime = -1;
  let lastFace = 0;
  let calibStart = 0;
  let calibN = 0;
  const calibSum = { yaw: 0, pitch: 0, smile: 0, brow: 0 };
  const neutral = { yaw: 0, pitch: 0, smile: 0, brow: 0 };
  let calibrated = false;
  let lastTrack = 0;
  const filters = Object.fromEntries(KEYS.map((k) => [k, new OneEuro(1.2, 0.02)])) as Record<(typeof KEYS)[number], OneEuro>;
  const cur: Puppet = { yaw: 0, pitch: 0, gx: 0, gy: 0, blink: 0, smile: 0, brow: 0 };
  let blockedTimer = 0;

  const setTracking = (v: boolean) => root.classList.toggle('is-tracking', v);

  function resetCalib() {
    calibrated = false; calibN = 0; calibStart = 0;
    calibSum.yaw = calibSum.pitch = calibSum.smile = calibSum.brow = 0;
    KEYS.forEach((k) => filters[k].reset());
  }

  function readFace(res: ReturnType<FL['detectForVideo']>, now: number): boolean {
    const bs = res.faceBlendshapes?.[0]?.categories;
    const mat = res.facialTransformationMatrixes?.[0]?.data;
    if (!bs || !mat || !res.faceLandmarks?.length) return false;
    const b: Record<string, number> = {};
    for (const c of bs) b[c.categoryName] = c.score;
    const g = (n: string) => b[n] ?? 0;

    // column-major 4x4: R[r][c] = m[c*4 + r]
    const r02 = mat[8], r12 = mat[9], r22 = mat[10];
    const yaw = (Math.atan2(r02, r22) * 180) / Math.PI;
    const pitch = (Math.asin(Math.max(-1, Math.min(1, -r12))) * 180) / Math.PI;

    const rawSmile = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2;
    const rawBrow = (g('browInnerUp') + g('browOuterUp')) / 2;
    const rawBlink = remap(Math.max(g('eyeBlinkLeft'), g('eyeBlinkRight')), 0.35, 0.75);
    // toward the visitor's left: left eye looks out, right eye looks in
    const gh = (g('eyeLookOutLeft') + g('eyeLookInRight') - g('eyeLookInLeft') - g('eyeLookOutRight')) / 2;
    const gv = (g('eyeLookDownLeft') + g('eyeLookDownRight') - g('eyeLookUpLeft') - g('eyeLookUpRight')) / 2;

    const dtTrack = lastTrack ? Math.min(200, now - lastTrack) : 0;
    lastTrack = now;
    if (!calibrated) {
      if (!calibStart) calibStart = now;
      calibSum.yaw += yaw; calibSum.pitch += pitch; calibSum.smile += rawSmile; calibSum.brow += rawBrow;
      calibN++;
      if (now - calibStart >= CALIB_MS && calibN > 3) {
        neutral.yaw = calibSum.yaw / calibN; neutral.pitch = calibSum.pitch / calibN;
        neutral.smile = calibSum.smile / calibN; neutral.brow = calibSum.brow / calibN;
        calibrated = true;
      }
    } else {
      // the resting posture is re-learnt slowly (~20 s): someone who sits a little turned still gets a centred hero,
      // and the tracker's first, less certain frames stop mattering
      const k = Math.min(1, dtTrack / 20000);
      neutral.yaw += (yaw - neutral.yaw) * k;
      neutral.pitch += (pitch - neutral.pitch) * k;
    }
    const n = calibrated ? neutral : { yaw: calibSum.yaw / calibN, pitch: calibSum.pitch / calibN, smile: calibSum.smile / calibN, brow: calibSum.brow / calibN };

    const target: Puppet = {
      // gains measured by feeding his own rendered poses back through the tracker (yaw 13 reads as 8, pitch 8 as -2.7)
      yaw: MIRROR_SIGN * (yaw - n.yaw) * 1.6,
      pitch: -(pitch - n.pitch) * 3,
      gx: MIRROR_SIGN * gh * 0.35,
      gy: gv * 0.35,
      blink: rawBlink,
      smile: clamp01(rawSmile - n.smile) * 1.6,
      brow: clamp01(rawBrow - n.brow) * 1.6,
    };
    for (const k of KEYS) cur[k] = filters[k].filter(target[k], now);
    cur.blink = clamp01(cur.blink); cur.smile = clamp01(cur.smile); cur.brow = clamp01(cur.brow);
    return true;
  }

  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    if (document.hidden || !landmarker || video.readyState < 2) return;
    if (now - lastRun < FRAME_MS) return;
    lastRun = now;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;

    let found = false;
    try { found = readFace(landmarker.detectForVideo(video, now), now); } catch { found = false; }

    if (found) {
      if (!lastFace || now - lastFace > 3000) { /* re-entry: smoothing resumes from current */ }
      lastFace = now;
      setTracking(true);
      stage.puppet = { ...cur };
      return;
    }
    if (!lastFace) return;
    const gone = now - lastFace;
    setTracking(false);
    if (gone > 3000) {
      if (stage.puppet) stage.puppet = null;
      resetCalib();
      Object.assign(cur, { yaw: 0, pitch: 0, gx: 0, gy: 0, blink: 0, smile: 0, brow: 0 });
    } else if (gone > 500 && stage.puppet) {
      for (const k of KEYS) cur[k] *= 0.9;
      stage.puppet = { ...cur };
    }
  }

  function cleanup() {
    token++;
    cancelAnimationFrame(raf);
    raf = 0;
    stream?.getTracks().forEach((tr) => tr.stop());
    stream = null;
    video.srcObject = null;
    stage.puppet = null;
    root.hidden = true;
    root.classList.remove('is-tracking', 'is-error');
    resetCalib();
    lastFace = 0;
    lastVideoTime = -1;
  }

  function off() {
    if (!on) return;
    on = false;
    window.clearTimeout(blockedTimer);
    button.setAttribute('aria-pressed', 'false');
    cleanup();
  }

  async function start() {
    on = true;
    const my = ++token;
    button.setAttribute('aria-pressed', 'true');
    root.hidden = false;
    root.classList.remove('is-tracking', 'is-error');
    setCap('loading');
    syncLabel();
    const fail = () => {
      if (my !== token) return;
      root.classList.add('is-error');
      setCap('blocked');
      syncLabel();
      window.clearTimeout(blockedTimer);
      blockedTimer = window.setTimeout(() => { if (my === token) off(); }, 3000);
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    } catch { fail(); return; }
    if (my !== token) { stream.getTracks().forEach((tr) => tr.stop()); return; }
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    if (!landmarker) {
      try {
        const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
        const files = await FilesetResolver.forVisionTasks(WASM);
        const o = { runningMode: 'VIDEO' as const, numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true };
        try {
          landmarker = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, ...o });
        } catch {
          landmarker = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, ...o });
        }
      } catch { fail(); return; }
    }
    if (my !== token) return;
    setCap('on');
    syncLabel();
    resetCalib();
    lastFace = 0;
    raf = requestAnimationFrame(loop);
  }

  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => { if (on) off(); else void start(); });
  ring.addEventListener('click', off);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') off(); });
}
