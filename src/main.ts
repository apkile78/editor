import './styles.css';
import { mountShell } from './ui/shell';
import { CodeEditor } from './editors/code-editor';
import { AssetRegistry } from './core/asset-registry';
import { ThreeWorkshop } from './viewport/three-workshop';
import type { ProjectFileRecord, ProjectRecord, SceneDocument, SceneObjectRecord, TreeNode, WorkspaceId } from './core/types';
import { SCENE_FILE_PATH } from './core/types';
import { createBlankProject, createDirectory, createFile, createGameProject, createWebProject, downloadBlob, exportProjectZip, importFilesIntoProject, importZip, loadProjectFile, openFolderAsProject, saveProjectToFolder, saveTextFile, hasConnectedFolder, moveProjectPath, deleteProjectPath, renameProject, duplicateProject, FolderSyncConflictError, resolveFolderConflict } from './core/projects';
import { applyTextEdit, createFileVersion, deleteRecoveryDraft, deleteProject as deleteStoredProject, getFile, getFileVersion, getFiles, getProject, getProjectStorageStats, getRecoveryDraft, getFolderHandle, getTextEditHistory, listFileVersions, listProjects, putRecoveryDraft } from './core/storage';
import { searchProject, replaceInProject, type SearchMatch } from './core/search';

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
  pendingFileWrites: Map<string, { projectId: string; path: string; content: string; previousContent?: string }>;
  pendingSceneWrites: Map<string, SceneDocument>;
  draftSaveTimers: Map<string, number>;
  recoveryWrites: Map<string, Promise<void>>;
  collapsed: Set<string>;
  selectedTreePath?: string;
  bottomVisible: boolean;
  bottomMode: 'output' | 'problems' | 'console';
  treeNodes: TreeNode[];
  treeRows: VisibleTreeItem[];
} = { files: [], openTabs: [], workspace: 'code', collapsed: new Set(), bottomVisible: true, bottomMode: 'output', treeNodes: [], treeRows: [], sceneSaveTimers: new Map(), fileSaveTimers: new Map(), pendingFileWrites: new Map(), pendingSceneWrites: new Map(), draftSaveTimers: new Map(), recoveryWrites: new Map() };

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

async function refreshEditHistoryControls(projectId = state.project?.id): Promise<void> {
  const undoButtons = document.querySelectorAll<HTMLButtonElement>('[data-action="undo-saved-edit"]');
  const redoButtons = document.querySelectorAll<HTMLButtonElement>('[data-action="redo-saved-edit"]');
  if (!projectId) {
    undoButtons.forEach((button) => { button.disabled = true; });
    redoButtons.forEach((button) => { button.disabled = true; });
    return;
  }
  try {
    const history = await getTextEditHistory(projectId);
    if (state.project?.id !== projectId) return;
    undoButtons.forEach((button) => { button.disabled = history.undo.length === 0; });
    redoButtons.forEach((button) => { button.disabled = history.redo.length === 0; });
  } catch (error) {
    log(error instanceof Error ? error.message : 'Could not read edit history.', 'error');
  }
}

async function performSavedTextEdit(direction: 'undo' | 'redo'): Promise<void> {
  if (!state.project) return;
  const projectId = state.project.id;
  try {
    await flushPendingWrites(projectId);
    const result = await applyTextEdit(projectId, direction);
    if (!result) { toast(direction === 'undo' ? 'There are no saved edits to undo.' : 'There are no saved edits to redo.'); return; }
    await refreshProject();
    if (state.project?.id === projectId && state.activePath === result.path) await openFile(result.path);
    if (result.path === SCENE_FILE_PATH && state.project?.id === projectId && state.scene) {
      try {
        const sceneDocument = JSON.parse(result.content) as SceneDocument;
        if (sceneDocument.version === 1 && Array.isArray(sceneDocument.objects)) state.scene.load(sceneDocument);
      } catch { log('Scene JSON has a parse error; the last valid 3D scene remains active.', 'error'); }
    }
    await refreshEditHistoryControls(projectId);
    setStatus(`${direction === 'undo' ? 'Undid' : 'Redid'} saved edit in ${result.path}`);
    toast(`${direction === 'undo' ? 'Undid' : 'Redid'} saved edit in ${result.path}.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : `Could not ${direction} the saved edit.`, 'error');
    await refreshEditHistoryControls(projectId);
  }
}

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
  const projectId = state.project.id;
  let file = await getFile(projectId, path);
  if (!file || file.kind !== 'file') return;
  if (file.external) {
    try { file = await loadProjectFile(projectId, path); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not read file from the connected folder.', 'error'); return; }
    const indexed = state.files.find((item) => item.path === path);
    if (indexed) { indexed.updatedAt = file.updatedAt; indexed.size = file.size; indexed.externalBaseline = file.externalBaseline; }
  }
  if (file.externalChanged) toast(`“${path}” changed in the connected folder. The latest external copy was loaded.`, 'error');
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
    let content = file.content as string;
    let recovered = false;
    try {
      const draft = await getRecoveryDraft(projectId, path);
      if (draft && draft.content !== content) {
        const baseChanged = draft.baseUpdatedAt > 0 && file.updatedAt > 0 && draft.baseUpdatedAt !== file.updatedAt;
        const detail = baseChanged ? '\nThe saved file changed after this draft was made.' : '';
        if (window.confirm(`Editor found an unsaved recovery draft for “${path}” from ${new Date(draft.updatedAt).toLocaleString()}.${detail}\n\nRestore the recovered text?`)) {
          content = draft.content;
          recovered = true;
        } else {
          await deleteRecoveryDraft(projectId, path);
        }
      } else if (draft) {
        await deleteRecoveryDraft(projectId, path);
      }
    } catch (error) {
      log(error instanceof Error ? error.message : 'Could not check recovery drafts.', 'error');
    }
    state.editor ??= new CodeEditor(codeHost);
    const originalContent = file.content as string;
    state.editor.open(path, content, (value) => queueFileSave(path, value, originalContent));
    state.editor.focus();
    void refreshEditHistoryControls(projectId);
    if (recovered) {
      queueFileSave(path, content, originalContent);
      toast(`Recovered draft for ${path}.`);
    }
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

const MAX_RECOVERY_DRAFT_BYTES = 2 * 1024 * 1024;

function recoveryDraftFor(pending: { projectId: string; path: string; content: string }): { projectId: string; path: string; content: string; updatedAt: number; baseUpdatedAt: number } {
  const base = state.files.find((file) => file.path === pending.path);
  return {
    projectId: pending.projectId,
    path: pending.path,
    content: pending.content,
    updatedAt: Date.now(),
    baseUpdatedAt: base?.updatedAt ?? 0,
  };
}

async function persistRecoveryDraft(pending: { projectId: string; path: string; content: string }): Promise<void> {
  if (new Blob([pending.content]).size > MAX_RECOVERY_DRAFT_BYTES) {
    await deleteRecoveryDraft(pending.projectId, pending.path);
    return;
  }
  await putRecoveryDraft(recoveryDraftFor(pending));
}

function queueFileSave(path: string, content: string, previousContent?: string): void {
  if (!state.project) return;
  const projectId = state.project.id;
  const key = `${projectId}\u0000${path}`;
  const pending = { projectId, path, content, previousContent };
  state.pendingFileWrites.set(key, pending);
  setStatus('Unsaved changes…');
  const oldDraftTimer = state.draftSaveTimers.get(key);
  if (oldDraftTimer) window.clearTimeout(oldDraftTimer);
  const draftTimer = window.setTimeout(() => {
    const priorWrite = state.recoveryWrites.get(key) ?? Promise.resolve();
    const write = priorWrite.catch(() => undefined).then(() => persistRecoveryDraft(pending)).catch((error) => {
      log(error instanceof Error ? error.message : 'Recovery draft could not be stored.', 'error');
    });
    state.recoveryWrites.set(key, write);
    void write.finally(() => { if (state.recoveryWrites.get(key) === write) state.recoveryWrites.delete(key); });
    if (state.draftSaveTimers.get(key) === draftTimer) state.draftSaveTimers.delete(key);
  }, 180);
  state.draftSaveTimers.set(key, draftTimer);

  const previousTimer = state.fileSaveTimers.get(key);
  if (previousTimer) window.clearTimeout(previousTimer);
  const timer = window.setTimeout(async () => {
    try {
      if (state.pendingFileWrites.get(key) !== pending) return;
      const queuedDraftTimer = state.draftSaveTimers.get(key);
      if (queuedDraftTimer) {
        window.clearTimeout(queuedDraftTimer);
        state.draftSaveTimers.delete(key);
        const priorWrite = state.recoveryWrites.get(key) ?? Promise.resolve();
        const write = priorWrite.catch(() => undefined).then(() => persistRecoveryDraft(pending)).catch((error) => {
          log(error instanceof Error ? error.message : 'Recovery draft could not be stored.', 'error');
        });
        state.recoveryWrites.set(key, write);
        void write.finally(() => { if (state.recoveryWrites.get(key) === write) state.recoveryWrites.delete(key); });
      }
      await state.recoveryWrites.get(key);
      await saveTextFile(projectId, path, content, previousContent);
      if (state.pendingFileWrites.get(key) === pending) {
        state.pendingFileWrites.delete(key);
        await deleteRecoveryDraft(projectId, path);
      }
      if (state.project?.id === projectId && path === SCENE_FILE_PATH && state.scene) {
        try {
          const sceneDocument = JSON.parse(content) as SceneDocument;
          if (sceneDocument.version === 1 && Array.isArray(sceneDocument.objects)) state.scene.load(sceneDocument);
        } catch { log('Scene JSON has a parse error; the last valid 3D scene remains active.', 'error'); }
      }
      if (state.project?.id === projectId) {
        reflectSavedText(projectId, path, content);
        void refreshEditHistoryControls(projectId);
        if (state.pendingFileWrites.get(key) === undefined) setStatus('All changes saved locally');
      }
    } catch (error) {
      log(error instanceof Error ? error.message : 'Could not save file.', 'error');
      toast('Could not save file.', 'error');
    } finally {
      if (state.fileSaveTimers.get(key) === timer) state.fileSaveTimers.delete(key);
    }
  }, 650);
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
  await refreshEditHistoryControls(project.id);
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
  const rows = projects.map((project) => `<div class="recent-project-row"><button class="recent-project" data-project-id="${safeText(project.id)}"><span class="recent-project-icon">▤</span><span class="recent-project-main"><strong>${safeText(project.name)}</strong><small>Local project · updated ${new Date(project.updatedAt).toLocaleString()}</small></span><span class="recent-arrow">↗</span></button><div class="recent-project-actions"><button class="secondary-button" data-project-duplicate="${safeText(project.id)}" title="Create an independent local copy">Duplicate</button><button class="danger-button" data-project-delete="${safeText(project.id)}" title="Delete this local project">Delete</button></div></div>`).join('');
  modal(`<div class="modal-header"><div><div class="eyebrow">WORKSPACES</div><h2>Open a project</h2><p>Choose a project saved in this browser, duplicate it, or remove its local copy.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="recent-list">${rows || '<div class="empty-recent">No browser projects yet.</div>'}</div><div class="modal-footer"><span class="privacy-note">Deleting here never deletes files in a connected Chromebook folder.</span><button class="primary-button" data-action="new-from-projects">New project</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-project-id]').forEach((button) => button.addEventListener('click', async () => {
    const chosen = projects.find((project) => project.id === button.dataset.projectId);
    if (chosen) {
      closeModal();
      try { await switchProject(chosen); }
      catch (error) { toast(error instanceof Error ? error.message : 'Could not save pending changes before switching.', 'error'); }
    }
  }));
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-project-duplicate]').forEach((button) => button.addEventListener('click', async () => {
    const chosen = projects.find((project) => project.id === button.dataset.projectDuplicate);
    if (chosen) await duplicateProjectFromList(chosen);
  }));
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-project-delete]').forEach((button) => button.addEventListener('click', async () => {
    const chosen = projects.find((project) => project.id === button.dataset.projectDelete);
    if (chosen) await deleteProjectFromList(chosen);
  }));
  modalRoot.querySelector('[data-action="new-from-projects"]')?.addEventListener('click', () => void showNewProjectDialog());
}

async function duplicateProjectFromList(project: ProjectRecord): Promise<void> {
  const requestedName = window.prompt('Name for the duplicate project:', `${project.name} copy`);
  if (requestedName === null) return;
  const name = requestedName.trim();
  if (!name) { toast('Project name cannot be empty.', 'error'); return; }
  try {
    if (state.project?.id === project.id) await flushPendingWrites(project.id);
    setStatus(`Duplicating ${project.name}…`);
    const copy = await duplicateProject(project.id, name);
    closeModal();
    await switchProject(copy);
    toast(`Created independent copy “${copy.name}”.`);
  } catch (error) {
    setStatus('Project duplication stopped');
    toast(error instanceof Error ? error.message : 'Could not duplicate project.', 'error');
  }
}

async function deleteProjectFromList(project: ProjectRecord): Promise<void> {
  const active = state.project?.id === project.id;
  const confirmed = window.confirm(`Delete the local Editor project “${project.name}” and its local history? This cannot be undone. Unsaved local changes and recovery drafts will be removed. This does not write to or delete files in any connected Chromebook folder.`);
  if (!confirmed) return;
  try {
    if (active) await flushPendingWrites(project.id);
    await deleteStoredProject(project.id);
    toast(`Deleted local project “${project.name}”.`);
    if (active) {
      const remaining = (await listProjects())[0];
      if (remaining) {
        closeModal();
        await switchProject(remaining);
        await showProjectsDialog();
      } else {
        closeModal();
        state.editor?.destroy(); state.editor = undefined;
        state.scene?.dispose(); state.scene = undefined;
        state.project = undefined; state.files = []; state.openTabs = []; state.activePath = undefined;
        state.assetRegistry = undefined; state.selectedTreePath = undefined; state.treeNodes = []; state.treeRows = [];
        if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
        codeHost.replaceChildren(); codeHost.style.display = 'none';
        el('#binary-view').classList.remove('visible');
        editorEmpty.classList.remove('hidden');
        el('#project-name').textContent = 'No project open';
        el('#tree-project-name').textContent = 'NO PROJECT';
        el('#status-project').textContent = 'No project';
        el('#active-breadcrumb').textContent = 'No file selected';
        renderTree(); renderTabs();
        await setWorkspace('code');
        await showNewProjectDialog();
      }
    } else {
      await showProjectsDialog();
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not delete the local project.', 'error');
  }
}

async function showProjectSettings(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const linked = await hasConnectedFolder(state.project.id);
  modal(`<div class="modal-header"><div><div class="eyebrow">PROJECT SETTINGS</div><h2>${safeText(state.project.name)}</h2><p>Manage this project's identity and local connection.</p></div><button class="modal-close" data-modal-close>×</button></div>
    <div class="settings-row"><span>Project name</span><strong>${safeText(state.project.name)}</strong></div>
    <div class="settings-row"><span>Storage</span><strong>Local browser storage</strong></div>
    <div class="settings-row"><span>Folder connection</span><strong>${linked ? 'Connected' : 'Not connected'}</strong></div>
    <div class="project-actions-list"><button data-action="rename-project">Rename project</button><button data-action="duplicate-project">Duplicate project</button><button data-action="export-zip">Export ZIP backup</button><button data-action="storage-info">View storage usage</button><button data-action="search-project">Find and replace in project</button><button data-action="file-history">Open active file history</button><button data-action="rename-selected">Rename selected file/folder</button><button data-action="delete-project">Delete local project</button></div>
    <div class="modal-footer"><span class="privacy-note">No cloud sync is active</span><button class="secondary-button" data-modal-close>Close</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
}

async function showStorageDialog(): Promise<void> {
  const project = state.project;
  const stats = project ? await getProjectStorageStats(project.id) : undefined;
  let browserUsage = 'Not reported by this browser';
  let browserQuota = 'Unavailable';
  let persistence = 'Not available';
  try {
    const estimate = await navigator.storage?.estimate();
    if (estimate?.usage !== undefined) browserUsage = formatBytes(estimate.usage);
    if (estimate?.quota !== undefined) browserQuota = formatBytes(estimate.quota);
    const persisted = await navigator.storage?.persisted?.();
    if (persisted !== undefined) persistence = persisted ? 'Persistent storage granted' : 'Standard browser storage';
  } catch { /* Storage estimates are advisory and browser-dependent. */ }
  modal(`<div class="modal-header"><div><div class="eyebrow">LOCAL STORAGE</div><h2>Storage overview</h2><p>All figures are estimates. Browser usage includes other sites and app data in this browser profile.</p></div><button class="modal-close" data-modal-close>×</button></div>
    <div class="storage-summary-grid"><div class="storage-summary-card"><span>Browser usage</span><strong>${safeText(browserUsage)}</strong><small>Across this browser profile</small></div><div class="storage-summary-card"><span>Browser quota</span><strong>${safeText(browserQuota)}</strong><small>May vary by device and free space</small></div></div>
    <div class="settings-row"><span>Storage persistence</span><strong>${safeText(persistence)}</strong></div>
    ${stats ? `<h3 class="storage-section-title">${safeText(project!.name)}</h3><div class="storage-breakdown"><div><span>Project files</span><strong>${formatBytes(stats.localFileBytes)}</strong></div><div><span>Linked-folder file metadata</span><strong>${formatBytes(stats.linkedFileBytes)}</strong></div><div><span>File versions · ${stats.versionCount}</span><strong>${formatBytes(stats.versionBytes)}</strong></div><div><span>Recovery drafts</span><strong>${formatBytes(stats.recoveryDraftBytes)}</strong></div><div><span>Saved-edit undo/redo</span><strong>${formatBytes(stats.editHistoryBytes)}</strong></div><div class="storage-total"><span>Estimated managed project data</span><strong>${formatBytes(stats.managedBytes)}</strong></div></div><p class="storage-note">${stats.fileCount} files · ${stats.directoryCount} folders. Linked-folder file sizes are informational and are not counted as local file bytes until copied into the project.</p>` : '<p class="storage-note">Open a project to see its local storage breakdown.</p>'}
    <div class="modal-footer"><span class="privacy-note">Storage estimates are not a backup.</span><button class="secondary-button" data-action="persist-storage">Request persistent storage</button><button class="secondary-button" data-modal-close>Close</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  modalRoot.querySelector('[data-action="persist-storage"]')?.addEventListener('click', async () => {
    try {
      const granted = await navigator.storage?.persist?.();
      toast(granted ? 'The browser granted persistent storage.' : 'Persistent storage was not granted; export backups regularly.');
      await showStorageDialog();
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not request persistent storage.', 'error'); }
  });
}

async function showFileHistoryDialog(): Promise<void> {
  if (!state.project || !state.activePath) { toast('Open a text file first.', 'error'); return; }
  const projectId = state.project.id;
  const path = state.activePath;
  let activeFile = await getFile(projectId, path);
  if (activeFile?.external) activeFile = await loadProjectFile(projectId, path);
  if (!activeFile || typeof activeFile.content !== 'string') { toast('File history is available for text files up to 1 MiB per checkpoint.', 'error'); return; }
  const render = async () => {
    const versions = await listFileVersions(projectId, path);
    const rows = versions.map((version) => `<div class="history-item"><div class="history-copy"><strong>${new Date(version.createdAt).toLocaleString()}</strong><small>${version.reason === 'manual' ? 'Manual checkpoint' : 'Autosave checkpoint'} · ${formatBytes(version.size)}</small></div><button class="secondary-button" data-restore-version="${version.createdAt}">Restore</button></div>`).join('');
    modal(`<div class="modal-header"><div><div class="eyebrow">FILE HISTORY</div><h2>${safeText(path)}</h2><p>Local checkpoints are stored in this browser. History is bounded to protect storage space.</p></div><button class="modal-close" data-modal-close>×</button></div>
      <div class="history-actions"><button class="secondary-button" data-action="history-checkpoint">＋ Create checkpoint from current file</button></div>
      <div class="history-list">${rows || '<div class="empty-bottom">No checkpoints yet. Create one before making a large change.</div>'}</div>
      <div class="modal-footer"><span class="privacy-note">Up to 15 versions per file · 24 MiB per project</span><button class="secondary-button" data-modal-close>Close</button></div>`);
    modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
    modalRoot.querySelector('[data-action="history-checkpoint"]')?.addEventListener('click', async () => {
      try {
        await flushPendingWrites(projectId);
        let current = await getFile(projectId, path);
        if (current?.external) current = await loadProjectFile(projectId, path);
        if (!current || typeof current.content !== 'string') throw new Error('History is available for text files only.');
        const created = await createFileVersion(projectId, path, current.content, { force: true, reason: 'manual' });
        if (!created) { toast('This file is larger than the 1 MiB history limit.', 'error'); return; }
        toast('Checkpoint created.');
        await render();
      } catch (error) { toast(error instanceof Error ? error.message : 'Could not create checkpoint.', 'error'); }
    });
    modalRoot.querySelectorAll<HTMLButtonElement>('[data-restore-version]').forEach((button) => button.addEventListener('click', async () => {
      const createdAt = Number(button.dataset.restoreVersion);
      const version = await getFileVersion(projectId, path, createdAt);
      if (!version) { toast('That checkpoint is no longer available.', 'error'); return; }
      if (!window.confirm(`Restore ${path} from ${new Date(createdAt).toLocaleString()}? The current text will be checkpointed first.`)) return;
      try {
        await flushPendingWrites(projectId);
        let current = await getFile(projectId, path);
        if (current?.external) current = await loadProjectFile(projectId, path);
        if (current && typeof current.content === 'string') await createFileVersion(projectId, path, current.content, { force: true, reason: 'manual' });
        await saveTextFile(projectId, path, version.content, typeof current?.content === 'string' ? current.content : undefined);
        await deleteRecoveryDraft(projectId, path);
        if (state.project?.id === projectId && state.activePath === path) state.editor?.replaceDocument(version.content);
        reflectSavedText(projectId, path, version.content);
        await refreshEditHistoryControls(projectId);
        toast('File restored from history.');
        await render();
      } catch (error) { toast(error instanceof Error ? error.message : 'Could not restore this checkpoint.', 'error'); }
    }));
  };
  await render();
}

async function showSearchDialog(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const projectId = state.project.id;
  modal(`<div class="modal-header"><div><div class="eyebrow">PROJECT SEARCH</div><h2>Find and replace</h2><p>Search text files in this project. Files larger than 2 MiB and binary assets are skipped.</p></div><button class="modal-close" data-modal-close>×</button></div>
    <label class="field-label" for="search-query">Find</label><input class="text-field" id="search-query" placeholder="Text or regular expression" />
    <label class="field-label" for="search-replacement">Replace with</label><input class="text-field" id="search-replacement" placeholder="Replacement text" />
    <div class="search-options"><label><input type="checkbox" id="search-case" /> Match case</label><label><input type="checkbox" id="search-regex" /> Regular expression</label></div>
    <div class="search-filter-grid"><label><span class="field-label">Include (optional)</span><input class="text-field" id="search-include" placeholder="src/**/*.ts" /></label><label><span class="field-label">Exclude (optional)</span><input class="text-field" id="search-exclude" placeholder="**/vendor/**" /></label></div>
    <div class="search-actions"><button class="secondary-button" data-action="search-run">Find all</button><button class="primary-button" data-action="search-replace">Replace all</button></div>
    <div class="search-summary" id="search-summary">Search results will appear here.</div><div class="search-results" id="search-results"></div>
    <div class="modal-footer"><span class="privacy-note">Search runs locally in this browser</span><button class="secondary-button" data-modal-close>Close</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  const options = (): { query: string; caseSensitive: boolean; useRegex: boolean; include?: string; exclude?: string } => ({
    query: modalRoot.querySelector<HTMLInputElement>('#search-query')?.value ?? '',
    caseSensitive: Boolean(modalRoot.querySelector<HTMLInputElement>('#search-case')?.checked),
    useRegex: Boolean(modalRoot.querySelector<HTMLInputElement>('#search-regex')?.checked),
    include: modalRoot.querySelector<HTMLInputElement>('#search-include')?.value.trim() || undefined,
    exclude: modalRoot.querySelector<HTMLInputElement>('#search-exclude')?.value.trim() || undefined,
  });
  const showResults = (matches: SearchMatch[]) => {
    const results = modalRoot.querySelector<HTMLElement>('#search-results');
    const summary = modalRoot.querySelector<HTMLElement>('#search-summary');
    if (summary) summary.textContent = `${matches.length} match${matches.length === 1 ? '' : 'es'} found`;
    if (results) results.innerHTML = matches.slice(0, 300).map((match) => `<button class="search-result" data-search-path="${safeText(match.path)}"><span class="search-result-path">${safeText(match.path)}:${match.line}:${match.column}</span><span class="search-result-preview">${safeText(match.preview)}</span></button>`).join('') || '<div class="empty-bottom">No matches found.</div>';
    if (matches.length > 300 && summary) summary.textContent += ' · showing first 300';
    if (matches.length === 5000 && summary) summary.textContent += ' · result limit reached (5,000)';
  };
  modalRoot.querySelector('[data-action="search-run"]')?.addEventListener('click', async () => {
    const config = options();
    if (!config.query) { toast('Enter text to search for.', 'error'); return; }
    const summary = modalRoot.querySelector<HTMLElement>('#search-summary');
    if (summary) summary.textContent = 'Searching project files…';
    try { showResults(await searchProject(projectId, config, (done, total) => { if (summary) summary.textContent = `Scanning ${done} of ${total} files…`; })); }
    catch (error) { if (summary) summary.textContent = error instanceof Error ? error.message : 'Search failed.'; }
  });
  modalRoot.querySelector('[data-action="search-replace"]')?.addEventListener('click', async () => {
    const config = options();
    if (!config.query) { toast('Enter text to search for.', 'error'); return; }
    const replacement = modalRoot.querySelector<HTMLInputElement>('#search-replacement')?.value ?? '';
    if (!window.confirm('Replace every match in the selected project files? This cannot currently be undone as one operation.')) return;
    try {
      const result = await replaceInProject(projectId, { ...config, replacement });
      await refreshProject();
      await refreshEditHistoryControls(projectId);
      if (state.activePath && result.filesChanged) await openFile(state.activePath);
      const summary = modalRoot.querySelector<HTMLElement>('#search-summary');
      if (summary) summary.textContent = `Replaced ${result.replacements} occurrence(s) across ${result.filesChanged} file(s).`;
      modalRoot.querySelector<HTMLElement>('#search-results')!.replaceChildren();
      toast(`Updated ${result.filesChanged} file(s).`);
    } catch (error) { toast(error instanceof Error ? error.message : 'Replace failed.', 'error'); }
  });
  modalRoot.querySelector<HTMLElement>('#search-results')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-search-path]');
    if (!button) return;
    const path = button.dataset.searchPath!;
    closeModal();
    void openFile(path);
  });
  modalRoot.querySelector<HTMLInputElement>('#search-query')?.focus();
}

async function renameSelectedPath(): Promise<void> {
  if (!state.project || !state.selectedTreePath) { toast('Select a file or folder first.', 'error'); return; }
  const current = state.selectedTreePath;
  const suggested = current.split('/').at(-1) ?? current;
  const name = window.prompt('New name (or project-relative path):', suggested);
  if (!name) return;
  const parent = current.includes('/') ? current.slice(0, current.lastIndexOf('/') + 1) : '';
  const destination = name.includes('/') ? name : `${parent}${name}`;
  try {
    await flushPendingWrites(state.project.id);
    await moveProjectPath(state.project.id, current, destination);
    state.openTabs = state.openTabs.map((path) => path === current || path.startsWith(`${current}/`) ? `${destination}${path.slice(current.length)}` : path);
    if (state.activePath && (state.activePath === current || state.activePath.startsWith(`${current}/`))) state.activePath = `${destination}${state.activePath.slice(current.length)}`;
    state.selectedTreePath = destination;
    await refreshProject();
    if (state.activePath) await openFile(state.activePath);
    renderTabs();
    toast('Project item renamed. Save folder to write the change to your Chromebook folder.');
  } catch (error) { toast(error instanceof Error ? error.message : 'Could not rename project item.', 'error'); }
}

async function renameCurrentProject(): Promise<void> {
  if (!state.project) return;
  const name = window.prompt('Project name:', state.project.name);
  if (!name) return;
  try { await renameProject(state.project.id, name); await refreshProject(); toast('Project renamed.'); }
  catch (error) { toast(error instanceof Error ? error.message : 'Could not rename project.', 'error'); }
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
  let previous = await getFile(projectId, SCENE_FILE_PATH);
  if (previous?.external) previous = await loadProjectFile(projectId, SCENE_FILE_PATH);
  await saveTextFile(projectId, SCENE_FILE_PATH, serialized, typeof previous?.content === 'string' ? previous.content : undefined);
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
    const draftTimer = state.draftSaveTimers.get(key);
    if (draftTimer) window.clearTimeout(draftTimer);
    state.draftSaveTimers.delete(key);
    await state.recoveryWrites.get(key);
    await persistRecoveryDraft(pending).catch(() => undefined);
    await saveTextFile(projectId, pending.path, pending.content, pending.previousContent);
    if (state.pendingFileWrites.get(key) === pending) {
      state.pendingFileWrites.delete(key);
      await deleteRecoveryDraft(projectId, pending.path);
    }
    if (pending.path === SCENE_FILE_PATH && state.project?.id === projectId && state.scene) {
      try {
        const document = JSON.parse(pending.content) as SceneDocument;
        if (document.version === 1 && Array.isArray(document.objects)) state.scene.load(document);
      } catch { log('Scene JSON has a parse error; the last valid 3D scene remains active.', 'error'); }
    }
    reflectSavedText(projectId, pending.path, pending.content);
    void refreshEditHistoryControls(projectId);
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

async function showFolderConflictDialog(projectId: string, paths: string[]): Promise<void> {
  const remaining = [...paths];
  const render = async () => {
    const files = await getFiles(projectId, { hydrate: false });
    const linked = await getFolderHandle(projectId);
    const deleted = new Set((linked?.deletedFileBaselines ?? []).map((item) => item.path));
    const rows = remaining.map((path) => {
      const file = files.find((item) => item.path === path);
      const hasLocalCopy = Boolean(file && !file.external);
      const isQueuedDeletion = deleted.has(path) && !file;
      if (isQueuedDeletion) {
        const actions = `<div class="conflict-actions"><button class="secondary-button" data-conflict-path="${safeText(path)}" data-conflict-choice="keep-folder">Keep folder copy</button><button class="secondary-button" data-conflict-path="${safeText(path)}" data-conflict-choice="delete-folder">Delete changed copy</button></div>`;
        return `<div class="conflict-item"><div class="history-copy"><strong>${safeText(path)}</strong><small>This file was deleted in Editor but changed in the connected folder. Keep the updated folder copy, or explicitly confirm its deletion.</small></div>${actions}</div>`;
      }
      const actions = `<div class="conflict-actions"><button class="secondary-button" data-conflict-path="${safeText(path)}" data-conflict-choice="use-folder">Use folder copy</button>${hasLocalCopy ? `<button class="secondary-button" data-conflict-path="${safeText(path)}" data-conflict-choice="keep-editor">Keep Editor copy</button>` : ''}</div>`;
      return `<div class="conflict-item"><div class="history-copy"><strong>${safeText(path)}</strong><small>${hasLocalCopy ? 'Editor has a local copy that can be kept or replaced.' : 'Only the connected-folder copy is currently available in Editor.'}</small></div>${actions}</div>`;
    }).join('');
    modal(`<div class="modal-header"><div><div class="eyebrow">FOLDER SYNC CONFLICTS</div><h2>Save paused safely</h2><p>Editor checked the whole save before writing. No connected-folder files were changed. Choose how to resolve each conflict.</p></div><button class="modal-close" data-modal-close>×</button></div>
      <div class="conflict-list">${rows}</div>
      <div class="modal-footer"><span class="privacy-note">After resolving, choose Save folder again.</span><button class="secondary-button" data-modal-close>Close</button></div>`);
    modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
    modalRoot.querySelectorAll<HTMLButtonElement>('[data-conflict-path]').forEach((button) => button.addEventListener('click', async () => {
      const path = button.dataset.conflictPath!;
      const choice = button.dataset.conflictChoice as 'keep-editor' | 'use-folder' | 'keep-folder' | 'delete-folder';
      const labels = { 'keep-editor': 'Keep the Editor copy and allow it to replace the connected-folder copy on the next save', 'use-folder': 'Use the connected-folder copy and replace the local Editor copy', 'keep-folder': 'Keep the changed folder file and cancel its queued deletion', 'delete-folder': 'Permanently delete the changed folder file' };
      if (!window.confirm(`${labels[choice]} for “${path}”?`)) return;
      try {
        await resolveFolderConflict(projectId, path, choice);
        const index = remaining.indexOf(path);
        if (index >= 0) remaining.splice(index, 1);
        await refreshProject();
        if (state.project?.id === projectId && state.activePath === path && files.some((item) => item.path === path)) await openFile(path);
        toast(`Resolved folder conflict: ${path}`);
        if (!remaining.length) {
          closeModal();
          toast('All conflicts resolved. Choose Save folder to apply the selected copies.');
        } else await render();
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not resolve this conflict.', 'error');
      }
    }));
  };
  await render();
}

async function handleSaveFolder(): Promise<void> {
  if (!state.project) return;
  const projectId = state.project.id;
  try {
    await flushPendingWrites(projectId);
    const warnings = await saveProjectToFolder(projectId);
    toast(warnings.length
      ? `Saved changes. ${warnings.join('; ')}.`
      : 'Project files written to the connected Chromebook folder.');
    setStatus(warnings.length ? 'Saved with folder items preserved' : 'Saved to Chromebook folder');
  } catch (error) {
    if (error instanceof FolderSyncConflictError) {
      await showFolderConflictDialog(projectId, error.paths);
      return;
    }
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
  if (!state.project || !state.selectedTreePath) { toast('Select a file or folder first.', 'error'); return; }
  const path = state.selectedTreePath;
  const explicitTarget = state.files.find((item) => item.path === path);
  const isImplicitDirectory = !explicitTarget && state.files.some((item) => item.path.startsWith(`${path}/`));
  const target = explicitTarget ?? (isImplicitDirectory ? { kind: 'directory' as const } : undefined);
  if (!target) { toast('Selected project item no longer exists.', 'error'); return; }
  const affectedPaths = state.files.filter((item) => item.path === path || (target.kind === 'directory' && item.path.startsWith(`${path}/`))).map((item) => item.path);
  if (!window.confirm(`Delete ${target.kind === 'directory' ? 'folder and its contents' : 'file'} “${path}” from this local project?`)) return;
  await flushPendingWrites(state.project.id);
  for (const affected of affectedPaths) {
    const pendingKey = `${state.project.id}\u0000${affected}`;
    const pendingTimer = state.fileSaveTimers.get(pendingKey);
    if (pendingTimer) window.clearTimeout(pendingTimer);
    state.fileSaveTimers.delete(pendingKey);
    const draftTimer = state.draftSaveTimers.get(pendingKey);
    if (draftTimer) window.clearTimeout(draftTimer);
    state.draftSaveTimers.delete(pendingKey);
    state.pendingFileWrites.delete(pendingKey);
  }
  await deleteProjectPath(state.project.id, path);
  state.openTabs = state.openTabs.filter((tab) => !affectedPaths.includes(tab));
  if (state.activePath && affectedPaths.includes(state.activePath)) {
    if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
    state.activePath = undefined;
    state.editor?.destroy();
    state.editor = undefined;
    editorEmpty.classList.remove('hidden');
    codeHost.style.display = 'none';
    el('#binary-view').classList.remove('visible');
  }
  state.selectedTreePath = undefined;
  await refreshProject();
  await refreshEditHistoryControls(state.project.id);
  renderTabs();
  toast(`${target.kind === 'directory' ? 'Folder' : 'File'} deleted from the local project. Save folder to apply it to your Chromebook folder.`);
}

function bindEvents(): void {
  bindPanelSplitters();
  treeHost.addEventListener('scroll', () => {
    if (treeScrollFrame) cancelAnimationFrame(treeScrollFrame);
    treeScrollFrame = requestAnimationFrame(() => renderTree());
  }, { passive: true });
  document.querySelectorAll<HTMLButtonElement>('[data-workspace]').forEach((button) => button.addEventListener('click', () => { void setWorkspace(button.dataset.workspace as WorkspaceId); }));
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      void showSearchDialog();
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'h') { event.preventDefault(); void showFileHistoryDialog(); }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      void performSavedTextEdit(event.shiftKey ? 'redo' : 'undo');
    }
  });
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const actionButton = target.closest<HTMLElement>('[data-action]');
    if (actionButton) {
      const action = actionButton.dataset.action;
      if (actionButton.closest('.modal-card') && action !== 'search-run' && action !== 'search-replace' && action !== 'history-checkpoint' && action !== 'persist-storage') closeModal();
      if (action === 'new-project') void showNewProjectDialog();
      else if (action === 'open-folder') void handleFolderOpen();
      else if (action === 'import-zip') el<HTMLInputElement>('#zip-input').click();
      else if (action === 'import-files') el<HTMLInputElement>('#files-input').click();
      else if (action === 'export-file') void handleExportFile();
      else if (action === 'export-zip') void handleExport();
      else if (action === 'new-file') void createNewFile();
      else if (action === 'new-folder') void createNewFolder();
      else if (action === 'search-project') void showSearchDialog();
      else if (action === 'file-history') void showFileHistoryDialog();
      else if (action === 'undo-saved-edit') void performSavedTextEdit('undo');
      else if (action === 'redo-saved-edit') void performSavedTextEdit('redo');
      else if (action === 'rename-selected') void renameSelectedPath();
      else if (action === 'rename-project') void renameCurrentProject();
      else if (action === 'refresh-tree') void refreshProject();
      else if (action === 'toggle-bottom') { state.bottomVisible = !state.bottomVisible; applyLayoutSizes(); persistLayoutSizes(); }
      else if (action === 'storage-info') void showStorageDialog();
      else if (action === 'duplicate-project' && state.project) void duplicateProjectFromList(state.project);
      else if (action === 'delete-project' && state.project) void deleteProjectFromList(state.project);
      else if (action === 'assets-info') toast('The shared asset browser is part of the next foundation increment. Assets already live in the common project file system.');
      else if (action === 'settings') void showProjectSettings();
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
    modal(`<div class="modal-header"><div><div class="eyebrow">PROJECT ACTIONS</div><h2>${safeText(state.project.name)}</h2><p>Manage this project's local files.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="project-actions-list"><button data-action="save-folder">↧ Save changes to connected folder</button><button data-action="export-file">⇩ Export selected file</button><button data-action="export-zip">⇩ Export ZIP backup</button><button data-action="rename-selected">✎ Rename selected file/folder</button><button data-action="rename-project">✎ Rename project</button><button data-action="duplicate-project">⧉ Duplicate project</button><button data-action="storage-info">◉ Storage usage</button><button data-action="delete-project">× Delete local project</button><button data-action="search-project">⌕ Find and replace</button><button data-action="file-history">◷ File history</button><button data-action="delete-file">− Delete selected file/folder</button></div><div class="modal-footer"><span class="privacy-note">No remote sync is active</span><button class="secondary-button" data-modal-close>Close</button></div>`);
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
