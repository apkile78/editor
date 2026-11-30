import type { ProjectFileHandleRecord, ProjectFileRecord, ProjectRecord } from './types';

const DB_NAME = 'editor-local-workspaces';
const DB_VERSION = 1;
const OPFS_THRESHOLD = 2 * 1024 * 1024;
const OPFS_DIRECTORY = 'editor-file-blobs';

interface StoredProjectFile extends ProjectFileRecord {
  opfsKey?: string;
}

interface OpfsFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob | BufferSource | string): Promise<void>; close(): Promise<void> }>;
}

interface OpfsDirectoryHandle {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandle>;
  removeEntry?(name: string): Promise<void>;
}

let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) {
        const projects = db.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('files')) {
        const files = db.createObjectStore('files', { keyPath: ['projectId', 'path'] });
        files.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles', { keyPath: 'projectId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local project storage.'));
    request.onblocked = () => reject(new Error('Project storage is blocked by another Editor tab. Close other Editor tabs and retry.'));
  });
  return databasePromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Local storage request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Local storage transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Local storage transaction was aborted.'));
  });
}

async function opfsDirectory(create: boolean): Promise<OpfsDirectoryHandle | undefined> {
  if (!navigator.storage?.getDirectory) return undefined;
  const root = await navigator.storage.getDirectory() as unknown as OpfsDirectoryHandle;
  return root.getDirectoryHandle(OPFS_DIRECTORY, { create });
}

async function writeOpfsBlob(blob: Blob): Promise<string | undefined> {
  try {
    const directory = await opfsDirectory(true);
    if (!directory) return undefined;
    const key = `${crypto.randomUUID()}.blob`;
    const file = await directory.getFileHandle(key, { create: true });
    const writable = await file.createWritable();
    await writable.write(blob);
    await writable.close();
    return key;
  } catch {
    // IndexedDB remains the fallback when OPFS is unavailable or quota-limited.
    return undefined;
  }
}

async function readOpfsBlob(key: string): Promise<Blob> {
  const directory = await opfsDirectory(false);
  if (!directory) throw new Error('This browser no longer exposes the local OPFS file store.');
  const file = await directory.getFileHandle(key);
  return file.getFile();
}

async function removeOpfsBlob(key?: string): Promise<void> {
  if (!key) return;
  try {
    const directory = await opfsDirectory(false);
    await directory?.removeEntry?.(key);
  } catch {
    // Orphan cleanup is best-effort; it must not block normal project edits.
  }
}

async function prepareFile(file: ProjectFileRecord): Promise<StoredProjectFile> {
  if (file.content instanceof Blob && file.content.size >= OPFS_THRESHOLD) {
    const opfsKey = await writeOpfsBlob(file.content);
    if (opfsKey) return { ...file, content: '', opfsKey };
  }
  const plain = { ...file } as StoredProjectFile;
  delete plain.opfsKey;
  return plain;
}

async function hydrateFile(file: StoredProjectFile): Promise<ProjectFileRecord> {
  if (!file.opfsKey) return file;
  return { ...file, content: await readOpfsBlob(file.opfsKey) };
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const db = await openDatabase();
  const rows = await requestResult<ProjectRecord[]>(db.transaction('projects', 'readonly').objectStore('projects').getAll());
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(projectId: string): Promise<ProjectRecord | undefined> {
  const db = await openDatabase();
  return requestResult(db.transaction('projects', 'readonly').objectStore('projects').get(projectId));
}

export async function saveProject(project: ProjectRecord): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put(project);
  await transactionDone(tx);
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await openDatabase();
  const rawFiles = await requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId));
  const tx = db.transaction(['projects', 'files', 'handles'], 'readwrite');
  tx.objectStore('projects').delete(projectId);
  tx.objectStore('handles').delete(projectId);
  const files = tx.objectStore('files');
  const cursorRequest = files.index('projectId').openKeyCursor(IDBKeyRange.only(projectId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (cursor) { files.delete(cursor.primaryKey); cursor.continue(); }
  };
  await transactionDone(tx);
  await Promise.all(rawFiles.map((file) => removeOpfsBlob(file.opfsKey)));
}

export async function getFiles(projectId: string, options: { hydrate?: boolean } = {}): Promise<ProjectFileRecord[]> {
  const db = await openDatabase();
  const rows = await requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId));
  const result = options.hydrate === false ? rows : await Promise.all(rows.map(hydrateFile));
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

async function getRawFile(projectId: string, path: string): Promise<StoredProjectFile | undefined> {
  const db = await openDatabase();
  return requestResult(db.transaction('files', 'readonly').objectStore('files').get([projectId, path]));
}

export async function getFile(projectId: string, path: string): Promise<ProjectFileRecord | undefined> {
  const record = await getRawFile(projectId, path);
  return record ? hydrateFile(record) : undefined;
}

export async function putFile(file: ProjectFileRecord): Promise<void> {
  const previous = await getRawFile(file.projectId, file.path);
  const prepared = await prepareFile(file);
  const db = await openDatabase();
  const tx = db.transaction('files', 'readwrite');
  tx.objectStore('files').put(prepared);
  await transactionDone(tx);
  if (previous?.opfsKey && previous.opfsKey !== prepared.opfsKey) await removeOpfsBlob(previous.opfsKey);
}

export async function putFiles(files: ProjectFileRecord[]): Promise<void> {
  if (!files.length) return;
  const db = await openDatabase();
  const existing = await requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(files[0].projectId));
  const existingByPath = new Map(existing.map((file) => [file.path, file]));
  const prepared = await Promise.all(files.map((file) => prepareFile(file)));
  const preparedByPath = new Map(prepared.map((file) => [file.path, file]));
  const tx = db.transaction('files', 'readwrite');
  const store = tx.objectStore('files');
  for (const file of prepared) store.put(file);
  await transactionDone(tx);
  await Promise.all(files.map((file) => {
    const old = existingByPath.get(file.path);
    const next = preparedByPath.get(file.path);
    return old?.opfsKey && old.opfsKey !== next?.opfsKey ? removeOpfsBlob(old.opfsKey) : Promise.resolve();
  }));
}

export async function deleteFile(projectId: string, path: string): Promise<void> {
  const previous = await getRawFile(projectId, path);
  const db = await openDatabase();
  const tx = db.transaction('files', 'readwrite');
  tx.objectStore('files').delete([projectId, path]);
  await transactionDone(tx);
  await removeOpfsBlob(previous?.opfsKey);
}

export async function saveFolderHandle(record: ProjectFileHandleRecord): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('handles', 'readwrite');
  tx.objectStore('handles').put(record);
  await transactionDone(tx);
}

export async function getFolderHandle(projectId: string): Promise<ProjectFileHandleRecord | undefined> {
  const db = await openDatabase();
  return requestResult(db.transaction('handles', 'readonly').objectStore('handles').get(projectId));
}

export async function removeFolderHandle(projectId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('handles', 'readwrite');
  tx.objectStore('handles').delete(projectId);
  await transactionDone(tx);
}
