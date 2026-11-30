import { readZipInWorker, writeZipInWorker } from './archive';
import type { EditorDirectoryHandle, ProjectFileHandleRecord, ProjectFileRecord, ProjectRecord, WindowWithFileSystemPicker } from './types';
import { deleteFile, getFile, getFiles, getFolderHandle, getProject, putFile, putFiles, removeFolderHandle, saveFolderHandle, saveProject } from './storage';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'js', 'mjs', 'cjs', 'jsx',
  'ts', 'tsx', 'json', 'jsonc', 'xml', 'svg', 'yaml', 'yml', 'toml', 'ini', 'env', 'gitignore',
  'sh', 'bash', 'zsh', 'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'lua',
  'sql', 'glsl', 'vert', 'frag', 'wgsl', 'shader', 'gml', 'gd', 'godot', 'scene', 'tscn', 'tres', 'gltf', 'obj', 'mtl',
  'properties', 'csv', 'log', 'xml', 'webmanifest', 'conf', 'cfg', 'makefile', 'dockerfile',
]);

const DEFAULT_IGNORED_FOLDERS = new Set(['.git', 'node_modules', '.next', '.nuxt', '.cache', '.turbo', 'dist', 'build', 'coverage', '.venv', 'venv']);

const MIME_BY_EXTENSION: Record<string, string> = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  ts: 'text/typescript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'text/plain', mtl: 'text/plain',
  wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', pdf: 'application/pdf',
};

function extensionOf(path: string): string {
  const name = path.split('/').pop() ?? path;
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase();
}

function mimeFor(path: string, fallback = ''): string {
  return fallback || MIME_BY_EXTENSION[extensionOf(path)] || 'application/octet-stream';
}

function looksText(file: File, path: string): boolean {
  if (TEXT_EXTENSIONS.has(extensionOf(path))) return true;
  if (file.type.startsWith('text/')) return true;
  return false;
}

function normalizePath(input: string): string {
  const parts: string[] = [];
  for (const part of input.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.' || part === '..') continue;
    parts.push(part);
  }
  return parts.join('/');
}

function makeRecord(projectId: string, path: string, kind: 'file' | 'directory', content: string | Blob, mimeType = 'application/octet-stream'): ProjectFileRecord {
  const normalized = normalizePath(path);
  return {
    projectId,
    path: normalized,
    kind,
    content,
    mimeType,
    size: kind === 'file' ? (typeof content === 'string' ? new Blob([content]).size : content.size) : 0,
    updatedAt: Date.now(),
  };
}

export function makeProjectRecord(name: string, source: 'local' | 'github' = 'local'): ProjectRecord {
  const now = Date.now();
  return { id: crypto.randomUUID(), name: name.trim() || 'Untitled project', createdAt: now, updatedAt: now, source };
}

export async function createBlankProject(name: string): Promise<ProjectRecord> {
  const project = makeProjectRecord(name);
  await saveProject(project);
  await putFiles([
    makeRecord(project.id, 'README.md', 'file', `# ${project.name}\n\nA local-first project created with Editor.\n`, 'text/markdown'),
    makeRecord(project.id, 'assets/.keep', 'file', '', 'text/plain'),
    makeRecord(project.id, 'scenes/.keep', 'file', '', 'text/plain'),
  ]);
  return project;
}

export async function createWebProject(name: string): Promise<ProjectRecord> {
  const project = makeProjectRecord(name);
  await saveProject(project);
  await putFiles([
    makeRecord(project.id, 'index.html', 'file', '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>' + project.name.replace(/[&<>"']/g, '') + '</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <main>\n    <h1>Hello from Editor</h1>\n    <p>Your project starts here.</p>\n  </main>\n  <script type="module" src="main.js"></script>\n</body>\n</html>\n', 'text/html'),
    makeRecord(project.id, 'style.css', 'file', 'body {\n  margin: 0;\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  background: #10141d;\n  color: #eef3ff;\n  font: 16px system-ui, sans-serif;\n}\n', 'text/css'),
    makeRecord(project.id, 'main.js', 'file', "const heading = document.querySelector('h1');\nheading?.addEventListener('click', () => {\n  heading.textContent = 'It works!';\n});\n", 'text/javascript'),
    makeRecord(project.id, 'README.md', 'file', `# ${project.name}\n\nA browser-ready project created with Editor.\n`, 'text/markdown'),
    makeRecord(project.id, 'assets/.keep', 'file', '', 'text/plain'),
  ]);
  return project;
}

export async function createGameProject(name: string): Promise<ProjectRecord> {
  const project = makeProjectRecord(name);
  await saveProject(project);
  const starterScene = JSON.stringify({ version: 1, objects: [] }, null, 2);
  await putFiles([
    makeRecord(project.id, 'README.md', 'file', `# ${project.name}\n\nA browser game project created with Editor.\n`, 'text/markdown'),
    makeRecord(project.id, 'index.html', 'file', '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Game preview</title>\n</head>\n<body>\n  <canvas id="game" width="960" height="540"></canvas>\n  <script type="module" src="src/main.js"></script>\n</body>\n</html>\n', 'text/html'),
    makeRecord(project.id, 'src/main.js', 'file', "const canvas = document.querySelector('#game');\nconst context = canvas?.getContext('2d');\nif (context && canvas) {\n  context.fillStyle = '#151d2e';\n  context.fillRect(0, 0, canvas.width, canvas.height);\n  context.fillStyle = '#e7efff';\n  context.font = '28px system-ui';\n  context.fillText('Your game starts here', 32, 56);\n}\n", 'text/javascript'),
    makeRecord(project.id, 'scenes/main.scene.json', 'file', starterScene, 'application/json'),
    makeRecord(project.id, 'assets/.keep', 'file', '', 'text/plain'),
  ]);
  return project;
}

export async function createFile(projectId: string, path: string, content = ''): Promise<ProjectFileRecord> {
  const normalized = normalizePath(path);
  if (!normalized) throw new Error('File name cannot be empty.');
  const file = makeRecord(projectId, normalized, 'file', content, mimeFor(normalized));
  await putFile(file);
  await touchProject(projectId);
  return file;
}

export async function createDirectory(projectId: string, path: string): Promise<ProjectFileRecord> {
  const normalized = normalizePath(path);
  if (!normalized) throw new Error('Folder name cannot be empty.');
  const folder = makeRecord(projectId, normalized, 'directory', '');
  await putFile(folder);
  await touchProject(projectId);
  return folder;
}

export async function saveTextFile(projectId: string, path: string, content: string): Promise<void> {
  // Read only this file's metadata. Scanning every project record on each editor
  // autosave would make typing progressively slower in large workspaces.
  const existing = await getFile(projectId, path);
  await putFile(makeRecord(projectId, path, 'file', content, existing?.mimeType || mimeFor(path)));
  await touchProject(projectId);
}

async function touchProject(projectId: string): Promise<void> {
  const project = await getProject(projectId);
  if (project) await saveProject({ ...project, updatedAt: Date.now() });
}

export async function importFilesIntoProject(projectId: string, sourceFiles: File[]): Promise<string[]> {
  if (!sourceFiles.length) return [];
  const existing = new Set((await getFiles(projectId, { hydrate: false })).map((file) => file.path));
  const records: ProjectFileRecord[] = [];
  for (const source of sourceFiles) {
    const path = normalizePath(source.webkitRelativePath || source.name);
    if (!path) continue;
    if (existing.has(path)) throw new Error(`“${path}” already exists in this project. Rename or remove the existing file before importing.`);
    const text = TEXT_EXTENSIONS.has(extensionOf(path)) && source.size < 20 * 1024 * 1024;
    const content = text ? await source.text() : source;
    records.push(makeRecord(projectId, path, 'file', content, mimeFor(path, source.type)));
    existing.add(path);
  }
  await putFiles(records);
  await touchProject(projectId);
  return records.map((file) => file.path);
}

export async function importZip(file: File): Promise<ProjectRecord> {
  const entries = await readZipInWorker(file);
  const baseName = file.name.replace(/\.zip$/i, '') || 'Imported project';
  const project = makeProjectRecord(baseName);
  await saveProject(project);
  const records: ProjectFileRecord[] = [];
  for (const entry of entries) {
    const path = normalizePath(entry.path);
    if (!path) continue;
    if (entry.directory) {
      records.push(makeRecord(project.id, path, 'directory', ''));
      continue;
    }
    const blob = entry.content ?? new Blob();
    const mimeType = mimeFor(path, blob.type);
    const text = TEXT_EXTENSIONS.has(extensionOf(path)) && blob.size < 20 * 1024 * 1024;
    records.push(makeRecord(project.id, path, 'file', text ? await blob.text() : blob, mimeType));
  }
  await putFiles(records);
  return project;
}

export async function loadProjectFile(projectId: string, path: string): Promise<ProjectFileRecord> {
  const stored = await getFile(projectId, path);
  if (!stored) throw new Error(`File not found: ${path}`);
  if (!stored.external) return stored;
  const linked = await getFolderHandle(projectId);
  if (!linked) throw new Error(`The original folder for “${path}” is no longer connected.`);
  const permissionOptions = { mode: 'read' as const };
  let permission = await linked.handle.queryPermission?.(permissionOptions);
  if (permission !== 'granted') permission = await linked.handle.requestPermission?.(permissionOptions);
  if (permission !== 'granted') throw new Error('Folder read permission was not granted.');
  const segments = path.split('/').filter(Boolean);
  let parent = linked.handle;
  for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
  const handle = await parent.getFileHandle(segments.at(-1)!);
  const file = await handle.getFile();
  const content = looksText(file, path) && file.size < 20 * 1024 * 1024 ? await file.text() : file;
  return { ...stored, content, mimeType: mimeFor(path, file.type), size: file.size, external: false };
}

export async function exportProjectZip(projectId: string): Promise<Blob> {
  const project = await getProject(projectId);
  if (!project) throw new Error('Project could not be found.');
  const files = await getFiles(projectId, { hydrate: false });
  const archiveFiles: Array<{ path: string; kind: 'file' | 'directory'; content: string | Blob }> = [];
  for (const file of files) {
    if (file.kind === 'directory') {
      archiveFiles.push({ path: file.path, kind: 'directory', content: '' });
      continue;
    }
    const loaded = file.external
      ? await loadProjectFile(projectId, file.path)
      : await getFile(projectId, file.path);
    if (loaded) archiveFiles.push({ path: file.path, kind: 'file', content: loaded.content });
  }
  return writeZipInWorker(archiveFiles);
}

/**
 * Index a connected directory without loading file contents into memory.
 * File metadata is read from File objects, while bytes are fetched only when
 * the user opens a file, exports the project, or saves it elsewhere.
 */
async function importDirectoryContents(projectId: string, root: EditorDirectoryHandle): Promise<ProjectFileRecord[]> {
  const records: ProjectFileRecord[] = [];
  const pending: Array<{ directory: EditorDirectoryHandle; prefix: string }> = [{ directory: root, prefix: '' }];

  while (pending.length) {
    const current = pending.pop()!;
    for await (const [name, entry] of current.directory.entries()) {
      if (entry.kind === 'directory' && DEFAULT_IGNORED_FOLDERS.has(name)) continue;
      const path = normalizePath(current.prefix ? `${current.prefix}/${name}` : name);
      if (!path) continue;

      if (entry.kind === 'directory') {
        records.push({ ...makeRecord(projectId, path, 'directory', ''), external: true });
        pending.push({ directory: entry, prefix: path });
        continue;
      }

      const metadata = await entry.getFile();
      records.push({
        ...makeRecord(projectId, path, 'file', '', mimeFor(path, metadata.type)),
        size: metadata.size,
        updatedAt: metadata.lastModified || Date.now(),
        external: true,
      });
    }
  }
  return records;
}

export async function openFolderAsProject(): Promise<ProjectRecord> {
  const pickerWindow = window as unknown as WindowWithFileSystemPicker;
  if (!pickerWindow.showDirectoryPicker) throw new Error('Direct folder access is not supported in this browser. Try the latest ChromeOS version of Chrome, or import a ZIP instead.');
  const handle = await pickerWindow.showDirectoryPicker({ mode: 'readwrite' });
  const project = makeProjectRecord(handle.name);
  project.rootLabel = handle.name;
  const records = await importDirectoryContents(project.id, handle);
  await saveProject(project);
  await putFiles(records);
  const handleRecord: ProjectFileHandleRecord = { projectId: project.id, handle, label: handle.name, connectedAt: Date.now() };
  await saveFolderHandle(handleRecord);
  return project;
}

async function ensureWritePermission(handle: EditorDirectoryHandle): Promise<boolean> {
  const options = { mode: 'readwrite' as const };
  let permission = await handle.queryPermission?.(options);
  if (permission !== 'granted') permission = await handle.requestPermission?.(options);
  return permission === 'granted';
}

export async function saveProjectToFolder(projectId: string): Promise<void> {
  const record = await getFolderHandle(projectId);
  if (!record) throw new Error('No Chromebook folder is connected to this project. Use Export ZIP, or open a folder first.');
  const allowed = await ensureWritePermission(record.handle);
  if (!allowed) throw new Error('Folder write permission was not granted.');
  const files = await getFiles(projectId, { hydrate: false });
  for (const deletedPath of record.deletedPaths ?? []) {
    const segments = deletedPath.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    try {
      for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
      await parent.removeEntry(segments.at(-1)!);
    } catch (error) {
      // Missing files are already in the desired state. Other permission and I/O
      // errors must stop the sync so the tombstone is retained for a retry.
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
    }
  }
  for (const file of files) {
    if (file.external) continue; // An unchanged local file is already in the linked folder.
    const segments = file.path.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment, { create: true });
    if (file.kind === 'directory') {
      await parent.getDirectoryHandle(segments.at(-1)!, { create: true });
      continue;
    }
    const loaded = await getFile(projectId, file.path);
    if (!loaded) continue;
    const output = await parent.getFileHandle(segments.at(-1)!, { create: true });
    const writable = await output.createWritable();
    await writable.write(loaded.content);
    await writable.close();
  }
  if (record.deletedPaths?.length) await saveFolderHandle({ ...record, deletedPaths: [] });
}

/** Delete a project file and remember the path for the next explicit folder save. */
export async function deleteProjectFile(projectId: string, path: string): Promise<void> {
  const linked = await getFolderHandle(projectId);
  if (linked) {
    const deletedPaths = new Set(linked.deletedPaths ?? []);
    deletedPaths.add(path);
    await saveFolderHandle({ ...linked, deletedPaths: [...deletedPaths] });
  }
  await deleteFile(projectId, path);
  await touchProject(projectId);
}

export async function disconnectFolder(projectId: string): Promise<void> {
  await removeFolderHandle(projectId);
}

export async function hasConnectedFolder(projectId: string): Promise<boolean> {
  return Boolean(await getFolderHandle(projectId));
}

export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
