// Procedural eyewear. Every model is generated from the numbers in data.ts:
// lens outline (superellipse + aviator drop / cat-eye lift), wire or acetate rims,
// bridges, hinges, swept temples, nose pads and engraving decals.
import * as THREE from 'three';
import type { Finish, LensShape, Model, Tint } from '../data';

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
      y -= s.pinch * s.h * Math.max(0, -xn) ** 2;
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

// ---------- textures ----------

let tortoiseTex: THREE.CanvasTexture | null = null;
function tortoise(): THREE.CanvasTexture {
  if (tortoiseTex) return tortoiseTex;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a1a07';
  g.fillRect(0, 0, 512, 512);
  const blobs = [
    ['rgba(196,110,32,0.55)', 160, 60],
    ['rgba(230,160,70,0.45)', 220, 40],
    ['rgba(20,8,2,0.6)', 140, 50],
    ['rgba(120,54,12,0.7)', 260, 70],
  ] as const;
  for (const [col, count, r] of blobs) {
    for (let i = 0; i < count; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const rr = (0.2 + Math.random()) * r * 0.5;
      const grd = g.createRadialGradient(x, y, 0, x, y, rr);
      grd.addColorStop(0, col);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(x, y, rr * 1.8, rr, Math.random() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
  tortoiseTex = new THREE.CanvasTexture(c);
  tortoiseTex.colorSpace = THREE.SRGBColorSpace;
  tortoiseTex.wrapS = tortoiseTex.wrapT = THREE.RepeatWrapping;
  tortoiseTex.repeat.set(3, 3);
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
  mat.transparent = !!f.crystal;
  mat.opacity = f.crystal ? 0.38 : 1;
  mat.depthWrite = !f.crystal;
  mat.envMapIntensity = f.crystal ? 2.2 : 1.25;
  mat.sheen = f.crystal ? 1 : 0;
  mat.sheenColor.set('#bfe3ff');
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
    mat.color.set(t.color).lerp(new THREE.Color(t.css), t.mirror * 0.75);
    mat.metalness = t.mirror;
    mat.roughness = 0.04;
    mat.opacity = t.opacity;
    mat.iridescence = t.mirror > 0.5 ? 0.55 : 0.1;
    mat.iridescenceIOR = 1.6;
    mat.envMapIntensity = 1.8;
    mat.specularIntensity = 1;
  }
  if (!inside) mat.clearcoat = 1;
  mat.clearcoatRoughness = 0.02;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;
  mat.needsUpdate = true;
  return mat;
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
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.group.clear();
    this.parts = [];
    this.temples = [];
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
      const bulge = shieldPts ? 0.05 : 0.035;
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
      lg.computeVertexNormals();
      const lens = new THREE.Mesh(lg, this.lensMat);
      lens.renderOrder = 2;
      lensG = new THREE.Group();
      lensG.add(lens);
      add(lensG, shieldPts ? new V3(0, 0.04, 0.32) : new V3(side * 0.32, 0.02, 0.16));
      }

      // --- rim ---
      if (!shieldPts) {
      let rim: THREE.Mesh;
      if (model.acetate) {
        const outer = offset(pts, (_nx, ny) => model.rim * (1.25 + 0.9 * Math.max(0, ny)));
        const hole = offset(pts, () => -0.006);
        const shape = new THREE.Shape(outer);
        shape.holes.push(new THREE.Path(hole));
        const depth = model.rim * 1.1;
        const g = new THREE.ExtrudeGeometry(shape, {
          depth,
          bevelEnabled: true,
          bevelThickness: model.rim * 0.45,
          bevelSize: model.rim * 0.4,
          bevelSegments: 4,
          curveSegments: 4,
        });
        g.translate(0, 0, -depth / 2);
        // bend onto the wrap curve, rotating normals with it
        const P = g.getAttribute('position') as THREE.BufferAttribute;
        const Nn = g.getAttribute('normal') as THREE.BufferAttribute;
        const nv = new V3();
        for (let i = 0; i < P.count; i++) {
          const x = P.getX(i);
          P.setZ(i, P.getZ(i) + fz(x) + 0.006);
          nv.set(Nn.getX(i), Nn.getY(i), Nn.getZ(i)).applyAxisAngle(new V3(0, 1, 0), Math.atan(2 * wrap * x));
          Nn.setXYZ(i, nv.x, nv.y, nv.z);
        }
        rim = new THREE.Mesh(g, this.frameMat);
      } else {
        const p3 = pts.map((p) => new V3(p.x, p.y, fz(p.x) + 0.002));
        const curve = new THREE.CatmullRomCurve3(p3, true, 'centripetal');
        rim = new THREE.Mesh(new THREE.TubeGeometry(curve, 220, model.rim, 10, true), this.frameMat);
      }
      const rimG = new THREE.Group();
      rimG.add(rim);
      add(rimG, new V3(side * 0.05, 0, 0.18));
      }

      // --- endpiece + hinge ---
      let hinge = pts[0];
      for (const p of pts) if (p.y > s.h * 0.25 && side * p.x > side * hinge.x) hinge = p;
      const hx = hinge.x + side * (model.acetate ? model.rim * 1.4 : model.rim);
      const hy = Math.min(hinge.y, s.h * 0.65);
      const hz = fz(hx);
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
    if (!shieldPts) bridgeG.add(
      new THREE.Mesh(
        sweep([new V3(ib.x + 0.01, ib.y, fz(ib.x)), new V3(model.bridge * 0.35, ib.y + 0.03, 0.012), new V3(0, ib.y + 0.045, 0.016), new V3(-model.bridge * 0.35, ib.y + 0.03, 0.012), new V3(-ib.x - 0.01, ib.y, fz(ib.x))], () => [bh, bw]),
        this.frameMat,
      ),
    );
    let top = rp[0];
    for (const p of rp) if (p.y > top.y) top = p;
    if (model.doubleBridge || model.browBar) {
      const y = top.y + (model.browBar ? 0.02 : 0.005);
      const pts: THREE.Vector3[] = [];
      const reach = model.browBar ? cx + s.w * 0.9 : cx - s.w * 0.55;
      for (let i = 0; i <= 8; i++) {
        const x = -reach + (2 * reach * i) / 8;
        const sag = model.browBar ? 0.012 * Math.cos((x / reach) * Math.PI) : -0.006 * (1 - (x / reach) ** 2);
        pts.push(new V3(x, y + sag, fz(x) + 0.006));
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

  setFinish(f: Finish): void {
    this.finish = f;
    frameMaterial(f, this.frameMat);
    this.tipMat.color.set(f.crystal ? '#d8e2e8' : f.tortoise ? '#3a1a07' : f.id === 'gold' ? '#2a1d10' : '#141414');
    this.tipMat.transparent = !!f.crystal;
    this.tipMat.opacity = f.crystal ? 0.45 : 1;
    const dark = new THREE.Color(f.color).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
    const txt = (s: string) => textTexture(s, dark ? '#b9bcc2' : '#2b2b2e', dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.5)');
    this.logoMat.map?.dispose();
    this.logoMat.map = txt('AYN · AMMAN');
    this.logoMat.needsUpdate = true;
    this.setEngraving(this.engraving, true);
  }

  setTint(t: Tint): void {
    lensMaterial(t, this.inside, this.lensMat);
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
