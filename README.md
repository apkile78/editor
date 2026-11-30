# Editor

**Editor** is a local-first, browser-native development and creation environment. This repository is the clean rebuild, now at Foundation 0.5.0. The earlier Orbit prototype is a feature reference only; its implementation is not carried forward.

## What is in this foundation build

This source release is **Foundation 0.5.0**. The features below are implemented in source; see the validation notes for what has and has not been built/tested in this environment.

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
| IndexedDB / OPFS | Local project metadata, recovery drafts, text-edit history, file history, and binary storage |
| File System Access API | Direct Chromebook folder access |
| JSZip | ZIP archive encoding/decoding |
| Web Workers | Background ZIP work |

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
- Saved-edit undo/redo is limited to text files with a combined before/after size up to 512 KiB per edit. Each project retains at most 80 entries and 8 MiB total. It does not yet reverse file creation, deletion, import, or moves. If a file no longer matches the expected history state, Editor refuses to overwrite it.

## Next implementation milestones

1. Project operations: undo/redo for create/delete/move/import operations, trash/restore, deeper external-folder reconciliation, and content-aware conflict detection.
2. Code Studio: split editors, improved completion/language services, diagnostics, formatter integration, and expanded history previews.
3. Browser runtime: project server/preview with correct relative file URLs, JavaScript console, error reporting, WebGL/WebGL 2, WASM, and WebGPU capability checks.
4. Shared asset registry: asset metadata, references, dependency tracking, and cross-workspace undo/history.
5. Game Studio: 2D/3D scene editing, animation, physics, visual scripting, and play-test workflow.
6. 3D Workshop: mesh tools, materials, UVs, model import/export, and direct Game Studio asset handoff.
7. Visual Studio: visual interface/layout design backed by the same project model.
8. Optional GitHub integration, broader offline verification, and PWA polish.

## License

Choose and add a project license before public distribution. Third-party packages retain their own licenses; see their package metadata.


## Foundation 0.5.0 validation status

- Core project/storage/ignore/search modules pass a strict TypeScript check.
- A complete Vite production build and browser regression suite were not run because application dependencies are not installed in this environment. The source release should be installed and built locally with `npm install` followed by `npm run build` before deployment.
