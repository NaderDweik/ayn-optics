// "Inside the lens" — scroll-driven fly-through of a polarised sun lens.
// Own renderer, additive light-transport look (no postprocessing), instanced film chains,
// shader ribbons for light waves, thin-film interference shader for the coatings.
import * as THREE from 'three';
import { getLang, onLang } from './i18n';

/* ------------------------------------------------------------------ copy */
type Beat = { en: [string, string]; ar: [string, string] };
const BEATS: Beat[] = [
  { en: ['Inside a 1.1 mm lens.', 'Follow one ray of light through everything between the sun and your eye.'],
    ar: ['داخل عدسة بسماكة ١٫١ ملم.', 'تتبّع شعاع ضوء عبر كل ما يفصل الشمس عن عينك.'] },
  { en: ['Seven coatings thinner than a soap film.', 'They stop reflections from behind, and paint the sheen you catch at an angle.'],
    ar: ['سبع طبقات أرقّ من فقاعة صابون.', 'تمنع الانعكاسات القادمة من خلفك، وتمنح العدسة اللمعان الذي تلمحه من زاوية.'] },
  { en: ['Glare bounces off water and roads polarised flat.', 'Vertical chains stop it cold.'],
    ar: ['ينعكس الوهج عن الماء والطرق مستقطَباً أفقياً.', 'فتوقفه السلاسل العمودية في مكانه.'] },
  { en: ['UV400.', 'Everything below 400 nm ends here.'],
    ar: ['UV400.', 'كل ما دون ٤٠٠ نانومتر ينتهي هنا.'] },
  { en: ['What reaches you:', 'the colour, without the glare.'],
    ar: ['ما يصل إليك:', 'اللون، بلا وهج.'] },
];
const EYEBROW = {
  en: (n: number) => `INSIDE THE LENS · 0${n}`,
  ar: (n: number) => `داخل العدسة · ${'٠١٢٣٤٥٦٧٨٩'[0]}${'٠١٢٣٤٥٦٧٨٩'[n]}`,
};
const EDGES = [0, 0.15, 0.32, 0.58, 0.78, 1.0];

/* ------------------------------------------------------------------ css */
const CSS = `
.inside{position:relative;height:400vh;background:#0c0b09}
.inside-sticky{position:sticky;top:0;height:100vh;overflow:hidden;background:#0c0b09}
.inside-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.inside-sticky::after{content:"";position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(to top,rgba(12,11,9,.78) 0%,rgba(12,11,9,.35) 24%,transparent 46%)}
.inside-cap{position:absolute;z-index:2;inset-inline-start:clamp(20px,5vw,72px);inset-inline-end:clamp(20px,5vw,72px);
  bottom:clamp(36px,9vh,96px);display:grid;max-width:34rem;pointer-events:none;text-align:start}
.inside-beat{grid-area:1/1;opacity:0;will-change:opacity,transform}
.inside-eb{display:block;font:500 11px/1 var(--body,sans-serif);letter-spacing:.24em;color:var(--red,#f2c230);margin-bottom:1.1rem}
:lang(ar) .inside-eb{letter-spacing:0;font-size:13px}
.inside-beat h3{margin:0 0 .7rem;font:500 clamp(1.5rem,3.1vw,2.6rem)/1.12 var(--disp,sans-serif);color:var(--ink,#efe6d2);letter-spacing:-.01em}
.inside-beat p{margin:0;font:400 clamp(.95rem,1.25vw,1.1rem)/1.55 var(--body,sans-serif);color:var(--mute,#9a948d);max-width:30rem}
.inside-line{position:absolute;z-index:2;inset-inline-start:0;bottom:0;height:2px;width:100%;background:var(--red,#f2c230);
  transform:scaleX(0);transform-origin:0 50%;opacity:.85;pointer-events:none}
html[dir=rtl] .inside-line{transform-origin:100% 50%}
`;

/* -------------------------------------------------------------- shaders */
const PLANE_VERT = /* glsl */ `
varying vec3 vWorld; varying vec3 vN;
void main(){
  vec4 w = modelMatrix * vec4(position,1.0);
  vWorld = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// Lens front surface: dark glass, soft studio reflection (softbox + strip + floor gradient)
const SURFACE_FRAG = /* glsl */ `
uniform float uFade;
varying vec3 vWorld; varying vec3 vN;
void main(){
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vN);
  vec3 R = reflect(-V, N);
  float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(V,N),0.0,1.0), 5.0);
  float bx = 1.0 - smoothstep(0.16, 0.36, abs(R.x + 0.30));
  float by = 1.0 - smoothstep(0.08, 0.24, abs(R.y - 0.42));
  float box = bx * by * step(0.0, R.z) * 1.15;
  float strip = (1.0 - smoothstep(0.02, 0.08, abs(R.x - 0.58))) * (1.0 - smoothstep(0.45, 0.75, abs(R.y))) * 0.5;
  float grad = 0.05 * (R.y * 0.5 + 0.5) + 0.012;
  float refl = (box + strip + grad) * (0.30 + F * 2.2);
  float r = length(vWorld.xy);
  float edge = 1.0 - smoothstep(9.0, 14.0, r);
  float dist = length(cameraPosition - vWorld);
  float fog = exp(-dist * 0.04);
  vec3 c = vec3(1.0, 0.94, 0.86) * refl + vec3(0.012, 0.014, 0.02);
  gl_FragColor = vec4(c * edge * fog * uFade, 1.0);
}`;

// Anti-reflective coating layer: thin-film interference, R = 0.5 - 0.5 cos(4*pi*n*d*cos(t')/lambda)
const FILM_FRAG = /* glsl */ `
uniform float uThick; uniform float uSeed; uniform float uFade;
varying vec3 vWorld; varying vec3 vN;
void main(){
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vN);
  float cosT = abs(dot(V,N));
  float n = 1.38;
  float cosR = sqrt(max(0.0, 1.0 - (1.0 - cosT*cosT) / (n*n)));
  float d = uThick * (1.0 + 0.22 * sin(vWorld.x*0.33 + uSeed) * sin(vWorld.y*0.41 - uSeed*1.3) + 0.08*sin(vWorld.x*1.7+vWorld.y*1.1+uSeed));
  vec3 lam = vec3(650.0, 540.0, 450.0);
  vec3 refl = 0.5 - 0.5 * cos(12.56637 * n * d * cosR / lam);
  float fres = pow(1.0 - cosT, 3.0);
  float r = length(vWorld.xy);
  float edge = 1.0 - smoothstep(7.0, 15.0, r);
  float dist = length(cameraPosition - vWorld);
  float fog = exp(-dist * 0.075);
  float near = smoothstep(0.15, 1.1, dist);
  vec3 c = refl * (0.10 + fres * 1.1) * vec3(1.0, 0.92, 1.0);
  gl_FragColor = vec4(c * edge * fog * near * uFade, 1.0);
}`;

// Neutral glass boundary (body faces, film faces, exit surface)
const GLASS_FRAG = /* glsl */ `
uniform vec3 uTint; uniform float uBase; uniform float uFade;
varying vec3 vWorld; varying vec3 vN;
void main(){
  vec3 V = normalize(cameraPosition - vWorld);
  float cosT = abs(V.z);
  float fres = pow(1.0 - cosT, 2.4);
  float ripple = 0.85 + 0.15 * sin(vWorld.x*2.3 + vWorld.y*1.7) * sin(vWorld.y*1.3 - vWorld.x*0.9);
  float r = length(vWorld.xy);
  float edge = 1.0 - smoothstep(6.0, 15.0, r);
  float dist = length(cameraPosition - vWorld);
  float fog = exp(-dist * 0.09);
  float near = smoothstep(0.2, 1.2, dist);
  vec3 c = uTint * (uBase + fres * 1.6) * ripple;
  gl_FragColor = vec4(c * edge * fog * near * uFade, 1.0);
}`;

// Polarising film chains (instanced capsules, wobble in vertex shader)
const CHAIN_VERT = /* glsl */ `
attribute float aPhase;
uniform float uTime;
varying vec3 vWorld; varying vec3 vNW; varying float vPh;
void main(){
  vec4 p = instanceMatrix * vec4(position,1.0);
  float k = position.y * 2.0;
  p.x += sin(uTime*1.3 + aPhase) * 0.016 * k;
  p.z += cos(uTime*1.1 + aPhase*1.7) * 0.012 * k;
  vec4 w = modelMatrix * p;
  vWorld = w.xyz; vPh = aPhase;
  vNW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const CHAIN_FRAG = /* glsl */ `
uniform float uFade; uniform float uTime;
varying vec3 vWorld; varying vec3 vNW; varying float vPh;
void main(){
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - abs(dot(normalize(vNW), V)), 2.0);
  float dist = length(cameraPosition - vWorld);
  float fog = exp(-dist * 0.085);
  float near = smoothstep(0.15, 1.3, dist);
  float tw = 0.85 + 0.15 * sin(uTime*0.9 + vPh*3.0);
  vec3 c = mix(vec3(0.95,0.52,0.2), vec3(1.0,0.86,0.6), fres) * (0.14 + 0.5 * fres) * tw;
  gl_FragColor = vec4(c * fog * near * uFade, 1.0);
}`;

// Light waves: ribbons displaced along the polarisation direction
const WAVE_VERT = /* glsl */ `
attribute vec4 aA; // t, side, type, phase
attribute vec4 aB; // laneX, laneY, zStart, zLen
uniform float uTime; uniform float uWidth; uniform float uAlpha; uniform vec3 uGain; uniform float uWave; uniform float uFilmZ;
varying vec4 vCol;
void main(){
  float t = aA.x, side = aA.y, type = aA.z, ph = aA.w;
  float z = aB.z - t * aB.w;
  vec2 lane = aB.xy;
  float lam = type < 0.5 ? 1.1 : (type < 1.5 ? 1.5 : 0.55);
  float k = 6.2831853 / lam;
  vec2 dir = type < 0.5 ? vec2(1.0,0.0) : (type < 1.5 ? vec2(0.0,1.0) : vec2(0.7071,0.7071));
  float amp = 0.15, env = 1.0, gain; vec3 col;
  if (type < 0.5) {            // glare: horizontally polarised, dies in the film
    env = z > uFilmZ ? 1.0 : exp(-(uFilmZ - z) * 9.0);
    col = vec3(1.0, 0.88, 0.55) * 1.3; gain = uGain.x;
  } else if (type < 1.5) {     // visible: vertically polarised, passes, converges toward the pupil
    float conv = smoothstep(-22.0, -33.0, z);
    lane *= mix(1.0, 0.07, conv);
    amp *= mix(1.0, 0.3, conv);
    col = mix(vec3(1.0,0.84,0.62), vec3(1.0,0.38,0.14), smoothstep(-8.0, -24.0, z)) * (1.0 + conv*0.8);
    gain = uGain.y;
  } else {                     // UV: absorbed exponentially inside the lens body
    env = exp(-max(0.0, -11.0 - z) * 0.75);
    amp = 0.13;
    col = vec3(0.56, 0.24, 1.0) * 1.2; gain = uGain.z;
  }
  float ends = smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.93, t);
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 xy = lane + dir * amp * env * sin(k * z + uTime * 2.2 + ph) + perp * side * uWidth;
  vec3 pos = vec3(xy, z);
  float d = length(cameraPosition - pos);
  float fog = exp(-d * 0.11);
  float near = smoothstep(0.35, 1.8, d);
  float a = env * (type < 0.5 ? env : 1.0) * ends * fog * near * uAlpha * uWave * gain;
  vCol = vec4(col, a);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;
const WAVE_FRAG = /* glsl */ `
varying vec4 vCol;
void main(){ gl_FragColor = vec4(vCol.rgb, vCol.a); }`;

// Dust / photon motes: soft additive sprites for depth
const DUST_VERT = /* glsl */ `
attribute vec4 aP; uniform float uTime; uniform float uScale;
varying float vA; varying float vZ;
void main(){
  vec3 p = aP.xyz;
  p.y += sin(uTime*0.12 + aP.w*6.283) * 0.45;
  p.x += cos(uTime*0.09 + aP.w*12.0) * 0.35;
  float d = length(cameraPosition - p);
  gl_PointSize = clamp(uScale * (0.4 + aP.w) / d, 1.0, 26.0);
  vA = exp(-d*0.07) * smoothstep(0.5, 2.0, d) * (0.25 + 0.5*aP.w);
  vZ = p.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0);
}`;
const DUST_FRAG = /* glsl */ `
varying float vA; varying float vZ;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float s = smoothstep(0.5, 0.0, d); s *= s;
  vec3 c = mix(vec3(1.0,0.93,0.82), vec3(1.0,0.5,0.22), smoothstep(-8.0,-26.0,vZ));
  gl_FragColor = vec4(c * s * vA, 1.0);
}`;

// Iris close-up: radial fibres, pupil, collarette, limbal ring
const IRIS_FRAG = /* glsl */ `
uniform float uTime; uniform float uFade;
varying vec3 vWorld;
float h(float x){ return fract(sin(x*127.1)*43758.5453); }
float vn(float x){ float i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f); return mix(h(i),h(i+1.0),f); }
void main(){
  vec2 q = (vWorld.xy - vec2(0.0)) / 2.4;
  float r = length(q);
  float a = atan(q.y, q.x);
  float pupil = 0.2 + 0.015 * sin(uTime * 0.6);
  float body = smoothstep(pupil, pupil + 0.05, r) * (1.0 - smoothstep(0.84, 0.96, r));
  float fib = 0.55 * vn(a * 22.0 + r * 3.0) + 0.45 * vn(a * 71.0 + 5.0);
  fib = pow(fib, 1.4);
  vec3 col = mix(vec3(0.42, 0.14, 0.05), vec3(1.0, 0.62, 0.26), fib);
  float ring = exp(-pow((r - 0.43) * 12.0, 2.0)) * 0.5;
  float limb = 1.0 - smoothstep(0.62, 0.9, r) * 0.85;
  float inner = 0.5 + 0.8 * (1.0 - smoothstep(pupil, 0.55, r));
  vec3 c = col * body * limb * inner * 0.62 + vec3(1.0, 0.7, 0.4) * ring * body * 0.3;
  c += vec3(1.0, 0.7, 0.45) * exp(-r * r * 90.0) * 0.1;           // faint warm focus inside the pupil
  float dist = length(cameraPosition - vWorld);
  gl_FragColor = vec4(c * exp(-dist * 0.06) * uFade, 1.0);
}`;

/* --------------------------------------------------------------- helpers */
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// camera keyframes: p, x, y, z, yaw, pitch
const KF = new Float32Array([
  0.0, 0.0, 1.4, 18.0, 0.22, -0.08,
  0.15, 0.4, 0.4, 3.2, 0.07, -0.03,
  0.32, 0.3, 0.2, -3.0, 0.03, 0.0,
  0.45, 1.1, 0.9, -6.2, 0.15, -0.1,
  0.58, 0.6, 0.4, -10.8, 0.05, -0.03,
  0.78, -0.6, 0.6, -19.5, -0.07, -0.04,
  0.9, 0.0, 0.2, -27.5, 0.0, 0.0,
  1.0, 0.0, 0.0, -30.5, 0.0, 0.0,
]);
const KN = KF.length / 6;
const REDUCED_P = [0.07, 0.235, 0.45, 0.68, 0.92];

const FILM_Z = -9.0;
const COAT_N = 7;

/* ------------------------------------------------------------------ init */
export function initLensDive(host: HTMLElement): void {
  if (!document.getElementById('lensdive-css')) {
    const st = document.createElement('style');
    st.id = 'lensdive-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const section = (host.closest('.inside') as HTMLElement | null) ?? host.parentElement ?? host;

  let renderer: THREE.WebGLRenderer;
  const canvas = document.createElement('canvas');
  canvas.className = 'inside-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return;
  }
  const dprCap = Math.min(window.devicePixelRatio || 1, 1.75);
  renderer.setPixelRatio(dprCap);
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.setClearColor(0x0c0b09, 1);
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
  camera.rotation.order = 'YXZ';

  // shared uniforms
  const U = {
    uTime: { value: 0 },
    uWave: { value: 0 },
    uGain: { value: new THREE.Vector3(0.5, 0.8, 0) },
    uFilmZ: { value: FILM_Z },
  };
  const fadeLens = { value: 1 };

  const addMat = (m: THREE.ShaderMaterial) => {
    m.transparent = true;
    m.blending = THREE.AdditiveBlending;
    m.depthWrite = false;
    m.depthTest = false;
    return m;
  };

  /* 1. outer curved lens surface (spherical cap, apex at z=0) */
  const R = 24;
  const capGeo = new THREE.SphereGeometry(R, 96, 40, 0, Math.PI * 2, 0, 0.62);
  capGeo.rotateX(Math.PI / 2);
  capGeo.translate(0, 0, -R);
  const surface = new THREE.Mesh(
    capGeo,
    addMat(new THREE.ShaderMaterial({ vertexShader: PLANE_VERT, fragmentShader: SURFACE_FRAG, uniforms: { uFade: fadeLens }, side: THREE.DoubleSide })),
  );
  surface.frustumCulled = false;
  scene.add(surface);

  /* 2. seven coating layers with thin-film shader */
  const planeGeo = new THREE.PlaneGeometry(44, 44, 1, 1);
  const coatFade = { value: 1 };
  const coatThick = [210, 340, 480, 260, 390, 150, 300];
  for (let i = 0; i < COAT_N; i++) {
    const m = new THREE.Mesh(
      planeGeo,
      addMat(new THREE.ShaderMaterial({
        vertexShader: PLANE_VERT, fragmentShader: FILM_FRAG, side: THREE.DoubleSide,
        uniforms: { uThick: { value: coatThick[i] }, uSeed: { value: i * 1.7 }, uFade: coatFade },
      })),
    );
    m.position.z = -0.8 - i * 0.3;
    m.frustumCulled = false;
    scene.add(m);
  }

  /* glass boundaries */
  const glass = (z: number, tint: [number, number, number], base: number) => {
    const m = new THREE.Mesh(
      planeGeo,
      addMat(new THREE.ShaderMaterial({
        vertexShader: PLANE_VERT, fragmentShader: GLASS_FRAG, side: THREE.DoubleSide,
        uniforms: { uTint: { value: new THREE.Vector3(...tint) }, uBase: { value: base }, uFade: { value: 1 } },
      })),
    );
    m.position.z = z;
    m.frustumCulled = false;
    scene.add(m);
  };
  glass(-3.4, [0.7, 0.78, 0.9], 0.05);         // coating / lens-body interface
  glass(FILM_Z - 0.38, [1.0, 0.62, 0.3], 0.035); // film faces
  glass(FILM_Z + 0.38, [1.0, 0.62, 0.3], 0.035);
  glass(-11.0, [0.55, 0.3, 1.0], 0.05);        // UV absorber entry
  glass(-22.0, [1.0, 0.7, 0.45], 0.05);        // exit surface

  /* 3. polarising film: aligned molecular chains (instanced capsules) */
  const NX = 120, NY = 14, NZ = 8;
  const COUNT = NX * NY * NZ;
  const capsule = new THREE.CapsuleGeometry(0.03, 0.55, 2, 5);
  const chainMat = addMat(new THREE.ShaderMaterial({
    vertexShader: CHAIN_VERT, fragmentShader: CHAIN_FRAG,
    uniforms: { uTime: U.uTime, uFade: { value: 1 } },
  }));
  const chains = new THREE.InstancedMesh(capsule, chainMat, COUNT);
  const phases = new Float32Array(COUNT);
  {
    const rnd = rng(7);
    const o = new THREE.Object3D();
    let n = 0;
    for (let ix = 0; ix < NX; ix++) {
      for (let iy = 0; iy < NY; iy++) {
        for (let iz = 0; iz < NZ; iz++) {
          o.position.set(
            (ix - NX / 2) * 0.15 + (rnd() - 0.5) * 0.04,
            (iy - NY / 2) * 0.78 + (rnd() - 0.5) * 0.2 + (ix % 2) * 0.12,
            FILM_Z + (iz - NZ / 2) * 0.085 + (rnd() - 0.5) * 0.02,
          );
          o.rotation.set(0, 0, (rnd() - 0.5) * 0.1);
          o.scale.set(1, 0.8 + rnd() * 0.4, 1);
          o.updateMatrix();
          chains.setMatrixAt(n, o.matrix);
          phases[n++] = rnd() * 6.2832;
        }
      }
    }
    chains.instanceMatrix.needsUpdate = true;
    capsule.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  }
  chains.frustumCulled = false;
  scene.add(chains);

  /* 4. light waves (ribbons) */
  const specs = [
    { type: 0, count: 12, segs: 220, z0: 5.0, len: 17 },
    { type: 1, count: 18, segs: 400, z0: 5.0, len: 39 },
    { type: 2, count: 10, segs: 420, z0: 5.0, len: 26 },
  ];
  let nVert = 0, nIdx = 0;
  for (const s of specs) { nVert += s.count * (s.segs + 1) * 2; nIdx += s.count * s.segs * 6; }
  const aA = new Float32Array(nVert * 4), aB = new Float32Array(nVert * 4);
  const idx = new Uint32Array(nIdx);
  {
    const rnd = rng(21);
    let v = 0, ii = 0;
    for (const s of specs) {
      for (let w = 0; w < s.count; w++) {
        const lx = (rnd() + rnd() - 1) * 0.9, ly = (rnd() + rnd() - 1) * 0.6, ph = rnd() * 6.2832;
        const zs = s.z0 + rnd() * 0.8, base = v;
        for (let i = 0; i <= s.segs; i++) {
          const t = i / s.segs;
          for (let sd = -1; sd <= 1; sd += 2) {
            const o = v * 4;
            aA[o] = t; aA[o + 1] = sd; aA[o + 2] = s.type; aA[o + 3] = ph;
            aB[o] = lx; aB[o + 1] = ly; aB[o + 2] = zs; aB[o + 3] = s.len;
            v++;
          }
        }
        for (let i = 0; i < s.segs; i++) {
          const a = base + i * 2;
          idx[ii++] = a; idx[ii++] = a + 1; idx[ii++] = a + 2;
          idx[ii++] = a + 1; idx[ii++] = a + 3; idx[ii++] = a + 2;
        }
      }
    }
  }
  const waveGeo = new THREE.BufferGeometry();
  waveGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nVert * 3), 3));
  waveGeo.setAttribute('aA', new THREE.BufferAttribute(aA, 4));
  waveGeo.setAttribute('aB', new THREE.BufferAttribute(aB, 4));
  waveGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  const waveMat = (width: number, alpha: number) => addMat(new THREE.ShaderMaterial({
    vertexShader: WAVE_VERT, fragmentShader: WAVE_FRAG, side: THREE.DoubleSide,
    uniforms: { ...U, uWidth: { value: width }, uAlpha: { value: alpha } },
  }));
  const glow = new THREE.Mesh(waveGeo, waveMat(0.05, 0.03));
  const core = new THREE.Mesh(waveGeo, waveMat(0.006, 0.7));
  glow.frustumCulled = core.frustumCulled = false;
  scene.add(glow, core);

  /* 5. dust motes */
  const DN = 700;
  const dust = new Float32Array(DN * 4);
  {
    const rnd = rng(99);
    for (let i = 0; i < DN; i++) {
      dust[i * 4] = (rnd() - 0.5) * 18; dust[i * 4 + 1] = (rnd() - 0.5) * 10;
      dust[i * 4 + 2] = 6 - rnd() * 40; dust[i * 4 + 3] = rnd();
    }
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DN * 3), 3));
  dustGeo.setAttribute('aP', new THREE.BufferAttribute(dust, 4));
  const dustUni = { uTime: U.uTime, uScale: { value: 60 } };
  const dustPts = new THREE.Points(dustGeo, addMat(new THREE.ShaderMaterial({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, uniforms: dustUni })));
  dustPts.frustumCulled = false;
  scene.add(dustPts);

  /* 6. iris */
  const irisFade = { value: 0 };
  const iris = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 7),
    addMat(new THREE.ShaderMaterial({ vertexShader: PLANE_VERT, fragmentShader: IRIS_FRAG, uniforms: { uTime: U.uTime, uFade: irisFade } })),
  );
  iris.position.z = -34;
  iris.frustumCulled = false;
  scene.add(iris);

  /* captions */
  const cap = document.createElement('div');
  cap.className = 'inside-cap';
  const beatEls: HTMLElement[] = [];
  const ebEls: HTMLElement[] = [], hEls: HTMLElement[] = [], pEls: HTMLElement[] = [];
  for (let i = 0; i < BEATS.length; i++) {
    const b = document.createElement('div');
    b.className = 'inside-beat';
    const eb = document.createElement('span'); eb.className = 'inside-eb';
    const h = document.createElement('h3');
    const p = document.createElement('p');
    b.append(eb, h, p);
    cap.appendChild(b);
    beatEls.push(b); ebEls.push(eb); hEls.push(h); pEls.push(p);
  }
  const line = document.createElement('div');
  line.className = 'inside-line';
  host.append(cap, line);
  const setText = () => {
    const l = getLang();
    for (let i = 0; i < BEATS.length; i++) {
      ebEls[i].textContent = EYEBROW[l](i + 1);
      hEls[i].textContent = BEATS[i][l][0];
      pEls[i].textContent = BEATS[i][l][1];
    }
  };
  setText();
  onLang(setText);

  /* sizing */
  let W = 0, H = 0, dirty = true;
  const resize = () => {
    const w = host.clientWidth || window.innerWidth, h = host.clientHeight || window.innerHeight;
    if (w === W && h === H) return;
    W = w; H = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 66 : 50;
    camera.updateProjectionMatrix();
    dustUni.uScale.value = 60 * renderer.getPixelRatio() * (h / 900);
    dirty = true;
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  /* per-frame state (no allocations) */
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = mq.matches;
  mq.addEventListener('change', () => { reduced = mq.matches; dirty = true; });

  let ps = -1; // smoothed progress
  const wOp: number[] = [-1, -1, -1, -1, -1];
  let lastBeat = -1, lastCanvasOp = -1, lastLine = -1;

  const readP = () => {
    const r = section.getBoundingClientRect();
    const span = r.height - window.innerHeight;
    return span > 0 ? clamp01(-r.top / span) : 0;
  };

  const setCamera = (p: number) => {
    let i = 0;
    while (i < KN - 2 && p > KF[(i + 1) * 6]) i++;
    const a = i * 6, b = a + 6;
    let u = clamp01((p - KF[a]) / (KF[b] - KF[a]));
    u = u * 0.5 + u * u * (3 - 2 * u) * 0.5;
    const L = (k: number) => KF[a + k] + (KF[b + k] - KF[a + k]) * u;
    camera.position.set(L(1), L(2), L(3));
    camera.rotation.set(L(5), L(4), 0);
  };

  const applyScene = (p: number) => {
    setCamera(p);
    U.uWave.value = smooth(0.06, 0.2, p) * (1 - smooth(0.93, 1.0, p) * 0.4);
    U.uGain.value.set(0.35 + 0.65 * smooth(0.22, 0.4, p), 0.8, smooth(0.45, 0.58, p));
    fadeLens.value = smooth(-0.2, 2.2, camera.position.z);
    coatFade.value = 0.55 + 0.45 * smooth(0.1, 0.2, p);
    irisFade.value = smooth(0.8, 0.95, p);
  };

  const setCaptions = (p: number) => {
    for (let i = 0; i < 5; i++) {
      const a = EDGES[i], b = EDGES[i + 1];
      const fin = i === 0 ? 1 : smooth(a, a + 0.02, p);
      const fout = i === 4 ? 1 : 1 - smooth(b - 0.02, b, p);
      const w = Math.round(fin * fout * 100) / 100;
      if (w !== wOp[i]) {
        wOp[i] = w;
        const s = beatEls[i].style;
        s.opacity = String(w);
        s.transform = `translateY(${((1 - w) * 14).toFixed(1)}px)`;
      }
    }
    const lw = Math.round(p * 1000) / 1000;
    if (lw !== lastLine) { lastLine = lw; line.style.transform = `scaleX(${lw})`; }
  };

  let last = 0, raf = 0, running = false, inView = false;

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const target = readP();
    if (reduced) {
      let bi = 0;
      while (bi < 4 && target >= EDGES[bi + 1]) bi++;
      let d = 1;
      for (let e = 1; e < 5; e++) d = Math.min(d, Math.abs(target - EDGES[e]));
      const op = Math.round(smooth(0.0, 0.04, d) * 100) / 100;
      if (op !== lastCanvasOp) { lastCanvasOp = op; canvas.style.opacity = String(op); }
      setCaptions(target);
      if (bi !== lastBeat || dirty) {
        lastBeat = bi; dirty = false;
        U.uTime.value = 2.0;
        applyScene(REDUCED_P[bi]);
        renderer.render(scene, camera);
      }
      return;
    }
    if (lastCanvasOp !== 1) { lastCanvasOp = 1; canvas.style.opacity = '1'; }
    ps = ps < 0 ? target : ps + (target - ps) * (1 - Math.exp(-dt * 2.4));
    U.uTime.value += dt;
    applyScene(ps);
    setCaptions(ps);
    renderer.render(scene, camera);
    // adaptive resolution (same rule as the main stage): a dozen full-screen glowing layers are fill-bound on
    // integrated GPUs; the soft additive look hides a lower pixel ratio, fast GPUs stay at full sharpness
    ema = ema * 0.94 + dt * 0.06;
    if (++frames % 45 === 0) {
      const pr = renderer.getPixelRatio();
      const next = ema > 1 / 45 ? Math.max(dprCap * 0.55, pr - 0.15) : ema < 1 / 58 ? Math.min(dprCap, pr + 0.1) : pr;
      if (Math.abs(next - pr) > 0.01) {
        renderer.setPixelRatio(next);
        dustUni.uScale.value = 60 * next * (H / 900);
      }
    }
  };
  let ema = 1 / 60, frames = 0;

  const start = () => {
    if (running) return;
    running = true; dirty = true; last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
  };

  // compile the dive's shaders in the background long before it is reached
  const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 1500));
  idle(() => void renderer.compileAsync(scene, camera).catch(() => undefined));

  const io = new IntersectionObserver((es) => {
    inView = es[es.length - 1].isIntersecting;
    if (inView && !document.hidden) start(); else stop();
  }, { rootMargin: '2% 0px 2% 0px' }); // shaders are pre-compiled, so start only when it is (almost) on screen
  io.observe(section);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop(); else if (inView) start();
  });
}
