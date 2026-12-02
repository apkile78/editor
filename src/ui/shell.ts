export function mountShell(root: HTMLElement): void {
  root.innerHTML = `
    <div class="app-frame">
      <header class="topbar">
        <div class="brand-lockup"><div class="brand-mark">e</div><span>editor</span><span class="build-tag">0.26</span></div>
        <div class="topbar-divider"></div>
        <button class="project-switcher" id="project-switcher" title="Open recent projects"><span class="project-dot"></span><span id="project-name">No project open</span><span class="chevron">⌄</span></button>
        <nav class="workspace-switcher" aria-label="Workspaces">
          <button class="workspace-button active" data-workspace="code"><span class="nav-glyph">{ }</span>Code</button>
          <button class="workspace-button" data-workspace="visual"><span class="nav-glyph">◫</span>Visual</button>\n          <button class="workspace-button" data-workspace="nodes"><span class="nav-glyph">⌘</span>Nodes</button>
          <button class="workspace-button" data-workspace="game"><span class="nav-glyph">⌁</span>Game</button>
          <button class="workspace-button" data-workspace="model3d"><span class="nav-glyph">◇</span>3D</button>
        </nav>
        <div class="topbar-spacer"></div>
        <div class="top-actions">
          <button class="icon-button" data-action="new-project" title="New project">＋</button>
          <button class="top-action" data-action="open-folder">Open folder</button>
          <button class="top-action" data-action="import-files">Import files</button>
          <button class="top-action" data-action="command-palette" title="Search commands (Ctrl/⌘+Shift+P)">Commands</button>
          <button class="top-action" data-action="extensions" title="Manage local extension packages">Extensions</button>
          <button class="top-action" data-action="workspace-layouts" title="Save and restore workspace layouts">Workspace</button>
          <button class="top-action" data-action="project-setup" title="Configure project type, languages, frameworks, runtimes, and commands">Project Setup</button>
          <button class="top-action" data-action="search-project" title="Search project files">Search</button>
          <button class="icon-button" data-action="undo-file-operation" title="Undo last file or folder operation (Ctrl/⌘+Alt+Shift+U)" aria-label="Undo file operation" disabled>↶</button>
          <button class="icon-button" data-action="redo-file-operation" title="Redo file or folder operation (Ctrl/⌘+Alt+Shift+R)" aria-label="Redo file operation" disabled>↷</button>
          <button class="top-action" data-action="undo-saved-edit" title="Undo last saved text edit (Ctrl/⌘+Alt+Z)" disabled>Undo Edit</button>
          <button class="top-action" data-action="redo-saved-edit" title="Redo saved text edit (Ctrl/⌘+Alt+Shift+Z)" disabled>Redo Edit</button>
          <button class="top-action" data-action="file-history" title="Open the active file history">History</button>
          <button class="top-action" data-action="import-zip">Import ZIP</button>
          <button class="top-action" data-action="save-folder">Save folder</button>
          <button class="top-action primary" data-action="export-zip">Export ZIP</button>
          <button class="icon-button" data-action="settings" title="Settings">⚙</button>
        </div>
      </header>

      <div class="app-body">
        <aside class="activity-rail" aria-label="Activity bar">
          <button class="activity-button selected" title="Explorer" data-workspace="code">▤</button>
          <button class="activity-button" title="Assets" aria-label="Open Asset Studio" data-workspace="assets">◈</button>
          <button class="activity-button" title="Game Studio" aria-label="Open Game Studio" data-workspace="game">⌁</button>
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
          <div class="work-content" id="work-content">
            <section class="code-surface" id="code-surface"><div class="welcome-empty" id="editor-empty"><div class="welcome-symbol">{ }</div><h1>Start building.</h1><p>Open a project or create a new one. Your work stays on this device unless you explicitly export or connect a remote service.</p><button class="primary-button" data-action="new-project">Create project</button></div><div class="code-pane-layout" id="code-pane-layout"><div class="code-pane" id="code-primary-pane"><div class="code-editor-host" id="code-editor-host"></div></div><div class="code-pane code-pane-split hidden" id="code-split-pane"><div class="code-pane-heading">SPLIT VIEW · SAME FILE</div><div class="code-editor-host" id="code-editor-split-host"></div></div></div><div class="binary-view" id="binary-view"></div></section>
            <section class="game-surface hidden" id="game-surface"></section>\n            <section class="node-graph-surface hidden" id="node-graph-surface"><div id="node-graph-host" class="node-graph-host"><div class="scene-fallback">Open a project to build a visual graph.</div></div></section>
            <section class="scene-surface hidden" id="scene-surface"><div class="scene-viewport" id="scene-viewport"></div><div class="scene-empty hidden" id="scene-empty">Create a project to start a 3D scene.</div><div class="animation-timeline" id="animation-timeline"><div class="animation-toolbar"><strong>ANIMATION TIMELINE</strong><button class="tool-button" data-animation-action="start">|◀</button><button class="tool-button" data-animation-action="toggle">▶ Play</button><button class="tool-button" data-animation-action="end">▶|</button><button class="tool-button primary" data-animation-action="keyframe">◆ Add Keyframes</button><label>FPS <input id="animation-fps" type="number" min="1" max="240" value="24"></label><label>End <input id="animation-duration" type="number" min="1" max="100000" value="120"></label><label>Interp <select id="animation-interpolation"><option value="smooth">Smooth</option><option value="linear">Linear</option><option value="step">Step</option></select></label><span class="animation-readout" id="animation-readout">Frame 0 / 120</span></div><input id="animation-scrubber" class="animation-scrubber" type="range" min="0" max="120" value="0" aria-label="Animation current frame"><div class="animation-track-summary" id="animation-track-summary">Select an object and add keyframes to animate its transforms.</div></div></section>
            <section class="asset-surface hidden" id="asset-surface"><div class="asset-library-toolbar"><div class="asset-library-title"><strong>ASSET LIBRARY</strong><span id="asset-count">0 assets</span></div><input id="asset-search" class="asset-search" type="search" placeholder="Search assets by name or path" aria-label="Search assets"><select id="asset-filter" class="asset-filter" aria-label="Filter asset category"><option value="all">All types</option><option value="image">Images</option><option value="audio">Audio</option><option value="video">Video</option><option value="model">3D Models</option><option value="shader">Shaders</option><option value="font">Fonts</option><option value="script">Scripts</option><option value="document">Documents</option><option value="other">Other</option></select><select id="asset-collection-filter" class="asset-filter" aria-label="Filter asset collection"><option value="all">All assets</option><option value="favorites">★ Favorites</option></select><button class="tool-button" data-asset-library-action="create-collection">＋ Collection</button><button class="tool-button" data-action="import-files">＋ Import</button><button class="tool-button" data-action="refresh-assets">↻ Refresh</button></div><div class="asset-browser-body"><div class="asset-grid-wrap"><div class="asset-grid" id="asset-grid"></div></div><aside class="asset-detail" id="asset-detail"><div class="asset-detail-empty"><div class="asset-empty-icon">◈</div><strong>Asset preview</strong><span>Select an asset to preview it and inspect its details.</span></div></aside></div></section>
            <section class="preview-surface hidden" id="preview-surface"><div class="preview-panel-toolbar"><span class="preview-heading">LIVE PREVIEW</span><select id="preview-entry" class="preview-entry-select" aria-label="Preview HTML entry"></select><div class="preview-device-tools"><button class="tool-button selected" data-preview-device="desktop">Desktop</button><button class="tool-button" data-preview-device="tablet">Tablet</button><button class="tool-button" data-preview-device="mobile">Mobile</button></div><button class="tool-button" data-action="refresh-preview" title="Reload preview">↻</button><button class="tool-button" data-action="stop-preview" title="Stop project preview">Stop</button><button class="tool-button" data-action="close-preview" title="Close preview">×</button></div><div class="preview-frame-wrap" id="preview-frame-wrap" data-preview-device="desktop"><div class="preview-frame-host" id="preview-frame-host"></div></div><div class="preview-capabilities" id="preview-capabilities">Checking browser capabilities…</div></section>
            <section class="coming-soon hidden" id="coming-soon"><div id="visual-studio-host" class="visual-studio-host"><div class="scene-fallback">Open a project to start designing an interface.</div></div></section>
          </div>
          <div class="panel-splitter horizontal" data-resize="bottom" role="separator" aria-label="Resize bottom panel" tabindex="0"></div>
          <div class="bottom-panel" id="bottom-panel">
            <div class="bottom-panel-tabs"><button class="bottom-tab active" data-bottom="output">OUTPUT</button><button class="bottom-tab" data-bottom="problems">PROBLEMS</button><button class="bottom-tab" data-bottom="console">CONSOLE</button><div class="bottom-spacer"></div><button class="small-quiet" data-action="clear-runtime-console">Clear console</button><button class="small-quiet" data-action="toggle-bottom">Hide panel</button></div>
            <div class="bottom-content" id="bottom-content"><div class="output-line"><span class="output-mark">●</span> Editor foundation initialized. Project files are stored locally in this browser.</div></div>
          </div>
        </main>
        <div class="panel-splitter vertical" data-resize="inspector" role="separator" aria-label="Resize inspector" tabindex="0"></div>

        <aside class="inspector" id="inspector">
          <div class="inspector-heading">INSPECTOR</div>
          <div id="inspector-content" class="inspector-content"><div class="inspector-empty"><div class="inspector-cube">◇</div><strong>Nothing selected</strong><span>Select an object in the 3D workspace to inspect its properties.</span></div></div>
        </aside>
      </div>

      <footer class="statusbar"><div class="status-left"><span class="status-pill"><i></i> LOCAL</span><span id="status-project">No project</span><span class="status-divider"></span><span id="status-message">Ready</span></div><div class="status-right"><span>Foundation 0.26.0</span><span class="status-divider"></span><span id="editor-cursor-status">Ln 1, Col 1</span><span class="status-divider"></span><span>Browser-native</span></div></footer>
    </div>
    <input id="zip-input" type="file" accept=".zip,application/zip" hidden />
    <input id="extension-package-input" type="file" accept=".zip,application/zip" hidden />
    <input id="files-input" type="file" multiple hidden />
    <div id="modal-root"></div>
    <div id="toast-root" class="toast-root" aria-live="polite"></div>
  `;
}
