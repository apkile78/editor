import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

export type LocalReferenceResolver = (uri: string, basePath: string) => Promise<string | undefined>;

function toArrayBuffer(content: Blob | string): Promise<ArrayBuffer> {
  return typeof content === 'string' ? new Blob([content]).arrayBuffer() : content.arrayBuffer();
}

function parseGlbJson(buffer: ArrayBuffer): Record<string, unknown> | undefined {
  if (buffer.byteLength < 20) return undefined;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) return undefined;
  const jsonLength = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || jsonLength > buffer.byteLength - 20) return undefined;
  try {
    const json = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)).trim();
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function collectGltfUris(document: Record<string, unknown> | undefined): string[] {
  if (!document) return [];
  const values: string[] = [];
  for (const section of ['buffers', 'images']) {
    const entries = document[section];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (entry && typeof entry === 'object' && 'uri' in entry && typeof entry.uri === 'string') {
        values.push(entry.uri);
      }
    }
  }
  return [...new Set(values)].filter((uri) => !/^(data:|blob:)/i.test(uri));
}

function disposeObject(object: THREE.Object3D): void {
  object.traverse((child: THREE.Object3D) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}

/** A small, isolated Three.js viewer used by the Asset Studio preview pane. */
export class AssetModelPreview {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.01, 10000);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly orbit: OrbitControls;
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private model?: THREE.Object3D;
  private disposed = false;
  private readonly sidecarUrls = new Set<string>();

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#151b25', 1);
    this.renderer.domElement.className = 'asset-model-canvas';
    this.host.replaceChildren(this.renderer.domElement);

    this.scene.background = new THREE.Color('#151b25');
    this.scene.add(new THREE.HemisphereLight(0xe0eaff, 0x354054, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 7, 5);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9bb9f4, 0.8);
    fill.position.set(-5, 2, -4);
    this.scene.add(fill);
    const grid = new THREE.GridHelper(10, 10, 0x485974, 0x2b3546);
    this.scene.add(grid);
    this.camera.position.set(4, 3, 5);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.target.set(0, 0.7, 0);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.resize();
    this.animate();
  }

  async load(path: string, content: Blob | string, resolveReference: LocalReferenceResolver): Promise<void> {
    const ext = path.split('.').at(-1)?.toLowerCase() ?? '';
    let object: THREE.Object3D;
    if (['glb', 'gltf'].includes(ext)) {
      const buffer = await toArrayBuffer(content);
      const document = ext === 'gltf'
        ? JSON.parse(typeof content === 'string' ? content : await content.text()) as Record<string, unknown>
        : parseGlbJson(buffer);
      const encodedPath = path.split('/').map((part) => encodeURIComponent(part)).join('/');
      const basePath = new URL('.', `https://editor.invalid/${encodedPath}`).href;
      const resourceMap = new Map<string, string>();
      for (const uri of collectGltfUris(document)) {
        const resolved = await resolveReference(uri, basePath);
        if (!resolved) continue;
        const absolute = new URL(uri, basePath).href;
        resourceMap.set(absolute, resolved);
        resourceMap.set(uri, resolved);
        if (resolved.startsWith('blob:')) this.sidecarUrls.add(resolved);
      }
      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url: string) => {
        if (/^(data:|blob:)/i.test(url)) return url;
        const localUrl = resourceMap.get(url);
        if (localUrl) return localUrl;
        throw new Error(`A model resource is missing from the project or is not local: ${url}`);
      });
      const loader = new GLTFLoader(manager);
      const gltf = await loader.parseAsync(ext === 'gltf' ? JSON.stringify(document) : buffer, basePath);
      object = gltf.scene ?? gltf.scenes[0];
      if (!object) throw new Error('The model does not contain a visible scene.');
    } else if (ext === 'obj') {
      const text = typeof content === 'string' ? content : await content.text();
      object = new OBJLoader().parse(text);
    } else if (ext === 'stl') {
      object = new THREE.Mesh(
        new STLLoader().parse(await toArrayBuffer(content)),
        new THREE.MeshStandardMaterial({ color: '#b6c7e7', metalness: 0.18, roughness: 0.52, side: THREE.DoubleSide }),
      );
    } else {
      throw new Error(`Preview for .${ext || 'unknown'} models is not available yet. GLB, glTF, OBJ, and STL are supported.`);
    }

    if (this.disposed) {
      disposeObject(object);
      return;
    }
    if (this.model) {
      this.scene.remove(this.model);
      disposeObject(this.model);
    }
    this.model = object;
    this.scene.add(object);
    const bounds = new THREE.Box3().setFromObject(object);
    if (!bounds.isEmpty()) {
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const maxDimension = Math.max(size.x, size.y, size.z, 0.001);
      const scale = 3.2 / maxDimension;
      object.scale.multiplyScalar(scale);
      object.position.sub(center.multiplyScalar(scale));
      const fitted = new THREE.Box3().setFromObject(object);
      this.orbit.target.copy(fitted.getCenter(new THREE.Vector3()));
      const fittedSize = fitted.getSize(new THREE.Vector3());
      const distance = Math.max(fittedSize.x, fittedSize.y, fittedSize.z) * 2.5;
      this.camera.position.set(distance, distance * 0.75, distance);
      this.camera.near = Math.max(0.001, distance / 1000);
      this.camera.far = Math.max(1000, distance * 100);
      this.camera.updateProjectionMatrix();
      this.orbit.update();
    }
    this.resize();
  }

  private resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.animate);
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.orbit.dispose();
    if (this.model) disposeObject(this.model);
    this.model = undefined;
    this.sidecarUrls.forEach((url) => URL.revokeObjectURL(url));
    this.sidecarUrls.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
