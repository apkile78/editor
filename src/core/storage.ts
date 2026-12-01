import type { FileVersionRecord, ProjectFileHandleRecord, ProjectFileRecord, ProjectRecord, ProjectTextEditHistory, ProjectOperationEntry, ProjectOperationHistory, RecoveryDraftRecord, TextEditHistoryEntry } from './types';

const DB_NAME = 'editor-local-workspaces';
const DB_VERSION = 4;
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
      if (!db.objectStoreNames.contains('fileVersions')) {
        const versions = db.createObjectStore('fileVersions', { keyPath: ['projectId', 'path', 'createdAt'] });
        versions.createIndex('projectId', 'projectId');
        versions.createIndex('projectPath', ['projectId', 'path']);
      }
      if (!db.objectStoreNames.contains('drafts')) {
        const drafts = db.createObjectStore('drafts', { keyPath: ['projectId', 'path'] });
        drafts.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('editHistory')) db.createObjectStore('editHistory', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('operationHistory')) db.createObjectStore('operationHistory', { keyPath: 'projectId' });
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

const HISTORY_INTERVAL_MS = 30_000;
const MAX_VERSIONS_PER_FILE = 15;
const MAX_VERSION_BYTES_PER_PROJECT = 24 * 1024 * 1024;
const MAX_VERSION_FILE_BYTES = 1024 * 1024;

/** Save a bounded text checkpoint. Frequent autosaves are grouped into one checkpoint window. */
export async function createFileVersion(
  projectId: string,
  path: string,
  content: string,
  options: { force?: boolean; reason?: FileVersionRecord['reason'] } = {},
): Promise<boolean> {
  const size = new Blob([content]).size;
  if (size > MAX_VERSION_FILE_BYTES) return false;
  const db = await openDatabase();
  const store = db.transaction('fileVersions', 'readonly').objectStore('fileVersions');
  const rows = await requestResult<FileVersionRecord[]>(store.index('projectId').getAll(projectId));
  const sameFile = rows.filter((item) => item.path === path).sort((a, b) => b.createdAt - a.createdAt);
  const latest = sameFile[0];
  if (!options.force && latest && Date.now() - latest.createdAt < HISTORY_INTERVAL_MS) return false;
  const createdAt = Math.max(Date.now(), (latest?.createdAt ?? 0) + 1);
  const next: FileVersionRecord = {
    projectId, path, createdAt, content, size,
    reason: options.reason ?? (options.force ? 'manual' : 'checkpoint'),
  };
  const all = [...rows, next];
  const keep = new Set<string>();
  const grouped = new Map<string, FileVersionRecord[]>();
  for (const version of all) {
    const items = grouped.get(version.path) ?? [];
    items.push(version);
    grouped.set(version.path, items);
  }
  for (const items of grouped.values()) {
    items.sort((a, b) => b.createdAt - a.createdAt);
    for (const item of items.slice(0, MAX_VERSIONS_PER_FILE)) keep.add(`${item.path}\u0000${item.createdAt}`);
  }
  const newestKept = all.filter((item) => keep.has(`${item.path}\u0000${item.createdAt}`)).sort((a, b) => b.createdAt - a.createdAt);
  let usedBytes = 0;
  const bounded: FileVersionRecord[] = [];
  for (const item of newestKept) {
    if (usedBytes + item.size > MAX_VERSION_BYTES_PER_PROJECT) continue;
    usedBytes += item.size;
    bounded.push(item);
  }
  const boundedKeys = new Set(bounded.map((item) => `${item.path}\u0000${item.createdAt}`));
  const tx = db.transaction('fileVersions', 'readwrite');
  const writeStore = tx.objectStore('fileVersions');
  writeStore.put(next);
  for (const item of rows) {
    if (!boundedKeys.has(`${item.path}\u0000${item.createdAt}`)) writeStore.delete([projectId, item.path, item.createdAt]);
  }
  await transactionDone(tx);
  return true;
}

export async function listFileVersions(projectId: string, path: string): Promise<FileVersionRecord[]> {
  const db = await openDatabase();
  const rows = await requestResult<FileVersionRecord[]>(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').index('projectPath').getAll([projectId, path]));
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getFileVersion(projectId: string, path: string, createdAt: number): Promise<FileVersionRecord | undefined> {
  const db = await openDatabase();
  return requestResult(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').get([projectId, path, createdAt]));
}

export async function putRecoveryDraft(draft: RecoveryDraftRecord): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('drafts', 'readwrite');
  tx.objectStore('drafts').put(draft);
  await transactionDone(tx);
}

export async function getRecoveryDraft(projectId: string, path: string): Promise<RecoveryDraftRecord | undefined> {
  const db = await openDatabase();
  return requestResult(db.transaction('drafts', 'readonly').objectStore('drafts').get([projectId, path]));
}

export async function deleteRecoveryDraft(projectId: string, path: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('drafts', 'readwrite');
  tx.objectStore('drafts').delete([projectId, path]);
  await transactionDone(tx);
}

const MAX_PROJECT_OPERATIONS = 24;
const MAX_PROJECT_OPERATION_BYTES = 12 * 1024 * 1024;

function projectOperationBytes(entry: ProjectOperationEntry): number {
  const records = [...entry.before, ...entry.after];
  return records.reduce((sum, file) => sum + (typeof file.content === 'string' ? new Blob([file.content]).size : file.content.size), 0);
}

export async function getProjectOperationHistory(projectId: string): Promise<ProjectOperationHistory> {
  const db = await openDatabase();
  const history = await requestResult<ProjectOperationHistory | undefined>(db.transaction('operationHistory', 'readonly').objectStore('operationHistory').get(projectId));
  return history ?? { projectId, undo: [], redo: [] };
}

export async function recordProjectOperation(projectId: string, entry: ProjectOperationEntry): Promise<boolean> {
  if (projectOperationBytes(entry) > MAX_PROJECT_OPERATION_BYTES) return false;
  const db = await openDatabase();
  const tx = db.transaction('operationHistory', 'readwrite');
  const store = tx.objectStore('operationHistory');
  const request = store.get(projectId);
  request.onsuccess = () => {
    const current = (request.result as ProjectOperationHistory | undefined) ?? { projectId, undo: [], redo: [] };
    const undo = [...current.undo, entry].slice(-MAX_PROJECT_OPERATIONS);
    let total = undo.reduce((sum, item) => sum + projectOperationBytes(item), 0);
    while (total > MAX_PROJECT_OPERATION_BYTES && undo.length > 1) {
      total -= projectOperationBytes(undo[0]);
      undo.shift();
    }
    store.put({ projectId, undo, redo: [] } satisfies ProjectOperationHistory);
  };
  await transactionDone(tx);
  return true;
}

export async function clearProjectOperationHistory(projectId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('operationHistory', 'readwrite');
  tx.objectStore('operationHistory').put({ projectId, undo: [], redo: [] } satisfies ProjectOperationHistory);
  await transactionDone(tx);
}

export async function saveProjectOperationHistory(history: ProjectOperationHistory): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('operationHistory', 'readwrite');
  tx.objectStore('operationHistory').put(history);
  await transactionDone(tx);
}

async function blobsEqual(left: Blob, right: Blob): Promise<boolean> {
  if (left.size !== right.size || left.type !== right.type) return false;
  const [leftBytes, rightBytes] = await Promise.all([left.arrayBuffer(), right.arrayBuffer()]);
  const a = new Uint8Array(leftBytes);
  const b = new Uint8Array(rightBytes);
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** Replace a set of local project records after an operation snapshot has been validated. */
export async function replaceProjectFileSnapshot(
  projectId: string,
  paths: string[],
  expected: ProjectFileRecord[],
  replacement: ProjectFileRecord[],
  pathMap?: Record<string, string>,
): Promise<void> {
  const pathSet = new Set(paths);
  const currentMetadata = (await getFiles(projectId, { hydrate: false })).filter((file) => pathSet.has(file.path));
  const current = (await Promise.all(currentMetadata.map((file) => getFile(projectId, file.path)))).filter((file): file is ProjectFileRecord => Boolean(file));
  const signature = (file: ProjectFileRecord) => `${file.path}\u0000${file.kind}\u0000${file.size}\u0000${file.mimeType}\u0000${file.updatedAt}`;
  const expectedByPath = new Map(expected.map((file) => [file.path, file]));
  const currentByPath = new Map(current.map((file) => [file.path, file]));
  if (expectedByPath.size !== expected.length || currentByPath.size !== current.length || expected.length !== current.length) {
    throw new Error('Cannot apply file-operation history: project paths changed since this operation.');
  }
  for (const [path, expectedFile] of expectedByPath) {
    const actual = currentByPath.get(path);
    if (!actual || signature(actual) !== signature(expectedFile)) {
      throw new Error(`Cannot apply file-operation history: “${path}” changed since this operation.`);
    }
    if (typeof actual.content === 'string' && typeof expectedFile.content === 'string' && actual.content !== expectedFile.content) {
      throw new Error(`Cannot apply file-operation history: “${path}” content changed since this operation.`);
    }
    if (actual.content instanceof Blob && expectedFile.content instanceof Blob && !(await blobsEqual(actual.content, expectedFile.content))) {
      throw new Error(`Cannot apply file-operation history: “${path}” binary content changed since this operation.`);
    }
    if (typeof actual.content !== typeof expectedFile.content) {
      throw new Error(`Cannot apply file-operation history: “${path}” content type changed since this operation.`);
    }
  }
  for (const file of replacement) {
    if (!pathSet.has(file.path) || file.projectId !== projectId) throw new Error('Invalid file-operation snapshot.');
  }
  const db = await openDatabase();
  const [raw, versions, drafts, editHistory] = await Promise.all([
    requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId)),
    requestResult<FileVersionRecord[]>(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').index('projectId').getAll(projectId)),
    requestResult<RecoveryDraftRecord[]>(db.transaction('drafts', 'readonly').objectStore('drafts').index('projectId').getAll(projectId)),
    requestResult<ProjectTextEditHistory | undefined>(db.transaction('editHistory', 'readonly').objectStore('editHistory').get(projectId)),
    requestResult<ProjectOperationHistory | undefined>(db.transaction('operationHistory', 'readonly').objectStore('operationHistory').get(projectId)),
  ]);
  const rawByPath = new Map(raw.map((file) => [file.path, file]));
  const prepared = await Promise.all(replacement.map(prepareFile));
  const tx = db.transaction(['files', 'fileVersions', 'drafts', 'editHistory'], 'readwrite');
  const store = tx.objectStore('files');
  const versionStore = tx.objectStore('fileVersions');
  const draftStore = tx.objectStore('drafts');
  for (const path of paths) {
    store.delete([projectId, path]);
    for (const version of versions) if (version.path === path) versionStore.delete([projectId, path, version.createdAt]);
    draftStore.delete([projectId, path]);
  }
  for (const file of prepared) store.put(file);
  if (pathMap) {
    for (const version of versions) {
      const nextPath = pathMap[version.path];
      if (nextPath) versionStore.put({ ...version, path: nextPath });
    }
    for (const draft of drafts) {
      const nextPath = pathMap[draft.path];
      if (nextPath) draftStore.put({ ...draft, path: nextPath });
    }
    if (editHistory) {
      const moveEntry = (entry: TextEditHistoryEntry): TextEditHistoryEntry => ({ ...entry, path: pathMap[entry.path] ?? entry.path });
      tx.objectStore('editHistory').put({ projectId, undo: editHistory.undo.map(moveEntry), redo: editHistory.redo.map(moveEntry) } satisfies ProjectTextEditHistory);
    }
  } else if (editHistory) {
    const changed = new Set(paths);
    tx.objectStore('editHistory').put({
      projectId,
      undo: editHistory.undo.filter((entry) => !changed.has(entry.path)),
      redo: editHistory.redo.filter((entry) => !changed.has(entry.path)),
    } satisfies ProjectTextEditHistory);
  }
  await transactionDone(tx);
  const retainedKeys = new Set(prepared.map((file) => file.opfsKey).filter(Boolean));
  await Promise.all(paths.map((path) => {
    const key = rawByPath.get(path)?.opfsKey;
    return key && !retainedKeys.has(key) ? removeOpfsBlob(key) : Promise.resolve();
  }));
  const project = await getProject(projectId);
  if (project) await saveProject({ ...project, updatedAt: Date.now() });
}

const MAX_TEXT_EDITS = 80;
const MAX_TEXT_EDIT_HISTORY_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_EDIT_FILE_BYTES = 512 * 1024;

function editEntryBytes(entry: TextEditHistoryEntry): number {
  return new Blob([entry.before, entry.after]).size;
}

/** Add a bounded, persistent undo entry after a text document has been saved. */
export async function recordTextEdit(projectId: string, path: string, before: string, after: string): Promise<void> {
  if (before === after) return;
  if (new Blob([before, after]).size > MAX_TEXT_EDIT_FILE_BYTES) return;
  const db = await openDatabase();
  const tx = db.transaction('editHistory', 'readwrite');
  const store = tx.objectStore('editHistory');
  const request = store.get(projectId);
  request.onsuccess = () => {
    const current = (request.result as ProjectTextEditHistory | undefined) ?? { projectId, undo: [], redo: [] };
    const entry: TextEditHistoryEntry = { path, before, after, createdAt: Math.max(Date.now(), (current.undo.at(-1)?.createdAt ?? 0) + 1) };
    const undo = [...current.undo, entry].slice(-MAX_TEXT_EDITS);
    let total = undo.reduce((sum, item) => sum + editEntryBytes(item), 0);
    while (total > MAX_TEXT_EDIT_HISTORY_BYTES && undo.length) {
      total -= editEntryBytes(undo[0]);
      undo.shift();
    }
    store.put({ projectId, undo, redo: [] } satisfies ProjectTextEditHistory);
  };
  await transactionDone(tx);
}

export async function getTextEditHistory(projectId: string): Promise<ProjectTextEditHistory> {
  const db = await openDatabase();
  const history = await requestResult<ProjectTextEditHistory | undefined>(db.transaction('editHistory', 'readonly').objectStore('editHistory').get(projectId));
  return history ?? { projectId, undo: [], redo: [] };
}

/** Apply the newest saved text edit in either direction. Stale content is never overwritten. */
export async function applyTextEdit(projectId: string, direction: 'undo' | 'redo'): Promise<{ path: string; content: string; createdAt: number } | undefined> {
  const history = await getTextEditHistory(projectId);
  const source = direction === 'undo' ? history.undo : history.redo;
  const entry = source.at(-1);
  if (!entry) return undefined;
  const current = await getFile(projectId, entry.path);
  if (!current || current.kind !== 'file' || typeof current.content !== 'string') {
    throw new Error(`Cannot ${direction}: “${entry.path}” is no longer an available text file.`);
  }
  const expected = direction === 'undo' ? entry.after : entry.before;
  const content = direction === 'undo' ? entry.before : entry.after;
  if (current.content !== expected) {
    throw new Error(`Cannot ${direction}: “${entry.path}” changed since this history entry. Save or reopen the file before trying again.`);
  }
  await putFile({
    ...current,
    content,
    size: new Blob([content]).size,
    updatedAt: Date.now(),
    external: false,
  });
  const next = await getTextEditHistory(projectId);
  const nextSource = direction === 'undo' ? next.undo : next.redo;
  const latest = nextSource.at(-1);
  if (!latest || latest.createdAt !== entry.createdAt || latest.path !== entry.path) {
    throw new Error('The edit history changed while the operation was being applied.');
  }
  const remaining = nextSource.slice(0, -1);
  const moved = direction === 'undo' ? { ...next, undo: remaining, redo: [...next.redo, entry] } : { ...next, redo: remaining, undo: [...next.undo, entry] };
  const db = await openDatabase();
  const tx = db.transaction('editHistory', 'readwrite');
  tx.objectStore('editHistory').put(moved);
  await transactionDone(tx);
  const project = await getProject(projectId);
  if (project) await saveProject({ ...project, updatedAt: Date.now() });
  return { path: entry.path, content, createdAt: entry.createdAt };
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
  const tx = db.transaction(['projects', 'files', 'handles', 'fileVersions', 'drafts', 'editHistory', 'operationHistory'], 'readwrite');
  tx.objectStore('projects').delete(projectId);
  tx.objectStore('handles').delete(projectId);
  tx.objectStore('editHistory').delete(projectId);
  tx.objectStore('operationHistory').delete(projectId);
  for (const storeName of ['fileVersions', 'drafts']) {
    const store = tx.objectStore(storeName);
    const cursorRequest = store.index('projectId').openKeyCursor(IDBKeyRange.only(projectId));
    cursorRequest.onsuccess = () => { const cursor = cursorRequest.result; if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); } };
  }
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

export interface ProjectStorageStats {
  fileCount: number;
  directoryCount: number;
  localFileBytes: number;
  linkedFileBytes: number;
  versionCount: number;
  versionBytes: number;
  recoveryDraftBytes: number;
  editHistoryBytes: number;
  fileOperationHistoryBytes: number;
  managedBytes: number;
}

/** Return a logical project-size estimate without hydrating OPFS-backed blobs. */
export async function getProjectStorageStats(projectId: string): Promise<ProjectStorageStats> {
  const db = await openDatabase();
  const [files, versions, drafts, editHistory, operationHistory] = await Promise.all([
    requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId)),
    requestResult<FileVersionRecord[]>(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').index('projectId').getAll(projectId)),
    requestResult<RecoveryDraftRecord[]>(db.transaction('drafts', 'readonly').objectStore('drafts').index('projectId').getAll(projectId)),
    requestResult<ProjectTextEditHistory | undefined>(db.transaction('editHistory', 'readonly').objectStore('editHistory').get(projectId)),
    requestResult<ProjectOperationHistory | undefined>(db.transaction('operationHistory', 'readonly').objectStore('operationHistory').get(projectId)),
  ]);
  const regularFiles = files.filter((file) => file.kind === 'file');
  const localFileBytes = regularFiles.filter((file) => !file.external).reduce((sum, file) => sum + Math.max(0, file.size), 0);
  const linkedFileBytes = regularFiles.filter((file) => file.external).reduce((sum, file) => sum + Math.max(0, file.size), 0);
  const versionBytes = versions.reduce((sum, item) => sum + Math.max(item.size, 0), 0);
  const recoveryDraftBytes = drafts.reduce((sum, item) => sum + new Blob([item.content]).size, 0);
  const editEntries = [...(editHistory?.undo ?? []), ...(editHistory?.redo ?? [])];
  const editHistoryBytes = editEntries.reduce((sum, item) => sum + editEntryBytes(item), 0);
  const operationEntries = [...(operationHistory?.undo ?? []), ...(operationHistory?.redo ?? [])];
  const fileOperationHistoryBytes = operationEntries.reduce((sum, item) => sum + projectOperationBytes(item), 0);
  return {
    fileCount: regularFiles.length,
    directoryCount: files.filter((file) => file.kind === 'directory').length,
    localFileBytes,
    linkedFileBytes,
    versionCount: versions.length,
    versionBytes,
    recoveryDraftBytes,
    editHistoryBytes,
    fileOperationHistoryBytes,
    managedBytes: localFileBytes + versionBytes + recoveryDraftBytes + editHistoryBytes + fileOperationHistoryBytes,
  };
}

export async function getFile(projectId: string, path: string): Promise<ProjectFileRecord | undefined> {
  const record = await getRawFile(projectId, path);
  return record ? hydrateFile(record) : undefined;
}

export async function putFile(file: ProjectFileRecord): Promise<void> {
  const previous = await getRawFile(file.projectId, file.path);
  if (previous && previous.kind === 'file' && file.kind === 'file' && !previous.external
    && typeof previous.content === 'string' && typeof file.content === 'string'
    && previous.content !== file.content) {
    await createFileVersion(file.projectId, file.path, previous.content);
  }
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


/** Move/rename file records without hydrating large OPFS-backed blobs. */
export async function moveFileRecords(projectId: string, pathMap: Map<string, string>): Promise<void> {
  if (!pathMap.size) return;
  const db = await openDatabase();
  const existing = await requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId));
  const byPath = new Map(existing.map((file) => [file.path, file]));
  const moving = existing.filter((file) => pathMap.has(file.path));
  const versions = await requestResult<FileVersionRecord[]>(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').index('projectId').getAll(projectId));
  const drafts = await requestResult<RecoveryDraftRecord[]>(db.transaction('drafts', 'readonly').objectStore('drafts').index('projectId').getAll(projectId));
  const editHistory = await requestResult<ProjectTextEditHistory | undefined>(db.transaction('editHistory', 'readonly').objectStore('editHistory').get(projectId));
  if (moving.length !== pathMap.size) {
    const missing = [...pathMap.keys()].filter((path) => !byPath.has(path));
    if (missing.length) throw new Error(`Cannot move missing project path: ${missing[0]}`);
  }
  const movingPaths = new Set(moving.map((file) => file.path));
  for (const destination of pathMap.values()) {
    if (byPath.has(destination) && !movingPaths.has(destination)) {
      throw new Error(`A project item already exists at “${destination}”.`);
    }
  }
  const tx = db.transaction(['files', 'fileVersions', 'drafts', 'editHistory'], 'readwrite');
  const store = tx.objectStore('files');
  for (const file of moving) store.delete([projectId, file.path]);
  for (const file of moving) {
    const nextPath = pathMap.get(file.path)!;
    const movedExternalFile = file.kind === 'file' && file.external;
    // Preserve the original folder path for files and explicit directories.
    // Files also retain their metadata baseline so a later save checks the old
    // location before writing to the new one.
    const sourcePath = file.external || (file.kind === 'file' && file.externalBaseline)
      ? (file.externalSourcePath ?? file.path)
      : undefined;
    store.put({ ...file, path: nextPath, external: file.kind === 'file' ? movedExternalFile : file.external, externalSourcePath: sourcePath, updatedAt: Date.now() });
  }
  const versionStore = tx.objectStore('fileVersions');
  for (const version of versions.filter((item) => pathMap.has(item.path))) {
    versionStore.delete([projectId, version.path, version.createdAt]);
    versionStore.put({ ...version, path: pathMap.get(version.path)! });
  }
  const draftStore = tx.objectStore('drafts');
  for (const draft of drafts.filter((item) => pathMap.has(item.path))) {
    draftStore.delete([projectId, draft.path]);
    draftStore.put({ ...draft, path: pathMap.get(draft.path)! });
  }
  if (editHistory) {
    const moveEntry = (entry: TextEditHistoryEntry): TextEditHistoryEntry => ({ ...entry, path: pathMap.get(entry.path) ?? entry.path });
    tx.objectStore('editHistory').put({ projectId, undo: editHistory.undo.map(moveEntry), redo: editHistory.redo.map(moveEntry) } satisfies ProjectTextEditHistory);
  }
  await transactionDone(tx);
}

export async function deleteFiles(projectId: string, paths: string[]): Promise<void> {
  const uniquePaths = [...new Set(paths)];
  if (!uniquePaths.length) return;
  const db = await openDatabase();
  const raw = await requestResult<StoredProjectFile[]>(db.transaction('files', 'readonly').objectStore('files').index('projectId').getAll(projectId));
  const rawByPath = new Map(raw.map((file) => [file.path, file]));
  const versions = await requestResult<FileVersionRecord[]>(db.transaction('fileVersions', 'readonly').objectStore('fileVersions').index('projectId').getAll(projectId));
  const editHistory = await getTextEditHistory(projectId);
  const tx = db.transaction(['files', 'fileVersions', 'drafts', 'editHistory'], 'readwrite');
  const store = tx.objectStore('files');
  const versionStore = tx.objectStore('fileVersions');
  const draftStore = tx.objectStore('drafts');
  for (const path of uniquePaths) {
    store.delete([projectId, path]);
    draftStore.delete([projectId, path]);
    for (const version of versions) if (version.path === path) versionStore.delete([projectId, path, version.createdAt]);
  }
  const deleted = new Set(uniquePaths);
  tx.objectStore('editHistory').put({
    projectId,
    undo: editHistory.undo.filter((entry) => !deleted.has(entry.path)),
    redo: editHistory.redo.filter((entry) => !deleted.has(entry.path)),
  } satisfies ProjectTextEditHistory);
  await transactionDone(tx);
  await Promise.all(uniquePaths.map((path) => removeOpfsBlob(rawByPath.get(path)?.opfsKey)));
}

export async function deleteFile(projectId: string, path: string): Promise<void> {
  await deleteFiles(projectId, [path]);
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
