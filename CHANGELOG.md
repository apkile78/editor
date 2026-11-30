# Changelog

## 0.5.0 — Project lifecycle and storage overview

- Added project duplication with a new project ID and independent local file records. Files from connected folders are materialized from their current readable contents; the new project does not inherit the original folder handle, pending sync queue, recovery drafts, file versions, or saved-edit history.
- Added project deletion from the project picker, with explicit confirmation and active-project handoff. Deleting a project removes its local files, OPFS blobs, recovery drafts, saved-edit history, file versions, and stored folder handle.
- Clarified the external-folder safety boundary: deleting a project inside Editor does not delete or modify the connected Chromebook folder.
- Added a storage overview with browser-reported origin usage/quota and per-project logical estimates for local files, linked-folder metadata, file versions, recovery drafts, and saved-edit history.
- Added a user-triggered request for persistent browser storage where supported; browser grant/denial remains outside Editor's control.
- Added project-level actions for duplicate, export backup, storage usage, and local deletion.
- Updated the application version and documentation to 0.5.0.

### Known limitations

- Project duplication materializes connected-folder files sequentially and requires the source folder to remain accessible. Very large projects may take time and need available browser storage.
- Storage figures are logical estimates; actual storage accounting, quota, eviction, and persistence are browser-controlled.
- Project deletion is permanent within Editor and does not yet have a trash/restore workflow.
- File/folder creation, deletion, moves, and imports are not yet included in project-wide Undo/Redo.
- Full production build and browser testing remain unverified because dependencies are not installed in this environment.

## 0.4.0 — Persistent saved-edit undo/redo

- Added a per-project undo/redo stack for saved text edits, stored locally in IndexedDB and preserved across file reopen and browser sessions.
- Added Undo and Redo controls in the top bar plus `Ctrl/⌘+Alt+Z` and `Ctrl/⌘+Alt+Shift+Z` shortcuts.
- Undo/redo flushes pending autosaves first, refreshes the active document when appropriate, and refuses to overwrite a file whose current content no longer matches the history entry.
- Undo history follows renamed/moved file paths and is removed when files are deleted.
- Bounded the stack to 80 entries and 8 MiB per project, with a 512 KiB combined before/after limit per edit.
- File/folder operations (create, delete, move, import) are not yet included in this undo stack; replace-all can be undone one changed file at a time.

### Validation status

- Strict TypeScript checking is run against the storage/type layer. A full Vite build and browser regression test still require installing the package dependencies; the npm registry install timed out in this environment.

## 0.3.1 — Safer queued folder deletions

- Capture original size/modification-time baselines when connected-folder files are moved or deleted.
- Pause save-back when a queued deletion targets a file changed outside Editor; the conflict dialog now offers **Keep folder copy** or an explicit **Delete changed copy** action.
- Remove only tracked files and empty directories. Cleanup is non-recursive, preserving ignored, unindexed, or newly-added folder contents.
- Report folders that remain because they still contain untracked data.

## 0.3.0 — Recovery, file history, and safer folder sync

- Added debounced local recovery drafts for text files up to 2 MiB, with a prompt to restore or discard them when reopening a file.
- Added automatic text checkpoints and manual file-history checkpoints, with restore actions. History is bounded to 15 versions per file, 1 MiB per version, and 24 MiB per project.
- Preserved recovery drafts and file versions when files or folders are renamed/moved; deleting files/projects also removes their associated draft and history data.
- Added connected-folder change detection using file size and last-modified time. Save-back preflights all locally changed files and cancels before writing if it detects conflicts.
- Added conflict resolution choices to keep the Editor copy or use the connected-folder copy when a local copy exists. Save-back must be run again after conflicts are resolved.
- Captured source baselines for queued file deletions and paused save-back if an external file changed after it was indexed. Users must explicitly keep or delete the changed folder copy.
- Changed folder cleanup to remove only tracked files and empty directories, non-recursively, preserving ignored or unindexed files that might be inside a deleted folder.
- Updated the UI and documentation to identify Foundation 0.3.

### Known limitations

- Recovery drafts are capped at 2 MiB per text file; file history checkpoints are capped at 1 MiB per version. Larger text files continue to use normal autosave but are not included in these protections.
- Folder conflict detection compares size and modification time rather than hashing file contents. It is best-effort and does not perform three-way merges.
- Operation-level undo/redo and full browser regression testing remain future work.
- The full production build was not verified in this environment because npm dependency installation timed out; core project/storage modules pass strict TypeScript checks.

## 0.2.0 — Project management first increment

- Added local project-wide find and replace with case and regular-expression options.
- Added optional include/exclude path globs and a per-file size guard for search.
- Added project rename while preserving the project ID.
- Added file and folder rename/move operations, including implicit folders and folder subtrees.
- Added recursive local folder deletion and deferred recursive deletion for explicitly connected Chromebook folders.
- Added root `.gitignore` parsing during connected-folder indexing, alongside the built-in generated/dependency directory exclusions.
- Kept OPFS-backed file blobs in place when moving project paths; moved external folder files are copied lazily to their new paths on explicit **Save folder**.
- Updated the UI and project documentation to identify Foundation 0.2.

### Known limitations

- Full `git check-ignore` compatibility is not implemented; nested `.gitignore` files and some complex re-inclusion cases are unsupported.
- Replace-all is confirmed but is not yet one atomic undoable operation.
- Project-wide undo/redo, version history, and folder conflict detection remain future work.
- Full production build and browser regression testing could not be run in this environment because the npm registry connection timed out during dependency installation.
