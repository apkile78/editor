# Editor

## Extension Ecosystem (0.26.0)

Editor can install local extension ZIP packages from the Extensions panel. A package contains `editor-extension.json` and one JavaScript entry file. Installed packages are stored in this browser's IndexedDB and run in sandboxed, opaque-origin iframes with a restrictive Content Security Policy.

The initial package API supports registering commands in the command palette and optional outgoing HTTPS/WSS requests. Every requested permission starts unchecked and requires an explicit user grant. Packages do not receive Editor project files, Editor storage, parent-page DOM access, UI panel injection, or runtime execution. Package scripts run as classic scripts (no ESM imports, npm dependencies, or secondary package files).

Example `editor-extension.json`:

```json
{
  "format": "editor-extension",
  "manifestVersion": 1,
  "id": "example.hello",
  "name": "Hello Extension",
  "version": "1.0.0",
  "description": "Adds a sample command.",
  "entry": "main.js",
  "permissions": ["commands"]
}
```

Example `main.js`:

```js
globalThis.EditorExtensionPackage = {
  activate(api) {
    api.registerCommand(
      { id: "hello", title: "Say hello", description: "A sample extension command" },
      () => api.log("Hello from the extension.")
    );
  },
  deactivate() {
    // Release extension-owned resources here.
  }
};
```

Create a ZIP containing those two files at the archive root, then choose **Extensions → Install ZIP package**. Review the package and select only the capabilities it needs. Extensions are local packages, not a signed marketplace: review source code before installation. The current sandbox is a browser isolation boundary, not a formal security audit or a guarantee against browser vulnerabilities.


## Universal Project Interoperability (0.25.0)

Project ZIP backups now use a versioned `.editor/project-manifest.json` inventory with SHA-256 file hashes, project metadata, and declared capability/extension requirements. Import verifies the inventory and file hashes before creating a new local project; it never merges into or overwrites an existing project. Legacy ZIPs without a manifest remain importable through a clearly identified compatibility path.

ZIP extraction rejects traversal paths, duplicate and case-colliding names, file/directory path conflicts, excessive entry counts, oversized files and archives, and extreme compression ratios. The format includes an explicit adjacent-version migration registry. The manifest is portable metadata, not a replacement for the project's ordinary files.


## Advanced Asset & Resource Management (0.24.0)

Asset Studio now has a project-local asset library layered over the shared project files. Add searchable tags, descriptions, and favorites; create named collections; and inspect conservative project-local dependency references between assets and documents. Library metadata is stored in `.editor/asset-library.json`, versioned and validated, and remains portable with the project. Asset references are discovered from supported JSON documents and common source/markup reference patterns; this is a helpful index, not a complete compiler-grade dependency graph. Original asset files are not rewritten by metadata edits.


## Visual Programming & Node Graphs (0.23.0)

Node Studio introduces a reusable, versioned graph document and typed node registry for visual data-flow workflows. The starter graph includes numeric constants, Add, Multiply, Clamp, and Output nodes; nodes can be moved, connected through typed ports, edited, deleted, and evaluated in dependency order. Graphs are saved in the project at `graphs/main.graph.json` and can be imported/exported as JSON.

Graph validation checks node and link identity, port compatibility, single-input connections, and cycles before evaluation. The evaluator uses an explicit node-definition registry—no dynamic code evaluation or arbitrary script execution. This is a general-purpose foundation intended to be extended by materials, game logic, animation, and procedural tools; domain-specific nodes and execution-flow graphs are not included yet.

## Visual Design & UI Construction (0.22.0)

Visual Studio adds a project-persisted interface design canvas. Create and arrange text, buttons, shapes, cards, containers, and image placeholders; select and drag layers; resize objects directly on the canvas; edit geometry, fill/text colors, typography, and corner radius in the inspector; and switch between desktop, laptop, tablet, and mobile artboards. Save selected elements as reusable project-local components, define color tokens, and export a standalone HTML/CSS pair into `design-export/`.

Design documents use a versioned JSON format stored at `design/design.json` in the same local project as code and assets. The initial release is a free-positioned layout editor: nested auto-layout, constraints, component synchronization, real image binding, vector path editing, and collaborative design are not included.

## Advanced Game Runtime (0.21.0)

Game Studio now supports non-blocking trigger volumes. Enable **Trigger volume** on any object, then attach a project JavaScript script to either participant. The runtime detects overlaps involving dynamic bodies and emits enter/exit events without blocking movement. This enables pickups, checkpoints, hazard zones, interaction areas, and other event-driven gameplay without adding collision response to the trigger itself.

Scripts may define `onCollisionEnter(game, entity, other)` and `onCollisionExit(game, entity, other)`. Alternatively, register global listeners with `game.on('collisionEnter', callback)` and `game.on('collisionExit', callback)`; callbacks receive `{ entity, other }`. `game.overlaps(firstId, secondId)` performs an immediate overlap query. Existing scenes remain compatible because trigger fields are optional and default to disabled.


## Skeletal Rigging (0.20.0)

3D Studio now supports a starter three-bone skeletal rig for selected meshes, normalized vertex skin weights, a visible skeleton helper, bone selection and local rotation editing, and bone-pose keyframes that play through the animation timeline. Rig definitions and weights are saved in scene data and validated before they are bound. This is an initial vertical-chain rigging foundation; automatic weight painting, arbitrary bone creation/reparenting, IK, constraints, and advanced deformation workflows are not included.

## Animation and Rigging (0.19.0)

3D Studio now includes a project-persisted transform animation timeline. Create position, rotation, and scale keyframes for selected objects, scrub and play clips, set frame rate and duration, and use step, linear, or smooth interpolation (smooth is the default for newly authored keys). Animation data is optional in the scene document, so scenes from earlier releases remain loadable. This release establishes object-transform animation; skeletal character rigs, bone constraints, and skinning are not included yet.

## Materials and Node Editor (0.18.0)

3D Studio now supports a compact PBR material graph with Base Color, Roughness, and Metalness inputs connected to a Material Output node. Material edits update the Three.js standard material and are persisted as optional scene-object graph data. Legacy scenes without material graphs continue to load. The current node graph is a fixed, validated PBR-to-output workflow; arbitrary node creation, shader compilation, texture nodes, and graph rearrangement are not included yet.

## Mesh Modeling (0.17.0)

3D Studio now supports editable polygon-mesh cubes with persisted vertex/face topology, topology validation, direct vertex-coordinate editing, and a first face-extrusion operation. Existing primitive scene objects remain readable; mesh topology is stored as optional scene-object data. This is an initial modeling foundation, not a complete vertex/edge/face selection or professional mesh-editing suite.

## Advanced 3D Viewport (0.16.0)

The 3D Studio viewport now includes camera view presets (perspective and axis-aligned views), focus-selected and frame-all navigation, grid/axes visibility, wireframe display, and reset view controls. The existing Three.js scene format and local project persistence remain in use.


## Universal Workspace and Extensions (0.15.0)

Editor now includes locally saved workspace layout profiles, a searchable command palette (`Ctrl/⌘+Shift+P`), and typed extension registration and lifecycle contracts. Extension manifests declare project read/write, UI panel, command, network, and runtime execution capabilities; activation requires explicit permission grants. This release does **not** install or execute arbitrary external extension packages. Package isolation, reviewed installation, and user-facing per-extension permission management remain future work.

> **Product direction:** Editor is intended to become a universal, browser-native environment for software and creative development. Read the full [Product Vision](VISION.md) for its goals, principles, architecture direction, and long-term roadmap.

**Editor** is a local-first, browser-native development and creation environment. This repository is the clean rebuild, with the universal execution foundation (0.14.0), workspace and extension contracts (0.15.0), advanced 3D viewport navigation (0.16.0), editable mesh foundations (0.17.0), PBR material graphs (0.18.0), and transform animation foundations (0.19.0). The browser-first, local-first model remains central. The earlier Orbit prototype is a feature reference only; its implementation is not carried forward.

## Universal Execution Environment 0.14.0

Editor now has a shared runtime adapter registry for browser, WebAssembly, local, and remote targets. Project Setup reports which runtime foundations are available in the current browser and which executor connections are absent. Browser Preview and the built-in 2D Playtest are dispatched as explicit browser actions. Browser capability detection reports WebAssembly, WebGL2, WebGPU, secure-context, worker, OffscreenCanvas, File System Access, OPFS, Web Audio, and WebCodecs support without requesting permissions.

The WebAssembly adapter currently compiles supplied module bytes and reports their imports and exports; it deliberately does not instantiate guest code or invoke exported functions. Local and remote targets remain adapter interfaces only—no shell, local companion, remote service, or backend is included. Project commands remain metadata until a matching adapter is connected. This preserves the security boundary of the static GitHub Pages app.

## Universal Project System 0.13.0

Editor now treats the project as the primary unit and built-in creative tools as optional workspaces. New project profiles include Custom/Anything, Web, Game, Node.js, Python, Library/Package, API/Backend, Native (Rust starter), Engine/Simulation, and Data/Research. These are starting profiles, not file-type or engine restrictions: projects remain ordinary file trees and can contain mixed languages, frameworks, data, and assets.

Each project can store a portable `.editor/project.json` manifest describing its kind, description, primary language, detected/declared languages, frameworks/tools, execution target, entry file, default workspace, and build/run/test command metadata. Existing projects without a manifest are classified from their files and can be given a persistent profile through **Project Setup**. Profile metadata is stored inside the project and travels with ZIP exports and connected-folder saves.

Starter profiles now include browser web projects, the optional Editor 2D Game Studio project, Node.js, Python, libraries, API/backend, Rust/Cargo native, engine/simulation, data/research, and an empty custom project. Users can change project type, languages, frameworks, runtime target, entry point, and commands later without converting or locking the file tree.

**Execution boundary:** this release adds execution-target and command metadata, not arbitrary command execution. Browser Preview and the built-in 2D Playtest are supported in-page actions. Node.js, Python, Rust, C/C++, desktop/mobile builds, backend servers, and custom engines need a compatible local executor or remote build service; Editor's GitHub Pages browser app does not pretend to provide those toolchains. For local/remote commands, the current UI copies the configured command for use in the matching environment. No shell command is executed by the page.

## What this architecture is intended to support

Editor is intended to manage arbitrary source projects, not force projects into its built-in game format. The project manifest is descriptive and extensible; workspaces (Code, Assets, Game, 3D, and the planned Visual workspace) are tools that can operate on the same files. A project can use a third-party engine, custom runtime, framework, or hand-written renderer without adopting Editor's game scene format. Actual support for building/running each language still depends on adding the matching browser, WebAssembly, local, or remote executor.

## What is in this foundation build

This source release is **0.14.0**. The features below are implemented in source; see the validation notes for what has and has not been built/tested in this environment.

- TypeScript application architecture built with Vite.
- CodeMirror 6 source editor with common language modes, curated autocomplete, parser-based diagnostics, JSON formatting, Go to Line, and same-file split view.
- Game Studio 2D scene editor with a canvas stage, rectangle/ellipse/text/sprite/tilemap objects, selectable hierarchy, visibility/lock toggles, editable object and collision properties, drag-to-move, tile painting, sprite-sheet playback, a basic keyframe timeline, and a sandboxed playtest runtime with platform physics and attached JavaScript hooks. Scene data is saved locally as `scenes/game.scene.json`.
- Three.js 3D Workshop viewport with orbit navigation, cube/sphere/plane creation, transform gizmos, and editable position/rotation/scale fields.
- Asset Studio with a searchable, category-filtered shared library; image, audio, video, font, PDF-link, text, shader, and common 3D model previews; per-asset open, download, reveal, copy-path, rename, and delete actions.
- Shared project/file model used by Code Studio, Asset Studio, Game Studio, Visual Studio, and 3D Workshop.
- Runtime adapter manager with explicit browser, WebAssembly, local, and remote target contracts plus live browser capability reporting.
- Universal Project System with custom/web/game/Node/Python/library/API/native/engine/data profiles, a portable `.editor/project.json` manifest, language and framework metadata, runtime targets, entry points, default workspaces, and configurable build/run/test command descriptions.
- Local projects stored in IndexedDB.
- Large binary blobs use the Origin Private File System (OPFS) when available, with IndexedDB Blob storage as a fallback.
- Open a Chromebook folder using the File System Access API. Folder contents are indexed by path/metadata and read lazily when opened, rather than copied into memory up front.
- Explicit save-back to a connected local folder, including tracked file deletions.
- Multi-file import directly from the Chromebook Files picker, individual-file export, and ZIP import/export; ZIP compression/decompression runs in a Web Worker.
- Virtualized file-tree rows so large folder listings do not create a DOM node for every file at once.
- Context menus on Explorer files/folders, editor tabs, 3D scene objects, and the project switcher, with actions appropriate to each item.
- Persistent file-operation Undo/Redo for local-project file/folder creation, deletion, rename/move, and multi-file import. The stack is capped at 24 operations and 12 MiB; operations with larger snapshots clear the older structural stack rather than producing incorrect ordering. Text edit Undo/Redo remains separate.
- Rename/move files and folders, including complete folder subtrees, without hydrating OPFS-backed binary files.
- Delete files or entire folder trees locally; connected-folder deletions are queued until the user explicitly saves the folder.
- Rename projects while preserving project identity and its stored files.
- Duplicate projects into independent local copies; connected-folder files are read into the copy and the original folder connection is not inherited.
- Delete a local project and its local history from the project picker; this does not delete files in a connected Chromebook folder.
- View estimated project storage, browser origin usage/quota, version-history usage, recovery-draft usage, and saved-edit-history usage. Request persistent browser storage when the browser supports it.
- Project-wide find and replace with case-sensitive and regular-expression modes, optional include/exclude globs, and a 2 MiB per-file search limit. Search and replacement are performed locally.
- Recoverable text drafts are saved locally during editing and offered for restoration when a matching file is reopened after an interrupted session.
- Per-file text history with manual checkpoints, automatic checkpoints during editing, and restore. History is capped at 15 versions per file, 24 MiB per project, and 1 MiB per version; recovery drafts are capped at 2 MiB per file.
- Persistent saved-edit undo/redo across file reopen and project reload. Use the top-bar buttons or **Ctrl+Alt+Z** / **⌘+Option+Z** to undo and add **Shift** to redo. The bounded history stores up to 80 text edits and 8 MiB per project, with a 512 KiB combined before/after limit per edit.
- Connected-folder save performs a metadata preflight (file size and modification time) for pending writes and deletions. It pauses if a file changed outside Editor, then lets the user choose which version to keep. Changed files queued for deletion require an explicit keep-or-delete choice. Folder cleanup is non-recursive, so ignored or unindexed files are preserved.
- Connected-folder indexing reads root `.gitignore` rules (common glob syntax, comments, negation, and directory rules) in addition to built-in generated/dependency-folder exclusions.
- Resizable explorer, inspector, and output panels; panel sizes are saved as a local UI preference.
- GitHub Pages deployment workflow and an installable PWA shell that pre-caches the bundled application and worker assets for offline reopening after the first successful online install.
- Bundled dependencies: no CDN is required to load the application.

## Game Studio 0.12.0 — 2D expansion

Game Studio can now create paintable tilemap objects. Add a Tilemap from the workspace toolbar, select a palette tile in the inspector, then click or drag on the scene canvas to paint. The × swatch erases cells; the ↖ swatch returns to selection/move mode. Tilemaps support a tile-size setting and up to 64 × 64 cells per map. To make a tilemap collide with players, set **Body: Static** and enable **Solid**; only painted cells become solid collision cells. Tilemaps are saved as part of `scenes/game.scene.json` and render in Playtest.

Sprite objects support horizontal/row-based sprite sheets. Set Frame Width and Frame Height to the size of one cell, Frame Count to the number of cells, and Frame Rate to the playback speed. The editor timeline preview and Playtest both animate configured sprite sheets. Sprite sheets should be arranged in row-major order from the upper-left corner.

Collision properties can be adjusted per object. Select **Box** or **Circle**, then set hitbox width/height and X/Y offsets. The selected solid object's collision outline is shown in the scene editor. Circle collisions use circular hit areas; box collisions use axis-aligned rectangles. Collision geometry does not rotate with the visual object.

The runtime now resolves solid-vs-solid dynamic body collisions in addition to static-body collisions. Axis movement is sub-stepped to reduce tunneling at normal frame rates. Dynamic bodies block one another but do not transfer momentum or produce physically realistic impulses. Tilemap cells participate in static collision when the tilemap is solid.

Older 0.11 scenes remain compatible: all new tilemap, sprite-sheet, and collision-shape fields are optional and default to the previous rectangular collision behavior.

## Game Runtime 0.11.0 and 0.12.0

Game Studio now includes a Playtest button that runs the authored 2D scene inside a separate sandboxed iframe. The runtime renders the scene canvas and tilemaps, evaluates non-dynamic keyframes, animates configured sprite sheets, accepts keyboard input, and simulates gravity plus configurable box/circle collisions between dynamic and static solid objects. Built-in platform controls use **A/D** or **Left/Right** to move and **Space**, **W**, or **Up** to jump. Dynamic objects can be configured in the Game Studio inspector with Body, Solid, Controls, Gravity, Move speed, and Jump speed properties.

Attach a project `.js` file to an object through the Script field in its inspector. Scripts are standalone JavaScript files (no ESM imports/exports, TypeScript, npm packages, or `require`) that may declare these optional functions:

```js
function onStart(game, entity) {
  game.log('Ready:', entity.name);
}

function onUpdate(game, entity, dt) {
  // dt is elapsed seconds since the previous frame.
}

function onKeyDown(game, entity, key) {
  if (key.toLowerCase() === 'q') entity.color = '#a78bfa';
}

function onKeyUp(game, entity, key) {
  // React to a released key.
}

function onCollisionEnter(game, entity, other) {
  game.log(entity.name, 'entered', other.name);
}

function onCollisionExit(game, entity, other) {
  game.log(entity.name, 'left', other.name);
}
```

The `game` API provides `game.input.isDown(key)`, `game.entities`, `game.get(id)`, `game.setVelocity(id, x, y)`, `game.getVelocity(id)`, `game.overlaps(firstId, secondId)`, `game.on('keyDown'|'keyUp'|'collisionEnter'|'collisionExit', callback)`, `game.log(...)`, and scene dimensions/FPS through `game.scene`. Collision callbacks receive `{ entity, other }`. Each script receives its corresponding live `entity` object, including `velocityX`, `velocityY`, and `grounded` for dynamic bodies.

For projects created before 0.11.0, existing scene objects default to **Body: None** and **Solid: off** so their original appearance and motion are preserved. To add platform physics, select an object and set its Body to **Dynamic** or **Static**, enable **Solid** as needed, and enable **Controls** on the player object. New Game Projects include a configured tilemap ground and player.

The runtime iframe has `sandbox="allow-scripts"` only: it is not granted same-origin access, Editor DOM/storage access, navigation, popups, or network connections. Project images are embedded from local project files; up to 20 attached scripts (256 KiB each) and 24 MiB of images (8 MiB each) are supported per playtest. Project scripts are still user code; only run scripts you trust, and avoid long-running or infinite loops that can make a tab unresponsive.

### Game Runtime limitations

- Physics is intentionally basic: gravity, horizontal movement, jumping, world bounds, configurable box/circle hit areas, static collision, blocking dynamic-vs-dynamic collisions, and non-blocking trigger overlap events. Dynamic bodies do not exchange momentum; slopes, friction/materials, impulses, joints, continuous collision detection, and rotated collision geometry are not implemented.
- Box and circle collision shapes are supported with editable size and offsets. Rotated visual objects still use axis-aligned collision geometry. Dynamic-vs-dynamic collision is blocking only and does not model realistic rigid-body impulses.
- Keyboard input is supported; touch/gamepad remapping, scene transitions, audio playback/mixing, network APIs, and multiplayer are not included.
- Game scripts must be standalone `.js` source and define optional `onStart`, `onUpdate`, `onKeyDown`, and/or `onKeyUp` function declarations. Module imports, `require`, TypeScript/JSX compilation, npm packages, and debugging breakpoints are not provided.
- Playtest is an in-Editor runner, not a downloadable game build/export pipeline.

## Game Studio 0.10.0

- Game Studio is now a functional 2D scene foundation rather than a placeholder. Add rectangles, ellipses, text objects, and image sprites from assets already in the project. New Game Project templates include a small sample scene and an animated sample object.
- A 960×540 canvas stage supports selection, click-to-select, drag-to-move, rotation-aware hit-testing, selection outlines, background color selection, and a device-pixel-ratio-aware canvas render.
- The hierarchy lists scene objects and provides visibility and lock toggles. The inspector edits object name, position, size, rotation, opacity, color, text content, and font size.
- Sprite assets are resolved from the current project only. The browser creates local object URLs and releases them when the Game Studio is disposed.
- A basic timeline supports 1–600 frames, 1–60 FPS, looping playback, per-object transform/opacity keyframes, interpolation between keyframes, and keyframe deletion.
- Scene documents are stored at `scenes/game.scene.json` and autosaved through the local project storage pipeline. Pending game-scene writes are flushed when switching projects.

### Game Studio limitations

This is a 2D scene-authoring foundation, not a complete game engine. It does not yet include advanced rigid-body physics, slopes, joints, skeletal animation, audio timeline, visual scripting, custom game input mapping, scene transitions, runtime scene export, or a downloadable build pipeline. Trigger volumes provide overlap events only; they do not apply physical forces. Timeline keyframes currently animate position, rotation, and opacity only; sprite sheets use a separate looping frame-rate setting. Sprite files must already exist in the project; external URL assets are not loaded. 3D game scenes and 3D physics remain future work.

## Code Studio 0.8.0

- Curated, language-aware autocomplete suggestions for JavaScript/TypeScript, HTML, CSS, Python, and JSON. Suggestions are local and do not require a language server or network connection.
- Parser-based syntax diagnostics in the Problems panel for the active file, with JSON validation and a warning for JavaScript `debugger` statements. Selecting a problem jumps to its line. Diagnostics are skipped for text documents larger than 2 MiB to keep editing responsive.
- Split View shows a second independently navigable view of the same active file. Edits in either view synchronize to the other view and use the existing local autosave/recovery pipeline.
- Go to Line via the toolbar or **Ctrl/⌘+G**. The CodeMirror search panel remains available through **Ctrl/⌘+F**.
- Format JSON via the toolbar or **Ctrl/⌘+Shift+I**. Formatting validates the document first, uses two-space indentation, and writes a final newline. Other language formatters are not included.
- The status bar reports the primary editor's current line and column.

### Code Studio limitations

These are lightweight editor features, not a full IDE language-service stack. Autocomplete uses curated suggestions rather than project-aware symbol analysis. Diagnostics are syntax/parser checks, not semantic analysis, type checking, or a project-wide compiler. Split View currently displays two views of the same file; opening a different file in the secondary pane is future work. Automatic formatting is JSON-only. Debugging, breakpoints, language servers, and integrated terminals remain future milestones.

## Asset Studio 0.9.0

- Asset Studio indexes all project files into the shared asset registry and filters by image, audio, video, model, shader, font, script, document, and other categories.
- Search matches asset name, project-relative path, category, and MIME type. Results are sorted by category and name; the first 400 visible results are rendered, and search/filter narrow larger projects.
- Images use browser-native previews; audio and video use native media controls; fonts load through the browser FontFace API; text, script, shader, and document files use a bounded plain-text preview; PDFs can be opened in a new tab.
- 3D preview supports GLB, glTF, OBJ, and STL with orbit navigation and automatic framing. glTF local buffer/image sidecars are resolved from the same project only; external network model references are not fetched. OBJ material-library (MTL) texture loading and FBX preview are not included.
- Asset actions include Open in Code, Download, Reveal in Explorer, Copy Path, Rename, and Delete. These operations use the existing project file store and project operation journal where supported.
- Connected-folder assets remain lazy-loaded. Opening an external asset requests the folder read permission and reads the source file only when selected.

### Asset Studio limitations

The library is an asset browser, not yet a full Digital Asset Management system. It does not yet provide tags, collections, dependency graphs, duplicate detection, batch metadata editing, drag/drop from the library into other workspaces, or persistent thumbnails. Unsupported formats remain downloadable. Font and media preview depend on browser codec/font support; model preview requires WebGL. The model viewer is for inspection only and does not provide mesh/material editing.

## Workspaces

| Workspace | Foundation status |
| --- | --- |
| Code Studio | Working source editor, local project files, and browser-based live preview |
| 3D Workshop | Working starter scene viewport, primitive/transform editing, and object context menus |
| Asset Studio | Shared searchable asset library with media, font, text, and common model previews |
| Game Studio | 2D scene authoring, keyframe animation, sandboxed playtest, basic platform physics, and attached JavaScript hooks |
| Visual Studio | Workspace entry point; layout/design tools are future work |

The 3D Workshop currently demonstrates the shared-scene-data architecture. It is **not yet a full Blender replacement**: mesh topology tools, materials UI, UV editor, rigging, animation, model import/export, and asset pipeline integration are later milestones.

## Run locally

Requirements: Node.js 22.12 or newer and npm.

```bash
npm install
npm run dev
```

Vite prints a local development URL. Open it in Chrome or another modern browser.

Build the static site:

```bash
npm run build
npm run preview
```

The production build is written to `dist/`.

## Deploy to GitHub Pages

1. Create a GitHub repository and put the contents of this project in its `main` branch.
2. In repository **Settings → Pages**, set the build/deploy source to **GitHub Actions**.
3. Manually start **Deploy Editor to GitHub Pages** from the Actions tab whenever you want to publish.
4. Open the Pages URL shown by the deployment workflow.

Vite uses relative asset paths so the build can be hosted at a GitHub Pages repository subpath.

## Local-first privacy model

- Projects are created locally in the browser. There is no project upload endpoint in this application.
- Opening a folder requires a direct browser picker action and a permission grant.
- Folder edits and queued deletions are written back only when the user selects **Save folder**. Pending editor autosaves are flushed before project switching, ZIP export, or folder write-back.
- ZIP import and export are local browser operations.
- GitHub authentication, cloning, pushing, and remote synchronization are not implemented in this foundation build. GitHub will remain optional and explicit when added.
- The app does not include analytics or remote fonts. Runtime dependencies are bundled by Vite.

### Browser storage notes

IndexedDB stores project metadata and file records. For binary file blobs at least 2 MiB, Editor attempts to use OPFS; if OPFS is unavailable or cannot accept a file, it falls back to IndexedDB. Browser storage is still subject to browser quota and user-cleared site data. **Export ZIP backups and/or keep a connected Chromebook folder copy; do not treat browser storage as your only backup.**

The File System Access API requires a secure context and browser support. GitHub Pages is HTTPS, but another browser may not offer the folder picker. ZIP import/export is the fallback.

## Large folder behavior

Opening a Chromebook folder builds a path/metadata index and does not read the contents of every file immediately. File bytes are read only when opened, edited, imported, or exported; folder export/save hydrates one file at a time. Text files larger than 20 MiB are treated as binary in this foundation build to avoid loading very large documents into the editor. Common generated/dependency directories are skipped when indexing a folder: `.git`, `node_modules`, `.next`, `.nuxt`, `.cache`, `.turbo`, `dist`, `build`, `coverage`, `.venv`, and `venv`. ZIP imports do not apply this folder-index exclusion list.

The file tree virtualizes rendered rows. This is an initial performance foundation, not a guarantee for arbitrarily large repositories. Folder indexing applies built-in generated-folder exclusions and a root `.gitignore` matcher for common glob patterns; full Git ignore semantics (including every nested ignore file and complex re-inclusion case) are not implemented yet. Progressive ZIP streaming is also planned.

## Technology stack

| Technology | Role |
| --- | --- |
| TypeScript | Main application architecture |
| Vite | Build system and dependency bundling |
| CodeMirror 6 | Source editing |
| Three.js | 3D viewport and modeling foundation |
| WebGL 2 | Graphics compatibility baseline for the 3D renderer |
| WebGPU | Future advanced graphics path where supported |
| IndexedDB / OPFS | Local project metadata, recovery drafts, text-edit and structural-operation history, file history, and binary storage |
| File System Access API | Direct Chromebook folder access |
| JSZip | ZIP archive encoding/decoding |
| Web Workers | Background ZIP work |

## Foundation 0.6.0 notes

- Added item-specific right-click menus to Explorer file and folder rows. File actions include open, file history, rename, export, delete, and copy relative path. Folder actions include create file/folder inside, rename, delete, and copy path.
- Added editor-tab right-click actions for opening, revealing in Explorer, file history, closing one tab, closing other tabs, and closing all tabs.
- Added 3D viewport context menus. Right-click a mesh to rename, duplicate, or delete it; right-click empty viewport space to add a primitive.
- Added a separate persistent structural-operation Undo/Redo stack for file/folder creation, deletion, rename/move, and multi-file imports. It stores local snapshots, survives reloads, and refuses to apply when the affected file set or contents have changed. Use the top-bar arrow buttons or **Ctrl/⌘+Alt+Shift+U** to undo and **Ctrl/⌘+Alt+Shift+R** to redo.
- Bounded structural history to 24 operations and 12 MiB per project. A single operation too large to snapshot is not recorded and clears older structural entries so Undo cannot skip over an unrecorded action.
- Structural Undo/Redo is deliberately disabled while a Chromebook folder handle is connected. Any earlier structural history is cleared when an operation is performed in connected-folder mode, so Undo cannot jump over an unrecorded folder operation. Disconnect the folder before starting a new local structural history sequence.
- File deletion Undo restores the file/folder records and bytes, but does not restore the deleted file's prior recovery drafts or file-version checkpoints. Text edit Undo/Redo remains a separate history from structural operations. Search Replace All is still undone per changed file rather than as one transaction.
- Binary snapshot validation compares bytes before applying an operation. Large operations above the snapshot budget are not retained in structural history.

## Foundation 0.5.1 notes

- GitHub Pages deployment now uses separate `build` and `deploy` jobs. The deploy job waits for the build job to finish before locating the `github-pages` artifact.
- Updated the Pages artifact uploader to `actions/upload-pages-artifact@v4`; the deploy job grants `pages: write` and `id-token: write` permissions explicitly.

## Foundation 0.5.0 notes

- Project duplication creates a new project ID and local file records. File bytes are copied sequentially, including the latest readable bytes from connected folders, so the duplicate does not depend on the original folder handle. A project whose connected folder is unavailable cannot be fully duplicated until that source is accessible.
- Project deletion removes the local project metadata, project files, OPFS blobs, recovery drafts, version history, edit history, and stored folder-handle reference. It intentionally does not delete anything from the connected external folder.
- Storage overview combines browser-reported origin usage/quota with logical per-project estimates. Browser estimates include other app/site data in the same browser profile, can be unavailable, and should not be treated as an exact disk measurement. Linked external file sizes are shown separately from locally managed project bytes. Persistent storage requests are browser-controlled and may be denied.

## Foundation 0.4.0 notes

- Project rename keeps the project ID stable, so file records and the connected-folder handle remain associated.
- File/folder moves update project-relative paths in one IndexedDB transaction and preserve OPFS blob keys without loading file contents.
- Folder deletion queues tracked file removals and non-recursive cleanup of empty folders. The external folder changes only after **Save folder**; unindexed or ignored files are never recursively swept up.
- Find/replace runs locally, skips binary files and files larger than 2 MiB, and supports case sensitivity, regular expressions, and include/exclude globs (up to 5,000 matches). Use **Ctrl+Shift+F** or **⌘+Shift+F** to open search. Replace-all is confirmed first; each changed file can be undone individually with the saved-edit controls.
- Folder indexing reads the root `.gitignore`; it does not yet implement every edge case of Git's ignore engine.
- Recovery drafts are written after a short debounce and are limited to 2 MiB of text per file. Large documents remain protected by the normal autosave path but do not get a separate recovery draft.
- File history checkpoints are limited to text files up to 1 MiB each. Up to 15 versions per file and 24 MiB per project are retained; checkpoints are created at most once per 30 seconds automatically, with manual checkpoints also available.
- Connected-folder conflict detection compares file size and last-modified time, not full content hashes. It prevents many accidental overwrites/deletions, but it is not a three-way merge and metadata collisions are possible. Resolve conflicts explicitly, then choose **Save folder** again. Deleting a folder removes only indexed files and only removes directories when they are empty; unindexed/ignored content is left in place and reported.
- Saved-text Undo/Redo is limited to text files with a combined before/after size up to 512 KiB per edit. Each project retains at most 80 entries and 8 MiB total. Structural file-operation Undo/Redo is a separate stack with its own size limits, described above. If a file no longer matches the expected history state, Editor refuses to overwrite it.

## Foundation 0.12.0 validation status

- The new Game Studio 0.12 tilemap/sprite-sheet/collision-shape changes and Game Runtime modules pass focused strict TypeScript checks. Runtime smoke tests cover tilemap rendering data, collision-shape intersections, dynamic body blocking, sprite-sheet frame selection, and the existing playtest hook path.
- The full application typecheck remains blocked by missing CodeMirror, Three.js, and JSZip packages/types. The reported unresolved-module errors are in existing package-dependent modules; no independent diagnostics were reported in `main.ts`, `projects.ts`, `game-studio.ts`, or `game-runtime.ts`.
- Package JSON, service-worker JavaScript syntax, workflow structure, and ZIP integrity are checked before packaging. The GitHub Pages workflow is carried forward from the previously confirmed working release.
- A complete Vite production build and live-browser/Chromebook interaction test were not completed because third-party dependencies are not installed and the available browser runner is unavailable. Test tile painting, sprite-sheet cell selection, collision overlays, tilemap ground collisions, dynamic body blocking, Playtest, key input, attached scripts, and exit behavior in Chrome before relying on the runtime.

## Foundation 0.7.0 notes

- Added a side-by-side browser preview for HTML entry files, with Run, Stop, Reload, entry selection, Desktop/Tablet/Mobile presets, and automatic refresh after saved text edits.
- Added an opaque-origin sandboxed iframe with script execution only and no same-origin permission; preview code cannot access the Editor parent page or its local storage.
- Added a JavaScript console bridge for log/info/warn/error, uncaught errors, and unhandled promise rejections.
- Added local asset embedding for common HTML/CSS/JavaScript/image/font/media/WebAssembly files, relative CSS references, basic local JavaScript modules, and a project-file fetch shim.
- Added browser capability reporting for WebAssembly, WebGL 2, WebGPU, and secure-context availability. WebAssembly compilation is allowed by a narrow CSP permission; general JavaScript `eval` remains disabled. Added a first-run execution/network warning and file/byte guardrails.

## Next implementation milestones

1. Game Studio depth: audio playback, scene transitions, tilemap image atlases, richer animation tracks, and more advanced physics.
2. Game export: package a playable project as a standalone static browser build with a configurable input and asset pipeline.
3. Asset Studio: tags, collections, dependency tracking, thumbnail generation, and drag/drop handoff into scenes.
4. Unified history: combine text and structural operations, add trash/restore including checkpoints, and make Replace All atomic.
5. 3D Workshop: mesh tools, materials, UVs, model import/export, and game-asset handoff.
6. Visual Studio: visual interface/layout design backed by the shared project model.
7. Optional GitHub integration, runtime improvements, and broader offline/Chromebook verification.

## License

Choose and add a project license before public distribution. Third-party packages retain their own licenses; see their package metadata.


## Foundation 0.7.0 validation status

- Core project/storage/ignore/search modules and the new browser-runtime module pass strict TypeScript checks.
- The full application TypeScript pass reports only unresolved package/type modules for CodeMirror, Three.js, and Vite, because the npm dependencies are not installed in this environment. No independent `main.ts` type errors remained in that check.
- JSON/package validation, service-worker syntax validation, and ZIP integrity checks are run before packaging.
- A complete Vite production build and browser interaction regression suite were not run because dependencies are absent. The available Chromium binary also failed to exit even for `about:blank`, so an isolated-frame browser smoke test could not be completed in this environment. Install dependencies and run `npm run build` locally before deployment. Test the preview on the target Chromebook/browser; touch-only usage has not been designed yet.


## Browser Runtime and Live Preview (0.7.0)

Editor can run browser-ready HTML/CSS/JavaScript projects in a side-by-side preview pane. Choose an HTML entry file, run or stop the preview, reload manually, or enable automatic refresh after saved editor changes. Desktop, tablet, and mobile-width preview presets are available. Project console messages, warnings, uncaught errors, and unhandled promise rejections are captured in the Console panel.

The preview is an opaque-origin iframe sandbox with `allow-scripts` only; it is not granted `allow-same-origin`, top navigation, popups, or form submission. It therefore cannot read Editor's DOM, IndexedDB, local storage, or connected folder handles. The runtime still permits external HTTP(S) resources and network requests, so only run code you trust. A one-time confirmation appears before the first preview run in each app session.

Local project HTML, CSS, JavaScript, images, fonts, audio, video, JSON, and WebAssembly assets are embedded as data URLs for static references. `fetch()` calls to project-relative paths are mapped to embedded project assets. Basic local JavaScript module imports are rewritten to data-URL modules. The preview is capped at 800 indexed files and 18 MiB of included web assets, with an 8 MiB per-asset limit.

### Runtime limitations

- This is a static browser preview, not a Node.js server or development server. Server-side APIs, backend routes, websocket servers, and npm package resolution are not provided. Bundle dependencies before previewing; bare package imports such as `three` need a browser bundle or import map.
- TypeScript, TSX, JSX, SCSS, and LESS are not transpiled. Run compiled JavaScript/CSS output. Circular local JavaScript module graphs are not supported yet.
- Project-relative `fetch()` is supported for included files; arbitrary server routes do not exist. Static HTML/CSS asset references and basic local module imports are rewritten during preview preparation; dynamic URL assignments outside `fetch()` may need to be changed to explicit project-relative fetches. The runtime uses data URLs, so some browser APIs that require a normal origin, service worker, cookies, or persistent storage will not work.
- External network access is available to previewed code. The iframe is isolated from Editor, but project code can still send requests to remote services.
- WebGPU, WebGL 2, and WebAssembly are reported as browser capability checks; a full integrated debugger, network inspector, and build pipeline remain future work.
- Full browser interaction testing and production build verification still need to be completed on the GitHub Actions runner and a Chromebook.


## Foundation 0.13.0 validation status

- `src/core/types.ts`, `src/core/storage.ts`, and `src/core/project-config.ts` pass a focused strict TypeScript check.
- Project profile smoke tests cover six project-detection cases, preset defaults, manifest validation, path normalization, and removal of unrecognized command actions.
- A full application TypeScript invocation reports only the environment's missing pre-existing CodeMirror and Three.js packages plus an existing Three.js-dependent typing issue; it reports no errors in the new `src/main.ts` or `src/core/project-config.ts`.
- The complete Vite production build and live browser/Chromebook interaction tests remain unverified because application dependencies were not installed in this environment.
- The GitHub Pages workflow retains separate build and deploy jobs and the `github-pages` artifact upload expected by the deployment action.
