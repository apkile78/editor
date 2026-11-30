import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { EditorView as View } from '@codemirror/view';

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
}, { dark: true });

export class CodeEditor {
  private view?: EditorView;
  private suppressChange = false;

  constructor(private readonly host: HTMLElement) {}

  open(path: string, content: string, onChange: (value: string) => void): void {
    this.destroy();
    this.view = new EditorView({
      doc: content,
      extensions: [basicSetup, keymap.of([indentWithTab]), languageFor(path), editorTheme, EditorView.updateListener.of((update) => {
        if (update.docChanged && !this.suppressChange) onChange(update.state.doc.toString());
      })],
      parent: this.host,
    });
  }

  focus(): void { this.view?.focus(); }

  replaceDocument(content: string): void {
    if (!this.view || this.view.state.doc.toString() === content) return;
    this.suppressChange = true;
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: content } });
    this.suppressChange = false;
  }

  destroy(): void {
    this.view?.destroy();
    this.view = undefined;
    this.host.replaceChildren();
  }
}
