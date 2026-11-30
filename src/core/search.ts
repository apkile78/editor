import type { ProjectFileRecord } from './types';
import { getFile, getFiles } from './storage';
import { loadProjectFile, saveTextFile } from './projects';

export interface SearchOptions {
  query: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  include?: string;
  exclude?: string;
  maxFileBytes?: number;
  maxResults?: number;
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
  matchText: string;
}

function globToRegExp(glob: string): RegExp {
  const alternatives = glob.trim().split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const hasSlash = part.includes('/');
    let pattern = part.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replaceAll('**/', '\u0000')
      .replaceAll('**', '.*')
      .replaceAll('*', '[^/]*')
      .replaceAll('?', '[^/]')
      .replaceAll('\u0000', '(?:.*/)?');
    if (!hasSlash) pattern = `(?:.*/)?${pattern}`;
    return pattern;
  });
  return new RegExp(alternatives.length ? `^(?:${alternatives.join('|')})$` : '.*', 'i');
}

function makeMatcher(options: SearchOptions): RegExp {
  if (options.useRegex) {
    try { return new RegExp(options.query, options.caseSensitive ? 'g' : 'gi'); }
    catch (error) { throw new Error(error instanceof Error ? `Invalid regular expression: ${error.message}` : 'Invalid regular expression.'); }
  }
  const escaped = options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, options.caseSensitive ? 'g' : 'gi');
}

function isSearchable(file: ProjectFileRecord, maxBytes: number): boolean {
  if (file.kind !== 'file' || file.size > maxBytes) return false;
  if (file.mimeType.startsWith('image/') || file.mimeType.startsWith('audio/') || file.mimeType.startsWith('video/')) return false;
  return true;
}

export async function searchProject(projectId: string, options: SearchOptions, onProgress?: (done: number, total: number) => void): Promise<SearchMatch[]> {
  const query = options.query;
  if (!query) return [];
  const matcher = makeMatcher(options);
  const maxBytes = options.maxFileBytes ?? 2 * 1024 * 1024;
  const include = options.include ? globToRegExp(options.include) : undefined;
  const exclude = options.exclude ? globToRegExp(options.exclude) : undefined;
  const files = (await getFiles(projectId, { hydrate: false })).filter((file) => isSearchable(file, maxBytes) && (!include || include.test(file.path)) && (!exclude || !exclude.test(file.path)));
  const matches: SearchMatch[] = [];
  const maxResults = options.maxResults ?? 5000;
  for (let index = 0; index < files.length && matches.length < maxResults; index += 1) {
    const metadata = files[index];
    const file = metadata.external ? await loadProjectFile(projectId, metadata.path) : await getFile(projectId, metadata.path);
    if (!file || typeof file.content !== 'string') { onProgress?.(index + 1, files.length); continue; }
    const lines = file.content.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      matcher.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = matcher.exec(line)) !== null && matches.length < maxResults) {
        matches.push({ path: metadata.path, line: lineIndex + 1, column: match.index + 1, preview: line.trim().slice(0, 240), matchText: match[0] });
        if (match[0] === '') matcher.lastIndex += 1;
      }
    }
    onProgress?.(index + 1, files.length);
  }
  return matches;
}

export async function replaceInProject(projectId: string, options: SearchOptions & { replacement: string }): Promise<{ filesChanged: number; replacements: number }> {
  if (!options.query) return { filesChanged: 0, replacements: 0 };
  const matcher = makeMatcher(options);
  const maxBytes = options.maxFileBytes ?? 2 * 1024 * 1024;
  const include = options.include ? globToRegExp(options.include) : undefined;
  const exclude = options.exclude ? globToRegExp(options.exclude) : undefined;
  const files = (await getFiles(projectId, { hydrate: false })).filter((file) => isSearchable(file, maxBytes) && (!include || include.test(file.path)) && (!exclude || !exclude.test(file.path)));
  let filesChanged = 0;
  let replacements = 0;
  for (const metadata of files) {
    const file = metadata.external ? await loadProjectFile(projectId, metadata.path) : await getFile(projectId, metadata.path);
    if (!file || typeof file.content !== 'string') continue;
    matcher.lastIndex = 0;
    const count = [...file.content.matchAll(matcher)].length;
    matcher.lastIndex = 0;
    const next = file.content.replace(matcher, options.replacement);
    if (count) {
      await saveTextFile(projectId, metadata.path, next, file.content);
      filesChanged += 1;
      replacements += count;
    }
  }
  return { filesChanged, replacements };
}
