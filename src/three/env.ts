// A hand-built studio light environment: dusk gradient dome + softbox strips + a red "sun".
// Baked once into a PMREM so lenses and metal get rich reflections at no runtime cost.
import * as THREE from 'three';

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
