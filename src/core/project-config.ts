import { getFile, getFiles, getProject, putFile, saveProject } from './storage';
import { loadProjectFile } from './projects';
import type { ProjectFileRecord, ProjectRecord, WorkspaceId } from './types';

export const PROJECT_CONFIG_PATH = '.editor/project.json';

export type ProjectKind = 'custom' | 'web' | 'game' | 'node' | 'python' | 'library' | 'api' | 'native' | 'engine' | 'data';
export type RuntimeTarget = 'browser' | 'wasm' | 'local' | 'remote' | 'none';
export type ProjectCommandTarget = 'browser' | 'wasm' | 'local' | 'remote';
export type BuiltInProjectAction = 'browser-preview' | 'game-playtest';

export interface ProjectCommand {
  id: 'build' | 'run' | 'test' | string;
  label: string;
  command: string;
  target: ProjectCommandTarget;
  action?: BuiltInProjectAction;
}

export interface ProjectConfig {
  schemaVersion: 1;
  kind: ProjectKind;
  description: string;
  primaryLanguage: string;
  languages: string[];
  frameworks: string[];
  runtimeTarget: RuntimeTarget;
  entryFile: string;
  commands: ProjectCommand[];
  defaultWorkspace: WorkspaceId;
  updatedAt: number;
}

const LANGUAGE_EXTENSIONS: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', cs: 'C#', cpp: 'C++', cc: 'C++', c: 'C', h: 'C/C++',
  rb: 'Ruby', php: 'PHP', lua: 'Lua', gd: 'GDScript', gml: 'GML', swift: 'Swift', kt: 'Kotlin', dart: 'Dart',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', sql: 'SQL', sh: 'Shell', ps1: 'PowerShell',
  glsl: 'GLSL', vert: 'GLSL', frag: 'GLSL', wgsl: 'WGSL', wasm: 'WebAssembly',
};

const DEFAULTS: Record<ProjectKind, Pick<ProjectConfig, 'description' | 'primaryLanguage' | 'languages' | 'frameworks' | 'runtimeTarget' | 'entryFile' | 'defaultWorkspace' | 'commands'>> = {
  custom: { description: 'A custom project. Add any files, languages, frameworks, and tools you need.', primaryLanguage: 'Auto-detect', languages: [], frameworks: [], runtimeTarget: 'none', entryFile: '', defaultWorkspace: 'code', commands: [] },
  web: { description: 'A browser-based application or website.', primaryLanguage: 'JavaScript', languages: ['HTML', 'CSS', 'JavaScript'], frameworks: [], runtimeTarget: 'browser', entryFile: 'index.html', defaultWorkspace: 'code', commands: [{ id: 'run', label: 'Run preview', command: 'Open the selected HTML entry in Editor Live Preview', target: 'browser', action: 'browser-preview' }] },
  game: { description: 'A game project. Editor Game Studio is an optional 2D scene tool; custom engines and frameworks are also supported.', primaryLanguage: 'JavaScript', languages: ['JavaScript'], frameworks: [], runtimeTarget: 'browser', entryFile: 'scenes/game.scene.json', defaultWorkspace: 'game', commands: [{ id: 'run', label: 'Playtest scene', command: 'Playtest the current 2D scene in Editor', target: 'browser', action: 'game-playtest' }] },
  node: { description: 'A Node.js application or service. Running commands requires a local or remote Node.js executor.', primaryLanguage: 'JavaScript', languages: ['JavaScript'], frameworks: [], runtimeTarget: 'local', entryFile: 'src/index.js', defaultWorkspace: 'code', commands: [{ id: 'install', label: 'Install dependencies', command: 'npm install', target: 'local' }, { id: 'check', label: 'Syntax check', command: 'npm run check', target: 'local' }, { id: 'run', label: 'Run', command: 'npm start', target: 'local' }, { id: 'test', label: 'Test', command: 'npm test', target: 'local' }] },
  python: { description: 'A Python application, script, or service. Running commands requires a Python executor.', primaryLanguage: 'Python', languages: ['Python'], frameworks: [], runtimeTarget: 'local', entryFile: 'main.py', defaultWorkspace: 'code', commands: [{ id: 'run', label: 'Run', command: 'python main.py', target: 'local' }, { id: 'test', label: 'Test', command: 'pytest', target: 'local' }] },
  library: { description: 'A reusable library or package.', primaryLanguage: 'Auto-detect', languages: [], frameworks: [], runtimeTarget: 'local', entryFile: 'src/', defaultWorkspace: 'code', commands: [{ id: 'build', label: 'Build', command: 'Configure a build command for this library', target: 'local' }, { id: 'test', label: 'Test', command: 'Configure a test command for this library', target: 'local' }] },
  api: { description: 'An API or backend service. Requires a server-side execution environment.', primaryLanguage: 'JavaScript', languages: ['JavaScript'], frameworks: [], runtimeTarget: 'local', entryFile: 'src/index.js', defaultWorkspace: 'code', commands: [{ id: 'run', label: 'Run API', command: 'Configure your API server command', target: 'local' }, { id: 'test', label: 'Test API', command: 'Configure your API test command', target: 'local' }] },
  native: { description: 'A native desktop, mobile, or system application. Requires a compatible external toolchain.', primaryLanguage: 'Auto-detect', languages: [], frameworks: [], runtimeTarget: 'local', entryFile: '', defaultWorkspace: 'code', commands: [{ id: 'build', label: 'Build', command: 'Configure the native build command', target: 'local' }] },
  engine: { description: 'A custom game engine, renderer, or simulation project.', primaryLanguage: 'Auto-detect', languages: [], frameworks: [], runtimeTarget: 'local', entryFile: '', defaultWorkspace: 'code', commands: [{ id: 'build', label: 'Build engine', command: 'Configure the engine build command', target: 'local' }, { id: 'run', label: 'Run', command: 'Configure the engine run command', target: 'local' }] },
  data: { description: 'A data, research, or analysis project.', primaryLanguage: 'Python', languages: ['Python', 'SQL'], frameworks: [], runtimeTarget: 'local', entryFile: '', defaultWorkspace: 'code', commands: [{ id: 'run', label: 'Run analysis', command: 'Configure your analysis command', target: 'local' }] },
};

function stringValue(value: unknown, fallback = '', max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

function listValue(value: unknown, maxItems = 30): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, 80)))].slice(0, maxItems);
}

function normalizeCommand(value: unknown): ProjectCommand | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  const id = stringValue(item.id, 'custom', 40);
  const target = item.target === 'browser' || item.target === 'wasm' || item.target === 'remote' ? item.target : 'local';
  const action = item.action === 'browser-preview' || item.action === 'game-playtest' ? item.action : undefined;
  return {
    id,
    label: stringValue(item.label, id || 'Command', 80),
    command: stringValue(item.command, '', 600),
    target,
    ...(action ? { action } : {}),
  };
}

export function defaultProjectConfig(kind: ProjectKind = 'custom', overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  const preset = DEFAULTS[kind] ?? DEFAULTS.custom;
  return {
    schemaVersion: 1,
    kind,
    ...preset,
    ...overrides,
    languages: overrides.languages ?? [...preset.languages],
    frameworks: overrides.frameworks ?? [...preset.frameworks],
    commands: overrides.commands ?? preset.commands.map((command) => ({ ...command })),
    updatedAt: Date.now(),
  };
}

export function validateProjectConfig(raw: unknown): ProjectConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Record<string, unknown>;
  if (data.schemaVersion !== 1) return undefined;
  const kind = (typeof data.kind === 'string' && Object.hasOwn(DEFAULTS, data.kind) ? data.kind : 'custom') as ProjectKind;
  const base = defaultProjectConfig(kind);
  const runtimeTarget: RuntimeTarget = ['browser', 'wasm', 'local', 'remote', 'none'].includes(String(data.runtimeTarget)) ? data.runtimeTarget as RuntimeTarget : base.runtimeTarget;
  const defaultWorkspace: WorkspaceId = ['code', 'assets', 'visual', 'game', 'model3d'].includes(String(data.defaultWorkspace)) ? data.defaultWorkspace as WorkspaceId : base.defaultWorkspace;
  const commands = Array.isArray(data.commands) ? data.commands.map(normalizeCommand).filter((item): item is ProjectCommand => Boolean(item)).slice(0, 20) : base.commands;
  return {
    schemaVersion: 1,
    kind,
    description: stringValue(data.description, base.description, 1000),
    primaryLanguage: stringValue(data.primaryLanguage, base.primaryLanguage, 80),
    languages: listValue(data.languages),
    frameworks: listValue(data.frameworks),
    runtimeTarget,
    entryFile: stringValue(data.entryFile, base.entryFile, 300).replaceAll('\\', '/').replace(/^\/+/, '').split('/').filter((part) => part && part !== '..' && part !== '.').join('/'),
    commands,
    defaultWorkspace,
    updatedAt: typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : Date.now(),
  };
}


function detectFrameworks(files: ProjectFileRecord[]): string[] {
  const found = new Set<string>();
  const packageFile = files.find((file) => file.kind === 'file' && file.path === 'package.json' && typeof file.content === 'string');
  if (packageFile && typeof packageFile.content === 'string') {
    try {
      const manifest = JSON.parse(packageFile.content) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
      const packages = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
      const known: Record<string, string> = {
        react: 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@angular/core': 'Angular',
        vite: 'Vite', webpack: 'Webpack', parcel: 'Parcel', express: 'Express', fastify: 'Fastify', '@nestjs/core': 'NestJS',
        three: 'Three.js', phaser: 'Phaser', 'pixi.js': 'PixiJS', '@babylonjs/core': 'Babylon.js',
        electron: 'Electron', 'tauri': 'Tauri', playwright: 'Playwright', vitest: 'Vitest', jest: 'Jest',
      };
      for (const [dependency, label] of Object.entries(known)) if (packages.has(dependency)) found.add(label);
    } catch { /* A partially edited package manifest should not stop project loading. */ }
  }
  const names = new Set(files.filter((file) => file.kind === 'file').map((file) => file.path.split('/').pop() ?? file.path));
  if (names.has('Cargo.toml')) found.add('Cargo');
  if (names.has('go.mod')) found.add('Go modules');
  if (names.has('pyproject.toml')) found.add('Python packaging');
  if (names.has('Dockerfile') || names.has('docker-compose.yml') || names.has('compose.yaml')) found.add('Docker');
  if (names.has('CMakeLists.txt')) found.add('CMake');
  return [...found].sort((a, b) => a.localeCompare(b));
}

export function inferProjectConfig(project: ProjectRecord, files: ProjectFileRecord[]): ProjectConfig {
  const paths = files.filter((file) => file.kind === 'file').map((file) => file.path);
  let kind: ProjectKind = 'custom';
  if (paths.includes('scenes/game.scene.json')) kind = 'game';
  else if (paths.includes('index.html')) kind = 'web';
  else if (paths.includes('package.json')) kind = 'node';
  else if (paths.some((path) => /(^|\/)Cargo\.toml$/i.test(path))) kind = 'native';
  else if (paths.some((path) => /(^|\/)go\.mod$/i.test(path))) kind = 'native';
  else if (paths.some((path) => /\.csproj$|\.sln$/i.test(path))) kind = 'native';
  else if (paths.includes('pyproject.toml') || paths.includes('main.py') || paths.some((path) => path.endsWith('.py'))) kind = 'python';
  else if (paths.includes('requirements.txt')) kind = 'python';
  else if (paths.includes('README.md')) kind = 'custom';

  const detected = new Set<string>();
  for (const path of paths) {
    const name = path.split('/').pop() ?? path;
    const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const language = LANGUAGE_EXTENSIONS[extension];
    if (language) detected.add(language);
    if (name === 'Dockerfile') detected.add('Dockerfile');
  }
  const config = defaultProjectConfig(kind, {
    description: `Detected ${kind} project “${project.name}”. Project files are not restricted to this classification.`,
    languages: [...detected].slice(0, 30),
    frameworks: detectFrameworks(files),
    primaryLanguage: [...detected][0] ?? DEFAULTS[kind].primaryLanguage,
    entryFile: paths.includes('index.html') ? 'index.html'
      : paths.includes('main.py') ? 'main.py'
        : paths.includes('src/main.js') ? 'src/main.js'
          : paths.includes('src/main.ts') ? 'src/main.ts'
            : paths.includes('src/main.rs') ? 'src/main.rs'
              : paths.includes('src/main.go') ? 'src/main.go'
                : paths.includes('src/index.ts') ? 'src/index.ts'
                  : paths.includes('src/index.js') ? 'src/index.js'
                    : paths.includes('main.go') ? 'main.go'
                      : DEFAULTS[kind].entryFile,
  });
  if (kind === 'custom') config.runtimeTarget = 'none';
  return config;
}

export async function loadProjectConfig(project: ProjectRecord, files?: ProjectFileRecord[]): Promise<ProjectConfig> {
  const currentFiles = files ?? await getFiles(project.id, { hydrate: false });
  let record = await getFile(project.id, PROJECT_CONFIG_PATH);
  if (record?.external) {
    try { record = await loadProjectFile(project.id, PROJECT_CONFIG_PATH); }
    catch { /* Without connected-folder permission, fall back to a file-derived profile. */ }
  }
  if (record && typeof record.content === 'string') {
    try {
      const parsed = validateProjectConfig(JSON.parse(record.content));
      if (parsed) {
        // Keep manifest metadata user-editable while augmenting it with languages
        // and frameworks visible in the current file tree.
        return {
          ...parsed,
          languages: [...new Set([...parsed.languages, ...detectLanguages(currentFiles)])].slice(0, 30),
          frameworks: [...new Set([...parsed.frameworks, ...detectFrameworks(currentFiles)])].slice(0, 30),
        };
      }
    } catch { /* Invalid manifests fall back to a profile inferred from current project files. */ }
  }
  return inferProjectConfig(project, currentFiles);
}

export async function saveProjectConfig(projectId: string, config: ProjectConfig): Promise<void> {
  const validated = validateProjectConfig({ ...config, updatedAt: Date.now() });
  if (!validated) throw new Error('Project configuration is invalid.');
  const content = `${JSON.stringify(validated, null, 2)}\n`;
  const existing = await getFile(projectId, PROJECT_CONFIG_PATH);
  const record: ProjectFileRecord = {
    projectId,
    path: PROJECT_CONFIG_PATH,
    kind: 'file',
    content,
    mimeType: 'application/json',
    size: new Blob([content]).size,
    updatedAt: Date.now(),
    ...(existing?.external ? { external: true } : {}),
    ...(existing?.externalSourcePath ? { externalSourcePath: existing.externalSourcePath } : {}),
    ...(existing?.externalBaseline ? { externalBaseline: existing.externalBaseline } : {}),
  };
  await putFile(record);
  const project = await getProject(projectId);
  if (project) await saveProject({ ...project, updatedAt: Date.now() });
}

export function detectLanguages(files: ProjectFileRecord[]): string[] {
  const found = new Set<string>();
  for (const file of files) {
    if (file.kind !== 'file') continue;
    const name = file.path.split('/').pop() ?? file.path;
    const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const language = LANGUAGE_EXTENSIONS[ext];
    if (language) found.add(language);
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

export function getProjectKindLabel(kind: ProjectKind): string {
  return ({ custom: 'Custom', web: 'Web application', game: 'Game', node: 'Node.js', python: 'Python', library: 'Library/package', api: 'API/backend', native: 'Native application', engine: 'Engine/simulation', data: 'Data/research' })[kind];
}

export function commandExecutionNote(command: ProjectCommand): string {
  if (command.action === 'browser-preview') return 'Runs in Editor’s isolated browser preview.';
  if (command.action === 'game-playtest') return 'Runs in Editor’s built-in 2D playtest.';
  if (command.target === 'browser') return 'Requires a browser executor or a supported in-page action.';
  if (command.target === 'wasm') return 'WebAssembly modules can be compiled in-browser; guest execution is not enabled yet.';
  if (command.target === 'local') return 'Requires a local executor with the listed tools installed.';
  if (command.target === 'remote') return 'Requires a remote build or execution service.';
  return 'No matching browser executor is connected yet. The command is saved as project metadata only.';
}
