// A real 3D head for the hero (test: ?hero=walter). The head and neck bend from the collar in the vertex shader (the
// shoulders stay put), the frames ride on the same bend, so they cannot slide on the face.
import * as THREE from 'three';
import { PRODUCTS } from '../products';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

const BASE = `${import.meta.env.BASE_URL}models/walter/`;
/** the Blender-made shoulders (shoulders.glb): off, a plain shape does not match the photo scan */
const SHOULDERS = false;
/** heights in the Blender scene (m) of: the scan's cut collar band (it fades out over the shoulders), the shoulders' bottom fade */
const SEAM = { lensZ: 0.5174, seam: [-0.005, 0.028], bottom: [-1.2, -0.72], shade: [-1.2, -0.05] };

/** frames he can wear; fit = nudges after the automatic fit (units: frame widths) */
export const WALTER_FRAMES = PRODUCTS.map((p) => ({ id: p.id, file: '../frames/' + p.file, name: p.name, fit: p.fit }));

/** the chest (normalised y): darkens from shade1 down to shade0, fades out from fade1 down to fade0 */
/** the jaw's shadow on the neck: darkest at y[0] (under the jaw), gone by y[1] (normalised y) */
const NECK_SHADE = [-0.74, -0.98];
const BUST = { shade0: -3.0, shade1: -1.4, fade0: -3.1, fade1: -2.3 };
/** phones: the copy sits over his chest, so it darkens and fades out much sooner */
const BUST_TALL = { shade0: -1.5, shade1: -0.85, fade0: -1.75, fade1: -1.05 };

const ORIGINAL_GLASSES = ['Frame', 'LensL', 'LensR', 'Nosepad', 'TempleL', 'TempleR'];

/** where the neck bends (units: his own glasses' width = 1, eyes at y 0, glasses front at z 0) */
// two joints, like a real neck: the head nods at the top of the spine (level with the ear lobes, well behind the face;
// the boundary slants down towards the face so the whole jaw rides with the skull),
// the neck flexes a little at its base; the shoulders and chest never move. y: chin about -0.55, collar about -0.85.
export const NECK = {
  head: { pivot: new THREE.Vector3(0, -0.3, -0.62), from: -0.9, to: -0.62, slope: 0.42, z0: -0.1 },
  base: { pivot: new THREE.Vector3(0, -0.95, -0.5), from: -1.0, to: -0.62 },
};

/** eye rig (units: frame widths; a real eyeball is 24 mm, a frame about 140 mm) */
/** his eye openings, found with MediaPipe face landmarks on a front render (corners, lids, iris; normalised units) */
const EYES_AT = [
  { c: [-0.197, 0.038], iris: [-0.215, 0.041], ab: [0.076, 0.026] },
  { c: [0.211, 0.043], iris: [0.219, 0.046], ab: [0.08, 0.027] },
] as const;
const EYE = { r: 0.095, dx: 0, dy: 0.05, depth: -0.008, cut: [0.062, 0.026] as const, lidOpen: -0.5, lidShut: 0.62, lidColor: '#8f604d' };

/** an eyeball: sclera, a dark slate-blue iris (sampled from his photo: #4d5b5f lit, #2c383f at the rim) with fibres and a dark limbal ring, the pupil; front of the sphere is u 0.25 */
function eyeTexture(): THREE.CanvasTexture {
  const W = 1024, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#bdb2a7';
  g.fillRect(0, 0, W, H);
  // a touch of pink towards the corners
  const sc = g.createRadialGradient(W * 0.25, H * 0.5, H * 0.1, W * 0.25, H * 0.5, H * 0.55);
  sc.addColorStop(0, 'rgba(0,0,0,0)');
  sc.addColorStop(1, 'rgba(150,95,85,0.45)');
  g.fillStyle = sc;
  g.fillRect(0, 0, W, H);
  const cx = W * 0.25, cy = H * 0.5, rx = W * 0.083, ry = H * 0.167;
  g.save();
  g.translate(cx, cy);
  g.scale(rx, ry);
  const ir = g.createRadialGradient(0, 0, 0.3, 0, 0, 1);
  ir.addColorStop(0, '#45483f');
  ir.addColorStop(0.35, '#4d5b5f');
  ir.addColorStop(0.85, '#2c383f');
  ir.addColorStop(1, '#12171a');
  g.fillStyle = ir;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(180,198,204,0.12)';
  g.lineWidth = 0.012;
  for (let a = 0; a < 140; a++) {
    const t = (a / 140) * Math.PI * 2 + Math.sin(a * 7.1) * 0.03;
    g.beginPath();
    g.moveTo(Math.cos(t) * 0.36, Math.sin(t) * 0.36);
    g.lineTo(Math.cos(t) * (0.8 + Math.sin(a * 3.3) * 0.12), Math.sin(t) * (0.8 + Math.sin(a * 3.3) * 0.12));
    g.stroke();
  }
  g.fillStyle = '#070606';
  g.beginPath();
  g.arc(0, 0, 0.34, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** frame width in the product-shot rig (our own frames are about this wide) */
const SHOT_W = 1.45;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export class WalterHead {
  /** place and scale this (1 unit = a frame's width) */
  readonly group = new THREE.Group();
  /** carries the frames: the same transform the shader gives the head */
  private bend = new THREE.Group();
  private slot = new THREE.Group();
  /** his eyes: real eyeballs behind the openings in the skin, and the upper lids that blink over them */
  private eyes: { ball: THREE.Mesh; lid: THREE.Mesh }[] = [];
  private headM = new THREE.Matrix4();
  private neckM = new THREE.Matrix4();
  private frames = new Map<string, Promise<THREE.Object3D>>();
  private current = '';
  /** the head's box (normalised units), known after load */
  box = new THREE.Box3();
  ready: Promise<void>;

  constructor(private file = 'walter2.glb') {
    this.bend.matrixAutoUpdate = false;
    this.group.add(this.bend);
    this.bend.add(this.slot);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const [gltf, sh] = await Promise.all([loader.loadAsync(BASE + this.file), SHOULDERS ? loader.loadAsync(BASE + 'shoulders.glb').catch(() => null) : Promise.resolve(null)]);
    const root = gltf.scene;
    // his shoulders, modelled in Blender to carry on from the scan's collar (same space as the scan)
    if (sh) root.add(sh.scene);
    root.updateMatrixWorld(true);
    // his own glasses: measure them (that is where ours go), then drop them
    const fit = new THREE.Box3();
    const lens: Record<string, THREE.Box3> = { LensL: new THREE.Box3(), LensR: new THREE.Box3() };
    const heads: THREE.Mesh[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      let n: THREE.Object3D | null = o;
      let isGlasses = false;
      while (n) {
        if (ORIGINAL_GLASSES.includes(n.name)) isGlasses = true;
        if (lens[n.name]) lens[n.name].expandByObject(o, true);
        n = n.parent;
      }
      if (isGlasses) fit.expandByObject(o, true);
      else heads.push(o);
    });
    const size = fit.getSize(new THREE.Vector3());
    const c = fit.getCenter(new THREE.Vector3());
    const k = 1 / size.x;
    // the shoulders were exported in his glasses' frame (x: left lens to right lens, y: up, origin between the lenses)
    const lensMidY = (lens.LensL.getCenter(new THREE.Vector3()).y + lens.LensR.getCenter(new THREE.Vector3()).y) / 2;
    if (sh) {
      const lc = lens.LensL.getCenter(new THREE.Vector3());
      const rc = lens.LensR.getCenter(new THREE.Vector3());
      const X = rc.clone().sub(lc).normalize();
      const Y = new THREE.Vector3(0, 1, 0);
      const Z = X.clone().cross(Y);
      sh.scene.matrixAutoUpdate = false;
      sh.scene.matrix.makeBasis(X, Y, Z).setPosition(lc.add(rc).multiplyScalar(0.5));
      sh.scene.updateMatrixWorld(true);
    }
    // normalise: his glasses 1 wide, eyes at the origin, lens fronts at z 0
    const norm = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -fit.max.z));
    // the eyes sit behind the centres of his own lenses
    const eyeC = Object.values(lens).map((b) => b.getCenter(new THREE.Vector3()).applyMatrix4(norm));
    const uEyes = { value: [new THREE.Vector4(), new THREE.Vector4()] };
    const uHeadM = { value: this.headM };
    const uNeckM = { value: this.neckM };
    const uJoint = { value: new THREE.Vector4(NECK.head.from, NECK.head.to, NECK.base.from, NECK.base.to) };
    // Blender heights (relative to his lenses) in the normalised units the shader sees
    const ny = (z: number) => (lensMidY + (z - SEAM.lensZ) - c.y) * k;
    const uSeamY = { value: new THREE.Vector4(ny(SEAM.seam[0]), ny(SEAM.seam[1]), ny(SEAM.bottom[0]), ny(SEAM.bottom[1])) };
    const uShadeY = { value: new THREE.Vector2(ny(SEAM.shade[0]), ny(SEAM.shade[1])) };
    const shoulderMeshes = new Set<THREE.Object3D>();
    sh?.scene.traverse((o) => shoulderMeshes.add(o));
    for (const m of heads) {
      const isShoulders = shoulderMeshes.has(m);
      const g = m.geometry.clone();
      // quantised (meshopt) attributes are normalised ints: transforming them in place would clamp to [-1, 1]
      for (const name of ['position', 'normal']) {
        const at = g.getAttribute(name);
        if (!at || at.array instanceof Float32Array) continue;
        const f = new Float32Array(at.count * 3);
        for (let i = 0; i < at.count; i++) f.set([at.getX(i), at.getY(i), at.getZ(i)], i * 3);
        g.setAttribute(name, new THREE.BufferAttribute(f, 3));
      }
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(norm, m.matrixWorld));
      g.computeBoundingBox();
      this.box.union(g.boundingBox!);
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      mat.envMapIntensity = 0.35;
      // the neck skin: toned to his cheeks (measured on a render), and in the jaw's shadow right under it
      const isNeck = m.name === 'NeckSkin';
      if (isNeck) mat.color.setRGB(0.85, 0.74, 0.71);
      // the chest dissolves into the backdrop instead of ending in a cut
      // walter2.glb is the whole bust (head, neck, shirt): only the chest pieces that reach the fade are transparent
      const low = g.boundingBox!.min.y < -2.0;
      mat.transparent = SHOULDERS || low;
      mat.alphaTest = 0;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uHeadM = uHeadM;
        sh.uniforms.uNeckM = uNeckM;
        sh.uniforms.uJoint = uJoint;
        sh.uniforms.uEyes = uEyes;
        sh.uniforms.uSeamY = uSeamY;
        sh.uniforms.uShadeY = uShadeY;
        sh.uniforms.uSeam = { value: isShoulders ? 0 : 1 };
        sh.uniforms.uNeckShade = { value: isNeck ? 1 : 0 };
        sh.uniforms.uBust = this.uBust;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform mat4 uHeadM; uniform mat4 uNeckM; uniform vec4 uJoint; varying float vBustY; varying vec3 vRest;')
          .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
            float wH = smoothstep(uJoint.x, uJoint.y, position.y + ${NECK.head.slope.toFixed(3)} * (position.z - (${NECK.head.z0.toFixed(3)})));
            float wN = smoothstep(uJoint.z, uJoint.w, position.y);
            objectNormal = normalize(mix(objectNormal, mat3(uHeadM) * objectNormal, wH));
            objectNormal = normalize(mix(objectNormal, mat3(uNeckM) * objectNormal, wN));`,
          )
          .replace(
            '#include <begin_vertex>',
            `vec3 transformed = mix(position, (uHeadM * vec4(position, 1.0)).xyz, wH);
            transformed = mix(transformed, (uNeckM * vec4(transformed, 1.0)).xyz, wN);
            vBustY = position.y;
            vRest = position;`,
          );
        // the chest and the cut shoulders fall away into shadow, so the bust has no hard edge
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vBustY; varying vec3 vRest; uniform vec4 uEyes[2]; uniform vec4 uSeamY; uniform vec2 uShadeY; uniform float uSeam; uniform float uNeckShade; uniform vec4 uBust;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            diffuseColor.rgb *= mix(1.0, mix(0.42, 1.0, 1.0 - smoothstep(${NECK_SHADE[1].toFixed(3)}, ${NECK_SHADE[0].toFixed(3)}, vBustY)), uNeckShade);`)
          // the painted eyes are cut out of the skin: the real ones behind show through
          .replace(
            'void main() {',
            `void main() {
            for (int i = 0; i < 2; i++) {
              vec2 q = (vRest.xy - uEyes[i].xy) / uEyes[i].zw;
              float w = 1.0 - q.x * q.x;
              if (vRest.z > -0.45 && w > 0.0 && abs(q.y) < pow(w, 0.9)) discard;
            }`,
          )
          // the lash line: the skin darkens towards the opening
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            for (int i = 0; i < 2; i++) {
              vec2 q = (vRest.xy - uEyes[i].xy) / uEyes[i].zw;
              float d = length(vec2(q.x, q.y / max(pow(max(1.0 - q.x * q.x, 0.0), 0.9), 0.05)));
              if (vRest.z > -0.45) diffuseColor.rgb *= mix(0.25, 1.0, smoothstep(1.0, 1.45, d));
            }`,
          )
          .replace('#include <map_fragment>', SHOULDERS
              ? '#include <map_fragment>\nfloat bustK = mix(0.3, 1.0, smoothstep(uShadeY.x, uShadeY.y, vBustY));\ndiffuseColor.rgb *= bustK;\ndiffuseColor.a *= smoothstep(uSeamY.z, uSeamY.w, vBustY) * mix(1.0, smoothstep(uSeamY.x, uSeamY.y, vBustY), uSeam);'
              : '#include <map_fragment>\nfloat bustK = mix(0.45, 1.0, smoothstep(BUST.shade0, BUST.shade1, vBustY));\ndiffuseColor.rgb *= bustK;\ndiffuseColor.a *= smoothstep(BUST.fade0, BUST.fade1, vBustY);'.replace(/BUST\.(\w+)/g, (_, k: string) => 'uBust.' + ({ shade0: 'x', shade1: 'y', fade0: 'z', fade1: 'w' } as Record<string, string>)[k]))
          .replace('#include <emissivemap_fragment>', SHOULDERS ? '#include <emissivemap_fragment>' : '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= smoothstep(BUST.fade0, BUST.fade1, vBustY);'.replace(/BUST\.(\w+)/g, (_, k: string) => 'uBust.' + ({ shade0: 'x', shade1: 'y', fade0: 'z', fade1: 'w' } as Record<string, string>)[k]));
      };
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      // the shoulders draw first, so the scan's fading collar blends over them
      if (isShoulders) mesh.renderOrder = -1;
      this.group.add(mesh);
      if (m.name === 'HeadWeb' || (!isShoulders && !this.headMesh)) this.headMesh = mesh;
    }
    this.buildEyes(eyeC, uEyes.value);
  }

  private headMesh?: THREE.Mesh;
  private uBust = { value: new THREE.Vector4(BUST.shade0, BUST.shade1, BUST.fade0, BUST.fade1) };

  /** phones (tall layout): the chest fades out sooner, under the copy */
  setTall(tall: boolean): void {
    const b = tall ? BUST_TALL : BUST;
    this.uBust.value.set(b.shade0, b.shade1, b.fade0, b.fade1);
  }

  private buildEyes(centres: THREE.Vector3[], cut: THREE.Vector4[]): void {
    const tex = eyeTexture();
    const ballMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.12, metalness: 0, envMapIntensity: 0.8 });
    const lidMat = new THREE.MeshStandardMaterial({ color: EYE.lidColor, roughness: 0.62, side: THREE.DoubleSide });
    const ray = new THREE.Raycaster();
    void centres;
    EYES_AT.forEach((e, i) => {
      // the skin surface right in front of the eye: the cornea sits just behind it
      ray.set(new THREE.Vector3(e.c[0], e.c[1], 1), new THREE.Vector3(0, 0, -1));
      const hit = this.headMesh ? ray.intersectObject(this.headMesh, false)[0] : undefined;
      const front = hit ? hit.point.z : -0.12;
      const r = EYE.r;
      const pos = new THREE.Vector3(e.c[0], e.c[1], front - r + EYE.depth);
      cut[i].set(e.c[0], e.c[1], e.ab[0], e.ab[1]);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), ballMat);
      ball.position.copy(pos);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(r * 1.05, 40, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), lidMat);
      lid.position.copy(pos);
      this.bend.add(ball, lid);
      this.eyes.push({ ball, lid });
    });
  }

  /** where his eyes look (rad, in his head: x right, y down) and how closed the lids are (0-1) */
  look(x: number, y: number, blink: number): void {
    const ex = THREE.MathUtils.clamp(x, -0.55, 0.55);
    const ey = THREE.MathUtils.clamp(y, -0.35, 0.5);
    for (const e of this.eyes) {
      e.ball.rotation.set(ey, ex, 0, 'YXZ');
      // the upper lid rides with the eye when he looks down, and closes over it
      e.lid.rotation.x = THREE.MathUtils.lerp(EYE.lidOpen + Math.max(0, ey) * 0.7, EYE.lidShut, blink);
    }
  }

  /** head pose in degrees (yaw + = his left turns towards screen right, pitch + = chin down), lean = roll rad */
  /** joint springs: [yaw, pitch, roll] in degrees, and their velocities */
  private jt = { h: [0, 0, 0], vh: [0, 0, 0], n: [0, 0, 0], vn: [0, 0, 0], t: 0, clock: 0 };

  pose(yawDeg: number, pitchDeg: number, roll = 0): void {
    const D = THREE.MathUtils.degToRad;
    const J = this.jt;
    const now = performance.now() / 1000;
    const dt = J.t ? Math.min(now - J.t, 1 / 20) : 1 / 60;
    J.t = now;
    J.clock += dt;
    const rollDeg = THREE.MathUtils.radToDeg(roll);
    // alive at rest: a slow breath nods the neck, a faint sway that never repeats exactly
    const c = J.clock;
    const breath = Math.sin(c * 1.38) * 0.55;
    const swayY = Math.sin(c * 0.31) * 0.6 + Math.sin(c * 0.73 + 1.7) * 0.3;
    const swayR = Math.sin(c * 0.43 + 0.6) * 0.45;
    // the head turns on the top of the spine first and a little more (it leads, with a touch of overshoot);
    // the lower neck follows late and heavy, carries the deep part of a nod and the lean; turning tilts the head a touch
    const hT = [yawDeg * 0.55, pitchDeg * 0.55, rollDeg * 0.35 - yawDeg * 0.07];
    const nT = [yawDeg * 0.45 + swayY, pitchDeg * 0.45 + breath, rollDeg * 0.65 + swayR];
    const spring = (x: number[], v: number[], tgt: number[], k: number, z: number) => {
      const cdmp = 2 * Math.sqrt(k) * z;
      for (let i = 0; i < 3; i++) {
        v[i] += ((tgt[i] - x[i]) * k - v[i] * cdmp) * dt;
        x[i] += v[i] * dt;
      }
    };
    // smooth: the head leads with only a hint of overshoot; the neck carries more of the turn and follows a beat later
    spring(J.h, J.vh, hT, 60, 0.88);
    spring(J.n, J.vn, nT, 24, 0.98);
    const joint = (out: THREE.Matrix4, p: THREE.Vector3, a: number[]) =>
      out.makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(D(a[1]), D(a[0]), D(a[2]), 'YXZ'))).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
    joint(this.headM, NECK.head.pivot, J.h);
    // looking down the chin pokes forward a little, like a real neck (not a hinge)
    const poke = Math.max(0, J.n[1] + J.h[1]) * 0.0025;
    this.headM.premultiply(new THREE.Matrix4().makeTranslation(0, -poke * 0.35, poke));
    joint(this.neckM, NECK.base.pivot, J.n);
    this.bend.matrix.multiplyMatrices(this.neckM, this.headM);
    this.bend.matrixWorldNeedsUpdate = true;
  }

  private loadFrame(f: (typeof WALTER_FRAMES)[number]): Promise<THREE.Object3D> {
    let p = this.frames.get(f.id);
    if (!p) {
      p = loader.loadAsync(BASE + f.file).then((gltf) => {
        const s = gltf.scene;
        s.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          // no other brand's marks on our frames, and nothing marked invisible
          if (mats.some((m) => /logo|invisible/i.test(m.name))) o.visible = false;
          // lenses keep their own colour but are not see-through: his eyes never show behind them
          for (const m of mats as THREE.MeshPhysicalMaterial[]) {
            // lens materials: 'Lenses', 'Lenses.001', or 'glass_…' (frame-e); not frame-a's 'Glasses1/2' frame parts
            // ...and any see-through material (frame-c's lenses are just 'PaletteMaterial00x')
            if (!/lens|^glass_/i.test(m.name) && !m.transparent && m.opacity >= 1 && !(m.transmission > 0)) continue;
            m.transmission = 0;
            m.transparent = false;
            m.opacity = 1;
            m.depthWrite = true;
          }
          o.frustumCulled = false;
        });
        s.updateMatrixWorld(true);
        // some models are authored facing another axis: turn them first, then measure
        s.rotation.y = f.fit.rotY ?? 0;
        s.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(s, true);
        const sz = b.getSize(new THREE.Vector3());
        const cc = b.getCenter(new THREE.Vector3());
        const k = (1 / sz.x) * f.fit.s;
        const holder = new THREE.Group();
        s.position.set(-cc.x, -cc.y, -b.max.z);
        holder.add(s);
        holder.scale.setScalar(k);
        holder.position.set(0, f.fit.y, f.fit.z);
        return holder;
      });
      this.frames.set(f.id, p);
    }
    return p;
  }

  /** a copy of a frame for product shots (the worn one stays on him) */
  async frameShot(id: string): Promise<THREE.Object3D> {
    const f = WALTER_FRAMES.find((x) => x.id === id) ?? WALTER_FRAMES[0];
    const c = cloneSkinned(await this.loadFrame(f));
    c.position.set(0, 0, 0.25);
    c.scale.multiplyScalar(SHOT_W);
    return c;
  }

  /** put a frame on (others come off) */
  async wear(id: string): Promise<void> {
    const f = WALTER_FRAMES.find((x) => x.id === id) ?? WALTER_FRAMES[0];
    this.current = f.id;
    const obj = await this.loadFrame(f);
    if (this.current !== f.id) return;
    this.slot.clear();
    this.slot.add(obj);
  }
}
