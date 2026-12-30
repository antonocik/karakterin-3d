import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { disposeObject } from "./lib/meshes.js";

export const LIGHTING = {
  studio: {
    label: "Studio",
    orb: "linear-gradient(135deg, #ffffff, #a9c4ff)",
    key: 0xffffff,
    keyIntensity: 2.9,
    fill: 0xa9c4ff,
    fillIntensity: 0.75,
    rim: 0xffd8f2,
    rimIntensity: 1.35,
    env: 0.55,
    exposure: 1.05,
    backdrop: "#0b0e16",
  },
  sunset: {
    label: "Senja",
    orb: "linear-gradient(135deg, #ffc27a, #ff5c8a)",
    key: 0xffb072,
    keyIntensity: 3.3,
    fill: 0x6f5cff,
    fillIntensity: 0.95,
    rim: 0xff5c8a,
    rimIntensity: 1.6,
    env: 0.4,
    exposure: 1.12,
    backdrop: "#180d1a",
  },
  neon: {
    label: "Neon",
    orb: "linear-gradient(135deg, #a6f7ff, #ff5cf0)",
    key: 0xa6f7ff,
    keyIntensity: 2.7,
    fill: 0x7b5cff,
    fillIntensity: 1.45,
    rim: 0xff5cf0,
    rimIntensity: 1.9,
    env: 0.5,
    exposure: 1.1,
    backdrop: "#081521",
  },
  mono: {
    label: "Mono",
    orb: "linear-gradient(135deg, #ffffff, #9aa0ab)",
    key: 0xffffff,
    keyIntensity: 3.2,
    fill: 0xcfd6e6,
    fillIntensity: 0.6,
    rim: 0xffffff,
    rimIntensity: 0.85,
    env: 0.3,
    exposure: 1.0,
    backdrop: "#141519",
  },
};

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 120);
    this.camera.position.set(0, 0.5, 5);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 1.1;
    this.controls.maxDistance = 14;
    this.controls.autoRotateSpeed = 1.5;
    this.controls.target.set(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.55;

    this.key = new THREE.DirectionalLight(0xffffff, 2.9);
    this.key.position.set(2.6, 4.2, 3.4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.near = 0.5;
    this.key.shadow.camera.far = 22;
    this.key.shadow.camera.left = -4;
    this.key.shadow.camera.right = 4;
    this.key.shadow.camera.top = 4;
    this.key.shadow.camera.bottom = -4;
    this.key.shadow.bias = -0.0009;
    this.key.shadow.radius = 5;
    this.scene.add(this.key);

    this.fill = new THREE.DirectionalLight(0xa9c4ff, 0.75);
    this.fill.position.set(-4.2, 2.2, 2.6);
    this.scene.add(this.fill);

    this.rim = new THREE.DirectionalLight(0xffd8f2, 1.35);
    this.rim.position.set(-1.2, 3, -4.2);
    this.scene.add(this.rim);

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.ShadowMaterial({ opacity: 0.26, color: 0x000000 })
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -1.2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.autoRotate = false;
    this.wireframe = false;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement || canvas);
    window.addEventListener("resize", () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  resize() {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  tick() {
    const dt = this.clock.getDelta();
    this.elapsed += dt;
    if (this.root.userData && typeof this.root.userData.animate === "function") {
      this.root.userData.animate(this.elapsed);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setObject(object) {
    for (const child of [...this.root.children]) {
      this.root.remove(child);
      disposeObject(child);
    }
    this.root.clear();
    if (!object) {
      this.current = null;
      return;
    }
    this.current = object;
    this.root.add(object);
    this.fit();
    this.applyWireframe();
  }

  fit() {
    if (!this.current) return;
    const box = new THREE.Box3().setFromObject(this.current);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = (this.camera.fov * Math.PI) / 180;
    const distance = (maxDim / (2 * Math.tan(fov / 2))) * 1.55;

    const dir = new THREE.Vector3(0.12, 0.22, 1).normalize();
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.near = Math.max(0.02, distance / 60);
    this.camera.far = distance * 12;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.minDistance = distance * 0.35;
    this.controls.maxDistance = distance * 3.2;
    this.controls.update();

    this.ground.position.y = box.min.y - 0.03;
    this.key.target.position.copy(center);
    this.key.target.updateMatrixWorld();
    this.scene.add(this.key.target);
  }

  setAutoRotate(value) {
    this.autoRotate = value;
    this.controls.autoRotate = value;
  }

  setWireframe(value) {
    this.wireframe = value;
    this.applyWireframe();
  }

  applyWireframe() {
    if (!this.current) return;
    this.current.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        m.wireframe = this.wireframe;
        m.needsUpdate = true;
      }
    });
  }

  setLighting(name) {
    const preset = LIGHTING[name] || LIGHTING.studio;
    this.key.color.setHex(preset.key);
    this.key.intensity = preset.keyIntensity;
    this.fill.color.setHex(preset.fill);
    this.fill.intensity = preset.fillIntensity;
    this.rim.color.setHex(preset.rim);
    this.rim.intensity = preset.rimIntensity;
    this.scene.environmentIntensity = preset.env;
    this.renderer.toneMappingExposure = preset.exposure;
    this.backdrop = preset.backdrop;
  }

  screenshot() {
    const previous = new THREE.Color();
    this.renderer.getClearColor(previous);
    const alpha = this.renderer.getClearAlpha();
    this.renderer.setClearColor(this.backdrop || "#0b0e16", 1);
    this.renderer.render(this.scene, this.camera);
    const url = this.canvas.toDataURL("image/png");
    this.renderer.setClearColor(previous, alpha);
    this.renderer.render(this.scene, this.camera);
    return url;
  }

  exportGLB() {
    return new Promise((resolve, reject) => {
      if (!this.current) {
        reject(new Error("Belum ada model untuk diekspor"));
        return;
      }
      const exporter = new GLTFExporter();
      exporter.parse(
        this.current,
        (result) => resolve(result),
        (error) => reject(error),
        { binary: true, onlyVisible: true }
      );
    });
  }
}
