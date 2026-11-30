export function mountShell(root: HTMLElement): void {
  root.innerHTML = `
    <div class="app-frame">
      <header class="topbar">
        <div class="brand-lockup"><div class="brand-mark">e</div><span>editor</span><span class="build-tag">0.5</span></div>
        <div class="topbar-divider"></div>
        <button class="project-switcher" id="project-switcher" title="Open recent projects"><span class="project-dot"></span><span id="project-name">No project open</span><span class="chevron">⌄</span></button>
        <nav class="workspace-switcher" aria-label="Workspaces">
          <button class="workspace-button active" data-workspace="code"><span class="nav-glyph">{ }</span>Code</button>
          <button class="workspace-button" data-workspace="visual"><span class="nav-glyph">◫</span>Visual</button>
          <button class="workspace-button" data-workspace="game"><span class="nav-glyph">⌁</span>Game</button>
          <button class="workspace-button" data-workspace="model3d"><span class="nav-glyph">◇</span>3D</button>
        </nav>
        <div class="topbar-spacer"></div>
        <div class="top-actions">
          <button class="icon-button" data-action="new-project" title="New project">＋</button>
          <button class="top-action" data-action="open-folder">Open folder</button>
          <button class="top-action" data-action="import-files">Import files</button>
          <button class="top-action" data-action="search-project" title="Search project files">Search</button>
          <button class="top-action" data-action="undo-saved-edit" title="Undo last saved text edit (Ctrl/⌘+Alt+Z)" disabled>Undo</button>
          <button class="top-action" data-action="redo-saved-edit" title="Redo saved text edit (Ctrl/⌘+Alt+Shift+Z)" disabled>Redo</button>
          <button class="top-action" data-action="file-history" title="Open the active file history">History</button>
          <button class="top-action" data-action="import-zip">Import ZIP</button>
          <button class="top-action" data-action="save-folder">Save folder</button>
          <button class="top-action primary" data-action="export-zip">Export ZIP</button>
          <button class="icon-button" data-action="settings" title="Settings">⚙</button>
        </div>
      </header>

      <div class="app-body">
        <aside class="activity-rail" aria-label="Activity bar">
          <button class="activity-button selected" title="Explorer">▤</button>
          <button class="activity-button" title="Assets" data-action="assets-info">◈</button>
          <div class="activity-spacer"></div>
          <button class="activity-button" title="About local storage" data-action="storage-info">◉</button>
        </aside>

        <aside class="sidebar" id="sidebar">
          <div class="sidebar-heading"><span>EXPLORER</span><div class="sidebar-tools"><button data-action="new-file" title="New file">＋</button><button data-action="new-folder" title="New folder">▱</button><button data-action="refresh-tree" title="Refresh">↻</button></div></div>
          <div class="project-tree-title" id="tree-project-name">NO PROJECT</div>
          <div class="project-tree" id="project-tree"><div class="empty-tree">Open or create a project to get started.</div></div>
          <div class="sidebar-bottom"><span class="tiny-status-dot"></span><span>Local-first workspace</span></div>
        </aside>
        <div class="panel-splitter vertical" data-resize="sidebar" role="separator" aria-label="Resize explorer" tabindex="0"></div>

        <main class="work-area">
          <div class="editor-tabs" id="editor-tabs"><div class="empty-tab-label">Welcome</div></div>
          <div class="workspace-toolbar" id="workspace-toolbar">
            <div class="toolbar-left"><span class="breadcrumb-muted" id="active-breadcrumb">No file selected</span></div>
            <div class="toolbar-right" id="workspace-tools"></div>
          </div>
          <div class="work-content">
            <section class="code-surface" id="code-surface"><div class="welcome-empty" id="editor-empty"><div class="welcome-symbol">{ }</div><h1>Start building.</h1><p>Open a project or create a new one. Your work stays on this device unless you explicitly export or connect a remote service.</p><button class="primary-button" data-action="new-project">Create project</button></div><div class="code-editor-host" id="code-editor-host"></div><div class="binary-view" id="binary-view"></div></section>
            <section class="scene-surface hidden" id="scene-surface"><div class="scene-viewport" id="scene-viewport"></div><div class="scene-empty hidden" id="scene-empty">Create a project to start a 3D scene.</div></section>
            <section class="coming-soon hidden" id="coming-soon"><div class="coming-card"><div class="coming-icon" id="coming-icon">◫</div><div class="eyebrow">EDITOR WORKSPACE</div><h1 id="coming-title">Visual Studio</h1><p id="coming-description">A shared visual design workspace is part of the roadmap. It will use the same project, files, assets, and history as the other workspaces.</p><span class="coming-status">Planned workspace · foundation phase</span></div></section>
          </div>
          <div class="panel-splitter horizontal" data-resize="bottom" role="separator" aria-label="Resize bottom panel" tabindex="0"></div>
          <div class="bottom-panel" id="bottom-panel">
            <div class="bottom-panel-tabs"><button class="bottom-tab active" data-bottom="output">OUTPUT</button><button class="bottom-tab" data-bottom="problems">PROBLEMS</button><button class="bottom-tab" data-bottom="console">CONSOLE</button><div class="bottom-spacer"></div><button class="small-quiet" data-action="toggle-bottom">Hide panel</button></div>
            <div class="bottom-content" id="bottom-content"><div class="output-line"><span class="output-mark">●</span> Editor foundation initialized. Project files are stored locally in this browser.</div></div>
          </div>
        </main>
        <div class="panel-splitter vertical" data-resize="inspector" role="separator" aria-label="Resize inspector" tabindex="0"></div>

        <aside class="inspector" id="inspector">
          <div class="inspector-heading">INSPECTOR</div>
          <div id="inspector-content" class="inspector-content"><div class="inspector-empty"><div class="inspector-cube">◇</div><strong>Nothing selected</strong><span>Select an object in the 3D workspace to inspect its properties.</span></div></div>
        </aside>
      </div>

      <footer class="statusbar"><div class="status-left"><span class="status-pill"><i></i> LOCAL</span><span id="status-project">No project</span><span class="status-divider"></span><span id="status-message">Ready</span></div><div class="status-right"><span>Foundation 0.5.0</span><span class="status-divider"></span><span>Browser-native</span></div></footer>
    </div>
    <input id="zip-input" type="file" accept=".zip,application/zip" hidden />
    <input id="files-input" type="file" multiple hidden />
    <div id="modal-root"></div>
    <div id="toast-root" class="toast-root" aria-live="polite"></div>
  `;
}
