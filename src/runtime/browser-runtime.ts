export type RuntimeLogLevel = 'log' | 'info' | 'warn' | 'error';

export interface RuntimeLogMessage {
  level: RuntimeLogLevel;
  message: string;
  timestamp: number;
}

export interface RuntimeProjectFile {
  path: string;
  mimeType: string;
  content: string | Blob;
}

export interface RuntimeBuildResult {
  document: string;
  warnings: string[];
  entryPath: string;
  sourceBytes: number;
}

export interface RuntimeCapabilities {
  webAssembly: boolean;
  webGL2: boolean;
  webGPU: boolean;
  secureContext: boolean;
}

const MAX_PREVIEW_SOURCE_BYTES = 18 * 1024 * 1024;
const MAX_PREVIEW_FILES = 800;
const EXECUTABLE_EXTENSIONS = new Set(['js', 'mjs', 'cjs']);
const TEXT_MIME_FALLBACK = 'text/plain';

function extensionOf(path: string): string {
  return path.split('/').pop()?.split('.').pop()?.toLowerCase() ?? '';
}

function normalizeProjectPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length) parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

function splitReference(reference: string): { pathname: string; suffix: string } {
  const match = reference.match(/^([^?#]*)([?#].*)?$/);
  return { pathname: match?.[1] ?? reference, suffix: match?.[2] ?? '' };
}

function isRemoteReference(reference: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(reference) || reference.startsWith('//');
}

function resolveReference(reference: string, basePath: string): { path: string; suffix: string } | undefined {
  const trimmed = reference.trim();
  if (!trimmed || isRemoteReference(trimmed)) return undefined;
  const { pathname, suffix } = splitReference(trimmed);
  const baseDirectory = basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/') + 1) : '';
  let decodedPath = pathname;
  try { decodedPath = decodeURIComponent(pathname); } catch { /* Keep the literal path when a malformed escape is present. */ }
  const combined = decodedPath.startsWith('/') ? decodedPath.slice(1) : `${baseDirectory}${decodedPath}`;
  return { path: normalizeProjectPath(combined), suffix };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function encodeText(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

function dataUrl(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType || TEXT_MIME_FALLBACK};base64,${bytesToBase64(bytes)}`;
}

function scriptSafeText(source: string): string {
  // HTML's raw-text parser treats a literal closing script/style token as markup,
  // even when it appears inside a JS string. Escaping the slash preserves JS
  // string semantics and keeps the generated srcdoc structurally intact.
  return source.replace(/<\/script/gi, '<\\/script');
}

function styleSafeText(source: string): string {
  return source.replace(/<\/style/gi, '<\\/style');
}

function runtimeBridge(token: string, virtualBasePath: string, fileMap: Record<string, string>): string {
  const tokenLiteral = JSON.stringify(token);
  const baseLiteral = JSON.stringify(virtualBasePath);
  const mapLiteral = JSON.stringify(fileMap);
  return `(() => {
    const token = ${tokenLiteral};
    const assetMap = ${mapLiteral};
    const base = new URL(${baseLiteral}, 'https://editor.local/');
    let sent = 0;
    const describe = (value) => {
      let text;
      if (typeof value === 'string') text = value;
      else if (value instanceof Error) text = value.stack || value.message;
      else {
        try { const json = JSON.stringify(value); text = json === undefined ? String(value) : json; }
        catch { text = String(value); }
      }
      return text.length > 10000 ? text.slice(0, 10000) + '… [truncated]' : text;
    };
    const send = (level, args) => {
      if (sent >= 300) return;
      sent += 1;
      try { parent.postMessage({ __editorRuntimeToken: token, level, message: args.map(describe).join(' '), timestamp: Date.now() }, '*'); } catch {}
    };
    for (const level of ['log', 'info', 'warn', 'error']) {
      const original = console[level].bind(console);
      console[level] = (...args) => { original(...args); send(level, args); };
    }
    addEventListener('error', (event) => send('error', [event.message || 'Uncaught runtime error', event.filename ? event.filename + ':' + event.lineno : '']));
    addEventListener('unhandledrejection', (event) => send('error', ['Unhandled promise rejection:', event.reason]));
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      try {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const target = new URL(raw, base);
        if (target.origin === base.origin) {
          const key = decodeURIComponent(target.pathname.replace(/^\\//, ''));
          const mapped = assetMap[key];
          if (mapped) return nativeFetch(mapped, init);
        }
      } catch {}
      return nativeFetch(input, init);
    };
    Object.defineProperty(window, '__EDITOR_PREVIEW__', { value: Object.freeze({ isolated: true, localFetch: true }), configurable: false });
  })();`;
}

class PreviewDocumentBuilder {
  private readonly files = new Map<string, RuntimeProjectFile>();
  private readonly warnings: string[] = [];
  private readonly dataUrls = new Map<string, string>();
  private readonly cssCache = new Map<string, string>();
  private readonly moduleCache = new Map<string, string>();
  private fetchMapPromise?: Promise<Record<string, string>>;
  private readonly sourceBytes: number;

  constructor(files: RuntimeProjectFile[], private readonly token: string) {
    if (files.length > MAX_PREVIEW_FILES) throw new Error(`This project has ${files.length} files. Preview is limited to ${MAX_PREVIEW_FILES} indexed files to protect browser memory.`);
    let bytes = 0;
    for (const file of files) {
      if (this.files.has(file.path)) continue;
      this.files.set(file.path, file);
      bytes += typeof file.content === 'string' ? new TextEncoder().encode(file.content).byteLength : file.content.size;
    }
    this.sourceBytes = bytes;
    if (bytes > MAX_PREVIEW_SOURCE_BYTES) {
      throw new Error(`Preview source files total ${formatMiB(bytes)}. The current safety limit is ${formatMiB(MAX_PREVIEW_SOURCE_BYTES)}. Exclude large assets or build output and try again.`);
    }
  }

  async build(entryPath: string): Promise<RuntimeBuildResult> {
    const entry = this.files.get(entryPath);
    if (!entry || !/^text\/html$/i.test(entry.mimeType) && !['html', 'htm'].includes(extensionOf(entryPath))) {
      throw new Error(`HTML entry file “${entryPath}” could not be found.`);
    }
    const document = await this.buildHtml(entryPath, new Set());
    return { document, warnings: this.warnings, entryPath, sourceBytes: this.sourceBytes };
  }

  private async textFor(path: string): Promise<string> {
    const file = this.files.get(path);
    if (!file) throw new Error(`Project file not found: ${path}`);
    if (typeof file.content === 'string') return file.content;
    if (file.content.size > 5 * 1024 * 1024) throw new Error(`“${path}” is too large to load as executable text in the preview.`);
    return file.content.text();
  }

  private async bytesFor(path: string): Promise<Uint8Array> {
    const file = this.files.get(path);
    if (!file) throw new Error(`Project asset not found: ${path}`);
    if (typeof file.content === 'string') return new TextEncoder().encode(file.content);
    return new Uint8Array(await file.content.arrayBuffer());
  }

  private async dataUrlFor(path: string): Promise<string> {
    const cached = this.dataUrls.get(path);
    if (cached) return cached;
    const file = this.files.get(path);
    if (!file) throw new Error(`Project asset not found: ${path}`);
    const fallbackMimes: Record<string, string> = {
      html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
      woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
      mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', pdf: 'application/pdf',
    };
    const knownMime = fallbackMimes[extensionOf(path)] ?? TEXT_MIME_FALLBACK;
    const mime = !file.mimeType || file.mimeType === 'application/octet-stream' ? knownMime : file.mimeType;
    const uri = dataUrl(mime, await this.bytesFor(path));
    this.dataUrls.set(path, uri);
    return uri;
  }

  private async cssFor(path: string, stack = new Set<string>()): Promise<string> {
    const cached = this.cssCache.get(path);
    if (cached) return cached;
    if (stack.has(path)) throw new Error(`Circular CSS @import chain detected at “${path}”.`);
    const file = this.files.get(path);
    if (!file) throw new Error(`Stylesheet not found: ${path}`);
    if (extensionOf(path) !== 'css') throw new Error(`“${path}” is not plain CSS. SCSS/LESS need a build step before preview.`);
    const nextStack = new Set(stack).add(path);
    let css = await this.textFor(path);
    // Resolve @import before url() so imported stylesheets also get their own
    // relative asset references rewritten against their original file paths.
    css = await replaceAsync(css, /@import\s+(?:url\(\s*)?(?:(['"])([^'"]+)\1|([^\s)]+))\s*\)?\s*;/gi, async (whole, _quote: string, quotedReference: string, bareReference: string) => {
      const resolved = resolveReference(quotedReference ?? bareReference, path);
      if (!resolved) return whole;
      if (!this.files.has(resolved.path)) {
        this.warnings.push(`Missing imported stylesheet “${resolved.path}” referenced by “${path}”.`);
        return whole;
      }
      const imported = await this.cssFor(resolved.path, nextStack);
      return `@import url("data:text/css;base64,${encodeText(imported)}");`;
    });
    css = await replaceAsync(css, /url\(\s*(['"]?)([^'"\)]+)\1\s*\)/gi, async (whole, _quote: string, reference: string) => {
      const resolved = resolveReference(reference, path);
      if (!resolved) return whole;
      const target = this.files.get(resolved.path);
      if (!target) {
        this.warnings.push(`Missing CSS asset “${resolved.path}” referenced by “${path}”.`);
        return whole;
      }
      return `url("${await this.dataUrlFor(resolved.path)}${resolved.suffix}")`;
    });
    this.cssCache.set(path, css);
    return css;
  }

  private async moduleSource(path: string, stack = new Set<string>()): Promise<string> {
    const cached = this.moduleCache.get(path);
    if (cached) return cached;
    if (stack.has(path)) throw new Error(`Circular JavaScript module imports are not supported in the preview yet (“${path}”).`);
    const ext = extensionOf(path);
    if (ext === 'ts' || ext === 'tsx' || ext === 'jsx') throw new Error(`“${path}” uses ${ext.toUpperCase()}. Preview runs browser JavaScript; transpile this file to .js first.`);
    if (ext === 'json') return `export default ${JSON.stringify(JSON.parse(await this.textFor(path)))};`;
    if (!EXECUTABLE_EXTENSIONS.has(ext)) throw new Error(`“${path}” is not a browser JavaScript module.`);
    let source = await this.textFor(path);
    const nextStack = new Set(stack).add(path);
    const rewrite = async (specifier: string): Promise<string> => {
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
        this.warnings.push(`Bare package import “${specifier}” in “${path}” needs a browser bundle or import map.`);
        return specifier;
      }
      const resolved = resolveReference(specifier, path);
      if (!resolved || !this.files.has(resolved.path)) throw new Error(`Local JavaScript import “${specifier}” from “${path}” could not be found.`);
      const dependency = await this.moduleSource(resolved.path, nextStack);
      return `data:text/javascript;base64,${encodeText(dependency)}`;
    };
    source = await replaceAsync(source, /(\b(?:from\s*|import\s*)(["']))([^"']+)\2/g, async (_whole, prefix: string, quote: string, specifier: string) => `${prefix}${await rewrite(specifier)}${quote}`);
    source = await replaceAsync(source, /\bimport\(\s*(["'])([^"']+)\1\s*\)/g, async (_whole, quote: string, specifier: string) => `import(${quote}${await rewrite(specifier)}${quote})`);
    this.moduleCache.set(path, source);
    return source;
  }

  private async buildHtml(path: string, stack: Set<string>): Promise<string> {
    if (stack.has(path)) throw new Error(`Circular HTML page link encountered at “${path}”.`);
    const nextStack = new Set(stack).add(path);
    const html = await this.textFor(path);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (!doc.head) {
      const head = doc.createElement('head');
      doc.documentElement.insertBefore(head, doc.body);
    }
    const head = doc.head;

    // The preview is an opaque-origin sandbox. A strict frame boundary prevents
    // project scripts from reading Editor's IndexedDB, DOM, or storage APIs.
    for (const existing of [...doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')]) existing.remove();
    const csp = doc.createElement('meta');
    csp.httpEquiv = 'Content-Security-Policy';
    csp.content = "default-src data: blob: https: http:; script-src 'unsafe-inline' 'wasm-unsafe-eval' data: blob: https: http:; worker-src blob: data:; style-src 'unsafe-inline' data: blob: https: http:; img-src data: blob: https: http:; font-src data: blob: https: http:; media-src data: blob: https: http:; connect-src data: blob: https: http:; frame-src data: https: http:; object-src 'none'; base-uri 'none'; form-action 'none'";
    head.prepend(csp);

    for (const style of [...doc.querySelectorAll('style')]) {
      style.textContent = styleSafeText(await this.rewriteCssText(style.textContent ?? '', path));
    }
    for (const element of [...doc.querySelectorAll<HTMLElement>('[style]')]) {
      const inlineStyle = element.getAttribute('style');
      if (inlineStyle) element.setAttribute('style', await this.rewriteCssText(inlineStyle, path));
    }

    for (const link of [...doc.querySelectorAll<HTMLLinkElement>('link[href]')]) {
      const href = link.getAttribute('href') ?? '';
      const resolved = resolveReference(href, path);
      if (!resolved) continue;
      const target = this.files.get(resolved.path);
      if (!target) { this.warnings.push(`Missing linked file “${resolved.path}” from “${path}”.`); continue; }
      if ((link.rel || '').toLowerCase().split(/\s+/).includes('stylesheet')) {
        const css = await this.cssFor(resolved.path);
        link.href = `data:text/css;base64,${encodeText(css)}`;
      } else {
        link.href = await this.dataUrlFor(resolved.path);
      }
    }

    for (const script of [...doc.querySelectorAll<HTMLScriptElement>('script[src]')]) {
      const src = script.getAttribute('src') ?? '';
      const resolved = resolveReference(src, path);
      if (!resolved) continue; // Remote script references remain remote.
      const target = this.files.get(resolved.path);
      if (!target) { this.warnings.push(`Missing script “${resolved.path}” referenced by “${path}”.`); continue; }
      const scriptType = (script.getAttribute('type') ?? '').toLowerCase();
      const isModule = scriptType === 'module';
      if (isModule) {
        const module = await this.moduleSource(resolved.path);
        script.removeAttribute('src');
        script.textContent = scriptSafeText(module);
      } else if (!scriptType || ['text/javascript', 'application/javascript', 'module'].includes(scriptType)) {
        script.src = await this.dataUrlFor(resolved.path);
      } else {
        script.src = await this.dataUrlFor(resolved.path);
      }
    }

    for (const element of [...doc.querySelectorAll<HTMLElement>('[src], [poster], [data]')]) {
      if (element instanceof HTMLScriptElement || element instanceof HTMLLinkElement) continue;
      for (const attribute of ['src', 'poster', 'data']) {
        const reference = element.getAttribute(attribute);
        if (!reference) continue;
        const resolved = resolveReference(reference, path);
        if (!resolved) continue;
        if (!this.files.has(resolved.path)) { this.warnings.push(`Missing local resource “${resolved.path}” referenced by “${path}”.`); continue; }
        element.setAttribute(attribute, await this.dataUrlFor(resolved.path));
      }
    }

    for (const anchor of [...doc.querySelectorAll<HTMLAnchorElement>('a[href]')]) {
      const href = anchor.getAttribute('href') ?? '';
      const resolved = resolveReference(href, path);
      if (!resolved) continue;
      const target = this.files.get(resolved.path);
      if (!target) continue;
      if (['html', 'htm'].includes(extensionOf(resolved.path))) {
        try {
          const nested = await this.buildHtml(resolved.path, nextStack);
          anchor.href = `data:text/html;charset=utf-8,${encodeURIComponent(nested)}`;
          anchor.removeAttribute('target');
          anchor.rel = 'noopener noreferrer';
        } catch (error) {
          this.warnings.push(error instanceof Error ? error.message : `Could not prepare linked page “${resolved.path}”.`);
        }
      } else {
        anchor.href = `${await this.dataUrlFor(resolved.path)}${resolved.suffix}`;
        anchor.setAttribute('download', resolved.path.split('/').pop() ?? 'download');
      }
    }

    for (const element of [...doc.querySelectorAll<HTMLElement>('[srcset]')]) {
      const source = element.getAttribute('srcset');
      if (!source) continue;
      const candidates = source.split(',').map((candidate) => candidate.trim()).filter(Boolean);
      const rewritten: string[] = [];
      for (const candidate of candidates) {
        const [reference, descriptor] = candidate.split(/\s+/, 2);
        const resolved = resolveReference(reference, path);
        if (!resolved || !this.files.has(resolved.path)) { rewritten.push(candidate); continue; }
        rewritten.push(`${await this.dataUrlFor(resolved.path)}${descriptor ? ` ${descriptor}` : ''}`);
      }
      element.setAttribute('srcset', rewritten.join(', '));
    }

    const entryDirectory = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
    const bridge = doc.createElement('script');
    bridge.textContent = scriptSafeText(runtimeBridge(this.token, entryDirectory, await this.createFetchMap()));
    head.insertBefore(bridge, head.firstChild);

    return `<!doctype html>\n${doc.documentElement.outerHTML}`;
  }

  private async createFetchMap(): Promise<Record<string, string>> {
    this.fetchMapPromise ??= (async () => {
      const map: Record<string, string> = {};
      for (const [path, file] of this.files) {
        if (file.content instanceof Blob && file.content.size > 8 * 1024 * 1024) continue;
        try { map[path] = await this.dataUrlFor(path); }
        catch { /* An individual unreadable binary should not prevent the preview. */ }
      }
      return map;
    })();
    return this.fetchMapPromise;
  }

  private async rewriteCssText(css: string, basePath: string): Promise<string> {
    css = await replaceAsync(css, /@import\s+(?:url\(\s*)?(?:(['"])([^'"]+)\1|([^\s)]+))\s*\)?\s*;/gi, async (whole, _quote: string, quotedReference: string, bareReference: string) => {
      const resolved = resolveReference(quotedReference ?? bareReference, basePath);
      if (!resolved || !this.files.has(resolved.path)) return whole;
      const imported = await this.cssFor(resolved.path);
      return `@import url("data:text/css;base64,${encodeText(imported)}");`;
    });
    return replaceAsync(css, /url\(\s*(['"]?)([^'"\)]+)\1\s*\)/gi, async (whole, _quote: string, reference: string) => {
      const resolved = resolveReference(reference, basePath);
      if (!resolved || !this.files.has(resolved.path)) return whole;
      return `url("${await this.dataUrlFor(resolved.path)}${resolved.suffix}")`;
    });
  }
}

async function replaceAsync(
  source: string,
  expression: RegExp,
  replacer: (whole: string, ...groups: string[]) => Promise<string>,
): Promise<string> {
  const matches = [...source.matchAll(expression)];
  if (!matches.length) return source;
  let result = '';
  let cursor = 0;
  for (const match of matches) {
    const index = match.index ?? 0;
    result += source.slice(cursor, index);
    result += await replacer(match[0], ...match.slice(1));
    cursor = index + match[0].length;
  }
  return result + source.slice(cursor);
}

function formatMiB(bytes: number): string { return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`; }

export async function buildPreviewDocument(files: RuntimeProjectFile[], entryPath: string, token: string): Promise<RuntimeBuildResult> {
  const builder = new PreviewDocumentBuilder(files, token);
  return builder.build(entryPath);
}

export function checkRuntimeCapabilities(): RuntimeCapabilities {
  let webGL2 = false;
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    webGL2 = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { webGL2 = false; }
  return {
    webAssembly: typeof WebAssembly !== 'undefined',
    webGL2,
    webGPU: Boolean((navigator as Navigator & { gpu?: unknown }).gpu),
    secureContext: window.isSecureContext,
  };
}

export class BrowserRuntime {
  private iframe?: HTMLIFrameElement;
  private token = '';

  constructor(private readonly host: HTMLElement, private readonly onMessage: (message: RuntimeLogMessage) => void) {
    this.iframe = document.createElement('iframe');
    this.iframe.className = 'runtime-frame';
    this.iframe.title = 'Isolated project preview';
    this.iframe.setAttribute('sandbox', 'allow-scripts');
    this.iframe.setAttribute('referrerpolicy', 'no-referrer');
    this.iframe.setAttribute('loading', 'eager');
    this.host.replaceChildren(this.iframe);
    window.addEventListener('message', this.handleMessage);
  }

  private handleMessage = (event: MessageEvent): void => {
    if (!this.iframe || event.source !== this.iframe.contentWindow) return;
    const payload = event.data as Partial<RuntimeLogMessage> & { __editorRuntimeToken?: string };
    if (payload.__editorRuntimeToken !== this.token || !['log', 'info', 'warn', 'error'].includes(payload.level ?? '')) return;
    this.onMessage({
      level: payload.level as RuntimeLogLevel,
      message: String(payload.message ?? ''),
      timestamp: Number(payload.timestamp) || Date.now(),
    });
  };

  async run(files: RuntimeProjectFile[], entryPath: string): Promise<RuntimeBuildResult> {
    if (!this.iframe) throw new Error('The preview frame is not available.');
    this.token = crypto.randomUUID();
    const built = await buildPreviewDocument(files, entryPath, this.token);
    this.iframe.srcdoc = built.document;
    return built;
  }

  stop(): void {
    if (this.iframe) this.iframe.srcdoc = '<!doctype html><html><body></body></html>';
    this.token = crypto.randomUUID();
  }

  destroy(): void {
    window.removeEventListener('message', this.handleMessage);
    this.iframe?.remove();
    this.iframe = undefined;
  }
}
