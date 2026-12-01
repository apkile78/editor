import { readZipInWorker, writeZipInWorker } from './archive';
import type { EditorDirectoryHandle, ProjectFileHandleRecord, ProjectFileRecord, ProjectOperationEntry, ProjectRecord, WindowWithFileSystemPicker } from './types';
import { createFileVersion, deleteFile, deleteFiles, deleteProject as deleteStoredProject, getFile, getFiles, getFolderHandle, getProject, getProjectOperationHistory, putFile, putFiles, recordProjectOperation, removeFolderHandle, replaceProjectFileSnapshot, saveFolderHandle, saveProject, saveProjectOperationHistory, moveFileRecords, recordTextEdit } from './storage';
import { isIgnoredPath, parseIgnoreFile } from './ignore';
import { createProjectArchiveManifest, validateProjectArchiveEntries } from './project-interchange';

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
  wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
  avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject', pdf: 'application/pdf',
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
  const gameScene = JSON.stringify({
    version: 1, width: 960, height: 540, background: '#151d2e', fps: 24, duration: 120,
    objects: [
      { id: 'starter-ground', name: 'Tile Ground', type: 'tilemap', x: 64, y: 420, width: 832, height: 64, rotation: 0, opacity: 1, color: '#668b55', visible: true, locked: false, bodyType: 'static', solid: true, tileSize: 32, tileColumns: 26, tileRows: 2, tiles: Array(52).fill(0), tilePalette: ['#668b55', '#a7c77b', '#6d758a', '#b98156'] },
      { id: 'starter-player', name: 'Player', type: 'rectangle', x: 190, y: 302, width: 66, height: 100, rotation: 0, opacity: 1, color: '#78a8ee', visible: true, locked: false, bodyType: 'dynamic', solid: true, controls: true, gravityScale: 1, moveSpeed: 260, jumpSpeed: 560, scriptPath: 'scripts/player.js' },
      { id: 'starter-title', name: 'Scene Title', type: 'text', x: 285, y: 95, width: 390, height: 58, rotation: 0, opacity: 1, color: '#e8f0ff', text: 'Your game starts here', fontSize: 34, visible: true, locked: false },
    ],
    keyframes: [
      { id: 'starter-title-a', objectId: 'starter-title', frame: 1, x: 285, y: 95, rotation: 0, opacity: 1 },
      { id: 'starter-title-b', objectId: 'starter-title', frame: 60, x: 285, y: 84, rotation: 0, opacity: 0.72 },
      { id: 'starter-title-c', objectId: 'starter-title', frame: 120, x: 285, y: 95, rotation: 0, opacity: 1 },
    ],
  }, null, 2);
  await putFiles([
    makeRecord(project.id, 'README.md', 'file', `# ${project.name}\n\nA browser game project created with Editor.\n`, 'text/markdown'),
    makeRecord(project.id, 'index.html', 'file', '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Game preview</title>\n</head>\n<body>\n  <canvas id="game" width="960" height="540"></canvas>\n  <script type="module" src="src/main.js"></script>\n</body>\n</html>\n', 'text/html'),
    makeRecord(project.id, 'src/main.js', 'file', "const canvas = document.querySelector('#game');\nconst context = canvas?.getContext('2d');\nif (context && canvas) {\n  context.fillStyle = '#151d2e';\n  context.fillRect(0, 0, canvas.width, canvas.height);\n  context.fillStyle = '#e7efff';\n  context.font = '28px system-ui';\n  context.fillText('Your game starts here', 32, 56);\n}\n", 'text/javascript'),
    makeRecord(project.id, 'scenes/main.scene.json', 'file', starterScene, 'application/json'),
    makeRecord(project.id, 'scenes/game.scene.json', 'file', gameScene, 'application/json'),
    makeRecord(project.id, 'scripts/player.js', 'file', `// Runs in Editor's isolated game sandbox.
// Available hooks: onStart(game, entity), onUpdate(game, entity, dt),
// onKeyDown(game, entity, key), and onKeyUp(game, entity, key).
function onStart(game, entity) {
  game.log('Ready! Move with A/D or the arrow keys. Jump with Space.');
}

function onKeyDown(game, entity, key) {
  if (key.toLowerCase() === 'q') entity.color = '#a78bfa';
  if (key.toLowerCase() === 'e') entity.color = '#78a8ee';
}
`, 'text/javascript'),
    makeRecord(project.id, 'assets/.keep', 'file', '', 'text/plain'),
  ]);
  return project;
}

/**
 * Duplicate a project into an independent local copy.
 * Connected-folder files are materialized from their current source bytes;
 * the duplicate never inherits the original directory handle or sync queue.
 */
export async function duplicateProject(projectId: string, requestedName?: string): Promise<ProjectRecord> {
  const sourceProject = await getProject(projectId);
  if (!sourceProject) throw new Error('The project to duplicate could not be found.');
  const name = requestedName?.trim() || `${sourceProject.name} copy`;
  const duplicate = makeProjectRecord(name);
  const files = await getFiles(projectId, { hydrate: false });
  await saveProject(duplicate);
  try {
    for (const metadata of files) {
      if (metadata.kind === 'directory') {
        await putFile({
          ...metadata,
          projectId: duplicate.id,
          content: '',
          external: false,
          externalSourcePath: undefined,
          externalBaseline: undefined,
          externalChanged: undefined,
          updatedAt: Date.now(),
        });
        continue;
      }
      const loaded = metadata.external
        ? await loadProjectFile(projectId, metadata.path)
        : await getFile(projectId, metadata.path);
      if (!loaded) throw new Error(`Could not read “${metadata.path}” while duplicating the project.`);
      const content = loaded.content instanceof Blob
        ? loaded.content.slice(0, loaded.content.size, loaded.content.type)
        : loaded.content;
      await putFile({
        ...loaded,
        projectId: duplicate.id,
        content,
        external: false,
        externalSourcePath: undefined,
        externalBaseline: undefined,
        externalChanged: undefined,
        updatedAt: Date.now(),
      });
    }
    return duplicate;
  } catch (error) {
    await deleteStoredProject(duplicate.id).catch(() => undefined);
    throw error;
  }
}

export async function createFile(projectId: string, path: string, content = ''): Promise<ProjectFileRecord> {
  const normalized = normalizePath(path);
  if (!normalized) throw new Error('File name cannot be empty.');
  const existingPaths = await getFiles(projectId, { hydrate: false });
  if (existingPaths.some((file) => file.path === normalized || file.path.startsWith(`${normalized}/`))) throw new Error(`A project item already exists at “${normalized}”.`);
  const file = makeRecord(projectId, normalized, 'file', content, mimeFor(normalized));
  await putFile(file);
  await touchProject(projectId);
  return file;
}

export async function createDirectory(projectId: string, path: string): Promise<ProjectFileRecord> {
  const normalized = normalizePath(path);
  if (!normalized) throw new Error('Folder name cannot be empty.');
  if ((await getFiles(projectId, { hydrate: false })).some((file) => file.path === normalized || file.path.startsWith(`${normalized}/`))) throw new Error(`A project item already exists at “${normalized}”.`);
  const folder = makeRecord(projectId, normalized, 'directory', '');
  await putFile(folder);
  await touchProject(projectId);
  return folder;
}

export async function saveTextFile(projectId: string, path: string, content: string, previousContent?: string): Promise<void> {
  // Read only this file's metadata. Scanning every project record on each editor
  // autosave would make typing progressively slower in large workspaces.
  const existing = await getFile(projectId, path);
  const beforeContent = existing?.external
    ? previousContent
    : typeof existing?.content === 'string' ? existing.content : previousContent;
  const next = makeRecord(projectId, path, 'file', content, existing?.mimeType || mimeFor(path));
  if (existing?.externalBaseline) next.externalBaseline = existing.externalBaseline;
  if (existing?.externalSourcePath) next.externalSourcePath = existing.externalSourcePath;
  // A connected file is indexed lazily, so its first local edit supplies the
  // original text explicitly instead of snapshotting an empty metadata stub.
  if (existing?.external && beforeContent !== undefined && beforeContent !== content) {
    await createFileVersion(projectId, path, beforeContent);
  }
  await putFile(next);
  if (beforeContent !== undefined && beforeContent !== content) {
    await recordTextEdit(projectId, path, beforeContent, content).catch((error) => {
      // Text saving must remain reliable even if the optional undo stack hits quota.
      console.warn('The document was saved, but its undo entry could not be stored.', error);
    });
  }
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
  const validated = await validateProjectArchiveEntries(await readZipInWorker(file));
  const entries = validated.entries;
  const baseName = validated.projectName || file.name.replace(/\.zip$/i, '') || 'Imported project';
  const project = makeProjectRecord(baseName);
  await saveProject(project);
  const records: ProjectFileRecord[] = [];
  try {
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
  } catch (error) {
    await deleteStoredProject(project.id).catch(() => undefined);
    throw error;
  }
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
  const sourcePath = stored.externalSourcePath ?? path;
  const segments = sourcePath.split('/').filter(Boolean);
  let parent = linked.handle;
  for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
  const handle = await parent.getFileHandle(segments.at(-1)!);
  const file = await handle.getFile();
  const content = looksText(file, sourcePath) && file.size < 20 * 1024 * 1024 ? await file.text() : file;
  const externalBaseline = { size: file.size, lastModified: file.lastModified };
  const externalChanged = Boolean(stored.externalBaseline && (stored.externalBaseline.size !== file.size || stored.externalBaseline.lastModified !== file.lastModified));
  if (externalChanged || !stored.externalBaseline) {
    // The user has now seen the current external copy, so future conflict checks
    // should compare against this newly observed baseline.
    await putFile({ ...stored, size: file.size, updatedAt: file.lastModified || Date.now(), externalBaseline });
  }
  return { ...stored, content, mimeType: mimeFor(path, stored.mimeType || file.type), size: file.size, updatedAt: file.lastModified || stored.updatedAt, external: false, externalBaseline, externalChanged };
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
    if (file.path === '.editor/project-manifest.json') continue;
    const loaded = file.external
      ? await loadProjectFile(projectId, file.path)
      : await getFile(projectId, file.path);
    if (loaded) archiveFiles.push({ path: file.path, kind: 'file', content: loaded.content });
  }
  if (!archiveFiles.some(file => file.path === '.editor')) archiveFiles.push({ path: '.editor', kind: 'directory', content: '' });
  const manifest = await createProjectArchiveManifest(project.name, archiveFiles.map(file => ({
    ...file,
    mimeType: files.find(item => item.path === file.path)?.mimeType,
  })));
  archiveFiles.push({ path: '.editor/project-manifest.json', kind: 'file', content: JSON.stringify(manifest, null, 2) });
  return writeZipInWorker(archiveFiles);
}

/**
 * Index a connected directory without loading file contents into memory.
 * File metadata is read from File objects, while bytes are fetched only when
 * the user opens a file, exports the project, or saves it elsewhere.
 */
async function importDirectoryContents(projectId: string, root: EditorDirectoryHandle): Promise<ProjectFileRecord[]> {
  const records: ProjectFileRecord[] = [];
  let ignoreRules = [] as ReturnType<typeof parseIgnoreFile>;
  try {
    const ignoreHandle = await root.getFileHandle('.gitignore');
    ignoreRules = parseIgnoreFile(await (await ignoreHandle.getFile()).text());
  } catch { /* A missing .gitignore is normal. */ }
  const pending: Array<{ directory: EditorDirectoryHandle; prefix: string }> = [{ directory: root, prefix: '' }];

  while (pending.length) {
    const current = pending.pop()!;
    for await (const [name, entry] of current.directory.entries()) {
      if (entry.kind === 'directory' && DEFAULT_IGNORED_FOLDERS.has(name)) continue;
      const path = normalizePath(current.prefix ? `${current.prefix}/${name}` : name);
      if (!path) continue;
      if (isIgnoredPath(path, entry.kind === 'directory', ignoreRules)) continue;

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
        externalBaseline: { size: metadata.size, lastModified: metadata.lastModified },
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

export class FolderSyncConflictError extends Error {
  constructor(readonly paths: string[]) {
    super(`Save cancelled because ${paths.length} connected file(s) changed or disappeared outside Editor.`);
    this.name = 'FolderSyncConflictError';
  }
}

/** Resolve a changed file or an externally changed file that was queued for deletion. */
export async function resolveFolderConflict(
  projectId: string,
  path: string,
  resolution: 'keep-editor' | 'use-folder' | 'keep-folder' | 'delete-folder',
): Promise<void> {
  const linked = await getFolderHandle(projectId);
  if (!linked) throw new Error('The connected folder is no longer available.');
  if (resolution === 'keep-folder' || resolution === 'delete-folder') {
    const skipped = new Set(linked.skippedDeletionPaths ?? []);
    const forced = new Set(linked.forcedDeletionPaths ?? []);
    if (resolution === 'keep-folder') {
      skipped.add(path);
      forced.delete(path);
    } else {
      forced.add(path);
      skipped.delete(path);
    }
    await saveFolderHandle({ ...linked, skippedDeletionPaths: [...skipped], forcedDeletionPaths: [...forced] });
    return;
  }
  const stored = await getFile(projectId, path);
  if (!stored || stored.kind !== 'file') throw new Error(`File not found in project: ${path}`);
  const permissionOptions = { mode: 'read' as const };
  let permission = await linked.handle.queryPermission?.(permissionOptions);
  if (permission !== 'granted') permission = await linked.handle.requestPermission?.(permissionOptions);
  if (permission !== 'granted') throw new Error('Folder read permission was not granted.');
  const sourcePath = stored.externalSourcePath ?? path;
  const segments = sourcePath.split('/').filter(Boolean);
  let parent = linked.handle;
  try {
    for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
    const sourceHandle = await parent.getFileHandle(segments.at(-1)!);
    const source = await sourceHandle.getFile();
    const baseline = { size: source.size, lastModified: source.lastModified };
    // A moved file is represented at its destination in Editor while its
    // original source is also queued for deletion. Once the user resolves this
    // source conflict, carry the newly observed baseline into that deletion
    // record so the same conflict is not raised a second time.
    const updatedDeletionBaselines = (linked.deletedFileBaselines ?? []).map((item) =>
      item.path === sourcePath ? { ...item, ...baseline } : item,
    );
    if (updatedDeletionBaselines.some((item, index) => item !== linked.deletedFileBaselines?.[index])) {
      await saveFolderHandle({ ...linked, deletedFileBaselines: updatedDeletionBaselines });
    }
    if (resolution === 'use-folder') {
      if (typeof stored.content === 'string' && !stored.external && stored.content) {
        await createFileVersion(projectId, path, stored.content, { force: true, reason: 'manual' });
      }
      // Keep the source lazy: subsequent opens read the folder's selected copy.
      await putFile({ ...stored, content: '', size: source.size, updatedAt: source.lastModified || Date.now(), external: true, externalBaseline: baseline });
      return;
    }
    if (stored.external) {
      throw new Error('Editor has no saved local copy of this file yet. Use the folder copy, or open and save a local copy before resolving this conflict.');
    }
    await putFile({ ...stored, external: false, externalBaseline: baseline });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      if (resolution === 'use-folder') throw new Error(`“${path}” no longer exists in the connected folder.`);
      if (stored.external) throw new Error(`“${path}” was removed from the folder and Editor has no local copy to preserve.`);
      await putFile({ ...stored, external: false, externalBaseline: undefined, externalSourcePath: undefined });
      return;
    }
    throw error;
  }
}

export async function saveProjectToFolder(projectId: string): Promise<string[]> {
  const record = await getFolderHandle(projectId);
  if (!record) throw new Error('No Chromebook folder is connected to this project. Use Export ZIP, or open a folder first.');
  const allowed = await ensureWritePermission(record.handle);
  if (!allowed) throw new Error('Folder write permission was not granted.');
  const files = await getFiles(projectId, { hydrate: false });

  // Preflight every locally changed connected file before writing anything. This
  // keeps a concurrent edit in the Chromebook folder from being silently lost.
  const conflicts: string[] = [];
  for (const file of files) {
    if (file.kind !== 'file' || (file.external && !file.externalSourcePath)) continue;
    const sourcePath = file.externalSourcePath ?? file.path;
    const segments = sourcePath.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    try {
      for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
      const source = await parent.getFileHandle(segments.at(-1)!);
      const current = await source.getFile();
      if (!file.externalBaseline || current.size !== file.externalBaseline.size || current.lastModified !== file.externalBaseline.lastModified) conflicts.push(file.path);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        if (file.externalBaseline) conflicts.push(file.path);
        // A new local file may legitimately have no target yet, including when
        // one or more parent directories still need to be created.
      }
      else throw error;
    }
  }

  // Deletions have their own captured baseline because the local file record is
  // already gone. Never recursively remove a folder: ignored or unindexed files
  // may have appeared there since the project was opened.
  const skippedDeletes = new Set(record.skippedDeletionPaths ?? []);
  const forcedDeletes = new Set(record.forcedDeletionPaths ?? []);
  for (const baseline of record.deletedFileBaselines ?? []) {
    if (skippedDeletes.has(baseline.path) || forcedDeletes.has(baseline.path)) continue;
    const segments = baseline.path.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    try {
      for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
      const source = await parent.getFileHandle(segments.at(-1)!);
      const current = await source.getFile();
      if (current.size !== baseline.size || current.lastModified !== baseline.lastModified) conflicts.push(baseline.path);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        // It is already absent, so there is nothing left to delete.
      } else throw error;
    }
  }
  if (conflicts.length) throw new FolderSyncConflictError([...new Set(conflicts)]);

  // Write moved external files before deleting their old paths. Their source
  // bytes are read lazily one file at a time, so a folder rename doesn't need
  // to load the whole project into memory.
  for (const file of files) {
    if (file.external && !file.externalSourcePath) continue;
    const segments = file.path.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment, { create: true });
    if (file.kind === 'directory') {
      await parent.getDirectoryHandle(segments.at(-1)!, { create: true });
      if (file.external || file.externalSourcePath) {
        await putFile({ ...file, external: false, externalSourcePath: undefined });
      }
      continue;
    }
    const loaded = file.externalSourcePath
      ? await loadProjectFile(projectId, file.path)
      : await getFile(projectId, file.path);
    if (!loaded) continue;
    const output = await parent.getFileHandle(segments.at(-1)!, { create: true });
    const writable = await output.createWritable();
    await writable.write(loaded.content);
    await writable.close();
    const savedMetadata = await output.getFile();
    if (typeof loaded.content === 'string') {
      await putFile({ ...file, external: false, externalSourcePath: undefined, externalBaseline: { size: savedMetadata.size, lastModified: savedMetadata.lastModified }, content: loaded.content, size: savedMetadata.size, updatedAt: savedMetadata.lastModified || Date.now() });
    } else {
      await putFile({ ...file, external: false, externalSourcePath: undefined, externalBaseline: { size: savedMetadata.size, lastModified: savedMetadata.lastModified }, content: loaded.content, size: savedMetadata.size, updatedAt: savedMetadata.lastModified || Date.now() });
    }
  }

  // Delete queued external files only after the preflight has checked each
  // captured size/mtime baseline. A user can explicitly preserve or remove a
  // changed file through the conflict dialog.
  let preservedChanges = 0;
  for (const baseline of record.deletedFileBaselines ?? []) {
    if (skippedDeletes.has(baseline.path)) { preservedChanges += 1; continue; }
    const segments = baseline.path.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    try {
      for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
      await parent.removeEntry(segments.at(-1)!);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
    }
  }

  // Remove directories deepest-first and non-recursively. If a folder contains
  // ignored, unindexed, or newly added data, leave it in place rather than
  // destroying that data as part of a recursive delete.
  const retainedDirectories: string[] = [];
  for (const directoryPath of [...new Set(record.deletedDirectories ?? [])].sort((a, b) => b.length - a.length)) {
    if (files.some((file) => file.path === directoryPath || file.path.startsWith(`${directoryPath}/`))) continue;
    const segments = directoryPath.split('/').filter(Boolean);
    if (!segments.length) continue;
    let parent = record.handle;
    try {
      for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
      await parent.removeEntry(segments.at(-1)!);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') continue;
      if (error instanceof DOMException && error.name === 'InvalidModificationError') {
        retainedDirectories.push(directoryPath);
        continue;
      }
      throw error;
    }
  }
  await saveFolderHandle({
    ...record,
    deletedPaths: [],
    deletedFileBaselines: [],
    deletedDirectories: [],
    skippedDeletionPaths: [],
    forcedDeletionPaths: [],
  });
  if (preservedChanges || retainedDirectories.length) {
    const notes = [
      preservedChanges ? `${preservedChanges} changed folder file(s) were kept` : '',
      retainedDirectories.length ? `${retainedDirectories.length} folder(s) still contain untracked files and were left in place` : '',
    ].filter(Boolean);
    return notes;
  }
  return [];
}

async function queueExternalDeletion(
  linked: ProjectFileHandleRecord,
  affected: ProjectFileRecord[],
  isDirectory: boolean,
  rootPath: string,
): Promise<void> {
  const baselines = new Map((linked.deletedFileBaselines ?? []).map((item) => [item.path, item]));
  const newlyQueuedPaths = new Set<string>();
  for (const file of affected) {
    if (file.kind !== 'file' || !file.externalBaseline) continue;
    const externalPath = file.externalSourcePath ?? file.path;
    baselines.set(externalPath, { path: externalPath, ...file.externalBaseline });
    newlyQueuedPaths.add(externalPath);
  }
  const directories = new Set(linked.deletedDirectories ?? []);
  if (isDirectory) {
    directories.add(rootPath);
    for (const file of affected) {
      const originalPath = file.externalSourcePath ?? file.path;
      if (file.kind === 'directory') directories.add(originalPath);
      const parts = originalPath.split('/');
      for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join('/'));
    }
  }
  // Reset a decision only if the same external file is queued for deletion again.
  await saveFolderHandle({
    ...linked,
    deletedFileBaselines: [...baselines.values()],
    deletedDirectories: [...directories],
    skippedDeletionPaths: (linked.skippedDeletionPaths ?? []).filter((path) => !newlyQueuedPaths.has(path)),
    forcedDeletionPaths: (linked.forcedDeletionPaths ?? []).filter((path) => !newlyQueuedPaths.has(path)),
  });
}

/** Rename a project without changing its identity or file contents. */
export async function renameProject(projectId: string, name: string): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Project name cannot be empty.');
  if (cleanName.length > 80) throw new Error('Project names must be 80 characters or fewer.');
  const project = await getProject(projectId);
  if (!project) throw new Error('Project could not be found.');
  await saveProject({ ...project, name: cleanName, updatedAt: Date.now() });
}

/** Rename or move a file/folder. Folder operations include every descendant. */
export async function moveProjectPath(projectId: string, sourcePath: string, destinationPath: string): Promise<void> {
  const source = normalizePath(sourcePath);
  const destination = normalizePath(destinationPath);
  if (!source || !destination) throw new Error('Both source and destination paths are required.');
  if (source === destination) return;
  if (destination.startsWith(`${source}/`)) throw new Error('A folder cannot be moved inside itself.');
  const files = await getFiles(projectId, { hydrate: false });
  const explicitSource = files.find((file) => file.path === source);
  const isImplicitDirectory = !explicitSource && files.some((file) => file.path.startsWith(`${source}/`));
  const sourceRecord = explicitSource ?? (isImplicitDirectory ? { kind: 'directory' as const } : undefined);
  if (!sourceRecord) throw new Error(`Project item not found: ${source}`);
  const affected = files.filter((file) => file.path === source || (sourceRecord.kind === 'directory' && file.path.startsWith(`${source}/`)));
  const pathMap = new Map(affected.map((file) => [file.path, `${destination}${file.path.slice(source.length)}`]));
  const destinations = new Set(pathMap.values());
  for (const file of files) {
    if (!pathMap.has(file.path) && destinations.has(file.path)) throw new Error(`A project item already exists at “${file.path}”.`);
  }
  const linked = await getFolderHandle(projectId);
  if (linked) {
    await queueExternalDeletion(linked, affected, sourceRecord.kind === 'directory' || isImplicitDirectory, source);
  }
  await moveFileRecords(projectId, pathMap);
  await touchProject(projectId);
}

/** Capture one operation's before/after file records for bounded local-only undo/redo. */
export async function recordFileOperation(
  projectId: string,
  label: string,
  before: ProjectFileRecord[],
  after: ProjectFileRecord[],
  options: { pathMap?: Record<string, string> } = {},
): Promise<boolean> {
  const paths = [...new Set([...before, ...after].map((file) => file.path))];
  if (!paths.length) return false;
  const entry: ProjectOperationEntry = {
    id: crypto.randomUUID(), label, createdAt: Date.now(), kind: options.pathMap ? 'move' : 'snapshot',
    paths, before, after, pathMap: options.pathMap,
  };
  return recordProjectOperation(projectId, entry);
}

/** Apply the newest structural file operation. Caller must ensure no folder handle is connected. */
export async function applyFileOperation(projectId: string, direction: 'undo' | 'redo'): Promise<ProjectOperationEntry | undefined> {
  const history = await getProjectOperationHistory(projectId);
  const source = direction === 'undo' ? history.undo : history.redo;
  const entry = source.at(-1);
  if (!entry) return undefined;
  const expected = direction === 'undo' ? entry.after : entry.before;
  const replacement = direction === 'undo' ? entry.before : entry.after;
  let pathMap: Record<string, string> | undefined;
  if (entry.pathMap) {
    pathMap = {};
    for (const [from, to] of Object.entries(entry.pathMap)) pathMap[direction === 'undo' ? to : from] = direction === 'undo' ? from : to;
  }
  await replaceProjectFileSnapshot(projectId, entry.paths, expected, replacement, pathMap);
  const latest = await getProjectOperationHistory(projectId);
  const latestSource = direction === 'undo' ? latest.undo : latest.redo;
  if (latestSource.at(-1)?.id !== entry.id) throw new Error('File-operation history changed while the action was being applied.');
  const remaining = latestSource.slice(0, -1);
  const moved = direction === 'undo'
    ? { ...latest, undo: remaining, redo: [...latest.redo, entry] }
    : { ...latest, redo: remaining, undo: [...latest.undo, entry] };
  await saveProjectOperationHistory(moved);
  return entry;
}

/** Delete a file or an entire folder tree from the local project. */
export async function deleteProjectPath(projectId: string, path: string): Promise<string[]> {
  const normalized = normalizePath(path);
  const files = await getFiles(projectId, { hydrate: false });
  const explicitTarget = files.find((file) => file.path === normalized);
  const isImplicitDirectory = !explicitTarget && files.some((file) => file.path.startsWith(`${normalized}/`));
  const target = explicitTarget ?? (isImplicitDirectory ? { kind: 'directory' as const } : undefined);
  if (!target) throw new Error(`Project item not found: ${normalized}`);
  const affected = files.filter((file) => file.path === normalized || (target.kind === 'directory' && file.path.startsWith(`${normalized}/`)));
  const linked = await getFolderHandle(projectId);
  if (linked) {
    await queueExternalDeletion(linked, affected, target.kind === 'directory' || isImplicitDirectory, normalized);
  }
  await deleteFiles(projectId, affected.map((file) => file.path));
  await touchProject(projectId);
  return affected.map((file) => file.path);
}

/** Delete a project file and remember the path for the next explicit folder save. */
export async function deleteProjectFile(projectId: string, path: string): Promise<void> {
  const linked = await getFolderHandle(projectId);
  if (linked) {
    const files = await getFiles(projectId, { hydrate: false });
    const target = files.find((file) => file.path === path);
    if (target) await queueExternalDeletion(linked, [target], false, path);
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
