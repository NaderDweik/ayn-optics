// A hand-built studio light environment: dusk gradient dome + softbox strips + a red "sun".
// Baked once into a PMREM so lenses and metal get rich reflections at no runtime cost.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(10, 64, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {},
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 vP;
        void main(){
          float y = vP.y;
          vec3 top = vec3(0.02,0.02,0.05);
          vec3 mid = vec3(0.35,0.05,0.12);
          vec3 hor = vec3(1.6,0.45,0.15);
          vec3 low = vec3(0.03,0.02,0.03);
          vec3 c = y > 0.0 ? mix(hor, mix(mid, top, smoothstep(0.15,0.8,y)), smoothstep(0.0,0.25,y)) : mix(hor*0.6, low, smoothstep(0.0,0.2,-y));
          gl_FragColor = vec4(c,1.);
        }`,
    }),
  );
  scene.add(dome);
  const box = (w: number, h: number, color: THREE.ColorRepresentation, intensity: number, pos: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  box(6, 1.2, '#ffffff', 5, [0, 6, 2]); // top strip
  box(1, 5, '#ffffff', 3.5, [-6, 1, 3]); // left strip
  box(1, 5, '#9fd0ff', 2.5, [6, 1, -2]); // cool rim
  box(3, 3, '#ff3b1f', 4, [3, 0.6, -7]); // red sun
  box(8, 0.5, '#ffd2a0', 2, [0, -1, 7]); // floor bounce
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(scene, 0.02).texture;
  pmrem.dispose();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return tex;
}

/**
 * A real photo studio (Poly Haven "studio_small_08", CC0) for reflections: real softboxes on metal and lenses read as
 * product photography. The floor is darkened (a bright cyclorama would turn lenses milky in this dark scene) and the
 * brand's red sun is kept in. Loads after first paint; until then the hand-built studio stands in.
 */
export function photoStudio(renderer: THREE.WebGLRenderer, url: string): Promise<THREE.Texture> {
  return new HDRLoader().loadAsync(url).then((hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const scene = new THREE.Scene();
    scene.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(10, 64, 32),
        new THREE.ShaderMaterial({
          side: THREE.BackSide,
          uniforms: { map: { value: hdr } },
          vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: `uniform sampler2D map; varying vec3 vP;
            void main(){
              vec2 uv = vec2(atan(vP.z, vP.x) / 6.2831853 + 0.5, asin(clamp(vP.y, -1.0, 1.0)) / 3.1415927 + 0.5);
              vec3 c = texture2D(map, uv).rgb;
              c = min(c, vec3(4.0)) * mix(0.12, 1.0, smoothstep(-0.7, 0.35, vP.y));
              gl_FragColor = vec4(c * 0.9, 1.0);
            }`,
        }),
      ),
    );
    const sun = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3b1f').multiplyScalar(3), side: THREE.DoubleSide }));
    sun.position.set(3, 0.6, -7);
    sun.lookAt(0, 0, 0);
    scene.add(sun);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(scene, 0.01).texture;
    pmrem.dispose();
    hdr.dispose();
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    return tex;
  });
}
