// "The Specimens": the six modelled frames as lab specimens. A pinned section, one specimen per scroll step:
// the frame floats on a slate tray under a slow inspection light, with a caliper, a ruler and a tag card.
// One lazy WebGL renderer for the whole section. Also exports productThumb() for the bag.
import './specimens.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PRODUCTS, usd, type Product } from './products';
import { getLang, onLang, tx } from './i18n';
import type { Bag } from './bag';

const BASE = `${import.meta.env.BASE_URL}models/frames/`;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** real front width of each frame, mm (the height follows the model's own proportions) */
const WIDTH_MM: Record<string, number> = { 'w-madaba': 142, 'w-aqaba': 138, 'w-ajloun': 140, 'w-static': 136, 'w-highway': 144, 'w-dustdevil': 146 };

const L = {
  en: { eyebrow: 'The Specimens', head: 'Six frames, catalogued.', no: 'Specimen', kind: 'Kind', lens: 'Lens', wt: 'Weight', w: 'Width', add: 'Add to bag', try: 'Try on Walter', idx: 'Specimen index', hint: 'Drag to turn' },
  ar: { eyebrow: 'العيّنات', head: 'ستة إطارات، مفهرسة.', no: 'عيّنة', kind: 'النوع', lens: 'العدسة', wt: 'الوزن', w: 'العرض', add: 'أضف إلى الحقيبة', try: 'جرّبها على والتر', idx: 'فهرس العيّنات', hint: 'اسحب للتدوير' },
};
const lab = () => L[getLang()];

// ---------- frame models (shared by the section and the bag thumbnails) ----------
export interface FrameModel {
  group: THREE.Group;
  /** height / width of the front view */
  aspect: number;
  /** scale that makes it 2 units wide */
  k: number;
}
const models = new Map<string, Promise<FrameModel>>();

/** load one frame, centred, 2 units wide, front towards +z; lenses keep their colour but are opaque */
export function loadFrameModel(p: Product): Promise<FrameModel> {
  let m = models.get(p.id);
  if (!m) {
    m = loader.loadAsync(BASE + p.file).then((gltf) => {
      const s = gltf.scene;
      s.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        if (mats.some((x) => /logo|invisible/i.test(x.name))) o.visible = false;
        for (const x of mats as THREE.MeshPhysicalMaterial[]) {
          if (!/lens|^glass_/i.test(x.name) && !x.transparent && x.opacity >= 1 && !(x.transmission > 0)) continue;
          x.transmission = 0;
          x.transparent = false;
          x.opacity = 1;
          x.depthWrite = true;
        }
        o.castShadow = true;
        o.frustumCulled = false;
      });
      s.rotation.y = p.fit.rotY ?? 0;
      s.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(s, true);
      const sz = b.getSize(new THREE.Vector3());
      const c = b.getCenter(new THREE.Vector3());
      s.position.set(-c.x, -c.y, -c.z);
      const group = new THREE.Group();
      group.add(s);
      group.scale.setScalar(2 / sz.x);
      return { group, aspect: sz.y / sz.x, k: 2 / sz.x };
    });
    models.set(p.id, m);
  }
  return m;
}

function lights(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  pm.dispose();
}

// ---------- bag thumbnails: one tiny offscreen renderer, rendered once per product, cached ----------
const thumbs = new Map<string, Promise<string>>();
let thumbR: THREE.WebGLRenderer | null = null;
let thumbScene: THREE.Scene | null = null;
let thumbCam: THREE.PerspectiveCamera;
let thumbQueue: Promise<unknown> = Promise.resolve();
let thumbIdle = 0;

export function productThumb(id: string): Promise<string> {
  let r = thumbs.get(id);
  if (!r) {
    const p = PRODUCTS.find((x) => x.id === id) ?? PRODUCTS[0];
    r = thumbQueue = thumbQueue.then(async () => {
      const fm = await loadFrameModel(p);
      if (!thumbR) {
        thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        thumbR.setPixelRatio(1);
        thumbR.setSize(288, 192, false);
        thumbR.toneMapping = THREE.ACESFilmicToneMapping;
        thumbScene = new THREE.Scene();
        lights(thumbScene, thumbR);
        thumbScene.environmentIntensity = 1.1;
        const key = new THREE.DirectionalLight('#fff1d6', 2.2);
        key.position.set(2, 3, 4);
        thumbScene.add(key);
        thumbCam = new THREE.PerspectiveCamera(26, 288 / 192, 0.1, 50);
        thumbCam.position.set(0, 0.5, 6.6);
        thumbCam.lookAt(0, 0, 0);
      }
      const c = fm.group.clone(true);
      c.rotation.set(0.12, -0.5, 0);
      thumbScene!.add(c);
      thumbR.render(thumbScene!, thumbCam);
      const url = thumbR.domElement.toDataURL('image/png');
      thumbScene!.remove(c);
      clearTimeout(thumbIdle);
      thumbIdle = window.setTimeout(() => {
        thumbR?.dispose();
        thumbR?.forceContextLoss();
        thumbR = null;
        thumbScene = null;
      }, 4000);
      return url;
    }) as Promise<string>;
    thumbs.set(id, r);
  }
  return r;
}

// ---------- the section ----------
export function initSpecimens(after: Element, opts: { bag: Bag; onTry: (id: string) => void }): void {
  const N = PRODUCTS.length;
  const sec = document.createElement('section');
  sec.id = 'specimens';
  sec.className = 'specimens';
  sec.style.setProperty('--n', String(N));
  sec.setAttribute('aria-label', L.en.eyebrow);
  sec.innerHTML = `<div class="sp-stick">
    <div class="sp-view" id="spView"><canvas class="sp-canvas" aria-hidden="true"></canvas></div>
    <div class="sp-head"><p class="sp-eyebrow"></p><h2 class="sp-title"></h2></div>
    <div class="sp-measure" aria-hidden="true">
      <div class="sp-cal sp-cal-w"><i></i><b></b></div>
      <div class="sp-cal sp-cal-h"><i></i><b></b></div>
      <div class="sp-ruler"></div>
    </div>
    <p class="sp-hint"></p>
    <article class="sp-tag" id="spTag">
      <header class="sp-tag-top"><span class="sp-no" data-f="no"></span><span class="sp-of"></span></header>
      <h3 class="sp-name" data-f="name"></h3>
      <dl class="sp-spec">
        <div><dt data-l="kind"></dt><dd data-f="kind"></dd></div>
        <div><dt data-l="lens"></dt><dd data-f="lens"></dd></div>
        <div><dt data-l="wt"></dt><dd data-f="wt"></dd></div>
      </dl>
      <p class="sp-note" data-f="note"></p>
      <div class="sp-buy"><b class="sp-price" data-f="price"></b>
        <button type="button" class="sp-btn sp-add"></button>
        <button type="button" class="sp-btn sp-try"></button></div>
    </article>
    <nav class="sp-idx" aria-label="Specimen index"></nav>
  </div>`;
  after.after(sec);

  const q = <T extends HTMLElement>(s: string) => sec.querySelector<T>(s)!;
  const view = q('#spView');
  const canvas = q<HTMLCanvasElement>('.sp-canvas');
  const tag = q('#spTag');
  const idxNav = q('.sp-idx');
  idxNav.innerHTML = PRODUCTS.map((p, i) => `<button type="button" data-i="${i}" style="--h:${p.hue}"><i></i><span><em>MS-</em>${p.no.slice(3)}</span></button>`).join('');
  const ticks = [...idxNav.querySelectorAll<HTMLButtonElement>('button')];
  const field = (n: string) => tag.querySelector<HTMLElement>(`[data-f="${n}"]`)!;
  const capW = q('.sp-cal-w'), capH = q('.sp-cal-h'), ruler = q('.sp-ruler');

  let cur = 0;

  // ----- copy: labels + tag text, with a label-printer reveal -----
  const setStatic = () => {
    const l = lab();
    q('.sp-eyebrow').textContent = l.eyebrow;
    q('.sp-title').textContent = l.head;
    q('.sp-hint').textContent = l.hint;
    q('.sp-add').textContent = l.add;
    q('.sp-try').textContent = l.try;
    idxNav.setAttribute('aria-label', l.idx);
    tag.querySelectorAll<HTMLElement>('[data-l]').forEach((e) => (e.textContent = l[e.dataset.l as 'kind']));
  };
  const texts = (p: Product) => ({
    no: p.no,
    name: p.name,
    kind: tx(p.kind),
    lens: tx(p.lens),
    wt: `${p.weight} g`,
    note: tx(p.note),
    price: usd(p.price),
  });
  let typeRaf = 0;
  const fill = (animate: boolean) => {
    const p = PRODUCTS[cur];
    const tt = texts(p);
    cancelAnimationFrame(typeRaf);
    tag.style.setProperty('--h', p.hue);
    sec.style.setProperty('--h', p.hue);
    q('.sp-of').textContent = `${String(cur + 1).padStart(2, '0')} / ${String(N).padStart(2, '0')}`;
    (['no', 'wt', 'price'] as const).forEach((k) => (field(k).textContent = tt[k]));
    const typed = (['name', 'kind', 'lens', 'note'] as const).map((k) => ({ el: field(k), s: tt[k] }));
    if (!animate || reduced() || getLang() === 'ar') {
      typed.forEach((f) => ((f.el.textContent = f.s), f.el.classList.remove('typing')));
      return;
    }
    const t0 = performance.now();
    typed.forEach((f) => ((f.el.textContent = ''), f.el.classList.add('typing')));
    const step = (now: number) => {
      const e = (now - t0) / 1000;
      let done = true;
      for (const f of typed) {
        const cps = Math.max(48, f.s.length / 0.7);
        const n = Math.min(f.s.length, Math.floor(Math.max(0, e - 0.12) * cps));
        f.el.textContent = f.s.slice(0, n);
        if (n < f.s.length) done = false;
        else f.el.classList.remove('typing');
      }
      if (!done) typeRaf = requestAnimationFrame(step);
    };
    typeRaf = requestAnimationFrame(step);
  };

  // ----- selection (scroll position -> specimen) -----
  const select = (i: number) => {
    if (i === cur && tag.dataset.ready) return;
    cur = i;
    tag.dataset.ready = '1';
    ticks.forEach((b, k) => {
      b.classList.toggle('on', k === i);
      b.classList.toggle('done', k < i);
      b.setAttribute('aria-current', String(k === i));
    });
    tag.classList.remove('swap');
    void tag.offsetWidth;
    tag.classList.add('swap');
    fill(true);
    target = i;
    layoutMeasure();
  };

  const secTop = () => sec.getBoundingClientRect().top + scrollY;
  const onScroll = () => {
    const r = sec.getBoundingClientRect();
    const span = r.height - innerHeight;
    if (r.top > innerHeight || r.bottom < 0) return;
    const p = Math.min(0.9999, Math.max(0, -r.top / span));
    select(Math.min(N - 1, Math.floor(p * N)));
  };
  addEventListener('scroll', onScroll, { passive: true });
  idxNav.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
    if (!b) return;
    const i = Number(b.dataset.i);
    scrollTo({ top: secTop() + (i + 0.5) * innerHeight, behavior: reduced() ? 'auto' : 'smooth' });
    select(i);
  });
  q('.sp-add').addEventListener('click', () => opts.bag.addProduct(PRODUCTS[cur].id));
  q('.sp-try').addEventListener('click', () => opts.onTry(PRODUCTS[cur].id));

  // ----- layout: where the frame sits on screen, and the measurement overlay around it -----
  const geo = { W: 1, H: 1, ax: 0.35, ay: 0.5, fw: 0.42, aspect: 0.4, d: 8 };
  const FOV = 26;
  const frameAspect = () => aspectOf.get(PRODUCTS[cur].id) ?? 0.4;
  const aspectOf = new Map<string, number>();
  function computeGeo() {
    const W = view.clientWidth || 1, H = view.clientHeight || 1;
    const portrait = W / H < 0.9 || W < 700;
    const rtl = document.documentElement.dir === 'rtl';
    geo.W = W;
    geo.H = H;
    geo.fw = portrait ? 0.74 : Math.min(0.42, (H * 0.62) / W * 1.6);
    geo.ax = portrait ? 0.5 : rtl ? 0.66 : 0.34;
    geo.ay = portrait ? 0.27 : 0.55;
    geo.aspect = W / H;
    // distance at which a 2-unit-wide frame spans fw of the width
    geo.d = 2 / geo.fw / (2 * Math.tan((FOV * Math.PI) / 360) * geo.aspect);
    sec.classList.toggle('portrait', portrait);
  }
  function layoutMeasure() {
    const { W, H, ax, ay, fw } = geo;
    const pw = fw * W;
    const ph = pw * frameAspect();
    const cx = ax * W, cy = ay * H;
    const mm = WIDTH_MM[PRODUCTS[cur].id] ?? 140;
    const px = pw / mm;
    capW.style.cssText = `left:${cx - pw / 2}px;width:${pw}px;top:${cy + ph / 2 + 34}px`;
    (capW.querySelector('b') as HTMLElement).textContent = `${mm} mm`;
    capH.style.cssText = `left:${cx - pw / 2 - 34}px;height:${ph}px;top:${cy - ph / 2}px`;
    (capH.querySelector('b') as HTMLElement).textContent = `${Math.round(ph / px)} mm`;
    ruler.style.cssText = `left:${cx - pw / 2 - 20}px;width:${pw + 40}px;top:${cy + ph / 2 + 70}px;--mm:${px}px`;
  }

  // ----- three.js (created on first approach) -----
  let target = 0;
  let started = false;
  let running = false;
  const clock = new THREE.Clock();
  let renderer: THREE.WebGLRenderer;
  let scene: THREE.Scene;
  let camera: THREE.PerspectiveCamera;
  let spot: THREE.SpotLight;
  let rim: THREE.PointLight;
  let held: THREE.Group | null = null;
  let heldK = 1;
  let shown = -1;
  let phase: 'idle' | 'out' | 'in' = 'idle';
  let pt = 0;
  let loading = false;
  let spin = 0, vel = 0, dragging = false, lastX = 0, lastMove = 0;
  let t = 0;
  const OUT = 0.4, IN = 0.9;

  function boot() {
    started = true;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c0b09');
    scene.fog = new THREE.Fog('#0c0b09', 7, 17);
    lights(scene, renderer);
    scene.environmentIntensity = 0.55;
    camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);

    // slate tray: a wide disc with scribed rings and cross marks
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1024;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#2a2e31';
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${150 + Math.random() * 60},${160 + Math.random() * 60},${160 + Math.random() * 60},${Math.random() * 0.05})`;
      g.fillRect(Math.random() * 1024, Math.random() * 1024, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    g.strokeStyle = 'rgba(239,230,210,0.16)';
    g.lineWidth = 1.5;
    for (const r of [120, 250, 380, 500]) {
      g.beginPath();
      g.arc(512, 512, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(512, 0); g.lineTo(512, 1024); g.moveTo(0, 512); g.lineTo(1024, 512);
    g.stroke();
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const tray = new THREE.Mesh(
      new THREE.CircleGeometry(7, 96),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.25, color: '#cfd4d4' }),
    );
    tray.rotation.x = -Math.PI / 2;
    tray.position.y = -0.95;
    tray.receiveShadow = true;
    scene.add(tray);

    spot = new THREE.SpotLight('#ffeccb', 9, 0, 0.26, 0.7, 0);
    spot.position.set(0, 6, 2.6);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    spot.shadow.radius = 5;
    scene.add(spot, spot.target);
    rim = new THREE.PointLight('#f2c230', 6, 12, 2);
    rim.position.set(-2.8, 1.2, -2.4);
    scene.add(rim);
    const fill = new THREE.DirectionalLight('#9fb4b0', 0.35);
    fill.position.set(3, 2, 4);
    scene.add(fill);

    const dpr = Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.25 : 1.5);
    renderer.setPixelRatio(dpr);
    resize();

    // drag to turn (vertical swipes still scroll the page on touch)
    view.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      vel = 0;
      view.setPointerCapture(e.pointerId);
      view.classList.add('drag');
    });
    view.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      spin += dx * 0.011;
      vel = dx * 0.011 * 60;
      lastMove = t;
    });
    const up = () => {
      dragging = false;
      view.classList.remove('drag');
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
  }

  function resize() {
    computeGeo();
    if (started) {
      renderer.setSize(geo.W, geo.H, false);
      camera.aspect = geo.aspect;
      camera.position.set(0, 1.2, geo.d);
      camera.lookAt(0, -0.05, 0);
      camera.setViewOffset(geo.W, geo.H, (0.5 - geo.ax) * geo.W, (0.5 - geo.ay) * geo.H, geo.W, geo.H);
      camera.updateProjectionMatrix();
    }
    layoutMeasure();
  }
  new ResizeObserver(resize).observe(view);

  function request(i: number) {
    loading = true;
    loadFrameModel(PRODUCTS[i]).then((fm) => {
      loading = false;
      aspectOf.set(PRODUCTS[i].id, fm.aspect);
      if (held) scene.remove(held);
      held = fm.group;
      heldK = fm.k;
      scene.add(held);
      shown = i;
      spin = 0;
      layoutMeasure();
      if (reduced()) {
        phase = 'idle';
      } else {
        phase = 'in';
        pt = 0;
      }
      canvas.classList.remove('fade');
    });
  }

  function frame() {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    t += dt;
    const rm = reduced();

    // swap logic
    if (!loading) {
      if (phase === 'idle' && target !== shown) {
        if (shown < 0 || rm) {
          if (rm && shown >= 0) canvas.classList.add('fade');
          request(target);
        } else {
          phase = 'out';
          pt = 0;
        }
      } else if (phase === 'out' && pt >= 1) {
        phase = 'idle';
        request(target);
      }
    }
    if (phase === 'out') pt = Math.min(1, pt + dt / OUT);
    else if (phase === 'in') {
      pt = Math.min(1, pt + dt / IN);
      if (pt >= 1) phase = 'idle';
    }
    // the specimen the 'in' phase shows can already be stale: swap again
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    let lift = 0, sc = 1, lit = 1, turn = 0;
    if (phase === 'out') {
      const e = pt * pt;
      lift = e * 1.5;
      sc = 1 - e * 0.35;
      lit = 1 - e * 0.85;
    } else if (phase === 'in') {
      const e = ease(pt);
      lift = (1 - e) * 1.3;
      sc = 0.68 + e * 0.32;
      lit = 0.15 + e * 0.85;
      turn = (1 - e) * -Math.PI * 1.25;
    } else if (shown !== target && !loading && !rm) lit = 1;

    // user spin: inertia, then ease back to the front view
    if (!dragging) {
      spin += vel * dt;
      vel *= Math.pow(0.04, dt);
      if (t - lastMove > 1.6) {
        const home = Math.round(spin / (Math.PI * 2)) * Math.PI * 2;
        spin += (home - spin) * Math.min(1, dt * 1.6);
      }
    }
    const idle = rm ? 0 : Math.sin(t * 0.42) * 0.42;
    if (held) {
      held.visible = true;
      held.rotation.set(0.1 + Math.sin(t * 0.7) * 0.025, -0.3 + idle + spin + turn, 0);
      held.position.set(0, 0.12 + lift + (rm ? 0 : Math.sin(t * 0.9) * 0.05), 0);
      held.scale.setScalar(sc * heldK);
    }
    // inspection light: a narrow warm spot sweeping across the tray
    const sx = rm ? 0 : Math.sin(t * 0.33) * 2.4;
    spot.position.set(sx * 0.6 - 0.5, 6, 2.6);
    spot.target.position.set(sx * 0.35, -0.9, 0.1);
    spot.intensity = 9 * lit;
    const hc = new THREE.Color(PRODUCTS[Math.max(0, shown)].hue);
    rim.color.lerp(hc, Math.min(1, dt * 5));
    rim.intensity = 5 * (0.4 + lit * 0.6);
    renderer.render(scene, camera);
  }

  const start = () => {
    if (running) return;
    running = true;
    clock.getDelta();
    frame();
  };

  new IntersectionObserver(
    (en) => {
      const on = en[0].isIntersecting;
      if (on && !started) {
        boot();
        onScroll();
      }
      if (on) start();
      else running = false;
    },
    { rootMargin: '50% 0px' },
  ).observe(sec);

  // ----- first paint + language -----
  setStatic();
  select(0);
  onLang(() => {
    setStatic();
    fill(false);
    resize();
  });
  onScroll();
}
