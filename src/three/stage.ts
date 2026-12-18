// One renderer, one fixed canvas, two worlds (studio + ride).
// The page tells the stage what it wants through `stage.want`; the stage eases towards it every frame.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { Glasses } from './glasses';
import { studioEnvironment } from './env';
import { Ride } from './ride';
import { byId, finishes, models, tints, type Config } from '../data';

export type Mode = 'studio' | 'ride' | 'off';

export interface Want {
  mode: Mode;
  /** where the glasses sit on screen, -0.5..0.5 of the width */
  shiftX: number;
  shiftY: number;
  /** camera distance */
  dist: number;
  /** base rotation of the product */
  rotY: number;
  rotX: number;
  explode: number;
  fold: number;
  /** extra spin added by dragging */
  dragY: number;
  dragX: number;
  /** follow the pointer */
  parallax: number;
  /** ride: 0..1 progress through the ride section */
  ride: number;
  speed: number;
  /** look at the engraving */
  engraveView: number;
  /** auto turntable speed */
  spin: number;
  /** red sun disc behind the product, 0..1 */
  sun: number;
  /** ride: glare comparison wipe position 0..1, or -1 for off */
  compare: number;
  /** move the product itself (used to aim the camera into one lens) */
  offX: number;
  offY: number;
}

const lerp = THREE.MathUtils.lerp;
type RGB = [number, number, number];
/** sun disc colours per lens tint (top, bottom) */
const SUNS: Record<string, [RGB, RGB]> = {
  ember: [[0.42, 0.03, 0.02], [0.62, 0.1, 0.04]],
  ice: [[0.02, 0.1, 0.38], [0.05, 0.28, 0.6]],
  smoke: [[0.07, 0.11, 0.07], [0.17, 0.23, 0.15]],
  amber: [[0.42, 0.17, 0.02], [0.68, 0.34, 0.04]],
  clear: [[0.16, 0.2, 0.28], [0.36, 0.43, 0.54]],
};
const damp = (a: number, b: number, k: number, dt: number) => lerp(a, b, 1 - Math.exp(-k * dt));

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly studio = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  readonly glasses = new Glasses();
  readonly pov = new Glasses(true);
  readonly ride: Ride;
  readonly pivot = new THREE.Group();
  readonly want: Want = { mode: 'studio', shiftX: 0.2, shiftY: 0, dist: 4.4, rotY: -0.5, rotX: 0.08, explode: 0, fold: 0, dragY: 0, dragX: 0, parallax: 1, ride: 0, speed: 0, engraveView: 0, spin: 0, sun: 1, offX: 0, offY: 0, compare: -1 };
  private cur = { ...this.want };
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloom: UnrealBloomPass;
  private cmp: ShaderPass;
  private pointer = new THREE.Vector2();
  private pointerS = new THREE.Vector2();
  private clock = new THREE.Timer();
  private shadow: THREE.Mesh;
  private sun: THREE.Mesh;
  private sunMat: THREE.ShaderMaterial;
  private w = 1;
  private h = 1;
  private spinAcc = 0;
  private tmpV = new THREE.Vector3();
  private ema = 1 / 60;
  private frames = 0;
  private maxPR = 1;
  private lensOpacity = 1;
  private sweepU = { uSweep: { value: -1 }, uRes: { value: new THREE.Vector2(1, 1) } };
  private sunTarget = [new THREE.Color(0.42, 0.03, 0.02), new THREE.Color(0.62, 0.1, 0.04)];

  private setPR(pr: number): void {
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.resize();
  }
  readonly light: boolean;
  config: Config;
  /** jump straight to `want` this frame (scroll-scrubbed moves) */
  snap = false;
  /** stop rendering entirely (e.g. while the try-on mirror is open) */
  paused = false;
  get speedNow(): number {
    return this.cur.speed;
  }
  get explodeNow(): number {
    return this.cur.explode;
  }
  onFrame?: (dt: number) => void;

  constructor(canvas: HTMLCanvasElement, config: Config) {
    this.config = { ...config };
    this.light = matchMedia('(max-width: 820px)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.maxPR = Math.min(devicePixelRatio, this.light ? 1.5 : 1.75);
    this.renderer.setPixelRatio(this.maxPR);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 0);

    this.studio.background = new THREE.Color('#0a0909');
    this.studio.environment = studioEnvironment(this.renderer);
    this.studio.add(this.pivot);
    this.pivot.add(this.glasses.group);
    const key = new THREE.DirectionalLight('#ffffff', 1.4);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight('#ff4a2a', 2.2);
    rim.position.set(-3, 1, -3);
    this.studio.add(key, rim);

    // soft contact shadow
    const sc = document.createElement('canvas');
    sc.width = sc.height = 128;
    const g = sc.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = -0.55;
    this.studio.add(this.shadow);
    this.sunMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uO: { value: 1 }, uT: { value: 0 }, uC1: { value: new THREE.Color(0.42, 0.03, 0.02) }, uC2: { value: new THREE.Color(0.62, 0.1, 0.04) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 vUv; uniform float uO; uniform float uT; uniform vec3 uC1; uniform vec3 uC2;
        void main(){
          vec2 p = vUv*2.-1.; float r = length(p);
          float disc = smoothstep(0.52,0.5,r);
          float halo = exp(-r*r*3.2)*0.9;
          vec3 c = mix(uC1, uC2, smoothstep(0.5,-0.5,p.y));
          float lines = disc * (0.08*step(0.5, fract(p.y*14.0 - uT*0.15)) * smoothstep(0.1,-0.5,p.y));
          vec3 col = c*disc*(0.95-lines) + uC1*0.75*halo*(1.-disc);
          gl_FragColor = vec4(col, (disc + halo*0.8)*uO);
        }`,
    });
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), this.sunMat);
    this.sun.position.set(0.25, 0.25, -3.2);
    this.studio.add(this.sun);

    this.ride = new Ride(this.light);
    this.ride.scene.environment = this.studio.environment;
    this.ride.camera.add(this.pov.group);
    this.ride.scene.add(this.ride.camera);
    this.pov.group.position.set(0, -0.035, -0.3);
    this.pov.group.scale.setScalar(0.74);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.studio, this.camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.82);
    this.composer.addPass(this.bloom);
    // "without the lens" half: washed out, hazy, glary
    this.cmp = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uSplit: { value: -1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uSplit; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          if (uSplit >= 0.0 && vUv.x < uSplit) {
            vec3 b = vec3(0.0);
            for (int i = -3; i <= 3; i++) for (int j = -2; j <= 2; j++) b += texture2D(tDiffuse, vUv + vec2(float(i)*0.004, float(j)*0.006)).rgb;
            b /= 35.0;
            vec3 g = mix(c.rgb, b, 0.55) * 1.7 + vec3(0.2, 0.15, 0.1) + b * 1.2;
            float l = dot(g, vec3(0.299, 0.587, 0.114));
            c.rgb = mix(vec3(l), g, 0.5);
          }
          if (uSplit >= 0.0) c.rgb += vec3(1.0) * smoothstep(0.0016, 0.0, abs(vUv.x - uSplit)) * 2.0;
          gl_FragColor = c;
        }`,
    });
    this.cmp.enabled = false;
    this.composer.addPass(this.cmp);
    this.composer.addPass(new OutputPass());

    this.apply(config, true);
    // light sweep across the product lenses (screen-space band, studio only)
    this.glasses.lensMat.onBeforeCompile = (sh) => {
      sh.uniforms.uSweep = this.sweepU.uSweep;
      sh.uniforms.uRes = this.sweepU.uRes;
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform float uSweep; uniform vec2 uRes;\nvoid main() {')
        .replace('#include <opaque_fragment>', `float sw = gl_FragCoord.x / uRes.x + gl_FragCoord.y / uRes.y * 0.35 - uSweep;
          outgoingLight += vec3(1.0, 0.92, 0.85) * (smoothstep(0.045, 0.0, abs(sw)) * 1.6 + smoothstep(0.12, 0.0, abs(sw)) * 0.25);
          #include <opaque_fragment>`);
    };
    this.glasses.lensMat.customProgramCacheKey = () => 'ayn-sweep';
    addEventListener('pointermove', (e) => this.pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1), { passive: true });
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  apply(c: Config, rebuild = false): void {
    const prev = this.config;
    this.config = { ...c };
    const m = byId(models, c.model);
    if (rebuild || prev.model !== c.model) {
      this.glasses.build(m);
      this.pov.build(m);
    }
    this.glasses.setFinish(byId(finishes, c.finish));
    this.pov.setFinish(byId(finishes, c.finish));
    this.glasses.setTint(byId(tints, c.tint));
    this.lensOpacity = this.glasses.lensMat.opacity;
    const sun = SUNS[c.tint] ?? SUNS.ember;
    this.sunTarget[0].setRGB(...sun[0]);
    this.sunTarget[1].setRGB(...sun[1]);
    this.pov.setTint(byId(tints, c.tint));
    this.ride.setMood(c.tint, this.want.mode !== 'ride');
    this.glasses.setEngraving(c.engraving);
  }

  resize(): void {
    this.w = innerWidth;
    this.h = innerHeight;
    this.renderer.setSize(this.w, this.h, false);
    this.composer.setSize(this.w, this.h);
    this.bloom.resolution.set(this.w / 2, this.h / 2);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    this.ride.setSize(this.w, this.h);
  }

  /** Render a product shot of any config to a data URL (used for the shop grid + bag). */
  snapshot(c: Config, w = 640, h = 440, angle = -0.55): string {
    const g = new Glasses();
    g.build(byId(models, c.model));
    g.setFinish(byId(finishes, c.finish));
    g.setTint(byId(tints, c.tint));
    g.setEngraving(c.engraving);
    const scene = new THREE.Scene();
    scene.environment = this.studio.environment;
    const holder = new THREE.Group();
    holder.add(g.group);
    holder.rotation.set(0.12, angle, 0);
    scene.add(holder);
    const l = new THREE.DirectionalLight('#ffffff', 1.4);
    l.position.set(2, 3, 4);
    const r = new THREE.DirectionalLight('#ff4a2a', 2);
    r.position.set(-3, 1, -3);
    scene.add(l, r);
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.01, 50);
    cam.position.set(0, 0.03, 2.75);
    const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4, type: THREE.HalfFloatType });
    const prevRT = this.renderer.getRenderTarget();
    const prevTM = this.renderer.toneMapping;
    this.renderer.setRenderTarget(rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(scene, cam);
    // read back (half float -> 8 bit with tone mapping done by a quick blit through the output path)
    const out = new THREE.WebGLRenderTarget(w, h);
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { t: { value: rt.texture } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }',
        fragmentShader: `uniform sampler2D t; varying vec2 vUv;
          vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.); }
          void main(){ vec4 c = texture2D(t, vUv); vec3 col = aces(c.rgb*1.05/max(c.a,0.0001)); col = pow(col, vec3(1./2.2)); gl_FragColor = vec4(col*c.a, c.a); }`,
        transparent: true,
      }),
    );
    const qs = new THREE.Scene();
    qs.add(quad);
    const qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setRenderTarget(out);
    this.renderer.clear();
    this.renderer.render(qs, qc);
    const px = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(out, 0, 0, w, h, px);
    this.renderer.setRenderTarget(prevRT);
    this.renderer.toneMapping = prevTM;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    // flip Y and un-premultiply
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = ((h - 1 - y) * w + x) * 4;
        const d = (y * w + x) * 4;
        const a = px[s + 3] / 255 || 1;
        img.data[d] = Math.min(255, px[s] / a);
        img.data[d + 1] = Math.min(255, px[s + 1] / a);
        img.data[d + 2] = Math.min(255, px[s + 2] / a);
        img.data[d + 3] = px[s + 3];
      }
    }
    ctx.putImageData(img, 0, 0);
    rt.dispose();
    out.dispose();
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    quad.geometry.dispose();
    (quad.material as THREE.Material).dispose();
    g.logoMat.map?.dispose();
    g.engraveMat.map?.dispose();
    [g.frameMat, g.lensMat, g.tipMat, g.padMat, g.engraveMat, g.logoMat].forEach((m) => m.dispose());
    return cv.toDataURL('image/webp', 0.9);
  }

  /** project an anchor of the product to screen pixels */
  project(name: string): { x: number; y: number; ok: boolean } {
    const a = this.glasses.anchors[name];
    if (!a) return { x: 0, y: 0, ok: false };
    const v = new THREE.Vector3();
    a.getWorldPosition(v);
    v.project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, ok: v.z < 1 };
  }

  /** fly the product in from far away with the temples folded */
  intro(): void {
    this.cur.dist = 11;
    this.cur.fold = 1;
    this.cur.rotY = -3.4;
    this.cur.rotX = 0.6;
  }

  setPointer(x: number, y: number): void {
    this.pointer.set(x, y);
  }

  start(): void {
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private frame(): void {
    this.clock.update();
    if (this.paused) return;
    // adaptive resolution: drop pixel ratio when frames are slow
    this.ema = this.ema * 0.95 + this.clock.getDelta() * 0.05;
    if (++this.frames % 90 === 0) {
      const pr = this.renderer.getPixelRatio();
      if (this.ema > 1 / 38 && pr > 0.8) this.setPR(pr - 0.25);
      else if (this.ema < 1 / 58 && pr < this.maxPR) this.setPR(Math.min(this.maxPR, pr + 0.25));
    }
    const dt = Math.min(this.clock.getDelta(), 1 / 20);
    const w = this.want;
    const c = this.cur;
    this.onFrame?.(dt);
    c.mode = w.mode;
    if (w.mode === 'off') {
      this.renderer.domElement.style.visibility = 'hidden';
      return;
    }
    this.renderer.domElement.style.visibility = 'visible';
    const k = 5;
    for (const key of ['shiftX', 'shiftY', 'dist', 'rotY', 'rotX', 'explode', 'fold', 'parallax', 'engraveView', 'spin', 'sun', 'offX', 'offY'] as const) c[key] = this.snap ? w[key] : damp(c[key], w[key], k, dt);
    c.dragY = damp(c.dragY, w.dragY, 9, dt);
    c.dragX = damp(c.dragX, w.dragX, 9, dt);
    c.ride = damp(c.ride, w.ride, 8, dt);
    c.speed = damp(c.speed, w.speed, 3, dt);
    this.pointerS.lerp(this.pointer, 1 - Math.exp(-4 * dt));

    if (w.mode === 'ride') {
      const r = this.ride;
      r.update(dt, c.speed, this.pointerS.x, this.pointerS.y, -this.pointerS.x * 0.04);
      this.cmp.enabled = w.compare >= 0;
      this.cmp.uniforms.uSplit.value = w.compare;
      this.renderPass.scene = r.scene;
      this.renderPass.camera = r.camera;
      this.bloom.strength = 0.55 + Math.max(0, c.speed - 60) / 120;
      this.bloom.threshold = 0.88;
      this.bloom.radius = 0.35;
      this.renderer.toneMappingExposure = 0.92;
      this.composer.render();
      return;
    }

    // studio
    this.spinAcc += c.spin * dt;
    const ev = c.engraveView;
    const px = this.pointerS.x * 0.35 * c.parallax;
    const py = this.pointerS.y * 0.18 * c.parallax;
    const t = this.clock.getElapsed();
    this.pivot.rotation.set(
      lerp(c.rotX + py + c.dragX + Math.sin(t * 0.7) * 0.03 * c.parallax, 0.05, ev),
      lerp(c.rotY + px + c.dragY + this.spinAcc, Math.PI / 2 - 0.12 + Math.round((c.dragY + c.rotY) / (Math.PI * 2)) * Math.PI * 2, ev),
      lerp(Math.sin(t * 0.5) * 0.02 * c.parallax, 0, ev),
    );
    this.pivot.position.set(c.offX, c.offY + Math.sin(t * 1.1) * 0.03 * c.parallax, 0);
    this.glasses.explode(c.explode);
    this.glasses.lensMat.opacity = this.lensOpacity * (1 - 0.55 * c.explode);
    this.glasses.fold(c.fold);
    // when looking at the engraving, slide the temple into view
    // aim: bring the engraving plate to the pivot, then turn its face to the camera
    const ea = this.glasses.anchors.engraving;
    if (ea && ev > 0.001) {
      this.glasses.group.updateMatrixWorld(true);
      const wp = ea.getWorldPosition(this.tmpV);
      this.glasses.group.worldToLocal(wp);
      this.glasses.group.position.set(-wp.x * ev, -wp.y * ev, -wp.z * ev);
    } else this.glasses.group.position.set(0, 0, 0);
    const dist = lerp(c.dist, 0.8, ev);
    this.camera.position.set(0, 0.05, dist);
    this.camera.lookAt(0, 0, 0);
    // shift the product on screen without moving the camera (keeps perspective)
    const W = this.w;
    const H = this.h;
    this.camera.setViewOffset(W, H, -c.shiftX * W, c.shiftY * H, W, H);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = (1 - c.explode) * (1 - ev) * Math.min(1, (c.dist - 1) / 2);
    // one pass every 6 s, from left to right
    const ph = (t % 6) / 1.4;
    this.sweepU.uSweep.value = ph < 1 ? -0.3 + ph * 1.8 : -1;
    this.sweepU.uRes.value.set(this.renderer.domElement.width, this.renderer.domElement.height);
    this.sunMat.uniforms.uO.value = c.sun;
    (this.sunMat.uniforms.uC1.value as THREE.Color).lerp(this.sunTarget[0], 1 - Math.exp(-3 * dt));
    (this.sunMat.uniforms.uC2.value as THREE.Color).lerp(this.sunTarget[1], 1 - Math.exp(-3 * dt));
    this.sunMat.uniforms.uT.value = t;
    this.sun.visible = c.sun > 0.01;
    this.cmp.enabled = false;
    this.renderPass.scene = this.studio;
    this.renderPass.camera = this.camera;
    this.bloom.strength = 0.28;
    this.bloom.threshold = 0.92;
    this.bloom.radius = 0.5;
    this.renderer.toneMappingExposure = 1.05;
    this.composer.render();
  }
}
