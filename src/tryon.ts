// Live virtual try-on: webcam + MediaPipe face landmarks + the same procedural frame.
// The face tracker (~4 MB with its model) loads only when someone opens the mirror.
import * as THREE from 'three';
import type { FaceLandmarker as FL } from '@mediapipe/tasks-vision';
import { Glasses } from './three/glasses';
import { studioEnvironment } from './three/env';
import { byId, finishes, models, tints, type Config } from './data';
import { getLang, t, tx } from './i18n';
import { makePoster } from './poster';

const L = {
  pd: { en: 'PD', ar: 'المسافة بين الحدقتين' },
  mm: { en: 'mm', ar: 'مم' },
  pdNote: { en: '±2 mm, for reference', ar: '±٢ مم، للاستئناس فقط' },
  share: { en: 'Share poster', ar: 'شارك البوستر' },
};
const IRIS_MM = 11.7; // mean human horizontal visible iris diameter

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export class TryOn {
  private root = document.getElementById('tryon')!;
  private video = this.root.querySelector('video')!;
  private canvas = this.root.querySelector('canvas')!;
  private status = this.root.querySelector<HTMLElement>('.to-status')!;
  private fit = this.root.querySelector<HTMLElement>('.to-fit')!;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 50);
  private glasses = new Glasses();
  private holder = new THREE.Group();
  private landmarker?: FL;
  private stream?: MediaStream;
  private running = false;
  private seen = false;
  private aspect = 16 / 9;
  private pos = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private scl = 0;
  private miss = 0;
  private hideT = 0;
  private shape: number[][] = [];
  private fitDone = false;
  private token = 0;
  // head occluder (depth-only), refreshed from landmarks every frame
  private occluder = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshBasicMaterial({ colorWrite: false }));
  // video-driven reflection environment
  private envScene = new THREE.Scene();
  private envTex?: THREE.VideoTexture;
  private envRT?: THREE.WebGLRenderTarget;
  private studioTex?: THREE.Texture;
  private envAt = 0;
  // PD
  private pdBuf: number[] = [];
  private pdEl: HTMLElement;
  private shareBtn: HTMLButtonElement;
  private lastPhoto?: HTMLCanvasElement;
  private faceBox?: { x0: number; y0: number; x1: number; y1: number };

  constructor(
    private getConfig: () => Config,
    private setConfig: (p: Partial<Config>) => void,
    private onOpen: (open: boolean) => void,
  ) {
    this.camera.position.z = 10;
    this.scene.add(this.holder);
    this.holder.add(this.glasses.group);
    // invisible head: depth-only, drawn BEFORE the glasses (renderOrder -10 < 0, opaque pass sorts by
    // renderOrder first) so temples/hinges that fall behind it fail the depth test. It lives in scene
    // space (not under the holder) and is refitted from the landmarks each frame.
    this.occluder.renderOrder = -10;
    this.occluder.visible = false;
    this.occluder.frustumCulled = false;
    this.scene.add(this.occluder);
    this.pdEl = document.createElement('div');
    this.pdEl.className = 'to-pd';
    this.pdEl.hidden = true;
    this.pdEl.style.cssText = 'position:absolute;left:16px;top:16px;z-index:3;font:500 13px var(--body,sans-serif);color:#efe6d2;background:rgba(12,11,9,.55);padding:8px 12px;border-radius:12px;backdrop-filter:blur(8px);line-height:1.35';
    this.root.querySelector('.to-stage')!.appendChild(this.pdEl);
    this.shareBtn = document.createElement('button');
    this.shareBtn.type = 'button';
    this.shareBtn.className = 'btn to-share';
    this.shareBtn.hidden = true;
    this.shareBtn.addEventListener('click', () => void this.share());
    this.root.querySelector('.to-act')!.insertBefore(this.shareBtn, this.root.querySelector('.to-close'));
    // reflection environment: studio dome behind, mirrored webcam patch on the +z (face-forward) hemisphere
    const patch = new THREE.Mesh(
      new THREE.SphereGeometry(8, 32, 16, Math.PI / 2 - 0.95, 1.9, Math.PI / 2 - 0.62, 1.24),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, toneMapped: false }),
    );
    patch.name = 'video';
    this.envScene.add(patch);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#443333', 1.2));
    const key = new THREE.DirectionalLight('#ffffff', 1.5);
    key.position.set(0.5, 1, 2);
    this.scene.add(key);
    this.holder.visible = false;

    this.root.querySelector('.to-close')!.addEventListener('click', () => this.close());
    this.fit.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      const m = byId(models, b.dataset.m!);
      this.setConfig({ model: m.id, finish: m.finish, tint: m.tint });
      this.sync();
    });
    this.root.querySelector('.to-snap')!.addEventListener('click', () => this.snap());
    this.root.querySelector('.to-models')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      const m = byId(models, b.dataset.m!);
      this.setConfig({ model: m.id });
      this.sync();
    });
    this.root.querySelector('.to-tints')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      this.setConfig({ tint: b.dataset.t! });
      this.sync();
    });
    addEventListener('keydown', (e) => e.key === 'Escape' && this.running && this.close());
    addEventListener('resize', () => this.running && this.renderer && this.video.videoWidth && this.layout());
  }

  private say(key: string): void {
    this.status.textContent = key ? t(key) : '';
    this.status.hidden = !key;
  }

  private sync(): void {
    const c = this.getConfig();
    if (this.glasses.model?.id !== c.model) this.glasses.build(byId(models, c.model));
    this.glasses.setFinish(byId(finishes, c.finish));
    this.glasses.setTint(byId(tints, c.tint));
    this.glasses.setEngraving(c.engraving);
    this.glasses.showTemples(true);
    this.root.querySelectorAll<HTMLButtonElement>('.to-models button').forEach((b) => {
      b.textContent = tx(byId(models, b.dataset.m!).name);
      b.classList.toggle('on', b.dataset.m === c.model);
    });
    this.root.querySelectorAll<HTMLButtonElement>('.to-tints button').forEach((b) => b.classList.toggle('on', b.dataset.t === c.tint));
  }

  async open(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const token = ++this.token;
    clearTimeout(this.hideT);
    this.seen = false;
    this.shape = [];
    this.fitDone = false;
    this.fit.hidden = true;
    this.root.hidden = false;
    requestAnimationFrame(() => this.root.classList.add('on'));
    this.onOpen(true);
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.studioTex = studioEnvironment(this.renderer);
      this.scene.environment = this.studioTex;
      this.envScene.background = this.studioTex;
    }
    this.sync();
    this.say('to.cam');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch {
      if (token === this.token) this.say('to.denied');
      return;
    }
    if (!this.running || token !== this.token) {
      this.stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);
    if (!this.envTex) {
      this.envTex = new THREE.VideoTexture(this.video);
      this.envTex.colorSpace = THREE.SRGBColorSpace;
      (this.envScene.getObjectByName('video') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.map = this.envTex;
    }
    this.envAt = 0;
    this.pdBuf = [];
    this.layout();
    if (!this.landmarker) {
      this.say('to.load');
      try {
        const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
        const files = await FilesetResolver.forVisionTasks(WASM);
        const opts = { runningMode: 'VIDEO' as const, numFaces: 1, outputFacialTransformationMatrixes: true };
        try {
          this.landmarker = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, ...opts });
        } catch {
          this.landmarker = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, ...opts });
        }
      } catch {
        this.say('to.fail');
        return;
      }
    }
    if (!this.running || token !== this.token) return;
    this.say('to.find');
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private layout(): void {
    const vw = this.video.videoWidth || 1280;
    const vh = this.video.videoHeight || 720;
    this.aspect = vw / vh;
    const box = this.canvas.parentElement!.getBoundingClientRect();
    this.renderer!.setSize(box.width, box.height, false);
    // the video is object-fit: cover, so crop the camera the same way
    const boxA = box.width / box.height;
    let hw = this.aspect / 2;
    let hh = 0.5;
    if (boxA > this.aspect) hh = (this.aspect / boxA) / 2;
    else hw = (boxA * 1) / 2;
    this.camera.left = -hw;
    this.camera.right = hw;
    this.camera.top = hh;
    this.camera.bottom = -hh;
    this.camera.updateProjectionMatrix();
  }

  private frame(): void {
    const lm = this.landmarker;
    if (!lm || this.video.readyState < 2) return;
    const res = lm.detectForVideo(this.video, performance.now());
    const face = res.faceLandmarks?.[0];
    if (face) {
      const a = this.aspect;
      const P = (i: number) => new THREE.Vector3((face[i].x - 0.5) * a, 0.5 - face[i].y, -face[i].z * a);
      const rOut = P(33);
      const lOut = P(263);
      const eyes = P(33).add(P(133)).add(P(263)).add(P(362)).multiplyScalar(0.25);
      const X = lOut.clone().sub(rOut).normalize();
      const Yraw = P(10).sub(P(152)).normalize();
      const Y = Yraw.sub(X.clone().multiplyScalar(X.dot(Yraw))).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y);
      let q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      const ftm = res.facialTransformationMatrixes?.[0];
      if (ftm) {
        // MediaPipe's own head pose (column-major 4x4); more stable pitch/yaw than landmarks alone
        const mq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(ftm.data));
        q = mq;
        Z.set(0, 0, 1).applyQuaternion(q);
        Y.set(0, 1, 0).applyQuaternion(q);
      }
      const s = lOut.distanceTo(rOut) / 0.85;
      const target = eyes.add(Z.clone().multiplyScalar(0.06 * s)).add(Y.clone().multiplyScalar(0.045 * s));
      const k = this.seen ? 0.55 : 1;
      this.pos.lerp(target, k);
      this.quat.slerp(q, k);
      this.scl += (s - this.scl) * k;
      this.holder.position.copy(this.pos);
      this.holder.quaternion.copy(this.quat);
      this.holder.scale.setScalar(this.scl);
      this.holder.visible = true;
      this.faceBox = { x0: Math.min(...[234, 454].map((i) => face[i].x)), x1: Math.max(...[234, 454].map((i) => face[i].x)), y0: face[10].y, y1: face[152].y };
      this.fitHead(P, face, q);
      this.measurePD(face, q);
      if (!this.fitDone) this.measure(P);
      if (!this.seen) this.say('');
      this.seen = true;
      this.miss = 0;
    } else if (this.seen && ++this.miss > 12) {
      this.holder.visible = false;
      this.occluder.visible = false;
    }
    this.updateEnv();
    this.renderer!.render(this.scene, this.camera);
  }

  /** fit the depth-only head ellipsoid: centre = ear midpoint pushed back 0.55 × face width along the face normal */
  private fitHead(P: (i: number) => THREE.Vector3, face: { x: number; y: number }[], q: THREE.Quaternion): void {
    void face;
    const l = P(234);
    const r = P(454);
    const w = l.distanceTo(r);
    const h = P(10).distanceTo(P(152));
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    this.occluder.position.copy(l.add(r).multiplyScalar(0.5)).addScaledVector(fwd, -0.55 * w);
    this.occluder.quaternion.copy(q);
    // x: just wider than the skull between the ears; y: cranium + jaw; z: front stays behind the hinges
    this.occluder.scale.set(0.53 * w, 0.62 * h, 0.62 * w);
    this.occluder.visible = true;
  }

  /**
   * Pupillary distance. The visible human iris is ≈ 11.7 mm across (very low inter-person variance), so it is a
   * built-in ruler: mm/px = 11.7 / irisPx, with irisPx averaged over both eyes and both axes (landmarks 469↔471,
   * 470↔472 right; 474↔476, 475↔477 left; 468/473 are the centres). PD = |c468 − c473|px × mm/px.
   * Pixels are taken in video space (x·W, y·H) so aspect is correct. Only sampled when frontal (|yaw| < 8°,
   * otherwise the horizontal distance foreshortens); reported as the median of the last 30 samples.
   */
  private measurePD(face: { x: number; y: number }[], q: THREE.Quaternion): void {
    if (face.length < 478) return;
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    if (Math.abs(THREE.MathUtils.radToDeg(e.y)) >= 8) return;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const d = (a: number, b: number) => Math.hypot((face[a].x - face[b].x) * vw, (face[a].y - face[b].y) * vh);
    const iris = (d(469, 471) + d(470, 472) + d(474, 476) + d(475, 477)) / 4;
    if (iris < 4) return;
    this.pdBuf.push((d(468, 473) / iris) * IRIS_MM);
    if (this.pdBuf.length > 30) this.pdBuf.shift();
    if (this.pdBuf.length < 10) return;
    const m = [...this.pdBuf].sort((a, b) => a - b)[this.pdBuf.length >> 1];
    const lg = getLang();
    const n = Math.round(m);
    const num = lg === 'ar' ? n.toLocaleString('ar-EG') : String(n);
    this.pdEl.innerHTML = `${L.pd[lg]} <b>${num} ${L.mm[lg]}</b><br><span style="color:#9a948d;font-size:11px">${L.pdNote[lg]}</span>`;
    this.pdEl.hidden = false;
  }

  /** every ~500 ms: 128px PMREM of (studio dome + mirrored webcam patch) → scene.environment */
  private updateEnv(): void {
    const now = performance.now();
    if (!this.renderer || !this.envTex || document.hidden || now - this.envAt < 500) return;
    this.envAt = now;
    const rt = new THREE.PMREMGenerator(this.renderer);
    const next = rt.fromScene(this.envScene, 0, 0.1, 100, { size: 128 });
    rt.dispose();
    this.envRT?.dispose();
    this.envRT = next;
    this.scene.environment = next.texture;
  }

  /** face proportions from landmarks, averaged, then a frame suggestion */
  private measure(P: (i: number) => THREE.Vector3): void {
    const d = (a: number, b: number) => {
      const p = P(a);
      const q = P(b);
      return Math.hypot(p.x - q.x, p.y - q.y);
    };
    this.shape.push([d(234, 454), d(10, 152), d(172, 397), d(54, 284)]);
    if (this.shape.length < 40) return;
    this.fitDone = true;
    const avg = [0, 1, 2, 3].map((k) => this.shape.reduce((a, s) => a + s[k], 0) / this.shape.length);
    const [w, len, jaw, brow] = avg;
    const r = len / w;
    const kind = r > 1.42 ? 'long' : jaw / w > 0.86 && r < 1.3 ? 'square' : brow > jaw * 1.12 ? 'heart' : r < 1.22 ? 'round' : 'oval';
    const pick: Record<string, string> = { long: 'jerash', square: 'qamar', heart: 'aqaba', round: 'wadi', oval: 'sahra' };
    const m = byId(models, pick[kind]);
    this.fit.innerHTML = `<span>${t('fit.face')}: <b>${t('fit.' + kind)}</b> · ${t('fit.pick')}: <b>${tx(m.name)}</b></span><button type="button" data-m="${m.id}">${t('fit.wear')}</button>`;
    this.fit.hidden = false;
  }

  private snap(): void {
    if (!this.renderer) return;
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const w = Math.round(box.width * 2);
    const h = Math.round(box.height * 2);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d')!;
    g.translate(w, 0);
    g.scale(-1, 1);
    // cover-crop the video
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const sc = Math.max(w / vw, h / vh);
    g.drawImage(this.video, (w - vw * sc) / 2, (h - vh * sc) / 2, vw * sc, vh * sc);
    g.drawImage(this.canvas, 0, 0, w, h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.lastPhoto = this.cropFace(out, (w - vw * sc) / 2, vw * sc, (h - vh * sc) / 2, vh * sc);
    g.fillStyle = 'rgba(0,0,0,.35)';
    g.fillRect(0, h - 90, w, 90);
    g.fillStyle = '#fff';
    g.font = '600 34px "Space Grotesk", sans-serif';
    const c = this.getConfig();
    g.fillText(`MESA · ${byId(models, c.model).name.en} · ${byId(tints, c.tint).name.en}`, 32, h - 34);
    const a = document.createElement('a');
    a.download = `mesa-${c.model}.png`;
    a.href = out.toDataURL('image/png');
    a.click();
    this.shareBtn.textContent = L.share[getLang()];
    this.shareBtn.hidden = false;
  }

  /** crop the clean snapshot to the face (hero aspect ≈ 952×880) */
  private cropFace(src: HTMLCanvasElement, ox: number, dw: number, oy: number, dh: number): HTMLCanvasElement {
    const f = this.faceBox;
    const out = document.createElement('canvas');
    let sx = 0;
    let sy = 0;
    let sw = src.width;
    let sh = src.height;
    if (f) {
      // video-normalised → snapshot px (mirrored horizontally)
      const cx = src.width - (ox + ((f.x0 + f.x1) / 2) * dw);
      const cy = oy + ((f.y0 + f.y1) / 2) * dh;
      const fh = (f.y1 - f.y0) * dh * 2.7;
      const A = 952 / 880;
      sh = Math.min(src.height, fh);
      sw = Math.min(src.width, sh * A);
      sh = sw / A;
      sx = Math.max(0, Math.min(src.width - sw, cx - sw / 2));
      sy = Math.max(0, Math.min(src.height - sh, cy - sh / 2));
    }
    out.width = Math.round(sw);
    out.height = Math.round(sh);
    out.getContext('2d')!.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
    return out;
  }

  private async share(): Promise<void> {
    if (!this.lastPhoto) return;
    const c = this.getConfig();
    const m = byId(models, c.model);
    const lg = getLang();
    const blob = await makePoster(this.lastPhoto, {
      model: m.name[lg],
      kind: `${m.kind[lg]} · ${byId(finishes, c.finish).name[lg]}`,
      tint: byId(tints, c.tint).name[lg],
      lang: lg,
    });
    const file = new File([blob], `mesa-${c.model}-poster.jpg`, { type: 'image/jpeg' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `MESA · ${m.name[lg]}` });
        return;
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  private stop(): void {
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = undefined;
    this.video.srcObject = null;
  }

  close(): void {
    this.running = false;
    this.renderer?.setAnimationLoop(null);
    this.stop();
    this.holder.visible = false;
    this.occluder.visible = false;
    this.pdEl.hidden = true;
    this.shareBtn.hidden = true;
    this.root.classList.remove('on');
    clearTimeout(this.hideT);
    this.hideT = window.setTimeout(() => {
      if (!this.running) this.root.hidden = true;
    }, 400);
    this.onOpen(false);
  }
}
