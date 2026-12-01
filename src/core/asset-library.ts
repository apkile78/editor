import type { ProjectFileRecord } from './types';

export interface AssetMetadata {
  tags: string[];
  favorite: boolean;
  description: string;
}

export interface AssetCollection {
  id: string;
  name: string;
  paths: string[];
}

export interface AssetLibraryDocument {
  version: 1;
  metadata: Record<string, AssetMetadata>;
  collections: AssetCollection[];
}

export function createAssetLibrary(): AssetLibraryDocument {
  return { version: 1, metadata: {}, collections: [] };
}

function cleanText(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function validateAssetLibrary(value: unknown): AssetLibraryDocument {
  if (!value || typeof value !== 'object') return createAssetLibrary();
  const source = value as Partial<AssetLibraryDocument>;
  if (source.version !== 1 || !source.metadata || typeof source.metadata !== 'object' || Array.isArray(source.metadata)) return createAssetLibrary();
  const metadata: Record<string, AssetMetadata> = {};
  for (const [path, raw] of Object.entries(source.metadata).slice(0, 10000)) {
    if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '__proto__' || part === 'constructor' || part === 'prototype') || !raw || typeof raw !== 'object') continue;
    const item = raw as Partial<AssetMetadata>;
    const tags = Array.isArray(item.tags)
      ? [...new Set(item.tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim().toLowerCase().slice(0, 32)).filter(Boolean))].slice(0, 24)
      : [];
    metadata[path] = {
      tags,
      favorite: item.favorite === true,
      description: cleanText(item.description, 1000),
    };
  }
  const collections: AssetCollection[] = Array.isArray(source.collections)
    ? source.collections.slice(0, 100).flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const item = raw as Partial<AssetCollection>;
      if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id)) return [];
      const name = cleanText(item.name, 64);
      if (!name) return [];
      const paths = Array.isArray(item.paths)
        ? [...new Set(item.paths.filter((path): path is string => typeof path === 'string' && !!path && !path.startsWith('/') && !path.split('/').includes('..')))].slice(0, 10000)
        : [];
      return [{ id: item.id, name, paths }];
    })
    : [];
  const ids = new Set<string>();
  return { version: 1, metadata, collections: collections.filter((item) => !ids.has(item.id) && Boolean(ids.add(item.id))) };
}

export function getAssetMetadata(library: AssetLibraryDocument, path: string): AssetMetadata {
  return library.metadata[path] ?? { tags: [], favorite: false, description: '' };
}

export function updateAssetMetadata(
  library: AssetLibraryDocument,
  path: string,
  patch: Partial<AssetMetadata>,
): AssetLibraryDocument {
  const current = getAssetMetadata(library, path);
  const next = validateAssetLibrary({
    ...library,
    metadata: { ...library.metadata, [path]: { ...current, ...patch } },
  });
  return next;
}

export interface AssetDependency {
  sourcePath: string;
  targetPath: string;
  kind: 'json-reference' | 'module-import' | 'url-reference';
}

/** Conservative project-local dependency discovery; external URLs are deliberately ignored. */
export function scanAssetDependencies(files: ProjectFileRecord[]): AssetDependency[] {
  const known = new Set(files.filter((file) => file.kind === 'file').map((file) => file.path));
  const dependencies: AssetDependency[] = [];
  const seen = new Set<string>();
  const add = (sourcePath: string, raw: string, kind: AssetDependency['kind']) => {
    if (!raw || raw.length > 2048 || /^(?:[a-z]+:|\/\/|#|data:|blob:)/i.test(raw)) return;
    let decoded = raw.split(/[?#]/, 1)[0].replaceAll('\\\\', '/');
    try { decoded = decodeURIComponent(decoded); } catch { /* Keep the original path. */ }
    const base = kind === 'module-import' || kind === 'url-reference' ? sourcePath.split('/').slice(0, -1) : [];
    const parts = [...(decoded.startsWith('/') ? [] : base)];
    for (const segment of decoded.replace(/^\//, '').split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..') { if (!parts.length) return; parts.pop(); }
      else parts.push(segment);
    }
    const targetPath = parts.join('/');
    if (!known.has(targetPath) || targetPath === sourcePath) return;
    const key = sourcePath + '\\0' + targetPath + '\\0' + kind;
    if (seen.has(key)) return;
    seen.add(key);
    dependencies.push({ sourcePath, targetPath, kind });
  };
  for (const file of files) {
    if (file.kind !== 'file' || file.path === '.editor/asset-library.json' || typeof file.content !== 'string' || file.content.length > 2_000_000) continue;
    const ext = file.path.split('.').pop()?.toLowerCase() ?? '';
    if (['json', 'scene', 'tscn', 'tres'].includes(ext)) {
      try {
        const visit = (value: unknown) => {
          if (typeof value === 'string') {
            if (known.has(value)) add(file.path, value, 'json-reference');
            else add(file.path, value, 'url-reference');
          } else if (Array.isArray(value)) value.forEach(visit);
          else if (value && typeof value === 'object') Object.values(value).forEach(visit);
        };
        visit(JSON.parse(file.content));
      } catch { /* Invalid or non-JSON documents are scanned by text patterns below. */ }
    }
    const pattern = /(?:\b(?:src|href|assetPath|texture|font|model|audio|video|url)\s*[:=]\s*['"]([^'"]+)['"]|\bimport\s*(?:[^'"]*?from\s*)?['"]([^'"]+)['"])/g;
    for (const match of file.content.matchAll(pattern)) add(file.path, match[1] ?? match[2] ?? '', match[2] ? 'module-import' : 'url-reference');
    const cssUrl = /\\burl\\(\\s*['\"]?([^'\")]+)['\"]?\\s*\\)/g;
    for (const match of file.content.matchAll(cssUrl)) add(file.path, match[1].trim(), 'url-reference');
  }
  return dependencies;
}
