// One renderer, one fixed canvas, two worlds (studio + ride).
// The page tells the stage what it wants through `stage.want`; the stage eases towards it every frame.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { Glasses } from './glasses';
import { photoStudio, studioEnvironment } from './env';
import studioUrl from '../assets/studio.hdr?url';
import { Ride } from './ride';
import { byId, finishes, models, tints, type Config } from '../data';
import { FACE } from './face';
import { HEAD } from './head-mesh';
import { EYE_DATA } from './eyes';
import { GRID } from './grid';
import manUrl from '../assets/hero-man.webp';
import irisUrl from '../assets/iris.png';
import flowUrl from '../assets/head-flow.webp';

// the portrait's face pose in image units (x right, y up, 1 = image height), same maths as the live try-on
const IA = FACE.w / FACE.h;
const FP = (i: number) => {
  const p = FACE.pts[i];
  return new THREE.Vector3((p[0] - 0.5) * IA, 0.5 - p[1], -p[2] * IA);
};
const FACE_POSE = (() => {
  const eyes = FP(33).add(FP(133)).add(FP(263)).add(FP(362)).multiplyScalar(0.25);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(FACE.m));
  const Z = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const Y = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const s = FP(33).distanceTo(FP(263)) / 0.85;
  const pos = eyes.clone().add(Z.multiplyScalar(0.06 * s)).add(Y.multiplyScalar(0.045 * s));
  // depth on the 3D head mesh: the bridge rests just in front of the nose bridge (landmark 168)
  pos.z = (HEAD.faceZ - FACE.pts[168][2] * FACE.w) / FACE.h + 0.012;
  eyes.z = pos.z;
  return { pos, q, s, eyes };
})();
const px = (i: number) => new THREE.Vector2(FACE.pts[i][0] * FACE.w, FACE.pts[i][1] * FACE.h);
/** each eye: opening centre + half-axes, iris centre + radius (pixels) */
// layered eyes (tools/build-eyes.py): the irises are painted out of the picture and drawn on their own, under the lids
const EYES = EYE_DATA.map((e) => ({
  c: new THREE.Vector2(e.c[0], e.c[1]),
  ab: new THREE.Vector2(e.ab[0], e.ab[1]),
  iris: new THREE.Vector3(e.iris[0], e.iris[1], e.iris[2]),
  shine: new THREE.Vector3(e.shine[0], e.shine[1], e.shine[2]),
  white: e.white,
}));
/** head pose (degrees as given to LivePortrait) -> fractional cell in the flow atlas */
const poseCell = (yaw: number, pitch: number) => {
  const { yaws, pitches } = GRID;
  const f = (v: number, a: number[]) => THREE.MathUtils.clamp((v - a[0]) / (a[1] - a[0]), 0, a.length - 1);
  return new THREE.Vector2(f(yaw, yaws), f(pitch, pitches));
};
/** bilinear over the grid of per-frame values (k = row * cols + col) */
const gridLerp = (cell: THREE.Vector2, get: (k: number) => [number, number]) => {
  const x0 = Math.floor(cell.x), y0 = Math.floor(cell.y);
  const x1 = Math.min(x0 + 1, GRID.cols - 1), y1 = Math.min(y0 + 1, GRID.pitches.length - 1);
  const fx = cell.x - x0, fy = cell.y - y0;
  const v = (x: number, y: number) => get(y * GRID.cols + x);
  const a = v(x0, y0), b = v(x1, y0), c = v(x0, y1), d = v(x1, y1);
  return [lerpN(lerpN(a[0], b[0], fx), lerpN(c[0], d[0], fx), fy), lerpN(lerpN(a[1], b[1], fx), lerpN(c[1], d[1], fx), fy)];
};
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
const NEUTRAL = poseCell(0, 0);
/** LivePortrait's yaw / pitch sign against the screen (turn right +, nod down +), and how much the turned-away side darkens */
const LP_YAW = -1;
const LP_PITCH = 1;
const SHADE_PER_DEG = 0.006;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
/** smooth 1D value noise, -1..1 (idle head drift that never repeats) */
const noise = (t: number) => {
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(t), f = t - i;
  return lerpN(h(i), h(i + 1), f * f * (3 - 2 * f)) * 2 - 1;
};

/** head rig in image pixels: the head is treated as a sphere (ellipsoid) so it can nod and turn in 3D */
const RIG = (() => {
  const top = px(10), chin = px(152), l = px(234), rr = px(454);
  const fw = rr.x - l.x;
  const fh = chin.y - top.y;
  const c = new THREE.Vector2((l.x + rr.x) / 2, top.y + fh * 0.33);
  return {
    c,
    r: new THREE.Vector2(fw * 0.66, fh * 0.86),
    chinY: chin.y,
    collarY: chin.y + fh * 0.3,
  };
})();
const MOUTH = [px(61), px(291)];
const CHEEK = [px(50), px(280)];
const mouthW = MOUTH[0].distanceTo(MOUTH[1]);

/** rotation centre of the head mesh (group units) */
const HEAD_C = new THREE.Vector3((HEAD.centre[0] / FACE.w - 0.5) * IA, 0.5 - HEAD.centre[1] / FACE.h, 0);

/** sun disc colour per tint, as a pure hue (ember keeps the photo as shot) */
const SUN_HUE: Record<string, [number, number, number, number]> = {
  ember: [1, 0.3, 0.12, 0],
  ice: [0.12, 0.5, 1, 1],
  smoke: [0.45, 0.62, 0.42, 1],
  amber: [1, 0.62, 0.1, 1],
  clear: [0.62, 0.74, 1, 1],
};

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
  /** hero portrait: visibility, push-in towards the face, glasses taken off (0 on face, 1 held up, 2 into the lens) */
  face: number;
  zoom: number;
  lift: number;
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
  readonly want: Want = { mode: 'studio', shiftX: 0.2, shiftY: 0, dist: 4.4, rotY: -0.5, rotX: 0.08, explode: 0, fold: 0, dragY: 0, dragX: 0, parallax: 1, ride: 0, speed: 0, engraveView: 0, spin: 0, sun: 1, offX: 0, offY: 0, compare: -1, face: 0, zoom: 0, lift: 0 };
  private cur = { ...this.want };
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloom: UnrealBloomPass;
  private cmp: ShaderPass;
  private look: ShaderPass;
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
  // hero portrait
  readonly wear = new Glasses();
  private faceGroup = new THREE.Group();
  private portrait: THREE.Mesh;
  private portraitMat: THREE.ShaderMaterial;
  private wearHolder = new THREE.Group();
  /** the worn glasses seen from the camera as light blockers: black frame, tinted lenses (for their shadow on his face) */
  private shadowRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true });
  private shadowFrame = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
  private shadowLens = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthWrite: false });
  private shadowPrevC = new THREE.Color();
  private shadowSwap = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private wearShadow: THREE.Mesh;
  private faceReady = 0;
  private kick = 0;
  private headMat!: THREE.ShaderMaterial;
  // where he looks when not following the pointer: a glance, or idle looking around
  private gaze = { x: 0, y: 0, until: 0 };
  private lastMove = -1e9;
  private rail = new THREE.Vector2(0, 0.85);
  /** look at a screen point (NDC, y down) for a moment */
  glance(x: number, y: number, ms = 1300): void {
    this.gaze = { x, y, until: performance.now() + ms };
  }
  /** where the selected frame sits in the rail (NDC, y down) */
  setRail(x: number, y: number): void {
    this.rail.set(x, y);
  }
  /** 0..1: something nice is under the pointer (a call to action): he smiles */
  cheer = 0;
  /** live puppet from the visitor's own face (mirror mode): degrees, 0..1 values; null = he moves on his own */
  puppet: { yaw: number; pitch: number; gx: number; gy: number; blink: number; smile: number; brow: number } | null = null;
  private headP = new THREE.Vector2();
  private rim!: THREE.DirectionalLight;
  private rimTarget = new THREE.Color('#ff4a2a');
  private gz = { x: 0, y: 0, fromX: 0, fromY: 0, toX: 0, toY: 0, t0: 0, dur: 0.05, next: 0 };
  private blinkT = -9;
  private blinkTwice = false;
  private nextBlink = 2;
  private blink(t: number): void {
    if (t - this.blinkT < 0.6) return;
    this.blinkT = t;
    this.blinkTwice = Math.random() < 0.15;
    this.nextBlink = t + 2 + Math.random() * 4;
  }
  private headV = new THREE.Vector2();
  private hueTarget = new THREE.Vector4(1, 0.3, 0.12, 0);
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
    // then the real photo studio for reflections, once it has loaded
    photoStudio(this.renderer, studioUrl).then((env) => {
      this.studio.environment = env;
      if (this.ride) this.ride.scene.environment = env;
    }, () => {});
    this.studio.add(this.pivot);
    this.pivot.add(this.glasses.group);
    const key = new THREE.DirectionalLight('#ffffff', 1.4);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight('#ff4a2a', 2.2);
    this.rim = rim;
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

    // ---- hero portrait: a painted campaign photo with real 3D glasses fitted to the face ----
    this.studio.add(this.camera);
    this.camera.add(this.faceGroup);
    // the face shows once the picture, the iris and the motion atlas are all in (an empty atlas would mean garbage motion)
    let loaded = 0;
    const ready = () => (this.faceReady = ++loaded >= 3 ? 1 : 0);
    const tex = new THREE.TextureLoader().load(manUrl, ready);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const irisTex = new THREE.TextureLoader().load(irisUrl, ready);
    irisTex.colorSpace = THREE.SRGBColorSpace;
    // head motion as flow fields: data, not colour; no mipmaps (they would bleed between the atlas tiles)
    const flowTex = new THREE.TextureLoader().load(flowUrl, ready);
    flowTex.generateMipmaps = false;
    flowTex.minFilter = flowTex.magFilter = THREE.LinearFilter;
    this.portraitMat = new THREE.ShaderMaterial({
      transparent: false,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        map: { value: tex }, uO: { value: 0 }, uT: { value: 0 }, uHue: { value: new THREE.Vector4(1, 0.3, 0.12, 0) }, uZoom: { value: 0 },
        uSize: { value: new THREE.Vector2(FACE.w, FACE.h) },
        uEyeC: { value: EYES.map((e) => e.c) }, uEyeAB: { value: EYES.map((e) => e.ab) }, uIris: { value: EYES.map((e) => e.iris) },
        uShine: { value: EYES.map((e) => e.shine) }, uWhite: { value: EYES.map((e) => e.white) }, uIrisTex: { value: irisTex },
        uLook: { value: new THREE.Vector2() }, uBlink: { value: 0 },
        uFlow: { value: flowTex }, uFlowBox: { value: new THREE.Vector4(...GRID.box) }, uPose: { value: NEUTRAL.clone() }, uNeutral: { value: NEUTRAL },
        uFlowGrid: { value: new THREE.Vector4(GRID.cols, GRID.rows, 0.5 / GRID.tile[0], 0.5 / GRID.tile[1]) }, uFlowR: { value: GRID.range },
        uExpr: { value: new THREE.Vector2() }, uShade: { value: 0 }, uBreath: { value: 0 }, uShadowTex: { value: null }, uShadowK: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uShadowOff: { value: new THREE.Vector2(0, 0) },
        uHead: { value: new THREE.Vector2() }, uSmile: { value: 0 },
        uHeadC: { value: RIG.c }, uHeadR: { value: RIG.r }, uNeck: { value: new THREE.Vector2(RIG.chinY, RIG.collarY) },
        uMouth: { value: MOUTH }, uCheek: { value: CHEEK }, uMouthW: { value: mouthW },
        uLayer: { value: 0 }, uCut: { value: new THREE.Vector3(HEAD.centre[0], HEAD.chinY, HEAD.faceW) },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D map; uniform float uO; uniform float uT; uniform vec4 uHue; uniform float uZoom; varying vec2 vUv;
        uniform vec2 uSize; uniform vec2 uEyeC[2]; uniform vec2 uEyeAB[2]; uniform vec3 uIris[2]; uniform vec2 uLook; uniform float uBlink;
        uniform vec2 uHead; uniform float uSmile; uniform vec2 uHeadC; uniform vec2 uHeadR; uniform vec2 uNeck;
        uniform vec2 uMouth[2]; uniform vec2 uCheek[2]; uniform float uMouthW; uniform float uLayer; uniform vec3 uCut;
        uniform vec3 uShine[2]; uniform float uWhite[2]; uniform sampler2D uIrisTex;
        uniform sampler2D uFlow; uniform vec4 uFlowBox; uniform vec4 uFlowGrid; uniform vec2 uPose; uniform vec2 uNeutral; uniform float uFlowR;
        uniform vec2 uExpr; uniform float uShade; uniform float uBreath; uniform sampler2D uShadowTex; uniform float uShadowK; uniform vec2 uRes; uniform vec2 uShadowOff;
        // head motion learnt from LivePortrait (tools/build-flow.py): per pose, where each pixel came from in the picture
        // rg = flow, b = him (1) or backdrop (0) in that frame
        vec3 flowAt(vec2 uv, vec2 cell){
          vec2 t = (cell + clamp(uv, uFlowGrid.zw, 1.0 - uFlowGrid.zw)) / uFlowGrid.xy;
          vec3 v = texture2D(uFlow, vec2(t.x, 1.0 - t.y)).rgb;
          return vec3((v.rg * 2.0 - 1.0) * uFlowR, v.b);
        }
        // xy: where this pixel came from in the picture; z: is he there in this pose (hides background the head uncovers)
        vec3 headFlow(vec2 P0){
          vec2 uv = (P0 - uFlowBox.xy) / uFlowBox.zw;
          if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return vec3(0.0, 0.0, 1.0);
          vec2 c0 = floor(uPose); vec2 f = uPose - c0; vec2 c1 = min(c0 + 1.0, uFlowGrid.xy - vec2(1.0, 2.0));
          vec3 F = mix(mix(flowAt(uv, c0), flowAt(uv, vec2(c1.x, c0.y)), f.x), mix(flowAt(uv, vec2(c0.x, c1.y)), flowAt(uv, c1), f.x), f.y);
          // expressions (made on the neutral pose) add on top as differences
          if (uExpr.x + uExpr.y > 0.002) {
            vec2 N = flowAt(uv, uNeutral).xy;
            float er = uFlowGrid.y - 1.0;
            F.xy += uExpr.x * (flowAt(uv, vec2(0.0, er)).xy - N) + uExpr.y * (flowAt(uv, vec2(1.0, er)).xy - N);
          }
          // near the box edge LivePortrait did not paint: he is wherever the picture says
          float edge = smoothstep(0.0, 0.03, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
          F.z = mix(1.0, F.z, edge);
          return F;
        }
        // a blink: the lash line slides down as it is, the lid skin between it and the crease stretches to cover the eye,
        // nothing above the crease moves; the eyeball below the lid edge stays (the lid simply occludes it)
        vec2 lids(vec2 P){
          for (int i = 0; i < 2; i++) {
            vec2 q = (P - uEyeC[i]) / uEyeAB[i];
            if (abs(q.x) > 1.2 || q.y < -2.6 || q.y > 1.2) continue;
            float open = sqrt(max(0.0, 1.0 - q.x * q.x));
            float b = clamp(max(uBlink, max(0.0, uLook.y) * 0.22), 0.0, 1.0);
            float yt = -open, yn = yt + b * 1.96 * open, yc = yt - 1.1, L = 0.32;
            float s = q.y;
            if (q.y > yc && q.y < yn) s = q.y > yn - L ? q.y - (yn - yt) : yc + (q.y - yc) * (yt - L - yc) / max(yn - L - yc, 1e-3);
            P.y += (s - q.y) * smoothstep(1.2, 0.9, abs(q.x)) * uEyeAB[i].y;
          }
          return P;
        }
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        vec3 tex(vec2 p){ return texture2D(map, vec2(p.x, uSize.y - p.y) / uSize).rgb; }
        // the backdrop (sun disc + glow), sRGB, as measured from the picture; tinted = follow the lens hue
        vec3 plate(vec2 P0, float tinted){
          float d = distance(P0, vec2(1064.0, 339.0)) / 375.0;
          vec3 sun = mix(vec3(0.965, 0.19, 0.067), vec3(0.937, 0.11, 0.06), smoothstep(-0.6, 0.9, (P0.y - 339.0) / 375.0));
          sun = mix(sun, uHue.rgb * 0.97, uHue.w * tinted);
          float disc = smoothstep(1.004, 0.996, d);
          float glow = 0.19 * exp(-(d - 1.0) * 25.0) + 0.08 * exp(-(d - 1.0) * 3.5);
          return mix(vec3(0.043, 0.043, 0.059) + sun * glow * step(1.0, d) * 1.4, sun, disc);
        }
        // a soft smile: mouth corners up and out, cheeks lift
        vec2 smileDisp(vec2 P){
          vec2 d = vec2(0.0);
          for (int i = 0; i < 2; i++) {
            float o = i == 0 ? -1.0 : 1.0;
            float g = exp(-dot(P - uMouth[i], P - uMouth[i]) / (2.0 * pow(uMouthW * 0.13, 2.0)));
            d += uSmile * g * vec2(o * uMouthW * 0.03, -uMouthW * 0.065);
            float gc = exp(-dot(P - uCheek[i], P - uCheek[i]) / (2.0 * pow(uMouthW * 0.3, 2.0)));
            d += uSmile * gc * vec2(0.0, -uMouthW * 0.025);
          }
          return d;
        }
        void main(){
          vec2 P0 = vec2(vUv.x, 1.0 - vUv.y) * uSize;
          vec2 vq = vUv - vec2(0.62, 0.5);
          float vig = 1.0 - dot(vq, vq) * (0.9 - uZoom * 0.5);
          float grain = (h(vUv * 900.0 + fract(uT) * 37.0) - 0.5) * 0.018;
          if (uLayer < 0.5) {
            // the backdrop without him: the sun disc and its glow, redrawn from measurements of the picture
            vec3 col = pow(plate(P0, 1.0), vec3(2.2)) * 1.18 * vig + grain;
            float edge = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
            gl_FragColor = vec4(mix(vec3(0.0032, 0.0027, 0.0027), max(col, 0.0), uO * edge), 1.0);
            return;
          }
          // breathing: chest and shoulders rise (picture px, y down), the head rides up a little on them; the backdrop beside
          // him stays put
          P0.y += uBreath * (0.3 + 0.7 * smoothstep(520.0, 720.0, P0.y)) * smoothstep(560.0, 380.0, abs(P0.x - 1030.0));
          // sample where the content came from: head rotation, then the smile
          vec3 HF = headFlow(P0);
          vec2 P = P0 + HF.xy;
          P -= smileDisp(P);
          P = lids(P);
          vec4 tx = texture2D(map, vec2(P.x, uSize.y - P.y) / uSize);
          vec3 c = tx.rgb;
          // eyes, built in layers like a real one: the white (iris painted out, alpha 0 marks the opening),
          // the iris sliding underneath, the lids and lashes untouched around it, the shine on top
          float eyeM = smoothstep(0.2, 0.05, tx.a);
          if (eyeM > 0.0) {
            for (int i = 0; i < 2; i++) {
              if (abs(P.x - uEyeC[i].x) > uEyeAB[i].x * 1.4) continue;
              vec3 ir = uIris[i];
              vec2 o = uLook * ir.z;
              // the iris turns away from the camera a little as the eye turns
              vec2 iq = (P - ir.xy - o) / (ir.z * vec2(1.0 - 0.16 * abs(uLook.x), 1.0 - 0.1 * abs(uLook.y)));
              vec4 is = texture2D(uIrisTex, vec2((float(i) + 0.5 + clamp(iq.x, -1.0, 1.0) * 0.5) / 2.0, 0.5 - iq.y * 0.5));
              is.a *= step(length(iq), 1.0);
              // the lids shade the eyeball: the iris takes the same shading as the white around it
              float shade = clamp(dot(c, vec3(0.3333)) / uWhite[i], 0.35, 1.0);
              vec3 e = mix(c, is.rgb * shade, is.a);
              // the shine sits on the cornea: it travels less than the iris
              vec2 sp = ir.xy + uShine[i].xy + o * 0.7;
              e += vec3(0.9) * exp(-dot(P - sp, P - sp) / (uShine[i].z * uShine[i].z)) * is.a * shade;
              c = mix(c, e, eyeM);
            }
          }
          // the light stays put while the head turns: the side turning away darkens a little
          vec2 hq = (P0 - uHeadC) / uHeadR;
          c *= 1.0 - uShade * clamp(hq.x, -1.0, 1.0) * smoothstep(1.0, 0.55, length(hq));
          // alpha holds the person mask: 1 = backdrop, ~0.5 = him (tools/segment.html)
          float back = smoothstep(0.62, 0.95, tx.a);
          // the sun and red rim light follow the lens tint
          // pure red-orange (sun, rim light) has little green next to red; skin keeps far more
          float gr = c.g / (c.r + 1e-4);
          float w = smoothstep(0.5, 0.3, gr) * smoothstep(0.04, 0.16, c.r) * back * uHue.w;
          c = mix(c, uHue.rgb * c.r * 1.15, w);
          c *= 1.18; // the texture is already linear; lift it a little for the tone mapper
          // the glasses on the skin: the frame's shadow and the light that came through the tinted lenses, cast a little
          // below (key light from above), softened like a real penumbra
          if (uLayer > 0.5 && uShadowK > 0.001) {
            vec2 su = gl_FragCoord.xy / uRes - uShadowOff;
            vec3 sh = vec3(0.0);
            for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++)
              sh += texture2D(uShadowTex, su + vec2(float(i), float(j)) * uShadowOff.y * 0.22).rgb;
            sh /= 25.0;
            c *= mix(vec3(1.0), sh, uShadowK);
          }
          c = c * vig + grain;
          // him only (person mask in alpha); the jacket layer is the part below the collar line
          float a = smoothstep(0.93, 0.66, tx.a);
          if (a < 0.995) {
            vec3 srgb = pow(max(tx.rgb, 0.0), vec3(1.0 / 2.2));
            float diff = distance(srgb, plate(P, 0.0));
            float keyed = smoothstep(0.05, 0.16, diff);
            a = max(a * keyed, smoothstep(0.35, 0.7, a) * keyed);
            a = mix(a, smoothstep(0.93, 0.66, tx.a), step(0.6, smoothstep(0.93, 0.66, tx.a)) * 0.5);
          }
          if (uLayer > 1.5) {
            float off = abs(P0.x - uCut.x) / uCut.z;
            float cut = uCut.y + uCut.z * 0.1 - uCut.z * 0.32 * smoothstep(0.32, 0.72, off);
            a *= smoothstep(cut - 6.0, cut + 6.0, P0.y);
          }
          float edge = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
          // background the head uncovered: the picture still has hair there, the pose does not
          a *= smoothstep(0.15, 0.45, HF.z);
          a *= uO * edge;
          if (a < 0.01) discard;
          gl_FragColor = vec4(max(c, 0.0), a);
        }`,
    });
    this.portrait = new THREE.Mesh(new THREE.PlaneGeometry(IA, 1), this.portraitMat);
    this.portrait.renderOrder = -10;
    this.faceGroup.add(this.portrait);
    // the head itself: the portrait again, moved by the learnt flow in the shader (person only, over the backdrop)
    this.headMat = new THREE.ShaderMaterial({
      uniforms: { ...this.portraitMat.uniforms, uLayer: { value: 1 } },
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: this.portraitMat.vertexShader,
      fragmentShader: this.portraitMat.fragmentShader,
    });
    const headMesh = new THREE.Mesh(this.portrait.geometry, this.headMat);
    headMesh.renderOrder = -9;
    headMesh.frustumCulled = false;
    this.faceGroup.add(headMesh);
    // jacket + collar: still, in front of the neck, so the chin can tuck behind it
    const jacketMat = new THREE.ShaderMaterial({
      uniforms: { ...this.portraitMat.uniforms, uLayer: { value: 2 } },
      vertexShader: this.portraitMat.vertexShader,
      fragmentShader: this.portraitMat.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const jacket = new THREE.Mesh(this.portrait.geometry, jacketMat);
    jacket.renderOrder = -8;
    jacket.position.z = 0.2;
    this.faceGroup.add(jacket);
    // worn glasses + their soft shadow on the face + an invisible head that hides the temples
    this.camera.add(this.wearHolder);
    this.wearHolder.add(this.wear.group);
    const shc = document.createElement('canvas');
    shc.width = 128;
    shc.height = 64;
    const sg = shc.getContext('2d')!;
    const sgr = sg.createRadialGradient(64, 32, 4, 64, 32, 60);
    sgr.addColorStop(0, 'rgba(0,0,0,0.75)');
    sgr.addColorStop(1, 'rgba(0,0,0,0)');
    sg.fillStyle = sgr;
    sg.fillRect(0, 0, 128, 64);
    this.wearShadow = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.75), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shc), transparent: true, depthWrite: false, opacity: 0.4 }));
    this.wearShadow.position.set(0, -0.09, -0.05);
    this.wearShadow.renderOrder = -6;
    this.wearHolder.add(this.wearShadow);
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshBasicMaterial({ colorWrite: false }));
    head.scale.set(0.7, 1.0, 1.08);
    head.position.set(0, -0.08, -1.12);
    head.renderOrder = -1;
    this.wearHolder.add(head);
    this.wearHolder.visible = false;
    this.faceGroup.visible = false;

    this.ride = new Ride(this.light);
    this.ride.scene.environment = this.studio.environment;
    this.ride.camera.add(this.pov.group);
    this.ride.scene.add(this.ride.camera);
    this.pov.group.position.set(0, -0.035, -0.3);
    this.pov.group.scale.setScalar(0.74);
    this.ride.hideInMirror.push(this.pov.group);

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
    // the ride seen through a real camera lens: speed blur towards the vanishing point, colour fringing at the edges,
    // flare ghosts from the sun (in the lens colour), vignette and grain
    this.look = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector3(0.5, 0.5, 0) }, uRush: { value: 0 }, uHue: { value: new THREE.Color(1, 0.3, 0.12) }, uT: { value: 0 }, uAsp: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 uSun; uniform float uRush; uniform vec3 uHue; uniform float uT; uniform float uAsp; varying vec2 vUv;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main(){
          vec2 c = vec2(0.5, 0.52);
          vec2 d = vUv - c;
          float r = length(d * vec2(uAsp, 1.0));
          // speed: radial blur grows with distance from the vanishing point
          float k = uRush * 0.045 * smoothstep(0.12, 0.7, r);
          vec3 col = vec3(0.0);
          for (int i = 0; i < 8; i++) { float f = 1.0 - k * float(i) / 7.0; col += texture2D(tDiffuse, c + d * f).rgb; }
          col /= 8.0;
          // lateral colour fringing at the edges (stronger at speed)
          float ca = (0.0012 + uRush * 0.0035) * r * r;
          col.r = mix(col.r, texture2D(tDiffuse, c + d * (1.0 + ca * 6.0)).r, 0.85);
          col.b = mix(col.b, texture2D(tDiffuse, c + d * (1.0 - ca * 6.0)).b, 0.85);
          // sun flare: ghosts along the line through the centre, in the lens colour, only while the sun is in view
          if (uSun.z > 0.0) {
            vec2 sv = uSun.xy - c;
            float fl = 0.0;
            for (int i = 1; i <= 4; i++) {
              vec2 g = c - sv * (float(i) * 0.38 - 0.25);
              float gr = length((vUv - g) * vec2(uAsp, 1.0));
              float sz = 0.018 + 0.022 * float(i);
              fl += smoothstep(sz, sz * 0.6, gr) * (0.09 / float(i)) + smoothstep(sz * 1.05, sz, gr) * 0.04;
            }
            float sr = length((vUv - uSun.xy) * vec2(uAsp, 1.0));
            float streak = exp(-abs(vUv.y - uSun.y) * 160.0) * exp(-abs(vUv.x - uSun.x) * 3.0) * 0.18;
            col += uHue * (fl + streak + exp(-sr * 9.0) * 0.12) * uSun.z;
          }
          // vignette + grain (after everything, like the sensor)
          col *= mix(1.0, smoothstep(1.05, 0.35, r), 0.55);
          col += (h(vUv * 917.0 + fract(uT) * 31.0) - 0.5) * 0.035 * (0.35 + dot(col, vec3(0.33)));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.look.enabled = false;
    this.composer.addPass(this.look);
    this.composer.addPass(new OutputPass());

    this.apply(config, true);
    // light sweep across the product lenses (screen-space band, studio only), on top of the glass shader
    const glassCompile = this.glasses.lensMat.onBeforeCompile.bind(this.glasses.lensMat);
    this.glasses.lensMat.onBeforeCompile = (sh, r) => {
      glassCompile(sh, r);
      sh.uniforms.uSweep = this.sweepU.uSweep;
      sh.uniforms.uRes = this.sweepU.uRes;
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform float uSweep; uniform vec2 uRes;\nvoid main() {')
        .replace('#include <opaque_fragment>', `float sw = gl_FragCoord.x / uRes.x + gl_FragCoord.y / uRes.y * 0.35 - uSweep;
          outgoingLight += vec3(1.0, 0.92, 0.85) * (smoothstep(0.045, 0.0, abs(sw)) * 1.6 + smoothstep(0.12, 0.0, abs(sw)) * 0.25);
          #include <opaque_fragment>`);
    };
    this.glasses.lensMat.customProgramCacheKey = () => 'ayn-sweep';
    addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
      if (e.pointerType === 'mouse') this.lastMove = performance.now();
    }, { passive: true });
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
      this.wear.build(m);
      if (!rebuild) this.kick = 1;
    }
    this.wear.setFinish(byId(finishes, c.finish));
    this.wear.setTint(byId(tints, c.tint));
    this.wear.setEngraving(c.engraving);
    this.hueTarget.set(...(SUN_HUE[c.tint] ?? SUN_HUE.ember));
    // the back light takes the sun's colour, so the frames are lit like the backdrop
    const sh = SUN_HUE[c.tint] ?? SUN_HUE.ember;
    this.rimTarget.setRGB(sh[0], sh[1], sh[2]);
    this.glasses.setFinish(byId(finishes, c.finish));
    this.pov.setFinish(byId(finishes, c.finish));
    this.glasses.setTint(byId(tints, c.tint));
    this.lensOpacity = 1;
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
    this.shadowRT.setSize(Math.max(4, Math.round(this.w / 3)), Math.max(4, Math.round(this.h / 3)));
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

  /** place the portrait to cover the screen and fit the worn glasses on the face */
  private heroPortrait(c: Want, t: number, dt: number): void {
    const vis = c.face * this.faceReady;
    this.faceGroup.visible = this.wearHolder.visible = vis > 0.01;
    this.pivot.visible = vis < 0.6;
    if (!this.faceGroup.visible) return;
    const D = 6;
    const hF = 2 * D * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const wF = hF * this.camera.aspect;
    const tall = this.camera.aspect < 1;
    // wide screens: cover; tall screens: smaller, at the top, copy underneath
    const S0 = tall ? Math.max(hF * 0.6, (wF * 1.25) / IA) : Math.max(hF, wF / IA) * 1.02;
    const z = c.zoom;
    const S = S0 * (1 + z * z * 2.2) * (1 + Math.sin(t * 0.4) * 0.004);
    const fe = FACE_POSE.eyes;
    // where the eyes should be on screen: as shot on wide screens, centred high on tall ones, centre when zooming in
    const tx0 = tall ? 0 : fe.x * S;
    const ty0 = tall ? hF * 0.27 : fe.y * S;
    let gx = lerp(tx0, 0, z) - fe.x * S + this.pointerS.x * -0.04 * (1 - z);
    let gy = lerp(ty0, hF * 0.04, z) - fe.y * S + this.pointerS.y * 0.025 * (1 - z);
    const mx = Math.max(0, (IA * S - wF) / 2);
    const my = Math.max(0, (S - hF) / 2);
    gx = THREE.MathUtils.clamp(gx, -mx, mx);
    if (!tall) gy = THREE.MathUtils.clamp(gy, -my, my);
    // breathing: a slow rise and fall
    this.faceGroup.position.set(gx, gy + Math.sin(t * 1.25) * 0.0022 * S, -D);
    this.faceGroup.scale.setScalar(S);
    this.portraitMat.uniforms.uO.value = Math.min(1, vis * 1.2);
    this.portraitMat.uniforms.uT.value = t;
    this.portraitMat.uniforms.uZoom.value = z;
    // where are his eyes on screen (NDC), and where is the pointer relative to them
    const ex = (gx + fe.x * S) / (wF / 2);
    const ey = (gy + fe.y * S) / (hF / 2);
    // what he looks at: a glance, the pointer, or (mouse resting / phones) his own little routine
    const now = performance.now();
    let gx2 = this.pointer.x;
    let gy2 = this.pointer.y;
    if (now < this.gaze.until) {
      gx2 = this.gaze.x;
      gy2 = this.gaze.y;
    } else if (now - this.lastMove > 2600) {
      const beat = Math.floor(t / 2.8) % 6;
      const spots: [number, number][] = [[ex, -ey], [this.rail.x, this.rail.y], [ex, -ey], [-0.55, -0.15], [ex + 0.35, -ey - 0.25], [this.rail.x - 0.3, this.rail.y]];
      [gx2, gy2] = spots[beat];
    }
    const hold = 1 - Math.min(1, c.lift * 1.5);
    // where he wants to look, as angles (rad, x right, y down)
    const tgx = THREE.MathUtils.clamp((gx2 - ex) * 0.9, -1, 1) * 0.62 * hold;
    const tgy = THREE.MathUtils.clamp((gy2 + ey) * 1.1, -0.7, 1) * 0.5 * hold;
    // eyes: real eyes jump (20-70 ms) and hold, they never glide; tiny corrective jumps now and then
    const g = this.gz;
    const err = Math.hypot(tgx - g.toX, tgy - g.toY);
    if ((err > 0.045 && t - g.t0 > g.dur + 0.05) || t > g.next) {
      const micro = err <= 0.045;
      g.fromX = g.x;
      g.fromY = g.y;
      g.toX = tgx + (micro ? (Math.random() - 0.5) * 0.035 : 0);
      g.toY = tgy + (micro ? (Math.random() - 0.5) * 0.025 : 0);
      const amp = Math.hypot(g.toX - g.fromX, g.toY - g.fromY);
      g.t0 = t;
      g.dur = 0.02 + amp * 0.09;
      g.next = t + 0.6 + Math.random() * 2.2;
      // big gaze shifts often come with a blink
      if (amp > 0.3 && Math.random() < 0.4) this.blink(t);
    }
    const se = 1 - Math.pow(1 - Math.min(1, (t - g.t0) / g.dur), 3);
    g.x = lerp(g.fromX, g.toX, se);
    g.y = lerp(g.fromY, g.toY, se);
    // head (degrees, x = nod down +, y = turn right +): follows the eyes on a soft spring, takes a share of the turn,
    // and drifts a little on its own; the eyes counter-rotate so the gaze stays on target while it catches up
    const DEG = 180 / Math.PI;
    // asked for less motion: the head barely turns (the eyes still follow, and he still blinks)
    const calm = REDUCED ? 0.3 : 1;
    const pp = this.puppet;
    let ty = (THREE.MathUtils.clamp(g.toX * DEG * 0.5, -15, 15) + noise(t * 0.31) * 1.3) * calm;
    let tp = (THREE.MathUtils.clamp(g.toY * DEG * 0.55, -7, 17) + noise(t * 0.23 + 7.3) * 0.9) * calm;
    if (pp) {
      // he copies the visitor: their head drives his (a stiffer spring, so it feels live), their eyes his eyes
      ty = THREE.MathUtils.clamp(pp.yaw, -15, 15);
      tp = THREE.MathUtils.clamp(pp.pitch, -7, 17);
      g.x = pp.gx + this.headP.y / DEG;
      g.y = pp.gy + this.headP.x / DEG;
    }
    const K = pp ? 40 : 9;
    const C = 2 * Math.sqrt(K) * 0.92;
    this.headV.x += ((tp - this.headP.x) * K - this.headV.x * C) * dt;
    this.headV.y += ((ty - this.headP.y) * K - this.headV.y * C) * dt;
    this.headP.addScaledVector(this.headV, dt);
    // dev only: window.__face = { yaw, pitch, gx, gy, blink, smile, brow } pins the pose (screenshots / tuning)
    const ov = import.meta.env.DEV ? (window as unknown as { __face?: Record<string, number> }).__face : undefined;
    if (ov) {
      this.headP.set(ov.pitch ?? 0, ov.yaw ?? 0);
      g.x = (ov.gx ?? 0) + this.headP.y / DEG;
      g.y = (ov.gy ?? 0) + this.headP.x / DEG;
    }
    const lpYaw = this.headP.y * LP_YAW;
    const lpPitch = this.headP.x * LP_PITCH;
    const cell = poseCell(lpYaw, lpPitch);
    (this.portraitMat.uniforms.uPose.value as THREE.Vector2).copy(cell);
    const eyeX = g.x - this.headP.y / DEG;
    const eyeY = g.y - this.headP.x / DEG;
    const look = this.portraitMat.uniforms.uLook.value as THREE.Vector2;
    look.set(THREE.MathUtils.clamp(2 * Math.sin(eyeX), -1.15, 1.15), THREE.MathUtils.clamp(1.5 * Math.sin(eyeY), -0.6, 0.85));
    this.portraitMat.uniforms.uShade.value = this.headP.y * LP_YAW * SHADE_PER_DEG;
    // expressions: a soft smile (more when he holds the glasses up), brows lift when a new frame lands
    const ex2 = this.portraitMat.uniforms.uExpr.value as THREE.Vector2;
    ex2.set(damp(ex2.x, 0.25 + c.lift * 0.45 + this.cheer * 0.55, this.cheer > ex2.x ? 3 : 1.5, dt), Math.sin(Math.min(1, this.kick) * Math.PI) * 0.9);
    this.portraitMat.uniforms.uSmile.value = 0;
    // a calm breath every ~4.6 s: quicker in, slower out, a short rest at the bottom
    {
      const ph = (t / 4.6) % 1;
      const br = ph < 0.4 ? Math.sin((ph / 0.4) * Math.PI * 0.5) : ph < 0.9 ? Math.cos(((ph - 0.4) / 0.5) * Math.PI * 0.5) : 0;
      this.portraitMat.uniforms.uBreath.value = br * br * (3 - 2 * br) * 2.6;
    }
    // blinks: at random (2-6 s), now and then a double; fast down, slower up
    if (pp) this.nextBlink = t + 1; // their blinks, not his
    else if (t > this.nextBlink) this.blink(t);
    const bt = t - this.blinkT;
    const lid = (x: number) => (x < 0 ? 0 : x < 0.07 ? x / 0.07 : x < 0.1 ? 1 : x < 0.27 ? 1 - ((x - 0.1) / 0.17) ** 0.7 : 0);
    this.portraitMat.uniforms.uBlink.value = ov?.blink ?? Math.max(lid(bt), this.blinkTwice ? lid(bt - 0.3) : 0);
    if (pp && !ov) {
      this.portraitMat.uniforms.uBlink.value = Math.max(this.portraitMat.uniforms.uBlink.value as number, pp.blink);
      ex2.set(damp(ex2.x, 0.15 + pp.smile * 0.85, 12, dt), Math.max(ex2.y, pp.brow));
    }
    if (ov) ex2.set(ov.smile ?? ex2.x, ov.brow ?? 0);
    if (import.meta.env.DEV) this.wear.group.visible = !ov?.bare;
    (this.portraitMat.uniforms.uHue.value as THREE.Vector4).lerp(this.hueTarget, 1 - Math.exp(-3 * dt));

    // on the face
    const fp = FACE_POSE;
    // the glasses ride on the head: position and rotation both come from points followed through the same flow that
    // moves the face (tools/build-flow.py), so they cannot slide or turn against it
    const [rp, ry] = gridLerp(cell, (k) => [GRID.rot[k][0], GRID.rot[k][1]]);
    const [rr] = gridLerp(cell, (k) => [GRID.rot[k][2], 0]);
    const hrot = new THREE.Quaternion().setFromEuler(new THREE.Euler(rp, ry, rr, 'YXZ'));
    const hc = HEAD_C;
    const [mx0, my0] = gridLerp(cell, (k) => GRID.track[k].eyes as [number, number]);
    const local = fp.pos.clone().sub(hc).applyQuaternion(hrot).add(hc);
    local.x = fp.pos.x + mx0 / FACE.h;
    local.y = fp.pos.y - my0 / FACE.h;
    const onPos = new THREE.Vector3(gx + local.x * S, gy + local.y * S, -D + local.z * S);
    // the face is a flat picture at depth D, the glasses sit in front of it: slide them along the camera ray
    // (and shrink them) so they land on the same spot of the picture
    const persp = -onPos.z / D;
    onPos.x *= persp;
    onPos.y *= persp;
    const onScale = fp.s * S * persp;
    const L = Math.max(0, c.lift);
    const k = Math.sin(this.kick * Math.PI);
    const L1 = Math.min(1, L);
    const e = L1 * L1 * (3 - 2 * L1);
    // held up in front of the camera
    const m = byId(models, this.config.model);
    const cx = m.bridge / 2 + m.lens.w + m.rim * 1.2;
    const upPos = new THREE.Vector3(0, -0.02, -2.6);
    const pos = onPos.lerp(upPos, e);
    let scl = lerp(onScale, 1, e);
    const q = hrot.clone().multiply(fp.q.clone()).slerp(new THREE.Quaternion(), e);
    q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(e * Math.PI) * 0.35, Math.sin(e * Math.PI) * -0.6, Math.sin(e * Math.PI) * 0.12)));
    // new frame: it lifts off the nose a touch and settles back (no spinning through his head)
    q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-k * 0.22, 0, 0)));
    pos.add(new THREE.Vector3(0, k * 0.05 * onScale, k * 0.12 * onScale).multiplyScalar(1 - e));
    // then into one lens
    if (L > 1) {
      const d = Math.min(1, L - 1);
      const de = d * d * (3 - 2 * d);
      pos.set(-cx * de, -0.02 * (1 - de), lerp(-2.6, -0.3, de));
      scl = 1;
    }
    this.wearHolder.position.copy(pos);
    this.wearHolder.quaternion.copy(q);
    this.wearHolder.scale.setScalar(scl);
    (this.wearShadow.material as THREE.MeshBasicMaterial).opacity = 0.4 * (1 - e) * vis;
    this.wear.lensMat.opacity = this.lensOpacity;
    this.wear.tintAmount = this.lensOpacity;
    this.wear.showTemples(c.lift > 0.7 && this.want.lift > 0.5);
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
    this.cur.lift = 1.35;
    this.cur.face = 0;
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
    for (const key of ['shiftX', 'shiftY', 'dist', 'rotY', 'rotX', 'explode', 'fold', 'parallax', 'engraveView', 'spin', 'sun', 'offX', 'offY', 'zoom'] as const) c[key] = this.snap ? w[key] : damp(c[key], w[key], k, dt);
    c.dragY = damp(c.dragY, w.dragY, 9, dt);
    c.dragX = damp(c.dragX, w.dragX, 9, dt);
    c.ride = damp(c.ride, w.ride, 8, dt);
    c.lift = this.snap ? w.lift : damp(c.lift, w.lift, 3.2, dt);
    // the portrait fades in gently but leaves quickly (never lingers over the craft section)
    c.face = this.snap || w.face < c.face - 0.5 ? w.face : damp(c.face, w.face, w.face > c.face ? 4 : 14, dt);
    this.kick = damp(this.kick, 0, 2.6, dt);
    c.speed = damp(c.speed, w.speed, 3, dt);
    this.pointerS.lerp(this.pointer, 1 - Math.exp(-4 * dt));

    if (w.mode === 'ride') {
      const r = this.ride;
      // leaving Amman for Wadi Rum: in over the 2nd beat's end, full desert at "Built for the Wadi Rum sun"
      r.desert = THREE.MathUtils.smoothstep(c.ride, 0.44, 0.6);
      r.update(dt, c.speed, this.pointerS.x, this.pointerS.y, -this.pointerS.x * 0.04);
      this.cmp.enabled = w.compare >= 0;
      this.cmp.uniforms.uSplit.value = w.compare;
      {
        const L = this.look.uniforms;
        this.look.enabled = true;
        // the sun sits in the sky shader at this direction; project it to the screen
        const sp = r.camera.position.clone().add(new THREE.Vector3(0.18, 0.06, -1).normalize().multiplyScalar(500)).project(r.camera);
        const on = sp.z < 1 ? THREE.MathUtils.clamp(1.2 - Math.max(Math.abs(sp.x), Math.abs(sp.y)), 0, 1) : 0;
        (L.uSun.value as THREE.Vector3).set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5, on);
        L.uRush.value = THREE.MathUtils.clamp((c.speed - 40) / 90, 0, 1);
        (L.uHue.value as THREE.Color).setRGB(this.hueTarget.x, this.hueTarget.y, this.hueTarget.z);
        L.uT.value = performance.now() / 1000;
        L.uAsp.value = this.w / Math.max(1, this.h);
      }
      this.renderPass.scene = r.scene;
      this.renderPass.camera = r.camera;
      this.bloom.strength = 0.55 + Math.max(0, c.speed - 60) / 120;
      this.bloom.threshold = 0.88;
      this.bloom.radius = 0.35;
      this.renderer.toneMappingExposure = 0.92;
      r.renderMirrors(this.renderer);
      this.composer.render();
      return;
    }

    // studio
    this.look.enabled = false;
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
    this.rim.color.lerp(this.rimTarget, 1 - Math.exp(-3 * dt));
    this.sunMat.uniforms.uO.value = c.sun;
    (this.sunMat.uniforms.uC1.value as THREE.Color).lerp(this.sunTarget[0], 1 - Math.exp(-3 * dt));
    (this.sunMat.uniforms.uC2.value as THREE.Color).lerp(this.sunTarget[1], 1 - Math.exp(-3 * dt));
    this.sunMat.uniforms.uT.value = t;
    this.sun.visible = c.sun > 0.01;
    this.heroPortrait(c, t, dt);
    this.cmp.enabled = false;
    this.renderPass.scene = this.studio;
    this.renderPass.camera = this.camera;
    this.bloom.strength = 0.28;
    this.bloom.threshold = 0.92;
    this.bloom.radius = 0.5;
    this.renderer.toneMappingExposure = 1.05;
    if (this.millRun) this.millStep();
    this.renderGlassShadow();
    this.composer.render();
  }

  // ---- "made for you": a short milling moment on the configured glasses ----
  private millRun: { t0: number; done: () => void; onPolish: () => void; polish: boolean; mats: THREE.Material[]; extra: THREE.Mesh[]; spawn: number; x0: number; x1: number } | null = null;
  private millPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  private millU = { uX: { value: 0 }, uW: { value: 0.01 }, uK: { value: 1 }, uC1: { value: new THREE.Color('#fff2dc') }, uC2: { value: new THREE.Color('#ff6a1a') }, uA: { value: 0.35 } };
  private millRaw: THREE.ShaderMaterial | null = null;
  private millGlow: THREE.ShaderMaterial | null = null;
  private millPts: THREE.Points | null = null;
  private millPos = new Float32Array(60 * 3);
  private millCol = new Float32Array(60 * 3);
  private millVel = new Float32Array(60 * 3);
  private millLife = new Float32Array(60);
  private millSamples = new Float32Array(0);
  private millSpan = 1;
  private millHead = 0;

  /** plays the cut + polish on the studio glasses; resolves when finished. onPolish fires when the polish starts. */
  mill(onPolish: () => void): Promise<void> {
    if (this.millRun || this.want.mode !== 'studio') return Promise.resolve();
    return new Promise((resolve) => {
      const g = this.glasses.group;
      g.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(g);
      const span = Math.max(0.2, box.max.x - box.min.x);
      this.millSpan = span;
      if (!this.millRaw) {
        const vs = 'varying vec3 vW; varying vec3 vN; void main(){ vW=(modelMatrix*vec4(position,1.)).xyz; vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }';
        this.millRaw = new THREE.ShaderMaterial({
          uniforms: this.millU,
          vertexShader: vs,
          fragmentShader: 'uniform float uX; uniform float uA; varying vec3 vW; varying vec3 vN; void main(){ if(vW.x<uX) discard; float l=0.5+0.5*abs(normalize(vN).z); gl_FragColor=vec4(vec3(0.6,0.62,0.64)*l,uA); }',
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        this.millGlow = new THREE.ShaderMaterial({
          uniforms: this.millU,
          vertexShader: vs,
          fragmentShader:
            'uniform float uX; uniform float uW; uniform float uK; uniform vec3 uC1; uniform vec3 uC2; varying vec3 vW; varying vec3 vN; void main(){ float d=(vW.x-uX)/uW; float a=exp(-d*d); float core=exp(-d*d*9.); gl_FragColor=vec4(mix(uC2,uC1,core),clamp(a*uK,0.,1.)); }',
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this.millPos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(this.millCol, 3));
        this.millPts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.014, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
        this.millPts.frustumCulled = false;
      }
      const raw = this.millRaw!;
      const glow = this.millGlow!;
      const mats = new Set<THREE.Material>();
      const extra: THREE.Mesh[] = [];
      const pts: number[] = [];
      const v = new THREE.Vector3();
      g.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
        const m = o.material as THREE.Material;
        mats.add(m);
        if (o.renderOrder !== 0 || m.transparent || m === this.glasses.edgeMat) return;
        const a = new THREE.Mesh(o.geometry, raw);
        const b = new THREE.Mesh(o.geometry, glow);
        a.renderOrder = 1;
        b.renderOrder = 4;
        a.frustumCulled = b.frustumCulled = false;
        o.add(a, b);
        extra.push(a, b);
        const pa = o.geometry.getAttribute('position');
        const step = Math.max(1, Math.floor(pa.count / 60));
        for (let i = 0; i < pa.count; i += step) {
          v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld);
          pts.push(v.x, v.y, v.z);
        }
      });
      // samples sorted by x: sparks are born on the real frame where the cut is
      const n = pts.length / 3;
      const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => pts[i * 3] - pts[j * 3]);
      this.millSamples = new Float32Array(n * 3);
      order.forEach((k, i) => this.millSamples.set([pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]], i * 3));
      for (const m of mats) {
        m.clippingPlanes = [this.millPlane];
        m.needsUpdate = true;
      }
      this.renderer.localClippingEnabled = true;
      this.millLife.fill(0);
      this.millPos.fill(1e4);
      this.millCol.fill(0);
      this.studio.add(this.millPts!);
      const x0 = box.min.x - span * 0.04;
      const x1 = box.max.x + span * 0.04;
      this.millU.uX.value = x0;
      this.millPlane.constant = x0;
      this.millRun = { t0: performance.now(), done: resolve, onPolish, polish: false, mats: [...mats], extra, spawn: 0, x0, x1 };
    });
  }

  private millStep(): void {
    const r = this.millRun!;
    const t = (performance.now() - r.t0) / 1000;
    const U = this.millU;
    const span = this.millSpan;
    const dt = Math.min(this.clock.getDelta(), 1 / 20) || 1 / 60;
    if (t < 1.6) {
      const k = t / 1.6;
      const e = k * k * (3 - 2 * k);
      const x = r.x0 + (r.x1 - r.x0) * e;
      U.uX.value = x;
      this.millPlane.constant = x;
      U.uW.value = span * 0.012;
      U.uK.value = 1.4;
      // sparks: ~130/s from random points of the real frame near the cut
      r.spawn += dt * 130;
      const S = this.millSamples;
      const n = S.length / 3;
      while (r.spawn >= 1 && n > 0) {
        r.spawn -= 1;
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (S[mid * 3] < x) lo = mid + 1;
          else hi = mid;
        }
        const j = Math.min(n - 1, Math.max(0, lo + Math.floor((Math.random() - 0.5) * 24))) * 3;
        const i = this.millHead;
        this.millHead = (i + 1) % 60;
        this.millPos[i * 3] = x;
        this.millPos[i * 3 + 1] = S[j + 1];
        this.millPos[i * 3 + 2] = S[j + 2];
        this.millVel[i * 3] = (Math.random() - 0.25) * 0.5 * span;
        this.millVel[i * 3 + 1] = (Math.random() * 0.7 - 0.1) * span;
        this.millVel[i * 3 + 2] = Math.random() * 0.5 * span;
        this.millLife[i] = 0.25 + Math.random() * 0.3;
      }
    } else {
      if (!r.polish) {
        r.polish = true;
        r.onPolish();
        for (const m of r.mats) m.clippingPlanes = null;
        this.millPlane.constant = 1e4;
        for (const m of r.mats) m.needsUpdate = true;
        this.renderer.localClippingEnabled = false;
        for (const m of r.extra) if (m.material === this.millRaw) m.visible = false;
        U.uC1.value.set('#fffaf0');
        U.uC2.value.set('#fff0d8');
        U.uW.value = span * 0.13;
      }
      const k = Math.min(1, (t - 1.6) / 0.8);
      U.uX.value = r.x0 + (r.x1 - r.x0) * (k * k * (3 - 2 * k));
      U.uK.value = 0.3 * Math.sin(Math.PI * k);
    }
    // particles
    for (let i = 0; i < 60; i++) {
      const L = this.millLife[i];
      if (L <= 0) {
        this.millCol[i * 3] = this.millCol[i * 3 + 1] = this.millCol[i * 3 + 2] = 0;
        continue;
      }
      this.millLife[i] = L - dt;
      this.millVel[i * 3 + 1] -= 2.2 * span * dt;
      this.millPos[i * 3] += this.millVel[i * 3] * dt;
      this.millPos[i * 3 + 1] += this.millVel[i * 3 + 1] * dt;
      this.millPos[i * 3 + 2] += this.millVel[i * 3 + 2] * dt;
      const f = Math.max(0, L / 0.5);
      this.millCol[i * 3] = f;
      this.millCol[i * 3 + 1] = f * (0.45 + 0.5 * f);
      this.millCol[i * 3 + 2] = f * f * 0.5;
    }
    const pg = this.millPts!.geometry;
    pg.attributes.position.needsUpdate = true;
    pg.attributes.color.needsUpdate = true;
    if (t >= 2.4) {
      for (const m of r.extra) m.parent?.remove(m);
      this.studio.remove(this.millPts!);
      this.millRun = null;
      r.done();
    }
  }

  private renderGlassShadow(): void {
    const U = this.portraitMat.uniforms;
    const on = this.wearHolder.visible && this.wear.group.visible && this.cur.face > 0.01;
    U.uShadowK.value = on ? 0.5 * Math.min(1, this.cur.face) * (1 - Math.min(1, this.cur.lift)) : 0;
    if (!on) return;
    const r = this.renderer;
    // lens shadow = the light it lets through: its tint, a little lifted by sky light that gets around it
    this.shadowLens.color.copy(this.wear.tintBase).multiplyScalar(0.7).addScalar(0.3);
    this.shadowSwap.clear();
    this.wear.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      this.shadowSwap.set(o, o.material);
      if (o.renderOrder === 2 || o.material === this.wear.edgeMat) o.visible = false;
      else o.material = o.renderOrder === 3 ? this.shadowLens : this.shadowFrame;
    });
    const prevRT = r.getRenderTarget();
    const prevC = r.getClearColor(this.shadowPrevC);
    const prevA = r.getClearAlpha();
    const prevTM = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    r.setRenderTarget(this.shadowRT);
    r.setClearColor(0xffffff, 1);
    r.clear();
    r.render(this.wear.group, this.camera);
    r.setRenderTarget(prevRT);
    r.setClearColor(prevC, prevA);
    r.toneMapping = prevTM;
    for (const [m, mat] of this.shadowSwap) {
      m.material = mat;
      if (m.renderOrder === 2 || mat === this.wear.edgeMat) m.visible = true;
    }
    U.uShadowTex.value = this.shadowRT.texture;
    (U.uRes.value as THREE.Vector2).set(r.domElement.width, r.domElement.height);
    // light from above and slightly to his right: the shadow falls ~1.6% of the screen lower
    (U.uShadowOff.value as THREE.Vector2).set(-0.004, 0.016);
  }
}
