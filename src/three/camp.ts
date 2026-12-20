// "After hours": a night camp in the high desert. Own lazy canvas, scroll-driven dolly from the wide shot to the sunglasses.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { getLang, onLang } from '../i18n';
import '../camp.css';

const COPY = {
  en: { eye: 'After hours', title: 'Off the grid.<br>Still in focus.', line: 'Tested where the road ends: 46 °C at noon, −4 °C by midnight. The hinges don’t notice.' },
  ar: { eye: 'بعد الدوام', title: 'خارج الشبكة.<br>والرؤية ما زالت واضحة.', line: 'جُرّبت حيث ينتهي الطريق: ٤٦ °م عند الظهر و −٤ °م عند منتصف الليل. والمفصلات لا تلاحظ.' },
};
const BASE = `${import.meta.env.BASE_URL}models/`;
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const ease = (t: number) => t * t * (3 - 2 * t);

export function initCamp(after: Element): void {
  const sec = document.createElement('section');
  sec.id = 'camp'; sec.className = 'camp';
  sec.innerHTML = `<div class="camp-stick"><canvas></canvas><div class="camp-copy"><p class="camp-eyebrow"></p><h2 class="camp-title"></h2><p class="camp-line"></p></div></div>`;
  after.after(sec);
  const $ = (s: string) => sec.querySelector(s) as HTMLElement;
  const setCopy = () => { const c = COPY[getLang() === 'ar' ? 'ar' : 'en']; $('.camp-eyebrow').textContent = c.eye; $('.camp-title').innerHTML = c.title; $('.camp-line').textContent = c.line; };
  setCopy(); onLang(setCopy);

  const canvas = sec.querySelector('canvas') as HTMLCanvasElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let started = false, visible = false, raf = 0, stop: (() => void) | null = null;
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !started) { started = true; stop = start(); }
    if (visible && started && !raf) loop?.();
  }, { rootMargin: '50% 0px' });
  io.observe(sec);
  let loop: (() => void) | null = null;

  function start() {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, coarse ? 1.25 : 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.35;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0b09); scene.fog = new THREE.Fog(0x0c0b09, 14, 55);
    const cam = new THREE.PerspectiveCamera(36, 1, 0.05, 200);

    // light
    { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.22; pm.dispose(); }
    scene.add(new THREE.HemisphereLight(0x3a4c6c, 0x2a2214, 0.9));
    const moon = new THREE.DirectionalLight(0x9fb6d6, 4.5); moon.position.set(-9, 14, -6); moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024); moon.shadow.radius = 5; moon.shadow.bias = -0.0004;
    Object.assign(moon.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
    scene.add(moon);
    const lantern = new THREE.PointLight(0xffb35a, 55, 12, 1.6); lantern.position.set(-5.4, 1.4, -2.6); scene.add(lantern);
    const rim = new THREE.PointLight(0xffb35a, 11, 3, 2); const key = new THREE.PointLight(0xbcd0ee, 4, 4, 2); scene.add(rim, key);

    // ground: sand canvas texture
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d')!; g.fillStyle = '#2a2418'; g.fillRect(0, 0, 512, 512);
    const img = g.getImageData(0, 0, 512, 512);
    for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * 34; img.data[i] += n; img.data[i + 1] += n * 0.9; img.data[i + 2] += n * 0.7; }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 90; i++) { g.strokeStyle = `rgba(${Math.random() < 0.5 ? '10,8,4' : '70,58,38'},0.12)`; g.lineWidth = 1 + Math.random() * 3; g.beginPath(); const y = Math.random() * 512; g.moveTo(0, y); g.bezierCurveTo(170, y + 14, 340, y - 14, 512, y + 6); g.stroke(); }
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(26, 26); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 64), new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

    // stars + moon
    const sp = new Float32Array(600 * 3);
    for (let i = 0; i < 600; i++) { const a = Math.random() * Math.PI * 2, e = 0.08 + Math.random() * 1.3, r = 90; sp.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r].map((v, k) => (k === 2 ? v : v)), i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xdfe8f5, size: 0.9, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 }));
    scene.add(stars);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(4, 40), new THREE.MeshBasicMaterial({ color: 0xe9eef5, fog: false }));
    disc.position.set(-36, 30, -80); disc.lookAt(0, 1, 0); scene.add(disc);

    // props
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const clones: THREE.Object3D[] = [];
    const place = async (file: string, size: number, axis: 'x' | 'y' | 'z', pos: THREE.Vector3, rotY: number, shadow = true) => {
      const gl = await loader.loadAsync(BASE + file); const o = gl.scene;
      let b = new THREE.Box3().setFromObject(o);
      const s = size / b.getSize(new THREE.Vector3())[axis]; o.scale.setScalar(s);
      const w = new THREE.Group(); w.add(o); w.rotation.y = rotY;
      b = new THREE.Box3().setFromObject(w); const ctr = b.getCenter(new THREE.Vector3());
      o.position.set(-ctr.x, -b.min.y, -ctr.z); w.position.copy(pos); scene.add(w); clones.push(w);
      o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = shadow; m.receiveShadow = true; } });
      return { w, o };
    };
    const FOCUS = new THREE.Vector3(1.9, 0.95, 1.4);
    Promise.all([
      place('props/rv.glb', 7, 'z', new THREE.Vector3(-4.2, 0, -5), 1.0),
      place('props/drum.glb', 0.9, 'y', new THREE.Vector3(1.9, 0, 1.4), 0.4),
      place('props/bucket.glb', 0.22, 'y', new THREE.Vector3(1.25, 0, 1.85), 0.9),
      place('frames/frame-a.glb', 0.14, 'x', new THREE.Vector3(1.9, 0.9, 1.4), -0.5),
    ]).then(([, drum, , fr]) => {
      const db = new THREE.Box3().setFromObject(drum.w);
      fr.w.position.set(FOCUS.x, db.max.y + 0.001, FOCUS.z); FOCUS.y = db.max.y + 0.05; rim.position.set(FOCUS.x + 0.25, FOCUS.y + 0.12, FOCUS.z - 0.45); // behind: the frame edges glow against the night key.position.set(FOCUS.x - 0.5, FOCUS.y + 0.7, FOCUS.z + 0.7);
      fr.o.traverse((m) => {
        const mesh = m as THREE.Mesh; if (!mesh.isMesh) return;
        const ms = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
        ms.forEach((mat) => { if (/lens|glass/i.test(mat.name + mesh.name)) { mat.transparent = false; mat.opacity = 1; mat.depthWrite = true; /* own colour, not see-through */ } });
      });
    }).catch((e) => console.warn('[camp] load failed', e));

    const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

    let p = 0, sm = reduce ? 0.5 : 0, last = performance.now();
    const target = new THREE.Vector3(), tmp = new THREE.Vector3();
    loop = () => {
      raf = 0; if (!visible) return;
      raf = requestAnimationFrame(loop!);
      const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
      const r = sec.getBoundingClientRect(); p = reduce ? 0.5 : Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
      sm = damp(sm, p, 5, dt); const e = ease(sm);
      const wide = innerWidth / innerHeight < 1;
      const a0 = 0.2, a1 = -0.55, ang = a0 + (a1 - a0) * e;
      const d0 = wide ? 19 : 14, d1 = 0.62, dist = d0 + (d1 - d0) * Math.pow(e, 1.8);
      const h0 = 3.2, h1 = FOCUS.y + 0.2; // ends low, the glasses seen against the desert, not the lid
      const te = Math.pow(e, 0.8); target.set(-1.2, 1.6, -2.2).lerp(tmp.copy(FOCUS), te); target.y = 1.6 + (FOCUS.y - 1.6) * te;
      cam.position.set(target.x + Math.sin(ang) * dist, h0 + (h1 - h0) * e, target.z + Math.cos(ang) * dist);
      cam.lookAt(target);
      lantern.intensity = 55 + Math.sin(now / 420) * 2 * (reduce ? 0 : 1);
      renderer.render(scene, cam);
    };
    if (visible) loop();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh || (o as THREE.Points).isPoints) { m.geometry?.dispose(); [m.material].flat().forEach((mt) => { if (mt) { Object.values(mt).forEach((v) => (v as THREE.Texture)?.isTexture && (v as THREE.Texture).dispose()); mt.dispose(); } }); } });
      renderer.dispose();
    };
  }
  window.addEventListener('pagehide', () => stop?.());
}
