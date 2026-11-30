browser project editor

static, GitHub Pages-friendly code editor for working with project folders in a browser. It uses CodeMirror 5 for editing, JSZip for archive import/export, IndexedDB for local workspace persistence, and a small service worker to serve project files to the preview frame.

## Run it on GitHub Pages

1. Create a GitHub repository for the editor.
2. Upload **all files in this folder** to the repository root (`index.html`, `styles.css`, `app.js`, and `sw.js`).
3. In the repository, open **Settings → Pages**.
4. Set the source to **Deploy from a branch**, select your default branch, choose `/(root)`, and save.
5. Open the published HTTPS Pages URL. The editor's file and folder pickers, IndexedDB workspace, and service-worker preview are designed for a secure hosted origin.

There is no build step. CodeMirror and JSZip are loaded from cdnjs, so the first page load needs an internet connection.

## Use it

- **Open folder** — use the browser folder picker when available. On browsers without it, the editor falls back to a folder-enabled file picker.
- **Open ZIP** — unpack a project archive into the workspace.
- **Files** — add individual files from the Chromebook Files app.
- **New file** — create a file. Enter a path such as `src/app.js` to create nested folders as needed.
- **Save folder** — write the workspace back into the folder originally opened. The browser may ask you to grant write permission again.
- **Export ZIP** — download the entire workspace as an archive.
- **Run preview** — serve an HTML entry point with its original relative paths. This supports regular browser features including Canvas, WebGL, WebGL 2, JavaScript modules, and WASM when the imported project itself is browser-ready.

Edits autosave into this browser's IndexedDB storage. That is local to the current browser profile and site origin; it is not automatically synced to GitHub or another device. Export a ZIP or save back to the opened folder for a portable copy.

## Runtime boundaries

Orbit is an editor and static browser preview, not a remote development container. It does **not** include a terminal, Node.js, npm/pnpm/yarn installation, native compilers, backend processes, Docker, or Windows executable runtime. Files such as `.exe`, `.dll`, `.wasm`, images, fonts, and other binary assets can be opened in a basic hexadecimal view, but editing arbitrary binary formats safely requires format-specific tools.

The preview is sandboxed. Some applications need capabilities that a sandboxed iframe does not provide, such as unrestricted popups, top-level navigation, cross-origin isolation for `SharedArrayBuffer`, or server-side APIs. Projects with build steps (for example, TypeScript/React/Vite source that normally needs a bundler) need to be prebuilt into browser-ready files before previewing. Relative paths are the most dependable; absolute paths and application-specific routing may need adjustment for the preview URL prefix.

## Large projects

The file explorer only renders the visible portion of its tree, and editor documents use CodeMirror's viewport rendering. Project contents are loaded from IndexedDB as individual files rather than all being held in the editor at once. Browser storage quotas and available memory still apply. ZIP import/export must process archive data in browser memory, so opening a very large folder directly is preferable to importing an equally large ZIP.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + S` | Save current editor buffer to browser storage |
| `Ctrl/Cmd + P` | Focus file filter |
| `Ctrl/Cmd + backtick` | Toggle preview panel |
| `Ctrl/Cmd + Alt + N` | Create a file |

## Notes

This is an initial, lightweight implementation. It does not currently provide Git operations, a terminal, integrated package management, language-server intelligence, collaborative editing, or a full console/debugger. The browser's own developer tools remain available for preview debugging.
