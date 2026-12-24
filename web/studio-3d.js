// A 3D model on screen: drag to turn it, wheel to come closer. Loaded only when a model is opened.
import * as THREE from '/vendor/three/build/three.module.js';
import { GLTFLoader } from '/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from '/vendor/three/examples/jsm/controls/OrbitControls.js';

export function mount3d(el, url, onState = () => {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.replaceChildren(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3630, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, 0.8);
  back.position.set(-4, 2, -3);
  scene.add(back);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener('start', () => (controls.autoRotate = false)); // it stops turning by itself once you take hold
  let dead = false;
  let raf = 0;

  const size = () => {
    const w = el.clientWidth || 10;
    const h = el.clientHeight || 10;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(size);
  ro.observe(el);
  size();

  onState('loading the model…');
  new GLTFLoader().load(
    url,
    (gltf) => {
      if (dead) return;
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const centre = box.getCenter(new THREE.Vector3());
      const span = box.getSize(new THREE.Vector3());
      const r = Math.max(span.x, span.y, span.z) || 1;
      gltf.scene.position.sub(centre);
      scene.add(gltf.scene);
      camera.position.set(r * 0.9, r * 0.45, r * 1.5);
      camera.near = r / 100;
      camera.far = r * 100;
      camera.updateProjectionMatrix();
      controls.target.set(0, 0, 0);
      controls.minDistance = r * 0.4;
      controls.maxDistance = r * 6;
      let tris = 0;
      gltf.scene.traverse((o) => {
        if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      });
      onState(`${Math.round(tris).toLocaleString()} triangles · drag to turn, wheel to come closer`);
    },
    undefined,
    () => !dead && onState('this model could not be shown here. the file is still there to save.', true),
  );

  const frame = () => {
    if (dead) return;
    controls.update();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  frame();

  return () => {
    dead = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    controls.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      for (const m of [].concat(o.material || [])) {
        for (const v of Object.values(m)) v?.isTexture && v.dispose();
        m.dispose?.();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  };
}
