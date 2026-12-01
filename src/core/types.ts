export type WorkspaceId = 'code' | 'assets' | 'visual' | 'nodes' | 'game' | 'model3d';

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  source: 'local' | 'github';
  rootLabel?: string;
}

export interface ProjectFileRecord {
  projectId: string;
  path: string;
  kind: 'file' | 'directory';
  content: string | Blob;
  mimeType: string;
  size: number;
  updatedAt: number;
  external?: boolean;
  /** Original connected-folder path when this external file has been moved locally. */
  externalSourcePath?: string;
  /** Size and modification time observed when a connected-folder file was indexed. */
  externalBaseline?: { size: number; lastModified: number };
  /** True only on a freshly read record when the connected source changed since indexing. */
  externalChanged?: boolean;
}

export interface FileVersionRecord {
  projectId: string;
  path: string;
  createdAt: number;
  content: string;
  size: number;
  reason: 'checkpoint' | 'manual';
}


export interface TextEditHistoryEntry {
  path: string;
  before: string;
  after: string;
  createdAt: number;
}

export interface ProjectTextEditHistory {
  projectId: string;
  undo: TextEditHistoryEntry[];
  redo: TextEditHistoryEntry[];
}


export interface ProjectOperationEntry {
  id: string;
  label: string;
  createdAt: number;
  kind: 'snapshot' | 'move';
  paths: string[];
  before: ProjectFileRecord[];
  after: ProjectFileRecord[];
  sourceRoot?: string;
  destinationRoot?: string;
  pathMap?: Record<string, string>;
}

export interface ProjectOperationHistory {
  projectId: string;
  undo: ProjectOperationEntry[];
  redo: ProjectOperationEntry[];
}

export interface RecoveryDraftRecord {
  projectId: string;
  path: string;
  content: string;
  updatedAt: number;
  baseUpdatedAt: number;
}

export interface ProjectFileHandleRecord {
  projectId: string;
  handle: EditorDirectoryHandle;
  label: string;
  connectedAt: number;
  /** Legacy queued paths from earlier builds; new deletes use explicit file/directory records. */
  deletedPaths?: string[];
  deletedFileBaselines?: Array<{ path: string; size: number; lastModified: number }>;
  deletedDirectories?: string[];
  skippedDeletionPaths?: string[];
  forcedDeletionPaths?: string[];
}

export interface SceneObjectRecord {
  id: string;
  name: string;
  type: 'box' | 'sphere' | 'plane' | 'mesh';
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  /** Optional editable polygon topology; absent on legacy primitive objects. */
  meshData?: { vertices: Array<[number, number, number]>; faces: number[][] };
  /** Optional validated skeletal rig; absent on legacy scene objects. */
  rig?: import('../viewport/rigging').RigDefinition;
  /** Optional node-authored PBR material; absent on legacy scene objects. */
  materialGraph?: { version: 1; nodes: Array<{ id: string; type: 'pbr' | 'output'; color?: string; roughness?: number; metalness?: number }>; links: Array<{ from: string; to: string; output: 'surface'; input: 'surface' }> };
}

export interface SceneDocument {
  version: 1;
  objects: SceneObjectRecord[];
  /** Optional validated transform animation data; absent in legacy scenes. */
  animation?: import('../viewport/animation').AnimationDocument;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'directory';
  children: TreeNode[];
}

export interface EditorDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  entries(): AsyncIterableIterator<[string, EditorEntryHandle]>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<EditorDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<EditorFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  queryPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

export interface EditorFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob | BufferSource | string): Promise<void>; close(): Promise<void> }>;
}

export type EditorEntryHandle = EditorDirectoryHandle | EditorFileHandle;

export type WindowWithFileSystemPicker = {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<EditorDirectoryHandle>;
};

export const SCENE_FILE_PATH = 'scenes/main.scene.json';

export type GameObjectKind = 'rectangle' | 'ellipse' | 'text' | 'sprite' | 'tilemap';

export interface GameObjectRecord {
  id: string;
  name: string;
  type: GameObjectKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  color: string;
  text?: string;
  fontSize?: number;
  assetPath?: string;
  /** Sprite-sheet animation metadata. A frameCount above one enables playback. */
  frameWidth?: number;
  frameHeight?: number;
  frameCount?: number;
  frameRate?: number;
  /** Tilemap cells: -1 is empty; non-negative values index into tilePalette. */
  tileSize?: number;
  tileColumns?: number;
  tileRows?: number;
  tiles?: number[];
  tilePalette?: string[];
  /** Configurable collision primitive and local offsets, used by the game runtime. */
  collisionShape?: 'box' | 'circle';
  collisionWidth?: number;
  collisionHeight?: number;
  collisionOffsetX?: number;
  collisionOffsetY?: number;
  /** Physics participation used by the isolated 2D game runtime. */
  bodyType?: 'none' | 'static' | 'dynamic';
  solid?: boolean;
  /** Non-blocking overlap volume that emits collision enter/exit events. */
  trigger?: boolean;
  controls?: boolean;
  gravityScale?: number;
  moveSpeed?: number;
  jumpSpeed?: number;
  /** Project-relative JavaScript file executed for this object in the sandboxed runtime. */
  scriptPath?: string;
  visible: boolean;
  locked: boolean;
}

export interface GameKeyframeRecord {
  id: string;
  objectId: string;
  frame: number;
  x: number;
  y: number;
  rotation: number;
  opacity: number;
}

export interface GameSceneDocument {
  version: 1;
  width: number;
  height: number;
  background: string;
  fps: number;
  duration: number;
  objects: GameObjectRecord[];
  keyframes: GameKeyframeRecord[];
}

export const GAME_SCENE_FILE_PATH = 'scenes/game.scene.json';
