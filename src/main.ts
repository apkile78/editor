import './styles.css';
import { mountShell } from './ui/shell';
import { CodeEditor, type CodeProblem } from './editors/code-editor';
import { AssetRegistry } from './core/asset-registry';
import { type AssetLibraryDocument } from './core/asset-library';
import { AssetBrowser } from './ui/asset-browser';
import { ThreeWorkshop, type SelectionInfo } from './viewport/three-workshop';
import { GameStudio } from './viewport/game-studio';
import { VisualStudio, createDefaultVisualDesign, validateVisualDesign, type VisualDesignDocument } from './viewport/visual-studio';
import { NodeGraphEditor, createDefaultNodeGraph, validateNodeGraph, type NodeGraphDocument } from './viewport/node-graph';
import { GameRuntime, collectGameRuntimeAssets } from './viewport/game-runtime';
import type { GameSceneDocument, ProjectFileRecord, ProjectRecord, SceneDocument, SceneObjectRecord, TreeNode, WorkspaceId } from './core/types';
import { GAME_SCENE_FILE_PATH, SCENE_FILE_PATH } from './core/types';
import { createBlankProject, createDirectory, createFile, createGameProject, createWebProject, downloadBlob, exportProjectZip, importFilesIntoProject, importZip, loadProjectFile, openFolderAsProject, saveProjectToFolder, saveTextFile, hasConnectedFolder, moveProjectPath, deleteProjectPath, renameProject, duplicateProject, recordFileOperation, applyFileOperation, FolderSyncConflictError, resolveFolderConflict } from './core/projects';
import { applyTextEdit, createFileVersion, deleteRecoveryDraft, deleteProject as deleteStoredProject, getFile, getFileVersion, getFiles, getProject, getProjectStorageStats, getRecoveryDraft, getFolderHandle, getTextEditHistory, getProjectOperationHistory, clearProjectOperationHistory, listFileVersions, listProjects, putRecoveryDraft } from './core/storage';
import { searchProject, replaceInProject, type SearchMatch } from './core/search';
import { BrowserRuntime, checkRuntimeCapabilities, type RuntimeLogMessage, type RuntimeProjectFile } from './runtime/browser-runtime';
import { BrowserPreviewAdapter, RuntimeManager, WebAssemblyRuntimeAdapter } from './runtime/manager';
import { commandExecutionNote, defaultProjectConfig, getProjectKindLabel, inferProjectConfig, loadProjectConfig, saveProjectConfig, type ProjectCommand, type ProjectConfig, type ProjectKind, type RuntimeTarget } from './core/project-config';
import { CommandRegistry, ExtensionRegistry, WorkspaceLayoutStore, type WorkspaceKey, type WorkspaceLayoutSnapshot } from './workspace/workspace-manager';
import { SandboxedExtensionManager, inspectExtensionPackage, type ExtensionPackagePermission } from './workspace/extension-host';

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
  projectConfig?: ProjectConfig;
  files: ProjectFileRecord[];
  activePath?: string;
  openTabs: string[];
  workspace: WorkspaceId;
  editor?: CodeEditor;
  splitEditor?: CodeEditor;
  splitVisible: boolean;
  scene?: ThreeWorkshop;
  gameStudio?: GameStudio;
  gameRuntime?: GameRuntime;
  gameRuntimeStarting: boolean;
  gameSaveTimers: Map<string, number>;
  pendingGameWrites: Map<string, GameSceneDocument>;
  assetRegistry?: AssetRegistry;
  assetBrowser?: AssetBrowser;
  visualStudio?: VisualStudio;
  nodeGraphStudio?: NodeGraphEditor;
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
} = { files: [], openTabs: [], workspace: 'code', splitVisible: false, collapsed: new Set(), bottomVisible: true, bottomMode: 'output', treeNodes: [], treeRows: [], sceneSaveTimers: new Map(), gameSaveTimers: new Map(), pendingGameWrites: new Map(), gameRuntimeStarting: false, fileSaveTimers: new Map(), pendingFileWrites: new Map(), pendingSceneWrites: new Map(), draftSaveTimers: new Map(), recoveryWrites: new Map() };
const runtimeManager = new RuntimeManager();
const workspaceLayouts = new WorkspaceLayoutStore();
const commandRegistry = new CommandRegistry();
const extensionRegistry = new ExtensionRegistry();
const sandboxedExtensionManager = new SandboxedExtensionManager(commandRegistry);
let pendingExtensionFile: File | undefined;
runtimeManager.register(new BrowserPreviewAdapter(async (request) => {
  if (request.action === 'browser-preview') {
    if (!state.files.some((file) => file.kind === 'file' && /\.html?$/i.test(file.path))) throw new Error('This project has no HTML entry file.');
    await setWorkspace('code'); closeModal(); openPreviewPane(); void runPreview();
    return { status: 'started', message: 'Sandboxed browser preview requested.' };
  }
  if (request.action === 'game-playtest') {
    await setWorkspace('game'); closeModal(); await startGameRuntime();
    return { status: 'started', message: 'Built-in 2D playtest started.' };
  }
  throw new Error('Choose a supported browser action before launching this project.');
}));
runtimeManager.register(new WebAssemblyRuntimeAdapter());

const codeHost = el<HTMLDivElement>('#code-editor-host');
const splitCodeHost = el<HTMLDivElement>('#code-editor-split-host');
const splitPane = el<HTMLElement>('#code-split-pane');
const codePaneLayout = el<HTMLElement>('#code-pane-layout');
const editorEmpty = el<HTMLDivElement>('#editor-empty');
const sceneHost = el<HTMLDivElement>('#scene-viewport');
const sceneSurface = el<HTMLElement>('#scene-surface');
const gameSurface = el<HTMLElement>('#game-surface');
const assetSurface = el<HTMLElement>('#asset-surface');
const codeSurface = el<HTMLElement>('#code-surface');
const comingSoon = el<HTMLElement>('#coming-soon');
const visualStudioHost = el<HTMLElement>('#visual-studio-host');
const nodeGraphSurface = el<HTMLElement>('#node-graph-surface');
const nodeGraphHost = el<HTMLElement>('#node-graph-host');
let nodeGraphSaveTimer = 0;
let pendingNodeGraphSave: { projectId: string; document: NodeGraphDocument } | undefined;
let visualSaveTimer = 0;
let pendingVisualSave: { projectId: string; document: VisualDesignDocument } | undefined;
const inspectorContent = el<HTMLElement>('#inspector-content');
const toastRoot = el<HTMLElement>('#toast-root');
let activeBinaryUrl: string | undefined;
let fileOperationBusy = false;
const modalRoot = el<HTMLElement>('#modal-root');
const treeHost = el<HTMLElement>('#project-tree');
const tabHost = el<HTMLElement>('#editor-tabs');
const bottomContent = el<HTMLElement>('#bottom-content');
const previewSurface = el<HTMLElement>('#preview-surface');
const previewHost = el<HTMLElement>('#preview-frame-host');
const previewFrameWrap = el<HTMLElement>('#preview-frame-wrap');
const previewEntrySelect = el<HTMLSelectElement>('#preview-entry');
const workContent = el<HTMLElement>('#work-content');
let browserRuntime: BrowserRuntime | undefined;
let previewIsOpen = false;
let previewIsRunning = false;
let previewAutoRefresh = true;
let previewBuildBusy = false;
let previewRunToken = 0;
let previewEntryPath = '';
let previewRefreshTimer = 0;
let runtimeMessages: RuntimeLogMessage[] = [];
let previewSafetyAcknowledged = false;
let gameRuntimeSafetyAcknowledged = false;
let currentCodeProblems: Array<CodeProblem & { path: string }> = [];

function toast(message: string, tone: 'normal' | 'error' = 'normal'): void {
  const item = document.createElement('div');
  item.className = `toast ${tone === 'error' ? 'error' : ''}`;
  item.textContent = message;
  toastRoot.append(item);
  window.setTimeout(() => item.remove(), 3600);
}

function setStatus(message: string): void { el('#status-message').textContent = message; }
function queueNodeGraphSave(projectId: string, document: NodeGraphDocument): void {
  if (pendingNodeGraphSave && pendingNodeGraphSave.projectId !== projectId) void flushNodeGraphSave(pendingNodeGraphSave.projectId);
  pendingNodeGraphSave = { projectId, document: structuredClone(document) };
  window.clearTimeout(nodeGraphSaveTimer);
  nodeGraphSaveTimer = window.setTimeout(() => { void flushNodeGraphSave(projectId); }, 300);
}

async function flushNodeGraphSave(projectId: string): Promise<void> {
  window.clearTimeout(nodeGraphSaveTimer);
  if (!pendingNodeGraphSave || pendingNodeGraphSave.projectId !== projectId) return;
  const pending = pendingNodeGraphSave;
  pendingNodeGraphSave = undefined;
  const existing = await getFile(projectId, 'graphs/main.graph.json');
  await saveTextFile(projectId, 'graphs/main.graph.json', JSON.stringify(pending.document, null, 2));
  if (!existing && state.project?.id === projectId) await refreshProject();
  if (state.project?.id === projectId) setStatus('Node graph saved');
}

function queueVisualSave(projectId: string, document: VisualDesignDocument): void {
  pendingVisualSave = { projectId, document: structuredClone(document) };
  window.clearTimeout(visualSaveTimer);
  visualSaveTimer = window.setTimeout(() => { void flushVisualSave(projectId); }, 300);
}

async function flushVisualSave(projectId: string): Promise<void> {
  window.clearTimeout(visualSaveTimer);
  if (!pendingVisualSave || pendingVisualSave.projectId !== projectId) return;
  const pending = pendingVisualSave;
  pendingVisualSave = undefined;
  const existing = await getFile(projectId, 'design/design.json');
  await saveTextFile(projectId, 'design/design.json', JSON.stringify(pending.document, null, 2));
  if (!existing && state.project?.id === projectId) await refreshProject();
  if (state.project?.id === projectId) setStatus('Design saved');
}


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

async function refreshFileOperationControls(projectId = state.project?.id): Promise<void> {
  const undoButtons = document.querySelectorAll<HTMLButtonElement>('[data-action="undo-file-operation"]');
  const redoButtons = document.querySelectorAll<HTMLButtonElement>('[data-action="redo-file-operation"]');
  if (!projectId) {
    undoButtons.forEach((button) => { button.disabled = true; });
    redoButtons.forEach((button) => { button.disabled = true; });
    return;
  }
  try {
    const [history, connected] = await Promise.all([getProjectOperationHistory(projectId), hasConnectedFolder(projectId)]);
    if (state.project?.id !== projectId) return;
    undoButtons.forEach((button) => { button.disabled = fileOperationBusy || connected || history.undo.length === 0; });
    redoButtons.forEach((button) => { button.disabled = fileOperationBusy || connected || history.redo.length === 0; });
    const reason = connected ? 'Structural undo is disabled while a Chromebook folder is connected.' : 'Undo the last local file or folder operation.';
    undoButtons.forEach((button) => { button.title = reason; });
    redoButtons.forEach((button) => { button.title = connected ? reason : 'Redo the last undone local file or folder operation.'; });
  } catch (error) {
    log(error instanceof Error ? error.message : 'Could not read file-operation history.', 'error');
  }
}

async function performFileOperation(direction: 'undo' | 'redo'): Promise<void> {
  if (!state.project || fileOperationBusy) return;
  const projectId = state.project.id;
  fileOperationBusy = true;
  await refreshFileOperationControls(projectId);
  try {
    if (await hasConnectedFolder(projectId)) {
      toast('File-operation undo is disabled while a Chromebook folder is connected. Save or disconnect the folder before using structural undo.', 'error');
      return;
    }
    await flushPendingWrites(projectId);
    const entry = await applyFileOperation(projectId, direction);
    if (!entry) { toast(direction === 'undo' ? 'There are no file operations to undo.' : 'There are no file operations to redo.'); return; }
    if (entry.pathMap) {
      const remap: Record<string, string> = {};
      for (const [from, to] of Object.entries(entry.pathMap)) remap[direction === 'undo' ? to : from] = direction === 'undo' ? from : to;
      const remapPath = (path: string | undefined) => path ? (remap[path] ?? path) : undefined;
      state.openTabs = state.openTabs.map((path) => remapPath(path) ?? path);
      state.activePath = remapPath(state.activePath);
      state.selectedTreePath = remapPath(state.selectedTreePath);
    }
    await refreshProject();
    const available = new Set(state.files.filter((file) => file.kind === 'file').map((file) => file.path));
    state.openTabs = state.openTabs.filter((path) => available.has(path));
    if (state.activePath && !available.has(state.activePath)) state.activePath = undefined;
    renderTabs();
    if (state.activePath) await openFile(state.activePath);
    else {
      state.editor?.destroy(); state.editor = undefined;
      state.splitEditor?.destroy(); state.splitEditor = undefined;
      splitPane.classList.add('hidden'); codePaneLayout.classList.remove('split-active'); state.splitVisible = false;
      if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
      codeHost.style.display = 'none';
      el('#binary-view').classList.remove('visible');
      editorEmpty.classList.remove('hidden');
      el('#active-breadcrumb').textContent = 'No file selected';
    }
    await refreshFileOperationControls(projectId);
    const verb = direction === 'undo' ? 'Undid' : 'Redid';
    setStatus(`${verb} ${entry.label}`);
    toast(`${verb} ${entry.label}.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : `Could not ${direction} the file operation.`, 'error');
  } finally {
    fileOperationBusy = false;
    await refreshFileOperationControls(projectId);
  }
}

const MAX_OPERATION_SNAPSHOT_BYTES = 12 * 1024 * 1024;

async function captureProjectFileSnapshot(projectId: string, paths: string[], snapshotCopies = 1): Promise<ProjectFileRecord[] | undefined> {
  const unique = [...new Set(paths)];
  const metadata = await getFiles(projectId, { hydrate: false });
  const selected = metadata.filter((file) => unique.includes(file.path));
  if (selected.length !== unique.length) throw new Error('One or more project files changed before the operation could be recorded.');
  const estimatedBytes = selected.reduce((sum, file) => sum + file.size, 0) * snapshotCopies;
  if (estimatedBytes > MAX_OPERATION_SNAPSHOT_BYTES) return undefined;
  const hydrated = await Promise.all(selected.map((file) => getFile(projectId, file.path)));
  return hydrated.filter((file): file is ProjectFileRecord => Boolean(file));
}

async function recordOperationIfLocal(
  projectId: string, label: string, before: ProjectFileRecord[] | undefined, after: ProjectFileRecord[] | undefined, options: { pathMap?: Record<string, string> } = {},
): Promise<void> {
  if (await hasConnectedFolder(projectId)) {
    // Operations made while a folder is connected are not journaled. Clear older
    // entries too, so Undo can never jump across an unrecorded structural change.
    await clearProjectOperationHistory(projectId);
    await refreshFileOperationControls(projectId);
    toast('This change is queued for your connected folder. Structural Undo/Redo is paused and earlier structural history was cleared.', 'normal');
    return;
  }
  if (!before || !after) { await clearProjectOperationHistory(projectId); await refreshFileOperationControls(projectId); toast('Change saved, but it was too large to keep in the local Undo history. Earlier structural undo entries were cleared to preserve the correct operation order.', 'normal'); return; }
  const recorded = await recordFileOperation(projectId, label, before, after, options);
  await refreshFileOperationControls(projectId);
  if (!recorded) toast('Change saved, but this operation is too large to keep in the local Undo history. Export a backup before making further large changes.', 'normal');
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

interface ContextMenuAction { label: string; run?: () => void | Promise<void>; danger?: boolean; disabled?: boolean; separator?: boolean }
let activeContextMenu: HTMLElement | undefined;
let contextMenuDismiss: ((event: Event) => void) | undefined;

function closeContextMenu(): void {
  activeContextMenu?.remove();
  activeContextMenu = undefined;
  if (contextMenuDismiss) {
    document.removeEventListener('pointerdown', contextMenuDismiss, true);
    document.removeEventListener('keydown', contextMenuDismiss, true);
    window.removeEventListener('blur', contextMenuDismiss);
    contextMenuDismiss = undefined;
  }
}

function showContextMenuAt(x: number, y: number, items: ContextMenuAction[]): void {
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'editor-context-menu';
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    if (item.separator) {
      const separator = document.createElement('div');
      separator.className = 'context-menu-separator';
      menu.append(separator);
      continue;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `context-menu-item${item.danger ? ' danger' : ''}`;
    button.textContent = item.label;
    button.disabled = Boolean(item.disabled);
    button.setAttribute('role', 'menuitem');
    button.addEventListener('click', () => {
      closeContextMenu();
      void Promise.resolve(item.run?.()).catch((error) => toast(error instanceof Error ? error.message : 'Context-menu action failed.', 'error'));
    });
    menu.append(button);
  }
  document.body.append(menu);
  activeContextMenu = menu;
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - rect.width - 6))}px`;
  menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - rect.height - 6))}px`;
  contextMenuDismiss = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
    if (event instanceof PointerEvent && menu.contains(event.target as Node)) return;
    closeContextMenu();
  };
  document.addEventListener('pointerdown', contextMenuDismiss, true);
  document.addEventListener('keydown', contextMenuDismiss, true);
  window.addEventListener('blur', contextMenuDismiss);
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
}

function showContextMenu(event: MouseEvent, items: ContextMenuAction[]): void {
  event.preventDefault();
  event.stopPropagation();
  showContextMenuAt(event.clientX, event.clientY, items);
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
  workspaceLayouts.saveCurrent({ activeWorkspace: state.workspace as WorkspaceKey, sidebarWidth: layoutSizes.sidebar, inspectorWidth: layoutSizes.inspector, bottomHeight: layoutSizes.bottom, bottomVisible: state.bottomVisible });
}

function restoreLayoutSizes(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? '{}') as Partial<typeof layoutSizes> & { bottomVisible?: boolean };
    const versioned = workspaceLayouts.getCurrent();
    if (versioned) {
      layoutSizes.sidebar = Math.min(480, Math.max(180, versioned.sidebarWidth));
      layoutSizes.inspector = Math.min(440, Math.max(200, versioned.inspectorWidth));
      layoutSizes.bottom = Math.min(Math.round(window.innerHeight * 0.55), Math.max(92, versioned.bottomHeight));
      state.bottomVisible = versioned.bottomVisible;
    } else {
      if (Number.isFinite(saved.sidebar)) layoutSizes.sidebar = Math.min(480, Math.max(180, saved.sidebar!));
      if (Number.isFinite(saved.inspector)) layoutSizes.inspector = Math.min(440, Math.max(200, saved.inspector!));
      if (Number.isFinite(saved.bottom)) layoutSizes.bottom = Math.min(Math.round(window.innerHeight * 0.55), Math.max(92, saved.bottom!));
      if (typeof saved.bottomVisible === 'boolean') state.bottomVisible = saved.bottomVisible;
    }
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

function renderRuntimeConsole(): void {
  if (!runtimeMessages.length) {
    bottomContent.innerHTML = '<div class="empty-bottom">No runtime messages yet. Click Run to start the selected HTML project.</div>';
    return;
  }
  bottomContent.innerHTML = runtimeMessages.map((entry) => {
    const time = new Date(entry.timestamp).toLocaleTimeString();
    const level = entry.level.toUpperCase();
    return `<div class="runtime-console-line ${entry.level}"><span class="runtime-time">${safeText(time)}</span><span class="runtime-level">${safeText(level)}</span><span>${safeText(entry.message)}</span></div>`;
  }).join('');
  bottomContent.scrollTop = bottomContent.scrollHeight;
}

function updateProblemsTabLabel(): void {
  const tab = document.querySelector<HTMLButtonElement>('[data-bottom="problems"]');
  if (tab) tab.textContent = currentCodeProblems.length ? `PROBLEMS (${currentCodeProblems.length})` : 'PROBLEMS';
}

function renderProblems(): void {
  updateProblemsTabLabel();
  if (!currentCodeProblems.length) {
    bottomContent.innerHTML = '<div class="problem-empty-note">No syntax issues found in the active file. This lightweight check is not a full compiler or type checker.</div>';
    return;
  }
  bottomContent.innerHTML = `<div class="problem-list">${currentCodeProblems.map((problem) => `<button class="problem-row" data-problem-path="${safeText(problem.path)}" data-problem-line="${problem.line}"><span class="problem-icon ${problem.severity}">${problem.severity === 'error' ? '●' : '▲'}</span><span class="problem-message">${safeText(problem.message)}</span><span class="problem-location">${safeText(problem.path)}:${problem.line}:${problem.column}</span></button>`).join('')}</div>`;
}

function showProblemsPanel(): void {
  state.bottomMode = 'problems';
  state.bottomVisible = true;
  applyLayoutSizes();
  document.querySelectorAll('[data-bottom]').forEach((item) => item.classList.toggle('active', (item as HTMLElement).dataset.bottom === 'problems'));
  renderProblems();
}

function updateCursorStatus(line: number, column: number): void {
  const target = document.querySelector<HTMLElement>('#editor-cursor-status');
  if (target) target.textContent = `Ln ${line}, Col ${column}`;
}

function appendRuntimeMessage(message: RuntimeLogMessage): void {
  runtimeMessages.push(message);
  if (runtimeMessages.length > 300) runtimeMessages.splice(0, runtimeMessages.length - 300);
  if (state.bottomMode === 'console') renderRuntimeConsole();
}

function showRuntimeConsole(): void {
  state.bottomMode = 'console';
  state.bottomVisible = true;
  applyLayoutSizes();
  document.querySelectorAll('[data-bottom]').forEach((item) => item.classList.toggle('active', (item as HTMLElement).dataset.bottom === 'console'));
  renderRuntimeConsole();
}

function updatePreviewControls(): void {
  const runButton = document.querySelector<HTMLButtonElement>('[data-action="run-preview"]');
  const stopButton = document.querySelector<HTMLButtonElement>('[data-action="stop-preview"]');
  const autoButton = document.querySelector<HTMLButtonElement>('[data-action="toggle-preview-auto"]');
  const hasHtmlEntry = state.files.some((file) => file.kind === 'file' && ['html', 'htm'].includes(extension(file.path)));
  if (runButton) runButton.disabled = !state.project || !hasHtmlEntry || previewBuildBusy;
  if (stopButton) stopButton.disabled = !previewIsRunning;
  previewEntrySelect.disabled = !hasHtmlEntry || previewBuildBusy;
  if (autoButton) {
    autoButton.classList.toggle('selected', previewAutoRefresh);
    autoButton.textContent = previewAutoRefresh ? 'Auto ✓' : 'Auto';
    autoButton.title = previewAutoRefresh ? 'Automatic preview refresh is on' : 'Automatic preview refresh is off';
  }
}

function renderPreviewEntries(): void {
  const entries = state.files.filter((file) => file.kind === 'file' && ['html', 'htm'].includes(extension(file.path))).map((file) => file.path).sort((a, b) => {
    if (a.toLowerCase() === 'index.html') return -1;
    if (b.toLowerCase() === 'index.html') return 1;
    return a.localeCompare(b);
  });
  if (!entries.includes(previewEntryPath)) previewEntryPath = entries[0] ?? '';
  previewEntrySelect.innerHTML = entries.map((path) => `<option value="${safeText(path)}">${safeText(path)}</option>`).join('');
  previewEntrySelect.disabled = entries.length === 0 || previewBuildBusy;
  if (previewEntryPath) previewEntrySelect.value = previewEntryPath;
  if (!entries.length) previewEntrySelect.innerHTML = '<option value="">No HTML entry file</option>';
  updatePreviewControls();
}

function openPreviewPane(): void {
  previewIsOpen = true;
  previewSurface.classList.toggle('hidden', state.workspace !== 'code');
  workContent.classList.toggle('preview-open', state.workspace === 'code');
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  renderPreviewEntries();
}

function closePreviewPane(): void {
  stopPreview();
  previewIsOpen = false;
  previewSurface.classList.add('hidden');
  workContent.classList.remove('preview-open');
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function stopPreview(): void {
  previewRunToken += 1;
  if (previewRefreshTimer) window.clearTimeout(previewRefreshTimer);
  previewRefreshTimer = 0;
  browserRuntime?.stop();
  previewIsRunning = false;
  updatePreviewControls();
  setStatus('Preview stopped');
}

function schedulePreviewRefresh(): void {
  if (!previewIsOpen || !previewIsRunning || !previewAutoRefresh || previewBuildBusy || !previewEntryPath) return;
  if (previewRefreshTimer) window.clearTimeout(previewRefreshTimer);
  previewRefreshTimer = window.setTimeout(() => {
    previewRefreshTimer = 0;
    void runPreview(true);
  }, 800);
}

const PREVIEW_FILE_EXTENSIONS = new Set([
  'html', 'htm', 'js', 'mjs', 'cjs', 'css', 'json', 'svg', 'txt', 'xml', 'webmanifest',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm', 'wasm', 'pdf',
]);
const PREVIEW_IGNORED_PARTS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.output', '.cache', '.pytest_cache', '.venv', 'venv']);

async function collectPreviewFiles(projectId: string): Promise<RuntimeProjectFile[]> {
  const metadata = await getFiles(projectId, { hydrate: false });
  const candidates = metadata.filter((file) => file.kind === 'file' && PREVIEW_FILE_EXTENSIONS.has(extension(file.path)) && !file.path.split('/').some((part) => PREVIEW_IGNORED_PARTS.has(part)));
  if (candidates.length > 800) throw new Error(`Preview found ${candidates.length} web assets. The current safety limit is 800 files. Exclude dependencies and generated output first.`);
  const result: RuntimeProjectFile[] = [];
  let bytes = 0;
  for (const meta of candidates) {
    let file = meta.external ? await loadProjectFile(projectId, meta.path) : await getFile(projectId, meta.path);
    if (!file || file.kind !== 'file') continue;
    const size = typeof file.content === 'string' ? new Blob([file.content]).size : file.content.size;
    if (size > 8 * 1024 * 1024) {
      log(`Skipped “${file.path}” (${formatBytes(size)}); single preview assets are limited to 8 MiB.`, 'error');
      continue;
    }
    bytes += size;
    if (bytes > 18 * 1024 * 1024) throw new Error(`Preview assets exceed the 18 MiB safety limit (${formatBytes(bytes)} so far). Remove or exclude large assets and retry.`);
    result.push({ path: file.path, mimeType: file.mimeType, content: file.content });
  }
  return result;
}

async function runPreview(automatic = false): Promise<void> {
  if (!state.project || previewBuildBusy) return;
  if (!automatic && !previewSafetyAcknowledged) {
    const accepted = window.confirm('Editor will run this project inside an isolated browser sandbox. The preview cannot access Editor storage or its parent window, but project code can still contact external network services. Only run projects and scripts you trust. Continue?');
    if (!accepted) return;
    previewSafetyAcknowledged = true;
  }
  if (!previewEntryPath) renderPreviewEntries();
  if (!previewEntryPath) {
    toast('This project has no HTML file to preview. Create an index.html file first.', 'error');
    return;
  }
  const projectId = state.project.id;
  const runToken = ++previewRunToken;
  browserRuntime?.stop();
  previewIsRunning = false;
  previewBuildBusy = true;
  updatePreviewControls();
  if (!automatic) {
    runtimeMessages = [];
    showRuntimeConsole();
    appendRuntimeMessage({ level: 'info', message: `Preparing ${previewEntryPath}…`, timestamp: Date.now() });
  }
  setStatus(`Preparing preview: ${previewEntryPath}`);
  try {
    await flushPendingWrites(projectId);
    if (runToken !== previewRunToken || state.project?.id !== projectId) return;
    const files = await collectPreviewFiles(projectId);
    if (runToken !== previewRunToken || state.project?.id !== projectId) return;
    browserRuntime ??= new BrowserRuntime(previewHost, appendRuntimeMessage);
    openPreviewPane();
    const built = await browserRuntime.run(files, previewEntryPath);
    if (runToken !== previewRunToken || state.project?.id !== projectId) {
      browserRuntime.stop();
      return;
    }
    previewIsRunning = true;
    for (const warning of built.warnings) appendRuntimeMessage({ level: 'warn', message: warning, timestamp: Date.now() });
    if (!automatic) appendRuntimeMessage({ level: 'info', message: `Loaded ${built.entryPath} (${formatBytes(built.sourceBytes)} of project web assets).`, timestamp: Date.now() });
    const caps = checkRuntimeCapabilities();
    el('#preview-capabilities').textContent = `Editor browser: WASM ${caps.webAssembly ? 'available' : 'unavailable'} · WebGL 2 ${caps.webGL2 ? 'available' : 'unavailable'} · WebGPU ${caps.webGPU ? 'available' : 'unavailable'} · HTTPS ${caps.secureContext ? 'yes' : 'no'} · preview origin isolated`; 
    updatePreviewControls();
    setStatus(`Preview running: ${built.entryPath}`);
  } catch (error) {
    browserRuntime?.stop();
    previewIsRunning = false;
    const message = error instanceof Error ? error.message : 'Could not build the project preview.';
    appendRuntimeMessage({ level: 'error', message, timestamp: Date.now() });
    toast(message, 'error');
    setStatus('Preview failed');
  } finally {
    previewBuildBusy = false;
    updatePreviewControls();
  }
}

function selectPreviewDevice(device: 'desktop' | 'tablet' | 'mobile'): void {
  previewFrameWrap.dataset.previewDevice = device;
  document.querySelectorAll<HTMLButtonElement>('[data-preview-device]').forEach((button) => button.classList.toggle('selected', button.dataset.previewDevice === device));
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
  state.projectConfig = await loadProjectConfig(state.project, state.files);
  state.gameStudio?.refreshScriptOptions();
  if (state.assetBrowser) await state.assetBrowser.refresh(state.files);
  else if (state.assetRegistry) await state.assetRegistry.refresh(state.files);
  state.treeNodes = buildTree(state.files);
  state.treeRows = flattenVisibleTree(state.treeNodes);
  const current = await getProject(state.project.id);
  if (current) state.project = current;
  el('#project-name').textContent = state.project.name;
  el('#tree-project-name').textContent = state.project.name.toUpperCase();
  el('#status-project').textContent = state.project.name;
  renderTree();
  renderPreviewEntries();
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
    currentCodeProblems = [];
    updateProblemsTabLabel();
    if (state.bottomMode === 'problems') renderProblems();
    state.editor.open(path, content, (value) => {
      queueFileSave(path, value, originalContent);
      state.splitEditor?.replaceDocument(value);
    }, {
      onDiagnostics: (problems) => {
        if (state.activePath !== path || state.project?.id !== projectId) return;
        currentCodeProblems = problems.map((problem) => ({ ...problem, path }));
        if (state.bottomMode === 'problems') renderProblems();
        else updateProblemsTabLabel();
      },
      onCursorChange: updateCursorStatus,
      onRequestGoToLine: () => goToEditorLine(state.editor),
      onFormatDocument: formatActiveDocument,
    });
    if (state.splitVisible) {
      splitPane.classList.remove('hidden');
      codePaneLayout.classList.add('split-active');
      state.splitEditor ??= new CodeEditor(splitCodeHost);
      state.splitEditor.open(path, content, (value) => {
        queueFileSave(path, value, originalContent);
        state.editor?.replaceDocument(value);
      }, { onCursorChange: () => undefined, onRequestGoToLine: () => goToEditorLine(state.splitEditor), onFormatDocument: formatActiveDocument });
      requestAnimationFrame(() => state.splitEditor?.requestMeasure());
    }
    state.editor.focus();
    renderCodeTools();
    void refreshEditHistoryControls(projectId);
    if (recovered) {
      queueFileSave(path, content, originalContent);
      toast(`Recovered draft for ${path}.`);
    }
  } else {
    codeHost.style.display = 'none';
    state.editor?.destroy();
    state.editor = undefined;
    state.splitEditor?.destroy();
    state.splitEditor = undefined;
    splitPane.classList.add('hidden');
    codePaneLayout.classList.remove('split-active');
    state.splitVisible = false;
    currentCodeProblems = [];
    if (state.bottomMode === 'problems') renderProblems();
    editorEmpty.classList.add('hidden');
    const blob = file.content instanceof Blob ? file.content : new Blob([file.content]);
    activeBinaryUrl = URL.createObjectURL(blob);
    el('#binary-view').classList.add('visible');
    el('#binary-view').innerHTML = `<div class="binary-card"><div class="binary-icon">▧</div><h2>${safeText(path.split('/').at(-1) ?? path)}</h2><p>${safeText(file.mimeType)} · ${formatBytes(file.size)}</p><p>This file is stored as a binary asset. The foundation editor keeps its bytes intact. A dedicated binary/asset inspector is planned.</p><a class="primary-link" href="${activeBinaryUrl}" download="${safeText(path.split('/').at(-1) ?? 'asset')}">Download original</a></div>`;
  }
  if (state.workspace === 'code') renderCodeTools();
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
    schedulePreviewRefresh();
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
  stopGameRuntime();
  if (state.project) { await flushPendingWrites(state.project.id); await flushVisualSave(state.project.id); }
  stopPreview();
  runtimeMessages = [];
  previewEntryPath = '';
  state.editor?.destroy();
  state.editor = undefined;
  state.splitEditor?.destroy();
  state.splitEditor = undefined;
  state.splitVisible = false;
  splitPane.classList.add('hidden');
  codePaneLayout.classList.remove('split-active');
  state.scene?.dispose();
  state.scene = undefined;
  state.gameStudio?.dispose();
  state.gameStudio = undefined;
  state.assetBrowser?.dispose();
  state.assetBrowser = undefined;
  state.visualStudio?.dispose();
  state.visualStudio = undefined;
  state.nodeGraphStudio?.dispose();
  state.nodeGraphStudio = undefined;
  nodeGraphHost.replaceChildren();
  visualStudioHost.replaceChildren();
  state.project = project;
  state.assetRegistry = new AssetRegistry(project.id);
  state.assetBrowser = new AssetBrowser(assetSurface, state.assetRegistry, {
    loadFile: (path) => loadProjectFile(project.id, path),
    openFile: (path) => openFile(path),
    revealFile: (path) => { void setWorkspace('code').then(() => revealPath(path)); },
    renameFile: async (path) => { state.selectedTreePath = path; await renameSelectedPath(path); },
    deleteFile: async (path) => { state.selectedTreePath = path; await removeSelectedFile(path); },
    loadLibrary: async () => {
      const record = await getFile(project.id, '.editor/asset-library.json');
      if (!record) return undefined;
      try { return JSON.parse(typeof record.content === 'string' ? record.content : await record.content.text()); }
      catch { toast('Asset library metadata could not be parsed; defaults were loaded.', 'error'); return undefined; }
    },
    saveLibrary: async (document: AssetLibraryDocument) => {
      await saveTextFile(project.id, '.editor/asset-library.json', JSON.stringify(document, null, 2));
    },
  });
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
  await setWorkspace(state.projectConfig?.defaultWorkspace ?? 'code');
  log(`Opened local project “${project.name}” (${getProjectKindLabel(state.projectConfig?.kind ?? 'custom')}).`);
  await refreshEditHistoryControls(project.id);
  await refreshFileOperationControls(project.id);
  setStatus('Project ready');
}

function modal(content: string): void {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><section class="modal-card" role="dialog" aria-modal="true">${content}</section></div>`;
  modalRoot.querySelector<HTMLElement>('[data-modal-backdrop]')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeModal();
  });
}
function closeModal(): void { modalRoot.replaceChildren(); }

function showWorkspaceLayoutsDialog(): void {
 const profiles=workspaceLayouts.listProfiles();
 modal(`<div class="modal-header"><div><div class="eyebrow">WORKSPACE</div><h2>Workspace layouts</h2><p>Save and restore panel sizes, visibility, and the active studio on this device.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="workspace-profile-save"><input class="text-field" id="workspace-profile-name" maxlength="40" placeholder="Layout name (for example, 3D focus)" aria-label="Workspace layout name"><button class="primary-button" id="workspace-profile-save">Save current</button></div><div class="workspace-profile-list">${profiles.length?profiles.map(p=>`<div class="workspace-profile-row"><div><strong>${safeText(p.name)}</strong><small>${safeText(p.snapshot.activeWorkspace)} studio · saved locally</small></div><button class="tool-button" data-profile-load="${safeText(p.name)}">Load</button><button class="tool-button" data-profile-delete="${safeText(p.name)}">Delete</button></div>`).join(''):'<div class="workspace-profile-empty">No saved layouts yet. Save the current arrangement to create your first profile.</div>'}</div><div class="modal-footer"><span class="privacy-note">Stored only in this browser</span><button class="secondary-button" data-modal-close>Close</button></div>`);
 modalRoot.querySelectorAll<HTMLElement>('[data-modal-close]').forEach(b=>b.addEventListener('click',closeModal));
 modalRoot.querySelector<HTMLButtonElement>('#workspace-profile-save')?.addEventListener('click',()=>{try{workspaceLayouts.saveProfile(modalRoot.querySelector<HTMLInputElement>('#workspace-profile-name')?.value??'',{activeWorkspace:state.workspace as WorkspaceKey,sidebarWidth:layoutSizes.sidebar,inspectorWidth:layoutSizes.inspector,bottomHeight:layoutSizes.bottom,bottomVisible:state.bottomVisible});toast('Workspace layout saved locally.');showWorkspaceLayoutsDialog();}catch(e){toast(e instanceof Error?e.message:'Could not save workspace layout.','error');}});
 modalRoot.querySelectorAll<HTMLButtonElement>('[data-profile-load]').forEach(b=>b.addEventListener('click',()=>{const snap=workspaceLayouts.loadProfile(b.dataset.profileLoad??'');if(!snap){toast('That workspace layout is no longer available.','error');return;}applyWorkspaceSnapshot(snap);closeModal();toast('Workspace layout restored.');}));
 modalRoot.querySelectorAll<HTMLButtonElement>('[data-profile-delete]').forEach(b=>b.addEventListener('click',()=>{workspaceLayouts.deleteProfile(b.dataset.profileDelete??'');showWorkspaceLayoutsDialog();}));
}
function applyWorkspaceSnapshot(s:WorkspaceLayoutSnapshot):void{layoutSizes.sidebar=Math.min(480,Math.max(180,s.sidebarWidth));layoutSizes.inspector=Math.min(440,Math.max(200,s.inspectorWidth));layoutSizes.bottom=Math.min(Math.round(window.innerHeight*.55),Math.max(92,s.bottomHeight));state.bottomVisible=s.bottomVisible;applyLayoutSizes();void setWorkspace(s.activeWorkspace);}
async function showExtensionsDialog(): Promise<void> {
 const [items, packages] = await Promise.all([Promise.resolve(extensionRegistry.list()), sandboxedExtensionManager.list()]);
 const coreRows = items.map(item => `<div class="extension-row"><strong>${safeText(item.manifest.name)}</strong><span>${safeText(item.manifest.id)} · v${safeText(item.manifest.version)} · ${item.active ? 'Active' : 'Registered'} · Core API</span><small>${safeText(item.manifest.description)}</small></div>`).join('');
 const packageRows = packages.map(item => `<div class="extension-row"><strong>${safeText(item.manifest.name)}</strong><span>${safeText(item.manifest.id)} · v${safeText(item.manifest.version)} · Sandboxed package · ${item.active ? 'Active' : 'Disabled'}</span><small>${safeText(item.manifest.description)}</small><small>Granted: ${item.grantedPermissions.length ? item.grantedPermissions.map(safeText).join(', ') : 'No capabilities'} · Requested: ${item.manifest.permissions.map(safeText).join(', ') || 'None'}</small><div class="extension-package-actions">${item.enabled ? `<button class="tool-button" data-action="extension-disable" data-extension-id="${safeText(item.manifest.id)}">Disable</button>` : `<button class="tool-button" data-action="extension-enable" data-extension-id="${safeText(item.manifest.id)}">Enable</button>`}<button class="tool-button" data-action="extension-remove" data-extension-id="${safeText(item.manifest.id)}">Remove</button></div></div>`).join('');
 modal(`<div class="modal-header"><div><div class="eyebrow">EXTENSIBILITY</div><h2>Extensions</h2><p>Install local extension packages. External code runs in an isolated, opaque-origin iframe.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="extension-security-note"><strong>Permission boundary</strong><span>Packages can register command-palette actions and may receive HTTPS/WSS network access only when explicitly granted. They do not receive Editor project storage, DOM access, UI panel injection, or runtime execution APIs. Review package source before installation.</span></div><div class="extension-list">${coreRows}${packageRows || (!coreRows ? '<div class="workspace-profile-empty">No extensions are installed yet.</div>' : '')}</div><div class="modal-footer"><span class="privacy-note">Packages are stored locally in this browser</span><button class="secondary-button" data-action="install-extension">Install ZIP package</button><button class="secondary-button" data-modal-close>Close</button></div>`);
 modalRoot.querySelectorAll<HTMLElement>('[data-modal-close]').forEach(b=>b.addEventListener('click',closeModal));
}
function showExtensionInstallReview(file: File, manifest: Awaited<ReturnType<typeof inspectExtensionPackage>>['manifest']): void {
 pendingExtensionFile = file;
 const permissionLabels: Record<ExtensionPackagePermission, string> = {
  commands: 'Register commands in Editor’s command palette',
  network: 'Make outgoing HTTPS/WSS network requests',
 };
 const permissionRows = manifest.permissions.map(permission => `<label class="extension-permission-option"><input type="checkbox" data-extension-permission value="${permission}"><span><strong>${permission}</strong><small>${permissionLabels[permission]}</small></span></label>`).join('');
 modal(`<div class="modal-header"><div><div class="eyebrow">PACKAGE REVIEW</div><h2>Install ${safeText(manifest.name)}?</h2><p>${safeText(manifest.id)} · v${safeText(manifest.version)}</p></div><button class="modal-close" data-modal-close>×</button></div><p>${safeText(manifest.description)}</p><div class="extension-security-note"><strong>Untrusted code</strong><span>The package will execute in a sandboxed iframe. Only selected capabilities will be granted. No project files or Editor storage are exposed to it.</span></div><div class="extension-permission-list">${permissionRows || '<div class="workspace-profile-empty">This package requests no host capabilities.</div>'}</div><div class="modal-footer"><span class="privacy-note">All grants start unchecked</span><button class="secondary-button" data-modal-close>Cancel</button><button class="primary-button" data-action="confirm-install-extension">Install</button></div>`);
 modalRoot.querySelectorAll<HTMLElement>('[data-modal-close]').forEach(b=>b.addEventListener('click',()=>{pendingExtensionFile=undefined;closeModal();}));
}
function registerCoreCommands():void{
 const commands=[
 {id:'workspace.code',title:'Switch to Code Studio',category:'Workspace',run:()=>setWorkspace('code')},
 {id:'workspace.assets',title:'Switch to Asset Studio',category:'Workspace',run:()=>setWorkspace('assets')},
 {id:'workspace.visual',title:'Switch to Visual Design',category:'Workspace',run:()=>setWorkspace('visual')},
 {id:'workspace.game',title:'Switch to Game Studio',category:'Workspace',run:()=>setWorkspace('game')},
 {id:'workspace.model3d',title:'Switch to 3D Studio',category:'Workspace',run:()=>setWorkspace('model3d')},
 {id:'project.new',title:'Create project',category:'Project',run:()=>showNewProjectDialog()},
 {id:'project.search',title:'Search project files',category:'Project',run:()=>showSearchDialog()},
 {id:'project.setup',title:'Open project setup',category:'Project',run:()=>showProjectSetupDialog()},
 {id:'workspace.layouts',title:'Manage workspace layouts',category:'Workspace',run:()=>showWorkspaceLayoutsDialog()},
 {id:'extensions.manage',title:'Manage extensions',category:'Extensions',run:()=>showExtensionsDialog()},
 {id:'panel.bottom',title:'Toggle bottom panel',category:'Panels',run:()=>{state.bottomVisible=!state.bottomVisible;applyLayoutSizes();persistLayoutSizes();}}
 ];for(const c of commands)commandRegistry.register({...c,description:c.category});
}
function showCommandPalette():void{
 modal(`<div class="modal-header"><div><div class="eyebrow">COMMANDS · CTRL/⌘ + SHIFT + P</div><h2>Command palette</h2><p>Search actions across Editor studios and project tools.</p></div><button class="modal-close" data-modal-close>×</button></div><input class="text-field command-search-input" id="command-search" type="search" placeholder="Type a command…" autocomplete="off" aria-label="Search commands"><div class="command-results" id="command-results"></div>`);
 const input=modalRoot.querySelector<HTMLInputElement>('#command-search'),results=modalRoot.querySelector<HTMLElement>('#command-results');
 const render=()=>{if(!results)return;const list=commandRegistry.list(input?.value??'');results.innerHTML=list.length?list.map(c=>`<button class="command-result" data-command-id="${safeText(c.id)}"><span><strong>${safeText(c.title)}</strong><small>${safeText(c.category)}</small></span><span class="command-result-arrow">↵</span></button>`).join(''):'<div class="workspace-profile-empty">No matching commands.</div>';results.querySelectorAll<HTMLButtonElement>('[data-command-id]').forEach(b=>b.addEventListener('click',()=>{const id=b.dataset.commandId??'';closeModal();void commandRegistry.execute(id).catch(e=>toast(e instanceof Error?e.message:'Command failed.','error'));}));};
 input?.addEventListener('input',render);modalRoot.querySelectorAll<HTMLElement>('[data-modal-close]').forEach(b=>b.addEventListener('click',closeModal));render();input?.focus();
}
async function createUniversalStarter(name: string, kind: ProjectKind): Promise<ProjectRecord> {
  if (kind === 'web') return createWebProject(name);
  if (kind === 'game') return createGameProject(name);
  const project = await createBlankProject(name);
  const starters: Record<ProjectKind, Array<{ path: string; content: string; mime: string }>> = {
    web: [],
    game: [],
    node: [
      { path: 'package.json', mime: 'application/json', content: JSON.stringify({ name: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'editor-project', version: '1.0.0', private: true, type: 'module', scripts: { start: 'node src/index.js', test: 'node --test', check: 'node --check src/index.js' } }, null, 2) + '\n' },
      { path: 'src/index.js', mime: 'text/javascript', content: "console.log('Hello from your Node.js project.');\n" },
    ],
    python: [
      { path: 'main.py', mime: 'text/x-python', content: "def main():\n    print('Hello from your Python project.')\n\n\nif __name__ == '__main__':\n    main()\n" },
      { path: 'requirements.txt', mime: 'text/plain', content: '# Add Python packages here, one per line.\n' },
    ],
    library: [
      { path: 'src/index.ts', mime: 'text/typescript', content: 'export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n' },
      { path: 'tests/README.md', mime: 'text/markdown', content: '# Tests\n\nAdd tests for your library here.\n' },
    ],
    api: [
      { path: 'package.json', mime: 'application/json', content: JSON.stringify({ name: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'editor-api', version: '1.0.0', private: true, type: 'module', scripts: { start: 'node src/index.js', test: 'node --test' } }, null, 2) + '\n' },
      { path: 'src/index.js', mime: 'text/javascript', content: "// Configure a server framework or runtime before launching this API.\nexport function healthCheck() {\n  return { status: 'ok' };\n}\n" },
    ],
    native: [
      { path: 'Cargo.toml', mime: 'text/plain', content: `[package]\nname = "${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'editor_native'}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n` },
      { path: 'src/main.rs', mime: 'text/x-rust', content: 'fn main() {\n    println!("Hello from your Rust project.");\n}\n' },
    ],
    engine: [
      { path: 'src/README.md', mime: 'text/markdown', content: '# Engine source\n\nChoose your language, rendering backend, and build toolchain. Editor does not require you to use its built-in game runtime.\n' },
    ],
    data: [
      { path: 'main.py', mime: 'text/x-python', content: "def main():\n    # Start your analysis or data workflow here.\n    print('Data project ready.')\n\nif __name__ == '__main__':\n    main()\n" },
      { path: 'data/README.md', mime: 'text/markdown', content: '# Data\n\nStore datasets and project resources here.\n' },
    ],
    custom: [],
  };
  for (const starter of starters[kind as Exclude<ProjectKind, 'web' | 'game' | 'custom'>] ?? []) {
    await createFile(project.id, starter.path, starter.content);
  }
  return project;
}

async function showNewProjectDialog(): Promise<void> {
  const initial = defaultProjectConfig('custom');
  modal(`<div class="modal-header"><div><div class="eyebrow">UNIVERSAL PROJECT SYSTEM</div><h2>Create a project</h2><p>Choose a starting profile, not an engine lock-in. You can change the type, languages, frameworks, and commands later.</p></div><button class="modal-close" data-modal-close>×</button></div>
    <label class="field-label" for="new-project-name">Project name</label><input class="text-field" id="new-project-name" value="Untitled project" maxlength="64" />
    <div class="project-form-grid"><div><label class="field-label" for="new-project-kind">Project profile</label><select class="text-field" id="new-project-kind"><option value="custom">Custom / anything</option><option value="web">Web application</option><option value="game">Game</option><option value="node">Node.js application</option><option value="python">Python project</option><option value="library">Library / package</option><option value="api">API / backend</option><option value="native">Native app (Rust starter)</option><option value="engine">Engine / simulation</option><option value="data">Data / research</option></select></div>
    <div><label class="field-label" for="new-project-language">Primary language</label><input class="text-field" id="new-project-language" value="${safeText(initial.primaryLanguage)}" placeholder="e.g. TypeScript, Python, Rust" /></div>
    <div><label class="field-label" for="new-project-frameworks">Frameworks / tools</label><input class="text-field" id="new-project-frameworks" placeholder="e.g. React, Phaser, Bevy, Django" /></div>
    <div><label class="field-label" for="new-project-runtime">Execution target</label><select class="text-field" id="new-project-runtime"><option value="none">No runtime selected</option><option value="browser">Browser</option><option value="wasm">WebAssembly / browser</option><option value="local">Local toolchain</option><option value="remote">Remote executor</option></select></div></div>
    <label class="field-label" for="new-project-description">Description</label><textarea class="text-field project-description-input" id="new-project-description" rows="2">${safeText(initial.description)}</textarea>
    <p class="project-form-note">The profile describes your project. It does not restrict file types or force you to use Editor's 2D engine. Local and remote commands are saved for an executor; this browser page will not run arbitrary shell commands.</p>
    <div class="modal-footer"><span class="privacy-note">◉ Stored locally in this browser</span><button class="primary-button" data-action="create-project-confirm">Create project</button></div>`);
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  const kindInput = modalRoot.querySelector<HTMLSelectElement>('#new-project-kind')!;
  const languageInput = modalRoot.querySelector<HTMLInputElement>('#new-project-language')!;
  const runtimeInput = modalRoot.querySelector<HTMLSelectElement>('#new-project-runtime')!;
  const descriptionInput = modalRoot.querySelector<HTMLTextAreaElement>('#new-project-description')!;
  kindInput.addEventListener('change', () => {
    const preset = defaultProjectConfig(kindInput.value as ProjectKind);
    if (!languageInput.dataset.edited) languageInput.value = preset.primaryLanguage;
    if (!runtimeInput.dataset.edited) runtimeInput.value = preset.runtimeTarget;
    descriptionInput.value = preset.description;
  });
  languageInput.addEventListener('input', () => { languageInput.dataset.edited = 'true'; });
  runtimeInput.addEventListener('change', () => { runtimeInput.dataset.edited = 'true'; });
  modalRoot.querySelector('[data-action="create-project-confirm"]')?.addEventListener('click', async () => {
    const name = modalRoot.querySelector<HTMLInputElement>('#new-project-name')?.value.trim() || 'Untitled project';
    const kind = kindInput.value as ProjectKind;
    const preset = defaultProjectConfig(kind);
    const frameworks = (modalRoot.querySelector<HTMLInputElement>('#new-project-frameworks')?.value ?? '').split(',').map((value) => value.trim()).filter(Boolean);
    const requestedLanguage = languageInput.value.trim() || preset.primaryLanguage;
    const projectDescription = descriptionInput.value.trim() || preset.description;
    const runtimeTarget = runtimeInput.value as RuntimeTarget;
    closeModal();
    try {
      setStatus(`Creating ${name}…`);
      const project = await createUniversalStarter(name, kind);
      const files = await getFiles(project.id, { hydrate: false });
      const detected = inferProjectConfig(project, files);
      const language = requestedLanguage === 'Auto-detect' ? (detected.primaryLanguage || 'Auto-detect') : requestedLanguage;
      const config = defaultProjectConfig(kind, {
        description: projectDescription,
        primaryLanguage: language,
        languages: [...new Set([language, ...detected.languages].filter((item) => item && item !== 'Auto-detect'))],
        frameworks: [...new Set([...detected.frameworks, ...frameworks])],
        runtimeTarget,
        entryFile: detected.entryFile || preset.entryFile,
      });
      await saveProjectConfig(project.id, config);
      await switchProject(project);
      toast(`Created ${project.name} · ${getProjectKindLabel(kind)}.`);
    } catch (error) {
      setStatus('Project creation failed');
      toast(error instanceof Error ? error.message : 'Could not create project.', 'error');
    }
  });
  modalRoot.querySelector<HTMLInputElement>('#new-project-name')?.focus();
}

function renderProjectCommandRows(commands: ProjectCommand[]): string {
  return commands.map((command) => `<div class="project-command-row" data-command-row data-command-id="${safeText(command.id)}">
    <input class="text-field command-label" data-command-label aria-label="Command label" value="${safeText(command.label)}" placeholder="Label" />
    <input class="text-field command-value" data-command-value aria-label="Command" value="${safeText(command.command)}" placeholder="e.g. npm run build" />
    <select class="text-field command-target" data-command-target aria-label="Execution target"><option value="browser" ${command.target === 'browser' ? 'selected' : ''}>Browser</option><option value="wasm" ${command.target === 'wasm' ? 'selected' : ''}>WebAssembly</option><option value="local" ${command.target === 'local' ? 'selected' : ''}>Local</option><option value="remote" ${command.target === 'remote' ? 'selected' : ''}>Remote</option></select>
    <button class="secondary-button" data-command-remove type="button" title="Remove command">×</button>
  </div>`).join('');
}

async function showProjectSetupDialog(): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const project = state.project;
  const config = state.projectConfig ?? await loadProjectConfig(project, state.files);
  const runtimeRows = await runtimeManager.inspect();
  const runtimeSummary = runtimeRows.map((runtime) => '<div class="project-command-summary"><div><strong>' + safeText(runtime.label) + ' · ' + (runtime.available ? 'Available' : 'Not connected') + '</strong><small>' + safeText(runtime.message) + '</small></div></div>').join('');
  const commandRows = config.commands.map((command) => `<div class="project-command-summary"><div><strong>${safeText(command.label)}</strong><code>${safeText(command.command || 'No command configured')}</code><small>${safeText(commandExecutionNote(command))}</small></div><button class="secondary-button" data-run-command="${safeText(command.id)}">${command.action ? 'Run' : 'Copy'}</button></div>`).join('');
  modal(`<div class="modal-header"><div><div class="eyebrow">UNIVERSAL PROJECT SYSTEM</div><h2>${safeText(project.name)}</h2><p>Project profile, languages, frameworks, runtime, and toolchain commands. Any file and language can coexist in this project.</p></div><button class="modal-close" data-modal-close>×</button></div>
    <div class="project-profile-summary"><span class="project-profile-kind">${safeText(getProjectKindLabel(config.kind))}</span><span>${safeText(config.runtimeTarget.toUpperCase())} TARGET</span><span>${config.languages.length} LANGUAGES</span><span>${config.frameworks.length} FRAMEWORKS</span></div>
    <label class="field-label" for="profile-kind">Project profile</label><select class="text-field" id="profile-kind"><option value="custom">Custom / anything</option><option value="web">Web application</option><option value="game">Game</option><option value="node">Node.js application</option><option value="python">Python project</option><option value="library">Library / package</option><option value="api">API / backend</option><option value="native">Native application</option><option value="engine">Engine / simulation</option><option value="data">Data / research</option></select>
    <label class="field-label" for="profile-description">Description</label><textarea class="text-field project-description-input" id="profile-description" rows="2">${safeText(config.description)}</textarea>
    <div class="project-form-grid"><div><label class="field-label" for="profile-primary-language">Primary language</label><input class="text-field" id="profile-primary-language" value="${safeText(config.primaryLanguage)}" /></div><div><label class="field-label" for="profile-languages">Languages (comma-separated)</label><input class="text-field" id="profile-languages" value="${safeText(config.languages.join(', '))}" /></div><div><label class="field-label" for="profile-frameworks">Frameworks / tools</label><input class="text-field" id="profile-frameworks" value="${safeText(config.frameworks.join(', '))}" placeholder="React, Phaser, Bevy…" /></div><div><label class="field-label" for="profile-runtime">Execution target</label><select class="text-field" id="profile-runtime"><option value="none">None / metadata only</option><option value="browser">Browser</option><option value="wasm">WebAssembly</option><option value="local">Local toolchain</option><option value="remote">Remote executor</option></select></div><div class="full-span"><label class="field-label" for="profile-entry">Entry file or folder</label><input class="text-field" id="profile-entry" value="${safeText(config.entryFile)}" placeholder="src/main.ts" /></div><div class="full-span"><label class="field-label" for="profile-workspace">Default workspace when this project opens</label><select class="text-field" id="profile-workspace"><option value="code">Code Studio</option><option value="assets">Asset Studio</option><option value="visual">Visual Studio</option><option value="game">Game Studio</option><option value="model3d">3D Workshop</option></select></div></div>
    <div class="project-commands-heading"><div><strong>Execution environments</strong><small>Detected browser support and registered adapters. Detection does not grant extra permissions.</small></div></div><div class="project-available-commands"><strong>Runtime availability</strong>${runtimeSummary}</div>
    <div class="project-commands-heading"><div><strong>Build, run, and test commands</strong><small>Commands are metadata until an appropriate executor is connected.</small></div><button class="secondary-button" data-add-command type="button">＋ Add command</button></div>
    <div id="project-command-editor">${renderProjectCommandRows(config.commands)}</div>
    <div class="project-available-commands"><strong>Current command profiles</strong>${commandRows || '<small>No commands configured yet.</small>'}</div>
    <p class="project-form-note">Security boundary: Editor does not execute arbitrary shell commands in this GitHub Pages browser app. Browser Preview and the built-in 2D Playtest are supported in-page actions. Local commands need a future local executor; remote commands need a connected build service.</p>
    <div class="modal-footer"><span class="privacy-note">Manifest: .editor/project.json</span><button class="secondary-button" data-modal-close>Cancel</button><button class="primary-button" data-save-project-config>Save profile</button></div>`);
  modalRoot.querySelector<HTMLSelectElement>('#profile-kind')!.value = config.kind;
  modalRoot.querySelector<HTMLSelectElement>('#profile-runtime')!.value = config.runtimeTarget;
  modalRoot.querySelector<HTMLSelectElement>('#profile-workspace')!.value = config.defaultWorkspace;
  modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  modalRoot.querySelector('[data-add-command]')?.addEventListener('click', () => {
    const host = modalRoot.querySelector<HTMLElement>('#project-command-editor');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', renderProjectCommandRows([{ id: `custom-${Date.now()}`, label: 'Custom command', command: '', target: 'local' }]));
  });
  modalRoot.querySelector('#project-command-editor')?.addEventListener('click', (event) => {
    const remove = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-command-remove]');
    if (remove) remove.closest('[data-command-row]')?.remove();
  });
  modalRoot.querySelectorAll<HTMLButtonElement>('[data-run-command]').forEach((button) => button.addEventListener('click', () => {
    const command = config.commands.find((item) => item.id === button.dataset.runCommand);
    if (command) void runProjectCommand(command);
  }));
  modalRoot.querySelector('[data-save-project-config]')?.addEventListener('click', async () => {
    try {
      const previousCommands = new Map(config.commands.map((command) => [command.id, command]));
      const rows = [...(modalRoot.querySelectorAll<HTMLElement>('[data-command-row]'))];
      const commands: ProjectCommand[] = rows.map((row, index) => {
        const id = row.dataset.commandId || `command-${index + 1}`;
        const old = previousCommands.get(id);
        return {
          id,
          label: row.querySelector<HTMLInputElement>('[data-command-label]')?.value.trim() || id,
          command: row.querySelector<HTMLInputElement>('[data-command-value]')?.value.trim() || '',
          target: (row.querySelector<HTMLSelectElement>('[data-command-target]')?.value ?? 'local') as ProjectCommand['target'],
          ...(old?.action ? { action: old.action } : {}),
        };
      }).filter((command) => command.command || command.action);
      const kind = modalRoot.querySelector<HTMLSelectElement>('#profile-kind')!.value as ProjectKind;
      const primaryLanguage = modalRoot.querySelector<HTMLInputElement>('#profile-primary-language')!.value.trim() || 'Auto-detect';
      const languages = [...new Set(modalRoot.querySelector<HTMLInputElement>('#profile-languages')!.value.split(',').map((value) => value.trim()).filter(Boolean))];
      const frameworks = [...new Set(modalRoot.querySelector<HTMLInputElement>('#profile-frameworks')!.value.split(',').map((value) => value.trim()).filter(Boolean))];
      const next = defaultProjectConfig(kind, {
        ...config,
        kind,
        description: modalRoot.querySelector<HTMLTextAreaElement>('#profile-description')!.value.trim(),
        primaryLanguage,
        languages: languages.length ? languages : (primaryLanguage === 'Auto-detect' ? [] : [primaryLanguage]),
        frameworks,
        runtimeTarget: modalRoot.querySelector<HTMLSelectElement>('#profile-runtime')!.value as RuntimeTarget,
        entryFile: modalRoot.querySelector<HTMLInputElement>('#profile-entry')!.value.trim(),
        commands,
        defaultWorkspace: modalRoot.querySelector<HTMLSelectElement>('#profile-workspace')!.value as WorkspaceId,
      });
      next.commands = next.commands.map((command) => {
        const action = kind === 'web' && command.id === 'run' && command.target === 'browser'
          ? 'browser-preview' as const
          : kind === 'game' && command.id === 'run' && command.target === 'browser'
            ? 'game-playtest' as const
            : undefined;
        return { ...command, ...(action ? { action } : { action: undefined }) };
      });
      await saveProjectConfig(project.id, next);
      state.projectConfig = next;
      await refreshProject();
      closeModal();
      toast('Universal project profile saved.');
      setStatus(`${getProjectKindLabel(kind)} · ${next.runtimeTarget} target`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save project configuration.', 'error');
    }
  });
}

async function runProjectCommand(command: ProjectCommand): Promise<void> {
  if (command.action === 'browser-preview' || command.action === 'game-playtest') {
    try {
      await runtimeManager.execute({ target: 'browser', projectId: state.project?.id ?? '', projectName: state.project?.name ?? 'Untitled project', entryFile: state.projectConfig?.entryFile, action: command.action });
    } catch (error) { toast(error instanceof Error ? error.message : 'The browser runtime could not launch this action.', 'error'); }
    return;
  }
  if (!command.command) { toast('Configure a command first.', 'error'); return; }
  try {
    await navigator.clipboard.writeText(command.command);
    toast(`Copied ${command.label}. ${command.target === 'local' ? 'A local executor is required to run it.' : command.target === 'wasm' ? 'WebAssembly command execution is not enabled yet.' : 'A remote executor is required to run it.'}`);
  } catch {
    window.prompt(`Copy this ${command.target} command into the matching executor:`, command.command);
  }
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
        state.splitEditor?.destroy(); state.splitEditor = undefined; state.splitVisible = false;
        splitPane.classList.add('hidden'); codePaneLayout.classList.remove('split-active');
        state.scene?.dispose(); state.scene = undefined;
        stopGameRuntime();
        state.gameStudio?.dispose(); state.gameStudio = undefined;
        state.project = undefined; state.projectConfig = undefined; state.files = []; state.openTabs = []; state.activePath = undefined;
        state.assetBrowser?.dispose(); state.assetBrowser = undefined;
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
    <div class="project-actions-list"><button data-action="project-setup">Configure project profile</button><button data-action="rename-project">Rename project</button><button data-action="duplicate-project">Duplicate project</button><button data-action="export-zip">Export ZIP backup</button><button data-action="storage-info">View storage usage</button><button data-action="search-project">Find and replace in project</button><button data-action="file-history">Open active file history</button><button data-action="rename-selected">Rename selected file/folder</button><button data-action="delete-project">Delete local project</button></div>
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
    ${stats ? `<h3 class="storage-section-title">${safeText(project!.name)}</h3><div class="storage-breakdown"><div><span>Project files</span><strong>${formatBytes(stats.localFileBytes)}</strong></div><div><span>Linked-folder file metadata</span><strong>${formatBytes(stats.linkedFileBytes)}</strong></div><div><span>File versions · ${stats.versionCount}</span><strong>${formatBytes(stats.versionBytes)}</strong></div><div><span>Recovery drafts</span><strong>${formatBytes(stats.recoveryDraftBytes)}</strong></div><div><span>Saved-edit undo/redo</span><strong>${formatBytes(stats.editHistoryBytes)}</strong></div><div><span>File-operation undo/redo</span><strong>${formatBytes(stats.fileOperationHistoryBytes)}</strong></div><div class="storage-total"><span>Estimated managed project data</span><strong>${formatBytes(stats.managedBytes)}</strong></div></div><p class="storage-note">${stats.fileCount} files · ${stats.directoryCount} folders. Linked-folder file sizes are informational and are not counted as local file bytes until copied into the project.</p>` : '<p class="storage-note">Open a project to see its local storage breakdown.</p>'}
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

async function renameSelectedPath(targetPath = state.selectedTreePath): Promise<void> {
  if (!state.project || !targetPath) { toast('Select a file or folder first.', 'error'); return; }
  const current = targetPath;
  state.selectedTreePath = current;
  const suggested = current.split('/').at(-1) ?? current;
  const name = window.prompt('New name (or project-relative path):', suggested);
  if (!name) return;
  const parent = current.includes('/') ? current.slice(0, current.lastIndexOf('/') + 1) : '';
  const destination = name.includes('/') ? name : `${parent}${name}`;
  try {
    const projectId = state.project.id;
    await flushPendingWrites(projectId);
    const linked = await hasConnectedFolder(projectId);
    const beforeMetadata = await getFiles(projectId, { hydrate: false });
    const affected = beforeMetadata.filter((file) => file.path === current || file.path.startsWith(`${current}/`));
    const pathMap = Object.fromEntries(affected.map((file) => [file.path, `${destination}${file.path.slice(current.length)}`]));
    const mappedFilePaths = Object.values(pathMap);
    pathMap[current] = destination;
    const before = linked ? undefined : await captureProjectFileSnapshot(projectId, affected.map((file) => file.path), 2);
    await moveProjectPath(projectId, current, destination);
    const after = linked ? undefined : await captureProjectFileSnapshot(projectId, mappedFilePaths, 2);
    await recordOperationIfLocal(projectId, `Move ${current} to ${destination}`, before, after, { pathMap });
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

function renderAnimationTimeline(): void {
  const scene = state.scene;
  const readout = document.querySelector<HTMLElement>('#animation-readout');
  const scrubber = document.querySelector<HTMLInputElement>('#animation-scrubber');
  const summary = document.querySelector<HTMLElement>('#animation-track-summary');
  const play = document.querySelector<HTMLButtonElement>('[data-animation-action="toggle"]');
  const fps = document.querySelector<HTMLInputElement>('#animation-fps');
  const duration = document.querySelector<HTMLInputElement>('#animation-duration');
  if (!scene) {
    if (readout) readout.textContent = 'Frame 0 / 120';
    if (summary) summary.textContent = 'Open a project and select an object to animate.';
    return;
  }
  const animation = scene.animationState();
  if (readout) readout.textContent = `Frame ${animation.frame} / ${animation.duration}`;
  if (scrubber) { scrubber.max = String(animation.duration); if (document.activeElement !== scrubber) scrubber.value = String(animation.frame); }
  if (fps && document.activeElement !== fps) fps.value = String(animation.fps);
  if (duration && document.activeElement !== duration) duration.value = String(animation.duration);
  if (play) play.textContent = animation.playing ? 'Ⅱ Pause' : '▶ Play';
  const interpolation = document.querySelector<HTMLSelectElement>('#animation-interpolation');
  if (interpolation && document.activeElement !== interpolation) interpolation.value = animation.interpolation;
  if (summary) {
    const markerSignature = `${animation.tracks}:${animation.keyframes}:${animation.markers.join(',')}`;
    if (summary.dataset.markerSignature !== markerSignature) {
      summary.dataset.markerSignature = markerSignature;
      summary.innerHTML = animation.keyframes
        ? `<span>${animation.tracks} transform tracks · ${animation.keyframes} keyframes</span>${animation.markers.map((frame) => `<button type="button" class="animation-marker" data-animation-frame="${frame}" aria-label="Go to frame ${frame}">◆ ${frame}</button>`).join('')}`
        : 'No keyframes yet. Select an object, set its transform, then choose Add Keyframes.';
      summary.querySelectorAll<HTMLButtonElement>('[data-animation-frame]').forEach((button) => button.addEventListener('click', () => {
        scene.setPlayback(false);
        scene.setAnimationFrame(Number(button.dataset.animationFrame));
        renderAnimationTimeline();
      }));
    }
  }
}

function bindAnimationTimeline(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-animation-action]').forEach((button) => button.addEventListener('click', () => {
    const scene = state.scene;
    if (!scene) { toast('Open a project in 3D Studio first.', 'error'); return; }
    try {
      const action = button.dataset.animationAction;
      if (action === 'toggle') scene.setPlayback(!scene.animationState().playing);
      else if (action === 'start') { scene.setPlayback(false); scene.setAnimationFrame(0); }
      else if (action === 'end') { scene.setPlayback(false); scene.setAnimationFrame(scene.animationState().duration); }
      else if (action === 'keyframe') scene.addTransformKeyframes();
      renderAnimationTimeline();
    } catch (error) { toast(error instanceof Error ? error.message : 'Animation action failed.', 'error'); }
  }));
  document.querySelector<HTMLInputElement>('#animation-scrubber')?.addEventListener('input', (event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    state.scene?.setPlayback(false);
    state.scene?.setAnimationFrame(value);
    renderAnimationTimeline();
  });
  const updateSettings = () => {
    const fps = Number(document.querySelector<HTMLInputElement>('#animation-fps')?.value);
    const duration = Number(document.querySelector<HTMLInputElement>('#animation-duration')?.value);
    try { state.scene?.setAnimationSettings(fps, duration); renderAnimationTimeline(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Invalid animation settings.', 'error'); renderAnimationTimeline(); }
  };
  document.querySelector<HTMLInputElement>('#animation-fps')?.addEventListener('change', updateSettings);
  document.querySelector<HTMLInputElement>('#animation-duration')?.addEventListener('change', updateSettings);
  document.querySelector<HTMLSelectElement>('#animation-interpolation')?.addEventListener('change', (event) => {
    try { state.scene?.setKeyframeInterpolation((event.currentTarget as HTMLSelectElement).value as 'step' | 'linear' | 'smooth'); renderAnimationTimeline(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not change keyframe interpolation.', 'error'); }
  });
}

async function showInspector(selection?: SelectionInfo): Promise<void> {
  if (!selection || !state.scene) {
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◇</div><strong>Nothing selected</strong><span>Select an object in the 3D workspace to inspect its properties.</span></div>';
    return Promise.resolve();
  }
  const group = (label: string, key: 'position' | 'rotation' | 'scale', values: number[]) => `<div class="property-group"><div class="property-label">${label}</div><div class="vector-fields">${values.map((value, index) => `<label><span>${['X', 'Y', 'Z'][index]}</span><input type="number" step="0.1" data-transform="${key}" data-axis="${index}" value="${Number(value.toFixed(3))}" /></label>`).join('')}</div></div>`;
  const material = state.scene.getSelectedMaterial() ?? { color: '#7f9ed1', roughness: 0.62, metalness: 0.05 };
  const rig = state.scene.getSelectedRig();
  const selectedBone = rig?.bones.find((bone) => bone.id === rig.selectedBoneId);
  const rigEditor = rig && selectedBone
    ? `<div class="inspector-section rig-editor"><div class="section-title">SKELETON · ${rig.bones.length} BONES</div><label class="rig-bone-select">Active bone<select id="rig-bone-select">${rig.bones.map((bone) => `<option value="${safeText(bone.id)}" ${bone.id === rig.selectedBoneId ? 'selected' : ''}>${safeText(bone.name)}</option>`).join('')}</select></label><div class="property-group"><div class="property-label">${safeText(selectedBone.name)} rotation · radians</div><div class="vector-fields">${selectedBone.rotation.map((value, axis) => `<label><span>${['X', 'Y', 'Z'][axis]}</span><input type="number" step="0.05" data-bone-rotation="${axis}" value="${Number(value.toFixed(3))}" /></label>`).join('')}</div></div><button class="tool-button rig-key-button" id="rig-add-keyframe">◆ Key Bone Pose</button><button class="tool-button rig-key-button" id="rig-remove">Remove Rig</button><p class="rig-note">Bone rotations deform the bound mesh. Add a bone key at the current timeline frame to animate the pose.</p></div>`
    : `<div class="inspector-section rig-editor"><div class="section-title">SKELETAL RIGGING</div><p class="rig-note">Create a three-bone vertical starter rig with normalized vertex weights. This is a basic pose foundation, not an automatic character rigging solution.</p><button class="tool-button" id="rig-create">＋ Create Starter Rig</button></div>`;
  inspectorContent.innerHTML = `<div class="object-heading"><span class="object-kind">◇</span><div><strong>${safeText(selection.name)}</strong><small>Mesh object</small></div></div><div class="inspector-section"><div class="section-title">TRANSFORM</div>${group('Position', 'position', selection.position)}${group('Rotation · radians', 'rotation', selection.rotation)}${group('Scale', 'scale', selection.scale)}</div>${rigEditor}<div class="inspector-section material-editor"><div class="section-title">MATERIAL · PBR</div><div class="material-control"><label for="material-color">Base color</label><input id="material-color" type="color" value="${material.color}" data-material="color" /></div><div class="material-control"><label for="material-roughness">Roughness <output data-value-for="roughness">${material.roughness.toFixed(2)}</output></label><input id="material-roughness" type="range" min="0" max="1" step="0.01" value="${material.roughness}" data-material="roughness" /></div><div class="material-control"><label for="material-metalness">Metalness <output data-value-for="metalness">${material.metalness.toFixed(2)}</output></label><input id="material-metalness" type="range" min="0" max="1" step="0.01" value="${material.metalness}" data-material="metalness" /></div><div class="node-editor"><div class="node-editor-heading">MATERIAL GRAPH <span>v1</span></div><div class="node-graph-canvas"><div class="material-node"><strong>PBR Surface</strong><small>Base Color · Roughness · Metalness</small><i>Surface output</i></div><div class="node-link" aria-hidden="true">──────▶</div><div class="material-node output-node"><strong>Material Output</strong><small>Surface input</small></div></div><div class="node-editor-note">PBR Surface is connected to Material Output. Edit the inputs above to update the graph.</div></div></div><div class="inspector-hint">Material graph and transforms are saved into the project's scene file.</div>`;
  inspectorContent.querySelectorAll<HTMLInputElement>('[data-transform]').forEach((input) => input.addEventListener('change', () => {
    const axis = Number(input.dataset.axis) as 0 | 1 | 2;
    const key = input.dataset.transform as 'position' | 'rotation' | 'scale';
    state.scene?.setTransform(key, axis, Number(input.value));
  }));
  inspectorContent.querySelector<HTMLSelectElement>('#rig-bone-select')?.addEventListener('change', (event) => {
    try { state.scene?.selectRigBone((event.currentTarget as HTMLSelectElement).value); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not select bone.', 'error'); }
  });
  inspectorContent.querySelectorAll<HTMLInputElement>('[data-bone-rotation]').forEach((input) => input.addEventListener('change', () => {
    state.scene?.setSelectedBoneRotation(Number(input.dataset.boneRotation) as 0 | 1 | 2, Number(input.value));
  }));
  inspectorContent.querySelector<HTMLButtonElement>('#rig-create')?.addEventListener('click', () => {
    try { state.scene?.createRigForSelected(); toast('Starter skeleton created and bound to the selected mesh.'); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not create rig.', 'error'); }
  });
  inspectorContent.querySelector<HTMLButtonElement>('#rig-remove')?.addEventListener('click', () => {
    if (!window.confirm('Remove the skeleton and skin weights from this mesh? Bone animation tracks will remain in the scene but will no longer affect this object.')) return;
    try { state.scene?.removeRigFromSelected(); toast('Rig removed from the selected mesh.'); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not remove rig.', 'error'); }
  });
  inspectorContent.querySelector<HTMLButtonElement>('#rig-add-keyframe')?.addEventListener('click', () => {
    try { state.scene?.addBoneKeyframe(); renderAnimationTimeline(); toast('Bone pose keyframe added.'); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not add bone keyframe.', 'error'); }
  });
  inspectorContent.querySelectorAll<HTMLInputElement>('[data-material]').forEach((input) => input.addEventListener('input', () => {
    const key = input.dataset.material as 'color' | 'roughness' | 'metalness';
    const value = key === 'color' ? input.value : Number(input.value);
    try {
      const patch = key === 'color' ? { color: String(value) } : key === 'roughness' ? { roughness: Number(value) } : { metalness: Number(value) };
      state.scene?.updateSelectedMaterial(patch);
      const output = inspectorContent.querySelector<HTMLOutputElement>(`[data-value-for="${key}"]`);
      if (output && typeof value === 'number') output.value = value.toFixed(2);
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not update material.', 'error'); }
  }));
  return Promise.resolve();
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
  const pendingGame = state.pendingGameWrites.get(projectId);
  if (pendingGame) {
    const timer = state.gameSaveTimers.get(projectId);
    if (timer) window.clearTimeout(timer);
    state.gameSaveTimers.delete(projectId);
    await persistGameSceneDocument(projectId, pendingGame);
    if (state.pendingGameWrites.get(projectId) === pendingGame) state.pendingGameWrites.delete(projectId);
    changed = true;
  }
  if (changed && state.project?.id === projectId) setStatus('All changes saved locally');
}

function stopGameRuntime(): void {
  state.gameRuntime?.dispose();
  state.gameRuntime = undefined;
  state.gameStudio?.setActive(state.workspace === 'game');
  const runButton = document.querySelector<HTMLButtonElement>('[data-action="run-game"]');
  const stopButton = document.querySelector<HTMLButtonElement>('[data-action="stop-game"]');
  if (runButton) runButton.disabled = !state.project;
  if (stopButton) stopButton.disabled = true;
  if (state.workspace === 'game') setStatus('Game playtest stopped');
}

async function startGameRuntime(): Promise<void> {
  if (state.gameRuntimeStarting) return;
  if (!state.project || !state.gameStudio || state.workspace !== 'game') {
    toast('Open a project in Game Studio before starting a playtest.', 'error');
    return;
  }
  if (!gameRuntimeSafetyAcknowledged) {
    const accepted = window.confirm('Project JavaScript hooks will run inside an isolated sandbox. They cannot access Editor storage or its parent page, and network access is blocked. Still run only scripts you trust: an infinite loop can make a browser tab unresponsive. Continue?');
    if (!accepted) return;
    gameRuntimeSafetyAcknowledged = true;
  }
  const projectId = state.project.id;
  state.gameRuntimeStarting = true;
  const initialRunButton = document.querySelector<HTMLButtonElement>('[data-action="run-game"]');
  if (initialRunButton) initialRunButton.disabled = true;
  try {
    stopGameRuntime();
    if (initialRunButton) initialRunButton.disabled = true;
    await flushPendingWrites(projectId);
    const scene = state.gameStudio.getDocument();
    const assets = await collectGameRuntimeAssets(
      scene,
      () => state.files.filter((file) => file.kind === 'file' && /\.js$/i.test(file.path)).map((file) => file.path),
      async (path) => {
        const metadata = state.files.find((file) => file.path === path);
        if (metadata && metadata.size > 256 * 1024) throw new Error(`The script “${path}” is larger than 256 KiB.`);
        const file = await loadProjectFile(projectId, path);
        if (typeof file.content !== 'string') throw new Error(`The attached script “${path}” is not a text file.`);
        return file.content;
      },
      async (path) => {
        const metadata = state.files.find((file) => file.path === path);
        if (metadata && metadata.size > 8 * 1024 * 1024) throw new Error(`The image “${path}” is larger than 8 MiB.`);
        const file = await loadProjectFile(projectId, path);
        return file.content instanceof Blob ? file.content : new Blob([file.content], { type: file.mimeType || 'application/octet-stream' });
      },
    );
    if (state.project?.id !== projectId || state.workspace !== 'game' || !state.gameStudio) return;
    state.gameStudio.setActive(false);
    state.gameRuntime = new GameRuntime(gameSurface, scene, assets, stopGameRuntime);
    const runButton = document.querySelector<HTMLButtonElement>('[data-action="run-game"]');
    const stopButton = document.querySelector<HTMLButtonElement>('[data-action="stop-game"]');
    if (runButton) runButton.disabled = true;
    if (stopButton) stopButton.disabled = false;
    setStatus('Game playtest running in isolated sandbox');
  } catch (error) {
    state.gameStudio?.setActive(state.workspace === 'game');
    toast(error instanceof Error ? error.message : 'Could not start the game playtest.', 'error');
    setStatus('Game playtest could not start');
  } finally {
    state.gameRuntimeStarting = false;
    const runButton = document.querySelector<HTMLButtonElement>('[data-action="run-game"]');
    if (runButton) runButton.disabled = Boolean(state.gameRuntime) || !state.project || state.workspace !== 'game';
  }
}

async function persistGameSceneDocument(projectId: string, document: GameSceneDocument): Promise<void> {
  const serialized = JSON.stringify(document, null, 2);
  let previous = await getFile(projectId, GAME_SCENE_FILE_PATH);
  if (previous?.external) previous = await loadProjectFile(projectId, GAME_SCENE_FILE_PATH);
  await saveTextFile(projectId, GAME_SCENE_FILE_PATH, serialized, typeof previous?.content === 'string' ? previous.content : undefined);
  if (state.project?.id === projectId) {
    reflectSavedText(projectId, GAME_SCENE_FILE_PATH, serialized);
    setStatus('Game scene saved locally');
  }
}

function queueGameSceneSave(projectId: string, document: GameSceneDocument): void {
  state.pendingGameWrites.set(projectId, document);
  const previousTimer = state.gameSaveTimers.get(projectId);
  if (previousTimer) window.clearTimeout(previousTimer);
  const timer = window.setTimeout(async () => {
    try {
      const pending = state.pendingGameWrites.get(projectId);
      if (!pending) return;
      await persistGameSceneDocument(projectId, pending);
      if (state.pendingGameWrites.get(projectId) === pending) state.pendingGameWrites.delete(projectId);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save the 2D game scene.', 'error');
    } finally {
      if (state.gameSaveTimers.get(projectId) === timer) state.gameSaveTimers.delete(projectId);
    }
  }, 300);
  state.gameSaveTimers.set(projectId, timer);
}

async function loadGameSceneDocument(projectId: string): Promise<GameSceneDocument> {
  const sceneFile = state.files.find((file) => file.path === GAME_SCENE_FILE_PATH);
  if (!sceneFile) {
    const initial: GameSceneDocument = { version: 1, width: 960, height: 540, background: '#151d2e', fps: 24, duration: 120, objects: [], keyframes: [] };
    await persistGameSceneDocument(projectId, initial);
    return initial;
  }
  const loaded = sceneFile.external ? await loadProjectFile(projectId, GAME_SCENE_FILE_PATH) : sceneFile;
  if (typeof loaded.content !== 'string') throw new Error('The 2D game scene file is not a text document.');
  const parsed = JSON.parse(loaded.content) as GameSceneDocument;
  if (parsed.version !== 1 || !Array.isArray(parsed.objects)) throw new Error('The 2D game scene has an unsupported format.');
  return {
    version: 1,
    width: Number.isFinite(parsed.width) ? parsed.width : 960,
    height: Number.isFinite(parsed.height) ? parsed.height : 540,
    background: typeof parsed.background === 'string' ? parsed.background : '#151d2e',
    fps: Number.isFinite(parsed.fps) ? parsed.fps : 24,
    duration: Number.isFinite(parsed.duration) ? parsed.duration : 120,
    objects: parsed.objects,
    keyframes: Array.isArray(parsed.keyframes) ? parsed.keyframes : [],
  };
}

function renderCodeTools(): void {
  const tools = el<HTMLElement>('#workspace-tools');
  const extension = state.activePath?.split('.').pop()?.toLowerCase() ?? '';
  const hasTextFile = Boolean(state.editor && state.activePath);
  tools.innerHTML = `<button class="tool-button" data-action="goto-line" title="Go to line (Ctrl/⌘+G)" ${hasTextFile ? '' : 'disabled'}>Go to Line</button><button class="tool-button" data-action="format-document" title="Format JSON (Ctrl/⌘+Shift+I)" ${extension === 'json' && hasTextFile ? '' : 'disabled'}>Format JSON</button><button class="tool-button ${state.splitVisible ? 'selected' : ''}" data-action="toggle-split" title="Show a second view of the current file" ${hasTextFile ? '' : 'disabled'}>${state.splitVisible ? 'Close Split' : 'Split View'}</button><span class="tool-separator"></span><button class="tool-button" data-action="toggle-preview">${previewIsOpen ? 'Hide Preview' : 'Preview'}</button><button class="tool-button selected" data-action="run-preview" ${!state.project ? 'disabled' : ''}>▶ Run</button><button class="tool-button" data-action="stop-preview" ${!previewIsRunning ? 'disabled' : ''}>Stop</button><button class="tool-button ${previewAutoRefresh ? 'selected' : ''}" data-action="toggle-preview-auto" title="Automatic preview refresh">${previewAutoRefresh ? 'Auto ✓' : 'Auto'}</button>`;
}

async function setWorkspace(workspace: WorkspaceId): Promise<void> {
  if (workspace !== 'game') {
    state.gameRuntime?.dispose();
    state.gameRuntime = undefined;
    state.gameStudio?.setActive(false);
  }
  state.workspace = workspace;
  persistLayoutSizes();
  document.querySelector('.app-body')?.classList.toggle('game-mode', workspace === 'game');
  document.querySelector('.app-body')?.classList.toggle('visual-mode', workspace === 'visual');
  document.querySelector('.app-body')?.classList.toggle('node-graph-mode', workspace === 'nodes');
  document.querySelectorAll<HTMLButtonElement>('.workspace-button').forEach((button) => button.classList.toggle('active', button.dataset.workspace === workspace));
  document.querySelectorAll<HTMLButtonElement>('.activity-button[data-workspace]').forEach((button) => button.classList.toggle('selected', button.dataset.workspace === workspace));
  codeSurface.classList.toggle('hidden', workspace !== 'code');
  sceneSurface.classList.toggle('hidden', workspace !== 'model3d');
  gameSurface.classList.toggle('hidden', workspace !== 'game');
  assetSurface.classList.toggle('hidden', workspace !== 'assets');
  comingSoon.classList.toggle('hidden', workspace !== 'visual');
  nodeGraphSurface.classList.toggle('hidden', workspace !== 'nodes');
  previewSurface.classList.toggle('hidden', workspace !== 'code' || !previewIsOpen);
  workContent.classList.toggle('preview-open', workspace === 'code' && previewIsOpen);
  state.scene?.setActive(workspace === 'model3d');
  state.gameStudio?.setActive(workspace === 'game');
  const tools = el<HTMLElement>('#workspace-tools');
  tools.replaceChildren();
  if (workspace === 'code') {
    el('#active-breadcrumb').textContent = state.activePath ?? 'No file selected';
    renderCodeTools();
    renderPreviewEntries();
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">{ }</div><strong>Code workspace</strong><span>File and language details will appear here as code intelligence is added.</span></div>';
  } else if (workspace === 'model3d') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / 3D Workshop` : 'No project selected';
    tools.innerHTML = '<button class="tool-button" data-scene-add="box">＋ Cube</button><button class="tool-button" data-scene-add-mesh="cube">＋ Editable Cube</button><button class="tool-button" data-scene-action="move-vertex">Move Vertex…</button><button class="tool-button" data-scene-action="extrude-top">Extrude Top Face</button><button class="tool-button" data-scene-action="create-rig">＋ Rig Selected</button><button class="tool-button" data-scene-add="sphere">＋ Sphere</button><button class="tool-button" data-scene-add="plane">＋ Plane</button><span class="tool-separator"></span><button class="tool-button selected" data-transform-mode="translate">Move</button><button class="tool-button" data-transform-mode="rotate">Rotate</button><button class="tool-button" data-transform-mode="scale">Scale</button><span class="tool-separator"></span><select class="scene-view-select" data-scene-view aria-label="Viewport camera view"><option value="perspective">Perspective</option><option value="front">Front</option><option value="back">Back</option><option value="left">Left</option><option value="right">Right</option><option value="top">Top</option><option value="bottom">Bottom</option></select><button class="tool-button" data-scene-action="focus">Focus</button><button class="tool-button" data-scene-action="frame-all">Frame All</button><button class="tool-button selected" data-scene-action="grid">Grid</button><button class="tool-button selected" data-scene-action="axes">Axes</button><button class="tool-button" data-scene-action="wireframe">Wireframe</button><button class="tool-button" data-scene-action="reset">Reset View</button>';
    tools.querySelectorAll<HTMLButtonElement>('[data-scene-add]').forEach((button) => button.addEventListener('click', () => state.scene?.add(button.dataset.sceneAdd as SceneObjectRecord['type'])));
    tools.querySelectorAll<HTMLButtonElement>('[data-scene-add-mesh]').forEach((button) => button.addEventListener('click', () => state.scene?.addEditableCube()));
    tools.querySelectorAll<HTMLButtonElement>('[data-transform-mode]').forEach((button) => button.addEventListener('click', () => {
      const mode = button.dataset.transformMode as 'translate' | 'rotate' | 'scale';
      state.scene?.setMode(mode);
      tools.querySelectorAll('[data-transform-mode]').forEach((item) => item.classList.toggle('selected', item === button));
    }));
    tools.querySelector<HTMLSelectElement>('[data-scene-view]')?.addEventListener('change', (event) => {
      state.scene?.setCameraView((event.currentTarget as HTMLSelectElement).value as 'perspective' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom');
    });
    tools.querySelectorAll<HTMLButtonElement>('[data-scene-action]').forEach((button) => button.addEventListener('click', () => {
      const action = button.dataset.sceneAction;
      if (action === 'focus') state.scene?.focusSelected();
      else if (action === 'create-rig') { try { state.scene?.createRigForSelected(); toast('Starter skeleton created and bound to the selected mesh.'); } catch (error) { toast(error instanceof Error ? error.message : 'Could not create rig.', 'error'); } }
      else if (action === 'move-vertex') {
        const indexText = window.prompt('Vertex index (starting at 0):', '0');
        if (indexText !== null) {
          const index = Number(indexText);
          const coordinates = window.prompt('New local coordinates as X, Y, Z:', '0, 0, 0');
          if (coordinates !== null) {
            const position = coordinates.split(',').map((part) => Number(part.trim()));
            if (!Number.isInteger(index) || position.length !== 3 || !position.every(Number.isFinite)) toast('Enter a valid vertex index and three finite coordinates.', 'error');
            else { try { state.scene?.moveSelectedVertex(index, position as [number, number, number]); } catch (error) { toast(error instanceof Error ? error.message : 'Could not move the mesh vertex.', 'error'); } }
          }
        }
      }
      else if (action === 'extrude-top') { try { state.scene?.extrudeSelectedTopFace(); } catch (error) { toast(error instanceof Error ? error.message : 'Could not extrude the selected mesh face.', 'error'); } }
      else if (action === 'frame-all') state.scene?.frameAll();
      else if (action === 'reset') { state.scene?.resetView(); const view = tools.querySelector<HTMLSelectElement>('[data-scene-view]'); if (view) view.value = 'perspective'; }
      else if (action === 'grid') button.classList.toggle('selected', state.scene?.toggleGrid() ?? false);
      else if (action === 'axes') button.classList.toggle('selected', state.scene?.toggleAxes() ?? false);
      else if (action === 'wireframe') button.classList.toggle('selected', state.scene?.toggleWireframe() ?? false);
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
          const workshop = new ThreeWorkshop(sceneHost, (doc) => void saveScene(doc), (selection) => void showInspector(selection), (selection, point) => showSceneContextMenu(selection, point.x, point.y), () => renderAnimationTimeline());
          state.scene = workshop;
          workshop.load(sceneDocument);
          renderAnimationTimeline();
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
  } else if (workspace === 'game') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / Game Studio` : 'Game Studio';
    tools.innerHTML = `<button class="primary-button" data-action="run-game" ${state.project && state.gameStudio && !state.gameRuntime ? '' : 'disabled'}>▶ Playtest</button><button class="tool-button" data-action="stop-game" ${state.gameRuntime ? '' : 'disabled'}>Stop</button><span class="tool-separator"></span><button class="tool-button" data-game-tool="rectangle" ${state.project ? '' : 'disabled'}>＋ Rectangle</button><button class="tool-button" data-game-tool="ellipse" ${state.project ? '' : 'disabled'}>＋ Ellipse</button><button class="tool-button" data-game-tool="text" ${state.project ? '' : 'disabled'}>＋ Text</button><button class="tool-button" data-game-tool="sprite" ${state.project ? '' : 'disabled'}>＋ Sprite</button><button class="tool-button" data-game-tool="tilemap" ${state.project ? '' : 'disabled'}>▦ Tilemap</button>`;
    if (!state.project) {
      gameSurface.innerHTML = '<div class="coming-soon"><div class="coming-card"><div class="coming-icon">⌁</div><div class="eyebrow">GAME STUDIO</div><h1>Open a project to begin.</h1><p>Create or open a project, then build a 2D scene with shapes, text, sprites, and a basic animation timeline.</p><button class="primary-button" data-action="new-project">Create project</button></div></div>';
      inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">⌁</div><strong>Game Studio</strong><span>Open a project to start building a 2D scene.</span></div>';
      return;
    }
    if (!state.gameStudio) {
      const projectId = state.project.id;
      gameSurface.innerHTML = '<div class="scene-fallback">Loading 2D game scene…</div>';
      tools.querySelectorAll<HTMLButtonElement>('button').forEach((button) => { button.disabled = true; });
      try {
        const gameDocument = await loadGameSceneDocument(projectId);
        if (state.project?.id !== projectId || state.workspace !== 'game' || state.gameStudio) return;
        state.gameStudio = new GameStudio(
          gameSurface,
          gameDocument,
          (document) => queueGameSceneSave(projectId, document),
          async (path) => {
            const file = await loadProjectFile(projectId, path);
            return file.content instanceof Blob ? file.content : new Blob([file.content], { type: file.mimeType || 'application/octet-stream' });
          },
          () => state.files.filter((file) => file.kind === 'file' && /\.js$/i.test(file.path)).map((file) => file.path),
        );
        inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">⌁</div><strong>2D Scene Inspector</strong><span>Select an object in the hierarchy or on the stage to edit its properties.</span></div>';
        tools.querySelectorAll<HTMLButtonElement>('[data-game-tool]').forEach((button) => { button.disabled = false; });
        const playtestButton = tools.querySelector<HTMLButtonElement>('[data-action="run-game"]');
        const stopButton = tools.querySelector<HTMLButtonElement>('[data-action="stop-game"]');
        if (playtestButton) playtestButton.disabled = false;
        if (stopButton) stopButton.disabled = true;
      } catch (error) {
        if (state.project?.id === projectId && state.workspace === 'game') {
          gameSurface.innerHTML = `<div class="scene-fallback">The 2D scene could not be opened: ${safeText(error instanceof Error ? error.message : 'Unknown error')}</div>`;
          toast(error instanceof Error ? error.message : 'Could not open the game scene.', 'error');
        }
      }
    }
  } else if (workspace === 'assets') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / Asset Studio` : 'No project selected';
    tools.innerHTML = '<button class="tool-button" data-action="import-files">＋ Import Assets</button><button class="tool-button" data-action="refresh-assets">↻ Refresh</button>';
    if (state.assetBrowser) await state.assetBrowser.refresh(state.files);
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◈</div><strong>Shared Asset Library</strong><span>Assets are stored with the project and are available to Code Studio, Game Studio, Visual Studio, and 3D Workshop.</span></div>';
  } else if (workspace === 'nodes') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / Node Studio` : 'Node Studio';
    tools.innerHTML = '<span class="workspace-hint">Typed data-flow graph · project-local JSON</span>';
    if (!state.project) {
      nodeGraphHost.innerHTML = '<div class="scene-fallback">Create or open a project to build a visual graph.</div>';
      inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">⌘</div><strong>Node Studio</strong><span>Open a project to create reusable visual data-flow graphs.</span></div>';
      return;
    }
    if (!state.nodeGraphStudio) {
      const projectId = state.project.id;
      nodeGraphHost.innerHTML = '<div class="scene-fallback">Loading project graph…</div>';
      try {
        const stored = await getFile(projectId, 'graphs/main.graph.json');
        let graph = createDefaultNodeGraph();
        if (stored && typeof stored.content === 'string') {
          try {
            const parsed = validateNodeGraph(JSON.parse(stored.content));
            if (parsed) graph = parsed;
            else toast('The saved graph failed validation. A starter graph was opened instead.', 'error');
          } catch { toast('The saved graph could not be parsed. A starter graph was opened instead.', 'error'); }
        }
        if (state.project?.id !== projectId || state.workspace !== 'nodes' || state.nodeGraphStudio) return;
        state.nodeGraphStudio = new NodeGraphEditor(nodeGraphHost, graph, (next) => queueNodeGraphSave(projectId, next));
      } catch (error) {
        nodeGraphHost.innerHTML = '<div class="scene-fallback">The node graph workspace could not be opened.</div>';
        toast(error instanceof Error ? error.message : 'Could not open Node Studio.', 'error');
      }
    }
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">⌘</div><strong>Graph Inspector</strong><span>Select nodes, connect typed ports, and inspect evaluated outputs in the graph workspace.</span></div>';
  } else if (workspace === 'visual') {
    el('#active-breadcrumb').textContent = state.project ? `${state.project.name} / Visual Studio` : 'Visual Studio';
    tools.innerHTML = '';
    if (!state.project) {
      visualStudioHost.innerHTML = '<div class="scene-fallback">Create or open a project to start designing an interface.</div>';
      inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◫</div><strong>Visual Studio</strong><span>Open a project to create responsive interface layouts.</span></div>';
      return;
    }
    if (!state.visualStudio) {
      const projectId = state.project.id;
      try {
        const stored = await getFile(projectId, 'design/design.json');
        let design = createDefaultVisualDesign();
        if (stored && typeof stored.content === 'string') {
          try { design = validateVisualDesign(JSON.parse(stored.content)) ?? design; }
          catch { toast('The saved design document is invalid. A new starter canvas was opened.', 'error'); }
        }
        if (state.project?.id !== projectId || state.workspace !== 'visual' || state.visualStudio) return;
        state.visualStudio = new VisualStudio(
          visualStudioHost,
          design,
          (next) => queueVisualSave(projectId, next),
          (html, css) => {
            void (async () => {
              try {
                if (!(await getFile(projectId, 'design-export'))) await createDirectory(projectId, 'design-export');
                await saveTextFile(projectId, 'design-export/index.html', html);
                await saveTextFile(projectId, 'design-export/style.css', css);
                if (state.project?.id === projectId) await refreshProject();
                toast('HTML and CSS exported to design-export/.');
              } catch (error) { toast(error instanceof Error ? error.message : 'Could not export the design.', 'error'); }
            })();
          },
        );
      } catch (error) {
        visualStudioHost.innerHTML = '<div class="scene-fallback">The visual design workspace could not be opened.</div>';
        toast(error instanceof Error ? error.message : 'Could not open Visual Studio.', 'error');
      }
    }
    inspectorContent.innerHTML = '<div class="inspector-empty"><div class="inspector-cube">◫</div><strong>Visual Design Inspector</strong><span>Select a layer to edit its position, dimensions, colors, typography and corner radius. Changes are saved in this project.</span></div>';
  } else {
    el('#active-breadcrumb').textContent = 'Workspace';
  }
}

function showGameSpritePicker(): void {
  const imageFiles = state.files.filter((file) => file.kind === 'file' && /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(file.path));
  if (!imageFiles.length) {
    modal(`<div class="modal-header"><div><div class="eyebrow">ADD SPRITE</div><h2>No image assets found</h2><p>Import an image into this project first, then add it as a sprite.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="modal-footer"><button class="secondary-button" data-modal-close>Close</button><button class="primary-button" data-action="import-files">Import images</button></div>`);
    return;
  }
  const options = imageFiles.map((file) => `<option value="${safeText(file.path)}">${safeText(file.path)}</option>`).join('');
  modal(`<div class="modal-header"><div><div class="eyebrow">ADD SPRITE</div><h2>Choose an image</h2><p>Select an image stored in this project.</p></div><button class="modal-close" data-modal-close>×</button></div><label class="field-label" for="game-sprite-path">Project image</label><select class="text-field" id="game-sprite-path">${options}</select><div class="modal-footer"><span class="privacy-note">Image data stays in the project</span><button class="primary-button" data-action="game-add-sprite-confirm">Add Sprite</button></div>`);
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
    const linked = await hasConnectedFolder(projectId);
    const importedFiles = linked ? undefined : await captureProjectFileSnapshot(projectId, paths);
    await recordOperationIfLocal(projectId, `Import ${paths.length} file${paths.length === 1 ? '' : 's'}`, linked ? undefined : [], importedFiles);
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

async function createNewFile(defaultPath?: string): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const path = window.prompt('New file path (example: src/main.ts):', defaultPath ?? 'src/new-file.ts');
  if (!path) return;
  try { const projectId = state.project.id; const created = await createFile(projectId, path); await recordOperationIfLocal(projectId, `Create file ${path}`, [], [created]); await refreshProject(); await openFile(path); toast('File created.'); }
  catch (error) { toast(error instanceof Error ? error.message : 'Could not create file.', 'error'); }
}

async function createNewFolder(defaultPath?: string): Promise<void> {
  if (!state.project) { toast('Open a project first.', 'error'); return; }
  const path = window.prompt('New folder path:', defaultPath ?? 'assets/new-folder');
  if (!path) return;
  try { const projectId = state.project.id; const created = await createDirectory(projectId, path); await recordOperationIfLocal(projectId, `Create folder ${path}`, [], [created]); await refreshProject(); toast('Folder created.'); }
  catch (error) { toast(error instanceof Error ? error.message : 'Could not create folder.', 'error'); }
}

async function removeSelectedFile(targetPath = state.selectedTreePath): Promise<void> {
  if (!state.project || !targetPath) { toast('Select a file or folder first.', 'error'); return; }
  const path = targetPath;
  state.selectedTreePath = path;
  const explicitTarget = state.files.find((item) => item.path === path);
  const isImplicitDirectory = !explicitTarget && state.files.some((item) => item.path.startsWith(`${path}/`));
  const target = explicitTarget ?? (isImplicitDirectory ? { kind: 'directory' as const } : undefined);
  if (!target) { toast('Selected project item no longer exists.', 'error'); return; }
  const affectedPaths = state.files.filter((item) => item.path === path || (target.kind === 'directory' && item.path.startsWith(`${path}/`))).map((item) => item.path);
  if (!window.confirm(`Delete ${target.kind === 'directory' ? 'folder and its contents' : 'file'} “${path}” from this local project?`)) return;
  const projectId = state.project.id;
  await flushPendingWrites(projectId);
  const linked = await hasConnectedFolder(projectId);
  const before = linked ? undefined : await captureProjectFileSnapshot(projectId, affectedPaths);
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
  await deleteProjectPath(projectId, path);
  await recordOperationIfLocal(projectId, `Delete ${target.kind === 'directory' ? 'folder' : 'file'} ${path}`, before, []);
  state.openTabs = state.openTabs.filter((tab) => !affectedPaths.includes(tab));
  if (state.activePath && affectedPaths.includes(state.activePath)) {
    if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
    state.activePath = undefined;
    state.editor?.destroy();
    state.editor = undefined;
    state.splitEditor?.destroy();
    state.splitEditor = undefined;
    state.splitVisible = false;
    splitPane.classList.add('hidden');
    codePaneLayout.classList.remove('split-active');
    editorEmpty.classList.remove('hidden');
    codeHost.style.display = 'none';
    el('#binary-view').classList.remove('visible');
  }
  state.selectedTreePath = undefined;
  if (!state.activePath && state.workspace === 'code') { currentCodeProblems = []; renderCodeTools(); if (state.bottomMode === 'problems') renderProblems(); }
  await refreshProject();
  await refreshEditHistoryControls(state.project.id);
  renderTabs();
  toast(`${target.kind === 'directory' ? 'Folder' : 'File'} deleted from the local project. Save folder to apply it to your Chromebook folder.`);
}

async function toggleSplitView(): Promise<void> {
  if (!state.activePath || !state.editor) { toast('Open a text file before splitting the editor.', 'error'); return; }
  state.splitVisible = !state.splitVisible;
  if (!state.splitVisible) {
    splitPane.classList.add('hidden');
    codePaneLayout.classList.remove('split-active');
    state.splitEditor?.destroy();
    state.splitEditor = undefined;
    renderCodeTools();
    requestAnimationFrame(() => state.editor?.requestMeasure());
    return;
  }
  const path = state.activePath;
  const text = state.editor.documentText;
  splitPane.classList.remove('hidden');
  codePaneLayout.classList.add('split-active');
  state.splitEditor ??= new CodeEditor(splitCodeHost);
  state.splitEditor.open(path, text, (value) => {
    queueFileSave(path, value);
    state.editor?.replaceDocument(value);
  }, { onCursorChange: () => undefined, onRequestGoToLine: () => goToEditorLine(state.splitEditor), onFormatDocument: formatActiveDocument });
  renderCodeTools();
  requestAnimationFrame(() => { state.editor?.requestMeasure(); state.splitEditor?.requestMeasure(); });
}

function goToEditorLine(editor = state.editor): void {
  if (!editor) { toast('Open a text file first.', 'error'); return; }
  const raw = window.prompt(`Go to line (1–${editor.lineCount}):`, '1');
  if (raw === null) return;
  const line = Number(raw);
  if (!Number.isInteger(line) || line < 1 || line > editor.lineCount) { toast(`Enter a line number from 1 to ${editor.lineCount}.`, 'error'); return; }
  editor.gotoLine(line);
}

function formatActiveDocument(): void {
  if (!state.editor || !state.activePath) { toast('Open a text file first.', 'error'); return; }
  const result = state.editor.formatDocument();
  if (result === 'formatted') toast('JSON formatted and queued for local save.');
  else if (result === 'unchanged') toast('JSON is already formatted.');
  else if (result === 'invalid') toast('Cannot format invalid JSON. Fix the syntax errors first.', 'error');
  else toast('Automatic formatting is currently available for JSON files only.', 'error');
}

async function copyProjectPath(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path);
    toast(`Copied ${path}.`);
  } catch {
    window.prompt('Copy project-relative path:', path);
  }
}

function revealPath(path: string): void {
  const segments = path.split('/').filter(Boolean);
  for (let index = 1; index < segments.length; index += 1) state.collapsed.delete(segments.slice(0, index).join('/'));
  state.selectedTreePath = path;
  state.treeRows = flattenVisibleTree(state.treeNodes);
  const rowIndex = state.treeRows.findIndex((item) => item.node.path === path);
  if (rowIndex >= 0) treeHost.scrollTop = Math.max(0, rowIndex * TREE_ROW_HEIGHT - Math.floor(treeHost.clientHeight / 2));
  renderTree();
}

function closeTab(path: string): void {
  state.openTabs = state.openTabs.filter((item) => item !== path);
  if (state.activePath === path) {
    const next = state.openTabs.at(-1);
    if (next) void openFile(next);
    else {
      state.activePath = undefined;
      state.editor?.destroy(); state.editor = undefined;
      state.splitVisible = false;
      currentCodeProblems = [];
      state.splitEditor?.destroy(); state.splitEditor = undefined;
      splitPane.classList.add('hidden'); codePaneLayout.classList.remove('split-active'); state.splitVisible = false;
      if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
      codeHost.style.display = 'none';
      el('#binary-view').classList.remove('visible');
      editorEmpty.classList.remove('hidden');
      el('#active-breadcrumb').textContent = 'No file selected';
    }
  }
  if (state.workspace === 'code') renderCodeTools();
  renderTabs();
}

function closeOtherTabs(path: string): void {
  state.openTabs = state.openTabs.includes(path) ? [path] : [];
  if (state.openTabs.length) void openFile(path);
  else closeAllTabs();
  renderTabs();
}

function closeAllTabs(): void {
  state.openTabs = [];
  state.activePath = undefined;
  state.editor?.destroy(); state.editor = undefined;
  state.splitVisible = false;
  currentCodeProblems = [];
  state.splitEditor?.destroy(); state.splitEditor = undefined;
  splitPane.classList.add('hidden'); codePaneLayout.classList.remove('split-active'); state.splitVisible = false;
  if (activeBinaryUrl) { URL.revokeObjectURL(activeBinaryUrl); activeBinaryUrl = undefined; }
  codeHost.style.display = 'none';
  el('#binary-view').classList.remove('visible');
  editorEmpty.classList.remove('hidden');
  el('#active-breadcrumb').textContent = 'No file selected';
  currentCodeProblems = [];
  if (state.workspace === 'code') renderCodeTools();
  renderTabs();
}

function showSceneContextMenu(selection: SelectionInfo | undefined, x: number, y: number): void {
  const items: ContextMenuAction[] = selection ? [
    { label: 'Rename Object…', run: () => { const name = window.prompt('Object name:', selection.name); if (name) state.scene?.renameSelected(name); } },
    { label: 'Duplicate Object', run: () => state.scene?.duplicateSelected() },
    { separator: true, label: '' },
    { label: 'Delete Object', danger: true, run: () => state.scene?.deleteSelected() },
  ] : [
    { label: 'Add Cube', run: () => state.scene?.add('box') },
    { label: 'Add Sphere', run: () => state.scene?.add('sphere') },
    { label: 'Add Plane', run: () => state.scene?.add('plane') },
  ];
  showContextMenuAt(x, y, items);
}

function bindEvents(): void {
 registerCoreCommands();
 bindAnimationTimeline();
 document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='p'){event.preventDefault();showCommandPalette();}});

  bindPanelSplitters();
  treeHost.addEventListener('scroll', () => {
    if (treeScrollFrame) cancelAnimationFrame(treeScrollFrame);
    treeScrollFrame = requestAnimationFrame(() => renderTree());
  }, { passive: true });
  treeHost.addEventListener('contextmenu', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tree-path]');
    if (!row) {
      showContextMenu(event, [
        { label: 'New File', run: () => createNewFile() },
        { label: 'New Folder', run: () => createNewFolder() },
        { label: 'Refresh Explorer', run: () => refreshProject() },
      ]);
      return;
    }
    const path = row.dataset.treePath!;
    const kind = row.dataset.treeKind as 'file' | 'directory';
    state.selectedTreePath = path;
    renderTree();
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const items: ContextMenuAction[] = kind === 'directory' ? [
      { label: 'New File Here', run: () => createNewFile(`${path}/new-file.txt`) },
      { label: 'New Folder Here', run: () => createNewFolder(`${path}/new-folder`) },
      { label: 'Rename Folder…', run: () => renameSelectedPath(path) },
      { label: 'Delete Folder…', danger: true, run: () => removeSelectedFile(path) },
      { separator: true, label: '' },
      { label: 'Copy Relative Path', run: () => copyProjectPath(path) },
    ] : [
      { label: 'Open', run: () => openFile(path) },
      { label: 'Open File History', run: async () => { await openFile(path); await showFileHistoryDialog(); } },
      { label: 'Rename File…', run: () => renameSelectedPath(path) },
      { label: 'Export File', run: async () => { await openFile(path); await handleExportFile(); } },
      { label: 'Delete File…', danger: true, run: () => removeSelectedFile(path) },
      { separator: true, label: '' },
      { label: 'Copy Relative Path', run: () => copyProjectPath(path) },
      ...(parent ? [{ label: 'Open Containing Folder', run: () => revealPath(parent) }] : []),
    ];
    showContextMenu(event, items);
  });
  tabHost.addEventListener('contextmenu', (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>('.editor-tab');
    const path = tab?.querySelector<HTMLElement>('[data-tab-path]')?.dataset.tabPath;
    if (!path) return;
    showContextMenu(event, [
      { label: 'Open Tab', run: () => openFile(path) },
      { label: 'Reveal in Explorer', run: () => revealPath(path) },
      { label: 'Open File History', run: async () => { await openFile(path); await showFileHistoryDialog(); } },
      { separator: true, label: '' },
      { label: 'Close Tab', run: () => closeTab(path) },
      { label: 'Close Other Tabs', run: () => closeOtherTabs(path) },
      { label: 'Close All Tabs', run: () => closeAllTabs() },
    ]);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-workspace]').forEach((button) => button.addEventListener('click', () => { void setWorkspace(button.dataset.workspace as WorkspaceId); }));
  document.addEventListener('keydown', (event) => {
    const focused = event.target as HTMLElement | null;
    const typingInField = Boolean(focused?.closest('input, textarea, select, [contenteditable="true"]'));
    if (!typingInField && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g' && !event.altKey) {
      event.preventDefault();
      goToEditorLine();
    }
    if (!typingInField && (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'i') {
      event.preventDefault();
      formatActiveDocument();
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      void showSearchDialog();
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'h') { event.preventDefault(); void showFileHistoryDialog(); }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      void performSavedTextEdit(event.shiftKey ? 'redo' : 'undo');
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.shiftKey && event.key.toLowerCase() === 'u') {
      event.preventDefault();
      void performFileOperation('undo');
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.shiftKey && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      void performFileOperation('redo');
    }
  });
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const problemRow = target.closest<HTMLButtonElement>('[data-problem-path][data-problem-line]');
    if (problemRow) {
      const path = problemRow.dataset.problemPath!;
      const line = Number(problemRow.dataset.problemLine);
      showProblemsPanel();
      if (path === state.activePath) state.editor?.gotoLine(line);
      else void openFile(path).then(() => state.editor?.gotoLine(line));
      return;
    }
    const gameTool = target.closest<HTMLButtonElement>('[data-game-tool]');
    if (gameTool) {
      const tool = gameTool.dataset.gameTool;
      if (tool === 'sprite') void showGameSpritePicker();
      else if (tool === 'rectangle' || tool === 'ellipse' || tool === 'text' || tool === 'tilemap') state.gameStudio?.addObject(tool);
      return;
    }
    const actionButton = target.closest<HTMLElement>('[data-action]');
    if (actionButton) {
      const action = actionButton.dataset.action;
      if (actionButton.closest('.modal-card') && action !== 'game-add-sprite-confirm' && action !== 'search-run' && action !== 'search-replace' && action !== 'history-checkpoint' && action !== 'persist-storage' && action !== 'confirm-install-extension') closeModal();
      if (action === 'new-project') void showNewProjectDialog();
      else if (action === 'game-add-sprite') void showGameSpritePicker();
      else if (action === 'run-game') void startGameRuntime();
      else if (action === 'stop-game') stopGameRuntime();
      else if (action === 'game-add-sprite-confirm') { const path = modalRoot.querySelector<HTMLSelectElement>('#game-sprite-path')?.value; closeModal(); if (path) void state.gameStudio?.addSprite(path).catch((error) => toast(error instanceof Error ? error.message : 'Could not add the sprite.', 'error')); }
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
      else if (action === 'undo-file-operation') void performFileOperation('undo');
      else if (action === 'redo-file-operation') void performFileOperation('redo');
      else if (action === 'toggle-split') void toggleSplitView();
      else if (action === 'goto-line') goToEditorLine();
      else if (action === 'format-document') formatActiveDocument();
      else if (action === 'rename-selected') void renameSelectedPath();
      else if (action === 'rename-project') void renameCurrentProject();
      else if (action === 'refresh-tree') void refreshProject();
      else if (action === 'toggle-bottom') { state.bottomVisible = !state.bottomVisible; applyLayoutSizes(); persistLayoutSizes(); }
      else if (action === 'toggle-preview') { if (previewIsOpen) closePreviewPane(); else openPreviewPane(); void setWorkspace('code'); }
      else if (action === 'run-preview' || action === 'refresh-preview') void runPreview();
      else if (action === 'stop-preview') stopPreview();
      else if (action === 'close-preview') closePreviewPane();
      else if (action === 'toggle-preview-auto') { previewAutoRefresh = !previewAutoRefresh; updatePreviewControls(); void setWorkspace('code'); toast(`Automatic preview refresh ${previewAutoRefresh ? 'enabled' : 'disabled'}.`); }
      else if (action === 'clear-runtime-console') { runtimeMessages = []; if (state.bottomMode === 'console') renderRuntimeConsole(); } 
      else if (action === 'storage-info') void showStorageDialog();
      else if (action === 'duplicate-project' && state.project) void duplicateProjectFromList(state.project);
      else if (action === 'delete-project' && state.project) void deleteProjectFromList(state.project);
      else if (action === 'refresh-assets') void state.assetBrowser?.refresh(state.files);
      else if (action === 'settings') void showProjectSettings();
      else if (action === 'command-palette') showCommandPalette();
      else if (action === 'workspace-layouts') showWorkspaceLayoutsDialog();
      else if (action === 'extensions') void showExtensionsDialog().catch(error => toast(error instanceof Error ? error.message : 'Could not load extensions.', 'error'));
      else if (action === 'install-extension') el<HTMLInputElement>('#extension-package-input').click();
      else if (action === 'confirm-install-extension') {
        const file = pendingExtensionFile;
        const grants = Array.from(modalRoot.querySelectorAll<HTMLInputElement>('[data-extension-permission]:checked')).map(input => input.value as ExtensionPackagePermission);
        pendingExtensionFile = undefined;
        closeModal();
        if (file) void sandboxedExtensionManager.install(file, grants).then(() => { toast('Extension installed and activated in its sandbox.'); return showExtensionsDialog(); }).catch(error => toast(error instanceof Error ? error.message : 'Could not install extension.', 'error'));
      }
      else if (action === 'extension-enable' && actionButton.dataset.extensionId) void sandboxedExtensionManager.enable(actionButton.dataset.extensionId).then(() => { toast('Extension enabled.'); return showExtensionsDialog(); }).catch(error => toast(error instanceof Error ? error.message : 'Could not enable extension.', 'error'));
      else if (action === 'extension-disable' && actionButton.dataset.extensionId) void sandboxedExtensionManager.disable(actionButton.dataset.extensionId).then(() => { toast('Extension disabled.'); return showExtensionsDialog(); }).catch(error => toast(error instanceof Error ? error.message : 'Could not disable extension.', 'error'));
      else if (action === 'extension-remove' && actionButton.dataset.extensionId) { const id = actionButton.dataset.extensionId; if (window.confirm('Remove this extension package from this browser?')) void sandboxedExtensionManager.remove(id).then(() => { toast('Extension removed.'); return showExtensionsDialog(); }).catch(error => toast(error instanceof Error ? error.message : 'Could not remove extension.', 'error')); }
      else if (action === 'project-setup') void showProjectSetupDialog();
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
    if (closeButton) closeTab(closeButton.dataset.closeTab!);
    const projectSwitch = target.closest('#project-switcher');
    if (projectSwitch) void showProjectsDialog();
    const bottomTab = target.closest<HTMLButtonElement>('[data-bottom]');
    if (bottomTab) {
      state.bottomMode = bottomTab.dataset.bottom as typeof state.bottomMode;
      document.querySelectorAll('[data-bottom]').forEach((item) => item.classList.toggle('active', item === bottomTab));
      if (state.bottomMode === 'output') bottomContent.innerHTML = '<div class="output-line"><span class="output-mark">●</span> Output from project operations appears here.</div>';
      else if (state.bottomMode === 'problems') renderProblems();
      else renderRuntimeConsole();
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preview-device]').forEach((button) => button.addEventListener('click', () => selectPreviewDevice(button.dataset.previewDevice as 'desktop' | 'tablet' | 'mobile')));
  previewEntrySelect.addEventListener('change', () => { previewEntryPath = previewEntrySelect.value; if (previewIsRunning && previewAutoRefresh) void runPreview(true); });
  el<HTMLInputElement>('#zip-input').addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    void handleZipImport(input.files?.[0]);
    input.value = '';
  });
  el<HTMLInputElement>('#extension-package-input').addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const inspected = await inspectExtensionPackage(file);
      showExtensionInstallReview(file, inspected.manifest);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not inspect extension package.', 'error');
    }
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
    modal(`<div class="modal-header"><div><div class="eyebrow">PROJECT ACTIONS</div><h2>${safeText(state.project.name)}</h2><p>Manage this project's local files.</p></div><button class="modal-close" data-modal-close>×</button></div><div class="project-actions-list"><button data-action="save-folder">↧ Save changes to connected folder</button><button data-action="export-file">⇩ Export selected file</button><button data-action="export-zip">⇩ Export ZIP backup</button><button data-action="rename-selected">✎ Rename selected file/folder</button><button data-action="project-setup">⚙ Configure project profile</button><button data-action="rename-project">✎ Rename project</button><button data-action="duplicate-project">⧉ Duplicate project</button><button data-action="storage-info">◉ Storage usage</button><button data-action="delete-project">× Delete local project</button><button data-action="search-project">⌕ Find and replace</button><button data-action="file-history">◷ File history</button><button data-action="delete-file">− Delete selected file/folder</button></div><div class="modal-footer"><span class="privacy-note">No remote sync is active</span><button class="secondary-button" data-modal-close>Close</button></div>`);
    modalRoot.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  });
}

async function bootstrap(): Promise<void> {
  bindEvents();
  try {
    await sandboxedExtensionManager.restore().catch(error => log(error instanceof Error ? error.message : 'Installed extensions could not be restored.', 'warn'));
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
    await setWorkspace(workspaceLayouts.getLastWorkspace(state.workspace as WorkspaceKey));
  } catch (error) {
    log(error instanceof Error ? error.message : 'Editor could not initialize local storage.', 'error');
    toast('Local project storage could not be initialized.', 'error');
  }
}

void bootstrap();
