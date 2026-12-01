# Editor — Product Vision

**A universal, browser-native environment for making software and creative work.**

Editor aims to bring the flexibility of a modern software IDE together with the creative depth of tools such as Unreal Engine, Blender, Unity, Godot, and visual design and node-based applications. Those products are inspirations for capability and workflow—not boundaries that Editor must copy, and not a promise that every desktop feature is already available in a browser.

The central idea is simple: **people should be able to bring their own ideas, tools, technologies, and workflows into Editor without being forced into one engine or project type.**

## 1. What Editor is

Editor is one connected creation environment with a shared project foundation and a growing set of specialized studios. It should serve both software development and creative production, including (but not limited to):

- Websites, web applications, APIs, libraries, and general-purpose software
- 2D and 3D games, interactive experiences, and simulations
- 3D scenes, models, materials, lighting, and animation
- Visual design, interface construction, motion graphics, and interactive layouts
- Procedural systems, node graphs, visual scripting, and data-driven projects
- Experiments that combine code, assets, media, and custom tools

These are examples, not an exhaustive list or a set of required categories. A project should remain a project made of files and data—not become trapped inside a single Editor-specific format.

## 2. The core promise: no artificial project restrictions

Editor must not require a project to use its built-in game engine, scene format, preferred language, or a preset template. Project profiles and templates are conveniences that help people get started; they must never become walls.

A user should be able to:

- Open an existing folder or start with an empty project.
- Mix languages, frameworks, engines, source code, assets, and data in one project.
- Use a third-party engine or custom runtime without converting the project into an Editor engine project.
- Change the project's purpose and tooling as the work evolves.
- Add custom workflows and integrations without waiting for the core application to support every niche use case.

The project file tree remains the source of truth. Editor metadata should be portable, documented, optional where practical, and designed to coexist with ordinary project files.

## 3. One workspace, many connected studios

Editor should grow as a coherent environment rather than a collection of disconnected mini-apps. Studios are focused workspaces over the same project, asset library, and shared services.

Planned and evolving studios include:

- **Code Studio:** source editing, navigation, diagnostics, search, refactoring, and developer workflows.
- **Asset Studio:** browsing, inspecting, organizing, and preparing project assets.
- **3D Studio:** scene construction, viewport navigation, object transforms, modeling, and scene organization.
- **Materials Studio:** material authoring, shaders, textures, and visual node graphs.
- **Animation Studio:** timelines, keyframes, rigs, animation clips, and sequencing.
- **Game Studio:** optional 2D/3D game workflows, scene composition, input, physics, and playtesting.
- **Visual Design Studio:** interface layouts, visual composition, reusable components, and design systems.
- **Node / Procedural Studio:** visual logic, data flow, procedural generation, and custom graph tools.

The list is intentionally open-ended. Studios should share selection, assets, project settings, history where appropriate, and consistent interaction patterns. Work created in one studio should be reusable in another through clear, documented formats and conversion paths—not isolated in a silo.

For example, a creator might model an object in 3D Studio, author its material in Materials Studio, animate it in Animation Studio, use it in a game or simulation, and write supporting logic in Code Studio, all within one project.

## 4. Extensible by design

Editor cannot—and should not—reimplement every engine, language, framework, renderer, compiler, or creative tool. It should provide reliable foundations and integrate proven technologies where they fit.

The architecture should support:

- Runtime and execution adapters for different environments.
- Importers, exporters, asset processors, and format-specific tools.
- Studio extensions and optional plugins with clearly defined capabilities.
- Project-defined commands and workflows that can be delegated to an appropriate executor.
- Third-party engines, frameworks, libraries, and custom project conventions.
- Versioned, documented interfaces so extensions can evolve without destabilizing the core.

Extensions must be permission-aware. A plugin should receive only the access it needs, and users should be able to understand and control what it can read, write, execute, or connect to.

## 5. Browser-native, local-first

The browser is the primary platform, not merely a thin remote desktop. Editor should make thoughtful use of modern web capabilities while preserving a usable fallback for browsers that lack newer features.

The technology direction includes:

- WebGPU where available, with WebGL2 as an important graphics fallback.
- WebAssembly for portable computation and compatible toolchain ports.
- Web Workers for background processing and responsive interfaces.
- IndexedDB and the Origin Private File System for local project data and large assets.
- The File System Access API where supported, with clear alternatives where it is not.
- Web Audio, WebCodecs, and other browser media APIs when supported and appropriate.
- TypeScript and modular interfaces for maintainable application architecture.

Local-first means users should retain control of their work. Projects should be usable without requiring an account or mandatory cloud service. Cloud features, if added, should be optional and transparent. Editor should clearly distinguish browser-managed local storage, connected folders, imported copies, and remote services.

## 6. Execution: honest capabilities, multiple environments

Editing a project and executing its toolchain are different capabilities. A browser-hosted Editor can directly run suitable browser applications, sandboxed previews, and compatible WebAssembly workloads. It cannot silently turn a GitHub Pages website into a native operating-system shell or install arbitrary desktop toolchains.

The execution foundation now uses a shared adapter contract and runtime registry. Browser capability detection is non-invasive, and the WebAssembly foundation can compile and inspect modules without running guest code. The long-term execution model should support several explicit targets:

1. **Browser runtime:** safe previews and applications that run in the browser.
2. **WebAssembly runtime:** compatible compilers, interpreters, engines, and tools compiled for the web.
3. **Local executor:** an optional, user-installed companion that can run approved commands and access local toolchains with explicit permissions.
4. **Remote executor:** an optional remote build or compute environment for workloads that do not fit the browser or local device.
5. **External workflow:** documented commands and export paths for tools that users prefer to run independently.

Every execution target must disclose where code runs, what files and network resources it can access, and what permissions it has. Sandboxing, consent, resource limits, and clear failure messages are core product requirements. Editor must never imply that a command ran when it was only displayed or copied.

## 7. Product principles

These principles should guide design decisions and release planning:

1. **Freedom before templates.** Templates accelerate the first step; they do not define the limits of a project.
2. **Interoperability before silos.** Studios share projects and assets, and use documented formats wherever practical.
3. **Local ownership by default.** Users control their files and can understand where their data lives.
4. **Capability honesty.** Clearly label what works in-browser, what needs a local executor, and what needs remote infrastructure.
5. **Progressive power.** Keep the first experience approachable while allowing advanced workflows to grow without artificial ceilings.
6. **Composable architecture.** Prefer small, testable services and adapters over one tightly coupled monolith.
7. **Open-ended creation.** Do not assume every project is a game, every 3D scene is for a game, or every user is a programmer.
8. **Safety and user control.** Treat project code, extensions, file access, and execution as trust boundaries.
9. **Performance with graceful fallback.** Use hardware acceleration and background processing when available, but preserve usable alternatives.
10. **Useful releases over checkbox features.** Prioritize coherent workflows that work together over disconnected feature counts.

## 8. Long-term development direction

The roadmap is directional, not a rigid promise or a requirement to finish each stage before learning from users. Priorities may change as architecture and browser capabilities are tested.

| Stage | Direction | Intended outcome |
|---|---|---|
| Foundation | Universal project model | Projects remain flexible, portable collections of files, assets, and optional metadata. |
| Execution architecture | Runtime and executor adapters | Browser, WebAssembly, local, and remote execution targets are represented honestly and consistently. |
| Workspace architecture | Shared workspace and extension system | Studios use common project services and can be extended safely. |
| Workspace and extension foundation (0.15.0) | Layout profiles, command registry, extension manifests and permission-aware lifecycle contracts | Users can save studio layouts, discover core commands, and build against explicit extension APIs; external package isolation and installation remain future work. |
| Advanced 3D viewport (0.16.0) | Camera presets, framing, visibility controls, viewport diagnostics | 3D Studio gains efficient scene navigation and viewport inspection while retaining project-native scene data. |
| Mesh modeling foundation (0.17.0) | Editable polygon topology, mesh validation, and basic face extrusion | 3D Studio begins supporting editable mesh geometry alongside legacy primitives; component selection and broader modeling tools remain future work. |
| Materials and node editor (0.18.0) | Validated PBR material graph, live material controls, and saved node connections | Materials become project data and are editable through a small graph-based workflow; arbitrary shader authoring and free-form graph editing remain future work. |
| Animation and rigging foundations (0.19.0) | Validated transform tracks, keyframes, timeline playback, scrubbing, and interpolation | 3D objects can be animated through project-persisted clips; skeletal rigs, skinning, and bone constraints remain subsequent work. |
| Skeletal rigging foundations (0.20.0) | Three-bone starter rigs, normalized skin weights, pose editing, and bone animation tracks | Meshes can deform through a basic hierarchical skeleton; weight painting, arbitrary rig editing, IK, and constraints remain future work. |
| Advanced game runtime (0.21.0) | Non-blocking trigger volumes, overlap detection, collision enter/exit script hooks, and runtime overlap queries | 2D game scenes can react to pickups, hazards, checkpoints, and interaction zones without coupling trigger detection to blocking physics. |
| Visual design and UI construction (0.22.0) | Free-positioned interface canvas, layers, element inspector, responsive artboards, reusable component snapshots, color tokens, and HTML/CSS export | Interface prototypes are stored as portable project data and can be exported into editable web markup and styles. |
| Visual programming and node graphs (0.23.0) | Versioned typed data-flow graphs, reusable node definitions, validation, deterministic evaluation, and project persistence | A domain-neutral graph foundation can be reused by future materials, game logic, animation, and procedural workflows. |
| Advanced asset and resource management (0.24.0) | Project-local metadata, searchable tags, favorites, named collections, and dependency reference discovery | Assets become organized, searchable, and traceable resources shared across studios without changing original files. |
| Universal project interoperability (0.25.0) | Versioned project archive manifests, SHA-256 inventory verification, explicit archive migrations, and hardened ZIP import | Projects can move between Editor instances as portable, verifiable archives without overwriting existing work. |
| Extension ecosystem (0.26.0) | Local ZIP packages, opaque-origin iframe isolation, command registration, explicit network grants, and persistent lifecycle management | Users can install local extensions without giving package code direct access to Editor projects, storage, or the parent page. |
| 3D foundations | Advanced viewport and scene model | More capable scene navigation, organization, transforms, and reusable scene data. |
| Modeling | Mesh editing and modeling tools | Build and edit 3D assets directly where browser capabilities permit. |
| Materials | Materials and node editor | Author materials, shaders, and connected visual graphs. |
| Motion | Animation and rigging | Create reusable animation, timelines, and rig-driven workflows. |
| Interactive development | Advanced game and simulation workflows | Optional game-focused tools coexist with external engines and custom runtimes. |
| Design | Visual design and UI construction | Create interfaces and visual systems alongside code. |
| Procedural workflows | Visual programming and procedural tools | Connect logic and data visually while retaining code-based alternatives. |
| Ecosystem | Interoperability, extensions, and optimization | Improve import/export, plugin capabilities, performance, accessibility, and production readiness. |

## 9. How to judge a proposed feature

Before adding a major feature, ask:

- Does it help users create or manage a wider range of projects, or does it unnecessarily lock them into one workflow?
- Does it integrate with the shared project and asset model?
- Can users bring existing files and workflows into it?
- Is the browser/local/remote execution boundary clear?
- Are permissions, data ownership, and failure modes understandable?
- Does it create a reliable end-to-end workflow rather than a disconnected demo?
- Can the capability be extended without making the core brittle?

A feature that deepens one studio can be valuable, but it should strengthen the wider environment rather than turn Editor into a single-purpose application.

## 10. What success looks like

Editor succeeds when someone can arrive with an idea—not a prescribed project type—bring or create the files and assets they need, choose the right tools, move between connected creative and development workflows, and keep control of the result.

The ambition is not to claim that a browser can instantly replace every desktop application. It is to build a flexible, increasingly capable creation environment that uses the browser exceptionally well, integrates with the wider software ecosystem, and never confuses its current limitations with the limits of what users are allowed to make.

---

**North star:** One open, connected place to create almost anything—from software and games to 3D worlds, tools, simulations, and entirely new kinds of projects.
