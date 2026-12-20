// "Solvent test": a night lab bench. The current frame is lowered into a drum of glowing solvent and lifted out intact.
// Own lazy canvas, scroll-driven timeline, HTML lab-notebook readouts.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { getLang, onLang } from '../i18n';
import { productById } from '../products';
import '../labtest.css';

const COPY = {
  en: { eye: 'Solvent test', title: 'One hour in the bath.<br>Not a mark.', fine: 'Lab protocol MS-SV-60. Frames immersed in alkaline solvent at 60 °C, then checked for haze, coating loss and hinge torque.',
    sheet: 'Test log', time: 'Elapsed', temp: 'Bath temp', ph: 'pH', hinge: 'Hinge torque', haze: 'Lens haze', coat: 'Coating loss', same: 'unchanged', none: 'none', stamp: 'Passed', min: 'min' },
  ar: { eye: 'اختبار المذيب', title: 'ساعة كاملة في الحوض.<br>ولا خدش.', fine: 'بروتوكول المختبر MS-SV-60. تُغمر الإطارات في مذيب قلوي عند 60 °م، ثم تُفحص للتأكد من العتامة وفقدان الطلاء وعزم المفصلة.',
    sheet: 'سجل الاختبار', time: 'الوقت المنقضي', temp: 'حرارة الحوض', ph: 'الرقم الهيدروجيني', hinge: 'عزم المفصلة', haze: 'عتامة العدسة', coat: 'فقدان الطلاء', same: 'دون تغيير', none: 'لا شيء', stamp: 'اجتاز', min: 'د' },
};
const BASE = `${import.meta.env.BASE_URL}models/`;
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t = cl(t), t * t * (3 - 2 * t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const FW = 0.5; // frame width in scene units
const NOISE = `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }`;
const VERT = `varying vec2 vP; varying vec3 vW; void main(){ vP = position.xy; vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;
const LIQUID = `${NOISE}
uniform float uT, uR, uRip0, uRip1, uAmp; uniform vec3 uCam;
varying vec2 vP; varying vec3 vW;
float ring(float age){ float r = length(vP)/uR; float f = age*0.42; return sin((r-f)*60.)*exp(-abs(r-f)*8.)*exp(-age*0.9)*step(0.,age)*uAmp; }
void main(){
  float r = length(vP)/uR; if (r > 1.) discard;
  vec2 q = vP*5.2;
  float a = vn(q + vec2(uT*0.12, uT*0.07)), b = vn(q*1.9 - vec2(uT*0.09, -uT*0.13));
  float caus = pow(1. - abs(a - b), 7.) * 1.6 + pow(1. - abs(vn(q*3.1 + uT*0.2) - vn(q*2.3 - uT*0.17)), 9.);
  float w = ring(uT-uRip0) + ring(uT-uRip1);
  vec3 V = normalize(uCam - vW); vec3 N = normalize(vec3((a-b)*0.12 + w*0.5, 1., (b-a)*0.09 + w*0.3));
  float fr = pow(1. - max(dot(N, V), 0.), 3.);
  vec3 deep = vec3(0.05,0.12,0.045), glow = vec3(0.48,0.78,0.2);
  vec3 col = mix(deep, glow, 0.22 + 0.5*(1.-r*r)) + glow*caus*0.32 + vec3(0.9,0.85,0.5)*fr*0.38 + vec3(0.95,1.,0.8)*w*0.3;
  float rim = smoothstep(1., 0.9, r);
  gl_FragColor = vec4(col, (0.82 + fr*0.15) * rim + (1.-rim)*0.35);
  #include <colorspace_fragment>
}`;
const VAPOUR = `${NOISE}
uniform float uT, uK; varying vec2 vP;
void main(){ float r = length(vP)*2.; vec2 q = vP*3.4 + vec2(uT*0.05, -uT*0.07);
  float n = vn(q)*0.6 + vn(q*2.3 + uT*0.04)*0.4; float m = smoothstep(1.05, 0.2, r) * smoothstep(0.35, 0.8, n);
  gl_FragColor = vec4(vec3(0.5,0.62,0.3)*m, m*uK*0.2); }`;

export function initLabTest(after: Element, opts: { getFrameId: () => string }): void {
  const sec = document.createElement('section');
  sec.id = 'lab'; sec.className = 'lab';
  sec.innerHTML = `<div class="lab-stick"><canvas></canvas>
    <div class="lab-copy"><p class="lab-eyebrow"></p><h2 class="lab-title"></h2><p class="lab-fine"></p></div>
    <div class="lab-panel" aria-live="off"><h3 class="lab-sheet"><span data-l="sheet"></span><span>MS-SV-60</span></h3><dl>
      <div class="lab-row"><dt data-l="time"></dt><dd data-v="time"></dd></div><div class="lab-row"><dt data-l="temp"></dt><dd data-v="temp"></dd></div>
      <div class="lab-row"><dt data-l="ph"></dt><dd data-v="ph"></dd></div><div class="lab-row"><dt data-l="hinge"></dt><dd data-v="hinge"></dd></div>
      <div class="lab-row"><dt data-l="haze"></dt><dd data-v="haze"></dd></div><div class="lab-row"><dt data-l="coat"></dt><dd data-v="coat"></dd></div></dl>
      <div class="lab-stamp"></div></div></div>`;
  after.after(sec);
  const $ = (s: string) => sec.querySelector(s) as HTMLElement;
  const stamp = $('.lab-stamp');
  const val: Record<string, HTMLElement> = {};
  sec.querySelectorAll<HTMLElement>('[data-v]').forEach((e) => (val[e.dataset.v!] = e));
  const cp = () => COPY[getLang() === 'ar' ? 'ar' : 'en'];
  const setCopy = () => {
    const c = cp(); $('.lab-eyebrow').textContent = c.eye; $('.lab-title').innerHTML = c.title; $('.lab-fine').textContent = c.fine; stamp.textContent = c.stamp;
    sec.querySelectorAll<HTMLElement>('[data-l]').forEach((e) => (e.textContent = c[e.dataset.l as 'sheet']));
    lastKey = ''; readouts(lastP);
  };
  let lastKey = '', lastP = 0;
  function readouts(p: number) {
    const c = cp(), t = cl((p - 0.25) / 0.5), pre = p < 0.25;
    const secs = Math.round(t * 3600), mm = String(Math.floor(secs / 60)).padStart(2, '0'), ss = String(secs % 60).padStart(2, '0');
    const temp = lerp(21, 60, ease(t / 0.45)), ph = lerp(7.0, 12.4, ease(t / 0.8));
    const done = p > 0.9;
    const key = `${mm}${ss}${temp.toFixed(1)}${ph.toFixed(1)}${pre}${done}${getLang()}`;
    if (key !== lastKey) {
      lastKey = key;
      val.time.textContent = `${mm}:${ss} ${c.min}`; val.temp.textContent = `${temp.toFixed(1)} °C`; val.ph.textContent = ph.toFixed(1);
      val.hinge.textContent = c.same; val.haze.textContent = '0.0 %'; val.coat.textContent = c.none;
      for (const k of ['hinge', 'haze', 'coat']) val[k].classList.toggle('lab-ok', done);
    }
    stamp.classList.toggle('on', p > 0.94);
  }
  setCopy(); onLang(setCopy);

  const canvas = sec.querySelector('canvas') as HTMLCanvasElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let started = false, visible = false, raf = 0, stop: (() => void) | null = null, loop: (() => void) | null = null, poll: (() => void) | null = null;
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !started) { started = true; stop = start(); }
    if (visible && started) { poll?.(); if (!raf) loop?.(); }
  }, { rootMargin: '50% 0px' });
  io.observe(sec);

  function start() {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, coarse ? 1.25 : 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0c0b09); scene.fog = new THREE.Fog(0x0c0b09, 6, 16);
    const cam = new THREE.PerspectiveCamera(34, 1, 0.05, 60);
    { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.3; pm.dispose(); }
    scene.add(new THREE.HemisphereLight(0x405060, 0x14110a, 0.5));

    // bench: dark steel top with a faint tile grid
    const bc = document.createElement('canvas'); bc.width = bc.height = 256; const bg = bc.getContext('2d')!;
    bg.fillStyle = '#1a1814'; bg.fillRect(0, 0, 256, 256); bg.strokeStyle = 'rgba(239,230,210,0.07)'; bg.lineWidth = 2; bg.strokeRect(1, 1, 254, 254);
    const bt = new THREE.CanvasTexture(bc); bt.wrapS = bt.wrapT = THREE.RepeatWrapping; bt.repeat.set(14, 14); bt.colorSpace = THREE.SRGBColorSpace; bt.anisotropy = 4;
    const bench = new THREE.Mesh(new THREE.CircleGeometry(12, 48), new THREE.MeshStandardMaterial({ map: bt, roughness: 0.42, metalness: 0.5 }));
    bench.rotation.x = -Math.PI / 2; bench.receiveShadow = true; scene.add(bench);

    // drum + liquid (sized once the model is in)
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const liqU = { uT: { value: 0 }, uR: { value: 1 }, uRip0: { value: -99 }, uRip1: { value: -99 }, uAmp: { value: 1 }, uCam: { value: cam.position } };
    const liquid = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShaderMaterial({ uniforms: liqU, vertexShader: VERT, fragmentShader: LIQUID, transparent: true, depthWrite: false }));
    liquid.rotation.x = -Math.PI / 2; liquid.renderOrder = 2; liquid.visible = false; scene.add(liquid);
    const vapU = { uT: liqU.uT, uK: { value: 1 } };
    const vapour = [0.1, 0.28].map((o, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ uniforms: i ? { ...vapU, uK: { value: 0.6 } } : vapU, vertexShader: VERT, fragmentShader: VAPOUR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); m.rotation.x = -Math.PI / 2; m.renderOrder = 3; m.userData.o = o; m.visible = false; scene.add(m); return m; });
    let top = 1.2, liq = 1.13, R = 0.3;
    const glowL = new THREE.PointLight(0x9be04a, 0, 3, 1.8); scene.add(glowL);
    const under = new THREE.PointLight(0x8fdc3a, 0, 1.6, 1.8); scene.add(under);
    const key = new THREE.SpotLight(0xcfe0ff, 90, 9, 0.5, 0.6, 1.4); key.position.set(0.3, 4.6, 1.2); key.target.position.set(0, 1, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0004; scene.add(key, key.target);
    const rimL = new THREE.PointLight(0xf2c230, 14, 5, 1.8); rimL.position.set(-1.3, 1.5, -1.6); scene.add(rimL);

    // stand: pole + arm, wire, clip
    const steel = new THREE.MeshStandardMaterial({ color: 0x55585b, roughness: 0.4, metalness: 0.9 });
    const armY = 3.05; const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, armY, 12), steel); pole.position.set(-2.0, armY / 2, -0.35);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 10), steel); arm.rotation.z = Math.PI / 2; arm.scale.y = 2.0; arm.position.set(-1.0, armY, -0.35);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.04, 28), steel); base.position.set(-2.0, 0.02, -0.35);
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 1, 6), steel);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.03), steel);
    [pole, arm, base, clip].forEach((m) => (m.castShadow = true)); scene.add(pole, arm, base, wire, clip);

    const holder = new THREE.Group(); scene.add(holder);
    const spin = new THREE.Group(); holder.add(spin);
    let frameH = 0.2, fmats: { m: THREE.MeshStandardMaterial; c: THREE.Color; r: number }[] = [], frameId = '', frameToken = 0, frameObj: THREE.Object3D | null = null;
    const disposeObj = (o: THREE.Object3D) => o.traverse((n) => { const m = n as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); [m.material].flat().forEach((mt) => { Object.values(mt).forEach((v) => (v as THREE.Texture)?.isTexture && (v as THREE.Texture).dispose()); mt.dispose(); }); } });
    const loadFrame = (id: string) => {
      frameId = id; const tok = ++frameToken; const pr = productById(id);
      loader.loadAsync(`${BASE}frames/${pr.file}`).then((g) => {
        if (tok !== frameToken) return disposeObj(g.scene);
        if (frameObj) { spin.remove(frameObj); disposeObj(frameObj); }
        const o = g.scene, w = new THREE.Group(); w.add(o); w.rotation.y = pr.fit.rotY ?? 0;
        const hold = new THREE.Group(); hold.add(w);
        const b = new THREE.Box3().setFromObject(w), sz = b.getSize(new THREE.Vector3()); const k = (FW / sz.x) * pr.fit.s;
        o.scale.multiplyScalar(k); const b2 = new THREE.Box3().setFromObject(w), c = b2.getCenter(new THREE.Vector3()); o.position.sub(c);
        frameH = b2.getSize(new THREE.Vector3()).y; frameObj = hold; spin.add(hold); fmats = [];
        o.traverse((n) => { const mesh = n as THREE.Mesh; if (!mesh.isMesh) return; mesh.castShadow = true;
          for (const m of [mesh.material].flat() as THREE.MeshStandardMaterial[]) {
            if (/lens|^glass_/i.test(m.name) || m.transparent || m.opacity < 1 || (m as THREE.MeshPhysicalMaterial).transmission > 0) { m.transparent = false; m.opacity = 1; m.depthWrite = true; (m as THREE.MeshPhysicalMaterial).transmission = 0; }
            fmats.push({ m, c: m.color.clone(), r: m.roughness }); } });
      }).catch((e) => console.warn('[lab] frame load failed', e));
    };
    poll = () => { const id = opts.getFrameId(); if (id !== frameId) loadFrame(id); };
    poll();

    // bubbles + droplets
    const N = 64, bub = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xcfe89a, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }), N);
    bub.frustumCulled = false; bub.renderOrder = 4; scene.add(bub);
    const bd = Array.from({ length: N }, () => ({ a: Math.random() * 6.28, r: Math.random(), ph: Math.random(), sp: 0.25 + Math.random() * 0.4, s: 0.004 + Math.random() * 0.009 }));
    const D = 14, drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.011, 8, 6), new THREE.MeshStandardMaterial({ color: 0xb8d86a, roughness: 0.1, metalness: 0.1, emissive: 0x3a5a10, emissiveIntensity: 0.8 }), D);
    drops.frustumCulled = false; scene.add(drops);
    const dp = Array.from({ length: D }, () => ({ x: 0, y: -9, z: 0, vy: 0, on: false }));

    const mat4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
    loader.loadAsync(`${BASE}props/drum.glb`).then((g) => {
      const o = g.scene; let b = new THREE.Box3().setFromObject(o); const s = 1.2 / b.getSize(new THREE.Vector3()).y; o.scale.setScalar(s);
      b = new THREE.Box3().setFromObject(o); const c = b.getCenter(new THREE.Vector3()); o.position.set(-c.x, -b.min.y, -c.z);
      const sz = b.getSize(new THREE.Vector3()); top = sz.y; liq = top - 0.07; R = Math.min(sz.x, sz.z) * 0.44;
      // open the lid: drop the top-cap triangles inside the rim, show the inner wall
      o.updateMatrixWorld(true);
      o.traverse((m) => { const me = m as THREE.Mesh; if (!me.isMesh) return; me.castShadow = me.receiveShadow = true; (me.material as THREE.Material).side = THREE.DoubleSide;
        const pos = me.geometry.attributes.position, idx = me.geometry.index!, v = new THREE.Vector3(), keep: number[] = [];
        const hi = (i: number, w = 1) => (v.fromBufferAttribute(pos, i).applyMatrix4(me.matrixWorld), v.y > top - 0.06 && Math.hypot(v.x, v.z) < sz.x * 0.47 * w);
        for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i), b2 = idx.getX(i + 1), c2 = idx.getX(i + 2); if (!(hi(a, 1.5) || hi(b2, 1.5) || hi(c2, 1.5)) || !(hi(a) || hi(b2) || hi(c2))) keep.push(a, b2, c2); }
        me.geometry.setIndex(keep); });
      scene.add(o);
      liquid.position.y = liq; liquid.scale.setScalar(R); liquid.visible = true; glowL.position.set(0, liq + 0.18, 0);
      vapour.forEach((v) => { v.position.y = liq + v.userData.o; v.scale.setScalar(R * 2.3); v.visible = true; });
    }).catch((e) => console.warn('[lab] drum load failed', e));

    const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / h; cam.fov = w / h < 0.8 ? 46 : 34; cam.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

    let sm = reduce ? 0.97 : 0, last = performance.now(), time = 0, inside = false, burst = -9, dropT = 0, frame = 0;
    const look = new THREE.Vector3();
    loop = () => {
      raf = 0; if (!visible) return; raf = requestAnimationFrame(loop!);
      const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; if (!reduce) time += dt;
      if (++frame % 60 === 0) poll?.();
      const r = sec.getBoundingClientRect(), pRaw = reduce ? 0.97 : cl(-r.top / Math.max(1, r.height - innerHeight));
      sm = reduce ? sm : damp(sm, pRaw, 6, dt); const p = sm; lastP = p; readouts(p);
      // timeline
      const hangY = top + 0.8, subY = liq - 0.3, endY = top + 0.62;
      let fy = hangY; if (p > 0.25 && p <= 0.75) fy = lerp(hangY, subY, ease((p - 0.25) / 0.3)); if (p > 0.75) fy = lerp(subY, endY, ease((p - 0.75) / 0.2));
      const lift = ease((p - 0.75) / 0.25), sway = reduce ? 0 : Math.sin(time * 0.9) * 0.05;
      const rot = (p < 0.75 ? p * 8 : 6 + (4 * Math.PI - 6) * lift) + sway;
      holder.position.set(0, fy, 0); spin.rotation.y = rot; spin.rotation.z = reduce ? 0 : Math.sin(time * 0.7) * 0.015 * (p < 0.25 || p > 0.8 ? 1 : 0.3);
      const clipY = fy + frameH * 0.5 + 0.05; clip.position.set(0, clipY, 0); const wl = armY - clipY - 0.02; wire.scale.y = wl; wire.position.set(0, clipY + 0.025 + wl / 2, 0); (wire as THREE.Mesh).position.x = lerp(-0.0, 0, 1);
      // frame crossing the surface -> ripples + bubble burst
      const isIn = fy < liq + 0.02; if (isIn !== inside && p > 0.1) { inside = isIn; if (liqU.uRip0.value < liqU.uRip1.value) liqU.uRip0.value = time; else liqU.uRip1.value = time; burst = time; }
      if (p < 0.1) inside = false;
      const sub = ease((liq + 0.12 - fy) / 0.4), wet = p > 0.75 ? Math.max(sub, 1 - lift * 0.85) : sub;
      const tint = new THREE.Color(0x3b6a18); for (const f of fmats) { f.m.color.copy(f.c).lerp(tint, sub * 0.5).multiplyScalar(1 - 0.4 * sub); f.m.roughness = f.r * (1 - 0.65 * wet); f.m.needsUpdate = false; }
      liqU.uT.value = time; liqU.uAmp.value = 1; vapU.uK.value = 1;
      glowL.intensity = 2.4 + Math.sin(time * 1.3) * 0.3 + sub * 1.2; under.position.set(0, fy - 0.08, 0.05); under.intensity = sub * 3.2 + (isIn ? 0 : 0);
      // bubbles: more of them while the frame is in the bath, a burst on every crossing
      const act = Math.round(10 + sub * 38 + Math.max(0, 1 - (time - burst) / 1.4) * 16);
      for (let i = 0; i < N; i++) {
        const b = bd[i]; const ph = (b.ph + time * b.sp) % 1; const rr = Math.sqrt(b.r) * R * 0.78;
        const on = i < act && (liq - ph * 0.3) < liq; const pop = ph > 0.88 ? 1 + (ph - 0.88) * 14 : 1, sy = ph > 0.88 ? 0.35 : 1;
        const s = on ? b.s * (1 - Math.max(0, ph - 0.94) / 0.06) * pop : 0;
        ps.set(Math.cos(b.a + ph * 2) * rr, liq - 0.25 + ph * 0.25 + 0.003, Math.sin(b.a + ph * 2) * rr); sc.set(s, s * sy, s);
        bub.setMatrixAt(i, mat4.compose(ps, q0, sc));
      }
      bub.instanceMatrix.needsUpdate = true;
      // droplets while it comes out
      dropT -= dt; const bottom = fy - frameH * 0.5;
      if (p > 0.77 && bottom > liq + 0.02 && dropT <= 0 && !reduce) { const d = dp.find((x) => !x.on); if (d) { Object.assign(d, { on: true, x: (Math.random() - 0.5) * FW * 0.8, y: bottom, z: (Math.random() - 0.5) * 0.04, vy: 0 }); dropT = 0.09 + Math.random() * 0.12; } }
      dp.forEach((d, i) => { if (d.on) { d.vy -= 2.6 * dt; d.y += d.vy * dt; if (d.y < liq) { d.on = false; if (Math.hypot(d.x, d.z) < R) { liqU.uRip1.value = time; } } }
        sc.setScalar(d.on ? 1 : 0); ps.set(d.x, d.y, d.z); drops.setMatrixAt(i, mat4.compose(ps, q0, sc)); });
      drops.instanceMatrix.needsUpdate = true;
      // camera: push in, then hold close on the bath
      const push = ease(p / 0.25), wide = innerWidth / innerHeight < 0.8;
      const dist = lerp(wide ? 8.2 : 6.2, wide ? 5.2 : 3.1, push) - 0.35 * lift, ang = 0.32 - 0.2 * ease(p) + Math.sin(time * 0.25) * (reduce ? 0 : 0.03);
      look.set(0, lerp(top + 0.35, liq - 0.02, ease((p - 0.2) / 0.3)) + 0.25 * lift, 0);
      cam.position.set(Math.sin(ang) * dist, look.y + lerp(1.15, 0.95, push) - 0.35 * lift, Math.cos(ang) * dist); cam.lookAt(look);
      renderer.render(scene, cam);
    };
    if (visible) loop();
    return () => {
      cancelAnimationFrame(raf); raf = 0; ro.disconnect(); io.disconnect();
      scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry?.dispose(); [m.material].flat().forEach((mt) => { if (mt) { Object.values(mt).forEach((v) => (v as THREE.Texture)?.isTexture && (v as THREE.Texture).dispose()); mt.dispose(); } }); } });
      renderer.dispose();
    };
  }
  window.addEventListener('pagehide', () => stop?.());
}
