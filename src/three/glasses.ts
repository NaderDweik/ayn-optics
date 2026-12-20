// Procedural eyewear. Every model is generated from the numbers in data.ts:
// lens outline (superellipse + aviator drop / cat-eye lift), wire or acetate rims,
// bridges, hinges, swept temples, nose pads and engraving decals.
import * as THREE from 'three';
import type { Finish, LensShape, Model, Tint } from '../data';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { unionOutline } from './contour';

const V2 = THREE.Vector2;
const V3 = THREE.Vector3;

/** Lens outline for the viewer-right lens, outer side = +x, counter-clockwise. */
function outline(s: LensShape, n = 120): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const e = 2 / s.n;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const c = Math.cos(t);
    const si = Math.sin(t);
    let x = s.w * Math.sign(c) * Math.abs(c) ** e;
    let y = s.h * Math.sign(si) * Math.abs(si) ** e;
    const xn = x / s.w;
    if (y < 0) y *= 1 + s.drop * Math.max(0, (xn + 0.3) / 1.3);
    if (y > 0) {
      y += s.lift * s.h * Math.max(0, xn) ** 3;
      // proportional, so points near the centre line can never be pushed below it (that folded the outline into a thin
      // sliver that showed as a bright line across aviator lenses)
      y *= 1 - s.pinch * Math.max(0, -xn) ** 2;
    }
    const ca = Math.cos(s.tilt);
    const sa = Math.sin(s.tilt);
    pts.push(new V2(x * ca - y * sa, x * sa + y * ca));
  }
  return pts;
}

/** One-piece shield: a wide superellipse with a nose cut-out, centred on x = 0, counter-clockwise. */
function shieldOutline(s: LensShape, half: number, n = 180): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const e = 2 / s.n;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const c = Math.cos(t);
    const si = Math.sin(t);
    const x = half * Math.sign(c) * Math.abs(c) ** e;
    let y = s.h * Math.sign(si) * Math.abs(si) ** e;
    const xn = Math.abs(x) / half;
    if (y < 0) {
      y *= 1 + s.drop * Math.max(0, (xn - 0.3) / 0.7);
      y += s.h * 0.95 * Math.exp(-((x / 0.11) ** 2));
    } else y += s.h * 0.12 * xn * xn;
    pts.push(new V2(x, y));
  }
  return pts;
}

/** Offset a closed CCW polygon along its outward normals. */
function offset(pts: THREE.Vector2[], d: (nx: number, ny: number) => number): THREE.Vector2[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const tx = b.x - a.x;
    const ty = b.y - a.y;
    const l = Math.hypot(tx, ty) || 1;
    const nx = ty / l;
    const ny = -tx / l;
    const k = d(nx, ny);
    return new V2(p.x + nx * k, p.y + ny * k);
  });
}

/** Sweep a rounded-rectangle section along a path. Section size may change along the path. */
function sweep(path: THREE.Vector3[], size: (t: number) => [number, number], seg = 14): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  const steps = 90;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const up = new V3(0, 1, 0);
  const T = new V3();
  const S = new V3();
  const U = new V3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = curve.getPointAt(t);
    curve.getTangentAt(t, T);
    S.crossVectors(T, up).normalize();
    if (S.lengthSq() < 1e-6) S.set(1, 0, 0);
    U.crossVectors(S, T).normalize();
    const [a, b] = size(t);
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      // squircle section
      const cx = Math.sign(c) * Math.abs(c) ** 0.55 * a;
      const cy = Math.sign(s) * Math.abs(s) ** 0.55 * b;
      pos.push(p.x + S.x * cx + U.x * cy, p.y + S.y * cx + U.y * cy, p.z + S.z * cx + U.z * cy);
      uv.push(t * 6, j / seg);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = (i + 1) * seg + j;
      const d = (i + 1) * seg + ((j + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  }
  // end caps
  const capStart = pos.length / 3;
  const p0 = curve.getPointAt(0);
  const p1 = curve.getPointAt(1);
  pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
  uv.push(0, 0, 1, 1);
  for (let j = 0; j < seg; j++) {
    idx.push(capStart, j, (j + 1) % seg);
    const last = steps * seg;
    idx.push(capStart + 1, last + ((j + 1) % seg), last + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A metal eyewire: a flat drawn wire (thin radially, deep front-to-back) swept around the lens, its frame built from the
 *  outline's own in-plane normal so the section never twists. Sits slightly outside the lens edge, like a lens in its groove. */
function eyewire(pts: THREE.Vector2[], fz: (x: number) => number, half: number, depth: number, seg = 16): THREE.BufferGeometry {
  const n = pts.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    let nx = b.y - a.y;
    let ny = -(b.x - a.x);
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    const cx = p.x + nx * half * 0.7;
    const cy = p.y + ny * half * 0.7;
    const cz = fz(cx);
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const c = Math.cos(th);
      const si = Math.sin(th);
      // flat faces front and back, rounded edges (like drawn monel / titanium wire)
      const r = Math.sign(c) * Math.abs(c) ** 0.7 * half;
      const d = Math.sign(si) * Math.abs(si) ** 0.35 * depth;
      pos.push(cx + nx * r, cy + ny * r, cz + d);
      uv.push((i / n) * 24, j / seg);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = (i + 1) * seg + j;
      const d = (i + 1) * seg + ((j + 1) % seg);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- textures ----------

let tortoiseTex: THREE.CanvasTexture | null = null;
function tortoise(): THREE.CanvasTexture {
  if (tortoiseTex) return tortoiseTex;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  // real tortoiseshell acetate: a translucent honey base, dark spots stretched along the sheet's grain, layered so some
  // sit deeper (softer, browner) and some near the surface (sharper, near black), with light amber flecks between
  const R = (a: number, b: number) => a + Math.random() * (b - a);
  const base = g.createLinearGradient(0, 0, 512, 512);
  base.addColorStop(0, '#a65a1c');
  base.addColorStop(0.5, '#8a4614');
  base.addColorStop(1, '#a8601f');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  const spot = (x: number, y: number, rx: number, ry: number, col: string, blur: number) => {
    g.filter = `blur(${blur}px)`;
    g.fillStyle = col;
    g.beginPath();
    // irregular blob: a wobbly ellipse
    const n = 14;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const w = 1 + R(-0.28, 0.28);
      const px = x + Math.cos(a) * rx * w;
      const py = y + Math.sin(a) * ry * w;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.fill();
  };
  // draw each layer with wrap-around so the texture tiles
  const tiled = (fn: (ox: number, oy: number) => void) => {
    for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) fn(ox, oy);
  };
  const layers: [number, string, number, number, number][] = [
    [26, 'rgba(70,28,6,0.55)', 9, 46, 12], // deep, soft brown clouds
    [60, 'rgba(40,14,3,0.7)', 4, 30, 7], // mid spots
    [90, 'rgba(14,5,1,0.85)', 1.5, 18, 4], // sharp near-black spots near the surface
    [70, 'rgba(235,170,80,0.35)', 2, 10, 3], // light amber flecks
  ];
  for (const [count, col, blur, rmax, rmin] of layers) {
    for (let i = 0; i < count; i++) {
      const x = R(0, 512);
      const y = R(0, 512);
      const rx = R(rmin, rmax) * 2.2; // stretched along the grain
      const ry = R(rmin, rmax) * 0.8;
      tiled((ox, oy) => spot(x + ox, y + oy, rx, ry, col, blur));
    }
  }
  g.filter = 'none';
  tortoiseTex = new THREE.CanvasTexture(c);
  tortoiseTex.colorSpace = THREE.SRGBColorSpace;
  tortoiseTex.wrapS = tortoiseTex.wrapT = THREE.RepeatWrapping;
  tortoiseTex.repeat.set(2.2, 2.2);
  tortoiseTex.anisotropy = 8;
  return tortoiseTex;
}

function textTexture(text: string, color: string, glow: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, c.height);
  g.font = '600 78px "Space Grotesk", "Alexandria", "Helvetica Neue", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  const spaced = text.split('').join('\u200A');
  // engraved look: highlight below, dark cut on top
  g.fillStyle = glow;
  g.fillText(spaced, 512, 68);
  g.fillStyle = color;
  g.fillText(spaced, 512, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- materials ----------

export function frameMaterial(f: Finish, m?: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const mat = m ?? new THREE.MeshPhysicalMaterial();
  mat.color.set(f.tortoise ? '#ffffff' : f.color);
  mat.metalness = f.metal;
  mat.roughness = f.rough;
  mat.map = f.tortoise ? tortoise() : null;
  mat.clearcoat = f.metal < 0.5 ? 1 : 0.25;
  mat.clearcoatRoughness = 0.08;
  // clear acetate is solid plastic you can see through: refraction (transmission), not a see-through ghost
  mat.transparent = false;
  mat.opacity = 1;
  mat.depthWrite = true;
  mat.transmission = f.crystal ? 1 : 0;
  mat.thickness = f.crystal ? 0.03 : 0;
  mat.ior = f.crystal ? 1.49 : 1.5;
  mat.attenuationColor.set(f.crystal ? '#d9e6ee' : '#ffffff');
  mat.attenuationDistance = f.crystal ? 0.25 : Infinity;
  mat.envMapIntensity = f.crystal ? 1.6 : 1.25;
  mat.sheen = f.crystal ? 1 : 0;
  mat.sheenColor.set('#bfe3ff');
  // brushed metal: highlights stretch along the wire (uv u runs along every swept part)
  mat.anisotropy = f.metal > 0.5 ? 0.55 : 0;
  mat.needsUpdate = true;
  return mat;
}

export function lensMaterial(t: Tint, inside = false, m?: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const mat = m ?? new THREE.MeshPhysicalMaterial();
  if (inside) {
    mat.color.set(t.color);
    mat.metalness = 0;
    mat.roughness = 0.1;
    mat.opacity = t.id === 'clear' ? 0.1 : Math.min(0.82, t.opacity * 0.92);
    mat.iridescence = 0;
    mat.envMapIntensity = 0;
    mat.clearcoat = 0;
    mat.specularIntensity = 0;
    mat.roughness = 1;
  } else {
    // real tinted glass: you see through the tint, the coating reflects at full strength (more at grazing angles),
    // mirror coatings colour the reflection, and the tint is graded (darker at the top) like real sun lenses
    mat.color.set(t.color);
    mat.metalness = t.mirror * 0.35;
    mat.roughness = 0.05;
    mat.ior = 1.6;
    mat.specularIntensity = 1;
    mat.specularColor.set('#ffffff').lerp(new THREE.Color(t.css), t.mirror * 0.8);
    mat.opacity = t.opacity;
    mat.iridescence = t.mirror > 0.5 ? 0.45 : 0;
    mat.iridescenceIOR = 1.8;
    mat.envMapIntensity = 0.9 + t.mirror * 0.6;
    // a mirror coating glows faintly in its own colour (it reflects the lit scene around it)
    mat.emissive.set(t.css).multiplyScalar(t.mirror * t.mirror * 0.1);
    mat.opacity = 1;
    mat.clearcoat = 0;
    glassBlend(mat);
  }
  mat.clearcoatRoughness = 0.02;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Lenses are drawn in two passes, like real tinted glass: a multiply pass (tintMat) darkens and colours what is behind
 * the lens, then this material adds only the reflections on top (additive, so they keep full strength).
 */
function glassBlend(mat: THREE.MeshPhysicalMaterial): void {
  mat.blending = THREE.CustomBlending;
  mat.blendSrc = THREE.SrcAlphaFactor;
  mat.blendDst = THREE.OneFactor;
  mat.premultipliedAlpha = false;
  if (mat.userData.glass) return;
  mat.userData.glass = true;
  const prev = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight -= totalDiffuse;\n#include <opaque_fragment>');
    prev(sh, r);
  };
  mat.needsUpdate = true;
}


// ---------- Balad: a real scanned frame (Poly Haven "Round Spectacles", CC0) ----------

const BALAD_S = 8.5; // metres of the scan -> catalogue units (lens centre lands on x = +-0.27, like the procedural round frames)
interface BaladAsset {
  front: THREE.BufferGeometry;
  temples: { side: number; geo: THREE.BufferGeometry; pivot: THREE.Vector3 }[];
  lens: THREE.BufferGeometry;
  maps: { map: THREE.Texture | null; normalMap: THREE.Texture | null; orm: THREE.Texture | null };
}
let baladP: Promise<BaladAsset> | null = null;
function loadBalad(): Promise<BaladAsset> {
  const lm = new THREE.LoadingManager();
  lm.setURLModifier((u) => u.replace('/textures/', '/').replace(/^textures\//, `${import.meta.env.BASE_URL}models/balad/`));
  baladP ??= new GLTFLoader(lm).loadAsync(`${import.meta.env.BASE_URL}models/balad/round_spectacles.gltf`).then((gltf) => {
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    const frameMesh = meshes.find((m) => (m.material as THREE.Material).name === 'round_spectacles') ?? meshes[0];
    const glassMesh = meshes.find((m) => m !== frameMesh) ?? meshes[0];
    const fm = frameMesh.material as THREE.MeshStandardMaterial;
    const g = frameMesh.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const ix = g.getIndex()!;
    const HZ = -0.012; // hinge plane
    const front: number[] = [];
    const tp: Record<number, number[]> = { 1: [], [-1]: [] };
    for (let i = 0; i < ix.count; i += 3) {
      const a = ix.getX(i), b = ix.getX(i + 1), c = ix.getX(i + 2);
      const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const x = pos.getX(a) + pos.getX(b) + pos.getX(c);
      if (z < HZ) tp[x >= 0 ? 1 : -1].push(a, b, c);
      else front.push(a, b, c);
    }
    const sub = (idx: number[]) => {
      const r = new THREE.BufferGeometry();
      for (const k of Object.keys(g.attributes)) r.setAttribute(k, g.getAttribute(k));
      r.setIndex(idx);
      r.userData.shared = true;
      return r;
    };
    const temples = [1, -1].map((side) => {
      // pivot: the hinge, at the hinge plane on the outermost edge of the front
      let sx = 0, sy = 0, n = 0, mx = 0;
      for (let i = 0; i < pos.count; i++) if (side * pos.getX(i) > 0 && Math.abs(pos.getZ(i) - HZ) < 0.003) mx = Math.max(mx, Math.abs(pos.getX(i)));
      for (let i = 0; i < pos.count; i++) if (side * pos.getX(i) > 0 && Math.abs(pos.getZ(i) - HZ) < 0.003 && Math.abs(pos.getX(i)) > mx - 0.006) { sx += pos.getX(i); sy += pos.getY(i); n++; }
      return { side, geo: sub(tp[side]), pivot: new THREE.Vector3(sx / n, sy / n, HZ) };
    });
    // lens: original positions/normals, own vertex colours for the graded tint
    const gp = glassMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const lens = new THREE.BufferGeometry();
    lens.setAttribute('position', gp);
    lens.setAttribute('normal', glassMesh.geometry.getAttribute('normal'));
    lens.setIndex(glassMesh.geometry.getIndex());
    const vc: number[] = [];
    for (let i = 0; i < gp.count; i++) {
      const k = THREE.MathUtils.lerp(0.55, 1, THREE.MathUtils.smoothstep(gp.getY(i), 0.013, -0.022));
      vc.push(k, k, k);
    }
    lens.setAttribute('color', new THREE.Float32BufferAttribute(vc, 3));
    lens.userData.shared = true;
    return { front: sub(front), temples, lens, maps: { map: fm.map, normalMap: fm.normalMap, orm: fm.metalnessMap ?? fm.roughnessMap } };
  });
  return baladP;
}

// ---------- the glasses ----------

interface Part {
  obj: THREE.Object3D;
  base: THREE.Vector3;
  dir: THREE.Vector3;
  spin?: THREE.Euler;
}

export class Glasses {
  readonly group = new THREE.Group();
  readonly frameMat = new THREE.MeshPhysicalMaterial();
  readonly lensMat = new THREE.MeshPhysicalMaterial();
  /** see-through tint of the lenses: multiplies what is behind (graded darker at the top through vertex colours) */
  readonly tintMat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.MultiplyBlending, premultipliedAlpha: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  readonly tintBase = new THREE.Color(1, 1, 1);
  /** 0..1: how much of the tint shows (fades with the lenses) */
  tintAmount = 1;
  /** the cut edge of the lens: dark, glossy glass */
  readonly edgeMat = new THREE.MeshPhysicalMaterial({ color: '#0d0d0f', roughness: 0.2, metalness: 0, clearcoat: 1, side: THREE.DoubleSide });
  readonly tipMat = new THREE.MeshPhysicalMaterial({ color: '#141414', roughness: 0.35, clearcoat: 1 });
  readonly padMat = new THREE.MeshPhysicalMaterial({ color: '#e9f2f5', roughness: 0.15, transparent: true, opacity: 0.55, clearcoat: 1 });
  readonly engraveMat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.6, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 });
  readonly logoMat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.6, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 });
  /** world-space anchors for UI labels */
  readonly anchors: Record<string, THREE.Object3D> = {};
  private parts: Part[] = [];
  private temples: { obj: THREE.Group; side: number }[] = [];
  private engravePlane?: THREE.Mesh;
  private finish?: Finish;
  private engraving = '';
  model?: Model;
  private inside: boolean;

  constructor(inside = false) {
    this.inside = inside;
  }

  build(model: Model): void {
    this.model = model;
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh && !o.geometry.userData.shared) o.geometry.dispose();
    });
    this.group.clear();
    this.ready = Promise.resolve();
    this.parts = [];
    this.temples = [];
    this.engravePlane = undefined;
    for (const k of Object.keys(this.anchors)) delete this.anchors[k];
    if (model.id === 'balad') {
      this.ready = loadBalad().then((a) => {
        if (this.model === model) this.buildBalad(a);
      });
      return;
    }
    const s = model.lens;
    const base = outline(s);
    const cx = model.bridge / 2 + s.w + model.rim * 1.2;
    const wrap = model.wrap;
    const fz = (x: number) => -wrap * x * x;
    const add = (obj: THREE.Object3D, dir: THREE.Vector3, spin?: THREE.Euler) => {
      this.group.add(obj);
      this.parts.push({ obj, base: obj.position.clone(), dir, spin });
      return obj;
    };

    const shieldPts = model.shield ? shieldOutline(s, cx + s.w) : null;
    const acetateOuter: THREE.Vector2[][] = [];
    const acetateHoles: THREE.Vector2[][] = [];
    const pins: THREE.Vector2[] = [];
    let lensG: THREE.Group | null = null;
    for (const side of [1, -1]) {
      // world-space outline for this side, kept counter-clockwise
      let pts = shieldPts ? shieldPts.map((p) => p.clone()) : base.map((p) => new V2(side * (cx + p.x), p.y));
      if (side < 0 && !shieldPts) pts = pts.reverse();
      if (!shieldPts || side > 0) {

      // --- lens (polar grid so it can carry a real base curve) ---
      const R = 10;
      const N = pts.length;
      const pos: number[] = [];
      const idx: number[] = [];
      const ccx = shieldPts ? 0 : side * cx;
      // a shield is near-cylindrical (wrap across, almost flat top to bottom): its reflections stretch into streaks
      const bulge = shieldPts ? 0.012 : 0.035;
      pos.push(ccx, 0, fz(ccx) + bulge);
      for (let r = 1; r <= R; r++) {
        const k = r / R;
        for (const p of pts) {
          const x = ccx + (p.x - ccx) * k;
          const y = p.y * k;
          pos.push(x, y, fz(x) + bulge * (1 - k * k));
        }
      }
      for (let i = 0; i < N; i++) idx.push(0, 1 + i, 1 + ((i + 1) % N));
      for (let r = 1; r < R; r++) {
        const o = 1 + (r - 1) * N;
        const o2 = o + N;
        for (let i = 0; i < N; i++) {
          const a = o + i;
          const b = o + ((i + 1) % N);
          const c = o2 + i;
          const d = o2 + ((i + 1) % N);
          idx.push(a, c, b, b, c, d);
        }
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      lg.setIndex(idx);
      // exact normals of the lens surface (z = wrap + a spherical base curve), not averaged triangle normals: averaging
      // left a bright seam along the polar grid's first spoke in every reflection
      {
        const W = shieldPts ? cx + s.w : s.w;
        const nrm: number[] = [];
        for (let i = 0; i < pos.length; i += 3) {
          const x = pos[i];
          const y = pos[i + 1];
          const dzdx = -2 * wrap * x - (2 * bulge * (x - ccx)) / (W * W);
          const dzdy = (-2 * bulge * y) / (s.h * s.h);
          const l = Math.hypot(dzdx, dzdy, 1);
          nrm.push(-dzdx / l, -dzdy / l, 1 / l);
        }
        lg.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      }
      // tint grade: darker at the top, like real sun lenses (vertex colour multiplies the tint transmission)
      const vc: number[] = [];
      for (let i = 0; i < pos.length; i += 3) {
        const g = THREE.MathUtils.lerp(0.55, 1, THREE.MathUtils.smoothstep(pos[i + 1], s.h * 0.6, -s.h));
        vc.push(g, g, g);
      }
      lg.setAttribute('color', new THREE.Float32BufferAttribute(vc, 3));
      const lens = new THREE.Mesh(lg, this.lensMat);
      lens.renderOrder = 3;
      lensG = new THREE.Group();
      lensG.add(lens);
      if (!this.inside) {
        const tint = new THREE.Mesh(lg, this.tintMat);
        tint.renderOrder = 2;
        tint.onBeforeRender = () => this.tintMat.color.setRGB(1, 1, 1).lerp(this.tintBase, this.tintAmount);
        lensG.add(tint);
      }
      if (!this.inside) {
        // the lens has a real edge (~2 mm of glass): a dark band that shows when the frame turns, like a cut lens
        const T = 0.019;
        const ep: number[] = [];
        const ei: number[] = [];
        for (let i = 0; i < N; i++) {
          const q = pts[i];
          const z = fz(q.x);
          ep.push(q.x, q.y, z, q.x, q.y, z - T);
        }
        for (let i = 0; i < N; i++) {
          const a0 = i * 2;
          const b0 = ((i + 1) % N) * 2;
          ei.push(a0, b0, a0 + 1, b0, b0 + 1, a0 + 1);
        }
        const eg = new THREE.BufferGeometry();
        eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3));
        eg.setIndex(ei);
        eg.computeVertexNormals();
        lensG.add(new THREE.Mesh(eg, this.edgeMat));
      }
      add(lensG, shieldPts ? new V3(0, 0.04, 0.32) : new V3(side * 0.32, 0.02, 0.16));
      }

      // --- rim ---
      if (!shieldPts) {
      let rim: THREE.Mesh | undefined;
      if (model.acetate) {
        // one-piece front: collected here, milled as a single part after both sides are known
        acetateOuter.push(offset(pts, (_nx, ny) => model.rim * (1.25 + 0.9 * Math.max(0, ny))));
        acetateHoles.push(offset(pts, () => -0.006));
      }
      if (!model.acetate) {
        rim = new THREE.Mesh(eyewire(pts, (x) => fz(x) + 0.002, model.rim * 0.55, model.rim * 1.05), this.frameMat);
      }
      if (!model.acetate) {
        const rimG = new THREE.Group();
        rimG.add(rim!);
        add(rimG, new V3(side * 0.05, 0, 0.18));
      }
      }

      // --- endpiece + hinge ---
      let hinge = pts[0];
      for (const p of pts) if (p.y > s.h * 0.25 && side * p.x > side * hinge.x) hinge = p;
      const hx = hinge.x + side * (model.acetate ? model.rim * 1.4 : model.rim);
      const hy = Math.min(hinge.y, s.h * 0.65);
      const hz = fz(hx);
      if (model.acetate) pins.push(new V2(hinge.x + side * model.rim * 0.2, hy));
      const endLen = 0.09 + wrap * 0.15;
      const endA = model.acetate ? model.rim * 0.9 : 0.014;
      const end = new THREE.Mesh(
        sweep([new V3(hx - side * 0.02, hy, hz + 0.01), new V3(hx + side * 0.005, hy, hz - endLen * 0.5), new V3(hx + side * 0.01, hy, hz - endLen)], () => [endA * 0.8, endA * 1.6], 10),
        this.frameMat,
      );
      add(end, new V3(side * 0.25, 0.05, 0.1));
      // hinge barrel
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.05, 16), this.inside ? this.frameMat : new THREE.MeshPhysicalMaterial({ color: '#9aa0a8', metalness: 1, roughness: 0.25 }));
      barrel.position.set(hx + side * 0.012, hy, hz - endLen);
      add(barrel, new V3(side * 0.5, 0.08, -0.05));
      end.visible = barrel.visible = !this.inside;
      if (side > 0) this.anchors.hinge = barrel;

      // --- temple ---
      const temple = new THREE.Group();
      temple.position.set(hx + side * 0.012, hy, hz - endLen);
      const tw = model.acetate ? model.rim * 0.55 : 0.0075;
      const th = model.acetate ? 0.032 : 0.019;
      const tp = [new V3(0, 0, 0), new V3(side * 0.012, -0.005, -0.4), new V3(side * 0.02, -0.02, -0.92), new V3(side * 0.02, -0.07, -1.12), new V3(side * 0.01, -0.2, -1.28)];
      const arm = new THREE.Mesh(sweep(tp, (t) => [tw, th * (1 - t * 0.35)]), this.frameMat);
      temple.add(arm);
      if (!model.acetate) {
        const tip = new THREE.Mesh(sweep([tp[2].clone().lerp(tp[1], 0.3), tp[2], tp[3], tp[4]], (t) => [tw * 1.9, th * 1.15 * (1 - t * 0.25)]), this.tipMat);
        temple.add(tip);
      }
      // engraving (left) / logo (right) on the outer face
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.042), side < 0 ? this.engraveMat : this.logoMat);
      plane.position.set(side * (0.012 * (0.3 / 0.4) + tw + 0.0016), -0.004, -0.3);
      plane.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      plane.rotation.z = side < 0 ? -0.012 : 0.012;
      temple.add(plane);
      if (side < 0) {
        this.engravePlane = plane;
        this.anchors.engraving = plane;
      }
      const tAnchor = new THREE.Object3D();
      tAnchor.position.set(side * 0.02, -0.02, -0.85);
      temple.add(tAnchor);
      if (side > 0) this.anchors.temple = tAnchor;
      add(temple, new V3(side * 0.55, 0.04, -0.25));
      temple.visible = !this.inside; // in the rider's view the temples would pass beside the camera
      this.temples.push({ obj: temple, side });

      // --- nose pads (wire frames) ---
      if (!model.acetate && !this.inside && !shieldPts) {
        let inner = pts[0];
        for (const p of pts) if (p.y < 0 && p.y > -s.h * 0.75 && side * p.x < side * inner.x) inner = p;
        const px = inner.x + side * 0.018;
        const padG = new THREE.Group();
        const pad = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.padMat);
        pad.scale.set(0.016, 0.03, 0.006);
        pad.position.set(px - side * 0.03, inner.y - 0.02, fz(px) - 0.07);
        pad.rotation.y = -side * 0.6;
        const armP = new THREE.Mesh(sweep([new V3(inner.x, inner.y + 0.03, fz(inner.x)), new V3(px - side * 0.02, inner.y + 0.01, fz(px) - 0.04), new V3(px - side * 0.03, inner.y - 0.02, fz(px) - 0.065)], () => [0.003, 0.003], 8), this.frameMat);
        padG.add(pad, armP);
        add(padG, new V3(side * 0.08, -0.35, 0.05));
        if (side > 0) this.anchors.pads = pad;
      }
      if (side > 0) {
        const la = new THREE.Object3D();
        la.position.set(cx + s.w * 0.35, -s.h * 0.2, fz(cx) + 0.035);
        lensG?.add(la);
        this.anchors.lens = la;
      }
    }

    // --- bridge(s) ---
    const rp = shieldPts ?? base.map((p) => new V2(cx + p.x, p.y));
    let ib = rp[0];
    for (const p of rp) if (p.y > s.h * 0.2 && p.y < s.h * 0.75 && p.x < ib.x) ib = p;
    const bridgeG = new THREE.Group();
    const bw = model.acetate ? model.rim * 0.9 : model.rim * 1.05;
    const bh = model.acetate ? model.rim * 1.6 : model.rim * 1.05;
    if (model.acetate && acetateOuter.length === 2) {
      // the bridge is part of the same sheet: a band between the rims at the nose, filleted into them like a milled part
      const bx = ib.x + model.rim;
      const band = [new V2(-bx, ib.y - model.rim * 1.4), new V2(bx, ib.y - model.rim * 1.4), new V2(bx, ib.y + model.rim * 2.4), new V2(-bx, ib.y + model.rim * 2.4)];
      const outer = unionOutline([...acetateOuter, band], { fillet: model.rim * 0.9 });
      const shape = new THREE.Shape(outer);
      for (const h of acetateHoles) shape.holes.push(new THREE.Path(h));
      const depth = model.rim * 1.1;
      const g = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: model.rim * 0.45,
        bevelSize: model.rim * 0.4,
        bevelSegments: 5,
        curveSegments: 4,
      });
      g.translate(0, 0, -depth / 2);
      const P = g.getAttribute('position') as THREE.BufferAttribute;
      const Nn = g.getAttribute('normal') as THREE.BufferAttribute;
      const nv = new V3();
      const yAxis = new V3(0, 1, 0);
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i);
        P.setZ(i, P.getZ(i) + fz(x) + 0.006);
        nv.set(Nn.getX(i), Nn.getY(i), Nn.getZ(i)).applyAxisAngle(yAxis, Math.atan(2 * wrap * x));
        Nn.setXYZ(i, nv.x, nv.y, nv.z);
      }
      const front = new THREE.Group();
      front.add(new THREE.Mesh(g, this.frameMat));
      // the hinge is riveted through the front: two polished pins show on each corner, like every real acetate frame
      const pinMat = new THREE.MeshPhysicalMaterial({ color: '#c9ccd1', metalness: 1, roughness: 0.18 });
      const pinG = new THREE.CylinderGeometry(0.0065, 0.0065, 0.004, 20);
      pinG.rotateX(Math.PI / 2);
      for (const pp of pins) {
        for (const dy of [-0.016, 0.016]) {
          const pin = new THREE.Mesh(pinG, pinMat);
          pin.position.set(pp.x, pp.y + dy, fz(pp.x) + 0.006 + depth / 2 + model.rim * 0.45);
          pin.rotation.y = -Math.atan(2 * wrap * pp.x);
          front.add(pin);
        }
      }
      add(front, new V3(0, 0, 0.18));
    }
    if (!shieldPts && !model.acetate) bridgeG.add(
      new THREE.Mesh(
        sweep([new V3(ib.x + 0.01, ib.y, fz(ib.x)), new V3(model.bridge * 0.35, ib.y + 0.03, 0.012), new V3(0, ib.y + 0.045, 0.016), new V3(-model.bridge * 0.35, ib.y + 0.03, 0.012), new V3(-ib.x - 0.01, ib.y, fz(ib.x))], () => [bh, bw]),
        this.frameMat,
      ),
    );
    let top = rp[0];
    for (const p of rp) if (p.y > top.y) top = p;
    if (model.doubleBridge || model.browBar) {
      // the bar is soldered onto the rims: its ends sit on the top of each rim, the middle arches over the nose
      const rimTop = (x: number) => {
        let y = -1;
        for (const p of rp) if (Math.abs(p.x - x) < 0.03 && p.y > y) y = p.y;
        return y > -1 ? y : top.y;
      };
      const reach = model.browBar ? cx + s.w * 0.9 : cx - s.w * 0.45;
      const yEnd = rimTop(reach) + model.rim * (model.browBar ? 1.6 : 0.5);
      const yMid = Math.max(yEnd, top.y) + (model.browBar ? 0.012 : 0.004);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 10; i++) {
        const x = -reach + (2 * reach * i) / 10;
        const u = x / reach;
        pts.push(new V3(x, yEnd + (yMid - yEnd) * (1 - u * u), fz(x) + 0.006));
      }
      bridgeG.add(new THREE.Mesh(sweep(pts, () => [bw * (model.browBar ? 1.8 : 0.9), bw * (model.browBar ? 0.9 : 0.9)]), this.frameMat));
    }
    add(bridgeG, new V3(0, 0.42, 0.12));
    const ba = new THREE.Object3D();
    ba.position.set(0, ib.y + 0.045, 0.02);
    bridgeG.add(ba);
    this.anchors.bridge = ba;

    if (this.finish) this.setEngraving(this.engraving, true);
  }

  private baladAsset?: BaladAsset;
  /** resolves when the built model has its geometry (the scanned Balad loads asynchronously) */
  ready: Promise<void> = Promise.resolve();

  /** the scanned frame: front + lenses as is, temples cut off at the hinge plane and hung on hinge pivots */
  private buildBalad(a: BaladAsset): void {
    this.baladAsset = a;
    this.group.clear();
    this.parts = [];
    this.temples = [];
    for (const k of Object.keys(this.anchors)) delete this.anchors[k];
    const S = BALAD_S;
    const add = (obj: THREE.Object3D, dir: THREE.Vector3) => {
      this.group.add(obj);
      this.parts.push({ obj, base: obj.position.clone(), dir });
      return obj;
    };
    const front = new THREE.Group();
    const fm = new THREE.Mesh(a.front, this.frameMat);
    fm.scale.setScalar(S);
    front.add(fm);
    add(front, new V3(0, 0, 0.18));
    // lenses
    const lensG = new THREE.Group();
    const lens = new THREE.Mesh(a.lens, this.lensMat);
    lens.renderOrder = 3;
    lens.scale.setScalar(S);
    lensG.add(lens);
    if (!this.inside) {
      const tint = new THREE.Mesh(a.lens, this.tintMat);
      tint.renderOrder = 2;
      tint.scale.setScalar(S);
      tint.onBeforeRender = () => this.tintMat.color.setRGB(1, 1, 1).lerp(this.tintBase, this.tintAmount);
      lensG.add(tint);
    }
    const la = new THREE.Object3D();
    la.position.set(0.31, -0.04, 0.03);
    lensG.add(la);
    this.anchors.lens = la;
    add(lensG, new V3(0, 0.02, 0.32));
    // temples
    for (const t of a.temples) {
      const pivot = new THREE.Group();
      pivot.position.copy(t.pivot).multiplyScalar(S);
      const m = new THREE.Mesh(t.geo, this.frameMat);
      m.scale.setScalar(S);
      m.position.copy(t.pivot).multiplyScalar(-S);
      pivot.add(m);
      const anc = new THREE.Object3D();
      anc.position.set(t.side * 0.02, -0.02, -0.85);
      pivot.add(anc);
      if (t.side > 0) {
        this.anchors.temple = anc;
        this.anchors.hinge = pivot;
      }
      add(pivot, new V3(t.side * 0.55, 0.04, -0.25));
      pivot.visible = !this.inside;
      this.temples.push({ obj: pivot, side: t.side });
    }
    const ba = new THREE.Object3D();
    ba.position.set(0, 0.1, 0.02);
    front.add(ba);
    this.anchors.bridge = ba;
    if (this.finish) this.setFinish(this.finish);
    if (this.tintDone) this.setTint(this.tintDone);
  }

  private tintDone?: Tint;
  private scanLook(): void {
    const a = this.baladAsset;
    const f = this.finish;
    if (!a || !f || this.model?.id !== 'balad') return;
    const m = this.frameMat;
    // keep the scan's real relief, wear and roughness, but take the colour from the finish: the scan's own albedo is aged brass, which turns every finish to mud
    m.normalMap = a.maps.normalMap;
    m.aoMap = a.maps.orm;
    m.roughnessMap = a.maps.orm;
    m.metalnessMap = a.maps.orm;
    m.metalness = f.metal > 0.5 ? 1 : f.metal;
    m.roughness = Math.min(1, f.rough * 2.5);
    m.clearcoat = f.metal < 0.5 ? 0.6 : 0.15;
    m.transmission = 0;
    m.anisotropy = 0;
    m.needsUpdate = true;
  }

  setFinish(f: Finish): void {
    this.finish = f;
    frameMaterial(f, this.frameMat);
    if (this.model?.id !== 'balad') {
      for (const k of ['normalMap', 'aoMap', 'roughnessMap', 'metalnessMap'] as const) this.frameMat[k] = null;
    }
    this.scanLook();
    this.tipMat.color.set(f.crystal ? '#d8e2e8' : f.tortoise ? '#3a1a07' : f.id === 'gold' ? '#2a1d10' : '#141414');
    this.tipMat.transparent = !!f.crystal;
    this.tipMat.opacity = f.crystal ? 0.45 : 1;
    const dark = new THREE.Color(f.color).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
    const txt = (s: string) => textTexture(s, dark ? '#b9bcc2' : '#2b2b2e', dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.5)');
    this.logoMat.map?.dispose();
    this.logoMat.map = txt('MESA · HIGH DESERT');
    this.logoMat.needsUpdate = true;
    this.setEngraving(this.engraving, true);
  }

  setTint(t: Tint): void {
    this.tintDone = t;
    lensMaterial(t, this.inside, this.lensMat);
    this.edgeMat.color.set(t.color).multiplyScalar(0.6);
    // transmission: the tint's hue, as dark as the lens category
    const hue = new THREE.Color(t.css);
    const mx = Math.max(hue.r, hue.g, hue.b) || 1;
    this.tintBase.setRGB(hue.r / mx, hue.g / mx, hue.b / mx).multiplyScalar(0.75).addScalar(0.25).multiplyScalar(1 - t.opacity);
  }

  setEngraving(text: string, force = false): void {
    if (!force && text === this.engraving) return;
    this.engraving = text;
    const f = this.finish;
    this.engraveMat.map?.dispose();
    this.engraveMat.map = null;
    if (text.trim() && f) {
      const dark = new THREE.Color(f.color).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
      this.engraveMat.map = textTexture(text.toUpperCase(), dark ? '#c7cad0' : '#232326', dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.55)');
    }
    if (this.engravePlane) this.engravePlane.visible = !!this.engraveMat.map;
    this.engraveMat.needsUpdate = true;
  }

  /** 0 = assembled, 1 = fully exploded */
  explode(e: number): void {
    for (const p of this.parts) {
      p.obj.position.copy(p.base).addScaledVector(p.dir, e);
    }
  }

  /** 0 = open, 1 = folded flat */
  showTemples(v: boolean): void {
    for (const t of this.temples) t.obj.visible = v && !this.inside;
  }

  fold(f: number): void {
    for (const t of this.temples) t.obj.rotation.y = t.side * f * 1.42;
  }
}
