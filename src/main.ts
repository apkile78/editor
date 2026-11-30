import './styles.css';
import { mountShell } from './ui/shell';
import { CodeEditor } from './editors/code-editor';
import { AssetRegistry } from './core/asset-registry';
import { ThreeWorkshop } from './viewport/three-workshop';
import type { ProjectFileRecord, ProjectRecord, SceneDocument, SceneObjectRecord, TreeNode, WorkspaceId } from './core/types';
import { SCENE_FILE_PATH } from './core/types';
import { createBlankProject, createDirectory, createFile, createGameProject, createWebProject, deleteProjectFile, downloadBlob, exportProjectZip, importFilesIntoProject, importZip, loadProjectFile, openFolderAsProject, saveProjectToFolder, saveTextFile } from './core/projects';
import { getFile, getFiles, getProject, listProjects } from './core/storage';

const rootNode = document.querySelector<HTMLElement>('#app');
if (!rootNode) throw new Error('Application root element is missing.');
const root: HTMLElement = rootNode;
mountShell(root);

const el = <T extends HTMLElement>(selector: string): T => {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Required UI element is missing: ${selector}`);
  return node;
};

const state: {
  project?: ProjectRecord;
  files: ProjectFileRecord[];
  activePath?: string;
  openTabs: string[];
  workspace: WorkspaceId;
  editor?: CodeEditor;
  scene?: ThreeWorkshop;
  assetRegistry?: AssetRegistry;
  sceneSaveTimers: Map<string, number>;
  fileSaveTimers: Map<string, number>;
  pendingFileWrites: Map<string, { projectId: string; path: string; content: string }>;
  pendingSceneWrites: Map<string, SceneDocument>;
  collapsed: Set<string>;
  selectedTreePath?: string;
  bottomVisible: boolean;
  bottomMode: 'output' | 'problems' | 'console';
  treeNodes: TreeNode[];
  treeRows: VisibleTreeItem[];
} = { files: [], openTabs: [], workspace: 'code', collapsed: new Set(), bottomVisible: true, bottomMode: 'output', treeNodes: [], treeRows: [], sceneSaveTimers: new Map(), fileSaveTimers: new Map(), pendingFileWrites: new Map(), pendingSceneWrites: new Map() };

const codeHost = el<HTMLDivElement>('#code-editor-host');
const editorEmpty = el<HTMLDivElement>('#editor-empty');
const sceneHost = el<HTMLDivElement>('#scene-viewport');
const sceneSurface = el<HTMLElement>('#scene-surface');
const codeSurface = el<HTMLElement>('#code-surface');
const comingSoon = el<HTMLElement>('#coming-soon');
const inspectorContent = el<HTMLElement>('#inspector-content');
const toastRoot = el<HTMLElement>('#toast-root');
let activeBinaryUrl: string | undefined;
const modalRoot = el<HTMLElement>('#modal-root');
const treeHost = el<HTMLElement>('#project-tree');
const tabHost = el<HTMLElement>('#editor-tabs');
const bottomContent = el<HTMLElement>('#bottom-content');

function toast(message: string, tone: 'normal' | 'error' = 'normal'): void {
  const item = document.createElement('div');
  item.className = `toast ${tone === 'error' ? 'error' : ''}`;
  item.textContent = message;
  toastRoot.append(item);
  window.setTimeout(() => item.remove(), 3600);
}

function setStatus(message: string): void { el('#status-message').textContent = message; }

const layoutSizes = { sidebar: 245, inspector: 254, bottom: 164 };
const LAYOUT_STORAGE_KEY = 'editor-layout-v1';

function applyLayoutSizes(): void {
  root.style.setProperty('--sidebar-width', `${layoutSizes.sidebar}px`);
  root.style.setProperty('--inspector-width', `${layoutSizes.inspector}px`);
  const compactBottom = window.innerWidth < 681 ? Math.min(layoutSizes.bottom, 120) : layoutSizes.bottom;
  root.style.setProperty('--bottom-height', `${state.bottomVisible ? compactBottom : 32}px`);
  el<HTMLElement>('#bottom-panel').classList.toggle('collapsed', !state.bottomVisible);
  const toggle = document.querySelector<HTMLElement>('[data-action="toggle-bottom"]');
  if (toggle) toggle.textContent = state.bottomVisible ? 'Hide panel' : 'Show panel';
}

function persistLayoutSizes(): void {
  try { localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ ...layoutSizes, bottomVisible: state.bottomVisible })); }
  catch { /* Layout preferences are optional; project data never depends on localStorage. */ }
}

function restoreLayoutSizes(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? '{}') as Partial<typeof layoutSizes> & { bottomVisible?: boolean };
    if (Number.isFinite(saved.sidebar)) layoutSizes.sidebar = Math.min(480, Math.max(180, saved.sidebar!));
    if (Number.isFinite(saved.inspector)) layoutSizes.inspector = Math.min(440, Math.max(200, saved.inspector!));
    if (Number.isFinite(saved.bottom)) layoutSizes.bottom = Math.min(Math.round(window.innerHeight * 0.55), Math.max(92, saved.bottom!));
    if (typeof saved.bottomVisible === 'boolean') state.bottomVisible = saved.bottomVisible;
  } catch { /* Ignore stale or malformed local layout settings. */ }
  applyLayoutSizes();
}

function adjustLayout(kind: 'sidebar' | 'inspector' | 'bottom', delta: number): void {
  if (kind === 'sidebar') layoutSizes.sidebar = Math.min(480, Math.max(180, layoutSizes.sidebar + delta));
  else if (kind === 'inspector') layoutSizes.inspector = Math.min(440, Math.max(200, layoutSizes.inspector + delta));
  else layoutSizes.bottom = Math.min(Math.round(window.innerHeight * 0.55), Math.max(92, layoutSizes.bottom + delta));
  applyLayoutSizes();
}

function bindPanelSplitters(): void {
  restoreLayoutSizes();
  document.querySelectorAll<HTMLElement>('[data-resize]').forEach((handle) => {
    const kind = handle.dataset.resize as 'sidebar' | 'inspector' | 'bottom';
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = kind === 'bottom' ? event.clientY : event.clientX;
      const initial = layoutSizes[kind];
      handle.classList.add('is-dragging');
      handle.setPointerCapture(event.pointerId);
      const move = (moveEvent: PointerEvent) => {
        const current = kind === 'bottom' ? moveEvent.clientY : moveEvent.clientX;
        const delta = current - start;
        const direction = kind === 'sidebar' ? 1 : -1;
        const minimum = kind === 'sidebar' ? 180 : kind === 'inspector' ? 200 : 92;
        const maximum = kind === 'sidebar' ? 480 : kind === 'inspector' ? 440 : Math.round(window.innerHeight * 0.55);
        layoutSizes[kind] = Math.min(maximum, Math.max(minimum, initial + (delta * direction)));
        applyLayoutSizes();
      };
      const finish = () => {
        handle.classList.remove('is-dragging');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', finish);
        handle.removeEventListener('pointercancel', finish);
        persistLayoutSizes();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', finish);
      handle.addEventListener('pointercancel', finish);
    });
    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 30 : 10;
      const direction = kind === 'bottom' ? (event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0)
        : kind === 'sidebar' ? (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0)
          : (event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0);
      if (!direction) return;
      event.preventDefault();
      adjustLayout(kind, direction * step);
      persistLayoutSizes();
    });
  });
}

function log(message: string, tone = 'normal'): void {
  const line = document.createElement('div');
  line.className = `output-line ${tone === 'error' ? 'error-line' : ''}`;
  const marker = document.createElement('span');
  marker.className = 'output-mark';
  marker.textContent = tone === 'error' ? '!' : '●';
  const text = document.createElement('span');
  text.textContent = message;
  line.append(marker, text);
  bottomContent.append(line);
  bottomContent.scrollTop = bottomContent.scrollHeight;
}

function safeText(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

function extension(path: string): string { return path.split('/').pop()?.split('.').pop()?.toLowerCase() ?? ''; }
function fileGlyph(file: ProjectFileRecord): string {
  if (file.kind === 'directory') return '▱';
  const ext = extension(file.path);
  if (['js', 'ts', 'jsx', 'tsx'].includes(ext)) return 'JS';
  if (['html', 'htm'].includes(ext)) return '〈〉';
  if (['css', 'scss'].includes(ext)) return '#';
  if (['json', 'jsonc'].includes(ext)) return '{}';
  if (['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(ext)) return '▧';
  if (['glb', 'gltf', 'obj'].includes(ext)) return '◇';
  if (['md', 'markdown'].includes(ext)) return 'M';
  return '·';
}

function buildTree(files: ProjectFileRecord[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const byPath = new Map<string, TreeNode>();
  const dirs = new Set<string>();
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
    if (file.kind === 'directory') dirs.add(file.path);
  }
  const addNode = (path: string, kind: 'file' | 'directory') => {
    if (byPath.has(path)) return;
    const name = path.split('/').at(-1) ?? path;
    const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const node: TreeNode = { name, path, kind, children: [] };
    byPath.set(path, node);
    if (parentPath && byPath.has(parentPath)) byPath.get(parentPath)!.children.push(node);
    else if (!parentPath) roots.push(node);
  };
  for (const dir of [...dirs].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) addNode(dir, 'directory');
  for (const file of files) if (file.kind === 'file') addNode(file.path, 'file');
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1);
    nodes.forEach((node) => sortNodes(node.children));
  };
  sortNodes(roots);
  return roots;
}

interface VisibleTreeItem { node: TreeNode; depth: number }
const TREE_ROW_HEIGHT = 26;
let treeScrollFrame = 0;

function flattenVisibleTree(nodes: TreeNode[], depth = 0, output: VisibleTreeItem[] = []): VisibleTreeItem[] {
  for (const node of nodes) {
    output.push({ node, depth });
    if (node.kind === 'directory' && !state.collapsed.has(node.path)) flattenVisibleTree(node.children, depth + 1, output);
  }
  return output;
}

function renderTree(): void {
  const scrollTop = treeHost.scrollTop;
  if (!state.project) {
    treeHost.innerHTML = '<div class="empty-tree">Open or create a project to get started.</div>';
    return;
  }
  const visible = state.treeRows;
  if (!visible.length) {
    treeHost.innerHTML = '<div class="empty-tree">This project is empty.</div>';
    return;
  }
  // Render only the visible window. The complete path index remains in memory,
  // but very large trees do not create thousands of DOM elements at once.
  const first = Math.max(0, Math.floor(scrollTop / TREE_ROW_HEIGHT) - 5);
  const last = Math.min(visible.length, Math.ceil((scrollTop + Math.max(treeHost.clientHeight, 300)) / TREE_ROW_HEIGHT) + 5);
  const rows = visible.slice(first, last).map(({ node, depth }, offset) => {
    const rowIndex = first + offset;
    const selected = state.selectedTreePath === node.path ? ' selected' : '';
    const open = node.kind === 'directory' && !state.collapsed.has(node.path);
    const glyph = node.kind === 'directory' ? (open ? '▾' : '▸') : fileGlyph(state.files.find((file) => file.path === node.path)!);
    return `<button class="tree-row${selected}${open ? ' open' : ''}" data-tree-path="${safeText(node.path)}" data-tree-kind="${node.kind}" style="--depth:${depth};--row-top:${rowIndex * TREE_ROW_HEIGHT}px"><span class="tree-chevron">${node.kind === 'directory' ? glyph : ''}</span><span class="tree-glyph ${node.kind}">${node.kind === 'file' ? safeText(glyph) : '▰'}</span><span class="tree-label">${safeText(node.name)}</span></button>`;
  }).join('');
  treeHost.innerHTML = `<div class="tree-virtual-content" style="height:${visible.length * TREE_ROW_HEIGHT}px">${rows}</div>`;
  treeHost.scrollTop = scrollTop;
}

async function refreshProject(): Promise<void> {
  if (!state.project) return;
  state.files = await getFiles(state.project.id, { hydrate: false });
  if (state.assetRegistry) await state.assetRegistry.refresh(state.files);
  state.treeNodes = buildTree(state.files);
  state.treeRows = flattenVisibleTree(state.treeNodes);
  const current = await getProject(state.project.id);
  if (current) state.project = current;
  el('#project-name').textContent = state.project.name;
  el('#tree-project-name').textContent = state.project.name.toUpperCase();
  el('#status-project').textContent = state.project.name;
  renderTree();
}

function renderTabs(): void {
  tabHost.innerHTML = '';
  if (!state.openTabs.length) {
    const label = document.createElement('div');
    label.className = 'empty-tab-label';
    label.textContent = 'Welcome';
    tabHost.append(label);
    return;
  }
  for (const path of state.openTabs) {
    const tab = document.createElement('div');
    tab.className = `editor-tab${path === state.activePath ? ' active' : ''}`;
    tab.innerHTML = `<button class="tab-open" data-tab-path="${safeText(path)}"><span class="tab-file-dot"></span><span class="tab-name">${safeText(path.split('/').at(-1) ?? path)}</span></button><button class="tab-close" data-close-tab="${safeText(path)}" aria-label="Close tab">×</button>`;
    tabHost.append(tab);
  }
}

function isTextRecord(file: ProjectFileRecord): boolean { return typeof file.content === 'string'; }

async function openFile(path: string): Promise<void> {
  if (!state.project) return;
  let file = await getFile(state.project.id, path);
  if (!file || file.kind !== 'file') return;
  if (file.external) {
    try { file = await loadProjectFile(state.project.id, path); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not read file from the connected folder.', 'error'); return; }
  }
  state.selectedTreePath = path;
  state.activePath = path;
  if (!state.openTabs.includes(path)) state.openTabs.push(path);
  renderTabs();
  renderTree();
  el('#active-breadcrumb').textContent = path;
  if (state.workspace !== 'code') await setWorkspace('code');
  if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
  if (isTextRecord(file)) {
    el('#binary-view').classList.remove('visible');
    codeHost.style.display = 'block';
    editorEmpty.classList.add('hidden');
    state.editor ??= new CodeEditor(codeHost);
    state.editor.open(path, file.content as string, (value) => queueFileSave(path, value));
    state.editor.focus();
  } else {
    codeHost.style.display = 'none';
    state.editor?.destroy();
    state.editor = undefined;
    editorEmpty.classList.add('hidden');
    const blob = file.content instanceof Blob ? file.content : new Blob([file.content]);
    activeBinaryUrl = URL.createObjectURL(blob);
    el('#binary-view').classList.add('visible');
    el('#binary-view').innerHTML = `<div class="binary-card"><div class="binary-icon">▧</div><h2>${safeText(path.split('/').at(-1) ?? path)}</h2><p>${safeText(file.mimeType)} · ${formatBytes(file.size)}</p><p>This file is stored as a binary asset. The foundation editor keeps its bytes intact. A dedicated binary/asset inspector is planned.</p><a class="primary-link" href="${activeBinaryUrl}" download="${safeText(path.split('/').at(-1) ?? 'asset')}">Download original</a></div>`;
  }
}

function queueFileSave(path: string, content: string): void {
  if (!state.project) return;
  const projectId = state.project.id;
  const key = `${projectId}\u0000${path}`;
  const pending = { projectId, path, content };
  state.pendingFileWrites.set(key, pending);
  setStatus('Unsaved changes…');
  const previousTimer = state.fileSaveTimers.get(key);
  if (previousTimer) window.clearTimeout(previousTimer);
  const timer = window.setTimeout(async () => {
    try {
      if (state.pendingFileWrites.get(key) !== pending) return;
      await saveTextFile(projectId, path, content);
      if (state.pendingFileWrites.get(key) === pending) state.pendingFileWrites.delete(key);
      if (state.project?.id === projectId && path === SCENE_FILE_PATH && state.scene) {
        try {
          const sceneDocument = JSON.parse(content) as SceneDocument;
          if (sceneDocument.version === 1 && Array.isArray(sceneDocument.objects)) state.scene.load(sceneDocument);
        } catch { log('Scene JSON has a parse error; the last valid 3D scene remains active.', 'error'); }
      }
      if (state.project?.id === projectId) {
        reflectSavedText(projectId, path, content);
        setStatus('All changes saved locally');
      }
    } catch (error) {
      log(error instanceof Error ? error.message : 'Could not save file.', 'error');
      toast('Could not save file.', 'error');
    } finally {
      if (state.fileSaveTimers.get(key) === timer) state.fileSaveTimers.delete(key);
    }
  }, 450);
  state.fileSaveTimers.set(key, timer);
}

function reflectSavedText(projectId: string, path: string, content: string): void {
  if (state.project?.id !== projectId) return;
  const current = state.files.find((file) => file.path === path);
  if (current) {
    current.content = content;
    current.size = new Blob([content]).size;
    current.updatedAt = Date.now();
    delete current.external;
  } else {
    // A new file (for example, the first saved 3D scene) needs one tree refresh.
    void refreshProject();
  }
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

async function switchProject(project: ProjectRecord): Promise<void> {
  if (state.project) await flushPendingWrites(state.project.id);
  state.editor?.destroy();
  state.editor = undefined;
  state.scene?.dispose();
  state.scene = undefined;
  state.project = project;
  state.assetRegistry = new AssetRegistry(project.id);
  state.openTabs = [];
  state.activePath = undefined;
  state.selectedTreePath = undefined;
  state.collapsed.clear();
  state.treeNodes = [];
  state.treeRows = [];
  codeHost.style.display = 'none';
  el('#binary-view').classList.remove('visible');
  editorEmpty.classList.remove('hidden');
  await refreshProject();
  const collapseAll = (nodes: TreeNode[]) => nodes.forEach((node) => { if (node.kind === 'directory') { state.collapsed.add(node.path); collapseAll(node.children); } });
  collapseAll(state.treeNodes);
  state.treeRows = flattenVisibleTree(state.treeNodes);
  renderTree();
  if (state.files.some((file) => file.path === 'README.md')) await openFile('README.md');
  else {
    editorEmpty.classList.remove('hidden');
    codeHost.replaceChildren();
  }
  await setWorkspace('code');
  log(`Opened local project “${project.name}”.`);
  setStatus('Project ready');
}

function modal(content: string): void {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><section class="modal-card" role="dialog" aria-modal="true">${content}</section></div>`;
  modalRoot.querySelector<HTMLElement>('[data-modal-backdrop]')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeModal();
  });
}
function closeModal(): void { modalRoot.replaceChildren(); }

async function showNewProjectDialog(): Promise<void> {
  modal(`<div class="modal-header"><div><div class="eyebrow">NEW WORKSPACE</div><h2>Create a project</h2><p>Projects start on this device. You decide whether to export or connect them later.</p></div><button class="modal-close" data-modal-close>×</button></div><label class="field-label" for="new-project-name">Project name</label><input class="text-field" id="new-project-name" value="Untitled project" maxlength="64" /><div class="template-grid"><button class="template-card selected" data-template="blank"><span class="template-icon">▤</span><strong>Empty project</strong><small>Files and folders, ready for anything</small></button><button class="template-card" data-template="web"><span class="template-icon">〈〉</span><strong>Web project</strong><small>HTML, CSS and JavaScript starter</small></button><button class="template-card" data-template="game"><span class="template-icon">◇</span><strong>Game project</strong><small>Scene data and canvas starter</small></button></div><div class="modal-footer"><span class="privacy-note">◉ Stored locally in this browser</span><button class="primary-button" data-action="create-project-confirm">Create project</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  let template: 'blank' | 'web' | 'game' = 'blank';
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-template]').forEach((button) => button.addEventListener('click', () => {
    template = button.dataset.template as typeof template;
    modalRoot.querySelectorAll('[data-template]').forEach((item) => item.classList.toggle('selected', item === button));
  }));
  modalRoot.querySelector('[data-action="create-project-confirm"]')?.addEventListener('click', async () => {
    const name = modalRoot.querySelector<HTMLInputElement>('#new-project-name')?.value.trim() || 'Untitled project';
    closeModal();
    try {
      const project = template === 'web' ? await createWebProject(name) : template === 'game' ? await createGameProject(name) : await createBlankProject(name);
      await switchProject(project);
      toast(`Created ${project.name}.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not create project.', 'error');
    }
  });
  modalRoot.querySelector<HTMLInputElement>('#new-project-name')?.focus();
}

async function showProjectsDialog(): Promise<void> {
  const projects = await listProjects();
  const rows = projects.map((project) => `<button class="recent-project" data-project-id="${safeText(project.id)}"><span class="recent-project-icon">▤</span><span class="recent-project-main"><strong>${safeText(project.name)}</strong><small>Local project · updated ${new Date(project.updatedAt).toLocaleString()}</small></span><span class="recent-arrow">↗</span></button>`).join('');
  modal(`<div class="modal-header"><div><div class="eyebrow">WORKSPACES</div><h2>Open a project</h2><p>Choose a project saved in this browser, or create/import a local project.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="recent-list">${rows || '<div class="empty-recent">No browser projects yet.</div>'}</div><div class="modal-footer"><span class="privacy-note">Local projects only</span><button class="primary-button" data-action="new-from-projects">New project</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-project-id]').forEach((button) => button.addEventListener('click', async () => {
    const chosen = projects.find((project) => project.id === button.dataset.projectId);
    if (chosen) {
      closeModal();
      try { await switchProject(chosen); }
      catch (error) { toast(error instanceof Error ? error.message : 'Could not save pending changes before switching.', 'error'); }
    }
  }));
  modalRoot.querySelector('[data-action="new-from-projects"]')?.addEventListener('click', () => void showNewProjectDialog());
}

async function showInspector(selection?: { id: string; name: string; position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }): Promise<void> {
  if (!selection || !state.scene) {
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◇</div><strong>Nothing selected</strong><span>Select an object in the 3D workspace to inspect its properties.</span></div>';
    return;
  }
  const group = (label: string, key: 'position' | 'rotation' | 'scale', values: number[]) => `<div class="property-group"><div class="property-label">${label}</div><div class="vector-fields">${values.map((value, index) => `<label><span>${['X', 'Y', 'Z'][index]}</span><input type="number" step="0.1" data-transform="${key}" data-axis="${index}" value="${Number(value.toFixed(3))}" /></label>`).join('')}</div></div>`;
  inspectorContent.innerHTML = `<div class="object-heading"><span class="object-kind">◇</span><div><strong>${safeText(selection.name)}</strong><small>Mesh object</small></div></div><div class="inspector-section"><div class="section-title">TRANSFORM</div>${group('Position', 'position', selection.position)}${group('Rotation · radians', 'rotation', selection.rotation)}${group('Scale', 'scale', selection.scale)}</div><div class="inspector-hint">Changes are saved into the project's scene file.</div>`;
  inspectorContent.querySelectorAll<HTMLInputElement>('[data-transform]').forEach((input) => input.addEventListener('change', () => {
    const axis = Number(input.dataset.axis) as 0 | 1 | 2;
    const key = input.dataset.transform as 'position' | 'rotation' | 'scale';
    state.scene?.setTransform(key, axis, Number(input.value));
  }));
}

async function loadSceneDocument(projectId: string): Promise<SceneDocument> {
  const sceneFile = state.files.find((file) => file.path === SCENE_FILE_PATH);
  if (!sceneFile) return { version: 1, objects: [] };
  const loaded = sceneFile.external ? await loadProjectFile(projectId, SCENE_FILE_PATH) : sceneFile;
  if (typeof loaded.content !== 'string') throw new Error('The project scene file is not a text document.');
  const parsed = JSON.parse(loaded.content) as SceneDocument;
  if (parsed.version !== 1 || !Array.isArray(parsed.objects)) throw new Error('The project scene file has an unsupported format.');
  return parsed;
}

async function persistSceneDocument(projectId: string, document: SceneDocument): Promise<void> {
  const serialized = JSON.stringify(document, null, 2);
  await saveTextFile(projectId, SCENE_FILE_PATH, serialized);
  if (state.project?.id === projectId) {
    if (state.activePath === SCENE_FILE_PATH) state.editor?.replaceDocument(serialized);
    reflectSavedText(projectId, SCENE_FILE_PATH, serialized);
    setStatus('Scene saved locally');
  }
}

async function saveScene(document: SceneDocument): Promise<void> {
  if (!state.project) return;
  const projectId = state.project.id;
  state.pendingSceneWrites.set(projectId, document);
  const previousTimer = state.sceneSaveTimers.get(projectId);
  if (previousTimer) window.clearTimeout(previousTimer);
  const timer = window.setTimeout(async () => {
    try {
      const pending = state.pendingSceneWrites.get(projectId);
      if (!pending) return;
      await persistSceneDocument(projectId, pending);
      if (state.pendingSceneWrites.get(projectId) === pending) state.pendingSceneWrites.delete(projectId);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save scene.', 'error');
    } finally {
      if (state.sceneSaveTimers.get(projectId) === timer) state.sceneSaveTimers.delete(projectId);
    }
  }, 350);
  state.sceneSaveTimers.set(projectId, timer);
}

async function flushPendingWrites(projectId: string): Promise<void> {
  let changed = false;
  for (const [key, pending] of [...state.pendingFileWrites]) {
    if (pending.projectId !== projectId) continue;
    const timer = state.fileSaveTimers.get(key);
    if (timer) window.clearTimeout(timer);
    state.fileSaveTimers.delete(key);
    await saveTextFile(projectId, pending.path, pending.content);
    if (state.pendingFileWrites.get(key) === pending) state.pendingFileWrites.delete(key);
    if (pending.path === SCENE_FILE_PATH && state.project?.id === projectId && state.scene) {
      try {
        const document = JSON.parse(pending.content) as SceneDocument;
        if (document.version === 1 && Array.isArray(document.objects)) state.scene.load(document);
      } catch { log('Scene JSON has a parse error; the last valid 3D scene remains active.', 'error'); }
    }
    reflectSavedText(projectId, pending.path, pending.content);
    changed = true;
  }
  const pendingScene = state.pendingSceneWrites.get(projectId);
  if (pendingScene) {
    const timer = state.sceneSaveTimers.get(projectId);
    if (timer) window.clearTimeout(timer);
    state.sceneSaveTimers.delete(projectId);
    await persistSceneDocument(projectId, pendingScene);
    if (state.pendingSceneWrites.get(projectId) === pendingScene) state.pendingSceneWrites.delete(projectId);
    changed = true;
  }
  if (changed && state.project?.id === projectId) setStatus('All changes saved locally');
}

async function setWorkspace(workspace: WorkspaceId): Promise<void> {
  state.workspace = workspace;
  document.querySelectorAll<HTMLButtonElement>('[data-workspace]').forEach((button) => button.classList.toggle('active', button.dataset.workspace === workspace));
  codeSurface.classList.toggle('hidden', workspace !== 'code');
  sceneSurface.classList.toggle('hidden', workspace !== 'model3d');
  comingSoon.classList.toggle('hidden', workspace === 'code' || workspace === 'model3d');
  state.scene?.setActive(workspace === 'model3d');
  const tools = el<HTMLElement>('#workspace-tools');
  tools.replaceChildren();
  if (workspace === 'code') {
    el('#active-breadcrumb').textContent = state.activePath ?? 'No file selected';
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">{ }</div><strong>Code workspace</strong><span>File and language details will appear here as code intelligence is added.</span></div>';
  } else if (workspace === 'model3d') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / 3D Workshop` : 'No project selected';
    tools.innerHTML = '<button class="tool-button" data-scene-add="box">＋ Cube</button><button class="tool-button" data-scene-add="sphere">＋ Sphere</button><button class="tool-button" data-scene-add="plane">＋ Plane</button><span class="tool-separator"></span><button class="tool-button" data-transform-mode="translate">Move</button><button class="tool-button" data-transform-mode="rotate">Rotate</button><button class="tool-button" data-transform-mode="scale">Scale</button>';
    tools.querySelectorAll<HTMLButtonElement>('[data-scene-add]').forEach((button) => button.addEventListener('click', () => state.scene?.add(button.dataset.sceneAdd as SceneObjectRecord['type'])));
    tools.querySelectorAll<HTMLButtonElement>('[data-transform-mode]').forEach((button) => button.addEventListener('click', () => {
      const mode = button.dataset.transformMode as 'translate' | 'rotate' | 'scale';
      state.scene?.setMode(mode);
      tools.querySelectorAll('[data-transform-mode]').forEach((item) => item.classList.toggle('selected', item === button));
    }));
    if (!state.project) {
      sceneHost.classList.add('hidden');
      el('#scene-empty').classList.remove('hidden');
    } else {
      sceneHost.classList.remove('hidden');
      el('#scene-empty').classList.add('hidden');
      if (!state.scene) {
        const projectId = state.project.id;
        tools.querySelectorAll<HTMLButtonElement>('button').forEach((button) => { button.disabled = true; });
        sceneHost.innerHTML = '<div class="scene-fallback">Loading project scene…</div>';
        try {
          const sceneDocument = await loadSceneDocument(projectId);
          // The user may have switched projects/workspaces while the connected
          // folder was being read. Never attach an old project's scene here.
          if (state.project?.id !== projectId || state.workspace !== 'model3d' || state.scene) return;
          const workshop = new ThreeWorkshop(sceneHost, (doc) => void saveScene(doc), (selection) => void showInspector(selection));
          state.scene = workshop;
          workshop.load(sceneDocument);
          tools.querySelectorAll<HTMLButtonElement>('button').forEach((button) => { button.disabled = false; });
        } catch (error) {
          if (state.project?.id === projectId && state.workspace === 'model3d') {
            sceneHost.innerHTML = '<div class="scene-fallback">The 3D viewport could not start. This browser or device may not provide WebGL 2.</div>';
            toast(error instanceof Error ? error.message : 'The 3D viewport could not start.', 'error');
          }
        }
      }
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  } else {
    const copy = workspace === 'visual'
      ? ['Visual Studio', 'A shared visual design workspace for interfaces, layouts, graphics, and reusable design assets.']
      : ['Game Studio', 'A shared game creation workspace for 2D and 3D scenes, scripting, animation, physics, and browser testing.'];
    el('#coming-title').textContent = copy[0];
    el('#coming-description').textContent = `${copy[1]} This workspace will operate on the same local project and asset registry as Code Studio and 3D Workshop.`;
    el('#active-breadcrumb').textContent = copy[0];
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◇</div><strong>Shared project inspector</strong><span>The same asset and object properties will be available across workspaces.</span></div>';
  }
}

async function handleFolderOpen(): Promise<void> {
  try {
    const project = await openFolderAsProject();
    await switchProject(project);
    toast(`Opened ${project.rootLabel ?? project.name} as a local project.`);
    log('Folder indexed without loading file contents. Use Save folder to write changed/new files and recorded deletions back to the connected folder, or export a ZIP backup.');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    toast(error instanceof Error ? error.message : 'Could not open folder.', 'error');
  }
}

async function handleZipImport(file?: File): Promise<void> {
  if (!file) return;
  try {
    const project = await importZip(file);
    await switchProject(project);
    toast(`Imported ${file.name}.`);
    log(`Imported ZIP archive “${file.name}”.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not import ZIP.', 'error');
    log(error instanceof Error ? error.message : 'ZIP import failed.', 'error');
  }
}

async function handleFilesImport(files: File[]): Promise<void> {
  if (!files.length) return;
  if (!state.project) { toast('Create or open a project before importing files.', 'error'); return; }
  try {
    const projectId = state.project.id;
    const paths = await importFilesIntoProject(projectId, files);
    await refreshProject();
    if (paths[0] && state.project?.id === projectId) await openFile(paths[0]);
    toast(`Imported ${paths.length} file${paths.length === 1 ? '' : 's'}.`);
    log(`Imported ${paths.length} local file${paths.length === 1 ? '' : 's'} into the project.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not import files.', 'error');
  }
}

async function handleExportFile(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const projectId = state.project.id;
  await flushPendingWrites(projectId);
  const path = state.activePath ?? state.selectedTreePath;
  if (!path) { toast('Select a file first.', 'error'); return; }
  try {
    let file = await getFile(state.project.id, path);
    if (!file || file.kind !== 'file') throw new Error('Select a file, not a folder.');
    if (file.external) file = await loadProjectFile(state.project.id, path);
    const blob = file.content instanceof Blob ? file.content : new Blob([file.content], { type: file.mimeType });
    await downloadBlob(blob, path.split('/').at(-1) || 'exported-file');
    toast(`Exported ${path}.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not export file.', 'error');
  }
}

async function handleExport(): Promise<void> {
  if (!state.project) { toast('Create or open a project first.', 'error'); return; }
  const projectId = state.project.id;
  const projectName = state.project.name;
  try {
    await flushPendingWrites(projectId);
    const blob = await exportProjectZip(projectId);
    await downloadBlob(blob, `${projectName.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.zip`);
    toast('Project ZIP exported.');
    log('Exported a ZIP backup of the current project.');
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not export project.', 'error');
  }
}

async function handleSaveFolder(): Promise<void> {
  if (!state.project) return;
  const projectId = state.project.id;
  try {
    await flushPendingWrites(projectId);
    await saveProjectToFolder(projectId);
    toast('Project files written to the connected Chromebook folder.');
    setStatus('Saved to Chromebook folder');
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not save to folder.', 'error');
  }
}

async function createNewFile(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const path = window.prompt('New file path (example: src/main.ts):', 'src/new-file.ts');
  if (!path) return;
  try { await createFile(state.project.id, path); await refreshProject(); await openFile(path); toast('File created.'); }
  catch (error) { toast(error instanceof Error ? error.message : 'Could not create file.', 'error'); }
}

async function createNewFolder(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const path = window.prompt('New folder path:', 'assets/new-folder');
  if (!path) return;
  try { await createDirectory(state.project.id, path); await refreshProject(); toast('Folder created.'); }
  catch (error) { toast(error instanceof Error ? error.message : 'Could not create folder.', 'error'); }
}

async function removeSelectedFile(): Promise<void> {
  if (!state.project || !state.selectedTreePath) { toast('Select a file first.', 'error'); return; }
  const file = state.files.find((item) => item.path === state.selectedTreePath);
  if (!file || file.kind !== 'file') { toast('Folder deletion is not available in this foundation build.', 'error'); return; }
  if (!window.confirm(`Delete ${file.path} from this local project?`)) return;
  const pendingKey = `${state.project.id}\u0000${file.path}`;
  const pendingTimer = state.fileSaveTimers.get(pendingKey);
  if (pendingTimer) window.clearTimeout(pendingTimer);
  state.fileSaveTimers.delete(pendingKey);
  state.pendingFileWrites.delete(pendingKey);
  await deleteProjectFile(state.project.id, file.path);
  state.openTabs = state.openTabs.filter((path) => path !== file.path);
  if (state.activePath === file.path) {
    if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
    state.activePath = undefined;
    state.editor?.destroy();
    state.editor = undefined;
    editorEmpty.classList.remove('hidden');
  }
  await refreshProject();
  renderTabs();
  toast('File deleted from the local project.');
}

function bindEvents(): void {
  bindPanelSplitters();
  treeHost.addEventListener('scroll', () => {
    if (treeScrollFrame) cancelAnimationFrame(treeScrollFrame);
    treeScrollFrame = requestAnimationFrame(() => renderTree());
  }, { passive: true });
  document.querySelectorAll<HTMLButtonElement>('[data-workspace]').forEach((button) => button.addEventListener('click', () => { void setWorkspace(button.dataset.workspace as WorkspaceId); }));
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const actionButton = target.closest<HTMLElement>('[data-action]');
    if (actionButton) {
      const action = actionButton.dataset.action;
      if (actionButton.closest('.modal-card')) closeModal();
      if (action === 'new-project') void showNewProjectDialog();
      else if (action === 'open-folder') void handleFolderOpen();
      else if (action === 'import-zip') el<HTMLInputElement>('#zip-input').click();
      else if (action === 'import-files') el<HTMLInputElement>('#files-input').click();
      else if (action === 'export-file') void handleExportFile();
      else if (action === 'export-zip') void handleExport();
      else if (action === 'new-file') void createNewFile();
      else if (action === 'new-folder') void createNewFolder();
      else if (action === 'refresh-tree') void refreshProject();
      else if (action === 'toggle-bottom') { state.bottomVisible = !state.bottomVisible; applyLayoutSizes(); persistLayoutSizes(); }
      else if (action === 'storage-info') toast('Local project files are stored in this browser using IndexedDB. Folder access is granted explicitly by you.');
      else if (action === 'assets-info') toast('The shared asset browser is part of the next foundation increment. Assets already live in the common project file system.');
      else if (action === 'settings') toast('Settings and saved workspace layouts are planned for the foundation milestone.');
      else if (action === 'save-folder') void handleSaveFolder();
      else if (action === 'delete-file') void removeSelectedFile();
    }
    const treeButton = target.closest<HTMLButtonElement>('[data-tree-path]');
    if (treeButton) {
      const path = treeButton.dataset.treePath!;
      if (treeButton.dataset.treeKind === 'directory') {
        state.collapsed.has(path) ? state.collapsed.delete(path) : state.collapsed.add(path);
        state.selectedTreePath = path;
        state.treeRows = flattenVisibleTree(state.treeNodes);
        renderTree();
      } else void openFile(path);
    }
    const tabButton = target.closest<HTMLButtonElement>('[data-tab-path]');
    if (tabButton) void openFile(tabButton.dataset.tabPath!);
    const closeButton = target.closest<HTMLButtonElement>('[data-close-tab]');
    if (closeButton) {
      const path = closeButton.dataset.closeTab!;
      state.openTabs = state.openTabs.filter((item) => item !== path);
      if (state.activePath === path) {
        const next = state.openTabs.at(-1);
        if (next) void openFile(next);
        else { state.activePath = undefined; state.editor?.destroy(); state.editor = undefined; codeHost.style.display = 'none'; el('#binary-view').classList.remove('visible'); editorEmpty.classList.remove('hidden'); el('#active-breadcrumb').textContent = 'No file selected'; }
      }
      renderTabs();
    }
    const projectSwitch = target.closest('#project-switcher');
    if (projectSwitch) void showProjectsDialog();
    const bottomTab = target.closest<HTMLButtonElement>('[data-bottom]');
    if (bottomTab) {
      state.bottomMode = bottomTab.dataset.bottom as typeof state.bottomMode;
      document.querySelectorAll('[data-bottom]').forEach((item) => item.classList.toggle('active', item === bottomTab));
      bottomContent.innerHTML = state.bottomMode === 'output' ? '<div class="output-line"><span class="output-mark">●</span> Output from project operations appears here.</div>' : state.bottomMode === 'problems' ? '<div class="empty-bottom">No diagnostics yet. Language services will populate this panel in a later milestone.</div>' : '<div class="empty-bottom">Runtime console is planned for the browser runtime milestone.</div>';
    }
  });

  el<HTMLInputElement>('#zip-input').addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    void handleZipImport(input.files?.[0]);
    input.value = '';
  });
  el<HTMLInputElement>('#files-input').addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    void handleFilesImport(Array.from(input.files ?? []));
    input.value = '';
  });

  // Save-to-folder is exposed from the project menu after a local folder is connected.
  el('#project-switcher').addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!state.project) return;
    modal(`<div class="modal-header"><div><div class="eyebrow">PROJECT ACTIONS</div><h2>${safeText(state.project.name)}</h2><p>Manage this project's local files.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="project-actions-list"><button data-action="save-folder">↧ Save changes to connected folder</button><button data-action="export-file">⇩ Export selected file</button><button data-action="export-zip">⇩ Export ZIP backup</button><button data-action="delete-file">− Delete selected file</button></div><div class="modal-footer"><span class="privacy-note">No remote sync is active</span><button class="secondary-button" data-modal-close>Close</button></div>`);
    modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  });
}

async function bootstrap(): Promise<void> {
  bindEvents();
  try {
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      const workerUrl = new URL('./sw.js', document.baseURI);
      void navigator.serviceWorker.register(workerUrl).catch(() => log('Offline worker could not be registered in this context.'));
    }
    const projects = await listProjects();
    if (projects[0]) await switchProject(projects[0]);
    else {
      editorEmpty.classList.remove('hidden');
      await showNewProjectDialog();
    }
  } catch (error) {
    log(error instanceof Error ? error.message : 'Editor could not initialize local storage.', 'error');
    toast('Local project storage could not be initialized.', 'error');
  }
}

void bootstrap();
