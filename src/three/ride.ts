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
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshStandardMaterial({ color: '#07060a', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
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
    const nearCount = light ? 70 : 120;
    const near = new THREE.InstancedMesh(boxG, winMat, nearCount);
    const nz = new Float32Array(nearCount);
    const mats: THREE.Matrix4[] = [];
    for (let i = 0; i < nearCount; i++) {
      const left = i % 2 === 0;
      const w = rand(8, 18);
      const d = rand(8, 20);
      const h = Math.random() < 0.15 ? rand(45, 90) : rand(10, 34);
      const x = (left ? -1 : 1) * (14 + w / 2 + rand(0, 10));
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
      const a = rand(-0.9, 0.9);
      const r = rand(260, 420);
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
      const left = i % 2 === 0;
      m.position.set(left ? -13.6 : 13.6, rand(5, 14), -(i / words.length) * LOOP - rand(0, 10));
      m.rotation.y = left ? Math.PI / 2 : -Math.PI / 2;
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

    // head look + subtle road vibration
    const cam = this.camera;
    const vib = Math.min(speed / 40, 1);
    const rush = Math.max(0, (speed - 60) / 50);
    cam.position.y = 1.25 + Math.sin(this.time * 31) * 0.004 * vib;
    cam.rotation.set(my * 0.12 + Math.sin(this.time * 23) * 0.0015 * vib, -mx * 0.22, lean, 'YXZ');
    cam.fov = 58 + vib * 10 + rush * 14;
    cam.updateProjectionMatrix();
  }
}
