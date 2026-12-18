// Live virtual try-on: webcam + MediaPipe face landmarks + the same procedural frame.
// The face tracker (~4 MB with its model) loads only when someone opens the mirror.
import * as THREE from 'three';
import type { FaceLandmarker as FL } from '@mediapipe/tasks-vision';
import { Glasses } from './three/glasses';
import { studioEnvironment } from './three/env';
import { byId, finishes, models, tints, type Config } from './data';
import { t, tx } from './i18n';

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

  constructor(
    private getConfig: () => Config,
    private setConfig: (p: Partial<Config>) => void,
    private onOpen: (open: boolean) => void,
  ) {
    this.camera.position.z = 10;
    this.scene.add(this.holder);
    this.holder.add(this.glasses.group);
    // invisible head: hides the temples when they pass behind it
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshBasicMaterial({ colorWrite: false }));
    head.scale.set(0.6, 0.85, 0.95);
    head.position.set(0, -0.12, -0.92);
    head.renderOrder = -1;
    this.holder.add(head);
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
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.scene.environment = studioEnvironment(this.renderer);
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
      if (!this.fitDone) this.measure(P);
      if (!this.seen) this.say('');
      this.seen = true;
      this.miss = 0;
    } else if (this.seen && ++this.miss > 12) {
      this.holder.visible = false;
    }
    this.renderer!.render(this.scene, this.camera);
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
    g.fillStyle = 'rgba(0,0,0,.35)';
    g.fillRect(0, h - 90, w, 90);
    g.fillStyle = '#fff';
    g.font = '600 34px "Space Grotesk", sans-serif';
    const c = this.getConfig();
    g.fillText(`AYN · ${byId(models, c.model).name.en} · ${byId(tints, c.tint).name.en}`, 32, h - 34);
    const a = document.createElement('a');
    a.download = `ayn-${c.model}.png`;
    a.href = out.toDataURL('image/png');
    a.click();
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
    this.root.classList.remove('on');
    clearTimeout(this.hideT);
    this.hideT = window.setTimeout(() => {
      if (!this.running) this.root.hidden = true;
    }, 400);
    this.onOpen(false);
  }
}
