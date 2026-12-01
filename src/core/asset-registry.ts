import { getFiles } from './storage';
import type { ProjectFileRecord } from './types';

export type AssetCategory = 'model' | 'image' | 'audio' | 'video' | 'shader' | 'font' | 'script' | 'document' | 'other';

export interface AssetDescriptor {
  id: string;
  projectId: string;
  path: string;
  name: string;
  category: AssetCategory;
  mimeType: string;
  size: number;
  updatedAt: number;
  external: boolean;
}

const EXTENSION_CATEGORY: Record<string, AssetCategory> = {
  glb: 'model', gltf: 'model', obj: 'model', stl: 'model', fbx: 'model',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'image', avif: 'image',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video',
  glsl: 'shader', vert: 'shader', frag: 'shader', wgsl: 'shader', shader: 'shader',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', eot: 'font',
  js: 'script', mjs: 'script', ts: 'script', jsx: 'script', tsx: 'script', py: 'script', rs: 'script',
  md: 'document', pdf: 'document', txt: 'document', csv: 'document', json: 'document', xml: 'document', yaml: 'document', yml: 'document', toml: 'document', ini: 'document', scene: 'document', tscn: 'document', tres: 'document', html: 'document', htm: 'document', css: 'document', scss: 'document', bmp: 'image', ico: 'image', wasm: 'other',
};

function categoryFor(file: ProjectFileRecord): AssetCategory {
  const ext = file.path.split('/').at(-1)?.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_CATEGORY[ext] ?? 'other';
}

/**
 * Shared project asset index. Workspaces query this same index rather than
 * importing their own copies of a project's images, models, shaders, or audio.
 */
export class AssetRegistry {
  private assets: AssetDescriptor[] = [];
  private byPath = new Map<string, AssetDescriptor>();

  constructor(private readonly projectId: string) {}

  async refresh(sourceFiles?: ProjectFileRecord[]): Promise<AssetDescriptor[]> {
    const files = sourceFiles ?? await getFiles(this.projectId, { hydrate: false });
    this.assets = files
      .filter((file) => file.kind === 'file' && !file.path.endsWith('/.keep') && file.path !== '.editor/asset-library.json')
      .map((file) => this.describe(file));
    this.byPath = new Map(this.assets.map((asset) => [asset.path, asset]));
    return this.list();
  }

  list(category?: AssetCategory): AssetDescriptor[] {
    return category ? this.assets.filter((asset) => asset.category === category) : [...this.assets];
  }

  get(path: string): AssetDescriptor | undefined { return this.byPath.get(path); }

  private describe(file: ProjectFileRecord): AssetDescriptor {
    return {
      id: `${this.projectId}:${file.path}`,
      projectId: this.projectId,
      path: file.path,
      name: file.path.split('/').at(-1) ?? file.path,
      category: categoryFor(file),
      mimeType: file.mimeType,
      size: file.size,
      updatedAt: file.updatedAt,
      external: Boolean(file.external),
    };
  }
}
