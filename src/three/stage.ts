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
import { FACE } from './face';
import { HEAD } from './head-mesh';
import manUrl from '../assets/hero-man.webp';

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
const EYES = ([[33, 133, 159, 145, 468, 469, 471], [263, 362, 386, 374, 473, 474, 476]] as const).map(([c1, c2, up, lo, ic, i1, i2]) => {
  const a = px(c1), b = px(c2), u = px(up), l = px(lo), iris = px(ic);
  return {
    c: new THREE.Vector2((a.x + b.x) / 2, (u.y + l.y) / 2),
    ab: new THREE.Vector2(Math.abs(a.x - b.x) * 0.47, Math.abs(l.y - u.y) * 0.56),
    iris: new THREE.Vector3(iris.x, iris.y, px(i1).distanceTo(px(i2)) / 2),
  };
});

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
  private headP = new THREE.Vector2();
  private rim!: THREE.DirectionalLight;
  private rimTarget = new THREE.Color('#ff4a2a');
  private sac = new THREE.Vector2();
  private sacT = 0;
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
    const tex = new THREE.TextureLoader().load(manUrl, () => (this.faceReady = 1));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.portraitMat = new THREE.ShaderMaterial({
      transparent: false,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        map: { value: tex }, uO: { value: 0 }, uT: { value: 0 }, uHue: { value: new THREE.Vector4(1, 0.3, 0.12, 0) }, uZoom: { value: 0 },
        uSize: { value: new THREE.Vector2(FACE.w, FACE.h) },
        uEyeC: { value: EYES.map((e) => e.c) }, uEyeAB: { value: EYES.map((e) => e.ab) }, uIris: { value: EYES.map((e) => e.iris) },
        uLook: { value: new THREE.Vector2() }, uBlink: { value: 0 },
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
        // head nod (x = pitch, down +) and turn (y = yaw, right +): find where a pixel on the rotated head sphere came from
        vec2 sphereSrc(vec2 P, out float w){
          vec2 u = (P - uHeadC) / uHeadR;
          float r2 = dot(u, u);
          w = smoothstep(1.0, 0.78, sqrt(r2));
          if (r2 >= 1.0) return P;
          float z = sqrt(1.0 - r2);
          float ca = cos(uHead.x), sa = sin(uHead.x), cb = cos(uHead.y), sb = sin(uHead.y);
          // undo yaw, then undo pitch (image y points down)
          float x1 = u.x * cb - z * sb; float z1 = u.x * sb + z * cb;
          float y2 = u.y * ca - z1 * sa;
          return uHeadC + vec2(x1, y2) * uHeadR;
        }
        vec2 headSrc(vec2 P){
          float w; vec2 s = sphereSrc(P, w);
          vec2 src = mix(P, s, w);
          // the neck bends: carry the chin's movement down to the collar
          if (P.y > uNeck.x) {
            vec2 pc = vec2(P.x, uHeadC.y + uHeadR.y * 0.8);
            float wc; vec2 sc = sphereSrc(pc, wc);
            float k = smoothstep(uNeck.y, uNeck.x, P.y) * smoothstep(uHeadR.x * 0.75, uHeadR.x * 0.35, abs(P.x - uHeadC.x));
            src += (sc - pc) * wc * k * (1.0 - w);
          }
          return src;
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
          // sample where the content came from: head rotation, then the smile
          vec2 P = headSrc(P0);
          P -= smileDisp(P);
          vec4 tx = texture2D(map, vec2(P.x, uSize.y - P.y) / uSize);
          vec3 c = tx.rgb;
          // eyes: inside each eye opening the iris slides, the white fills in behind it
          for (int i = 0; i < 2; i++) {
            vec2 q = (P - uEyeC[i]) / uEyeAB[i];
            float inside = smoothstep(1.0, 0.82, length(q));
            if (inside <= 0.0) continue;
            vec3 ir = uIris[i];
            vec2 o = uLook * vec2(ir.z * 0.7, ir.z * 0.42);
            vec3 white = mix(tex(vec2(uEyeC[i].x - uEyeAB[i].x * 0.72, ir.y)), tex(vec2(uEyeC[i].x + uEyeAB[i].x * 0.72, ir.y)), 0.5);
            float nowIris = smoothstep(ir.z + 0.8, ir.z - 0.8, distance(P, ir.xy + o));
            float wasIris = smoothstep(ir.z + 1.5, ir.z - 0.5, distance(P, ir.xy));
            vec3 e = mix(c, white, wasIris);
            e = mix(e, tex(P - o), nowIris);
            // blink: the upper lid sweeps down
            vec3 lid = tex(vec2(uEyeC[i].x, uEyeC[i].y - uEyeAB[i].y * 1.9)) * 0.85;
            // upper lid follows the gaze down, and blinks
            float shut = smoothstep(-1.0 + 2.2 * max(uBlink, max(0.0, uLook.y) * 0.5) + 0.06, -1.0 + 2.2 * max(uBlink, max(0.0, uLook.y) * 0.5) - 0.06, q.y);
            e = mix(e, lid, shut);
            c = mix(c, e, inside);
          }
          // alpha holds the person mask: 1 = backdrop, ~0.5 = him (tools/segment.html)
          float back = smoothstep(0.62, 0.95, tx.a);
          // the sun and red rim light follow the lens tint
          // pure red-orange (sun, rim light) has little green next to red; skin keeps far more
          float gr = c.g / (c.r + 1e-4);
          float w = smoothstep(0.5, 0.3, gr) * smoothstep(0.04, 0.16, c.r) * back * uHue.w;
          c = mix(c, uHue.rgb * c.r * 1.15, w);
          c *= 1.18; // the texture is already linear; lift it a little for the tone mapper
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
          a *= uO * edge;
          if (a < 0.01) discard;
          gl_FragColor = vec4(max(c, 0.0), a);
        }`,
    });
    this.portrait = new THREE.Mesh(new THREE.PlaneGeometry(IA, 1), this.portraitMat);
    this.portrait.renderOrder = -10;
    this.faceGroup.add(this.portrait);
    // the head itself: a real 3D mesh (tools/build-head.mjs) textured with the portrait, so it can nod and turn
    const nv = HEAD.v.length / 4;
    const pos = new Float32Array(nv * 3);
    const uvs = new Float32Array(nv * 2);
    const wts = new Float32Array(nv);
    for (let i = 0; i < nv; i++) {
      const [x, y, z, w] = HEAD.v.slice(i * 4, i * 4 + 4);
      pos.set([(x / FACE.w - 0.5) * IA, 0.5 - y / FACE.h, z / FACE.h], i * 3);
      uvs.set([x / FACE.w, 1 - y / FACE.h], i * 2);
      wts[i] = w;
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    hg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    hg.setAttribute('aW', new THREE.BufferAttribute(wts, 1));
    hg.setIndex(HEAD.i);
    this.headMat = new THREE.ShaderMaterial({
      uniforms: { ...this.portraitMat.uniforms, uLayer: { value: 1 }, uRot: { value: new THREE.Matrix3() }, uC: { value: HEAD_C } },
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute float aW; uniform mat3 uRot; uniform vec3 uC; varying vec2 vUv;
        void main(){ vec3 p = position; p = mix(p, uC + uRot * (p - uC), aW); vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: this.portraitMat.fragmentShader,
    });
    const headMesh = new THREE.Mesh(hg, this.headMat);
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
    const lx = THREE.MathUtils.clamp((gx2 - ex) * 0.9, -1, 1);
    const ly = THREE.MathUtils.clamp((-gy2 - ey) * 1.1, -1, 1);
    // he looks at the pointer: eyes first, the head follows on the neck
    const hold = 1 - Math.min(1, c.lift * 1.5);
    const look = this.portraitMat.uniforms.uLook.value as THREE.Vector2;
    // tiny quick eye jumps every second or two, like real eyes
    if (t > this.sacT) {
      this.sacT = t + 0.9 + Math.random() * 1.8;
      this.sac.set((Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.1);
    }
    look.x = damp(look.x, lx * hold + this.sac.x, 14, dt);
    look.y = damp(look.y, THREE.MathUtils.clamp(-ly * 1.2, -0.6, 1) * hold + this.sac.y, 14, dt);
    // head: a soft spring towards the pointer. Nods down a lot (towards the frames rail), up a little, turns a little
    // keep the head inside the range one picture can honestly show; the eyes do the rest
    const tp = THREE.MathUtils.clamp(-ly * 0.24, -0.08, 0.24) * hold + Math.sin(t * 0.6) * 0.008;
    const ty = THREE.MathUtils.clamp(lx * 0.26, -0.26, 0.26) * hold + Math.sin(t * 0.37) * 0.01;
    const K = 12;
    const C = 2 * Math.sqrt(K) * 0.95;
    this.headV.x += ((tp - this.headP.x) * K - this.headV.x * C) * dt;
    this.headV.y += ((ty - this.headP.y) * K - this.headV.y * C) * dt;
    this.headP.addScaledVector(this.headV, dt);
    (this.portraitMat.uniforms.uHead.value as THREE.Vector2).set(0, 0);
    const hq = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.headP.x, this.headP.y, -this.headP.y * 0.3, 'YXZ'));
    (this.headMat.uniforms.uRot.value as THREE.Matrix3).setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(hq));
    this.portraitMat.uniforms.uSmile.value = damp(this.portraitMat.uniforms.uSmile.value, 0.85 + c.lift * 0.4, 1.5, dt);
    // a blink every few seconds (double blink now and then)
    const bp = t % 4.7;
    const bl = (x: number) => Math.max(0, 1 - Math.abs(x) / 0.075);
    this.portraitMat.uniforms.uBlink.value = bl(bp - 0.1) + (Math.floor(t / 4.7) % 3 === 2 ? bl(bp - 0.38) : 0);
    (this.portraitMat.uniforms.uHue.value as THREE.Vector4).lerp(this.hueTarget, 1 - Math.exp(-3 * dt));

    // on the face
    const fp = FACE_POSE;
    // the glasses ride on the head: rotate them about the head sphere's centre, like the picture
    const hrot = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.headP.x, this.headP.y, -this.headP.y * 0.3, 'YXZ'));
    const hc = HEAD_C;
    const local = fp.pos.clone().sub(hc).applyQuaternion(hrot).add(hc);
    const onPos = new THREE.Vector3(gx + local.x * S, gy + local.y * S, -D + local.z * S);
    const onScale = fp.s * S;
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
      r.update(dt, c.speed, this.pointerS.x, this.pointerS.y, -this.pointerS.x * 0.04);
      this.cmp.enabled = w.compare >= 0;
      this.cmp.uniforms.uSplit.value = w.compare;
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
    this.composer.render();
  }
}
