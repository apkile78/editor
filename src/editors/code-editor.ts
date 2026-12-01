import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { autocompletion, type Completion, type CompletionContext, type CompletionSource } from '@codemirror/autocomplete';
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { syntaxTree } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { EditorView as View, type ViewUpdate } from '@codemirror/view';

export interface CodeProblem {
  from: number;
  to: number;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

interface CodeEditorCallbacks {
  onDiagnostics?: (problems: CodeProblem[]) => void;
  onCursorChange?: (line: number, column: number) => void;
  onRequestGoToLine?: () => void;
  onFormatDocument?: () => void;
}

function languageFor(path: string) {
  const extension = path.split('.').pop()?.toLowerCase();
  switch (extension) {
    case 'html': case 'htm': return html();
    case 'css': case 'scss': return css();
    case 'js': case 'mjs': case 'cjs': case 'ts': case 'tsx': case 'jsx': return javascript({ typescript: ['ts', 'tsx'].includes(extension), jsx: ['jsx', 'tsx'].includes(extension) });
    case 'json': case 'jsonc': return json();
    case 'md': case 'markdown': return markdown();
    case 'py': return python();
    case 'sql': return sql();
    case 'xml': case 'svg': return xml();
    case 'yaml': case 'yml': return yaml();
    default: return [];
  }
}

const completionSets: Record<string, Completion[]> = {
  js: [
    { label: 'console', type: 'variable', detail: 'Browser console' },
    { label: 'document', type: 'variable', detail: 'Current HTML document' },
    { label: 'window', type: 'variable', detail: 'Browser window' },
    { label: 'fetch', type: 'function', detail: 'Fetch a resource' },
    { label: 'localStorage', type: 'variable', detail: 'Browser storage (preview sandbox may restrict it)' },
    { label: 'setTimeout', type: 'function' }, { label: 'setInterval', type: 'function' },
    { label: 'Promise', type: 'class' }, { label: 'Array', type: 'class' }, { label: 'Object', type: 'class' },
    { label: 'async', type: 'keyword' }, { label: 'await', type: 'keyword' }, { label: 'const', type: 'keyword' },
    { label: 'let', type: 'keyword' }, { label: 'function', type: 'keyword' }, { label: 'return', type: 'keyword' },
    { label: 'import', type: 'keyword' }, { label: 'export', type: 'keyword' }, { label: 'try', type: 'keyword' },
    { label: 'catch', type: 'keyword' }, { label: 'throw', type: 'keyword' }, { label: 'class', type: 'keyword' },
  ],
  html: ['html', 'head', 'body', 'main', 'header', 'footer', 'nav', 'section', 'article', 'div', 'span', 'p', 'h1', 'h2', 'h3', 'button', 'input', 'label', 'form', 'a', 'img', 'script', 'style', 'link', 'meta', 'title', 'ul', 'ol', 'li', 'canvas'].map((label) => ({ label, type: 'class', detail: 'HTML element' })),
  css: ['display', 'position', 'width', 'height', 'min-width', 'max-width', 'margin', 'padding', 'border', 'border-radius', 'background', 'background-color', 'color', 'font', 'font-size', 'font-weight', 'line-height', 'gap', 'grid-template-columns', 'flex', 'align-items', 'justify-content', 'overflow', 'transform', 'transition', 'box-shadow', 'z-index'].map((label) => ({ label, type: 'property', detail: 'CSS property' })),
  py: ['print', 'len', 'range', 'enumerate', 'zip', 'dict', 'list', 'set', 'tuple', 'str', 'int', 'float', 'bool', 'None', 'True', 'False', 'def', 'class', 'return', 'import', 'from', 'as', 'with', 'try', 'except', 'finally', 'for', 'while', 'if', 'elif', 'else', 'lambda'].map((label) => ({ label, type: 'keyword' })),
  json: ['true', 'false', 'null'].map((label) => ({ label, type: 'keyword' })),
};

function completionSource(path: string): CompletionSource {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  const key = ['mjs', 'cjs', 'ts', 'tsx', 'jsx'].includes(extension) ? 'js' : extension === 'jsonc' ? 'json' : extension;
  const options = completionSets[key] ?? [];
  return (context: CompletionContext) => {
    const word = context.matchBefore(/[\w$-]*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    return { from: word.from, options, validFor: /^[\w$-]*$/ };
  };
}

function positionProblem(view: EditorView, from: number, to: number, severity: CodeProblem['severity'], message: string): CodeProblem {
  const safeFrom = Math.max(0, Math.min(from, view.state.doc.length));
  const line = view.state.doc.lineAt(safeFrom);
  return { from: safeFrom, to: Math.max(safeFrom, Math.min(to, view.state.doc.length)), line: line.number, column: safeFrom - line.from + 1, severity, message };
}

function lintDocument(view: EditorView, path: string, onDiagnostics?: (problems: CodeProblem[]) => void): Diagnostic[] {
  if (view.state.doc.length > 2 * 1024 * 1024) {
    onDiagnostics?.([]);
    return [];
  }
  const problems: CodeProblem[] = [];
  const seen = new Set<string>();
  const add = (problem: CodeProblem) => {
    const key = `${problem.from}:${problem.to}:${problem.message}`;
    if (!seen.has(key)) { seen.add(key); problems.push(problem); }
  };

  // Lezer parser error nodes provide lightweight, local syntax diagnostics for
  // the language modes already supported by CodeMirror. This is not type checking.
  const extension = path.split('.').pop()?.toLowerCase();
  const cursor = syntaxTree(view.state).cursor();
  do {
    if (extension !== 'json' && cursor.type.isError) {
      add(positionProblem(view, cursor.from, Math.max(cursor.to, cursor.from + 1), 'error', 'The parser found unexpected or incomplete syntax here.'));
    }
  } while (cursor.next());

  if (path.toLowerCase().endsWith('.json')) {
    try { JSON.parse(view.state.doc.toString()); }
    catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid JSON.';
      const position = /position\s+(\d+)/i.exec(message);
      const lineColumn = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message);
      let from = 0;
      if (position) from = Math.min(Number(position[1]), view.state.doc.length);
      else if (lineColumn) {
        const lineNumber = Math.max(1, Math.min(Number(lineColumn[1]), view.state.doc.lines));
        from = view.state.doc.line(lineNumber).from + Math.max(0, Number(lineColumn[2]) - 1);
      }
      add(positionProblem(view, from, Math.min(view.state.doc.length, from + 1), 'error', message));
    }
  }

  if (['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx'].includes(path.split('.').pop()?.toLowerCase() ?? '')) {
    const source = view.state.doc.toString();
    const codeToken = /(?:'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<![\w$.])debugger\b\s*;?/g;
    for (const match of source.matchAll(codeToken)) {
      if (!match[0].startsWith('debugger')) continue;
      const index = match.index ?? 0;
      add(positionProblem(view, index, index + match[0].length, 'warning', 'Remove the debugger statement before release.'));
      if (problems.length >= 100) break;
    }
  }

  onDiagnostics?.(problems);
  return problems.map((problem) => ({
    from: problem.from,
    to: problem.to,
    severity: problem.severity,
    message: problem.message,
    source: 'Editor syntax check',
  }));
}

const editorTheme = View.theme({
  '&': { height: '100%', color: '#dce4f2', backgroundColor: '#151922', fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65', overflow: 'auto' },
  '.cm-content': { caretColor: '#9ab8ff', padding: '14px 0 40px' },
  '.cm-gutters': { backgroundColor: '#151922', color: '#647089', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#1b2230' },
  '.cm-activeLineGutter': { backgroundColor: '#1b2230', color: '#aebbd2' },
  '.cm-selectionBackground, ::selection': { backgroundColor: '#334c70 !important' },
  '.cm-cursor': { borderLeftColor: '#a9c2ff' },
  '.cm-tooltip': { border: '1px solid #30394b', backgroundColor: '#1a202c', color: '#e4eaf5' },
  '.cm-panels': { backgroundColor: '#1a202c', color: '#e4eaf5' },
  '.cm-lintRange-error': { backgroundImage: 'none', borderBottom: '2px wavy #e17a83' },
  '.cm-lintRange-warning': { backgroundImage: 'none', borderBottom: '2px wavy #d6ad66' },
  '.cm-gutter-lint': { background: '#151922' },
}, { dark: true });

export class CodeEditor {
  private view?: EditorView;
  private suppressChange = false;
  private path = '';

  constructor(private readonly host: HTMLElement) {}

  open(path: string, content: string, onChange: (value: string) => void, callbacks: CodeEditorCallbacks = {}): void {
    this.destroy();
    this.path = path;
    const updateListener = EditorView.updateListener.of((update: ViewUpdate) => {
      if (update.docChanged && !this.suppressChange) onChange(update.state.doc.toString());
      if (update.selectionSet || update.docChanged) {
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        callbacks.onCursorChange?.(line.number, head - line.from + 1);
      }
    });
    const syntaxLinter = linter((view: EditorView) => lintDocument(view, path, callbacks.onDiagnostics), { delay: 400 });
    this.view = new EditorView({
      doc: content,
      extensions: [
        basicSetup,
        keymap.of([
          indentWithTab,
          { key: 'Mod-g', run: () => { callbacks.onRequestGoToLine?.(); return true; } },
          { key: 'Mod-Shift-i', run: () => { callbacks.onFormatDocument?.(); return true; } },
        ]),
        languageFor(path),
        autocompletion({ override: [completionSource(path)], activateOnTyping: true, maxRenderedOptions: 24 }),
        lintGutter(),
        syntaxLinter,
        editorTheme,
        updateListener,
      ],
      parent: this.host,
    });
    const line = this.view.state.doc.lineAt(this.view.state.selection.main.head);
    callbacks.onCursorChange?.(line.number, this.view.state.selection.main.head - line.from + 1);
  }

  focus(): void { this.view?.focus(); }
  requestMeasure(): void { this.view?.requestMeasure(); }
  get lineCount(): number { return this.view?.state.doc.lines ?? 1; }
  get documentText(): string { return this.view?.state.doc.toString() ?? ''; }

  replaceDocument(content: string, notify = false): void {
    if (!this.view || this.view.state.doc.toString() === content) return;
    this.suppressChange = !notify;
    const selection = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: content },
      selection: { anchor: Math.min(selection.anchor, content.length), head: Math.min(selection.head, content.length) },
    });
    this.suppressChange = false;
  }

  gotoLine(lineNumber: number): void {
    if (!this.view) return;
    const line = this.view.state.doc.line(Math.max(1, Math.min(this.view.state.doc.lines, Math.floor(lineNumber) || 1)));
    this.view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    this.view.focus();
  }

  formatDocument(): 'formatted' | 'unchanged' | 'unsupported' | 'invalid' {
    if (!this.view) return 'unsupported';
    const extension = this.path.split('.').pop()?.toLowerCase();
    if (!['json'].includes(extension ?? '')) return 'unsupported';
    try {
      const formatted = `${JSON.stringify(JSON.parse(this.view.state.doc.toString()), null, 2)}\n`;
      if (formatted === this.view.state.doc.toString()) return 'unchanged';
      this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: formatted } });
      return 'formatted';
    } catch { return 'invalid'; }
  }

  destroy(): void {
    this.view?.destroy();
    this.view = undefined;
    this.path = '';
    this.host.replaceChildren();
  }
}
