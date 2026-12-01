# Changelog

## 0.26.0 — Extension Ecosystem

- Added local ZIP extension packages with validated manifests and a single JavaScript entry point.
- Added sandboxed, opaque-origin iframe execution with a restrictive Content Security Policy and bounded package/archive sizes.
- Added explicit per-package grants for command registration and HTTPS/WSS network access; all grants start unchecked.
- Added command-palette registration, activation/deactivation, enable/disable/remove lifecycle, and local IndexedDB persistence.
- Kept Editor project files, project storage, parent DOM, UI panel injection, and runtime execution outside the package API.
- Added package authoring examples and documented current capability limits.
- Updated package/app metadata, README, product vision, and service-worker cache key.


## 0.25.0 — Universal Project Interoperability

- Added a versioned portable project manifest at `.editor/project-manifest.json` with project metadata, file inventory, MIME hints, and SHA-256 integrity hashes.
- Project ZIP export now includes a portable manifest; import validates the complete inventory and hashes before creating a separate project.
- Added explicit adjacent-version archive migration registration and a compatibility path for legacy ZIPs without manifests.
- Hardened ZIP extraction with path traversal, duplicate/case-collision, file/directory conflict, entry-count, per-file, total-size, and compression-ratio checks.
- Kept import non-destructive: archives create a new local project and do not overwrite or merge into existing projects.
- Updated package/app metadata, README, product vision, and service-worker cache key.


## 0.24.0 — Advanced Asset & Resource Management

- Added a versioned, validated project-local asset library sidecar at `.editor/asset-library.json`.
- Added editable tags, descriptions, and favorite state for individual assets.
- Added named asset collections with collection filtering and membership management.
- Extended asset search to include tags and descriptions.
- Added conservative project-local dependency reference discovery for JSON documents and common source/markup patterns, with navigation to related files.
- Kept original asset files intact; library metadata is separate and portable with the project.
- Excluded the library sidecar from the user-facing asset catalog.
- Updated package/app version, lockfile, README, product vision, and service-worker cache key.
- Dependency discovery is intentionally heuristic and does not claim complete language/compiler-level coverage.


## 0.23.0 — Visual Programming & Node Graphs

- Added a reusable, versioned node-graph document model and explicit typed node-definition registry.
- Added Number, Add, Multiply, Clamp, and Output nodes with deterministic topological evaluation.
- Added a dedicated Node Studio workspace with draggable nodes, typed port connections, selection, deletion, and live output inspection.
- Added graph validation for unique identifiers, valid port references, type compatibility, single-input links, and cycle rejection.
- Persisted graphs in project files at `graphs/main.graph.json` with JSON import/export.
- Kept graph execution declarative and registry-based; no arbitrary code evaluation or dynamic script execution.
- Updated workspace metadata, package/app version, documentation, product vision, and service-worker cache key.
- Scoped this release as a reusable data-flow foundation; execution-flow graphs, domain-specific integrations, custom extension nodes, and collaborative editing remain future work.


## 0.22.0 — Visual Design & UI Construction

- Replaced the Visual Studio placeholder with a project-persisted interface design canvas.
- Added text, button, rectangle, card, container, and image-placeholder elements.
- Added layer selection, direct canvas positioning and resizing, and a property inspector for geometry, colors, typography, and corner radius.
- Added desktop, laptop, tablet, and mobile artboard presets.
- Added reusable project-local component snapshots and editable color tokens.
- Added standalone HTML/CSS export into the project’s `design-export/` directory.
- Added versioned design document validation and persistence at `design/design.json`; no server or external account is required.
- Updated app/package metadata, README, product vision, and service-worker cache key.
- Scoped the release as a free-positioned design foundation; nested auto-layout, constraints, live component synchronization, image binding, and vector path editing remain future work.

## 0.21.0 — Advanced Game Runtime

- Added optional per-object trigger volumes to Game Studio, separate from solid collision response.
- Added enter/exit overlap detection for trigger volumes and dynamic bodies in the isolated 2D runtime.
- Added script hooks `onCollisionEnter` and `onCollisionExit`, plus `game.on('collisionEnter'|'collisionExit', callback)` event listeners.
- Added `game.overlaps(firstId, secondId)` for immediate collision-shape overlap queries.
- Preserved older game scenes; trigger metadata is optional and defaults to disabled.
- Updated package metadata, lockfile, README, product vision, and service-worker cache key.
- Kept the physics model deliberately limited: trigger events do not add impulses, momentum transfer, or a full rigid-body solver.

## 0.20.0 — Skeletal Rigging Foundations

- Added a validated skeletal rig model with parented bones and normalized per-vertex skin weights.
- Added a starter three-bone vertical rig for selected meshes and Three.js SkinnedMesh deformation.
- Added a visible skeleton helper, bone selection, local rotation editing, and bone-pose keyframes.
- Extended animation clips with bone rotation tracks that use the existing interpolation and timeline playback.
- Persisted rig definitions and weights in scene data; legacy scenes without rigs remain compatible.
- Updated package/app version, lockfile, documentation, product vision, and service-worker cache key.
- Scoped this release as a rigging foundation; automatic weight painting, arbitrary bone editing, IK, constraints, and advanced deformation remain future work.

## 0.19.0 — Animation and Rigging Foundations

- Added a versioned, validated animation document with reusable clip metadata and transform tracks.
- Added position, rotation, and scale keyframes for selected 3D objects, including key replacement at the current frame.
- Added step, linear, and smooth interpolation with deterministic frame sampling.
- Added a 3D timeline with play/pause, start/end, scrubbing, frame-rate and duration controls, and keyframe summaries.
- Persisted animation data as optional scene metadata so legacy scenes without animation remain compatible.
- Updated package/app version, documentation, roadmap, and service-worker cache key.
- Scoped this release to object-transform animation; skeletal rigs, skinning, and bone constraints remain future work.

## 0.18.0 — Materials and Node Editor

- Added a versioned material graph model with PBR Surface and Material Output nodes and an explicit surface connection.
- Added graph validation and PBR graph evaluation for Base Color, Roughness, and Metalness.
- Added live material controls and a compact node-graph view to the 3D inspector.
- Applied and persisted material graph values through Three.js MeshStandardMaterial while preserving legacy scenes without graph data.
- Invalid stored graphs fall back to the legacy material instead of preventing scene loading.
- Updated app/package version, documentation, roadmap, and service-worker cache key.

## 0.17.0 — Mesh Modeling Foundations

- Added an editable polygon mesh data model with vertex and face topology, finite-coordinate and face-index validation.
- Added editable cube creation, vertex-coordinate movement, and a face extrusion operation with generated side faces.
- Added indexed BufferGeometry generation, computed normals and bounds, and local scene serialization for editable mesh topology.
- Kept mesh topology optional so existing primitive scene documents remain compatible.
- Updated app/package version and service-worker cache key.

## 0.16.0 — Advanced 3D Viewport

- Added camera presets for perspective, front, back, left, right, top, and bottom views.
- Added focus-selected and frame-all scene navigation with bounds-aware camera framing.
- Added viewport grid, axes, and wireframe visibility toggles plus a reset-view command.
- Added viewport scene statistics API for object count, triangles, and draw calls.
- Preserved the existing Three.js scene format and local project save flow; no external renderer service is required.


## 0.15.0 — Universal Workspace and Extensions

- Added a versioned workspace layout store with locally saved named profiles for panel dimensions, bottom-panel visibility, and active studio; existing 0.14 layout preferences remain readable.
- Added a searchable command palette with core workspace, project, panel, and extension-management commands, including Ctrl/⌘+Shift+P.
- Added extension manifest validation, a typed registration/lifecycle API, declared permission capabilities, and explicit grant checks before activation.
- Added an Extensions panel that explains the current permission model and states that arbitrary external extension packages are not downloaded or executed in this release.
- Preserved static GitHub Pages compatibility; extension isolation and package installation remain future work.


## 0.14.0 — Universal Execution Environment Foundation

- Added a shared runtime adapter contract and registry for browser, WebAssembly, local, and remote execution targets.
- Routed existing sandboxed Browser Preview and 2D Playtest actions through the explicit browser adapter.
- Added non-invasive browser capability detection for WebAssembly, WebGL2, WebGPU, secure context, workers, OffscreenCanvas, File System Access, OPFS, Web Audio, and WebCodecs.
- Added a WebAssembly module preparation adapter that compiles and reports imports/exports without instantiating guest code or invoking exports.
- Added WebAssembly as an explicit project command target; command metadata is not execution.
- Preserved static GitHub Pages compatibility; no native shell, local executor, remote service, or backend is bundled.

## 0.13.1 — Product Vision Documentation

- Added `VISION.md`, a repository-level product vision describing Editor as an open-ended, browser-native environment for software and creative development.
- Documented the no-artificial-restrictions principle, connected studio model, extensibility goals, local-first direction, execution environments, product principles, and long-term roadmap.
- Linked the vision from the README so contributors and users can find the project's direction easily.
- Documentation-only release: no application runtime behavior or service-worker cache was changed.


## 0.13.0 — Universal Project System

- Added project profiles for Custom, Web, Game, Node.js, Python, Library/Package, API/Backend, Native (Rust starter), Engine/Simulation, and Data/Research projects.
- Added portable `.editor/project.json` manifests describing project kind, language(s), frameworks/tools, runtime target, entry point, default workspace, and build/run/test command metadata.
- Added project profile inference for existing projects without manifests, based on their source files and common project markers.
- Added a universal project creation flow with optional starter files for Node.js, Python, libraries, APIs, Rust/Cargo, engines, and data projects.
- Added Project Setup UI to edit project identity metadata, language/framework lists, execution targets, entry points, default workspace, and command profiles.
- Added built-in Run actions only for the supported browser preview and Editor 2D playtest; local/remote commands are copied for use by an external executor and are never run as shell commands by the browser page.
- Preserved project-file flexibility: project profiles do not restrict languages, assets, frameworks, or third-party engines.
- Bumped the service-worker cache and app version to refresh deployed clients.

## 0.12.0 — Game Studio 2D Expansion

- Added paintable tilemap objects with a four-color tile palette, erase mode, selection/move mode, configurable tile size, and bounded cell storage (up to 64 × 64 per map).
- Added tilemap rendering to both the editor canvas and isolated playtest runtime; painted tile cells become individual static collision cells when the tilemap is Static and Solid.
- Added sprite-sheet animation fields for cell width/height, frame count, and playback rate, with row-major frame selection in the editor and game runtime.
- Added per-object box and circle collision shapes with editable size and X/Y offsets, plus a selected-object collision outline in Game Studio.
- Added sub-stepped collision checks and blocking dynamic-vs-dynamic interactions, alongside static body and tilemap-cell collision.
- Updated new Game Project templates to use a tilemap ground.
- Preserved backwards compatibility with existing 0.11 scenes by making all new scene fields optional.
- Bumped service-worker cache and app version to refresh deployed clients.

## 0.11.0 — Game Runtime

- Added an in-Editor Playtest/Stop workflow that renders the authored 2D scene in a sandboxed iframe.
- Added keyboard movement and jump controls for dynamic bodies, gravity, world bounds, and axis-aligned collisions against static solid objects.
- Added per-object physics properties: body type, solid, controls, gravity scale, move speed, and jump speed.
- Added per-object standalone JavaScript attachments with `onStart`, `onUpdate`, `onKeyDown`, and `onKeyUp` hooks plus a small `game` API.
- Added project-local image/script embedding with per-file and per-playtest size limits; external network access is denied in the runtime iframe CSP.
- Updated Game Project templates with a playable platform/player sample and `scripts/player.js`.
- Bumped app version and service-worker cache to refresh deployed clients.

## 0.10.0 — Game Studio Foundations

- Replaced the Game workspace placeholder with a functional 2D scene editor.
- Added scene canvas, object hierarchy, sprite placement, object inspector, and basic animation timeline.
- Added rectangle, ellipse, text, and image-sprite objects, with canvas selection and drag movement.
- Added visibility/lock toggles, duplicate/delete actions, editable object properties, and color/background controls.
- Added keyframe capture, interpolation, frame scrubbing, and looping playback for position, rotation, and opacity.
- Added persistent local scene storage at `scenes/game.scene.json`, with debounced autosave and project-switch flush.
- Added Game Studio activity-rail navigation and responsive layout rules.
- Bumped service-worker cache to invalidate the previous application shell.

## 0.9.0 — Asset Studio

- Added a searchable, category-filtered shared asset browser with media and model previews.
- Added per-asset open, download, reveal, copy-path, rename, and delete actions.

## Earlier releases

See the release history in the previous version's changelog for details on local projects, storage, Code Studio, live preview, file operations, project history, and GitHub Pages deployment.
