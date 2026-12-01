import type { GameObjectKind, GameObjectRecord, GameSceneDocument } from '../core/types';

const STAGE_WIDTH = 960;
const STAGE_HEIGHT = 540;
const MAX_TILE_CELLS_PER_SCENE = 32768;

type LoadAsset = (path: string) => Promise<Blob>;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function objectDefaults(type: GameObjectKind, index: number): GameObjectRecord {
  const common = {
    id: crypto.randomUUID(), x: 130 + (index % 5) * 34, y: 110 + (index % 4) * 28,
    width: 160, height: 110, rotation: 0, opacity: 1, color: '#70a2ee', visible: true, locked: false,
    bodyType: 'none' as const, solid: false, controls: false, gravityScale: 1, moveSpeed: 260, jumpSpeed: 560,
    collisionShape: 'box' as const, collisionOffsetX: 0, collisionOffsetY: 0,
  };
  if (type === 'ellipse') return { ...common, name: `Ellipse ${index + 1}`, type };
  if (type === 'text') return { ...common, name: `Text ${index + 1}`, type, width: 260, height: 64, color: '#eef3ff', text: 'Double-click this idea into life', fontSize: 32 };
  if (type === 'sprite') return { ...common, name: `Sprite ${index + 1}`, type, width: 128, height: 128, color: '#ffffff', frameCount: 1, frameRate: 8 };
  if (type === 'tilemap') return { ...common, name: `Tilemap ${index + 1}`, type, x: 64, y: 64, width: 512, height: 320, tileSize: 32, tileColumns: 16, tileRows: 10, tiles: Array(160).fill(-1), tilePalette: ['#668b55', '#a7c77b', '#6d758a', '#b98156'] };
  return { ...common, name: `Rectangle ${index + 1}`, type };
}

function normalizeDocument(input: GameSceneDocument): GameSceneDocument {
  const objects = Array.isArray(input.objects) ? input.objects.filter((item): item is GameObjectRecord => Boolean(item && typeof item === 'object')).slice(0, 500).map((item, index) => ({
    ...objectDefaults('rectangle', index),
    ...item,
    id: typeof item.id === 'string' ? item.id : crypto.randomUUID(),
    name: typeof item.name === 'string' ? item.name.slice(0, 80) : `Object ${index + 1}`,
    type: (['rectangle', 'ellipse', 'text', 'sprite', 'tilemap'].includes(item.type) ? item.type : 'rectangle') as GameObjectKind,
    x: Number.isFinite(item.x) ? item.x : 0,
    y: Number.isFinite(item.y) ? item.y : 0,
    width: item.type === 'tilemap' ? clamp(Number.isFinite(item.tileSize) ? Math.round(item.tileSize!) : 32, 8, 128) * clamp(Number.isFinite(item.tileColumns) ? Math.round(item.tileColumns!) : 16, 1, 64) : clamp(Number.isFinite(item.width) ? item.width : 100, 1, 4096),
    height: item.type === 'tilemap' ? clamp(Number.isFinite(item.tileSize) ? Math.round(item.tileSize!) : 32, 8, 128) * clamp(Number.isFinite(item.tileRows) ? Math.round(item.tileRows!) : 10, 1, 64) : clamp(Number.isFinite(item.height) ? item.height : 100, 1, 4096),
    rotation: Number.isFinite(item.rotation) ? item.rotation : 0,
    opacity: clamp(Number.isFinite(item.opacity) ? item.opacity : 1, 0, 1),
    color: typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#70a2ee',
    visible: item.visible !== false,
    locked: item.locked === true,
    bodyType: (['none', 'static', 'dynamic'].includes(item.bodyType ?? '') ? item.bodyType : 'none') as GameObjectRecord['bodyType'],
    solid: item.solid === true,
    trigger: item.trigger === true,
    controls: item.controls === true,
    gravityScale: clamp(Number.isFinite(item.gravityScale) ? item.gravityScale! : 1, 0, 4),
    moveSpeed: clamp(Number.isFinite(item.moveSpeed) ? item.moveSpeed! : 260, 0, 2000),
    jumpSpeed: clamp(Number.isFinite(item.jumpSpeed) ? item.jumpSpeed! : 560, 0, 2000),
    scriptPath: typeof item.scriptPath === 'string' ? item.scriptPath.slice(0, 240) : undefined,
    frameWidth: clamp(Number.isFinite(item.frameWidth) ? item.frameWidth! : 0, 0, 4096),
    frameHeight: clamp(Number.isFinite(item.frameHeight) ? item.frameHeight! : 0, 0, 4096),
    frameCount: clamp(Number.isFinite(item.frameCount) ? Math.round(item.frameCount!) : 1, 1, 256),
    frameRate: clamp(Number.isFinite(item.frameRate) ? item.frameRate! : 8, 1, 60),
    tileSize: clamp(Number.isFinite(item.tileSize) ? Math.round(item.tileSize!) : 32, 8, 128),
    tileColumns: clamp(Number.isFinite(item.tileColumns) ? Math.round(item.tileColumns!) : 16, 1, 64),
    tileRows: clamp(Number.isFinite(item.tileRows) ? Math.round(item.tileRows!) : 10, 1, 64),
    tiles: Array.from({ length: Math.min(4096, clamp(Number.isFinite(item.tileColumns) ? Math.round(item.tileColumns!) : 16, 1, 64) * clamp(Number.isFinite(item.tileRows) ? Math.round(item.tileRows!) : 10, 1, 64)) }, (_, index) => Number.isInteger(item.tiles?.[index]) ? clamp(item.tiles![index], -1, 15) : -1),
    tilePalette: Array.isArray(item.tilePalette) ? item.tilePalette.slice(0, 16).map((color) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#668b55') : ['#668b55', '#a7c77b', '#6d758a', '#b98156'],
    collisionShape: (item.collisionShape === 'circle' ? 'circle' : 'box') as GameObjectRecord['collisionShape'],
    collisionWidth: Number.isFinite(item.collisionWidth) ? clamp(item.collisionWidth!, 1, 4096) : undefined,
    collisionHeight: Number.isFinite(item.collisionHeight) ? clamp(item.collisionHeight!, 1, 4096) : undefined,
    collisionOffsetX: clamp(Number.isFinite(item.collisionOffsetX) ? item.collisionOffsetX! : 0, -4096, 4096),
    collisionOffsetY: clamp(Number.isFinite(item.collisionOffsetY) ? item.collisionOffsetY! : 0, -4096, 4096),
  })) : [];
  const ids = new Set(objects.map((object) => object.id));
  const keyframes = Array.isArray(input.keyframes) ? input.keyframes
    .filter((keyframe) => Boolean(keyframe && typeof keyframe === 'object') && ids.has(keyframe.objectId) && Number.isFinite(keyframe.frame))
    .slice(0, 5000)
    .map((keyframe) => ({
      ...keyframe,
      id: typeof keyframe.id === 'string' ? keyframe.id : crypto.randomUUID(),
      frame: clamp(Math.round(keyframe.frame), 1, clamp(input.duration || 120, 1, 600)),
      x: Number.isFinite(keyframe.x) ? keyframe.x : 0,
      y: Number.isFinite(keyframe.y) ? keyframe.y : 0,
      rotation: Number.isFinite(keyframe.rotation) ? keyframe.rotation : 0,
      opacity: clamp(Number.isFinite(keyframe.opacity) ? keyframe.opacity : 1, 0, 1),
    })) : [];
  return {
    version: 1,
    width: clamp(Number.isFinite(input.width) ? Math.round(input.width) : STAGE_WIDTH, 160, 4096),
    height: clamp(Number.isFinite(input.height) ? Math.round(input.height) : STAGE_HEIGHT, 90, 4096),
    background: typeof input.background === 'string' && /^#[0-9a-f]{6}$/i.test(input.background) ? input.background : '#151d2e',
    fps: clamp(Number.isFinite(input.fps) ? Math.round(input.fps) : 24, 1, 60),
    duration: clamp(Number.isFinite(input.duration) ? Math.round(input.duration) : 120, 1, 600),
    objects,
    keyframes,
  };
}

/** A local-first 2D scene editor with a canvas stage, hierarchy, inspector and basic keyframe timeline. */
export class GameStudio {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly hierarchy: HTMLElement;
  private readonly inspector: HTMLElement;
  private readonly timeline: HTMLElement;
  private readonly frameRange: HTMLInputElement;
  private readonly frameLabel: HTMLElement;
  private readonly stageInfo: HTMLElement;
  private readonly abort = new AbortController();
  private readonly resizeObserver: ResizeObserver;
  private readonly imageUrls = new Map<string, string>();
  private readonly images = new Map<string, HTMLImageElement>();
  private document: GameSceneDocument;
  private selectedId?: string;
  private activeTile = 0;
  private tilePainting?: { objectId: string; pointerId: number };
  private currentFrame = 1;
  private dragging?: { id: string; offsetX: number; offsetY: number; moved: boolean };
  private timer = 0;
  private disposed = false;
  private readonly onCanvasPointerDown = (event: PointerEvent): void => this.handlePointerDown(event);

  constructor(
    host: HTMLElement,
    document: GameSceneDocument,
    private readonly onChange: (document: GameSceneDocument) => void,
    private readonly loadAsset: LoadAsset,
    private readonly listScripts: () => string[] = () => [],
  ) {
    this.document = normalizeDocument(document);
    this.root = host;
    host.innerHTML = `
      <div class="game-studio-layout">
        <aside class="game-hierarchy">
          <div class="game-panel-heading"><strong>HIERARCHY</strong><span id="game-object-count">0 objects</span></div>
          <div class="game-hierarchy-list" id="game-hierarchy-list"></div>
          <div class="game-hierarchy-footer">Drag objects on the stage to move them</div>
        </aside>
        <section class="game-center">
          <div class="game-stage-toolbar"><span>2D SCENE</span><span id="game-stage-info">960 × 540</span><label>Background <input type="color" id="game-background" aria-label="Scene background" /></label></div>
          <div class="game-stage-wrap"><canvas id="game-stage" aria-label="2D game scene editor canvas" tabindex="0"></canvas></div>
          <section class="game-timeline">
            <div class="game-timeline-toolbar"><strong>ANIMATION</strong><button class="tool-button" data-game-action="play">▶ Play</button><button class="tool-button" data-game-action="stop">Stop</button><button class="tool-button" data-game-action="add-keyframe">＋ Keyframe</button><label class="game-setting">Frames <input type="number" id="game-duration" min="1" max="600" value="120" /></label><label class="game-setting">FPS <input type="number" id="game-fps" min="1" max="60" value="24" /></label><span class="game-frame-readout" id="game-frame-label">Frame 1 / 120</span></div>
            <input class="game-frame-range" id="game-frame-range" type="range" min="1" max="120" value="1" aria-label="Animation timeline frame" />
            <div class="game-keyframe-list" id="game-keyframe-list"></div>
          </section>
        </section>
        <aside class="game-inspector"><div class="game-panel-heading"><strong>OBJECT PROPERTIES</strong></div><div id="game-inspector-content" class="game-inspector-content"></div></aside>
      </div>`;
    this.canvas = host.querySelector<HTMLCanvasElement>('#game-stage')!;
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('This browser could not create a 2D canvas context.');
    this.context = context;
    this.hierarchy = host.querySelector<HTMLElement>('#game-hierarchy-list')!;
    this.inspector = host.querySelector<HTMLElement>('#game-inspector-content')!;
    this.timeline = host.querySelector<HTMLElement>('#game-keyframe-list')!;
    this.frameRange = host.querySelector<HTMLInputElement>('#game-frame-range')!;
    this.frameLabel = host.querySelector<HTMLElement>('#game-frame-label')!;
    this.stageInfo = host.querySelector<HTMLElement>('#game-stage-info')!;
    const background = host.querySelector<HTMLInputElement>('#game-background')!;
    background.value = this.document.background;
    this.frameRange.max = String(this.document.duration);
    host.querySelector<HTMLInputElement>('#game-duration')!.value = String(this.document.duration);
    host.querySelector<HTMLInputElement>('#game-fps')!.value = String(this.document.fps);
    this.stageInfo.textContent = `${this.document.width} × ${this.document.height} · ${this.document.fps} FPS`;
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown, { signal: this.abort.signal });
    this.canvas.addEventListener('pointermove', this.handlePointerMove, { signal: this.abort.signal });
    this.canvas.addEventListener('pointerup', this.handlePointerUp, { signal: this.abort.signal });
    this.canvas.addEventListener('pointercancel', this.handlePointerUp, { signal: this.abort.signal });
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal: this.abort.signal });
    host.addEventListener('click', this.handleClick, { signal: this.abort.signal });
    host.addEventListener('change', this.handleChange, { signal: this.abort.signal });
    background.addEventListener('input', () => { this.document.background = background.value; this.draw(); this.emitChange(); }, { signal: this.abort.signal });
    this.frameRange.addEventListener('input', () => { this.stop(); this.currentFrame = Number(this.frameRange.value); this.renderTimeline(); this.renderInspector(); this.draw(); }, { signal: this.abort.signal });
    this.canvas.addEventListener('keydown', this.handleKeyDown, { signal: this.abort.signal });
    this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
    this.resizeObserver.observe(host.querySelector<HTMLElement>('.game-stage-wrap')!);
    this.resizeCanvas();
    this.renderAll();
    void this.loadAllSprites();
  }

  private get selected(): GameObjectRecord | undefined { return this.document.objects.find((object) => object.id === this.selectedId); }

  private snapshot(): GameSceneDocument {
    return { ...this.document, objects: this.document.objects.map((object) => ({ ...object, tiles: object.tiles ? [...object.tiles] : undefined, tilePalette: object.tilePalette ? [...object.tilePalette] : undefined })), keyframes: this.document.keyframes.map((keyframe) => ({ ...keyframe })) };
  }

  private emitChange(): void { if (!this.disposed) this.onChange(this.snapshot()); }

  private resizeCanvas(): void {
    if (this.disposed) return;
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    const width = Math.max(1, wrap.clientWidth - 32);
    const height = Math.max(1, wrap.clientHeight - 32);
    const scale = Math.min(width / this.document.width, height / this.document.height);
    this.canvas.style.width = `${Math.floor(this.document.width * scale)}px`;
    this.canvas.style.height = `${Math.floor(this.document.height * scale)}px`;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.document.width * ratio);
    this.canvas.height = Math.round(this.document.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.draw();
  }

  private effectiveObject(object: GameObjectRecord): GameObjectRecord {
    const frames = this.document.keyframes.filter((keyframe) => keyframe.objectId === object.id).sort((a, b) => a.frame - b.frame);
    if (!frames.length) return object;
    const left = [...frames].reverse().find((frame) => frame.frame <= this.currentFrame);
    const right = frames.find((frame) => frame.frame >= this.currentFrame);
    const start = left ?? { frame: 1, x: object.x, y: object.y, rotation: object.rotation, opacity: object.opacity };
    const end = right ?? start;
    const span = end.frame - start.frame;
    const amount = span > 0 ? clamp((this.currentFrame - start.frame) / span, 0, 1) : 0;
    return {
      ...object,
      x: start.x + (end.x - start.x) * amount,
      y: start.y + (end.y - start.y) * amount,
      rotation: start.rotation + (end.rotation - start.rotation) * amount,
      opacity: start.opacity + (end.opacity - start.opacity) * amount,
    };
  }

  private hitTest(x: number, y: number): GameObjectRecord | undefined {
    for (const object of [...this.document.objects].reverse()) {
      if (!object.visible) continue;
      const active = this.effectiveObject(object);
      const centerX = active.x + active.width / 2;
      const centerY = active.y + active.height / 2;
      const angle = -active.rotation * Math.PI / 180;
      const dx = x - centerX;
      const dy = y - centerY;
      const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
      const localY = dx * Math.sin(angle) + dy * Math.cos(angle);
      if (Math.abs(localX) <= active.width / 2 && Math.abs(localY) <= active.height / 2) return object;
    }
    return undefined;
  }

  private pointerPosition(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * this.document.width / rect.width, y: (event.clientY - rect.top) * this.document.height / rect.height };
  }

  private handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const point = this.pointerPosition(event);
    const hit = this.hitTest(point.x, point.y);
    if (hit?.type === 'tilemap' && this.activeTile !== -2) {
      this.select(hit.id);
      this.paintTileAt(hit, point.x, point.y);
      this.tilePainting = { objectId: hit.id, pointerId: event.pointerId };
      this.canvas.setPointerCapture(event.pointerId);
      return;
    }
    this.select(hit?.id);
    if (hit && !hit.locked) {
      const active = this.effectiveObject(hit);
      this.dragging = { id: hit.id, offsetX: point.x - active.x, offsetY: point.y - active.y, moved: false };
      this.canvas.setPointerCapture(event.pointerId);
    }
  }

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.tilePainting && this.tilePainting.pointerId === event.pointerId) {
      const object = this.document.objects.find((item) => item.id === this.tilePainting?.objectId);
      if (object?.type === 'tilemap') { const point = this.pointerPosition(event); this.paintTileAt(object, point.x, point.y); }
      return;
    }
    if (!this.dragging) return;
    const object = this.document.objects.find((item) => item.id === this.dragging?.id);
    if (!object) return;
    const point = this.pointerPosition(event);
    const nextX = clamp(point.x - this.dragging.offsetX, -object.width + 8, this.document.width - 8);
    const nextY = clamp(point.y - this.dragging.offsetY, -object.height + 8, this.document.height - 8);
    if (Math.abs(nextX - this.effectiveObject(object).x) + Math.abs(nextY - this.effectiveObject(object).y) < 0.01) return;
    this.dragging.moved = true;
    this.writeAnimated(object, { x: nextX, y: nextY });
    this.draw();
    this.renderInspector();
  };

  private handlePointerUp = (): void => {
    if (this.tilePainting) { this.tilePainting = undefined; this.emitChange(); return; }
    if (!this.dragging) return;
    const moved = this.dragging.moved;
    this.dragging = undefined;
    if (moved) this.emitChange();
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    if (target.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.deleteSelected(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); this.duplicateSelected(); }
    if (event.key === 'Escape') this.select(undefined);
  };

  private renderAll(): void { this.renderHierarchy(); this.renderInspector(); this.renderTimeline(); this.draw(); }

  private renderHierarchy(): void {
    const count = this.root.querySelector<HTMLElement>('#game-object-count');
    if (count) count.textContent = `${this.document.objects.length} object${this.document.objects.length === 1 ? '' : 's'}`;
    if (!this.document.objects.length) {
      this.hierarchy.innerHTML = '<div class="game-empty-list">No objects yet.<br />Add a shape, text, or sprite above.</div>';
      return;
    }
    this.hierarchy.innerHTML = this.document.objects.map((object) => `<div class="game-hierarchy-row${object.id === this.selectedId ? ' selected' : ''}" data-game-row="${object.id}"><button class="game-row-select" data-game-select="${object.id}" title="Select ${escapeHtml(object.name)}"><span class="game-row-kind">${object.type === 'rectangle' ? '▰' : object.type === 'ellipse' ? '●' : object.type === 'text' ? 'T' : object.type === 'tilemap' ? '▦' : '▧'}</span><span>${escapeHtml(object.name)}</span></button><button class="game-row-toggle${object.visible ? '' : ' muted'}" data-game-visibility="${object.id}" title="Toggle visibility">${object.visible ? '◉' : '○'}</button><button class="game-row-toggle${object.locked ? ' muted' : ''}" data-game-lock="${object.id}" title="Toggle lock">${object.locked ? '▣' : '□'}</button></div>`).join('');
  }

  private renderInspector(): void {
    const object = this.selected;
    if (!object) {
      this.inspector.innerHTML = '<div class="game-inspector-empty"><strong>No object selected</strong><span>Select an object in the hierarchy or on the scene.</span></div>';
      return;
    }
    const active = this.effectiveObject(object);
    const number = (label: string, property: string, value: number, step = 1) => `<label class="game-property-field"><span>${label}</span><input type="number" data-game-prop="${property}" value="${Number(value.toFixed(3))}" step="${step}" /></label>`;
    this.inspector.innerHTML = `<div class="game-selected-heading"><span class="game-row-kind">${object.type === 'text' ? 'T' : object.type === 'sprite' ? '▧' : object.type === 'tilemap' ? '▦' : '▰'}</span><strong>${escapeHtml(object.name)}</strong></div>
      <label class="game-property-field"><span>Name</span><input type="text" data-game-prop="name" maxlength="80" value="${escapeHtml(object.name)}" /></label>
      ${number('X', 'x', active.x)}${number('Y', 'y', active.y)}${object.type === 'tilemap' ? `<div class="game-asset-reference">Grid: ${object.tileColumns ?? 16} × ${object.tileRows ?? 10} tiles</div>` : `${number('Width', 'width', object.width)}${number('Height', 'height', object.height)}`}${number('Rotation °', 'rotation', active.rotation, 1)}${number('Opacity', 'opacity', active.opacity, 0.05)}
      ${object.type !== 'tilemap' ? `<label class="game-property-field"><span>Color</span><input type="color" data-game-prop="color" value="${object.color}" /></label>` : ''}
      ${object.type === 'text' ? `<label class="game-property-field"><span>Text</span><textarea data-game-prop="text" rows="3">${escapeHtml(object.text ?? '')}</textarea></label>${number('Font size', 'fontSize', object.fontSize ?? 32)}` : ''}
      ${object.type === 'sprite' ? `<div class="game-asset-reference">Image: <code>${escapeHtml(object.assetPath ?? 'Missing asset')}</code></div>${number('Frame width', 'frameWidth', object.frameWidth || 0)}${number('Frame height', 'frameHeight', object.frameHeight || 0)}${number('Frame count', 'frameCount', object.frameCount ?? 1)}${number('Frame rate', 'frameRate', object.frameRate ?? 8)}<div class="game-asset-reference">Set frame width/height to one cell of the sheet. Count and rate control looping playback.</div>` : ''}
      ${object.type === 'tilemap' ? this.renderTilemapInspector(object) : ''}
      <label class="game-property-field"><span>Body</span><select data-game-prop="bodyType"><option value="none" ${object.bodyType === 'none' || !object.bodyType ? 'selected' : ''}>None</option><option value="static" ${object.bodyType === 'static' ? 'selected' : ''}>Static</option><option value="dynamic" ${object.bodyType === 'dynamic' ? 'selected' : ''}>Dynamic</option></select></label>
      <label class="game-property-field"><span>Solid</span><input type="checkbox" data-game-prop="solid" ${object.solid ? 'checked' : ''} /></label>
      <label class="game-property-field"><span>Trigger volume</span><input type="checkbox" data-game-prop="trigger" ${object.trigger ? 'checked' : ''} /></label>
      <div class="game-asset-reference">Trigger volumes do not block movement. Scripts can listen for collisionEnter and collisionExit.</div>
      ${object.type !== 'tilemap' ? `<label class="game-property-field"><span>Collision</span><select data-game-prop="collisionShape"><option value="box" ${object.collisionShape !== 'circle' ? 'selected' : ''}>Box</option><option value="circle" ${object.collisionShape === 'circle' ? 'selected' : ''}>Circle</option></select></label>${object.bodyType !== 'none' ? `${number('Hitbox W', 'collisionWidth', object.collisionWidth ?? object.width)}${number('Hitbox H', 'collisionHeight', object.collisionHeight ?? object.height)}${number('Hitbox X', 'collisionOffsetX', object.collisionOffsetX ?? 0)}${number('Hitbox Y', 'collisionOffsetY', object.collisionOffsetY ?? 0)}` : ''}` : ''}
      ${object.bodyType === 'dynamic' ? `<label class="game-property-field"><span>Controls</span><input type="checkbox" data-game-prop="controls" ${object.controls ? 'checked' : ''} /></label>${number('Gravity ×', 'gravityScale', object.gravityScale ?? 1, 0.1)}${number('Move speed', 'moveSpeed', object.moveSpeed ?? 260)}${number('Jump speed', 'jumpSpeed', object.jumpSpeed ?? 560)}` : ''}
      <label class="game-property-field"><span>Script</span><select data-game-prop="scriptPath"><option value="">None</option>${(() => { const paths = this.listScripts(); if (object.scriptPath && !paths.includes(object.scriptPath)) paths.unshift(object.scriptPath); return paths.map((path) => `<option value="${escapeHtml(path)}" ${object.scriptPath === path ? 'selected' : ''}>${escapeHtml(path)}</option>`).join(''); })()}</select></label>
      <div class="game-inspector-actions"><button class="tool-button" data-game-action="duplicate">Duplicate</button><button class="danger-button" data-game-action="delete">Delete</button></div>`;
  }

  private renderTilemapInspector(object: GameObjectRecord): string {
    const palette = (object.tilePalette ?? ['#668b55', '#a7c77b', '#6d758a', '#b98156']).slice(0, 16);
    const buttons = palette.map((color, index) => `<button type="button" class="game-tile-swatch${this.activeTile === index ? ' selected' : ''}" data-game-tile="${index}" title="Paint tile ${index + 1}" style="--tile-color:${color}">${index + 1}</button>`).join('');
    return `<div class="game-tilemap-tools"><strong>Tile Palette</strong><div class="game-tile-palette">${buttons}<button type="button" class="game-tile-swatch game-tile-erase${this.activeTile === -1 ? ' selected' : ''}" data-game-tile="-1" title="Erase tile">×</button><button type="button" class="game-tile-swatch game-tile-select${this.activeTile === -2 ? ' selected' : ''}" data-game-tile="-2" title="Select/move tilemap">↖</button></div><span>Choose a tile, then drag on the canvas to paint. Use ↖ to move the map.</span></div>${`<label class="game-property-field"><span>Tile size</span><input type="number" data-game-prop="tileSize" min="8" max="128" step="1" value="${object.tileSize ?? 32}" /></label>`}`;
  }

  private paintTileAt(object: GameObjectRecord, x: number, y: number): void {
    const tileSize = clamp(object.tileSize ?? 32, 8, 128);
    const columns = clamp(object.tileColumns ?? 16, 1, 128);
    const rows = clamp(object.tileRows ?? 10, 1, 128);
    const column = Math.floor((x - object.x) / tileSize);
    const row = Math.floor((y - object.y) / tileSize);
    if (column < 0 || row < 0 || column >= columns || row >= rows) return;
    const index = row * columns + column;
    const tiles = object.tiles ?? (object.tiles = Array(columns * rows).fill(-1));
    if (tiles[index] === this.activeTile) return;
    tiles[index] = this.activeTile;
    this.draw();
  }

  private renderTimeline(): void {
    this.frameRange.max = String(this.document.duration);
    this.frameRange.value = String(this.currentFrame);
    this.frameLabel.textContent = `Frame ${this.currentFrame} / ${this.document.duration}`;
    const duration = this.root.querySelector<HTMLInputElement>('#game-duration');
    if (duration) duration.value = String(this.document.duration);
    const frames = this.document.keyframes.slice().sort((a, b) => a.frame - b.frame || a.objectId.localeCompare(b.objectId));
    this.timeline.innerHTML = frames.length ? frames.map((frame) => {
      const object = this.document.objects.find((item) => item.id === frame.objectId);
      return `<button class="game-keyframe-chip" data-game-frame="${frame.frame}" data-game-keyframe="${frame.id}" title="${escapeHtml(object?.name ?? 'Object')} · frame ${frame.frame}">${escapeHtml(object?.name ?? 'Object')} · ${frame.frame} <span data-game-remove-key="${frame.id}">×</span></button>`;
    }).join('') : '<span class="game-timeline-empty">Select an object and add a keyframe to animate it.</span>';
  }

  private draw(): void {
    if (this.disposed) return;
    const ctx = this.context;
    ctx.clearRect(0, 0, this.document.width, this.document.height);
    ctx.fillStyle = this.document.background;
    ctx.fillRect(0, 0, this.document.width, this.document.height);
    ctx.save();
    ctx.strokeStyle = '#ffffff12';
    ctx.lineWidth = 1;
    for (let x = 0; x <= this.document.width; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.document.height); ctx.stroke(); }
    for (let y = 0; y <= this.document.height; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.document.width, y); ctx.stroke(); }
    ctx.restore();
    let tileCellsDrawn = 0;
    for (const raw of this.document.objects) {
      if (!raw.visible) continue;
      const object = this.effectiveObject(raw);
      const centerX = object.x + object.width / 2;
      const centerY = object.y + object.height / 2;
      ctx.save();
      ctx.globalAlpha = object.opacity;
      ctx.translate(centerX, centerY);
      ctx.rotate(object.rotation * Math.PI / 180);
      if (object.type === 'tilemap') {
        const tileSize = clamp(object.tileSize ?? 32, 8, 128);
        const columns = clamp(object.tileColumns ?? Math.max(1, Math.floor(object.width / tileSize)), 1, 128);
        const rows = clamp(object.tileRows ?? Math.max(1, Math.floor(object.height / tileSize)), 1, 128);
        const tiles = object.tiles ?? []; const palette = object.tilePalette ?? ['#668b55', '#a7c77b', '#6d758a', '#b98156'];
        for (let row = 0; row < rows && tileCellsDrawn < MAX_TILE_CELLS_PER_SCENE; row++) for (let column = 0; column < columns && tileCellsDrawn < MAX_TILE_CELLS_PER_SCENE; column++) {
          tileCellsDrawn++;
          const tile = tiles[row * columns + column] ?? -1; if (tile < 0) continue;
          ctx.fillStyle = palette[tile] ?? palette[0] ?? '#668b55';
          ctx.fillRect(-object.width / 2 + column * tileSize, -object.height / 2 + row * tileSize, tileSize, tileSize);
          ctx.strokeStyle = '#10182055'; ctx.lineWidth = 1; ctx.strokeRect(-object.width / 2 + column * tileSize, -object.height / 2 + row * tileSize, tileSize, tileSize);
        }
      } else if (object.type === 'rectangle') {
        ctx.fillStyle = object.color;
        ctx.fillRect(-object.width / 2, -object.height / 2, object.width, object.height);
      } else if (object.type === 'ellipse') {
        ctx.fillStyle = object.color;
        ctx.beginPath(); ctx.ellipse(0, 0, object.width / 2, object.height / 2, 0, 0, Math.PI * 2); ctx.fill();
      } else if (object.type === 'text') {
        ctx.fillStyle = object.color;
        ctx.font = `600 ${object.fontSize ?? 32}px system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const lines = (object.text ?? '').split('\n').slice(0, 8);
        lines.forEach((line, index) => ctx.fillText(line.slice(0, 180), 0, (index - (lines.length - 1) / 2) * ((object.fontSize ?? 32) * 1.2), object.width));
      } else {
        const image = object.assetPath ? this.images.get(object.assetPath) : undefined;
        if (image?.complete && image.naturalWidth) {
          const frameWidth = object.frameWidth && object.frameWidth > 0 ? object.frameWidth : image.naturalWidth;
          const frameHeight = object.frameHeight && object.frameHeight > 0 ? object.frameHeight : image.naturalHeight;
          const columns = Math.max(1, Math.floor(image.naturalWidth / frameWidth));
          const availableFrames = Math.max(1, columns * Math.floor(image.naturalHeight / frameHeight));
          const count = clamp(object.frameCount ?? 1, 1, Math.min(256, availableFrames));
          const frameIndex = Math.floor(((this.currentFrame - 1) / this.document.fps) * (object.frameRate ?? 8)) % count;
          const sx = (frameIndex % columns) * frameWidth; const sy = Math.floor(frameIndex / columns) * frameHeight;
          ctx.drawImage(image, sx, sy, Math.min(frameWidth, image.naturalWidth - sx), Math.min(frameHeight, image.naturalHeight - sy), -object.width / 2, -object.height / 2, object.width, object.height);
        }
        else {
          ctx.fillStyle = '#33445f'; ctx.fillRect(-object.width / 2, -object.height / 2, object.width, object.height);
          ctx.strokeStyle = '#94acd6'; ctx.strokeRect(-object.width / 2 + 1, -object.height / 2 + 1, object.width - 2, object.height - 2);
          ctx.fillStyle = '#dbe7ff'; ctx.font = '13px system-ui'; ctx.textAlign = 'center'; ctx.fillText('Sprite', 0, 4);
        }
      }
      if (object.id === this.selectedId && object.bodyType !== 'none' && object.solid) {
        const hitWidth = object.collisionWidth ?? object.width;
        const hitHeight = object.collisionHeight ?? object.height;
        const hitX = -object.width / 2 + (object.collisionOffsetX ?? 0) + (object.width - hitWidth) / 2;
        const hitY = -object.height / 2 + (object.collisionOffsetY ?? 0) + (object.height - hitHeight) / 2;
        ctx.globalAlpha = 1; ctx.strokeStyle = '#ffcf70'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
        if (object.collisionShape === 'circle') { ctx.beginPath(); ctx.ellipse(hitX + hitWidth / 2, hitY + hitHeight / 2, Math.min(hitWidth, hitHeight) / 2, Math.min(hitWidth, hitHeight) / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
        else ctx.strokeRect(hitX, hitY, hitWidth, hitHeight);
        ctx.setLineDash([]);
      }
      if (object.id === this.selectedId) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#a9c5ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
        ctx.strokeRect(-object.width / 2 - 4, -object.height / 2 - 4, object.width + 8, object.height + 8);
        ctx.setLineDash([]);
        ctx.fillStyle = '#a9c5ff'; ctx.fillRect(object.width / 2 - 3, object.height / 2 - 3, 8, 8);
      }
      ctx.restore();
    }
  }

  private select(id?: string): void {
    this.selectedId = id;
    this.renderHierarchy();
    this.renderInspector();
    this.draw();
  }

  private writeAnimated(object: GameObjectRecord, values: Partial<Pick<GameObjectRecord, 'x' | 'y' | 'rotation' | 'opacity'>>): void {
    const effective = { ...this.effectiveObject(object), ...values };
    if (this.currentFrame <= 1) {
      object.x = effective.x; object.y = effective.y; object.rotation = effective.rotation; object.opacity = effective.opacity;
      const baseKey = this.document.keyframes.find((frame) => frame.objectId === object.id && frame.frame === 1);
      if (baseKey) Object.assign(baseKey, { x: object.x, y: object.y, rotation: object.rotation, opacity: object.opacity });
      return;
    }
    const frame = this.document.keyframes.find((item) => item.objectId === object.id && item.frame === this.currentFrame);
    const valuesForFrame = { x: effective.x, y: effective.y, rotation: effective.rotation, opacity: effective.opacity };
    if (frame) Object.assign(frame, valuesForFrame);
    else this.document.keyframes.push({ id: crypto.randomUUID(), objectId: object.id, frame: this.currentFrame, ...valuesForFrame });
  }

  private handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement;
    const selector = target.closest<HTMLElement>('[data-game-select]');
    if (selector?.dataset.gameSelect) { this.select(selector.dataset.gameSelect); return; }
    const visibility = target.closest<HTMLElement>('[data-game-visibility]');
    if (visibility?.dataset.gameVisibility) {
      const object = this.document.objects.find((item) => item.id === visibility.dataset.gameVisibility);
      if (object) { object.visible = !object.visible; this.renderAll(); this.emitChange(); }
      return;
    }
    const lock = target.closest<HTMLElement>('[data-game-lock]');
    if (lock?.dataset.gameLock) {
      const object = this.document.objects.find((item) => item.id === lock.dataset.gameLock);
      if (object) { object.locked = !object.locked; this.renderAll(); this.emitChange(); }
      return;
    }
    const tileButton = target.closest<HTMLElement>('[data-game-tile]');
    if (tileButton?.dataset.gameTile !== undefined) { this.activeTile = Number(tileButton.dataset.gameTile); this.renderInspector(); return; }
    const removeKey = target.closest<HTMLElement>('[data-game-remove-key]');
    if (removeKey?.dataset.gameRemoveKey) {
      this.document.keyframes = this.document.keyframes.filter((frame) => frame.id !== removeKey.dataset.gameRemoveKey);
      this.renderAll(); this.emitChange(); return;
    }
    const frameButton = target.closest<HTMLElement>('[data-game-frame]');
    if (frameButton?.dataset.gameFrame) { this.stop(); this.currentFrame = clamp(Number(frameButton.dataset.gameFrame), 1, this.document.duration); this.renderAll(); return; }
    const action = target.closest<HTMLElement>('[data-game-action]')?.dataset.gameAction;
    if (action === 'duplicate') this.duplicateSelected();
    else if (action === 'delete') this.deleteSelected();
    else if (action === 'add-keyframe') this.addKeyframe();
    else if (action === 'play') this.play();
    else if (action === 'stop') this.stop();
  };

  private handleChange = (event: Event): void => {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    const setting = target.id;
    if (setting === 'game-duration') {
      this.stop();
      this.document.duration = clamp(Math.round(Number(target.value) || 120), 1, 600);
      this.document.keyframes = this.document.keyframes.filter((frame) => frame.frame <= this.document.duration);
      this.currentFrame = clamp(this.currentFrame, 1, this.document.duration);
      this.renderTimeline(); this.emitChange(); return;
    }
    if (setting === 'game-fps') {
      this.stop();
      this.document.fps = clamp(Math.round(Number(target.value) || 24), 1, 60);
      target.value = String(this.document.fps);
      this.emitChange(); return;
    }
    const property = target.dataset.gameProp;
    const object = this.selected;
    if (!property || !object) return;
    if (property === 'name') object.name = target.value.trim().slice(0, 80) || object.name;
    else if (property === 'color') object.color = target.value;
    else if (property === 'text' && object.type === 'text') object.text = target.value.slice(0, 2000);
    else if (property === 'bodyType') object.bodyType = (['none', 'static', 'dynamic'].includes(target.value) ? target.value : 'none') as GameObjectRecord['bodyType'];
    else if (property === 'scriptPath') object.scriptPath = target.value || undefined;
    else if (property === 'collisionShape') object.collisionShape = target.value === 'circle' ? 'circle' : 'box';
    else if (property === 'solid' && target instanceof HTMLInputElement) object.solid = target.checked;
    else if (property === 'trigger' && target instanceof HTMLInputElement) object.trigger = target.checked;
    else if (property === 'controls' && target instanceof HTMLInputElement) object.controls = target.checked;
    else if (property === 'x' || property === 'y' || property === 'rotation' || property === 'opacity' || property === 'gravityScale' || property === 'moveSpeed' || property === 'jumpSpeed') {
      const value = Number(target.value);
      if (!Number.isFinite(value)) return;
      const normalized = property === 'opacity' ? clamp(value, 0, 1) : property === 'gravityScale' ? clamp(value, 0, 4) : property === 'moveSpeed' || property === 'jumpSpeed' ? clamp(value, 0, 2000) : value;
      if (property === 'gravityScale' || property === 'moveSpeed' || property === 'jumpSpeed') object[property] = normalized;
      else this.writeAnimated(object, { [property]: normalized });
    } else if (property === 'tileSize') {
      if (object.type !== 'tilemap') return;
      const nextSize = clamp(Math.round(Number(target.value) || 32), 8, 128);
      const columns = object.tileColumns ?? 16; const rows = object.tileRows ?? 10;
      object.tileSize = nextSize; object.width = columns * nextSize; object.height = rows * nextSize;
      this.renderAll(); this.emitChange(); return;
    } else if (property === 'width' || property === 'height' || property === 'fontSize' || property === 'frameWidth' || property === 'frameHeight' || property === 'frameCount' || property === 'frameRate' || property === 'collisionWidth' || property === 'collisionHeight' || property === 'collisionOffsetX' || property === 'collisionOffsetY') {
      const value = Number(target.value);
      if (!Number.isFinite(value)) return;
      const normalized = property === 'frameCount' ? clamp(Math.round(value), 1, 256) : property === 'frameRate' ? clamp(value, 1, 60) : property === 'frameWidth' || property === 'frameHeight' ? clamp(Math.round(value), 0, 4096) : property === 'collisionOffsetX' || property === 'collisionOffsetY' ? clamp(value, -4096, 4096) : clamp(value, 1, property === 'fontSize' ? 256 : 4096);
      if (property === 'fontSize' && object.type === 'text') object.fontSize = normalized;
      else if (property === 'width') object.width = normalized;
      else if (property === 'height') object.height = normalized;
      else if (property === 'frameWidth' || property === 'frameHeight' || property === 'frameCount' || property === 'frameRate') object[property] = normalized;
      else if (property === 'collisionWidth' || property === 'collisionHeight' || property === 'collisionOffsetX' || property === 'collisionOffsetY') object[property] = normalized;
    }
    this.renderAll(); this.emitChange();
  };

  addObject(type: Exclude<GameObjectKind, 'sprite'>): void {
    const object = objectDefaults(type, this.document.objects.length);
    this.document.objects.push(object);
    this.select(object.id);
    this.emitChange();
  }

  async addSprite(path: string): Promise<void> {
    const object = objectDefaults('sprite', this.document.objects.length);
    object.name = path.split('/').at(-1)?.replace(/\.[^.]+$/, '') || 'Sprite';
    object.assetPath = path;
    this.document.objects.push(object);
    this.select(object.id);
    await this.loadSprite(path);
    this.renderAll();
    this.emitChange();
  }

  private async loadSprite(path: string): Promise<void> {
    if (this.images.has(path) || this.disposed) return;
    const blob = await this.loadAsset(path);
    if (this.disposed) return;
    const url = URL.createObjectURL(blob);
    const image = new Image();
    this.imageUrls.set(path, url);
    this.images.set(path, image);
    await new Promise<void>((resolve) => {
      image.onload = () => resolve();
      image.onerror = () => resolve();
      image.src = url;
    });
    if (!this.disposed) this.draw();
  }

  private async loadAllSprites(): Promise<void> {
    const paths = [...new Set(this.document.objects.filter((object) => object.type === 'sprite' && object.assetPath).map((object) => object.assetPath!))].slice(0, 100);
    await Promise.all(paths.map((path) => this.loadSprite(path).catch(() => undefined)));
  }

  duplicateSelected(): void {
    const object = this.selected;
    if (!object) return;
    const copy: GameObjectRecord = { ...object, id: crypto.randomUUID(), name: `${object.name} Copy`, x: object.x + 24, y: object.y + 24 };
    this.document.objects.push(copy);
    const frames = this.document.keyframes.filter((frame) => frame.objectId === object.id);
    this.document.keyframes.push(...frames.map((frame) => ({ ...frame, id: crypto.randomUUID(), objectId: copy.id, x: frame.x + 24, y: frame.y + 24 })));
    this.select(copy.id); this.emitChange();
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const id = this.selectedId;
    this.document.objects = this.document.objects.filter((object) => object.id !== id);
    this.document.keyframes = this.document.keyframes.filter((frame) => frame.objectId !== id);
    this.select(undefined); this.emitChange();
  }

  addKeyframe(): void {
    const object = this.selected;
    if (!object) return;
    const active = this.effectiveObject(object);
    const existing = this.document.keyframes.find((frame) => frame.objectId === object.id && frame.frame === this.currentFrame);
    const values = { x: active.x, y: active.y, rotation: active.rotation, opacity: active.opacity };
    if (existing) Object.assign(existing, values);
    else this.document.keyframes.push({ id: crypto.randomUUID(), objectId: object.id, frame: this.currentFrame, ...values });
    this.renderTimeline(); this.emitChange();
  }

  getDocument(): GameSceneDocument { return this.snapshot(); }

  refreshScriptOptions(): void { this.renderInspector(); }

  setActive(active: boolean): void {
    if (!active) this.stop();
    else this.resizeCanvas();
  }

  private play(): void {
    if (this.timer) return;
    const interval = 1000 / this.document.fps;
    this.timer = window.setInterval(() => {
      this.currentFrame = this.currentFrame >= this.document.duration ? 1 : this.currentFrame + 1;
      this.frameRange.value = String(this.currentFrame);
      this.renderTimeline(); this.draw();
    }, interval);
    const playButton = this.root.querySelector<HTMLButtonElement>('[data-game-action="play"]');
    if (playButton) playButton.textContent = 'Playing…';
  }

  private stop(): void {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
    const playButton = this.root.querySelector<HTMLButtonElement>('[data-game-action="play"]');
    if (playButton) playButton.textContent = '▶ Play';
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.abort.abort();
    this.resizeObserver.disconnect();
    for (const url of this.imageUrls.values()) URL.revokeObjectURL(url);
    this.imageUrls.clear(); this.images.clear();
    this.root.replaceChildren();
  }
}
