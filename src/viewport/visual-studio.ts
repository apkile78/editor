export type VisualElementType = 'text' | 'button' | 'rectangle' | 'card' | 'image' | 'container';

export interface VisualElement {
  id: string;
  type: VisualElementType;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fill: string;
  color: string;
  fontSize: number;
  radius: number;
}

export interface VisualComponent {
  id: string;
  name: string;
  element: VisualElement;
}

export interface VisualDesignDocument {
  schemaVersion: 1;
  artboard: { width: number; height: number; name: string };
  elements: VisualElement[];
  components: VisualComponent[];
  tokens: { colors: string[] };
}

const PRESETS = [
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'Laptop', width: 1280, height: 800 },
  { name: 'Tablet', width: 834, height: 1112 },
  { name: 'Mobile', width: 390, height: 844 },
];

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const id = (): string => crypto.randomUUID();
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
const safeColor = (value: unknown, fallback: string): string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;

export function createDefaultVisualDesign(): VisualDesignDocument {
  return {
    schemaVersion: 1,
    artboard: { width: 1440, height: 900, name: 'Desktop' },
    elements: [
      { id: id(), type: 'text', name: 'Heading', x: 112, y: 112, width: 660, height: 82, text: 'Design something great.', fill: '#111827', color: '#f8fafc', fontSize: 42, radius: 0 },
      { id: id(), type: 'text', name: 'Description', x: 116, y: 210, width: 560, height: 70, text: 'A shared canvas for interface design and prototypes.', fill: '#111827', color: '#aebbd0', fontSize: 18, radius: 0 },
      { id: id(), type: 'button', name: 'Primary button', x: 116, y: 310, width: 190, height: 54, text: 'Get started', fill: '#8eaff0', color: '#101827', fontSize: 16, radius: 10 },
    ],
    components: [],
    tokens: { colors: ['#8eaff0', '#111827', '#f8fafc', '#aebbd0', '#273449'] },
  };
}

export function validateVisualDesign(raw: unknown): VisualDesignDocument | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Record<string, unknown>;
  if (value.schemaVersion !== 1 || !value.artboard || typeof value.artboard !== 'object' || !Array.isArray(value.elements)) return undefined;
  const artboard = value.artboard as Record<string, unknown>;
  const width = Number(artboard.width), height = Number(artboard.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 240 || height < 240 || width > 4096 || height > 4096) return undefined;
  const seenElementIds = new Set<string>();
  const elements = value.elements.slice(0, 500).map((rawElement): VisualElement | undefined => {
    if (!rawElement || typeof rawElement !== 'object') return undefined;
    const item = rawElement as Record<string, unknown>;
    if (typeof item.id !== 'string' || !['text', 'button', 'rectangle', 'card', 'image', 'container'].includes(String(item.type))) return undefined;
    const number = (key: string, fallback: number, min: number, max: number): number => clamp(Number.isFinite(Number(item[key])) ? Number(item[key]) : fallback, min, max);
    const baseId = item.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || id();
    const elementId = seenElementIds.has(baseId) ? id() : baseId;
    seenElementIds.add(elementId);
    return {
      id: elementId, type: item.type as VisualElementType,
      name: typeof item.name === 'string' ? item.name.slice(0, 100) : String(item.type),
      x: number('x', 0, 0, width), y: number('y', 0, 0, height),
      width: number('width', 180, 24, width), height: number('height', 56, 24, height),
      text: typeof item.text === 'string' ? item.text.slice(0, 2000) : '',
      fill: safeColor(item.fill, '#273449'), color: safeColor(item.color, '#f8fafc'),
      fontSize: number('fontSize', 16, 8, 96), radius: number('radius', 8, 0, 64),
    };
  }).filter((item): item is VisualElement => Boolean(item));
  const components = Array.isArray(value.components) ? value.components.slice(0, 100).flatMap((rawComponent) => {
    if (!rawComponent || typeof rawComponent !== 'object') return [];
    const component = rawComponent as Record<string, unknown>;
    const matchingElement = elements.find((item) => item.id === (component.element as Record<string, unknown> | undefined)?.id);
    const element = matchingElement ? structuredClone(matchingElement) : normalizeStandaloneElement(component.element, width, height);
    return typeof component.id === 'string' && element ? [{ id: component.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || id(), name: typeof component.name === 'string' ? component.name.slice(0, 100) : 'Component', element }] : [];
  }) : [];
  const rawTokens = value.tokens && typeof value.tokens === 'object' ? (value.tokens as Record<string, unknown>).colors : undefined;
  const colors = Array.isArray(rawTokens) ? rawTokens.filter((item): item is string => typeof item === 'string' && /^#[0-9a-f]{6}$/i.test(item)).slice(0, 24) : [];
  return { schemaVersion: 1, artboard: { width, height, name: typeof artboard.name === 'string' ? artboard.name.slice(0, 40) : 'Artboard' }, elements, components, tokens: { colors } };
}

function normalizeStandaloneElement(raw: unknown, width: number, height: number): VisualElement | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !['text', 'button', 'rectangle', 'card', 'image', 'container'].includes(String(item.type))) return undefined;
  return {
    id: item.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || id(), type: item.type as VisualElementType, name: String(item.name ?? item.type),
    x: clamp(Number(item.x) || 0, 0, width), y: clamp(Number(item.y) || 0, 0, height),
    width: clamp(Number(item.width) || 180, 24, width), height: clamp(Number(item.height) || 56, 24, height),
    text: String(item.text ?? ''), fill: safeColor(item.fill, '#273449'), color: safeColor(item.color, '#f8fafc'),
    fontSize: clamp(Number(item.fontSize) || 16, 8, 96), radius: clamp(Number(item.radius) || 8, 0, 64),
  };
}

/** Local-first interface design canvas. All edits are returned as a versioned project document. */
export class VisualStudio {
  private document: VisualDesignDocument;
  private selectedId?: string;
  private activePreset = 'Desktop';
  private readonly abort = new AbortController();
  private dragging?: { id: string; mode: 'move' | 'resize'; startX: number; startY: number; originX: number; originY: number; originWidth: number; originHeight: number; scaleX: number; scaleY: number };
  private readonly root: HTMLElement;

  constructor(host: HTMLElement, document: VisualDesignDocument, private readonly onChange: (document: VisualDesignDocument) => void, private readonly onExport: (html: string, css: string) => void) {
    this.root = host;
    this.document = validateVisualDesign(document) ?? createDefaultVisualDesign();
    this.activePreset = this.document.artboard.name;
    this.render();
    host.addEventListener('click', (event) => this.handleClick(event), { signal: this.abort.signal });
    host.addEventListener('input', (event) => this.handleInput(event), { signal: this.abort.signal });
    host.addEventListener('change', (event) => this.handleChange(event), { signal: this.abort.signal });
    host.addEventListener('pointerdown', (event) => this.handlePointerDown(event), { signal: this.abort.signal });
    window.addEventListener('pointermove', (event) => this.handlePointerMove(event), { signal: this.abort.signal });
    window.addEventListener('pointerup', () => this.handlePointerUp(), { signal: this.abort.signal });
  }

  dispose(): void { this.abort.abort(); }

  private selected(): VisualElement | undefined { return this.document.elements.find((item) => item.id === this.selectedId); }

  private commit(): void { this.onChange(structuredClone(this.document)); this.render(); }

  private render(): void {
    const selected = this.selected();
    const { width, height } = this.document.artboard;
    const elements = this.document.elements.map((item) => {
      const isSelected = item.id === this.selectedId;
      const left = item.x / width * 100, top = item.y / height * 100;
      const w = item.width / width * 100, h = item.height / height * 100;
      const tag = 'div';
      const text = item.type === 'image' ? 'Image placeholder' : escapeHtml(item.text || item.name);
      return `<${tag} class="visual-element visual-${item.type}${isSelected ? ' is-selected' : ''}" data-visual-element="${item.id}" style="left:${left}%;top:${top}%;width:${w}%;height:${h}%;background:${item.fill};color:${item.color};font-size:${item.fontSize}px;border-radius:${item.radius}px">${text}${isSelected ? '<span class="visual-resize-handle" aria-hidden="true"></span>' : ''}</${tag}>`;
    }).join('');
    const presetOptions = PRESETS.map((preset) => `<option value="${preset.name}" ${preset.name === this.activePreset ? 'selected' : ''}>${preset.name} · ${preset.width} × ${preset.height}</option>`).join('');
    this.root.innerHTML = `
      <div class="visual-studio">
        <aside class="visual-sidebar visual-layers">
          <div class="visual-panel-heading"><strong>LAYERS</strong><span>${this.document.elements.length}</span></div>
          <div class="visual-layer-list">${this.document.elements.map((item) => `<button class="visual-layer ${item.id === this.selectedId ? 'active' : ''}" data-visual-select="${item.id}"><span class="visual-layer-glyph">${item.type === 'text' ? 'T' : item.type === 'button' ? '▰' : '□'}</span><span>${escapeHtml(item.name)}</span></button>`).join('') || '<div class="visual-empty-note">Add an element to begin.</div>'}</div>
          <div class="visual-components"><div class="visual-panel-heading"><strong>COMPONENTS</strong><button data-visual-action="save-component" ${selected ? '' : 'disabled'}>＋</button></div>
            ${this.document.components.map((item) => `<button class="visual-component" data-visual-component="${item.id}">▧ ${escapeHtml(item.name)}</button>`).join('') || '<div class="visual-empty-note">Save a selected element to reuse it.</div>'}
          </div>
          <div class="visual-token-panel"><div class="visual-panel-heading"><strong>COLOR TOKENS</strong><button data-visual-action="add-token">＋</button></div><div class="visual-token-list">${this.document.tokens.colors.map((color) => `<button title="Apply ${color}" data-visual-token="${color}" style="background:${color}"></button>`).join('')}</div></div>
        </aside>
        <section class="visual-workspace">
          <div class="visual-toolbar">
            <div class="visual-add-tools">
              <button data-visual-add="text">＋ Text</button><button data-visual-add="button">＋ Button</button><button data-visual-add="rectangle">＋ Shape</button><button data-visual-add="card">＋ Card</button><button data-visual-add="container">＋ Container</button><button data-visual-add="image">＋ Image</button>
            </div>
            <label>Artboard <select data-visual-preset>${presetOptions}</select></label>
            <button class="visual-export" data-visual-action="export">Export HTML/CSS</button>
          </div>
          <div class="visual-canvas-scroll"><div class="visual-artboard" style="--visual-ratio:${width}/${height};width:min(100%,${width}px);aspect-ratio:${width}/${height};background:#111827">
            ${elements}
          </div></div>
          <div class="visual-status"><span>${this.document.artboard.name} · ${width} × ${height}</span><span>${this.document.elements.length} elements · Saved in this project</span></div>
        </section>
        <aside class="visual-sidebar visual-inspector">
          <div class="visual-panel-heading"><strong>DESIGN INSPECTOR</strong></div>
          ${selected ? this.renderInspector(selected) : '<div class="visual-empty-note">Select an element on the canvas or in Layers to edit its properties.</div>'}
        </aside>
      </div>`;
  }

  private renderInspector(item: VisualElement): string {
    const field = (label: string, key: string, value: number): string => `<label class="visual-field"><span>${label}</span><input type="number" min="0" data-visual-prop="${key}" value="${value}"></label>`;
    return `<div class="visual-inspector-content">
      <label class="visual-field"><span>Name</span><input type="text" data-visual-prop="name" value="${escapeHtml(item.name)}"></label>
      <label class="visual-field"><span>Text</span><textarea data-visual-prop="text" rows="3">${escapeHtml(item.text)}</textarea></label>
      <div class="visual-field-grid">${field('X','x',item.x)}${field('Y','y',item.y)}${field('Width','width',item.width)}${field('Height','height',item.height)}</div>
      <label class="visual-field"><span>Fill</span><input type="color" data-visual-prop="fill" value="${item.fill}"></label>
      <label class="visual-field"><span>Text color</span><input type="color" data-visual-prop="color" value="${item.color}"></label>
      <div class="visual-field-grid">${field('Font size','fontSize',item.fontSize)}${field('Corner radius','radius',item.radius)}</div>
      <div class="visual-inspector-actions"><button data-visual-action="move-up">Move up</button><button data-visual-action="move-down">Move down</button><button class="danger" data-visual-action="delete">Delete</button></div>
    </div>`;
  }

  private handleClick(event: Event): void {
    const target = event.target as HTMLElement;
    const add = target.closest<HTMLElement>('[data-visual-add]')?.dataset.visualAdd as VisualElementType | undefined;
    if (add) { this.addElement(add); return; }
    const layer = target.closest<HTMLElement>('[data-visual-select]')?.dataset.visualSelect;
    if (layer) { this.selectedId = layer; this.render(); return; }
    const component = target.closest<HTMLElement>('[data-visual-component]')?.dataset.visualComponent;
    if (component) { this.insertComponent(component); return; }
    const token = target.closest<HTMLElement>('[data-visual-token]')?.dataset.visualToken;
    if (token && this.selected()) { this.selected()!.fill = token; this.commit(); return; }
    const action = target.closest<HTMLElement>('[data-visual-action]')?.dataset.visualAction;
    if (!action) return;
    if (action === 'delete' && this.selectedId) { this.document.elements = this.document.elements.filter((item) => item.id !== this.selectedId); this.selectedId = undefined; this.commit(); }
    else if (action === 'move-up' || action === 'move-down') {
      const index = this.document.elements.findIndex((item) => item.id === this.selectedId);
      const next = index + (action === 'move-up' ? 1 : -1);
      if (index >= 0 && next >= 0 && next < this.document.elements.length) [this.document.elements[index], this.document.elements[next]] = [this.document.elements[next], this.document.elements[index]];
      this.commit();
    } else if (action === 'save-component') this.saveComponent();
    else if (action === 'add-token') { const color = window.prompt('Hex color token:', '#8eaff0'); if (color && /^#[0-9a-f]{6}$/i.test(color) && !this.document.tokens.colors.includes(color)) { this.document.tokens.colors.push(color); this.commit(); } }
    else if (action === 'export') { const result = this.exportDocument(); this.onExport(result.html, result.css); }
  }

  private addElement(type: VisualElementType): void {
    const defaults: Record<VisualElementType, Omit<VisualElement, 'id' | 'type'>> = {
      text: { name: 'Text', x: 80, y: 80, width: 320, height: 64, text: 'Your text', fill: '#111827', color: '#f8fafc', fontSize: 28, radius: 0 },
      button: { name: 'Button', x: 80, y: 80, width: 180, height: 52, text: 'Button', fill: '#8eaff0', color: '#101827', fontSize: 16, radius: 10 },
      rectangle: { name: 'Rectangle', x: 80, y: 80, width: 240, height: 140, text: '', fill: '#273449', color: '#f8fafc', fontSize: 16, radius: 4 },
      card: { name: 'Card', x: 80, y: 80, width: 300, height: 190, text: 'Card content', fill: '#273449', color: '#f8fafc', fontSize: 18, radius: 16 },
      container: { name: 'Container', x: 80, y: 80, width: 360, height: 220, text: 'Container', fill: '#1c293b', color: '#f8fafc', fontSize: 16, radius: 8 },
      image: { name: 'Image', x: 80, y: 80, width: 260, height: 160, text: '', fill: '#273449', color: '#f8fafc', fontSize: 16, radius: 8 },
    };
    const item: VisualElement = { id: id(), type, ...defaults[type] };
    this.document.elements.push(item); this.selectedId = item.id; this.commit();
  }

  private saveComponent(): void {
    const item = this.selected(); if (!item) return;
    const name = window.prompt('Reusable component name:', item.name); if (!name?.trim()) return;
    this.document.components.push({ id: id(), name: name.trim().slice(0, 100), element: structuredClone(item) });
    this.commit();
  }

  private insertComponent(componentId: string): void {
    const component = this.document.components.find((item) => item.id === componentId); if (!component) return;
    const copy = structuredClone(component.element); copy.id = id(); copy.name = `${component.name} instance`; copy.x = 80; copy.y = 80;
    this.document.elements.push(copy); this.selectedId = copy.id; this.commit();
  }

  private handleInput(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    const key = target.dataset.visualProp as keyof VisualElement | undefined;
    const item = this.selected(); if (!key || !item) return;
    if (key === 'name' || key === 'text') item[key] = target.value;
    else if (key === 'fill' || key === 'color') item[key] = safeColor(target.value, item[key]);
    else if (['x','y','width','height','fontSize','radius'].includes(key)) {
      const value = Number(target.value); if (Number.isFinite(value)) (item as unknown as Record<string, unknown>)[key] = value;
    }
    const layerLabel = this.root.querySelector<HTMLElement>(`[data-visual-select="${item.id}"] span:last-child`);
    if (layerLabel) layerLabel.textContent = item.name;
    const canvasItem = this.root.querySelector<HTMLElement>(`[data-visual-element="${item.id}"]`);
    if (canvasItem) {
      canvasItem.style.left = `${item.x / this.document.artboard.width * 100}%`;
      canvasItem.style.top = `${item.y / this.document.artboard.height * 100}%`;
      canvasItem.style.width = `${item.width / this.document.artboard.width * 100}%`;
      canvasItem.style.height = `${item.height / this.document.artboard.height * 100}%`;
      canvasItem.style.background = item.fill; canvasItem.style.color = item.color;
      canvasItem.style.fontSize = `${item.fontSize}px`; canvasItem.style.borderRadius = `${item.radius}px`;
      const resizeHandle = canvasItem.querySelector('.visual-resize-handle');
      canvasItem.textContent = item.type === 'image' ? 'Image placeholder' : item.text || item.name;
      if (resizeHandle) canvasItem.append(resizeHandle);
    }
    this.onChange(structuredClone(this.document));
  }

  private handleChange(event: Event): void {
    const target = event.target as HTMLSelectElement;
    if (!target.matches('[data-visual-preset]')) return;
    const preset = PRESETS.find((item) => item.name === target.value); if (!preset) return;
    const previous = this.document.artboard;
    const scaleX = preset.width / previous.width, scaleY = preset.height / previous.height;
    const scaleFont = Math.min(scaleX, scaleY);
    this.document.elements.forEach((item) => {
      item.x = clamp(item.x * scaleX, 0, preset.width - 24);
      item.y = clamp(item.y * scaleY, 0, preset.height - 24);
      item.width = clamp(item.width * scaleX, 24, preset.width - item.x);
      item.height = clamp(item.height * scaleY, 24, preset.height - item.y);
      item.fontSize = clamp(Math.round(item.fontSize * scaleFont), 8, 96);
    });
    this.document.artboard = { ...preset }; this.activePreset = preset.name;
    this.commit();
  }

  private handlePointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    const element = target.closest<HTMLElement>('[data-visual-element]'); if (!element) return;
    const item = this.document.elements.find((entry) => entry.id === element.dataset.visualElement); if (!item) return;
    this.selectedId = item.id;
    const rect = this.root.querySelector<HTMLElement>('.visual-artboard')!.getBoundingClientRect();
    const scaleX = this.document.artboard.width / rect.width;
    const scaleY = this.document.artboard.height / rect.height;
    const mode = target.closest('.visual-resize-handle') ? 'resize' : 'move';
    this.dragging = { id: item.id, mode, startX: event.clientX, startY: event.clientY, originX: item.x, originY: item.y, originWidth: item.width, originHeight: item.height, scaleX, scaleY };
    this.root.querySelectorAll('[data-visual-element]').forEach((node) => node.classList.toggle('is-selected', node === element));
  }

  private handlePointerMove(event: PointerEvent): void {
    if (!this.dragging) return;
    const drag = this.dragging;
    const item = this.document.elements.find((entry) => entry.id === drag.id); if (!item) return;
    const dx = (event.clientX - drag.startX) * drag.scaleX;
    const dy = (event.clientY - drag.startY) * drag.scaleY;
    if (drag.mode === 'resize') {
      item.width = clamp(drag.originWidth + dx, 24, this.document.artboard.width - item.x);
      item.height = clamp(drag.originHeight + dy, 24, this.document.artboard.height - item.y);
      const element = this.root.querySelector<HTMLElement>(`[data-visual-element="${item.id}"]`);
      if (element) { element.style.width = `${item.width / this.document.artboard.width * 100}%`; element.style.height = `${item.height / this.document.artboard.height * 100}%`; }
    } else {
      item.x = clamp(drag.originX + dx, 0, this.document.artboard.width - item.width);
      item.y = clamp(drag.originY + dy, 0, this.document.artboard.height - item.height);
      const element = this.root.querySelector<HTMLElement>(`[data-visual-element="${item.id}"]`);
      if (element) { element.style.left = `${item.x / this.document.artboard.width * 100}%`; element.style.top = `${item.y / this.document.artboard.height * 100}%`; }
    }
  }

  private handlePointerUp(): void { if (this.dragging) { this.dragging = undefined; this.commit(); } }

  private exportDocument(): { html: string; css: string } {
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(this.document.artboard.name)} design</title><link rel="stylesheet" href="style.css"></head>
<body><main class="artboard">${this.document.elements.map((item) => {
      const className = `element element-${item.type}`;
      const content = item.type === 'image' ? '<div class="image-placeholder">Image placeholder</div>' : escapeHtml(item.text || item.name);
      const tag = item.type === 'button' ? 'button' : 'div';
      return `<${tag} class="${className}" style="left:${item.x / this.document.artboard.width * 100}%;top:${item.y / this.document.artboard.height * 100}%;width:${item.width / this.document.artboard.width * 100}%;height:${item.height / this.document.artboard.height * 100}%;background:${item.fill};color:${item.color};font-size:${item.fontSize}px;border-radius:${item.radius}px">${content}</${tag}>`;
    }).join('')}</main></body></html>`;
    const css = `*{box-sizing:border-box}body{margin:0;background:#e8edf5;font-family:Inter,system-ui,sans-serif}.artboard{position:relative;width:min(100%,${this.document.artboard.width}px);aspect-ratio:${this.document.artboard.width}/${this.document.artboard.height};margin:0 auto;background:#111827;overflow:hidden}.element{position:absolute;display:flex;align-items:center;justify-content:flex-start;padding:12px;border:0;text-align:left;overflow:hidden}.element-button{justify-content:center;cursor:pointer}.image-placeholder{width:100%;height:100%;display:grid;place-items:center;background:#34445a;color:#fff}`;
    return { html, css };
  }
}
