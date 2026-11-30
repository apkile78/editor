/** Small, dependency-free .gitignore matcher for folder indexing. */
export interface IgnoreRule { pattern: string; negated: boolean; directoryOnly: boolean; anchored: boolean; hasSlash: boolean; }

export function parseIgnoreFile(contents: string): IgnoreRule[] {
  return contents.split(/\r?\n/).flatMap((raw) => {
    let line = raw.trim();
    if (!line || line.startsWith('#')) return [];
    let negated = false;
    if (line.startsWith('!')) { negated = true; line = line.slice(1); }
    if (!line) return [];
    const anchored = line.startsWith('/');
    if (anchored) line = line.slice(1);
    const directoryOnly = line.endsWith('/');
    if (directoryOnly) line = line.slice(0, -1);
    return [{ pattern: line, negated, directoryOnly, anchored, hasSlash: line.includes('/') }];
  });
}

function globRegex(pattern: string, matchAnySegment: boolean): RegExp {
  let escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('**/', '\u0000')
    .replaceAll('**', '.*')
    .replaceAll('*', '[^/]*')
    .replaceAll('?', '[^/]')
    .replaceAll('\u0000', '(?:.*/)?');
  if (matchAnySegment) escaped = `(?:.*/)?${escaped}`;
  return new RegExp(`^${escaped}$`);
}

export function isIgnoredPath(path: string, isDirectory: boolean, rules: IgnoreRule[]): boolean {
  const normalized = path.replaceAll('\\', '/').replace(/^\/+/, '');
  let ignored = false;
  for (const rule of rules) {
    const matcher = globRegex(rule.pattern, !rule.hasSlash && !rule.anchored);
    if (rule.directoryOnly && !isDirectory) continue;
    const candidates = rule.hasSlash || rule.anchored ? [normalized] : normalized.split('/');
    const matched = candidates.some((candidate) => matcher.test(candidate));
    if (!matched) continue;
    ignored = !rule.negated;
  }
  return ignored;
}
