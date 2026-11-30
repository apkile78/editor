# Editor

**Editor** is a local-first, browser-native development and creation environment. This repository is the clean Foundation 1.0 rebuild. The earlier Orbit prototype is a feature reference only; its implementation is not carried forward.

## What is in this foundation build

- TypeScript application architecture built with Vite.
- CodeMirror 6 source editor with common language modes.
- Three.js 3D Workshop viewport with orbit navigation, cube/sphere/plane creation, transform gizmos, and editable position/rotation/scale fields.
- Shared project/file records used by the code and 3D workspaces.
- Local projects stored in IndexedDB.
- Large binary blobs use the Origin Private File System (OPFS) when available, with IndexedDB Blob storage as a fallback.
- Open a Chromebook folder using the File System Access API. Folder contents are indexed by path/metadata and read lazily when opened, rather than copied into memory up front.
- Explicit save-back to a connected local folder, including tracked file deletions.
- Multi-file import directly from the Chromebook Files picker, individual-file export, and ZIP import/export; ZIP compression/decompression runs in a Web Worker.
- Virtualized file-tree rows so large folder listings do not create a DOM node for every file at once.
- Resizable explorer, inspector, and output panels; panel sizes are saved as a local UI preference.
- GitHub Pages deployment workflow and an installable PWA shell that pre-caches the bundled application and worker assets for offline reopening after the first successful online install.
- Bundled dependencies: no CDN is required to load the application.

## Workspaces

| Workspace | Foundation status |
| --- | --- |
| Code Studio | Working source editor and local project files |
| 3D Workshop | Working starter scene viewport and primitive/transform editing |
| Game Studio | Workspace entry point; scene/game tools are future work |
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
3. Push to `main` or manually start **Deploy Editor to GitHub Pages** from the Actions tab.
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

The file tree virtualizes rendered rows. This is an initial performance foundation, not a guarantee for arbitrarily large repositories; further indexing, filtering, `.gitignore` support, and progressive ZIP streaming are planned.

## Technology stack

| Technology | Role |
| --- | --- |
| TypeScript | Main application architecture |
| Vite | Build system and dependency bundling |
| CodeMirror 6 | Source editing |
| Three.js | 3D viewport and modeling foundation |
| WebGL 2 | Graphics compatibility baseline for the 3D renderer |
| WebGPU | Future advanced graphics path where supported |
| IndexedDB / OPFS | Local project metadata, recovery, and binary storage |
| File System Access API | Direct Chromebook folder access |
| JSZip | ZIP archive encoding/decoding |
| Web Workers | Background ZIP work |

## Next implementation milestones

1. Project operations: rename/move/delete folders, `.gitignore`, project settings, robust recovery, and more comprehensive folder sync/deletion handling.
2. Code Studio: global search/replace, split editors, improved completion/language services, diagnostics, formatter integration, and file history.
3. Browser runtime: project server/preview with correct relative file URLs, JavaScript console, error reporting, WebGL/WebGL 2, WASM, and WebGPU capability checks.
4. Shared asset registry: asset metadata, references, dependency tracking, and cross-workspace undo/history.
5. Game Studio: 2D/3D scene editing, animation, physics, visual scripting, and play-test workflow.
6. 3D Workshop: mesh tools, materials, UVs, model import/export, and direct Game Studio asset handoff.
7. Visual Studio: visual interface/layout design backed by the same project model.
8. Optional GitHub integration, broader offline verification, and PWA polish.

## License

Choose and add a project license before public distribution. Third-party packages retain their own licenses; see their package metadata.
