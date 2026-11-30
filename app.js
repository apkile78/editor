(() => {
  'use strict';

  const DB_NAME = 'orbit-workspace-v1';
  const DB_VERSION = 1;
  const MODE_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.18/mode/%N/%N.js';
  const ROW_HEIGHT = 27;
  const $ = (id) => document.getElementById(id);

  const ui = {
    workspaceName: $('workspaceName'), projectLabel: $('projectLabel'), projectCount: $('projectCount'),
    treeScroll: $('treeScroll'), treeContent: $('treeContent'), emptyTree: $('emptyTree'), treeSearch: $('treeSearch'),
    tabs: $('tabs'), editorHost: $('editorHost'), welcomeScreen: $('welcomeScreen'), breadcrumb: $('breadcrumb'),
    binaryNote: $('binaryNote'), previewColumn: $('previewColumn'), previewFrame: $('previewFrame'),
    previewPlaceholder: $('previewPlaceholder'), previewEntry: $('previewEntry'), previewFrameWrap: $('previewFrameWrap'),
    statusProject: $('statusProject'), statusSync: $('statusSync'), statusLanguage: $('statusLanguage'),
    statusPosition: $('statusPosition'), statusEncoding: $('statusEncoding'), statusEol: $('statusEol'), statusIndent: $('statusIndent'),
    tabProjectState: $('tabProjectState'), storageLabel: $('storageLabel'), toastStack: $('toastStack'),
    modalBackdrop: $('modalBackdrop'), folderInput: $('folderInput'), zipInput: $('zipInput'), filesInput: $('filesInput')
  };

  const state = {
    db: null,
    projectName: 'Workspace',
    files: new Map(),
    expanded: new Set(),
    openTabs: [],
    activePath: null,
    editor: null,
    editorIsBinary: false,
    dirtyPaths: new Set(),
    drafts: new Map(),
    saveTimer: null,
    dirHandle: null,
    swRegistration: null,
    previewOpen: false,
    previewLoaded: false,
    treeRows: [],
    storageEstimate: null
  };

  function showToast(message, type = '', duration = 3300) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`.trim();
    toast.textContent = message;
    ui.toastStack.appendChild(toast);
    window.setTimeout(() => toast.remove(), duration);
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    button.disabled = busy;
    if (label) button.dataset.originalLabel ||= button.textContent;
    if (label) button.textContent = busy ? label : button.dataset.originalLabel;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
        if (!db.objectStoreNames.contains('index')) db.createObjectStore('index', { keyPath: 'path' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open browser storage.'));
    });
  }

  function idbRequest(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Browser storage request failed.'));
    });
  }

  function store(name, mode = 'readonly') {
    return state.db.transaction(name, mode).objectStore(name);
  }

  async function getMeta(key) {
    const record = await idbRequest(store('meta').get(key));
    return record ? record.value : undefined;
  }

  async function setMeta(key, value) {
    return idbRequest(store('meta', 'readwrite').put({ key, value }));
  }

  async function deleteMeta(key) {
    return idbRequest(store('meta', 'readwrite').delete(key));
  }

  async function getFileRecord(path) {
    return idbRequest(store('files').get(path));
  }

  async function saveRecord(path, bytes, binary) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const fileRecord = { path, data, binary: !!binary };
    const indexRecord = { path, size: data.byteLength, binary: !!binary, modified: Date.now() };
    const tx = state.db.transaction(['files', 'index'], 'readwrite');
    tx.objectStore('files').put(fileRecord);
    tx.objectStore('index').put(indexRecord);
    await transactionDone(tx);
    state.files.set(path, indexRecord);
  }

  async function saveRecordsBatch(records) {
    if (!records.length) return;
    const tx = state.db.transaction(['files', 'index'], 'readwrite');
    const filesStore = tx.objectStore('files');
    const indexStore = tx.objectStore('index');
    for (const record of records) {
      const data = record.data instanceof Uint8Array ? record.data : new Uint8Array(record.data);
      const indexRecord = { path: record.path, size: data.byteLength, binary: !!record.binary, modified: Date.now() };
      filesStore.put({ path: record.path, data, binary: !!record.binary });
      indexStore.put(indexRecord);
      state.files.set(record.path, indexRecord);
    }
    await transactionDone(tx);
  }

  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Could not save workspace.'));
      tx.onabort = () => reject(tx.error || new Error('Workspace save was cancelled.'));
    });
  }

  async function removePaths(paths) {
    if (!paths.length) return;
    const tx = state.db.transaction(['files', 'index'], 'readwrite');
    for (const path of paths) {
      tx.objectStore('files').delete(path);
      tx.objectStore('index').delete(path);
      state.files.delete(path);
      state.drafts.delete(path);
      state.dirtyPaths.delete(path);
      state.openTabs = state.openTabs.filter((item) => item !== path);
    }
    await transactionDone(tx);
  }

  async function renamePath(oldPath, newPath) {
    const record = await getFileRecord(oldPath);
    if (!record) throw new Error('That file no longer exists.');
    if (state.files.has(newPath)) throw new Error('A file already exists at that path.');
    const wasOpen = state.openTabs.includes(oldPath);
    const wasActive = state.activePath === oldPath;
    const draft = state.drafts.get(oldPath);
    await saveRecord(newPath, record.data, record.binary);
    await removePaths([oldPath]);
    if (wasOpen) state.openTabs.push(newPath);
    if (wasActive) state.activePath = newPath;
    if (draft !== undefined) state.drafts.set(newPath, draft);
    expandPathFolders(newPath);
  }

  async function clearWorkspace() {
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    state.saveTimer = null;
    const tx = state.db.transaction(['files', 'index', 'meta'], 'readwrite');
    tx.objectStore('files').clear();
    tx.objectStore('index').clear();
    tx.objectStore('meta').delete('directoryHandle');
    tx.objectStore('meta').delete('projectName');
    await transactionDone(tx);
    state.files.clear();
    state.openTabs = [];
    state.activePath = null;
    state.dirtyPaths.clear();
    state.drafts.clear();
    state.expanded.clear();
    state.dirHandle = null;
    if (state.editor) {
      state.editor.getWrapperElement().remove();
      state.editor = null;
    }
    state.editorIsBinary = false;
    ui.editorHost.hidden = true;
    ui.editorHost.innerHTML = '';
    ui.welcomeScreen.hidden = false;
    ui.binaryNote.hidden = true;
    ui.previewFrame.hidden = true;
    ui.previewPlaceholder.hidden = false;
    state.previewLoaded = false;
    renderAll();
  }

  function normalizePath(input) {
    if (typeof input !== 'string') return null;
    const cleaned = input.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    const parts = cleaned.split('/').filter((part) => part && part !== '.');
    if (!parts.length || parts.some((part) => part === '..' || part.includes('\0'))) return null;
    return parts.join('/');
  }

  function expandPathFolders(path) {
    const parts = path.split('/');
    let current = '';
    for (let i = 0; i < parts.length - 1; i++) {
      current = current ? `${current}/${parts[i]}` : parts[i];
      state.expanded.add(current);
    }
  }

  function expandTopLevelFolders() {
    for (const path of state.files.keys()) {
      const parts = path.split('/');
      if (parts.length > 1) state.expanded.add(parts[0]);
    }
  }

  function bytesAreBinary(bytes, path = '') {
    const ext = path.split('.').pop().toLowerCase();
    const knownBinary = new Set(['png','jpg','jpeg','gif','webp','ico','bmp','avif','woff','woff2','ttf','otf','eot','mp3','mp4','wav','ogg','webm','pdf','zip','gz','7z','exe','dll','so','dylib','wasm','bin','dat','class','jar','pyc','ico']);
    if (knownBinary.has(ext)) return true;
    const sampleLength = Math.min(bytes.length, 4096);
    if (!sampleLength) return false;
    let suspicious = 0;
    for (let i = 0; i < sampleLength; i++) {
      const byte = bytes[i];
      if (byte === 0) return true;
      if (byte < 7 || (byte > 14 && byte < 32)) suspicious++;
    }
    return suspicious / sampleLength > 0.12;
  }

  function asBytes(record) {
    if (!record || !record.data) return new Uint8Array();
    if (record.data instanceof Uint8Array) return record.data;
    if (record.data instanceof ArrayBuffer) return new Uint8Array(record.data);
    return new Uint8Array(record.data);
  }

  function bytesToHex(bytes) {
    const lines = [];
    for (let i = 0; i < bytes.length; i += 16) {
      lines.push(Array.from(bytes.slice(i, i + 16), (byte) => byte.toString(16).padStart(2, '0')).join(' '));
    }
    return lines.join('\n');
  }

  function hexToBytes(text) {
    const compact = text.replace(/\s+/g, '');
    if (!/^[0-9a-f]*$/i.test(compact) || compact.length % 2 !== 0) {
      throw new Error('Hex view needs valid pairs of hexadecimal digits.');
    }
    const bytes = new Uint8Array(compact.length / 2);
    for (let i = 0; i < compact.length; i += 2) bytes[i / 2] = parseInt(compact.slice(i, i + 2), 16);
    return bytes;
  }

  function prettySize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function fileName(path) { return path.split('/').pop(); }
  function parentPath(path) { const parts = path.split('/'); parts.pop(); return parts.join('/'); }
  function fileExtension(path) { const name = fileName(path); const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''; }

  async function confirmReplace() {
    if (!state.files.size) return true;
    return window.confirm('Replace the current workspace? Any unsaved changes in this browser workspace will be removed.');
  }

  async function setProjectName(name) {
    state.projectName = name || 'Workspace';
    await setMeta('projectName', state.projectName);
    updateProjectLabels();
  }

  function updateProjectLabels() {
    ui.workspaceName.textContent = state.projectName;
    ui.workspaceName.title = state.projectName;
    ui.projectLabel.textContent = state.projectName.toUpperCase();
    ui.projectCount.textContent = String(state.files.size);
    ui.statusProject.textContent = state.projectName;
    ui.tabProjectState.textContent = state.files.size ? `${state.files.size.toLocaleString()} files` : 'Ready';
    $('exportZipBtn').disabled = state.files.size === 0;
    $('saveFolderBtn').disabled = !state.dirHandle || state.files.size === 0;
  }

  function renderAll() {
    updateProjectLabels();
    renderTree();
    renderTabs();
    updateStatus();
    ui.emptyTree.hidden = state.files.size > 0;
    if (state.files.size === 0) {
      ui.welcomeScreen.hidden = false;
      ui.editorHost.hidden = true;
      ui.breadcrumb.innerHTML = '<span class="breadcrumb-muted">Workspace</span><span class="breadcrumb-sep">/</span><span class="breadcrumb-current">Welcome</span>';
    }
  }

  function buildTreeRows() {
    const query = ui.treeSearch.value.trim().toLowerCase();
    if (query) {
      return [...state.files.values()]
        .filter((entry) => entry.path.toLowerCase().includes(query))
        .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
        .map((entry) => ({ type: 'file', path: entry.path, name: entry.path, depth: 0, size: entry.size, binary: entry.binary, filtered: true }));
    }

    const root = { name: '', path: '', children: new Map(), isDirectory: true };
    for (const entry of state.files.values()) {
      const parts = entry.path.split('/');
      let node = root;
      let current = '';
      for (let i = 0; i < parts.length; i++) {
        current = current ? `${current}/${parts[i]}` : parts[i];
        const isFile = i === parts.length - 1;
        if (!node.children.has(parts[i])) {
          node.children.set(parts[i], { name: parts[i], path: current, children: isFile ? null : new Map(), isDirectory: !isFile, entry: isFile ? entry : null });
        }
        node = node.children.get(parts[i]);
      }
    }

    const rows = [];
    const walk = (node, depth) => {
      const children = [...node.children.values()].sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
      for (const child of children) {
        if (child.isDirectory) {
          rows.push({ type: 'directory', path: child.path, name: child.name, depth });
          if (state.expanded.has(child.path)) walk(child, depth + 1);
        } else {
          rows.push({ type: 'file', path: child.path, name: child.name, depth, size: child.entry.size, binary: child.entry.binary });
        }
      }
    };
    walk(root, 0);
    return rows;
  }

  function renderTree() {
    state.treeRows = buildTreeRows();
    ui.treeContent.style.height = `${state.treeRows.length * ROW_HEIGHT}px`;
    renderTreeWindow();
    ui.emptyTree.hidden = state.files.size > 0;
  }

  function renderTreeWindow() {
    const rows = state.treeRows;
    if (!rows.length) {
      ui.treeContent.innerHTML = '';
      return;
    }
    const scrollTop = ui.treeScroll.scrollTop;
    const viewport = ui.treeScroll.clientHeight || 500;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 8);
    const end = Math.min(rows.length, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + 8);
    const fragment = document.createDocumentFragment();
    for (let index = start; index < end; index++) {
      const row = rows[index];
      const element = document.createElement('div');
      element.className = `tree-row${state.activePath === row.path && row.type === 'file' ? ' selected' : ''}`;
      element.dataset.path = row.path;
      element.dataset.type = row.type;
      element.style.top = `${index * ROW_HEIGHT}px`;
      const indent = document.createElement('span');
      indent.className = 'tree-indent';
      indent.style.width = `${row.depth * 13}px`;
      element.appendChild(indent);
      const glyph = document.createElement('span');
      if (row.type === 'directory') {
        glyph.className = 'tree-chevron';
        glyph.textContent = state.expanded.has(row.path) ? '▾' : '›';
      } else {
        glyph.className = `file-glyph ${iconClass(row.path)}`;
        glyph.textContent = fileGlyph(row.path, row.binary);
      }
      element.appendChild(glyph);
      const label = document.createElement('span');
      label.className = 'tree-label';
      label.textContent = row.name;
      label.title = row.path;
      element.appendChild(label);
      if (row.type === 'file' && row.size > 1024 * 1024) {
        const size = document.createElement('span');
        size.className = 'tree-size';
        size.textContent = prettySize(row.size);
        element.appendChild(size);
      }
      fragment.appendChild(element);
    }
    ui.treeContent.replaceChildren(fragment);
  }

  function iconClass(path) {
    const ext = fileExtension(path);
    if (['js','mjs','cjs','ts','tsx','jsx'].includes(ext)) return 'js';
    if (['css','scss','sass','less'].includes(ext)) return 'css';
    if (['html','htm','xml','svg'].includes(ext)) return 'html';
    if (['json','jsonc'].includes(ext)) return 'json';
    if (['md','mdx','txt'].includes(ext)) return 'md';
    return '';
  }

  function fileGlyph(path, binary) {
    if (binary) return '◈';
    const ext = fileExtension(path);
    const glyphs = { js: 'JS', mjs: 'JS', cjs: 'JS', ts: 'TS', tsx: 'TS', jsx: 'JS', py: 'Py', html: '5', htm: '5', css: '#', scss: '#', json: '{}', md: 'M', mdx: 'M', wasm: 'W', rs: 'Rs', go: 'Go', c: 'C', cpp: 'C+', h: 'H', java: 'J', sh: '$', yml: 'Y', yaml: 'Y', toml: 'T', xml: 'X', svg: '◇' };
    return glyphs[ext] || '·';
  }

  function renderTabs() {
    ui.tabs.replaceChildren();
    for (const path of state.openTabs) {
      const tab = document.createElement('div');
      tab.className = `file-tab${path === state.activePath ? ' active' : ''}`;
      tab.dataset.path = path;
      const icon = document.createElement('span');
      const fileInfo = state.files.get(path);
      icon.className = 'tab-file-icon';
      icon.textContent = fileGlyph(path, fileInfo && fileInfo.binary);
      tab.appendChild(icon);
      const copy = document.createElement('span');
      copy.className = 'tab-copy';
      const name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = fileName(path);
      const dir = document.createElement('span');
      dir.className = 'tab-dir';
      dir.textContent = parentPath(path) || state.projectName;
      copy.append(name, dir);
      tab.appendChild(copy);
      if (state.dirtyPaths.has(path)) {
        const dirty = document.createElement('span');
        dirty.className = 'dirty-dot';
        dirty.textContent = '●';
        tab.appendChild(dirty);
      }
      const close = document.createElement('button');
      close.className = 'tab-close';
      close.type = 'button';
      close.dataset.closePath = path;
      close.textContent = '×';
      close.title = 'Close tab';
      tab.appendChild(close);
      ui.tabs.appendChild(tab);
    }
  }

  function languageFor(path) {
    if (!window.CodeMirror) return { name: 'Plain Text', mode: 'text/plain' };
    const info = CodeMirror.findModeByFileName(path) || CodeMirror.findModeByExtension(fileExtension(path));
    return info ? { name: info.name, mode: info.mode } : { name: 'Plain Text', mode: 'text/plain' };
  }

  async function openFile(path) {
    if (!state.files.has(path)) return;
    if (state.activePath && state.editor) {
      const saved = await commitActive(true);
      if (!saved) {
        showToast('Fix the current hex buffer before switching files.', 'error');
        return;
      }
    }
    if (!state.openTabs.includes(path)) state.openTabs.push(path);
    state.activePath = path;
    await mountEditor(path);
    renderTree();
    renderTabs();
    updateBreadcrumb();
    updateStatus();
  }

  async function mountEditor(path) {
    const record = await getFileRecord(path);
    if (!record) {
      showToast('This file is missing from local storage.', 'error');
      return;
    }
    const bytes = asBytes(record);
    const binary = !!record.binary;
    const draft = state.drafts.get(path);
    let value;
    if (draft !== undefined) value = draft;
    else if (binary) value = bytesToHex(bytes);
    else value = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

    ui.welcomeScreen.hidden = true;
    ui.editorHost.hidden = false;
    ui.editorHost.innerHTML = '';
    ui.binaryNote.hidden = !binary;
    state.editorIsBinary = binary;
    const lang = binary ? { name: 'Hex', mode: 'text/plain' } : languageFor(path);

    if (window.CodeMirror) {
      state.editor = CodeMirror(ui.editorHost, {
        value,
        mode: lang.mode,
        theme: 'material-darker',
        lineNumbers: true,
        lineWrapping: false,
        tabSize: 2,
        indentWithTabs: false,
        matchBrackets: true,
        autoCloseBrackets: true,
        styleActiveLine: true,
        foldGutter: !binary,
        gutters: binary ? ['CodeMirror-linenumbers'] : ['CodeMirror-linenumbers', 'CodeMirror-foldgutter'],
        viewportMargin: 20,
        undoDepth: 500,
        extraKeys: {
          'Ctrl-S': () => saveActive(),
          'Cmd-S': () => saveActive(),
          'Ctrl-P': () => focusQuickOpen(),
          'Cmd-P': () => focusQuickOpen(),
          'Ctrl-`': () => togglePreview(),
          'Cmd-`': () => togglePreview(),
          'Ctrl-Alt-N': () => createNewFile(),
          'Cmd-Alt-N': () => createNewFile()
        }
      });
      if (!binary && lang.mode !== 'text/plain' && CodeMirror.autoLoadMode) {
        CodeMirror.modeURL = MODE_BASE;
        CodeMirror.autoLoadMode(state.editor, lang.mode);
      }
      state.editor.on('change', () => {
        state.drafts.set(path, state.editor.getValue());
        state.dirtyPaths.add(path);
        ui.statusSync.textContent = '● Unsaved changes';
        ui.statusSync.style.color = '#e7c27f';
        renderTabs();
        scheduleSave();
      });
      state.editor.on('cursorActivity', updateStatus);
      state.editor.refresh();
      state.editor.focus();
    } else {
      const textarea = document.createElement('textarea');
      textarea.className = 'fallback-editor';
      textarea.value = value;
      textarea.spellcheck = false;
      textarea.addEventListener('input', () => {
        state.drafts.set(path, textarea.value);
        state.dirtyPaths.add(path);
        scheduleSave();
        renderTabs();
      });
      ui.editorHost.appendChild(textarea);
      state.editor = {
        getValue: () => textarea.value,
        setValue: (v) => { textarea.value = v; },
        focus: () => textarea.focus(),
        getCursor: () => ({ line: 0, ch: 0 }),
        getWrapperElement: () => textarea
      };
      showToast('Editor syntax libraries did not load. Plain text mode is active.', 'error', 5000);
    }
    ui.statusLanguage.textContent = lang.name;
    ui.statusEncoding.textContent = binary ? 'HEX' : 'UTF-8';
    updateStatus();
  }

  function updateBreadcrumb() {
    if (!state.activePath) return;
    const pieces = state.activePath.split('/');
    const file = pieces.pop();
    ui.breadcrumb.replaceChildren();
    const root = document.createElement('span');
    root.className = 'breadcrumb-muted';
    root.textContent = state.projectName;
    ui.breadcrumb.appendChild(root);
    for (const part of pieces) {
      const sep = document.createElement('span');
      sep.className = 'breadcrumb-sep';
      sep.textContent = '/';
      const item = document.createElement('span');
      item.className = 'breadcrumb-muted';
      item.textContent = part;
      ui.breadcrumb.append(sep, item);
    }
    const sep = document.createElement('span');
    sep.className = 'breadcrumb-sep';
    sep.textContent = '/';
    const item = document.createElement('span');
    item.className = 'breadcrumb-current';
    item.textContent = file;
    ui.breadcrumb.append(sep, item);
  }

  function updateStatus() {
    if (!state.activePath || !state.editor) {
      ui.statusLanguage.textContent = 'Plain Text';
      ui.statusPosition.textContent = 'Ln 1, Col 1';
      return;
    }
    const cursor = state.editor.getCursor ? state.editor.getCursor() : { line: 0, ch: 0 };
    ui.statusPosition.textContent = `Ln ${cursor.line + 1}, Col ${cursor.ch + 1}`;
    const info = state.files.get(state.activePath);
    if (info) ui.statusIndent.textContent = 'Spaces: 2';
    ui.statusSync.textContent = state.dirtyPaths.has(state.activePath) ? '● Unsaved changes' : '● Saved locally';
    ui.statusSync.style.color = state.dirtyPaths.has(state.activePath) ? '#e7c27f' : '#a1c9bb';
  }

  function scheduleSave() {
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(() => commitActive(true), 850);
  }

  async function commitActive(silent = true) {
    if (!state.activePath || !state.editor || !state.dirtyPaths.has(state.activePath)) return true;
    const path = state.activePath;
    const text = state.editor.getValue();
    try {
      const bytes = state.editorIsBinary ? hexToBytes(text) : new TextEncoder().encode(text);
      await saveRecord(path, bytes, state.editorIsBinary);
      state.dirtyPaths.delete(path);
      state.drafts.delete(path);
      renderTabs();
      updateProjectLabels();
      updateStatus();
      if (!silent) showToast('Saved to this browser workspace.', 'success');
      return true;
    } catch (error) {
      if (!silent) showToast(error.message, 'error');
      ui.statusSync.textContent = '● Save needs attention';
      ui.statusSync.style.color = '#f08b91';
      return false;
    }
  }

  async function saveActive() {
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    await commitActive(false);
  }

  async function closeTab(path) {
    if (state.activePath === path) {
      if (state.saveTimer) window.clearTimeout(state.saveTimer);
      const saved = await commitActive(true);
      if (!saved) { showToast('Fix the current hex buffer before closing this tab.', 'error'); return; }
    }
    state.openTabs = state.openTabs.filter((item) => item !== path);
    if (state.activePath === path) {
      state.activePath = null;
      state.editor = null;
      state.editorIsBinary = false;
      ui.editorHost.innerHTML = '';
      ui.editorHost.hidden = true;
      ui.binaryNote.hidden = true;
      if (state.openTabs.length) await openFile(state.openTabs[state.openTabs.length - 1]);
      else {
        ui.welcomeScreen.hidden = false;
        ui.breadcrumb.innerHTML = '<span class="breadcrumb-muted">Workspace</span><span class="breadcrumb-sep">/</span><span class="breadcrumb-current">Welcome</span>';
      }
    }
    renderTabs();
  }

  function focusQuickOpen() {
    ui.treeSearch.focus();
    ui.treeSearch.select();
  }

  function createNewFile() {
    const path = normalizePath(prompt('New file path (folders are allowed):', 'src/new-file.js'));
    if (!path) return;
    if (state.files.has(path)) {
      showToast('A file already exists at that path.', 'error');
      return;
    }
    saveRecord(path, new TextEncoder().encode(''), false).then(async () => {
      expandPathFolders(path);
      renderAll();
      await openFile(path);
      showToast(`Created ${path}`, 'success');
    }).catch((error) => showToast(error.message, 'error'));
  }

  async function renameSelected() {
    if (!state.activePath) return showToast('Open a file first.', 'error');
    const oldPath = state.activePath;
    const newName = prompt('Rename file:', fileName(oldPath));
    if (!newName || newName === fileName(oldPath)) return;
    const nextPath = normalizePath(parentPath(oldPath) ? `${parentPath(oldPath)}/${newName}` : newName);
    if (!nextPath) return showToast('That file name is not valid.', 'error');
    await commitActive(true);
    try {
      await renamePath(oldPath, nextPath);
      renderAll();
      if (state.openTabs.includes(nextPath)) await openFile(nextPath);
      showToast('File renamed.', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  }

  async function deleteSelected() {
    if (!state.activePath) return showToast('Open a file first.', 'error');
    const path = state.activePath;
    if (!confirm(`Delete ${path} from this workspace?`)) return;
    await removePaths([path]);
    state.activePath = null;
    state.editor = null;
    ui.editorHost.innerHTML = '';
    ui.editorHost.hidden = true;
    ui.binaryNote.hidden = true;
    if (state.openTabs.length) await openFile(state.openTabs[state.openTabs.length - 1]);
    else ui.welcomeScreen.hidden = false;
    renderAll();
    showToast('File deleted from the workspace.', 'success');
  }

  async function importDirectory() {
    if (!('showDirectoryPicker' in window)) {
      ui.folderInput.click();
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (!(await confirmReplace())) return;
      await clearWorkspace();
      state.dirHandle = handle;
      await setMeta('directoryHandle', handle);
      await setProjectName(handle.name);
      await readDirectory(handle);
    } catch (error) {
      if (error && error.name !== 'AbortError') showToast(error.message || 'Could not open that folder.', 'error');
    }
  }

  async function readDirectory(rootHandle) {
    const button = $('openFolderBtn');
    setBusy(button, true, 'Importing…');
    let count = 0;
    let batch = [];
    try {
      async function walk(directory, prefix = '') {
        for await (const entry of directory.values()) {
          const path = normalizePath(prefix ? `${prefix}/${entry.name}` : entry.name);
          if (!path) continue;
          if (entry.kind === 'directory') {
            await walk(entry, path);
          } else if (entry.kind === 'file') {
            const file = await entry.getFile();
            const bytes = new Uint8Array(await file.arrayBuffer());
            batch.push({ path, data: bytes, binary: bytesAreBinary(bytes, path) });
            count++;
            if (batch.length >= 35) {
              await saveRecordsBatch(batch);
              batch = [];
              updateProgress(count, 'Importing folder');
            }
          }
        }
      }
      await walk(rootHandle);
      if (batch.length) await saveRecordsBatch(batch);
      expandTopLevelFolders();
      await setMeta('lastImportKind', 'folder');
      renderAll();
      updateStorageEstimate();
      showToast(`Imported ${count.toLocaleString()} files from ${rootHandle.name}.`, 'success', 5000);
      if (state.files.has('index.html')) await openFile('index.html');
      else if (state.files.size) await openFile([...state.files.keys()].sort()[0]);
    } catch (error) {
      showToast(`Folder import stopped: ${error.message}`, 'error', 6000);
      renderAll();
    } finally {
      setBusy(button, false);
    }
  }

  function updateProgress(count, verb) {
    ui.tabProjectState.textContent = `${verb} · ${count.toLocaleString()} files`;
    ui.projectCount.textContent = count.toLocaleString();
  }

  async function importFolderFallback(fileList) {
    if (!fileList || !fileList.length) return;
    if (!(await confirmReplace())) return;
    await clearWorkspace();
    const rootName = fileList[0].webkitRelativePath ? fileList[0].webkitRelativePath.split('/')[0] : 'Workspace';
    await setProjectName(rootName || 'Workspace');
    const button = $('openFolderBtn');
    setBusy(button, true, 'Importing…');
    const files = [...fileList];
    let count = 0;
    try {
      for (let i = 0; i < files.length; i += 30) {
        const batch = [];
        for (const file of files.slice(i, i + 30)) {
          const rel = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name;
          const path = normalizePath(rel);
          if (!path) continue;
          const bytes = new Uint8Array(await file.arrayBuffer());
          batch.push({ path, data: bytes, binary: bytesAreBinary(bytes, path) });
          count++;
        }
        await saveRecordsBatch(batch);
        updateProgress(count, 'Importing folder');
      }
      expandTopLevelFolders();
      renderAll();
      updateStorageEstimate();
      showToast(`Imported ${count.toLocaleString()} files.`, 'success', 5000);
      if (state.files.has('index.html')) await openFile('index.html');
      else if (state.files.size) await openFile([...state.files.keys()].sort()[0]);
    } catch (error) { showToast(`Folder import failed: ${error.message}`, 'error'); }
    finally { setBusy(button, false); }
  }

  async function importIndividualFiles(fileList) {
    if (!fileList || !fileList.length) return;
    if (!state.files.size && !(await confirmReplace())) return;
    const files = [...fileList];
    const batch = [];
    for (const file of files) {
      const path = normalizePath(file.webkitRelativePath || file.name);
      if (!path) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      batch.push({ path, data: bytes, binary: bytesAreBinary(bytes, path) });
    }
    await saveRecordsBatch(batch);
    expandTopLevelFolders();
    renderAll();
    updateStorageEstimate();
    showToast(`Added ${batch.length} file${batch.length === 1 ? '' : 's'}.`, 'success');
    if (batch.length) await openFile(batch[0].path);
  }

  async function importZip(file) {
    if (!file) return;
    if (!window.JSZip) {
      showToast('ZIP support did not load. Check your internet connection and refresh.', 'error', 5000);
      return;
    }
    if (!(await confirmReplace())) return;
    await clearWorkspace();
    const button = $('openZipBtn');
    setBusy(button, true, 'Unpacking…');
    try {
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter((entry) => !entry.dir && !entry.unsafeOriginalName?.split(/[\\/]/).includes('..'));
      const rootName = file.name.replace(/\.zip$/i, '') || 'Workspace';
      await setProjectName(rootName);
      let batch = [];
      let count = 0;
      for (const entry of entries) {
        const path = normalizePath(entry.name);
        if (!path) continue;
        const bytes = await entry.async('uint8array');
        batch.push({ path, data: bytes, binary: bytesAreBinary(bytes, path) });
        count++;
        if (batch.length >= 30) {
          await saveRecordsBatch(batch);
          batch = [];
          updateProgress(count, 'Unpacking ZIP');
        }
      }
      if (batch.length) await saveRecordsBatch(batch);
      expandTopLevelFolders();
      renderAll();
      updateStorageEstimate();
      showToast(`Imported ${count.toLocaleString()} files from ${file.name}.`, 'success', 5000);
      if (state.files.has('index.html')) await openFile('index.html');
      else if (state.files.size) await openFile([...state.files.keys()].sort()[0]);
    } catch (error) {
      showToast(`Could not unpack ZIP: ${error.message}`, 'error', 6000);
      renderAll();
    } finally { setBusy(button, false); }
  }

  async function verifyPermission(handle, readWrite = false) {
    if (!handle) return false;
    const options = readWrite ? { mode: 'readwrite' } : {};
    if (await handle.queryPermission(options) === 'granted') return true;
    return (await handle.requestPermission(options)) === 'granted';
  }

  async function saveBackToFolder() {
    if (!state.dirHandle) return showToast('This workspace was not opened from a live folder. Export ZIP instead.', 'error');
    if (!(await commitActive(true))) return showToast('Fix the current hex buffer before saving the folder.', 'error');
    if (!(await verifyPermission(state.dirHandle, true))) return showToast('Folder write permission was not granted.', 'error');
    const button = $('saveFolderBtn');
    setBusy(button, true, 'Writing…');
    let count = 0;
    try {
      const entries = [...state.files.keys()].sort();
      for (const path of entries) {
        const record = await getFileRecord(path);
        if (!record) continue;
        const parts = path.split('/');
        const name = parts.pop();
        let folder = state.dirHandle;
        for (const segment of parts) folder = await folder.getDirectoryHandle(segment, { create: true });
        const fileHandle = await folder.getFileHandle(name, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(asBytes(record));
        await writable.close();
        count++;
        if (count % 30 === 0) updateProgress(count, 'Saving folder');
      }
      showToast(`Wrote ${count.toLocaleString()} files to ${state.dirHandle.name}.`, 'success', 5000);
      ui.tabProjectState.textContent = 'Folder updated';
    } catch (error) { showToast(`Could not save folder: ${error.message}`, 'error', 6000); }
    finally { setBusy(button, false); updateProjectLabels(); }
  }

  async function exportZip() {
    if (!state.files.size) return;
    if (!window.JSZip) return showToast('ZIP support did not load. Check your internet connection.', 'error');
    if (!(await commitActive(true))) return showToast('Fix the current hex buffer before exporting.', 'error');
    const button = $('exportZipBtn');
    setBusy(button, true, 'Packing…');
    try {
      const zip = new JSZip();
      const paths = [...state.files.keys()].sort();
      for (const path of paths) {
        const record = await getFileRecord(path);
        if (record) zip.file(path, asBytes(record));
      }
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeDownloadName(state.projectName)}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      showToast(`Exported ${paths.length.toLocaleString()} files as ZIP.`, 'success', 5000);
    } catch (error) { showToast(`ZIP export failed: ${error.message}`, 'error'); }
    finally { setBusy(button, false); }
  }

  function safeDownloadName(name) { return (name || 'workspace').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-'); }

  async function ensureServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') {
      throw new Error('The project preview needs a secure hosted site. Deploy this app to GitHub Pages over HTTPS first.');
    }
    if (state.swRegistration) return state.swRegistration;
    const scriptUrl = new URL('./sw.js', location.href);
    const scopeUrl = new URL('./', location.href);
    state.swRegistration = await navigator.serviceWorker.register(scriptUrl.href, { scope: scopeUrl.pathname });
    await navigator.serviceWorker.ready;
    return state.swRegistration;
  }

  function previewUrl(entry) {
    const base = new URL('./', location.href);
    const safe = normalizePath(entry);
    if (!safe) throw new Error('Enter a valid project-relative HTML path.');
    const encoded = safe.split('/').map((part) => encodeURIComponent(part)).join('/');
    return new URL(`__preview__/${encoded}`, base).href;
  }

  async function runPreview() {
    const entry = normalizePath(ui.previewEntry.value || 'index.html');
    if (!entry) return showToast('Enter a valid HTML entry path.', 'error');
    if (!state.files.has(entry)) return showToast(`Could not find ${entry} in this workspace.`, 'error');
    if (!(await commitActive(true))) return showToast('Fix the current hex buffer before running the preview.', 'error');
    try {
      await ensureServiceWorker();
      state.previewOpen = true;
      ui.previewColumn.hidden = false;
      ui.previewPlaceholder.hidden = true;
      ui.previewFrame.hidden = false;
      const url = previewUrl(entry);
      ui.previewFrame.src = 'about:blank';
      window.setTimeout(() => { ui.previewFrame.src = `${url}?v=${Date.now()}`; }, 40);
      state.previewLoaded = true;
      showToast(`Running ${entry} in the sandboxed browser preview.`, 'success');
    } catch (error) {
      showToast(error.message, 'error', 5500);
    }
  }

  function togglePreview() {
    if (state.previewOpen && !ui.previewColumn.hidden) {
      closePreview();
    } else {
      ui.previewColumn.hidden = false;
      state.previewOpen = true;
      if (state.previewLoaded) runPreview();
      else showToast('Enter an HTML file in the preview bar, then press Run preview.');
    }
  }

  function closePreview() {
    ui.previewColumn.hidden = true;
    state.previewOpen = false;
  }

  function reloadPreview() { if (state.previewLoaded) runPreview(); else runPreview(); }

  async function updateStorageEstimate() {
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        state.storageEstimate = estimate;
        const used = estimate.usage ? prettySize(estimate.usage) : 'Local workspace storage';
        ui.storageLabel.textContent = `${used} stored locally`;
      } catch { /* Storage estimate is optional. */ }
    }
  }

  async function restoreWorkspace() {
    const [indexes, projectName, dirHandle] = await Promise.all([
      idbRequest(store('index').getAll()), getMeta('projectName'), getMeta('directoryHandle')
    ]);
    state.projectName = projectName || 'Workspace';
    state.files = new Map(indexes.map((entry) => [entry.path, entry]));
    state.dirHandle = dirHandle || null;
    expandTopLevelFolders();
    renderAll();
    updateStorageEstimate();
    if (state.files.size) showToast(`Restored ${state.files.size.toLocaleString()} files from this browser.`, 'success', 4000);
  }

  function setupEvents() {
    $('openFolderBtn').addEventListener('click', importDirectory);
    $('emptyOpenBtn').addEventListener('click', importDirectory);
    $('welcomeFolderBtn').addEventListener('click', importDirectory);
    $('openZipBtn').addEventListener('click', () => ui.zipInput.click());
    $('welcomeZipBtn').addEventListener('click', () => ui.zipInput.click());
    $('openFilesBtn').addEventListener('click', () => ui.filesInput.click());
    $('newFileBtn').addEventListener('click', createNewFile);
    $('newFileSideBtn').addEventListener('click', createNewFile);
    $('renameFileBtn').addEventListener('click', renameSelected);
    $('deleteFileBtn').addEventListener('click', deleteSelected);
    $('saveFolderBtn').addEventListener('click', saveBackToFolder);
    $('exportZipBtn').addEventListener('click', exportZip);
    $('runBtn').addEventListener('click', runPreview);
    $('reloadPreviewBtn').addEventListener('click', reloadPreview);
    $('closePreviewBtn').addEventListener('click', closePreview);
    $('refreshTreeBtn').addEventListener('click', renderTree);
    $('collapseTreeBtn').addEventListener('click', () => { state.expanded.clear(); renderTree(); });
    $('searchFocusBtn').addEventListener('click', focusQuickOpen);
    $('treeSearch').addEventListener('input', () => { ui.treeScroll.scrollTop = 0; renderTree(); });
    $('treeScroll').addEventListener('scroll', renderTreeWindow, { passive: true });
    ui.treeContent.addEventListener('click', async (event) => {
      const row = event.target.closest('.tree-row');
      if (!row) return;
      const path = row.dataset.path;
      if (row.dataset.type === 'directory') {
        if (state.expanded.has(path)) state.expanded.delete(path); else state.expanded.add(path);
        renderTree();
      } else {
        await openFile(path);
      }
    });
    ui.tabs.addEventListener('click', async (event) => {
      const close = event.target.closest('[data-close-path]');
      if (close) { await closeTab(close.dataset.closePath); return; }
      const tab = event.target.closest('.file-tab');
      if (tab && tab.dataset.path) await openFile(tab.dataset.path);
    });
    $('folderInput').addEventListener('change', (event) => { const files = [...event.target.files]; event.target.value = ''; importFolderFallback(files); });
    $('zipInput').addEventListener('change', (event) => { const file = event.target.files && event.target.files[0]; event.target.value = ''; importZip(file); });
    $('filesInput').addEventListener('change', (event) => { const files = [...event.target.files]; event.target.value = ''; importIndividualFiles(files); });
    $('closeTabsBtn').addEventListener('click', async () => {
      if (state.activePath && !(await commitActive(true))) { showToast('Fix the current hex buffer before closing tabs.', 'error'); return; }
      state.openTabs = [];
      state.activePath = null;
      state.editor = null;
      ui.editorHost.innerHTML = '';
      ui.editorHost.hidden = true;
      ui.binaryNote.hidden = true;
      ui.welcomeScreen.hidden = false;
      ui.breadcrumb.innerHTML = '<span class="breadcrumb-muted">Workspace</span><span class="breadcrumb-sep">/</span><span class="breadcrumb-current">Welcome</span>';
      renderTabs();
    });
    $('helpBtn').addEventListener('click', () => { ui.modalBackdrop.hidden = false; });
    $('closeHelpBtn').addEventListener('click', () => { ui.modalBackdrop.hidden = true; });
    ui.modalBackdrop.addEventListener('click', (event) => { if (event.target === ui.modalBackdrop) ui.modalBackdrop.hidden = true; });
    $('settingsBtn').addEventListener('click', () => showToast('Settings are intentionally minimal in this first build.'));
    ui.previewEntry.addEventListener('keydown', (event) => { if (event.key === 'Enter') runPreview(); });
    document.addEventListener('keydown', (event) => {
      const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
      const mod = isMac ? event.metaKey : event.ctrlKey;
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveActive(); }
      if (mod && event.key.toLowerCase() === 'p') { event.preventDefault(); focusQuickOpen(); }
      if (mod && event.key === '`') { event.preventDefault(); togglePreview(); }
      if (event.key === 'Escape' && !ui.modalBackdrop.hidden) ui.modalBackdrop.hidden = true;
    });
    window.addEventListener('beforeunload', (event) => {
      if (state.activePath && state.dirtyPaths.has(state.activePath)) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
    document.addEventListener('dragover', (event) => { event.preventDefault(); });
    document.addEventListener('drop', async (event) => {
      if (!event.dataTransfer || !event.dataTransfer.files.length) return;
      event.preventDefault();
      const files = [...event.dataTransfer.files];
      if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) await importZip(files[0]);
      else await importIndividualFiles(files);
    });
  }

  async function init() {
    setupEvents();
    try {
      state.db = await openDatabase();
      if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch { /* Optional browser storage protection. */ } }
      await restoreWorkspace();
      try { await ensureServiceWorker(); } catch { /* Preview will explain if hosting is unsupported. */ }
      if (!window.CodeMirror) showToast('CodeMirror could not load. Check your connection; plain text mode is available.', 'error', 5200);
      if (!window.JSZip) showToast('ZIP library could not load. Check your connection.', 'error', 5200);
    } catch (error) {
      showToast(`Workspace storage could not start: ${error.message}`, 'error', 7000);
      ui.storageLabel.textContent = 'Browser storage unavailable';
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
