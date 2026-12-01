import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { SceneDocument, SceneObjectRecord } from '../core/types';
import { createEditableCube, extrudeMeshFace, moveMeshVertex, toBufferGeometry, validateEditableMesh, type EditableMeshData } from './mesh-model';
import { createDefaultMaterialGraph, evaluateMaterialGraph, updatePbrNode, validateMaterialGraph, type MaterialGraph, type PbrMaterialValues } from './material-graph';
import { createDefaultAnimation, sampleTrack, upsertBoneKeyframe, upsertTransformKeyframe, validateAnimationDocument, type AnimatedProperty, type AnimationDocument, type KeyframeInterpolation } from './animation';
import { createDefaultRig, validateRigDefinition, type RigDefinition } from './rigging';

export interface SelectionInfo {
  id: string;
  name: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

export class ThreeWorkshop {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly orbit: OrbitControls;
  private readonly transform: TransformControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly grid: THREE.GridHelper;
  private readonly axes: THREE.AxesHelper;
  private gridVisible = true;
  private axesVisible = true;
  private wireframeEnabled = false;
  private readonly pointer = new THREE.Vector2();
  private readonly objects = new Map<string, THREE.Mesh>();
  private readonly rigHelpers = new Map<string, THREE.SkeletonHelper>();
  private selectedBoneId = 'root';
  private resizeObserver?: ResizeObserver;
  private frame = 0;
  private running = false;
  private selected?: THREE.Mesh;
  private animation: AnimationDocument = createDefaultAnimation();
  private currentFrame = 0;
  private playback = false;
  private lastPlaybackTime = 0;
  private keyframeInterpolation: KeyframeInterpolation = 'smooth';

  constructor(
    private readonly host: HTMLElement,
    private readonly onChange: (document: SceneDocument) => void,
    private readonly onSelection: (selection?: SelectionInfo) => void,
    private readonly onContextMenu: (selection: SelectionInfo | undefined, point: { x: number; y: number }) => void,
    private readonly onAnimationUpdate?: (state: ReturnType<ThreeWorkshop['animationState']>) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'three-canvas';
    this.host.replaceChildren(this.renderer.domElement);

    this.scene.background = new THREE.Color('#171d28');
    this.camera.position.set(6, 5, 8);
    this.camera.lookAt(0, 0, 0);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.target.set(0, 0.5, 0);

    this.scene.add(new THREE.HemisphereLight(0xd9e7ff, 0x394052, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(5, 8, 5);
    keyLight.castShadow = true;
    this.scene.add(keyLight);

    this.grid = new THREE.GridHelper(20, 20, 0x50617d, 0x303b4e);
    this.scene.add(this.grid);
    this.axes = new THREE.AxesHelper(1.5);
    this.scene.add(this.axes);

    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.transform.addEventListener('dragging-changed', (event) => {
      if (typeof event.value !== 'boolean') {
        throw new TypeError('TransformControls emitted an invalid dragging state.');
      }
      this.orbit.enabled = !event.value;
    });
    this.transform.addEventListener('objectChange', () => this.emitChange());
    this.scene.add(this.transform.getHelper());

    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenu);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.resize();
    this.setActive(true);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.transform.axis) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.objects.values()], false);
    this.select(hits[0]?.object instanceof THREE.Mesh ? hits[0].object : undefined);
  };

  private handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (!this.transform.axis) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects([...this.objects.values()], false);
      if (hits[0]?.object instanceof THREE.Mesh) this.select(hits[0].object);
      else this.select(undefined);
    }
    this.onContextMenu(this.selectionInfo(), { x: event.clientX, y: event.clientY });
  };

  private selectionInfo(): SelectionInfo | undefined {
    if (!this.selected) return undefined;
    return {
      id: String(this.selected.userData.editorId), name: this.selected.name,
      position: [this.selected.position.x, this.selected.position.y, this.selected.position.z],
      rotation: [this.selected.rotation.x, this.selected.rotation.y, this.selected.rotation.z],
      scale: [this.selected.scale.x, this.selected.scale.y, this.selected.scale.z],
    };
  }

  private animate = (): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.animate);
    this.orbit.update();
    if (this.playback) {
      const elapsed = Math.max(0, Math.min(0.1, (performance.now() - this.lastPlaybackTime) / 1000));
      this.lastPlaybackTime = performance.now();
      const clip = this.activeClip();
      this.currentFrame = (this.currentFrame + elapsed * this.animation.fps) % (clip.duration + 1);
      this.applyAnimationFrame();
    }
    this.renderer.render(this.scene, this.camera);
    this.onAnimationUpdate?.(this.animationState());
  };

  setActive(active: boolean): void {
    if (!active) this.setPlayback(false);
    if (active === this.running) return;
    this.running = active;
    if (active) { this.resize(); this.animate(); }
    else cancelAnimationFrame(this.frame);
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private makeEditableGeometry(data: EditableMeshData): THREE.BufferGeometry {
    const result = toBufferGeometry(data);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(result.positions, 3));
    geometry.setIndex(result.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private createMaterial(graph?: MaterialGraph, fallbackColor = '#7f9ed1', fallbackRoughness = 0.62, fallbackMetalness = 0.05): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color: fallbackColor, roughness: fallbackRoughness, metalness: fallbackMetalness });
    if (graph && validateMaterialGraph(graph).length === 0) this.applyMaterialGraph(material, graph);
    return material;
  }

  private applyMaterialGraph(material: THREE.MeshStandardMaterial, graph: MaterialGraph): void {
    const values = evaluateMaterialGraph(graph);
    material.color.set(values.color);
    material.roughness = values.roughness;
    material.metalness = values.metalness;
    material.needsUpdate = true;
  }

  getSelectedMaterial(): PbrMaterialValues | undefined {
    if (!this.selected) return undefined;
    const graph = this.selected.userData.materialGraph as MaterialGraph | undefined;
    return graph && validateMaterialGraph(graph).length === 0 ? evaluateMaterialGraph(graph) : { color: `#${(this.selected.material as THREE.MeshStandardMaterial).color.getHexString()}`, roughness: (this.selected.material as THREE.MeshStandardMaterial).roughness, metalness: (this.selected.material as THREE.MeshStandardMaterial).metalness };
  }

  updateSelectedMaterial(values: Partial<PbrMaterialValues>): void {
    if (!this.selected) throw new Error('Select an object before editing its material.');
    const material = this.selected.material as THREE.MeshStandardMaterial;
    const current = this.selected.userData.materialGraph as MaterialGraph | undefined;
    const graph = current ? updatePbrNode(current, values) : updatePbrNode(createDefaultMaterialGraph({ color: `#${material.color.getHexString()}`, roughness: material.roughness, metalness: material.metalness }), values);
    const validation = validateMaterialGraph(graph);
    if (validation.length) throw new Error(validation.join(' '));
    this.applyMaterialGraph(material, graph);
    this.selected.userData.materialGraph = graph;
    this.emitChange();
  }

  addEditableCube(): void {
    const data = createEditableCube();
    const id = crypto.randomUUID();
    const mesh = new THREE.Mesh(this.makeEditableGeometry(data), this.createMaterial());
    this.applyWireframe(mesh);
    mesh.name = 'Editable Cube';
    mesh.userData.editorId = id;
    mesh.userData.editorType = 'mesh';
    mesh.userData.meshData = data;
    mesh.position.set(this.objects.size % 3, 0.7, Math.floor(this.objects.size / 3));
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.scene.add(mesh); this.objects.set(id, mesh); this.select(mesh); this.emitChange();
  }

  moveSelectedVertex(index: number, position: [number, number, number]): void {
    if (!this.selected || this.selected.userData.editorType !== 'mesh') throw new Error('Select an editable mesh first.');
    if (this.selected instanceof THREE.SkinnedMesh) throw new Error('Mesh topology editing is disabled while a skeletal rig is bound. Remove the rig before editing topology.');
    const current = this.selected.userData.meshData as EditableMeshData | undefined;
    if (!current) throw new Error('The selected mesh has no editable topology.');
    const next = moveMeshVertex(current, index, position);
    const previous = this.selected.geometry;
    this.selected.geometry = this.makeEditableGeometry(next);
    this.selected.userData.meshData = next;
    previous.dispose();
    this.emitChange();
  }

  extrudeSelectedTopFace(distance = 0.5): void {
    if (!this.selected || this.selected.userData.editorType !== 'mesh') throw new Error('Select an editable mesh first.');
    const current = this.selected.userData.meshData as EditableMeshData | undefined;
    if (this.selected instanceof THREE.SkinnedMesh) throw new Error('Mesh topology editing is disabled while a skeletal rig is bound. Remove the rig before editing topology.');
    if (!current || !validateEditableMesh(current).valid) throw new Error('The selected mesh has invalid topology.');
    const next = extrudeMeshFace(current, 4, distance);
    const previous = this.selected.geometry;
    this.selected.geometry = this.makeEditableGeometry(next);
    this.selected.userData.meshData = next;
    previous.dispose();
    this.emitChange();
  }

  add(type: SceneObjectRecord['type']): void {
    let geometry: THREE.BufferGeometry;
    if (type === 'sphere') geometry = new THREE.SphereGeometry(0.7, 24, 16);
    else if (type === 'plane') geometry = new THREE.PlaneGeometry(2, 2);
    else geometry = new THREE.BoxGeometry(1.25, 1.25, 1.25);
    const id = crypto.randomUUID();
    const name = type === 'box' ? 'Cube' : type === 'sphere' ? 'Sphere' : 'Plane';
    const material = this.createMaterial(undefined, type === 'plane' ? '#82a4dc' : '#7f9ed1');
    const mesh = new THREE.Mesh(geometry, material);
    this.applyWireframe(mesh);
    mesh.name = name;
    mesh.userData.editorId = id;
    mesh.userData.editorType = type;
    mesh.position.set(this.objects.size % 3 === 0 ? 0 : (this.objects.size % 3) - 1, type === 'plane' ? 0 : 0.7, Math.floor(this.objects.size / 3));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (type === 'plane') {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0;
      mesh.scale.set(3, 3, 3);
    }
    this.scene.add(mesh);
    this.objects.set(id, mesh);
    this.select(mesh);
    this.emitChange();
  }

  select(mesh?: THREE.Mesh): void {
    this.selected = mesh;
    if (mesh) {
      this.transform.attach(mesh);
      this.onSelection(this.selectionInfo());
    } else {
      this.transform.detach();
      this.onSelection(undefined);
    }
  }

  setMode(mode: 'translate' | 'rotate' | 'scale'): void {
    this.transform.setMode(mode);
  }

  renameSelected(name: string): void {
    const clean = name.trim();
    if (!this.selected || !clean) return;
    this.selected.name = clean.slice(0, 80);
    this.onSelection(this.selectionInfo());
    this.emitChange();
  }

  duplicateSelected(): void {
    if (!this.selected) return;
    const source = this.selected;
    const id = crypto.randomUUID();
    const material = Array.isArray(source.material) ? source.material.map((item: THREE.Material) => item.clone()) : source.material.clone();
    let copy: THREE.Mesh;
    if (source instanceof THREE.SkinnedMesh) {
      const rig = this.document().objects.find((item) => item.id === String(source.userData.editorId))?.rig;
      if (!rig) throw new Error('The selected skeleton could not be serialized for duplication.');
      const skinned = new THREE.SkinnedMesh(source.geometry.clone(), material);
      skinned.name = source.name;
      skinned.position.copy(source.position);
      skinned.quaternion.copy(source.quaternion);
      skinned.scale.copy(source.scale);
      skinned.userData = { ...source.userData, editorId: id };
      skinned.castShadow = source.castShadow;
      skinned.receiveShadow = source.receiveShadow;
      this.scene.add(skinned);
      if (!this.bindRig(skinned, rig)) throw new Error('Could not duplicate the selected rig.');
      copy = skinned;
    } else {
      copy = source.clone();
      copy.geometry = source.geometry.clone();
      copy.material = material;
      copy.userData = { ...source.userData, editorId: id };
      this.scene.add(copy);
    }
    copy.name = `${source.name} Copy`;
    copy.position.x += 1;
    this.objects.set(id, copy);
    this.select(copy);
    this.emitChange();
  }

  deleteSelected(): void {
    if (!this.selected) return;
    const mesh = this.selected;
    this.transform.detach();
    this.selected = undefined;
    this.scene.remove(mesh);
    const deletedId = String(mesh.userData.editorId);
    this.objects.delete(deletedId);
    const rigHelper = this.rigHelpers.get(deletedId);
    if (rigHelper) { this.scene.remove(rigHelper); rigHelper.geometry.dispose(); (Array.isArray(rigHelper.material) ? rigHelper.material : [rigHelper.material]).forEach((material) => material.dispose()); this.rigHelpers.delete(deletedId); }
    for (const clip of this.animation.clips) { clip.tracks = clip.tracks.filter((track) => track.objectId !== deletedId); clip.boneTracks = (clip.boneTracks ?? []).filter((track) => track.objectId !== deletedId); }
    mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) mesh.material.forEach((material: THREE.Material) => material.dispose());
    else mesh.material.dispose();
    this.onSelection(undefined);
    this.emitChange();
  }

  setTransform(axis: 'position' | 'rotation' | 'scale', component: 0 | 1 | 2, value: number): void {
    if (!this.selected || !Number.isFinite(value)) return;
    if (axis === 'rotation') {
      if (component === 0) this.selected.rotation.x = value;
      else if (component === 1) this.selected.rotation.y = value;
      else this.selected.rotation.z = value;
    } else {
      this.selected[axis].setComponent(component, value);
    }
    this.emitChange();
    this.onSelection(this.selectionInfo());
  }

  private bindRig(mesh: THREE.SkinnedMesh, rig: RigDefinition): boolean {
    if (!validateRigDefinition(rig)) return false;
    const position = mesh.geometry.getAttribute('position');
    if (!position || rig.weights.length !== position.count) return false;
    const indices = new Uint16Array(position.count * 4);
    const weights = new Float32Array(position.count * 4);
    rig.weights.forEach((influences, vertex) => influences.forEach((weight, slot) => {
      indices[vertex * 4 + slot] = slot;
      weights[vertex * 4 + slot] = weight;
    }));
    mesh.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    mesh.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
    const byId = new Map<string, THREE.Bone>();
    const bones = rig.bones.map((record) => {
      const bone = new THREE.Bone();
      bone.name = record.name;
      bone.position.fromArray(record.position);
      bone.rotation.fromArray(record.rotation);
      bone.userData.editorBoneId = record.id;
      byId.set(record.id, bone);
      return bone;
    });
    rig.bones.forEach((record) => {
      const bone = byId.get(record.id)!;
      if (record.parentId === null) mesh.add(bone);
      else byId.get(record.parentId)!.add(bone);
    });
    mesh.frustumCulled = false;
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));
    mesh.userData.rigDefinition = structuredClone(rig);
    const helper = new THREE.SkeletonHelper(mesh);
    helper.material = new THREE.LineBasicMaterial({ color: 0xf2c66d, depthTest: false });
    helper.renderOrder = 10;
    this.scene.add(helper);
    this.rigHelpers.set(String(mesh.userData.editorId), helper);
    return true;
  }

  createRigForSelected(): void {
    if (!this.selected) throw new Error('Select a mesh before creating a rig.');
    if (this.selected instanceof THREE.SkinnedMesh) throw new Error('The selected mesh already has a rig.');
    const position = this.selected.geometry.getAttribute('position');
    if (!position || position.count < 2 || position.count > 2000000) throw new Error('The selected geometry cannot be rigged.');
    const bounds = this.selected.geometry.boundingBox ?? (this.selected.geometry.computeBoundingBox(), this.selected.geometry.boundingBox);
    if (!bounds || bounds.max.y - bounds.min.y < 0.001) throw new Error('Rigging requires geometry with measurable height along its local Y axis.');
    const vertexY = Array.from({ length: position.count }, (_, index) => position.getY(index));
    const rig = createDefaultRig(bounds.min.y, bounds.max.y, vertexY);
    const previous = this.selected;
    const id = String(previous.userData.editorId);
    const skinned = new THREE.SkinnedMesh(previous.geometry.clone(), previous.material);
    skinned.name = previous.name;
    skinned.position.copy(previous.position);
    skinned.quaternion.copy(previous.quaternion);
    skinned.scale.copy(previous.scale);
    skinned.userData = { ...previous.userData, editorId: id };
    skinned.castShadow = previous.castShadow;
    skinned.receiveShadow = previous.receiveShadow;
    this.scene.remove(previous);
    previous.geometry.dispose();
    this.scene.add(skinned);
    this.objects.set(id, skinned);
    if (!this.bindRig(skinned, rig)) throw new Error('Could not bind the generated skeleton to this geometry.');
    this.selectedBoneId = rig.bones[0].id;
    this.select(skinned);
    this.emitChange();
  }

  removeRigFromSelected(): void {
    if (!(this.selected instanceof THREE.SkinnedMesh)) throw new Error('Select a rigged mesh first.');
    const previous = this.selected;
    const id = String(previous.userData.editorId);
    const geometry = previous.geometry.clone();
    geometry.deleteAttribute('skinIndex');
    geometry.deleteAttribute('skinWeight');
    const userData = { ...previous.userData };
    delete userData.rigDefinition;
    const mesh = new THREE.Mesh(geometry, previous.material);
    mesh.name = previous.name;
    mesh.position.copy(previous.position);
    mesh.quaternion.copy(previous.quaternion);
    mesh.scale.copy(previous.scale);
    mesh.userData = userData;
    mesh.castShadow = previous.castShadow;
    mesh.receiveShadow = previous.receiveShadow;
    this.scene.remove(previous);
    previous.geometry.dispose();
    this.scene.add(mesh);
    const helper = this.rigHelpers.get(id);
    if (helper) { this.scene.remove(helper); helper.geometry.dispose(); (Array.isArray(helper.material) ? helper.material : [helper.material]).forEach((material) => material.dispose()); this.rigHelpers.delete(id); }
    this.objects.set(id, mesh);
    for (const clip of this.animation.clips) clip.boneTracks = (clip.boneTracks ?? []).filter((track) => track.objectId !== id);
    this.select(mesh);
    this.emitChange();
  }

  getSelectedRig(): { bones: Array<{ id: string; name: string; parentId: string | null; rotation: [number, number, number] }>; selectedBoneId: string } | undefined {
    if (!(this.selected instanceof THREE.SkinnedMesh)) return undefined;
    return {
      bones: this.selected.skeleton.bones.map((bone) => ({
        id: String(bone.userData.editorBoneId),
        name: bone.name,
        parentId: (this.selected!.userData.rigDefinition as RigDefinition).bones.find((item) => item.id === bone.userData.editorBoneId)?.parentId ?? null,
        rotation: [bone.rotation.x, bone.rotation.y, bone.rotation.z] as [number, number, number],
      })),
      selectedBoneId: this.selectedBoneId,
    };
  }

  selectRigBone(boneId: string): void {
    if (!(this.selected instanceof THREE.SkinnedMesh) || !this.selected.skeleton.bones.some((bone) => bone.userData.editorBoneId === boneId)) throw new Error('That bone does not exist on the selected rig.');
    this.selectedBoneId = boneId;
    this.onSelection(this.selectionInfo());
  }

  setSelectedBoneRotation(axis: 0 | 1 | 2, value: number): void {
    if (!(this.selected instanceof THREE.SkinnedMesh) || !Number.isFinite(value)) return;
    const bone = this.selected.skeleton.bones.find((item) => item.userData.editorBoneId === this.selectedBoneId);
    if (!bone) return;
    if (axis === 0) bone.rotation.x = value;
    else if (axis === 1) bone.rotation.y = value;
    else bone.rotation.z = value;
    this.selected.updateMatrixWorld(true);
    this.selected.skeleton.update();
    this.rigHelpers.get(String(this.selected.userData.editorId))?.updateMatrixWorld(true);
    this.emitChange();
  }

  addBoneKeyframe(): void {
    if (!(this.selected instanceof THREE.SkinnedMesh)) throw new Error('Create a rig for the selected mesh first.');
    const objectId = String(this.selected.userData.editorId);
    const bone = this.selected.skeleton.bones.find((item) => item.userData.editorBoneId === this.selectedBoneId);
    if (!bone) throw new Error('Select a bone before adding a keyframe.');
    const clip = this.activeClip();
    clip.boneTracks ??= [];
    const index = clip.boneTracks.findIndex((track) => track.objectId === objectId && track.boneId === this.selectedBoneId);
    const next = upsertBoneKeyframe(index >= 0 ? clip.boneTracks[index] : undefined, objectId, this.selectedBoneId, Math.round(this.currentFrame), [bone.rotation.x, bone.rotation.y, bone.rotation.z], this.keyframeInterpolation);
    if (index >= 0) clip.boneTracks[index] = next; else clip.boneTracks.push(next);
    this.emitChange();
  }

  private activeClip() { return this.animation.clips.find((clip) => clip.id === this.animation.activeClipId) ?? this.animation.clips[0]; }

  animationState(): { frame: number; fps: number; duration: number; playing: boolean; tracks: number; keyframes: number; markers: number[]; interpolation: KeyframeInterpolation } {
    const clip = this.activeClip();
    return { frame: Math.floor(this.currentFrame), fps: this.animation.fps, duration: clip.duration, playing: this.playback, tracks: clip.tracks.length + (clip.boneTracks?.length ?? 0), keyframes: clip.tracks.reduce((sum, track) => sum + track.keyframes.length, 0) + (clip.boneTracks ?? []).reduce((sum, track) => sum + track.keyframes.length, 0), markers: [...new Set([...clip.tracks.flatMap((track) => track.keyframes.map((key) => key.frame)), ...(clip.boneTracks ?? []).flatMap((track) => track.keyframes.map((key) => key.frame))])].sort((a, b) => a - b), interpolation: this.keyframeInterpolation };
  }

  setPlayback(playing: boolean): void {
    this.playback = playing;
    this.lastPlaybackTime = performance.now();
  }

  setAnimationFrame(frame: number): void {
    const clip = this.activeClip();
    this.currentFrame = Math.max(0, Math.min(clip.duration, Math.round(frame)));
    this.applyAnimationFrame();
  }

  setAnimationSettings(fps: number, duration: number): void {
    if (!Number.isFinite(fps) || fps < 1 || fps > 240 || !Number.isInteger(duration) || duration < 1 || duration > 100000) throw new Error('FPS must be 1–240 and duration must be 1–100,000 frames.');
    this.animation.fps = Math.round(fps);
    const clip = this.activeClip();
    clip.duration = duration;
    clip.tracks = clip.tracks.map((track) => ({ ...track, keyframes: track.keyframes.filter((key) => key.frame <= duration) }));
    clip.boneTracks = (clip.boneTracks ?? []).map((track) => ({ ...track, keyframes: track.keyframes.filter((key) => key.frame <= duration) }));
    this.currentFrame = Math.min(this.currentFrame, duration);
    this.emitChange();
  }

  addTransformKeyframes(): void {
    if (!this.selected) throw new Error('Select an object before adding keyframes.');
    const clip = this.activeClip();
    const objectId = String(this.selected.userData.editorId);
    const values: Record<AnimatedProperty, [number, number, number]> = {
      position: [this.selected.position.x, this.selected.position.y, this.selected.position.z],
      rotation: [this.selected.rotation.x, this.selected.rotation.y, this.selected.rotation.z],
      scale: [this.selected.scale.x, this.selected.scale.y, this.selected.scale.z],
    };
    for (const property of ['position', 'rotation', 'scale'] as const) {
      const index = clip.tracks.findIndex((track) => track.objectId === objectId && track.property === property);
      const next = upsertTransformKeyframe(index >= 0 ? clip.tracks[index] : undefined, objectId, property, Math.round(this.currentFrame), values[property], this.keyframeInterpolation);
      if (index >= 0) clip.tracks[index] = next; else clip.tracks.push(next);
    }
    this.emitChange();
  }

  private applyAnimationFrame(): void {
    const clip = this.activeClip();
    for (const track of clip.tracks) {
      const mesh = this.objects.get(track.objectId);
      const value = sampleTrack(track, this.currentFrame);
      if (!mesh || !value) continue;
      if (track.property === 'position') mesh.position.fromArray(value);
      else if (track.property === 'rotation') mesh.rotation.fromArray(value);
      else mesh.scale.fromArray(value);
    }
    for (const track of clip.boneTracks ?? []) {
      const mesh = this.objects.get(track.objectId);
      if (!(mesh instanceof THREE.SkinnedMesh)) continue;
      const bone = mesh.skeleton.bones.find((item) => item.userData.editorBoneId === track.boneId);
      const value = sampleTrack({ objectId: track.objectId, property: 'rotation', keyframes: track.keyframes }, this.currentFrame);
      if (!bone || !value) continue;
      bone.rotation.fromArray(value);
      mesh.updateMatrixWorld(true);
      mesh.skeleton.update();
      this.rigHelpers.get(track.objectId)?.updateMatrixWorld(true);
    }
  }

  load(document: SceneDocument): void {
    for (const mesh of this.objects.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      if (Array.isArray(mesh.material)) mesh.material.forEach((material: THREE.Material) => material.dispose());
      else mesh.material.dispose();
    }
    this.objects.clear();
    for (const helper of this.rigHelpers.values()) { this.scene.remove(helper); helper.geometry.dispose(); (Array.isArray(helper.material) ? helper.material : [helper.material]).forEach((material) => material.dispose()); }
    this.rigHelpers.clear();
    this.animation = validateAnimationDocument(document.animation) ? structuredClone(document.animation) : createDefaultAnimation();
    this.currentFrame = 0;
    this.playback = false;
    this.keyframeInterpolation = 'smooth';
    for (const item of document.objects) {
      let geometry: THREE.BufferGeometry;
      if (item.meshData) geometry = this.makeEditableGeometry(item.meshData);
      else if (item.type === 'sphere') geometry = new THREE.SphereGeometry(0.7, 24, 16);
      else if (item.type === 'plane') geometry = new THREE.PlaneGeometry(2, 2);
      else geometry = new THREE.BoxGeometry(1.25, 1.25, 1.25);
      const material = this.createMaterial(item.materialGraph, item.color, 0.62, 0);
      const mesh = item.rig && validateRigDefinition(item.rig) && item.rig.weights.length === geometry.getAttribute('position')?.count
        ? new THREE.SkinnedMesh(geometry, material)
        : new THREE.Mesh(geometry, material);
      if (item.materialGraph && validateMaterialGraph(item.materialGraph).length === 0) mesh.userData.materialGraph = item.materialGraph;
      this.applyWireframe(mesh);
      mesh.name = item.name;
      mesh.userData.editorId = item.id;
      mesh.userData.editorType = item.type;
      mesh.position.fromArray(item.position);
      mesh.rotation.fromArray(item.rotation);
      mesh.scale.fromArray(item.scale);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.objects.set(item.id, mesh);
      if (mesh instanceof THREE.SkinnedMesh && item.rig) this.bindRig(mesh, item.rig);
    }
    this.select(undefined);
    this.applyAnimationFrame();
  }

  setKeyframeInterpolation(interpolation: KeyframeInterpolation): void {
    this.keyframeInterpolation = interpolation;
    if (!this.selected) return;
    const objectId = String(this.selected.userData.editorId);
    const clip = this.activeClip();
    let updated = false;
    for (const track of clip.tracks) {
      if (track.objectId !== objectId) continue;
      const key = track.keyframes.find((item) => item.frame === Math.round(this.currentFrame));
      if (key) { key.interpolation = interpolation; updated = true; }
    }
    for (const track of clip.boneTracks ?? []) {
      if (track.objectId !== objectId || track.boneId !== this.selectedBoneId) continue;
      const key = track.keyframes.find((item) => item.frame === Math.round(this.currentFrame));
      if (key) { key.interpolation = interpolation; updated = true; }
    }
    if (updated) this.emitChange();
  }

  document(): SceneDocument {
    return {
      version: 1,
      animation: structuredClone(this.animation),
      objects: [...this.objects.values()].map((mesh) => ({
        id: String(mesh.userData.editorId),
        name: mesh.name,
        type: (mesh.userData.editorType || 'box') as SceneObjectRecord['type'],
        position: [mesh.position.x, mesh.position.y, mesh.position.z],
        rotation: [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z],
        scale: [mesh.scale.x, mesh.scale.y, mesh.scale.z],
        color: `#${(mesh.material as THREE.MeshStandardMaterial).color.getHexString()}`,
        ...(mesh.userData.materialGraph ? { materialGraph: mesh.userData.materialGraph as MaterialGraph } : {}),
        ...(mesh.userData.meshData ? { meshData: mesh.userData.meshData as EditableMeshData } : {}),
        ...(mesh instanceof THREE.SkinnedMesh && mesh.userData.rigDefinition ? { rig: { ...(mesh.userData.rigDefinition as RigDefinition), bones: mesh.skeleton.bones.map((bone) => ({ id: String(bone.userData.editorBoneId), name: bone.name, parentId: (mesh.userData.rigDefinition as RigDefinition).bones.find((record) => record.id === bone.userData.editorBoneId)?.parentId ?? null, position: [bone.position.x, bone.position.y, bone.position.z] as [number, number, number], rotation: [bone.rotation.x, bone.rotation.y, bone.rotation.z] as [number, number, number] })) } } : {}),
      })),
    };
  }

  private emitChange(): void { this.onChange(this.document()); }


  private frameBounds(bounds: THREE.Box3): void {
    if (bounds.isEmpty()) { this.resetView(); return; }
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.5);
    const direction = this.camera.position.clone().sub(this.orbit.target).normalize();
    if (direction.lengthSq() < 0.001) direction.set(1, 0.8, 1).normalize();
    const distance = Math.max(3, radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * 1.25);
    this.orbit.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.camera.near = Math.max(0.01, distance / 1000);
    this.camera.far = Math.max(1000, distance * 100);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(sphere.center);
    this.orbit.update();
  }
  focusSelected(): void { if (this.selected) this.frameBounds(new THREE.Box3().setFromObject(this.selected)); }
  frameAll(): void {
    if (!this.objects.size) { this.resetView(); return; }
    const bounds = new THREE.Box3();
    for (const mesh of this.objects.values()) bounds.expandByObject(mesh);
    this.frameBounds(bounds);
  }
  resetView(): void {
    this.orbit.target.set(0, 0.5, 0); this.camera.up.set(0, 1, 0);
    this.camera.position.set(6, 5, 8); this.camera.near = 0.1; this.camera.far = 1000;
    this.camera.lookAt(this.orbit.target); this.camera.updateProjectionMatrix(); this.orbit.update();
  }
  setCameraView(view: 'perspective' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'): void {
    const directions: Record<typeof view, THREE.Vector3> = {
      perspective: new THREE.Vector3(1, 0.8, 1), front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1), left: new THREE.Vector3(-1, 0, 0),
      right: new THREE.Vector3(1, 0, 0), top: new THREE.Vector3(0, 1, 0), bottom: new THREE.Vector3(0, -1, 0),
    };
    const target = this.orbit.target.clone(), distance = Math.max(8, this.camera.position.distanceTo(target));
    this.camera.up.set(0, 1, 0);
    if (view === 'top') this.camera.up.set(0, 0, -1);
    if (view === 'bottom') this.camera.up.set(0, 0, 1);
    this.camera.position.copy(target).addScaledVector(directions[view].normalize(), distance);
    this.camera.lookAt(target); this.orbit.update();
  }
  toggleGrid(): boolean { this.gridVisible = !this.gridVisible; this.grid.visible = this.gridVisible; return this.gridVisible; }
  toggleAxes(): boolean { this.axesVisible = !this.axesVisible; this.axes.visible = this.axesVisible; return this.axesVisible; }
  private applyWireframe(mesh: THREE.Mesh): void {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) if ('wireframe' in material) (material as THREE.MeshStandardMaterial).wireframe = this.wireframeEnabled;
  }

  toggleWireframe(): boolean {
    this.wireframeEnabled = !this.wireframeEnabled;
    for (const mesh of this.objects.values()) this.applyWireframe(mesh);
    return this.wireframeEnabled;
  }
  getViewportStats(): { objects: number; triangles: number; drawCalls: number } {
    return { objects: this.objects.size, triangles: this.renderer.info.render.triangles, drawCalls: this.renderer.info.render.calls };
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    this.orbit.dispose();
    this.transform.dispose();
    for (const helper of this.rigHelpers.values()) { helper.geometry.dispose(); (Array.isArray(helper.material) ? helper.material : [helper.material]).forEach((material) => material.dispose()); }
    this.rigHelpers.clear();
    this.renderer.dispose();
    this.host.replaceChildren();
  }
}
