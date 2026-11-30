export type WorkspaceId = 'code' | 'visual' | 'game' | 'model3d';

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
}

export interface ProjectFileHandleRecord {
  projectId: string;
  handle: EditorDirectoryHandle;
  label: string;
  connectedAt: number;
  deletedPaths?: string[];
}

export interface SceneObjectRecord {
  id: string;
  name: string;
  type: 'box' | 'sphere' | 'plane';
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
}

export interface SceneDocument {
  version: 1;
  objects: SceneObjectRecord[];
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
