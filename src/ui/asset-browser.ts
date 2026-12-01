import { AssetRegistry, type AssetCategory, type AssetDescriptor } from '../core/asset-registry';
import { createAssetLibrary, getAssetMetadata, scanAssetDependencies, updateAssetMetadata, validateAssetLibrary, type AssetLibraryDocument } from '../core/asset-library';
import type { ProjectFileRecord } from '../core/types';
import { AssetModelPreview } from '../viewport/asset-model-preview';

export type AssetFilter = 'all' | AssetCategory;

export interface AssetBrowserActions {
  loadFile(path: string): Promise<ProjectFileRecord>;
  openFile(path: string): Promise<void>;
  revealFile(path: string): void;
  renameFile(path: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  loadLibrary(): Promise<unknown | undefined>;
  saveLibrary(document: AssetLibraryDocument): Promise<void>;
}

function html(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function iconFor(category: AssetCategory): string {
  return ({ image: '▧', audio: '♫', video: '▶', model: '◇', shader: '⌘', font: 'Aa', script: 'JS', document: '▤', other: '·' })[category];
}

function blobFor(record: ProjectFileRecord): Blob {
  return record.content instanceof Blob
    ? record.content
    : new Blob([record.content], { type: record.mimeType || 'text/plain' });
}

function extension(path: string): string {
  return path.split('/').at(-1)?.split('.').at(-1)?.toLowerCase() ?? '';
}

function normalizeProjectPath(path: string): string | undefined {
  const parts: string[] = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

/** Shared, local-only asset browser with media previews and common project actions. */
export class AssetBrowser {
  private readonly search: HTMLInputElement;
  private readonly filter: HTMLSelectElement;
  private readonly count: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly collectionFilter: HTMLSelectElement;
  private library = createAssetLibrary();
  private libraryLoaded = false;
  private dependencies: ReturnType<typeof scanAssetDependencies> = [];
  private selectedPath?: string;
  private filterValue: AssetFilter = 'all';
  private query = '';
  private previewUrl?: string;
  private previewFont?: FontFace;
  private modelPreview?: AssetModelPreview;
  private loadToken = 0;
  private disposed = false;
  private readonly eventController = new AbortController();

  constructor(
    host: HTMLElement,
    private readonly registry: AssetRegistry,
    private readonly actions: AssetBrowserActions,
  ) {
    this.search = host.querySelector<HTMLInputElement>('#asset-search')!;
    this.filter = host.querySelector<HTMLSelectElement>('#asset-filter')!;
    this.count = host.querySelector<HTMLElement>('#asset-count')!;
    this.grid = host.querySelector<HTMLElement>('#asset-grid')!;
    this.detail = host.querySelector<HTMLElement>('#asset-detail')!;
    this.collectionFilter = host.querySelector<HTMLSelectElement>('#asset-collection-filter')!;
    this.collectionFilter.addEventListener('change', () => this.renderGrid(), { signal: this.eventController.signal });
    host.querySelector<HTMLElement>('.asset-library-toolbar')?.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-asset-library-action]');
      if (button?.dataset.assetLibraryAction === 'create-collection') this.createCollection();
    }, { signal: this.eventController.signal });
    this.query = this.search.value.trim().toLowerCase();
    this.filterValue = (this.filter.value || 'all') as AssetFilter;
    this.search.addEventListener('input', () => { this.query = this.search.value.trim().toLowerCase(); this.renderGrid(); }, { signal: this.eventController.signal });
    this.filter.addEventListener('change', () => { this.filterValue = this.filter.value as AssetFilter; this.renderGrid(); }, { signal: this.eventController.signal });
    this.grid.addEventListener('click', (event) => {
      const card = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-asset-path]');
      if (card?.dataset.assetPath) void this.select(card.dataset.assetPath);
    }, { signal: this.eventController.signal });
    this.detail.addEventListener('click', (event) => { void this.handleDetailAction(event); }, { signal: this.eventController.signal });
    this.renderGrid();
    this.renderEmptyDetail('Select an asset to preview it and inspect its details.');
  }

  async refresh(files?: ProjectFileRecord[]): Promise<void> {
    if (this.disposed) return;
    await this.registry.refresh(files);
    if (this.disposed) return;
    if (!this.libraryLoaded) {
      this.library = validateAssetLibrary(await this.actions.loadLibrary());
      this.libraryLoaded = true;
    }
    const entries = this.registry.list();
    const available = new Set(entries.map((item) => item.path));
    this.library.collections = this.library.collections.map((collection) => ({ ...collection, paths: collection.paths.filter((path) => available.has(path)) }));
    for (const path of Object.keys(this.library.metadata)) if (!available.has(path)) delete this.library.metadata[path];
    this.dependencies = scanAssetDependencies(files ?? []);
    this.renderCollectionFilter();
    if (this.selectedPath && !entries.some((item) => item.path === this.selectedPath)) {
      this.selectedPath = undefined;
      this.clearPreview();
      this.renderEmptyDetail('Select an asset to preview it and inspect its details.');
    } else if (this.selectedPath) {
      await this.select(this.selectedPath);
    }
    this.renderGrid();
  }

  private filteredAssets(): AssetDescriptor[] {
    const collection = this.collectionFilter.value || 'all';
    const collectionPaths = collection === 'all' || collection === 'favorites' ? undefined : new Set(this.library.collections.find((item) => item.id === collection)?.paths ?? []);
    return this.registry.list(this.filterValue === 'all' ? undefined : this.filterValue)
      .filter((asset) => collection !== 'favorites' || getAssetMetadata(this.library, asset.path).favorite)
      .filter((asset) => !collectionPaths || collectionPaths.has(asset.path))
      .filter((asset) => !this.query || `${asset.name} ${asset.path} ${asset.category} ${asset.mimeType} ${getAssetMetadata(this.library, asset.path).tags.join(' ')} ${getAssetMetadata(this.library, asset.path).description}`.toLowerCase().includes(this.query))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }

  private renderCollectionFilter(): void {
    const selected = this.collectionFilter.value || 'all';
    this.collectionFilter.innerHTML = '<option value="all">All assets</option><option value="favorites">★ Favorites</option>' + this.library.collections.map((item) => `<option value="${html(item.id)}">${html(item.name)}</option>`).join('');
    this.collectionFilter.value = [...this.collectionFilter.options].some((option) => option.value === selected) ? selected : 'all';
  }

  private createCollection(): void {
    const name = window.prompt('Name this asset collection:');
    if (!name?.trim()) return;
    const normalized = name.trim().slice(0, 64);
    if (this.library.collections.some((item) => item.name.toLocaleLowerCase() === normalized.toLocaleLowerCase())) { window.alert('A collection with that name already exists.'); return; }
    if (this.library.collections.length >= 100) { window.alert('The collection limit has been reached.'); return; }
    const collection = { id: crypto.randomUUID(), name: normalized, paths: this.selectedPath ? [this.selectedPath] : [] };
    this.library.collections.push(collection);
    this.collectionFilter.value = collection.id;
    this.renderCollectionFilter();
    void this.actions.saveLibrary(this.library);
    this.renderGrid();
  }

  private renderGrid(): void {
    const allCount = this.registry.list().length;
    const assets = this.filteredAssets();
    this.count.textContent = `${assets.length} shown · ${allCount} total`;
    if (!assets.length) {
      this.grid.innerHTML = '<div class="asset-empty-grid"><div class="asset-empty-icon">◈</div><strong>No matching assets</strong><span>Import images, audio, video, models, fonts, shaders, or project documents to see them here.</span></div>';
      return;
    }
    const limit = 400;
    this.grid.innerHTML = assets.slice(0, limit).map((asset) => `
      <button class="asset-card${asset.path === this.selectedPath ? ' selected' : ''}" data-asset-path="${html(asset.path)}" title="${html(asset.path)}">
        <span class="asset-card-icon ${asset.category}">${iconFor(asset.category)}</span>
        <span class="asset-card-main"><strong>${html(asset.name)}</strong><small>${html(asset.category)} · ${formatSize(asset.size)}</small><em>${html(asset.path)}</em></span>
      </button>`).join('') + (assets.length > limit ? `<div class="asset-grid-limit">Showing the first ${limit} assets. Use search or filters to narrow the list.</div>` : '');
  }

  private clearPreview(): void {
    this.loadToken += 1;
    this.modelPreview?.dispose();
    this.modelPreview = undefined;
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
    if (this.previewFont) document.fonts.delete(this.previewFont);
    this.previewFont = undefined;
  }

  private renderEmptyDetail(message: string): void {
    this.detail.innerHTML = `<div class="asset-detail-empty"><div class="asset-empty-icon">◈</div><strong>Asset preview</strong><span>${html(message)}</span></div>`;
  }

  private async select(path: string): Promise<void> {
    const descriptor = this.registry.get(path);
    if (!descriptor) return;
    this.selectedPath = path;
    this.renderGrid();
    this.clearPreview();
    const token = this.loadToken;
    this.detail.innerHTML = `<div class="asset-detail-loading"><span class="asset-card-icon ${descriptor.category}">${iconFor(descriptor.category)}</span><strong>${html(descriptor.name)}</strong><span>Loading preview…</span></div>`;
    try {
      const file = await this.actions.loadFile(path);
      if (this.disposed || token !== this.loadToken) return;
      await this.renderSelectedAsset(descriptor, file, token);
    } catch (error) {
      if (token !== this.loadToken) return;
      this.renderAssetError(descriptor, error instanceof Error ? error.message : 'The asset could not be loaded.');
    }
  }

  private async renderSelectedAsset(asset: AssetDescriptor, file: ProjectFileRecord, token: number): Promise<void> {
    const blob = blobFor(file);
    const ext = extension(file.path);
    const previewableModel = ['glb', 'gltf', 'obj', 'stl'].includes(ext);
    const downloadUrl = URL.createObjectURL(blob);
    this.previewUrl = downloadUrl;
    const path = html(asset.path);
    const metadata = getAssetMetadata(this.library, asset.path);
    const dependencies = this.dependencies.filter((item) => item.sourcePath === asset.path || item.targetPath === asset.path);
    const collectionOptions = this.library.collections.map((item) => `<option value="${html(item.id)}" ${item.paths.includes(asset.path) ? 'selected' : ''}>${html(item.name)}</option>`).join('');
    const actions = `<div class="asset-detail-actions">
      <button class="tool-button" data-asset-action="open">Open in Code</button>
      <button class="tool-button" data-asset-action="download">Download</button>
      <button class="tool-button" data-asset-action="reveal">Reveal</button>
      <button class="tool-button" data-asset-action="copy">Copy Path</button>
      <button class="tool-button" data-asset-action="rename">Rename</button>
      <button class="tool-button asset-danger" data-asset-action="delete">Delete</button>
    </div>`;
    this.detail.innerHTML = `<div class="asset-detail-heading"><div class="asset-detail-title"><span class="asset-card-icon ${asset.category}">${iconFor(asset.category)}</span><div><strong>${html(asset.name)}</strong><small>${html(asset.category.toUpperCase())} · ${formatSize(asset.size)}</small></div></div><div class="asset-detail-path">${path}</div></div><div class="asset-preview-content" id="asset-preview-content"></div><div class="asset-detail-metadata"><div><span>Type</span><strong>${html(asset.mimeType || 'Unknown')}</strong></div><div><span>Size</span><strong>${formatSize(asset.size)}</strong></div><div><span>Modified</span><strong>${new Date(asset.updatedAt).toLocaleString()}</strong></div><div><span>Storage</span><strong>${asset.external ? 'Connected folder' : 'Local project'}</strong></div></div>${actions}<section class="asset-library-metadata"><strong>LIBRARY METADATA</strong><label>Tags <input id="asset-tags" value="${html(metadata.tags.join(', '))}" placeholder="environment, character, ui"></label><label>Description <textarea id="asset-description" rows="3" maxlength="1000">${html(metadata.description)}</textarea></label><label class="asset-favorite-toggle"><input id="asset-favorite" type="checkbox" ${metadata.favorite ? 'checked' : ''}> Favorite</label><button class="tool-button" data-asset-action="save-metadata">Save metadata</button><label>Add to collection <select id="asset-add-collection"><option value="">Choose collection</option>${collectionOptions}</select></label><button class="tool-button" data-asset-action="add-collection" ${this.library.collections.length ? '' : 'disabled'}>Add to collection</button></section><section class="asset-dependency-list"><strong>DEPENDENCY REFERENCES</strong><span>${dependencies.length} detected project-local reference(s)</span>${dependencies.slice(0, 12).map((item) => { const other = item.sourcePath === asset.path ? item.targetPath : item.sourcePath; return `<button type="button" data-asset-related="${html(other)}">${html(other)}</button>`; }).join('') || '<small>No references detected by the conservative scanner.</small>'}</section>`;
    const preview = this.detail.querySelector<HTMLElement>('#asset-preview-content')!;

    if (asset.category === 'image') {
      const image = document.createElement('img');
      image.className = 'asset-image-preview';
      image.src = downloadUrl;
      image.alt = asset.name;
      image.addEventListener('error', () => { if (token === this.loadToken) preview.textContent = 'This image format could not be previewed by the browser.'; });
      preview.append(image);
    } else if (asset.category === 'audio') {
      const audio = document.createElement('audio');
      audio.className = 'asset-media-preview'; audio.controls = true; audio.preload = 'metadata'; audio.src = downloadUrl;
      preview.append(audio);
    } else if (asset.category === 'video') {
      const video = document.createElement('video');
      video.className = 'asset-video-preview'; video.controls = true; video.preload = 'metadata'; video.src = downloadUrl;
      preview.append(video);
    } else if (asset.category === 'model' && previewableModel && blob.size > 64 * 1024 * 1024) {
      preview.innerHTML = '<div class="asset-preview-message">This model is larger than the 64 MiB preview limit. The original file is preserved for download.</div>';
    } else if (asset.category === 'model' && previewableModel) {
      const viewer = document.createElement('div');
      viewer.className = 'asset-model-host';
      preview.append(viewer);
      try {
        const model = new AssetModelPreview(viewer);
        this.modelPreview = model;
        await model.load(asset.path, file.content, (uri, base) => this.resolveModelReference(uri, base));
      } catch (error) {
        if (token === this.loadToken) preview.innerHTML = `<div class="asset-preview-message">${html(error instanceof Error ? error.message : 'Model preview failed.')}</div>`;
      }
    } else if (asset.category === 'font') {
      try {
        const face = new FontFace('EditorAssetPreview', `url(${JSON.stringify(downloadUrl)})`);
        this.previewFont = face;
        await face.load();
        if (token !== this.loadToken) { document.fonts.delete(face); return; }
        document.fonts.add(face);
        const sample = document.createElement('div');
        sample.className = 'asset-font-sample';
        sample.style.fontFamily = 'EditorAssetPreview, sans-serif';
        sample.textContent = 'The quick brown fox jumps over the lazy dog. 0123456789';
        preview.append(sample);
      } catch {
        preview.innerHTML = '<div class="asset-preview-message">The browser could not load a preview of this font. You can still download the original file.</div>';
      }
    } else if (asset.mimeType === 'application/pdf' || ext === 'pdf') {
      preview.innerHTML = `<div class="asset-preview-message">PDF document preview. <a href="${downloadUrl}" target="_blank" rel="noopener noreferrer">Open PDF in a new tab</a></div>`;
    } else if (typeof file.content === 'string' || asset.category === 'shader' || asset.category === 'script' || asset.category === 'document') {
      const text = typeof file.content === 'string' ? file.content : (blob.size <= 1024 * 1024 ? await blob.text() : 'This text file is too large for an inline preview.');
      if (token !== this.loadToken) return;
      const pre = document.createElement('pre');
      pre.className = 'asset-text-preview';
      pre.textContent = text.slice(0, 120_000);
      preview.append(pre);
    } else {
      preview.innerHTML = `<div class="asset-preview-message"><div class="asset-preview-large-icon">${iconFor(asset.category)}</div><strong>No inline preview available</strong><span>The original file is preserved. Use Download or Open in Code to inspect it.</span></div>`;
    }
  }

  private async resolveModelReference(uri: string, base: string): Promise<string | undefined> {
    if (/^(data:|blob:|https?:|\/\/)/i.test(uri)) return undefined;
    try {
      const url = new URL(uri, base);
      if (url.origin !== 'https://editor.invalid') return undefined;
      const path = normalizeProjectPath(decodeURIComponent(url.pathname.slice(1)));
      if (!path || !this.registry.get(path)) return undefined;
      const record = await this.actions.loadFile(path);
      const blob = blobFor(record);
      return URL.createObjectURL(blob);
    } catch {
      return undefined;
    }
  }

  private renderAssetError(asset: AssetDescriptor, message: string): void {
    this.detail.innerHTML = `<div class="asset-detail-heading"><div class="asset-detail-title"><span class="asset-card-icon ${asset.category}">${iconFor(asset.category)}</span><div><strong>${html(asset.name)}</strong><small>${html(asset.category)}</small></div></div><div class="asset-detail-path">${html(asset.path)}</div></div><div class="asset-preview-message error">${html(message)}</div><div class="asset-detail-actions"><button class="tool-button" data-asset-action="open">Open in Code</button><button class="tool-button" data-asset-action="rename">Rename</button><button class="tool-button asset-danger" data-asset-action="delete">Delete</button></div>`;
  }

  private async handleDetailAction(event: Event): Promise<void> {
    const related = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-asset-related]');
    if (related?.dataset.assetRelated) { await this.actions.openFile(related.dataset.assetRelated); return; }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-asset-action]');
    if (!button || !this.selectedPath) return;
    const action = button.dataset.assetAction;
    const path = this.selectedPath;
    try {
      if (action === 'save-metadata') {
        const tags = (this.detail.querySelector<HTMLInputElement>('#asset-tags')?.value ?? '').split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 24);
        const description = this.detail.querySelector<HTMLTextAreaElement>('#asset-description')?.value ?? '';
        const favorite = this.detail.querySelector<HTMLInputElement>('#asset-favorite')?.checked ?? false;
        this.library = updateAssetMetadata(this.library, path, { tags, description, favorite });
        await this.actions.saveLibrary(this.library);
        this.renderGrid();
      } else if (action === 'add-collection') {
        const collectionId = this.detail.querySelector<HTMLSelectElement>('#asset-add-collection')?.value;
        const collection = this.library.collections.find((item) => item.id === collectionId);
        if (collection && !collection.paths.includes(path)) { collection.paths.push(path); await this.actions.saveLibrary(this.library); this.renderCollectionFilter(); }
      } else if (action === 'open') await this.actions.openFile(path);
      else if (action === 'reveal') this.actions.revealFile(path);
      else if (action === 'rename') await this.actions.renameFile(path);
      else if (action === 'delete') await this.actions.deleteFile(path);
      else if (action === 'download') {
        const file = await this.actions.loadFile(path);
        const url = URL.createObjectURL(blobFor(file));
        const link = document.createElement('a');
        link.href = url; link.download = file.path.split('/').at(-1) ?? 'asset';
        document.body.append(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      } else if (action === 'copy') {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser context.');
        await navigator.clipboard.writeText(path);
      }
    } catch (error) {
      const asset = this.registry.get(path);
      if (asset) this.renderAssetError(asset, error instanceof Error ? error.message : 'The asset action failed.');
    }
  }

  dispose(): void {
    this.disposed = true;
    this.eventController.abort();
    this.clearPreview();
    this.grid.replaceChildren();
    this.detail.replaceChildren();
  }
}
