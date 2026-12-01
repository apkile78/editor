import type { ImportedArchiveEntry } from './archive';

export const PROJECT_MANIFEST_PATH = '.editor/project-manifest.json';
export const PROJECT_ARCHIVE_FORMAT = 'editor-project';
export const PROJECT_ARCHIVE_VERSION = 1;
const MAX_ENTRIES = 10_000;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_FILE_BYTES = 128 * 1024 * 1024;

export interface ProjectArchiveManifest {
  format: typeof PROJECT_ARCHIVE_FORMAT;
  version: number;
  appVersion: string;
  projectName: string;
  exportedAt: string;
  files: Array<{ path: string; kind: 'file' | 'directory'; size: number; mimeType?: string; sha256?: string }>;
  requiredCapabilities: string[];
  extensions: Array<{ id: string; version: string }>;
}

export type ProjectArchiveMigration = (manifest: Record<string, unknown>) => Record<string, unknown>;
const archiveMigrations = new Map<number, { to: number; migrate: ProjectArchiveMigration }>();

/** Register one explicit, adjacent archive-format migration. Duplicate or skipped versions are rejected. */
export function registerProjectArchiveMigration(fromVersion: number, toVersion: number, migrate: ProjectArchiveMigration): void {
  if (!Number.isInteger(fromVersion) || !Number.isInteger(toVersion) || toVersion !== fromVersion + 1 || typeof migrate !== 'function') {
    throw new Error('Project archive migrations must advance exactly one integer version.');
  }
  if (archiveMigrations.has(fromVersion)) throw new Error('A project archive migration is already registered for version ' + fromVersion + '.');
  archiveMigrations.set(fromVersion, { to: toVersion, migrate });
}

registerProjectArchiveMigration(0, 1, (legacy) => ({
  format: PROJECT_ARCHIVE_FORMAT,
  version: 1,
  appVersion: typeof legacy.appVersion === 'string' ? legacy.appVersion : 'legacy',
  projectName: typeof legacy.projectName === 'string' ? legacy.projectName : typeof legacy.name === 'string' ? legacy.name : 'Imported project',
  exportedAt: typeof legacy.exportedAt === 'string' ? legacy.exportedAt : new Date(0).toISOString(),
  files: Array.isArray(legacy.files) ? legacy.files : Array.isArray(legacy.entries) ? legacy.entries : [],
  requiredCapabilities: Array.isArray(legacy.requiredCapabilities) ? legacy.requiredCapabilities : [],
  extensions: Array.isArray(legacy.extensions) ? legacy.extensions : [],
}));

function migrateProjectArchiveManifest(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Project archive manifest is malformed.');
  let current = { ...(input as Record<string, unknown>) };
  const initialVersion = current.version;
  if (!Number.isInteger(initialVersion) || (initialVersion as number) < 0) throw new Error('Project archive manifest has an invalid version.');
  if ((initialVersion as number) > PROJECT_ARCHIVE_VERSION) throw new Error('This project uses a newer archive format. Update Editor before importing it.');
  while ((current.version as number) < PROJECT_ARCHIVE_VERSION) {
    const migration = archiveMigrations.get(current.version as number);
    if (!migration) throw new Error('No safe migration is registered for project archive format v' + String(current.version) + '.');
    current = migration.migrate(current);
    if (current.version !== migration.to) throw new Error('A project archive migration returned an invalid version.');
  }
  return current;
}

export interface ValidatedProjectArchive {
  entries: ImportedArchiveEntry[];
  projectName?: string;
  legacy: boolean;
  manifest?: ProjectArchiveManifest;
}

function safePath(input: string): string {
  if (typeof input !== 'string' || !input || input.length > 1024) throw new Error('Archive contains an empty or overlong path.');
  if (input.startsWith('/') || input.startsWith('\\') || /^[a-z]:/i.test(input) || input.includes('\0')) throw new Error('Unsafe archive path: ' + input);
  const normalized = input.replaceAll('\\', '/');
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) throw new Error('Unsafe archive path: ' + input);
  return parts.join('/');
}

async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function createProjectArchiveManifest(
  projectName: string,
  files: Array<{ path: string; kind: 'file' | 'directory'; content: string | Blob; mimeType?: string }>,
): Promise<ProjectArchiveManifest> {
  const inventory: ProjectArchiveManifest['files'] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const path = safePath(file.path);
    const folded = path.toLocaleLowerCase('en-US');
    if (seen.has(folded)) throw new Error('Project contains duplicate or case-colliding paths: ' + path);
    seen.add(folded);
    if (path === PROJECT_MANIFEST_PATH) continue;
    if (file.kind === 'directory') {
      inventory.push({ path, kind: 'directory', size: 0 });
      continue;
    }
    const blob = typeof file.content === 'string' ? new Blob([file.content]) : file.content;
    inventory.push({ path, kind: 'file', size: blob.size, mimeType: file.mimeType, sha256: await sha256(blob) });
  }
  for (const item of inventory) {
    const parts = item.path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (seen.has(parts.slice(0, index).join('/').toLocaleLowerCase('en-US')) &&
          inventory.some(parent => parent.path.toLocaleLowerCase('en-US') === parts.slice(0, index).join('/').toLocaleLowerCase('en-US') && parent.kind === 'file')) {
        throw new Error('Project path conflicts with a file: ' + parts.slice(0, index).join('/'));
      }
    }
  }
  inventory.sort((a, b) => a.path.localeCompare(b.path));
  return {
    format: PROJECT_ARCHIVE_FORMAT,
    version: PROJECT_ARCHIVE_VERSION,
    appVersion: '0.25.0',
    projectName: projectName.trim().slice(0, 80) || 'Imported project',
    exportedAt: new Date().toISOString(),
    files: inventory,
    requiredCapabilities: [],
    extensions: [],
  };
}

export async function validateProjectArchiveEntries(entries: ImportedArchiveEntry[]): Promise<ValidatedProjectArchive> {
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) throw new Error('Project archive exceeds the 10,000-entry safety limit.');
  const seen = new Map<string, 'file' | 'directory'>();
  let totalBytes = 0;
  const sanitized: ImportedArchiveEntry[] = [];
  for (const entry of entries) {
    const path = safePath(entry.path.replace(/\/$/, ''));
    if (path === PROJECT_MANIFEST_PATH && entry.directory) throw new Error('Project manifest path must be a file.');
    const folded = path.toLocaleLowerCase('en-US');
    if (seen.has(folded)) throw new Error('Archive contains duplicate or case-colliding paths: ' + path);
    seen.set(folded, entry.directory ? 'directory' : 'file');
    const blob = entry.directory ? undefined : entry.content ?? new Blob();
    if (blob) {
      if (blob.size > MAX_FILE_BYTES) throw new Error('Archive file exceeds the 128 MiB limit: ' + path);
      totalBytes += blob.size;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Archive exceeds the 512 MiB uncompressed safety limit.');
    }
    sanitized.push({ path, directory: entry.directory, ...(blob ? { content: blob } : {}) });
  }
  for (const path of seen.keys()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const parent = parts.slice(0, i).join('/').toLocaleLowerCase('en-US');
      if (seen.get(parent) === 'file') throw new Error('Archive path conflicts with a file: ' + parts.slice(0, i).join('/'));
    }
  }
  const manifestEntry = sanitized.find(entry => entry.path === PROJECT_MANIFEST_PATH && !entry.directory);
  if (!manifestEntry?.content) return { entries: sanitized, legacy: true };
  if (manifestEntry.content.size > 8 * 1024 * 1024) throw new Error('Project archive manifest exceeds the 8 MiB limit.');
  let raw: unknown;
  try { raw = JSON.parse(await manifestEntry.content.text()); }
  catch { throw new Error('Project archive manifest is not valid JSON.'); }
  if (!raw || typeof raw !== 'object') throw new Error('Project archive manifest is malformed.');
  const migrated = migrateProjectArchiveManifest(raw);
  const manifest = migrated as unknown as Partial<ProjectArchiveManifest>;
  if (manifest.format !== PROJECT_ARCHIVE_FORMAT || manifest.version !== PROJECT_ARCHIVE_VERSION) throw new Error('This ZIP is not a supported Editor project archive.');
  if (typeof manifest.projectName !== 'string' || !Array.isArray(manifest.files) || manifest.files.length > MAX_ENTRIES) throw new Error('Project archive manifest is incomplete.');
  const expected = new Map<string, ProjectArchiveManifest['files'][number]>();
  for (const item of manifest.files) {
    if (!item || typeof item !== 'object') throw new Error('Project archive manifest contains an invalid file record.');
    const path = safePath(item.path);
    const folded = path.toLocaleLowerCase('en-US');
    if (path === PROJECT_MANIFEST_PATH || expected.has(folded) || (item.kind !== 'file' && item.kind !== 'directory') || !Number.isSafeInteger(item.size) || item.size < 0) throw new Error('Project archive manifest contains an invalid file record.');
    expected.set(folded, item);
  }
  const actual = sanitized.filter(entry => entry.path !== PROJECT_MANIFEST_PATH);
  if (actual.length !== expected.size) throw new Error('Project archive contents do not match the manifest inventory.');
  for (const entry of actual) {
    const item = expected.get(entry.path.toLocaleLowerCase('en-US'));
    if (!item || (item.kind === 'directory') !== entry.directory) throw new Error('Project archive inventory mismatch: ' + entry.path);
    if (!entry.directory) {
      const blob = entry.content ?? new Blob();
      if (blob.size !== item.size || !item.sha256 || await sha256(blob) !== item.sha256) throw new Error('Project file failed its integrity check: ' + entry.path);
    }
  }
  return { entries: actual, projectName: manifest.projectName.slice(0, 80), legacy: false, manifest: manifest as ProjectArchiveManifest };
}
