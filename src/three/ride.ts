// "Scroll to ride": a procedural dusk city seen from the road, endlessly streaming towards the camera.
// Buildings with lit windows (instanced + shader), street lights, tail lights, oncoming headlights, skyline.
import * as THREE from 'three';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const LOOP = 240; // length of the treadmill in metres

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
  private sea!: THREE.ShaderMaterial;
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

  constructor(light: boolean) {
    const s = this.scene;
    s.fog = new THREE.FogExp2('#1a0a1e', 0.0105);
    this.camera.position.set(0.9, 1.25, 0);

    // sky dome with sun
    this.sky = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 vP; uniform float uTime; uniform vec3 uTint;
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
          // stars
          vec3 q = floor(vP*300.0);
          float st = fract(sin(dot(q, vec3(12.9898,78.233,37.719)))*43758.5453);
          c += vec3(step(0.9985, st)) * smoothstep(0.35,0.6,y) * (0.6+0.4*sin(uTime*3.0+st*50.0));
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
    this.dustMat = new THREE.PointsMaterial({ color: '#ffd9a8', size: 0.12, transparent: true, opacity: 0, depthWrite: false, fog: true });
    this.dust = new THREE.Points(dg, this.dustMat);
    s.add(this.dust);

    // ground + road
    // land stops at the sea wall (x = 12.8); the sea takes the rest
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 2000), new THREE.MeshStandardMaterial({ color: '#07060a', roughness: 1 }));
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
    const road = new THREE.Mesh(new THREE.PlaneGeometry(14, 1200), new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.42, metalness: 0.35 }));
    road.rotation.x = -Math.PI / 2;
    road.position.z = -500;
    s.add(road);

    s.add(new THREE.HemisphereLight('#ff7a50', '#120818', 0.7));
    const sun = new THREE.DirectionalLight('#ff8a5a', 1.2);
    sun.position.set(30, 20, -100);
    s.add(sun);

    // buildings: instanced boxes with procedural windows
    const winMat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: `varying vec3 vW; varying vec3 vN; varying float vSeed;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.);
          vW = (instanceMatrix * vec4(position,1.)).xyz;
          vN = normalize(mat3(instanceMatrix) * normal);
          vSeed = fract(sin(instanceMatrix[3].x*12.3 + instanceMatrix[3].z*7.1)*437.5);
          vec4 mvPosition = viewMatrix * wp;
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
      }
    }
    s.add(far);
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

    // the sea: dark water with glints, the sun's path and the skyline's lights mirrored in it
    this.sea = new THREE.ShaderMaterial({
      fog: false,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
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
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), this.sea);
    // the road runs on a causeway above the bay
    sea.position.set(700, -8, -500);
    s.add(sea);
    // sea wall + railing streaming past
    const wallM = new THREE.MeshStandardMaterial({ color: '#3a3438', roughness: 0.8 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 8.6, LOOP * 2), wallM);
    wall.position.set(7.6, -4.05, -LOOP / 2);
    s.add(wall);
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
    this.instanced.push({ mesh: rails, z: rz, speed: 1, mats: rMats });
    const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, LOOP * 2, 6).rotateX(Math.PI / 2), rails.material as THREE.Material);
    topRail.position.set(7.6, 0.97, -LOOP / 2);
    s.add(topRail);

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
      this.movers.push({ obj: car, speed: oncoming ? 2.2 : 0.35 });
    }
    this.buildBike(light);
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
    renderer.render(this.scene, this.rearCam);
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
    const words: [string, string][] = [
      ['عين', '#ff3d1f'], ['AYN', '#ff3d1f'], ['عمّان', '#3aa8ff'], ['OPEN', '#ffb02e'], ['قهوة', '#ff5fa2'],
      ['شاورما', '#ffb02e'], ['HOTEL', '#7cf2c8'], ['صيدلية', '#55ff88'], ['كنافة', '#ff5fa2'], ['RAINBOW ST', '#3aa8ff'],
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
      this.movers.push({ obj: m, speed: 1 });
    });
  }

  /** green overhead highway signs, Arabic over English like Jordan's roads */
  addGantries(): void {
    const signs: [string, string, string][] = [
      ['عمّان', 'AMMAN', '↑ 12 km'],
      ['البحر الميت', 'DEAD SEA', '↗ 48 km'],
      ['العقبة', 'AQABA', '↑ 330 km'],
      ['وادي رم', 'WADI RUM', '↑ 290 km'],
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
      this.movers.push({ obj: gantry, speed: 1 });
    });
  }

  setMood(tint: string, instant = false): void {
    this.mood = MOODS[tint] ?? MOODS.ember;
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
  }

  /** advance the world. speed in m/s, mx/my = pointer -1..1 for head look */
  update(dt: number, speed: number, mx: number, my: number, lean: number): void {
    this.time += dt;
    this.sky.uniforms.uTime.value = this.time;
    const step = speed * dt;
    this.dist += step;
    this.roadTex.offset.y = -(this.dist / 20) % 1;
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
    // weather follows the lens
    const k = 1 - Math.exp(-2.5 * dt);
    const fog = this.scene.fog as THREE.FogExp2;
    this.fogC.lerp(new THREE.Color(this.mood.fog), k);
    fog.color.copy(this.fogC);
    fog.density += (this.mood.density - fog.density) * k;
    const st = this.sky.uniforms.uTint.value as THREE.Vector3;
    st.lerp(new THREE.Vector3(...this.mood.sky), k);
    this.dustAmt += (this.mood.dust - this.dustAmt) * k;
    this.dustMat.opacity = this.dustAmt * 0.75;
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

    this.sea.uniforms.uTime.value = this.time;
    (this.sea.uniforms.uTint.value as THREE.Vector3).copy(st);
    this.bike.position.set(this.camera.position.x, 1.25 + Math.sin(this.time * 31) * 0.003 * Math.min(speed / 40, 1), 0);
    this.bike.rotation.set(0, 0, lean * 2.2);
    this.dashT -= dt;
    if (this.dashT <= 0) {
      this.dashT = 0.12;
      this.drawDash(speed);
    }

    // head look + subtle road vibration
    const cam = this.camera;
    const vib = Math.min(speed / 40, 1);
    const rush = Math.max(0, (speed - 60) / 50);
    cam.position.y = 1.25 + Math.sin(this.time * 31) * 0.004 * vib;
    // a slight look out across the bay
    cam.rotation.set(my * 0.12 + Math.sin(this.time * 23) * 0.0015 * vib, -mx * 0.22 - 0.16, lean, 'YXZ');
    cam.fov = 58 + vib * 10 + rush * 14;
    cam.updateProjectionMatrix();
  }
}
