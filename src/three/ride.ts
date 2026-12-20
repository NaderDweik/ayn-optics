// "Scroll to ride": a procedural dusk city seen from the road, endlessly streaming towards the camera.
// Buildings with lit windows (instanced + shader), street lights, tail lights, oncoming headlights, skyline.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import demUrl from '../assets/wadirum-height.webp';

/** the old town leg + first-person bike rig are switched off (code kept): "Night run" is a chase view of the RV in open desert */
const TOWN = false;
const BIKE = false;
export const MPH = 2.23694; // m/s -> mph (the readout in main.ts must use this instead of 3.6)
const RV_URL = `${import.meta.env.BASE_URL}models/props/rv.glb`;
const RV_LEN = 7; // metres
const RV_X = 2.9; // right-hand lane
const rvLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** critically damped smoothing of one value (no allocation) */
class Sd {
  v = 0;
  constructor(public x = 0) {}
  step(target: number, smooth: number, dt: number): number {
    const om = 2 / smooth;
    const ox = om * dt;
    const ex = 1 / (1 + ox + 0.48 * ox * ox + 0.235 * ox * ox * ox);
    const ch = this.x - target;
    const t = (this.v + om * ch) * dt;
    this.v = (this.v - om * t) * ex;
    this.x = target + (ch + t) * ex;
    return this.x;
  }
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const LOOP = 240; // length of the treadmill in metres

// curved-world tuning
// asked for less motion: a straight, level road and no lean (curves and roll are classic motion-sickness triggers)
const CALM = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const BEND_MAX = CALM ? 0 : 0.0009; // view-space sideways shift = uBend * d^2 (150 m ahead -> ~20 m)
const RISE_MAX = CALM ? 0 : 0.00015; // gentle crests
const BEND_WAVELEN = 450; // metres of road per noise cell (bends last ~300-600 m)
const RISE_WAVELEN = 260;
const LEAN_K = 250; // rad per unit uBend at full speed
const LEAN_MAX = 0.25;
const LEAN_SMOOTH = 0.4; // seconds, critically damped
const YAW_K = 200;
const YAW_MAX = 0.12;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Wadi Rum leg
const DEM_W_M = 13555; // real extent of the height map (m)
const DEM_H_M = 19897;
const DEM_LO = 782.2;
const DEM_HI = 1734.8;
const T_HS = 0.12; // world metres per real metre, horizontal
const T_VS = 0.3; // vertical
const T_XSQ = 0.3; // squeeze across the valley so the massif walls hug the road
const TERRAIN_PARALLAX = 0.25;
const DESERT_DENSITY = 0.0016;
const DESERT_SKY = new THREE.Vector3(1.3, 0.9, 0.6);

/** each lens gets the weather it is made for: fog colour, fog density, dust amount, sky tint */
const MOODS: Record<string, { fog: string; density: number; dust: number; sky: [number, number, number] }> = {
  ember: { fog: '#1a0a1e', density: 0.0105, dust: 0, sky: [1, 1, 1] },
  amber: { fog: '#5a3212', density: 0.032, dust: 1, sky: [1.35, 0.9, 0.5] },
  ice: { fog: '#0b2442', density: 0.022, dust: 0.35, sky: [0.5, 0.85, 1.45] },
  smoke: { fog: '#15151a', density: 0.008, dust: 0, sky: [0.85, 0.85, 0.85] },
  clear: { fog: '#03040a', density: 0.014, dust: 0, sky: [0.22, 0.27, 0.48] },
};

export class Ride {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.05, 900);
  private movers: { obj: THREE.Object3D; speed: number }[] = [];
  private instanced: { mesh: THREE.InstancedMesh; z: Float32Array; speed: number; mats: THREE.Matrix4[] }[] = [];
  private roadTex: THREE.CanvasTexture;
  private dist = 0;
  private sky: THREE.ShaderMaterial;
  private time = 0;
  private mood = MOODS.ember;
  private fogC = new THREE.Color('#1a0a1e');
  private dust: THREE.Points;
  private dustMat: THREE.PointsMaterial;
  private dustAmt = 0;
  private sea?: THREE.ShaderMaterial;
  /** 0 = dusk, 1 = deep night (set by the lead from scroll) */
  night = 0;
  private hemi!: THREE.HemisphereLight;
  private sunL!: THREE.DirectionalLight;
  private moonL!: THREE.DirectionalLight;
  private fillL!: THREE.DirectionalLight;
  private nightU = { value: 0 };
  private rvU = { value: new THREE.Vector3(RV_X, 0, 0) };
  private nightFog = new THREE.Color('#04060e');
  private nightCol = new THREE.Color('#4a63b8');
  private nightGround = new THREE.Color('#05060e');
  // the RV and its effects
  private rv = new THREE.Group();
  private rvBody = new THREE.Group();
  private rvReady = false;
  private rvLen = RV_LEN;
  private rvConeMat!: THREE.ShaderMaterial;
  private rvGlow: THREE.Sprite[] = [];
  private rvSpot!: THREE.SpotLight;
  private rvTailPool!: THREE.Mesh;
  private dustT!: THREE.Points;
  private dustTMat!: THREE.ShaderMaterial;
  private dtPos!: Float32Array;
  private dtAge!: Float32Array;
  private dtLife!: Float32Array;
  private dtVel!: Float32Array;
  private dtN = 0;
  private camX = new Sd(1);
  private camY = new Sd(3);
  private camD = new Sd(10.5);
  private lookX = new Sd(RV_X);
  private rvYaw = new Sd();
  private rvRoll = new Sd();
  private rvPitch = new Sd();
  private rvBob = new Sd();
  /** 0 = town, 1 = open desert (set by the lead from scroll) */
  desert = 0;
  private moodFog = new THREE.Color('#1a0a1e');
  private tgtFog = new THREE.Color();
  private desertFog = new THREE.Color().setRGB(0.32, 0.16, 0.085);
  private tgtSky = new THREE.Vector3();
  private cityObjs: { obj: THREE.Object3D; y0: number }[] = [];
  private groundMesh!: THREE.Mesh;
  private groundMat!: THREE.MeshStandardMaterial;
  private groundCity = new THREE.Color('#07060a');
  private groundSand = new THREE.Color('#5a3a22');
  private desertU = { value: 0 };
  private dropU = { value: 130 };
  private terrain?: THREE.Group;
  private terrainA?: THREE.Mesh;
  private terrainB?: THREE.Mesh;
  private terrainL = 1194;
  private desertRef = 0;
  // the bike under you
  readonly bike = new THREE.Group();
  private dashCtx!: CanvasRenderingContext2D;
  private dashTex!: THREE.CanvasTexture;
  private dashT = 0;
  private mirrorRT?: THREE.WebGLRenderTarget;
  private rearCam = new THREE.PerspectiveCamera(42, 2, 0.5, 600);
  private mirrorN = 0;
  /** things to hide while rendering the rear-view mirrors */
  hideInMirror: THREE.Object3D[] = [];
  /** curved-world uniforms, shared by every bent material */
  private bendU = { value: 0 };
  private riseU = { value: 0 };
  private bendPatched = new WeakSet<THREE.Material>();
  private noiseSeed = Math.random() * 1000;
  private roll = 0;
  private rollVel = 0;

  constructor(light: boolean) {
    const s = this.scene;
    s.fog = new THREE.FogExp2('#1a0a1e', 0.0105);
    this.camera.position.set(0.9, 3, 10.5);

    // sky dome with sun
    this.sky = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uNight: this.nightU },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 vP; uniform float uTime; uniform vec3 uTint; uniform float uNight;
        void main(){
          float y = vP.y;
          vec3 c = mix(vec3(1.0,0.42,0.18), vec3(0.75,0.12,0.35), smoothstep(0.0,0.12,y));
          c = mix(c, vec3(0.16,0.05,0.28), smoothstep(0.1,0.35,y));
          c = mix(c, vec3(0.02,0.02,0.07), smoothstep(0.3,0.8,y));
          vec3 sd = normalize(vec3(0.18,0.06,-1.0));
          float d = dot(vP, sd);
          c += vec3(1.6,0.5,0.25) * smoothstep(0.9975,0.999,d);
          c += vec3(1.0,0.3,0.15) * pow(max(d,0.0), 60.0) * 0.8;
          // thin cloud bands
          float band = sin(vP.y*90.0 + sin(vP.x*6.0)*2.0) * 0.5 + 0.5;
          c = mix(c, c*vec3(0.6,0.4,0.6), band * smoothstep(0.02,0.08,y) * (1.0-smoothstep(0.1,0.2,y)) * 0.35);
          // dusk -> night: the glow sinks, the zenith goes deep blue, a faint horizon band stays
          float ny = max(y, 0.0);
          vec3 nc = mix(vec3(0.07,0.09,0.17), vec3(0.008,0.014,0.05), smoothstep(0.0,0.5,ny));
          nc += vec3(0.16,0.07,0.06) * (1.0 - smoothstep(0.0,0.09,ny)) * 0.55;
          nc += vec3(0.06,0.09,0.2) * pow(max(dot(vP, normalize(vec3(-0.35,0.55,-0.75))),0.0), 40.0);
          c = mix(c, nc, uNight);
          // stars (denser and brighter with the night)
          vec3 q = floor(vP*300.0);
          float st = fract(sin(dot(q, vec3(12.9898,78.233,37.719)))*43758.5453);
          float thr = mix(0.9985, 0.992, uNight);
          c += vec3(step(thr, st)) * smoothstep(0.05+0.3*(1.0-uNight),0.5,y) * mix(0.6, 1.4, uNight) * (0.6+0.4*sin(uTime*3.0+st*50.0));
          // moon
          vec3 md = normalize(vec3(-0.35,0.55,-0.75));
          c += vec3(0.9,0.95,1.2) * smoothstep(0.9993,0.9996,dot(vP,md)) * uNight;
          gl_FragColor = vec4(c * uTint,1.);
        }`,
    });
    const skyM = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24), this.sky);
    skyM.renderOrder = -1;
    s.add(skyM);

    // blowing dust (visible in the amber / ice moods)
    const n = light ? 900 : 1800;
    const dp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      dp[i * 3] = rand(-30, 30);
      dp[i * 3 + 1] = rand(0, 14);
      dp[i * 3 + 2] = rand(-80, 5);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    // soft round motes (a hard square point reads as a pixel, not dust)
    const dc = document.createElement('canvas');
    dc.width = dc.height = 32;
    const dg2 = dc.getContext('2d')!;
    const grd = dg2.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    dg2.fillStyle = grd;
    dg2.fillRect(0, 0, 32, 32);
    this.dustMat = new THREE.PointsMaterial({ color: '#ffd9a8', size: 0.16, map: new THREE.CanvasTexture(dc), transparent: true, opacity: 0, depthWrite: false, fog: true });
    this.dust = new THREE.Points(dg, this.dustMat);
    s.add(this.dust);

    // ground + road
    // land stops at the sea wall (x = 12.8); the sea takes the rest
    this.groundMat = new THREE.MeshStandardMaterial({ color: '#07060a', roughness: 1 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 2000, 1, 200), this.groundMat);
    this.groundMesh = ground;
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(7.9 - 500, -0.01, 0);
    s.add(ground);
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = '#121116';
    g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 2500; i++) {
      g.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`;
      g.fillRect(Math.random() * 256, Math.random() * 512, 2, 2);
    }
    g.fillStyle = '#d8d2c0';
    g.fillRect(6, 0, 6, 512);
    g.fillRect(244, 0, 6, 512);
    g.fillStyle = '#e8b040';
    g.fillRect(124, 0, 4, 512);
    g.fillRect(130, 0, 4, 512);
    g.fillStyle = '#e8e4d8';
    g.fillRect(62, 0, 5, 260);
    g.fillRect(189, 0, 5, 260);
    this.roadTex = new THREE.CanvasTexture(c);
    this.roadTex.colorSpace = THREE.SRGBColorSpace;
    this.roadTex.wrapT = THREE.RepeatWrapping;
    this.roadTex.repeat.set(1, 60);
    this.roadTex.anisotropy = 8;
    const roadMat = new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.42, metalness: 0.35 });
    // sand blown over the asphalt, thickest at the edges (before patchBend so it chains)
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDesert = this.desertU;
      shader.fragmentShader = 'uniform float uDesert;\n' + shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float eg = abs(vMapUv.x - 0.5) * 2.0;
        float sg = fract(sin(dot(floor(vMapUv * vec2(60.0, 1400.0)), vec2(12.9898, 78.233))) * 43758.5453);
        float dustA = uDesert * (smoothstep(0.5, 1.0, eg) * 0.9 + 0.12 + 0.14 * sg);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.3, 0.16), clamp(dustA, 0.0, 0.95));`,
      );
    };
    roadMat.customProgramCacheKey = () => 'roadsand';
    const road = new THREE.Mesh(new THREE.PlaneGeometry(14, 1200, 1, 240), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.z = -500;
    s.add(road);

    this.hemi = new THREE.HemisphereLight('#ff7a50', '#120818', 0.7);
    s.add(this.hemi);
    const sun = new THREE.DirectionalLight('#ff8a5a', 1.2);
    sun.position.set(30, 20, -100);
    s.add(sun);
    this.sunL = sun;
    // cool moon from the front-left, warm fill from behind (so the RV's back reads at dusk too)
    this.moonL = new THREE.DirectionalLight('#8aa4ff', 0);
    this.moonL.position.set(-35, 55, -75);
    this.fillL = new THREE.DirectionalLight('#ffc08a', 0.9);
    this.fillL.position.set(12, 16, 40);
    s.add(this.moonL, this.fillL);

    if (TOWN) {
    // buildings: instanced boxes with procedural windows
    const winMat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: `varying vec3 vW; varying vec3 vN; varying float vSeed;
        uniform float uBend; uniform float uRise;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.);
          vW = (instanceMatrix * vec4(position,1.)).xyz;
          vN = normalize(mat3(instanceMatrix) * normal);
          vSeed = fract(sin(instanceMatrix[3].x*12.3 + instanceMatrix[3].z*7.1)*437.5);
          vec4 mvPosition = viewMatrix * wp;
          float bd = max(0.0, -mvPosition.z); mvPosition.x += uBend * bd * bd; mvPosition.y += uRise * bd * bd;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `varying vec3 vW; varying vec3 vN; varying float vSeed;
        #include <fog_pars_fragment>
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        void main(){
          vec3 base = vec3(0.035,0.03,0.05) + vec3(0.12,0.04,0.05)*max(vN.z*-1.0,0.0)*0.0;
          float side = abs(vN.y) > 0.5 ? 0.0 : 1.0;
          vec2 uv = abs(vN.x) > 0.5 ? vW.zy : vW.xy;
          vec2 cell = floor(uv / vec2(1.6, 1.9));
          vec2 f = fract(uv / vec2(1.6, 1.9));
          float win = step(0.18,f.x)*step(f.x,0.82)*step(0.25,f.y)*step(f.y,0.8);
          float on = step(0.74 - vSeed*0.18, h(cell + vSeed*91.0));
          vec3 warm = mix(vec3(1.0,0.72,0.38), vec3(0.6,0.8,1.0), step(0.8, h(cell*1.7+3.0)));
          vec3 c = base + win * on * side * warm * (0.35 + 0.9*h(cell+5.0));
          c += vec3(0.5,0.12,0.06) * smoothstep(0.0, -1.0, -vW.y/60.0) * 0.0;
          gl_FragColor = vec4(c, 1.0);
          #include <fog_fragment>
        }`,
    });
    winMat.uniforms.uBend = this.bendU;
    winMat.uniforms.uRise = this.riseU;
    this.bendPatched.add(winMat);
    const boxG = new THREE.BoxGeometry(1, 1, 1);
    boxG.translate(0, 0.5, 0);
    const nearCount = light ? 45 : 75;
    const near = new THREE.InstancedMesh(boxG, winMat, nearCount);
    const nz = new Float32Array(nearCount);
    const mats: THREE.Matrix4[] = [];
    for (let i = 0; i < nearCount; i++) {
      // the city is on the left; the right side of the road is the sea front
      const w = rand(8, 18);
      const d = rand(8, 20);
      const h = Math.random() < 0.15 ? rand(45, 90) : rand(10, 34);
      const x = -(14 + w / 2 + rand(0, 10));
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, 0), new THREE.Quaternion(), new THREE.Vector3(w, h, d));
      mats.push(m);
      nz[i] = -(i / nearCount) * LOOP;
    }
    s.add(near);
    this.city(near);
    this.instanced.push({ mesh: near, z: nz, speed: 1, mats });

    // far skyline (static), towers with red aviation lights
    const farCount = light ? 60 : 110;
    const far = new THREE.InstancedMesh(boxG, winMat, farCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < farCount; i++) {
      const a = rand(-0.35, 1.25);
      const r = rand(520, 720);
      dummy.position.set(Math.sin(a) * r, 0, -Math.cos(a) * r);
      const hero = Math.random() < 0.08;
      dummy.scale.set(rand(10, 26), hero ? rand(110, 170) : rand(30, 90), rand(10, 26));
      dummy.rotation.y = rand(0, 1);
      dummy.updateMatrix();
      far.setMatrixAt(i, dummy.matrix);
      if (hero) {
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2010').multiplyScalar(6), fog: false }));
        beacon.position.set(dummy.position.x, dummy.scale.y + 1, dummy.position.z);
        s.add(beacon);
        this.city(beacon);
      }
    }
    s.add(far);
    this.city(far);
    // landmark tower across the water: tall, tapered, with a lit crown
    const tower = new THREE.Group();
    const tMat = new THREE.MeshStandardMaterial({ color: '#0d0d16', metalness: 0.6, roughness: 0.4 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 13, 230, 8), tMat);
    shaft.position.y = 115;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(4, 7, 26, 8, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd7a0').multiplyScalar(2.4), wireframe: true }));
    crown.position.y = 243;
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.2, 40, 6), tMat);
    spire.position.y = 275;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2010').multiplyScalar(7), fog: false }));
    tip.position.y = 296;
    // lit floor bands
    for (let k = 0; k < 14; k++) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(13 - k * 0.42, 13 - k * 0.42, 1.2, 8, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb46a').multiplyScalar(1.4 + (k % 3) * 0.4) }));
      band.position.y = 12 + k * 16;
      band.scale.setScalar(1.01);
      tower.add(band);
    }
    tower.add(shaft, crown, spire, tip);
    tower.position.set(260, 0, -600);
    tower.scale.setScalar(1.5);
    s.add(tower);
    this.city(tower);

    // the sea: dark water with glints, the sun's path and the skyline's lights mirrored in it
    this.sea = new THREE.ShaderMaterial({
      fog: false,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uBend: this.bendU, uRise: this.riseU },
      vertexShader: 'varying vec3 vW; uniform float uBend; uniform float uRise; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; vec4 mvPosition = viewMatrix * w; float bd = max(0.0, -mvPosition.z); mvPosition.x += uBend * bd * bd; mvPosition.y += uRise * bd * bd; gl_Position = projectionMatrix * mvPosition; }',
      fragmentShader: `varying vec3 vW; uniform float uTime; uniform vec3 uTint;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        void main(){
          vec3 v = normalize(vW - cameraPosition);
          float far = smoothstep(20.0, 420.0, length(vW.xz - cameraPosition.xz));
          // ripples
          vec2 p = vW.xz * vec2(0.18, 0.06);
          float r = n(p + vec2(0.0, uTime * 0.25)) * 0.6 + n(p * 2.7 - vec2(uTime * 0.2, 0.0)) * 0.4;
          // sky reflection: horizon colours near, darker up close
          // mirror the dusk sky at the reflected angle, broken up by ripples
          float ry = clamp(-v.y + (r - 0.5) * 0.06, 0.0, 1.0);
          vec3 sk = mix(vec3(1.0, 0.42, 0.18), vec3(0.75, 0.12, 0.35), smoothstep(0.0, 0.12, ry));
          sk = mix(sk, vec3(0.16, 0.05, 0.28), smoothstep(0.1, 0.35, ry));
          float fres = 0.25 + 0.75 * pow(1.0 - abs(v.y), 3.0);
          vec3 c = mix(vec3(0.01, 0.01, 0.025), sk * (0.7 + 0.5 * r), fres);
          // the sun's path: a bright column of broken light towards the sun
          vec3 sd = normalize(vec3(0.18, 0.0, -1.0));
          float az = dot(normalize(vec3(v.x, 0.0, v.z)), sd);
          float path = smoothstep(0.97, 0.999, az) * smoothstep(0.35, 0.8, r);
          c += vec3(2.4, 0.8, 0.3) * path * (0.6 + far);
          // city lights from across the bay, stretched into columns
          float col = step(0.82, h(vec2(floor(atan(v.x, -v.z) * 180.0), 3.0)));
          c += vec3(1.3, 0.85, 0.5) * col * smoothstep(0.55, 0.95, r) * smoothstep(0.15, 0.6, far) * 0.9;
          // close glints
          c += vec3(1.0, 0.6, 0.4) * smoothstep(0.9, 0.97, r) * (1.0 - far) * 0.5;
          gl_FragColor = vec4(c * uTint, 1.0);
        }`,
    });
    this.bendPatched.add(this.sea);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 56, 56).rotateX(-Math.PI / 2), this.sea);
    // the road runs on a causeway above the bay
    sea.position.set(700, -8, -500);
    s.add(sea);
    this.city(sea);
    // sea wall + railing streaming past
    const wallM = new THREE.MeshStandardMaterial({ color: '#3a3438', roughness: 0.8 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 8.6, LOOP * 2, 1, 1, 96), wallM);
    wall.position.set(7.6, -4.05, -LOOP / 2);
    s.add(wall);
    this.city(wall);
    const railCount = 90;
    const railG = new THREE.CylinderGeometry(0.035, 0.035, 0.75, 5);
    railG.translate(0, 0.6, 0);
    const rails = new THREE.InstancedMesh(railG, new THREE.MeshStandardMaterial({ color: '#8a8f99', metalness: 0.9, roughness: 0.3 }), railCount);
    const rz = new Float32Array(railCount);
    const rMats: THREE.Matrix4[] = [];
    for (let i = 0; i < railCount; i++) {
      rMats.push(new THREE.Matrix4().makeTranslation(7.6, 0, 0));
      rz[i] = -(i / railCount) * LOOP;
    }
    s.add(rails);
    this.city(rails);
    this.instanced.push({ mesh: rails, z: rz, speed: 1, mats: rMats });
    const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, LOOP * 2, 6, 96).rotateX(Math.PI / 2), rails.material as THREE.Material);
    topRail.position.set(7.6, 0.97, -LOOP / 2);
    s.add(topRail);
    this.city(topRail);

    // street lights
    const poleCount = 26;
    const poleG = new THREE.CylinderGeometry(0.08, 0.1, 7.5, 6);
    poleG.translate(0, 3.75, 0);
    const poles = new THREE.InstancedMesh(poleG, new THREE.MeshStandardMaterial({ color: '#222', metalness: 0.8, roughness: 0.4 }), poleCount);
    const lampG = new THREE.BoxGeometry(1.4, 0.18, 0.45);
    const lamps = new THREE.InstancedMesh(lampG, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc98a').multiplyScalar(3.2) }), poleCount);
    const pz = new Float32Array(poleCount);
    const pMats: THREE.Matrix4[] = [];
    const lMats: THREE.Matrix4[] = [];
    for (let i = 0; i < poleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      pMats.push(new THREE.Matrix4().makeTranslation(side * 7.6, 0, 0));
      lMats.push(new THREE.Matrix4().makeTranslation(side * 6.9, 7.5, 0));
      pz[i] = -(Math.floor(i / 2) / (poleCount / 2)) * LOOP - (side > 0 ? 9 : 0);
    }
    s.add(poles, lamps);
    this.city(poles);
    this.city(lamps);
    this.instanced.push({ mesh: poles, z: pz, speed: 1, mats: pMats }, { mesh: lamps, z: Float32Array.from(pz), speed: 1, mats: lMats });

    // pools of light on the road under the lamps
    const poolTex = (() => {
      const cc = document.createElement('canvas');
      cc.width = cc.height = 128;
      const gg = cc.getContext('2d')!;
      const grd = gg.createRadialGradient(64, 64, 0, 64, 64, 64);
      grd.addColorStop(0, 'rgba(255,170,100,0.3)');
      grd.addColorStop(1, 'rgba(255,190,120,0)');
      gg.fillStyle = grd;
      gg.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(cc);
    })();
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), poleCount);
    const poolMats = lMats.map((m) => new THREE.Matrix4().makeTranslation(new THREE.Vector3().setFromMatrixPosition(m).x * 0.6, 0.02, 0));
    s.add(pools);
    this.city(pools);
    this.instanced.push({ mesh: pools, z: Float32Array.from(pz), speed: 1, mats: poolMats });

    // traffic: tail lights ahead (same direction, slower than us) and oncoming headlights
    const glow = (color: string, k: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) });
    const tail = glow('#ff1a0a', 5);
    const head = glow('#fff2dc', 4);
    const bodyM = new THREE.MeshStandardMaterial({ color: '#0b0b10', metalness: 0.7, roughness: 0.35 });
    for (let i = 0; i < 9; i++) {
      const oncoming = i % 3 === 0;
      const car = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.9, 4.2), bodyM);
      body.position.y = 0.6;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 2), bodyM);
      cabin.position.set(0, 1.3, 0.2);
      car.add(body, cabin);
      for (const sx of [-0.7, 0.7]) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.05), oncoming ? head : tail);
        l.position.set(sx, 0.75, oncoming ? -2.12 : 2.12);
        car.add(l);
      }
      car.position.set(oncoming ? -3.5 + rand(-0.6, 0.6) : rand(0, 1) > 0.5 ? 1.8 : 4.8, 0, -rand(20, LOOP));
      s.add(car);
      this.city(car);
      this.movers.push({ obj: car, speed: oncoming ? 2.2 : 0.35 });
    }
    } // TOWN
    if (BIKE) this.buildBike(light);
    this.buildRV(light);
    this.patchBend();
    // the desert is far down the page: build it when the browser is idle, never during the intro
    const go = () => void this.loadTerrain(light ? 4 : 2).catch(() => undefined);
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    setTimeout(() => (ric ? ric(go, { timeout: 4000 }) : go()), 6000);
  }

  // ---------------------------------------------------------------- the RV
  /** load the user's RV, fit it, add headlight cones, tail glows, spot light and the dust trail */
  private buildRV(light: boolean): void {
    const s = this.scene;
    this.rv.userData.noBend = true;
    this.rv.position.set(RV_X, 0, 0);
    this.rv.add(this.rvBody);
    s.add(this.rv);

    // headlight cones: soft additive volumes
    this.rvConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { uOp: { value: 0.2 }, uCol: { value: new THREE.Color('#ffd9a0') } },
      vertexShader: `varying float vT; varying float vF; void main(){
        vT = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.);
        vF = pow(abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))), 1.6);
        gl_Position = projectionMatrix * mv; }`,
      fragmentShader: 'varying float vT; varying float vF; uniform float uOp; uniform vec3 uCol; void main(){ float a = pow(vT, 1.8) * vF * uOp; gl_FragColor = vec4(uCol * a, a); }',
    });
    const coneG = new THREE.ConeGeometry(3.4, 30, 20, 1, true);
    coneG.translate(0, -15, 0); // apex at the origin, opening towards -y
    coneG.rotateX(Math.PI / 2); // opening towards -z
    coneG.rotateX(0.05);
    this.rv.userData.cones = [-1, 1].map((sx) => {
      const m = new THREE.Mesh(coneG, this.rvConeMat);
      m.userData.sx = sx;
      m.renderOrder = 5;
      this.rv.add(m);
      return m;
    });
    // headlight pool on the road
    const sp = new THREE.SpotLight('#ffe2b0', 0, 60, 0.42, 0.85, 1.2);
    sp.castShadow = false;
    this.rv.add(sp, sp.target);
    this.rvSpot = sp;

    // soft glow texture
    const gc = document.createElement('canvas');
    gc.width = gc.height = 64;
    const gg = gc.getContext('2d')!;
    const gr = gg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    gg.fillStyle = gr;
    gg.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(gc);
    for (const sx of [-1, 1]) {
      const sm = new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#ff2a14').multiplyScalar(2.2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const sprite = new THREE.Sprite(sm);
      sprite.userData.sx = sx;
      this.rv.add(sprite);
      this.rvGlow.push(sprite);
    }
    // red wash on the road behind
    this.rvTailPool = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color('#ff1a08'), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.rvTailPool.position.set(0, 0.04, RV_LEN / 2 + 2.4);
    this.rv.add(this.rvTailPool);

    // dust trail
    const n = light ? 110 : 220;
    this.dtN = n;
    this.dtPos = new Float32Array(n * 3);
    this.dtAge = new Float32Array(n).fill(1);
    this.dtLife = new Float32Array(n);
    this.dtVel = new Float32Array(n * 4);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) seed[i] = Math.random();
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.dtPos, 3).setUsage(THREE.DynamicDrawUsage));
    dg.setAttribute('aAge', new THREE.BufferAttribute(this.dtAge, 1).setUsage(THREE.DynamicDrawUsage));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    dg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.dustTMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { uPx: { value: 700 }, uAmt: { value: 0 }, uNight: this.nightU, uCol: { value: new THREE.Color('#b59b80') } },
      vertexShader: `attribute float aAge; attribute float aSeed; varying float vA; varying float vAge; uniform float uPx;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position,1.);
          float d = max(0.1, -mv.z);
          float size = (1.2 + aSeed * 1.4) * (0.5 + aAge * 3.2);
          gl_PointSize = clamp(size * uPx / d, 1.0, 260.0);
          vAge = aAge;
          vA = (1.0 - aAge) * smoothstep(0.0, 0.08, aAge) * smoothstep(0.6, 3.5, d);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; varying float vAge; uniform float uAmt; uniform float uNight; uniform vec3 uCol;
        void main(){
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(1.0 - r, 0.0), 1.7) * vA * uAmt * 0.42;
          vec3 c = uCol * mix(1.0, 0.32, uNight);
          c += vec3(0.5, 0.06, 0.02) * (1.0 - smoothstep(0.0, 0.35, vAge)) * uNight * 0.5;
          gl_FragColor = vec4(c, a); }`,
    });
    this.dustT = new THREE.Points(dg, this.dustTMat);
    this.dustT.userData.noBend = true;
    this.dustT.frustumCulled = false;
    this.dustT.renderOrder = 6;
    s.add(this.dustT);

    rvLoader
      .loadAsync(RV_URL)
      .then((g) => {
        const m = g.scene;
        m.updateMatrixWorld(true);
        let box = new THREE.Box3().setFromObject(m);
        const size = box.getSize(new THREE.Vector3());
        // length axis = the longer horizontal one
        const alongX = size.x > size.z;
        // tail lights tell front from back
        const rear = new THREE.Box3();
        m.traverse((o) => {
          if (/LightRed/i.test(o.name)) rear.expandByObject(o);
        });
        const wrap = new THREE.Group();
        wrap.add(m);
        if (alongX) wrap.rotation.y = Math.PI / 2; // length onto z
        wrap.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(wrap);
        if (!rear.isEmpty()) {
          const rr = rear.clone().applyMatrix4(wrap.matrixWorld.clone()); // wrap rotation applied on top
          const cz = (rr.min.z + rr.max.z) / 2 - (box.min.z + box.max.z) / 2;
          if (cz < 0) wrap.rotation.y += Math.PI; // rear must end up on +z
        }
        wrap.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(wrap);
        const k = RV_LEN / (box.max.z - box.min.z);
        wrap.scale.setScalar(k);
        wrap.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(wrap);
        wrap.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
        const dims = box.getSize(new THREE.Vector3());
        this.rvLen = dims.z;
        m.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.frustumCulled = false;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mt of mats as THREE.MeshStandardMaterial[]) {
            mt.envMapIntensity = 0.55;
            if (/LightRed|LightBackWhite/i.test(mt.name) || /LightRed/i.test(mesh.name)) {
              mt.emissive = new THREE.Color('#ff2a14');
              mt.emissiveIntensity = 2.2;
            }
          }
        });
        this.rvBody.add(wrap);
        // lamp positions from the fitted size
        const hw = dims.x * 0.36;
        const front = -dims.z / 2;
        const rearZ = dims.z / 2;
        for (const c of this.rv.userData.cones as THREE.Mesh[]) c.position.set(c.userData.sx * hw, dims.y * 0.2, front + 0.1);
        for (const g2 of this.rvGlow) g2.position.set(g2.userData.sx * hw * 0.95, dims.y * 0.3, rearZ + 0.08);
        for (const g2 of this.rvGlow) g2.scale.setScalar(1.5);
        this.rvSpot.position.set(0, dims.y * 0.25, front + 0.2);
        this.rvSpot.target.position.set(0, 0, front - 24);
        this.rvTailPool.position.z = rearZ + 2.6;
        this.rvReady = true;
        this.rv.visible = true;
      })
      .catch(() => undefined);
    this.rv.visible = false;
  }

  /** place the RV, light it, emit the dust and drive the chase camera */
  private updateRV(dt: number, speed: number, mx: number, my: number, bv: number): void {
    const sdt = Math.min(dt, 0.05);
    const sf = clamp(speed / 45, 0, 1.6); // speed factor
    const vib = Math.min(speed / 40, 1);
    const rush = Math.max(0, (speed - 60) / 50);
    const n = this.night;
    // body: yaw into the bend, roll outwards, pitch on crests, tiny suspension buzz
    const yaw = this.rvYaw.step(-clamp(this.bendU.value * YAW_K, -YAW_MAX, YAW_MAX) * 0.9, 0.5, sdt);
    const roll = this.rvRoll.step(-this.roll * 0.2, 0.35, sdt);
    const pitch = this.rvPitch.step(clamp(this.riseU.value * 420, -0.05, 0.05) + rush * 0.012, 0.45, sdt);
    const bob = this.rvBob.step(Math.sin(this.time * 17) * 0.008 * vib + Math.sin(this.time * 6.3) * 0.012 * vib, 0.08, sdt);
    this.rv.position.set(RV_X + this.rvYaw.x * 0.0, 0, 0);
    this.rvBody.position.y = Math.max(0, bob + 0.01);
    this.rvBody.rotation.set(pitch, yaw, roll, 'YXZ');
    this.rvU.value.set(this.rv.position.x, 0, 0);

    // lights: cones + pool grow with the dark, tail glows pulse a little with speed
    this.rvConeMat.uniforms.uOp.value = 0.05 + 0.3 * n;
    this.rvSpot.intensity = 6 + 340 * n;
    const tail = 0.7 + 0.5 * n + 0.15 * Math.sin(this.time * 9);
    for (const g of this.rvGlow) (g.material as THREE.SpriteMaterial).opacity = Math.min(1, tail);
    ((this.rvTailPool.material as THREE.MeshBasicMaterial).opacity) = 0.12 + 0.4 * n;

    // dust trail
    const U = this.dustTMat.uniforms;
    U.uAmt.value = clamp(0.2 + sf * 0.9, 0, 1.3);
    const P = this.dustT.geometry.getAttribute('position') as THREE.BufferAttribute;
    const A = this.dustT.geometry.getAttribute('aAge') as THREE.BufferAttribute;
    const step = speed * sdt;
    const emit = clamp(sdt * (4 + sf * 26), 0, 1);
    const rz = this.rvLen / 2;
    let any = false;
    for (let i = 0; i < this.dtN; i++) {
      let age = this.dtAge[i];
      if (age >= 1) {
        if (Math.random() < emit && this.rvReady) {
          // kicked up by a rear wheel
          const side = Math.random() < 0.5 ? -1 : 1;
          this.dtPos[i * 3] = this.rv.position.x + side * rand(0.7, 1.2);
          this.dtPos[i * 3 + 1] = rand(0.15, 0.5);
          this.dtPos[i * 3 + 2] = rz - 0.9 + rand(-0.4, 0.4);
          this.dtLife[i] = rand(1.3, 2.4);
          this.dtVel[i * 4] = side * rand(0.2, 1.4) + rand(-0.4, 0.4); // sideways drift
          this.dtVel[i * 4 + 1] = rand(0.25, 1.1); // rise
          this.dtVel[i * 4 + 2] = rand(0.45, 0.85); // share of the world speed it keeps
          age = 0;
        } else {
          this.dtAge[i] = 1;
          continue;
        }
      } else {
        age += sdt / this.dtLife[i];
        if (age > 1) age = 1;
        this.dtPos[i * 3] += this.dtVel[i * 4] * sdt;
        this.dtPos[i * 3 + 1] += this.dtVel[i * 4 + 1] * sdt;
        this.dtVel[i * 4 + 1] *= 0.985;
        this.dtVel[i * 4] *= 0.98;
        this.dtPos[i * 3 + 2] += step * this.dtVel[i * 4 + 2];
        if (this.dtPos[i * 3 + 2] > this.camera.position.z + 1) age = 1;
      }
      this.dtAge[i] = age;
      any = true;
    }
    P.needsUpdate = any;
    A.needsUpdate = any;

    // chase camera: behind and above, wider in bends, lower at speed
    const mid = clamp(speed / 70, 0, 1);
    const swing = -bv * 2.6;
    const tx = RV_X - 1.7 + swing + mx * 1.1;
    const cx = this.camX.step(tx, 0.7, sdt);
    const cy = this.camY.step(3.05 - 1.0 * mid + my * 0.35 - 0.2 * n, 0.6, sdt);
    const cd = this.camD.step(11 - 1.2 * mid + rush * 1.5, 0.8, sdt);
    const lx = this.lookX.step(RV_X - bv * 0.9 + mx * 0.6, 0.6, sdt);
    const cam = this.camera;
    cam.position.set(cx, cy + Math.sin(this.time * 23) * 0.004 * vib, cd);
    cam.lookAt(lx, 1.55 - 0.35 * mid, -4.5 - rush * 2);
    cam.rotateZ(-this.roll * 0.1);
    cam.fov = 52 + vib * 6 + rush * 14;
    cam.updateProjectionMatrix();
  }

  private city(obj: THREE.Object3D): void {
    this.cityObjs.push({ obj, y0: obj.position.y });
  }

  /** decode the real desert height map, find the valley, build the terrain (async; the city just fades until it is ready) */
  private async loadTerrain(step: number): Promise<void> {
    const blob = await (await fetch(demUrl)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const W = bmp.width;
    const H = bmp.height;
    let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    if (typeof OffscreenCanvas !== 'undefined') {
      ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
    } else {
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      ctx = cv.getContext('2d', { willReadFrequently: true })!;
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const px = ctx.getImageData(0, 0, W, H).data;
    const hm = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) hm[i] = DEM_LO + ((px[i * 4] * 256 + px[i * 4 + 1]) / 65535) * (DEM_HI - DEM_LO);

    // lowest N-S path through the western valley (columns 26-44 %): dynamic programming, mild penalty for wandering
    const c0 = Math.round(W * 0.26);
    const nc = Math.round(W * 0.44) - c0 + 1;
    const back = new Int8Array(H * nc);
    let prev = new Float32Array(nc);
    let cur = new Float32Array(nc);
    for (let c = 0; c < nc; c++) prev[c] = hm[c0 + c];
    for (let j = 1; j < H; j++) {
      for (let c = 0; c < nc; c++) {
        let best = Infinity;
        let bd = 0;
        for (let dc = -1; dc <= 1; dc++) {
          const q = c + dc;
          if (q < 0 || q >= nc) continue;
          const v = prev[q] + (dc ? 6 : 0);
          if (v < best) {
            best = v;
            bd = dc;
          }
        }
        cur[c] = best + hm[j * W + c0 + c];
        back[j * nc + c] = bd;
      }
      const t = prev;
      prev = cur;
      cur = t;
    }
    let bc = 0;
    for (let c = 1; c < nc; c++) if (prev[c] < prev[bc]) bc = c;
    const pc = new Float32Array(H);
    for (let j = H - 1; j >= 0; j--) {
      pc[j] = c0 + bc;
      bc += back[j * nc + bc];
    }
    const blur = (a: Float32Array, r: number, passes: number) => {
      const o = new Float32Array(a.length);
      for (let k = 0; k < passes; k++) {
        for (let j = 0; j < a.length; j++) {
          let sum = 0;
          let n = 0;
          for (let q = Math.max(0, j - r); q <= Math.min(a.length - 1, j + r); q++) {
            sum += a[q];
            n++;
          }
          o[j] = sum / n;
        }
        a.set(o);
      }
    };
    blur(pc, 25, 3);
    const ph = new Float32Array(H);
    for (let j = 0; j < H; j++) ph[j] = hm[j * W + Math.round(pc[j])];
    blur(ph, 25, 3);

    const NI = Math.floor(W / step);
    const NJ = Math.floor((H - 1) / step);
    const mx = (DEM_W_M / W) * T_HS * T_XSQ;
    const mz = (DEM_H_M / H) * T_HS * step;
    const L = NJ * mz;
    this.terrainL = L;
    const pos = new Float32Array((NI + 1) * (NJ + 1) * 3);
    for (let j = 0; j <= NJ; j++) {
      const pj = Math.min(H - 1, j * step);
      for (let i = 0; i <= NI; i++) {
        const pxI = Math.min(W - 1, i * step);
        const x = (pxI - pc[pj]) * mx;
        let y = clamp((hm[pj * W + pxI] - ph[pj]) * T_VS, -3, 400);
        const zz = j * mz;
        // soft, wavy edge to the flat corridor (no straight lines) plus low dunes
        const edge = Math.abs(x) + Math.sin(zz * 0.011) * 14 + Math.sin(zz * 0.037 + x * 0.05) * 6;
        const w = sstep(14, 80, edge);
        const dune = (Math.sin(x * 0.06 + zz * 0.017 + Math.sin(zz * 0.05) * 2) + 0.5 * Math.sin(x * 0.13 - zz * 0.041) + 0.25 * Math.sin(x * 0.31 + zz * 0.09)) * 1.1;
        y = y * w * w + dune * sstep(10, 45, Math.abs(x)) * (1 - 0.7 * w) - 0.05;
        const o = (j * (NI + 1) + i) * 3;
        pos[o] = x;
        pos[o + 1] = y;
        pos[o + 2] = -j * mz;
      }
    }
    const idx = new Uint32Array(NI * NJ * 6);
    let k = 0;
    for (let j = 0; j < NJ; j++) {
      for (let i = 0; i < NI; i++) {
        const a = j * (NI + 1) + i;
        idx[k++] = a;
        idx[k++] = a + 1;
        idx[k++] = a + NI + 1;
        idx[k++] = a + 1;
        idx[k++] = a + NI + 2;
        idx[k++] = a + NI + 1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    // the two end rows meet their mirror image: keep the seam normals horizontal
    const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
    for (const j of [0, NJ]) {
      for (let i = 0; i <= NI; i++) {
        const v = j * (NI + 1) + i;
        const nx = nrm.getX(v);
        const ny = nrm.getY(v);
        const l = Math.hypot(nx, ny) || 1;
        nrm.setXYZ(v, nx / l, ny / l, 0);
      }
    }
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -L / 2), 2000);
    const mat = this.makeTerrainMaterial();
    const A = new THREE.Mesh(geo, mat);
    const B = new THREE.Mesh(geo, mat);
    B.scale.z = -1; // mirrored so the seam matches
    const g = new THREE.Group();
    g.add(A, B);
    g.visible = false;
    this.terrain = g;
    this.terrainA = A;
    this.terrainB = B;
    this.scene.add(g);
    this.patchBend();
  }

  private makeTerrainMaterial(): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      fog: true,
      side: THREE.DoubleSide,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uBend: this.bendU, uRise: this.riseU, uDrop: this.dropU, uNight: this.nightU, uRv: this.rvU }]),
      vertexShader: `varying vec3 vW; varying vec3 vN; varying vec3 vL;
        uniform float uBend; uniform float uRise; uniform float uDrop;
        #include <fog_pars_vertex>
        void main(){
          vL = position;
          vN = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          wp.y -= uDrop;
          vW = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          float bd = max(0.0, -mvPosition.z); mvPosition.x += uBend * bd * bd; mvPosition.y += uRise * bd * bd;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `varying vec3 vW; varying vec3 vN; varying vec3 vL;
        uniform float uNight; uniform vec3 uRv;
        #include <fog_pars_fragment>
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ return vn(p)*0.5 + vn(p*2.03+7.1)*0.3 + vn(p*4.1+3.3)*0.2; }
        void main(){
          vec3 n = normalize(vN);
          if (!gl_FrontFacing) n = -n;
          vec3 V = normalize(cameraPosition - vW);
          vec3 sd = normalize(vec3(0.18, 0.06, -1.0));
          float realH = vL.y / ${T_VS.toFixed(2)};
          vec2 xz = vL.xz;
          float slope = 1.0 - n.y;
          // thin, irregular, noise-warped strata
          float warp = fbm(xz * 0.025) * 2.2 + fbm(xz * 0.17) * 0.35;
          float s = realH / 5.0 + warp;
          float bi = floor(s);
          float tone = h21(vec2(bi, 3.7));
          float fine = floor(s * 3.0);
          float tone2 = h21(vec2(fine, 9.1));
          float alt = clamp(realH / 650.0, 0.0, 1.0);
          vec3 red = vec3(0.478, 0.184, 0.094);
          vec3 ora = vec3(0.851, 0.451, 0.227);
          vec3 sandC = vec3(0.878, 0.643, 0.416);
          vec3 rock = mix(red, ora, clamp(tone * 0.55 + alt * 0.35 + tone2 * 0.15, 0.0, 1.0));
          float line = 1.0 - smoothstep(0.0, 0.07, abs(fract(s * 3.0) - 0.5) - 0.38);
          rock *= 1.0 - 0.22 * line * (0.4 + tone2);
          // steep faces: darker, with vertical desert-varnish streaks
          float steep = smoothstep(0.3, 0.7, slope);
          float streak = vn(vec2((xz.x + xz.y * 0.7) * 1.4, realH * 0.012)) * 0.6 + vn(vec2((xz.x - xz.y * 0.5) * 4.0, realH * 0.02)) * 0.4;
          rock *= mix(1.0, 0.62, steep);
          rock *= 1.0 - 0.6 * steep * smoothstep(0.45, 0.8, streak);
          // sand on the flats and in the road corridor, with fine ripples
          float flat_ = 1.0 - smoothstep(0.06, 0.24, slope);
          float corr = 1.0 - smoothstep(10.0, 70.0, abs(vW.x) + (fbm(xz * 0.03) - 0.5) * 60.0);
          float sandM = clamp(max(flat_ * (1.0 - smoothstep(60.0, 260.0, realH) * 0.5), corr), 0.0, 1.0);
          float rip = sin(dot(xz, vec2(0.8, 0.45)) * 3.2 + fbm(xz * 0.4) * 6.0) * 0.5 + 0.5;
          float grain = vn(xz * 9.0);
          vec3 sand = sandC * (0.82 + 0.16 * rip + 0.08 * grain);
          // scattered dark pebbles and scrub on the sand
          vec2 pc = floor(xz * 2.2);
          float peb = step(0.93, h21(pc)) * smoothstep(0.35, 0.2, length(fract(xz * 2.2) - 0.5 - (h21(pc + 4.0) - 0.5) * 0.4));
          sand = mix(sand, vec3(0.16, 0.09, 0.06), peb * 0.8);
          vec3 alb = mix(rock, sand, sandM);
          // low sun ahead: faces toward us are shadowed with warm bounce, edges catch rim light
          float ndl = dot(n, sd);
          vec3 sunC = vec3(2.0, 0.85, 0.42);
          vec3 amb = vec3(0.30, 0.17, 0.15) * (0.55 + 0.45 * n.y) + vec3(0.30, 0.12, 0.05) * max(n.z, 0.0);
          vec3 lit = amb + sunC * max(ndl, 0.0) * 0.9;
          // warm reflected side light grazing the cliff faces that face the road, crevices stay dark
          float sideK = max(dot(n, normalize(vec3(-0.8, 0.35, -0.3))), 0.0) + max(dot(n, normalize(vec3(0.8, 0.35, -0.3))), 0.0);
          float crev = 0.35 + 0.9 * fbm(xz * 0.07 + vec2(realH * 0.02, realH * 0.015));
          lit += vec3(2.4, 0.85, 0.32) * sideK * crev * (0.35 + 0.9 * steep) * (1.0 - sandM * 0.6);
          lit *= mix(1.0, crev + 0.2, steep * 0.7);
          lit += sunC * 0.28 * flat_;
          float rim = pow(1.0 - max(dot(n, V), 0.0), 3.5) * smoothstep(-0.5, 0.3, ndl + 0.25 * n.y);
          vec3 col = alb * lit + vec3(1.2, 0.45, 0.2) * rim * 0.45;
          // night: cold moonlit rock, headlights of the RV sweeping the sand and the walls ahead of it
          vec3 moon = alb * (vec3(0.045, 0.07, 0.15) * (0.45 + 0.55 * n.y) + vec3(0.05, 0.07, 0.15) * max(dot(n, normalize(vec3(-0.4, 0.8, -0.5))), 0.0) * 0.8);
          float ah = uRv.z - vW.z;
          float lat = vW.x - uRv.x;
          float cone = step(0.0, ah) * exp(-ah / 26.0) * exp(-lat * lat / (2.0 * pow(1.7 + ah * 0.22, 2.0)));
          float lamp = cone * (0.35 + 0.65 * max(dot(n, vec3(0.0, 0.35, 1.0)), 0.0)) * smoothstep(-0.5, 2.5, 40.0 - length(vW - uRv));
          moon += alb * vec3(1.9, 1.35, 0.75) * lamp;
          col = mix(col, moon, uNight);
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
    });
    // merge() copies plain values: bind the shared uniform objects so scroll-driven values reach this shader
    Object.assign(m.uniforms, { uBend: this.bendU, uRise: this.riseU, uDrop: this.dropU, uNight: this.nightU, uRv: this.rvU });
    this.bendPatched.add(m);
    return m;
  }

  /** patch every non-sky, non-bike material for the curved-world bend (idempotent; call after adding objects) */
  patchBend(): void {
    const walk = (o: THREE.Object3D): void => {
      if (o === this.bike || o.userData.noBend) return;
      const mesh = o as THREE.Mesh;
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (mat) {
        if (o.type !== 'Line') o.frustumCulled = false; // bent positions are not inside the original bounds
        for (const m of Array.isArray(mat) ? mat : [mat]) {
          if (m === this.sky || this.bendPatched.has(m)) continue;
          this.bendPatched.add(m);
          this.bendMaterial(m);
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(this.scene);
  }

  private bendMaterial(m: THREE.Material): void {
    if ((m as THREE.ShaderMaterial).isShaderMaterial) return; // custom shaders are patched by hand
    const prev = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey;
    m.onBeforeCompile = (shader, renderer) => {
      prev.call(m, shader, renderer);
      shader.uniforms.uBend = this.bendU;
      shader.uniforms.uRise = this.riseU;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'uniform float uBend;\nuniform float uRise;\nvoid main() {')
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( transformed, 1.0 );
          #ifdef USE_BATCHING
            mvPosition = batchingMatrix * mvPosition;
          #endif
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          mvPosition = modelViewMatrix * mvPosition;
          float bendD = max(0.0, -mvPosition.z);
          mvPosition.x += uBend * bendD * bendD;
          mvPosition.y += uRise * bendD * bendD;
          gl_Position = projectionMatrix * mvPosition;`,
        );
    };
    m.customProgramCacheKey = () => prevKey.call(m) + '|bend';
    m.needsUpdate = true;
  }

  /** smooth 1-D value noise in -1..1 */
  private vnoise(x: number): number {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const h = (n: number) => {
      const v = Math.sin(n * 127.1 + this.noiseSeed) * 43758.5453;
      return (v - Math.floor(v)) * 2 - 1;
    };
    return h(i) + (h(i + 1) - h(i)) * u;
  }

  /** a sports bike cockpit: tank, smoked screen, bars, live dash, working mirrors, headlight on the road */
  private buildBike(light: boolean): void {
    const b = this.bike;
    const paint = new THREE.MeshPhysicalMaterial({ color: '#0a0a0f', metalness: 0.2, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.25 });
    const satin = new THREE.MeshStandardMaterial({ color: '#16161b', metalness: 0.7, roughness: 0.45 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#050505', roughness: 0.9 });
    // tank + fairing nose
    const tank = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), paint);
    tank.scale.set(0.36, 0.1, 0.55);
    tank.position.set(0, -0.92, -0.5);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), paint);
    nose.scale.set(0.27, 0.15, 0.4);
    nose.position.set(0, -0.66, -1.42);
    // smoked windscreen
    const screen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.26, 0.3, 32, 1, true, -Math.PI * 0.32, Math.PI * 0.64),
      new THREE.MeshPhysicalMaterial({ color: '#14161e', metalness: 0, roughness: 0.05, transparent: true, opacity: 0.38, side: THREE.DoubleSide, clearcoat: 1 }),
    );
    screen.rotation.set(-0.95, Math.PI, 0);
    screen.position.set(0, -0.5, -1.3);
    // dash screen
    const dc = document.createElement('canvas');
    dc.width = 256;
    dc.height = 128;
    this.dashCtx = dc.getContext('2d')!;
    this.dashTex = new THREE.CanvasTexture(dc);
    this.dashTex.colorSpace = THREE.SRGBColorSpace;
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: this.dashTex, color: new THREE.Color(1.6, 1.6, 1.6) }));
    dash.position.set(0, -0.52, -0.98);
    dash.rotation.x = -0.55;
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.12, 0.03), satin);
    bezel.position.set(0, -0.527, -0.995);
    bezel.rotation.x = -0.55;
    // handlebars (clip-ons) with grips and levers
    for (const sx of [-1, 1]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.34, 10), satin);
      bar.rotation.z = Math.PI / 2 + sx * 0.12;
      bar.rotation.y = sx * 0.22;
      bar.position.set(sx * 0.3, -0.62, -0.66);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.13, 12), rubber);
      grip.rotation.copy(bar.rotation);
      grip.position.set(sx * 0.46, -0.64, -0.62);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.008, 0.014), satin);
      lever.position.set(sx * 0.43, -0.61, -0.67);
      lever.rotation.y = sx * 0.3;
      // mirror on a stalk
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.16, 6), satin);
      stalk.position.set(sx * 0.32, -0.44, -1.0);
      stalk.rotation.z = sx * -0.9;
      const head = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), paint);
      head.scale.set(0.085, 0.045, 0.03);
      head.position.set(sx * 0.4, -0.39, -1.0);
      b.add(bar, grip, lever, stalk, head);
      const glass = new THREE.Mesh(new THREE.CircleGeometry(1, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color('#9fb8ff').multiplyScalar(1.1) }));
      glass.scale.set(0.076, 0.038, 1);
      glass.position.set(sx * 0.4, -0.39, -0.968);
      glass.userData.mirror = sx;
      b.add(glass);
      this.mirrorGlass.push(glass);
    }
    // headlight on the road ahead
    const hc = document.createElement('canvas');
    hc.width = hc.height = 128;
    const hg = hc.getContext('2d')!;
    const grd = hg.createRadialGradient(64, 90, 4, 64, 70, 64);
    grd.addColorStop(0, 'rgba(255,240,220,0.55)');
    grd.addColorStop(1, 'rgba(255,240,220,0)');
    hg.fillStyle = grd;
    hg.fillRect(0, 0, 128, 128);
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(6, 22).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    beam.position.set(0, -1.22, -14);
    b.add(tank, screen, bezel, dash, beam);
    this.scene.add(b);
    this.hideInMirror.push(b);
    if (!light) {
      this.mirrorRT = new THREE.WebGLRenderTarget(256, 128, { type: THREE.HalfFloatType });
      for (const g of this.mirrorGlass) {
        const m = g.material as THREE.MeshBasicMaterial;
        m.map = this.mirrorRT.texture;
        m.color.setRGB(1.3, 1.45, 2.0);
        // mirror image: flip horizontally
        m.map.wrapS = THREE.RepeatWrapping;
        m.map.repeat.x = -1;
        m.map.offset.x = 1;
      }
    }
    this.rearCam.rotation.y = Math.PI;
  }

  private mirrorGlass: THREE.Mesh[] = [];

  /** rear view for the mirrors, a few times a second */
  renderMirrors(renderer: THREE.WebGLRenderer): void {
    if (!this.mirrorRT || ++this.mirrorN % 3) return;
    this.rearCam.position.copy(this.camera.position);
    this.rearCam.position.y += 0.1;
    this.rearCam.rotation.set(-0.04, Math.PI, 0);
    const vis = this.hideInMirror.map((o) => o.visible);
    this.hideInMirror.forEach((o) => (o.visible = false));
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.mirrorRT);
    // the rear camera looks backwards: view-space x is mirrored, so flip the bend
    const bend = this.bendU.value;
    this.bendU.value = -bend;
    renderer.render(this.scene, this.rearCam);
    this.bendU.value = bend;
    renderer.setRenderTarget(prev);
    this.hideInMirror.forEach((o, i) => (o.visible = vis[i]));
  }

  private drawDash(speed: number): void {
    const g = this.dashCtx;
    g.fillStyle = '#05060a';
    g.fillRect(0, 0, 256, 128);
    // rev bar
    const rev = Math.min(1, speed / 45);
    for (let i = 0; i < 24; i++) {
      g.fillStyle = i / 24 < rev ? (i > 18 ? '#ff3d1f' : i > 13 ? '#ffb02e' : '#7cf2c8') : '#1a1c22';
      g.fillRect(14 + i * 9.5, 14, 7, 16 + i * 0.6);
    }
    g.fillStyle = '#f3efe9';
    g.font = '700 58px "Space Grotesk", system-ui, sans-serif';
    g.textAlign = 'right';
    g.fillText(String(Math.round(speed * 3.6)), 170, 104);
    g.font = '600 16px "Space Grotesk", system-ui, sans-serif';
    g.textAlign = 'left';
    g.fillStyle = '#8a8580';
    g.fillText('km/h', 178, 104);
    g.fillStyle = '#ff3d1f';
    g.font = '700 30px "Space Grotesk", system-ui, sans-serif';
    g.fillText(speed > 40 ? '6' : speed > 28 ? '5' : speed > 18 ? '4' : '3', 220, 70);
    this.dashTex.needsUpdate = true;
  }

  /** neon signs on the facades (called once fonts are ready so Arabic renders properly) */
  addSigns(): void {
    if (!TOWN) return;
    const words: [string, string][] = [
      ['MOTEL', '#ff5a2a'], ['MESA', '#f2c230'], ['VACANCY', '#ff3d6e'], ['OPEN', '#f2c230'], ['DINER', '#ff5fa2'],
      ['ICE', '#7cd8ff'], ['GAS 24H', '#7cf2c8'], ['PHARMACY', '#55ff88'], ['COFFEE', '#ff8a32'], ['NO VACANCY', '#ff3d1f'],
    ];
    words.forEach(([w, col], i) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 160;
      const g = c.getContext('2d')!;
      const ar = /[\u0600-\u06FF]/.test(w);
      g.font = `700 ${ar ? 96 : 84}px ${ar ? '"Alexandria"' : '"Space Grotesk"'}, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.shadowColor = col;
      g.shadowBlur = 24;
      g.strokeStyle = col;
      g.lineWidth = 6;
      g.strokeRect(14, 14, 484, 132);
      g.fillStyle = '#fff';
      g.fillText(w, 256, 84);
      g.fillStyle = col;
      g.globalAlpha = 0.6;
      g.fillText(w, 256, 84);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: new THREE.Color(2.2, 2.2, 2.2), side: THREE.DoubleSide, depthWrite: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.9), mat);
      m.position.set(-13.6, rand(5, 14), -(i / words.length) * LOOP - rand(0, 10));
      m.rotation.y = Math.PI / 2;
      this.scene.add(m);
      this.city(m);
      this.movers.push({ obj: m, speed: 1 });
    });
    this.patchBend();
  }

  /** green overhead highway signs on the desert road: destination, a second line, distance */
  addGantries(): void {
    if (!TOWN) return;
    const signs: [string, string, string][] = [
      ['SALT FLATS', 'EXIT 41', '↑ 12 mi'],
      ['MESA WORKSHOP', 'BAY 7 · CALICHE RD', '↗ 3 mi'],
      ['DRY LAKE', 'ROUTE 7 NORTH', '↑ 48 mi'],
      ['HIGH DESERT', 'NO SERVICES 90 MI', '↑ 90 mi'],
    ];
    const postM = new THREE.MeshStandardMaterial({ color: '#2a2d31', metalness: 0.8, roughness: 0.4 });
    signs.forEach(([ar, en, dist], i) => {
      const c = document.createElement('canvas');
      c.width = 1024;
      c.height = 384;
      const g = c.getContext('2d')!;
      g.fillStyle = '#0b5b34';
      g.fillRect(0, 0, 1024, 384);
      g.strokeStyle = '#e8efe9';
      g.lineWidth = 10;
      g.strokeRect(18, 18, 988, 348);
      g.fillStyle = '#f2f5f2';
      g.textAlign = 'center';
      g.font = '700 120px "Alexandria", sans-serif';
      g.fillText(ar, 420, 160);
      g.font = '600 86px "Space Grotesk", sans-serif';
      g.fillText(en, 420, 290);
      g.textAlign = 'right';
      g.font = '600 64px "Space Grotesk", sans-serif';
      g.fillText(dist, 980, 220);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const gantry = new THREE.Group();
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), new THREE.MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.35, roughness: 0.6 }));
      sign.position.set(i % 2 ? -3.4 : 3.4, 7.2, 0);
      sign.rotation.y = 0;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(16, 0.35, 0.35), postM);
      beam.position.y = 8.9;
      const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 9, 0.35), postM);
      p1.position.set(-7.8, 4.5, 0);
      const p2 = p1.clone();
      p2.position.x = 7.8;
      gantry.add(sign, beam, p1, p2);
      gantry.position.z = -40 - i * (LOOP / signs.length);
      this.scene.add(gantry);
      this.city(gantry);
      this.movers.push({ obj: gantry, speed: 1 });
    });
    this.patchBend();
  }

  setMood(tint: string, instant = false): void {
    this.mood = MOODS[tint] ?? MOODS.ember;
    this.moodFog.set(this.mood.fog);
    if (!instant) return;
    const fog = this.scene.fog as THREE.FogExp2;
    this.fogC.set(this.mood.fog);
    fog.color.copy(this.fogC);
    fog.density = this.mood.density;
    (this.sky.uniforms.uTint.value as THREE.Vector3).set(...this.mood.sky);
    this.dustAmt = this.mood.dust;
  }

  setSize(w: number, h: number): void {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.dustTMat) this.dustTMat.uniforms.uPx.value = (h * Math.min(window.devicePixelRatio || 1, 2) * 0.5) / Math.tan((52 * Math.PI) / 360);
  }

  /** city sinks, terrain rises, ground turns to sand; fully reversible */
  private updateDesert(d: number): void {
    const sink = sstep(0.35, 0.8, d) * 600;
    const hide = d > 0.99;
    for (const c of this.cityObjs) {
      c.obj.position.y = c.y0 - sink;
      c.obj.visible = !hide;
    }
    this.groundMat.color.lerpColors(this.groundCity, this.groundSand, sstep(0.1, 0.5, d)).multiplyScalar(1 - 0.7 * this.night);
    this.groundMesh.visible = !this.terrain; // the flat sand stands in until the real terrain is built

    const t = this.terrain;
    if (!t) return;
    t.visible = d > 0.01;
    if (!t.visible) return;
    this.dropU.value = (1 - sstep(0.05, 0.55, d)) * 130;
    const L = this.terrainL;
    if (d <= 0.01) this.desertRef = this.dist;
    // start where the real valley has big walls flanking the road (about 700 m into the tile), then drift
    const ph = ((((this.dist - this.desertRef) * TERRAIN_PARALLAX + 700 + L - 10) % (2 * L)) + 2 * L) % (2 * L);
    const pA = 10 - L + ph;
    const pB = 10 - L + ((ph + L) % (2 * L));
    this.terrainA!.position.z = pA;
    this.terrainB!.position.z = pB - L;
  }

  /** advance the world. speed in m/s, mx/my = pointer -1..1 for head look */
  update(dt: number, speed: number, mx: number, my: number, lean: number): void {
    this.time += dt;
    this.sky.uniforms.uTime.value = this.time;
    const step = speed * dt;
    this.dist += step;
    this.roadTex.offset.y = -(this.dist / 20) % 1;
    // road curvature from noise over distance travelled, with a dead zone so some stretches run straight
    const bn = this.vnoise(this.dist / BEND_WAVELEN);
    const bv = Math.sign(bn) * Math.max(0, Math.abs(bn) - 0.25) / 0.75;
    const bend = BEND_MAX * bv;
    this.bendU.value = bend;
    this.riseU.value = RISE_MAX * this.vnoise(this.dist / RISE_WAVELEN + 91.7);
    // lean into the curve, critically damped
    const sdt = Math.min(dt, 0.05);
    const target = clamp(-bend * Math.min(speed / 40, 1) * LEAN_K, -LEAN_MAX, LEAN_MAX);
    const om = 2 / LEAN_SMOOTH;
    const ox = om * sdt;
    const ex = 1 / (1 + ox + 0.48 * ox * ox + 0.235 * ox * ox * ox);
    const ch = this.roll - target;
    const tmpv = (this.rollVel + om * ch) * sdt;
    this.rollVel = (this.rollVel - om * tmpv) * ex;
    this.roll = target + (ch + tmpv) * ex;
    const yawBend = clamp(bend * YAW_K, -YAW_MAX, YAW_MAX);
    const tmp = new THREE.Matrix4();
    const off = new THREE.Matrix4();
    for (const it of this.instanced) {
      for (let i = 0; i < it.z.length; i++) {
        it.z[i] += step * it.speed;
        if (it.z[i] > 12) it.z[i] -= LOOP;
        off.makeTranslation(0, 0, it.z[i]);
        tmp.multiplyMatrices(off, it.mats[i]);
        it.mesh.setMatrixAt(i, tmp);
      }
      it.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const m of this.movers) {
      m.obj.position.z += step * m.speed;
      if (m.obj.position.z > 15) m.obj.position.z -= LOOP;
    }
    // weather follows the lens, then slides to desert haze with `desert`
    const d = clamp(this.desert, 0, 1);
    const k = 1 - Math.exp(-2.5 * dt);
    const fog = this.scene.fog as THREE.FogExp2;
    const nt = clamp(this.night, 0, 1);
    this.nightU.value = nt;
    this.hemi.intensity = 0.7 * (1 - nt) + 0.22 * nt;
    this.hemi.color.set('#ff7a50').lerp(this.nightCol, nt);
    this.hemi.groundColor.set('#120818').lerp(this.nightGround, nt);
    this.sunL.intensity = 1.2 * (1 - nt);
    this.moonL.intensity = 1.1 * nt;
    this.fillL.intensity = 0.9 - 0.35 * nt;
    this.scene.environmentIntensity = 1 - 0.82 * nt;
    this.tgtFog.copy(this.moodFog).lerp(this.desertFog, d).lerp(this.nightFog, nt * 0.88);
    this.fogC.lerp(this.tgtFog, d > 0 ? Math.max(k, 0.5) : k);
    fog.color.copy(this.fogC);
    const tgtDen = (this.mood.density + (DESERT_DENSITY - this.mood.density) * d) * (1 + 0.5 * nt);
    fog.density += (tgtDen - fog.density) * (d > 0 ? Math.max(k, 0.5) : k);
    const st = this.sky.uniforms.uTint.value as THREE.Vector3;
    this.tgtSky.set(this.mood.sky[0], this.mood.sky[1], this.mood.sky[2]).lerp(DESERT_SKY, d);
    st.lerp(this.tgtSky, k);
    this.dustAmt += (Math.max(this.mood.dust, 0.6 * d) - this.dustAmt) * k;
    this.dustMat.opacity = this.dustAmt * 0.75;
    this.desertU.value = d;
    this.updateDesert(d);
    this.dust.visible = this.dustAmt > 0.01;
    if (this.dust.visible) {
      const P = this.dust.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < P.count; i++) {
        let z = P.getZ(i) + step * 1.1;
        let x = P.getX(i) - dt * 4;
        if (z > 5) z -= 85;
        if (x < -30) x += 60;
        P.setXYZ(i, x, P.getY(i) + Math.sin(this.time * 2 + i) * dt * 0.3, z);
      }
      P.needsUpdate = true;
    }

    if (this.sea) {
      this.sea.uniforms.uTime.value = this.time;
      (this.sea.uniforms.uTint.value as THREE.Vector3).copy(st);
    }
    if (BIKE) {
      this.bike.position.set(this.camera.position.x, 1.25 + Math.sin(this.time * 31) * 0.003 * Math.min(speed / 40, 1), 0);
      this.bike.rotation.set(0, 0, lean * 2.2 + this.roll);
      this.dashT -= dt;
      if (this.dashT <= 0) {
        this.dashT = 0.12;
        this.drawDash(speed);
      }
    }
    void yawBend;
    this.updateRV(dt, speed, mx, my, bv);
  }
}
