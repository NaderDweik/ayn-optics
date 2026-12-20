// A real 3D head for the hero (test: ?hero=3d). One settings block per head (HEADS): where the frame goes, where the
// eyes are (found once with MediaPipe on a front render, tools: lab page), how the neck bends.
// - neck: two joints in the vertex shader. The head nods at the top of the spine; the boundary between head and neck
//   slants (low under the chin, high at the skull base), so the jaw moves as one piece. The neck base adds the rest.
// - eyes: the scan's eyes are cut open along the lid line; real eyeballs sit behind and follow the gaze; the upper lids
//   blink over them and ride down when he looks down.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

const MODELS = `${import.meta.env.BASE_URL}models/`;

/** frames he can wear; fit = nudges after the automatic fit (units: frame widths) */
export const HEAD_FRAMES = [
  { id: 'h-madaba', file: 'frames/frame-a.glb', name: 'Madaba', fit: { y: 0, z: 0, s: 1 } },
  { id: 'h-aqaba', file: 'frames/frame-b.glb', name: 'Aqaba', fit: { y: 0, z: 0, s: 1 } },
  { id: 'h-ajloun', file: 'frames/frame-c.glb', name: 'Ajloun', fit: { y: 0, z: 0, s: 1 } },
];

type V3 = [number, number, number];
interface HeadSpec {
  file: string;
  maps: { color: string; normal?: string };
  /** model units: the point between the pupils, the frame width there, the z of the lens fronts */
  anchor: { eyes: V3; width: number; front: number };
  /** model units: centre of each eye opening, its half width / height, the z of the closed lid at the pupil */
  eyes: { c: [number, number]; ab: [number, number]; lid: number }[];
  /** normalised units (frame width 1, eyes at 0, lens fronts at z 0) */
  neck: {
    head: { pivot: V3; from: number; to: number; slope: number; z0: number };
    base: { pivot: V3; from: number; to: number };
  };
  /** normalised y: below `from` the bust is in shadow, above `to` fully lit */
  bust: [number, number];
  skin: string;
}

// Lee Perry-Smith head scan, Infinite Realities, CC BY 3.0 (credit required). 1 model unit is about 52.5 mm (IPD 63 mm).
// Landmarks: MediaPipe face mesh on an orthographic front render (33/133, 362/263 eye corners, 468/473 iris, 152 chin).
const LEE: HeadSpec = {
  file: 'head/LeePerrySmith.glb',
  maps: { color: 'head/Map-COL.jpg', normal: 'head/Infinite-Level_02_Tangent_SmoothUV.jpg' },
  anchor: { eyes: [-0.109, 1.614, 1.91], width: 2.666, front: 2.25 },
  eyes: [
    { c: [-0.727, 1.66], ab: [0.248, 0.072], lid: 1.928 },
    { c: [0.498, 1.65], ab: [0.248, 0.072], lid: 1.892 },
  ],
  neck: {
    head: { pivot: [0, -0.15, -0.62], from: -0.98, to: -0.76, slope: 0.43, z0: -0.05 },
    base: { pivot: [0, -1.12, -0.5], from: -1.4, to: -0.95 },
  },
  bust: [-1.95, -1.15],
  skin: '#c08c78',
};

export const HEADS: Record<string, HeadSpec> = { lee: LEE };

/** eyeball radius (frame widths): 12 mm of a 140 mm frame, a touch over so it fills the opening */
const EYE_R = 0.086;
/** frame width in the product-shot rig (our own frames are about this wide) */
const SHOT_W = 1.45;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export class HeroHead {
  /** place and scale this (1 unit = a frame's width) */
  readonly group = new THREE.Group();
  /** carries the frames and the eyes: the same transform the shader gives the head */
  private bend = new THREE.Group();
  private slot = new THREE.Group();
  private headM = new THREE.Matrix4();
  private neckM = new THREE.Matrix4();
  private eyes: { ball: THREE.Mesh; lid: THREE.Mesh }[] = [];
  private frames = new Map<string, Promise<THREE.Object3D>>();
  private current = '';
  ready: Promise<void>;

  constructor(private spec: HeadSpec = LEE) {
    this.bend.matrixAutoUpdate = false;
    this.group.add(this.bend);
    this.bend.add(this.slot);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const S = this.spec;
    const tl = new THREE.TextureLoader();
    const [gltf, map, normal] = await Promise.all([
      loader.loadAsync(MODELS + S.file),
      tl.loadAsync(MODELS + S.maps.color),
      S.maps.normal ? tl.loadAsync(MODELS + S.maps.normal) : Promise.resolve(null),
    ]);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const k = 1 / S.anchor.width;
    const [ax, ay] = S.anchor.eyes;
    const norm = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-ax, -ay, -S.anchor.front));
    const N = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(norm);
    const cut = S.eyes.map((e) => {
      const c = N(e.c[0], e.c[1], e.lid);
      return new THREE.Vector4(c.x, c.y, e.ab[0] * k, e.ab[1] * k);
    });
    const J = S.neck;
    const u = {
      uHeadM: { value: this.headM },
      uNeckM: { value: this.neckM },
      uJoint: { value: new THREE.Vector4(J.head.from, J.head.to, J.base.from, J.base.to) },
      uSlope: { value: new THREE.Vector2(J.head.slope, J.head.z0) },
      uEyes: { value: cut },
      uBust: { value: new THREE.Vector2(...S.bust) },
    };
    root.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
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
      const mat = new THREE.MeshStandardMaterial({ map, normalMap: normal, roughness: 0.52, metalness: 0, envMapIntensity: 0.3 });
      if (normal) mat.normalScale.set(0.9, 0.9);
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform mat4 uHeadM; uniform mat4 uNeckM; uniform vec4 uJoint; uniform vec2 uSlope; varying vec3 vRest;',
          )
          .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
            float wH = smoothstep(uJoint.x, uJoint.y, position.y + uSlope.x * (position.z - uSlope.y));
            float wN = smoothstep(uJoint.z, uJoint.w, position.y);
            objectNormal = normalize(mix(objectNormal, mat3(uHeadM) * objectNormal, wH));
            objectNormal = normalize(mix(objectNormal, mat3(uNeckM) * objectNormal, wN));`,
          )
          .replace(
            '#include <begin_vertex>',
            `vec3 transformed = mix(position, (uHeadM * vec4(position, 1.0)).xyz, wH);
            transformed = mix(transformed, (uNeckM * vec4(transformed, 1.0)).xyz, wN);
            vRest = position;`,
          );
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform vec4 uEyes[2]; uniform vec2 uBust;')
          // the eye openings: an almond between the two corners, cut through the closed lid
          .replace(
            'void main() {',
            `float eyeEdge(int i) {
              vec2 q = (vRest.xy - uEyes[i].xy) / uEyes[i].zw;
              return max(abs(q.y) - (1.0 - q.x * q.x), abs(q.x) - 1.0);
            }
            void main() {
              if (vRest.z > -0.4 && (eyeEdge(0) < 0.0 || eyeEdge(1) < 0.0)) discard;`,
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            // the lash line: the skin darkens into the opening
            if (vRest.z > -0.4) diffuseColor.rgb *= mix(0.22, 1.0, smoothstep(0.0, 0.55, min(eyeEdge(0), eyeEdge(1))));
            // the chest falls away into shadow: no hard edge where the bust ends
            float bustK = smoothstep(uBust.x, uBust.y, vRest.y);
            diffuseColor.rgb *= bustK * bustK;`,
          );
      };
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    });
    this.buildEyes(cut, S.eyes.map((e) => N(0, 0, e.lid).z));
  }

  private buildEyes(cut: THREE.Vector4[], lidZ: number[]): void {
    const ballMat = new THREE.MeshStandardMaterial({ map: eyeTexture(), roughness: 0.1, metalness: 0, envMapIntensity: 0.9 });
    const lidMat = new THREE.MeshStandardMaterial({ color: this.spec.skin, roughness: 0.62, side: THREE.DoubleSide });
    const shadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadeTexture(), transparent: true, depthWrite: false });
    cut.forEach((c, i) => {
      // the cornea sits just behind where the closed lid was
      const pos = new THREE.Vector3(c.x, c.y - c.w * 0.2, lidZ[i] - 0.022 - EYE_R);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 48, 32), ballMat);
      ball.position.copy(pos);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(EYE_R * 1.06, 40, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), lidMat);
      lid.position.copy(pos);
      // the brow and upper lid shade the top of the eyeball (does not turn with the eye)
      const shade = new THREE.Mesh(new THREE.SphereGeometry(EYE_R * 1.012, 40, 20), shadeMat);
      shade.position.copy(pos);
      shade.renderOrder = 1;
      this.bend.add(ball, shade, lid);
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
      e.lid.rotation.x = THREE.MathUtils.lerp(-0.5 + Math.max(0, ey) * 0.8 - Math.max(0, -ey) * 0.4, 0.62, blink);
    }
  }

  /** head pose in degrees (yaw + = turns towards screen right, pitch + = chin down), roll in rad */
  pose(yawDeg: number, pitchDeg: number, roll = 0): void {
    const D = THREE.MathUtils.degToRad;
    const J = this.spec.neck;
    const joint = (out: THREE.Matrix4, p: V3, e: THREE.Euler) =>
      out.makeTranslation(p[0], p[1], p[2]).multiply(new THREE.Matrix4().makeRotationFromEuler(e)).multiply(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]));
    // the head carries most of the nod and turn; the neck base takes a real share, so the neck visibly works
    joint(this.headM, J.head.pivot, new THREE.Euler(D(pitchDeg * 0.62), D(yawDeg * 0.64), roll * 0.4, 'YXZ'));
    joint(this.neckM, J.base.pivot, new THREE.Euler(D(pitchDeg * 0.38), D(yawDeg * 0.36), roll * 0.6, 'YXZ'));
    this.bend.matrix.multiplyMatrices(this.neckM, this.headM);
    this.bend.matrixWorldNeedsUpdate = true;
  }

  private loadFrame(f: (typeof HEAD_FRAMES)[number]): Promise<THREE.Object3D> {
    let p = this.frames.get(f.id);
    if (!p) {
      p = loader.loadAsync(MODELS + f.file).then((gltf) => {
        const s = gltf.scene;
        s.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshPhysicalMaterial[];
          // no other brand's marks on our frames, and nothing marked invisible
          if (mats.some((m) => /logo|invisible/i.test(m.name))) o.visible = false;
          // lenses dark enough for the sun, light enough to see his eyes behind them
          for (const m of mats) {
            if (!/lens/i.test(m.name)) continue;
            m.transmission = 0;
            m.transparent = true;
            m.opacity = Math.min(m.opacity, 0.6);
            m.depthWrite = false;
          }
          o.frustumCulled = false;
        });
        s.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(s, true);
        const sz = b.getSize(new THREE.Vector3());
        const cc = b.getCenter(new THREE.Vector3());
        const holder = new THREE.Group();
        s.position.set(-cc.x, -cc.y, -b.max.z);
        holder.add(s);
        holder.scale.setScalar((1 / sz.x) * f.fit.s);
        holder.position.set(0, f.fit.y, f.fit.z);
        return holder;
      });
      this.frames.set(f.id, p);
    }
    return p;
  }

  /** a copy of a frame for product shots (the worn one stays on him) */
  async frameShot(id: string): Promise<THREE.Object3D> {
    const f = HEAD_FRAMES.find((x) => x.id === id) ?? HEAD_FRAMES[0];
    const c = cloneSkinned(await this.loadFrame(f));
    c.position.set(0, 0, 0.25);
    c.scale.multiplyScalar(SHOT_W);
    return c;
  }

  /** put a frame on (others come off) */
  async wear(id: string): Promise<void> {
    const f = HEAD_FRAMES.find((x) => x.id === id) ?? HEAD_FRAMES[0];
    this.current = f.id;
    const obj = await this.loadFrame(f);
    if (this.current !== f.id) return;
    this.slot.clear();
    this.slot.add(obj);
  }
}

/** alpha for the shade shell: dark over the top of the eye, clear from just above the middle down (v 0 = top) */
function shadeTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 256;
  const g = cv.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#d0d0d0');
  gr.addColorStop(0.36, '#8a8a8a');
  gr.addColorStop(0.5, '#1a1a1a');
  gr.addColorStop(0.62, '#000000');
  gr.addColorStop(1, '#000000');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  return new THREE.CanvasTexture(cv);
}

/** an eyeball: sclera, a grey-green iris with fibres and a dark limbal ring, the pupil; the front of the sphere is u 0.25 */
function eyeTexture(): THREE.CanvasTexture {
  const W = 1024, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#b3a69a';
  g.fillRect(0, 0, W, H);
  // the white greys and warms towards the corners
  const sc = g.createRadialGradient(W * 0.25, H * 0.5, H * 0.12, W * 0.25, H * 0.5, H * 0.6);
  sc.addColorStop(0, 'rgba(0,0,0,0)');
  sc.addColorStop(1, 'rgba(140,90,80,0.5)');
  g.fillStyle = sc;
  g.fillRect(0, 0, W, H);
  g.save();
  g.translate(W * 0.25, H * 0.5);
  g.scale(W * 0.083, H * 0.167);
  const ir = g.createRadialGradient(0, 0, 0.3, 0, 0, 1);
  ir.addColorStop(0, '#5e4a30');
  ir.addColorStop(0.4, '#6f7a5e');
  ir.addColorStop(0.85, '#4d5c50');
  ir.addColorStop(1, '#151a18');
  g.fillStyle = ir;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(225,220,200,0.16)';
  g.lineWidth = 0.012;
  for (let a = 0; a < 150; a++) {
    const t = (a / 150) * Math.PI * 2 + Math.sin(a * 7.1) * 0.03;
    const r1 = 0.8 + Math.sin(a * 3.3) * 0.12;
    g.beginPath();
    g.moveTo(Math.cos(t) * 0.36, Math.sin(t) * 0.36);
    g.lineTo(Math.cos(t) * r1, Math.sin(t) * r1);
    g.stroke();
  }
  g.fillStyle = '#060505';
  g.beginPath();
  g.arc(0, 0, 0.34, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
