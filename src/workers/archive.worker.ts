import JSZip from 'jszip';

type ArchiveInput =
  | { id: number; action: 'import'; file: File; limits?: { maxEntries?: number; maxTotalBytes?: number; maxEntryBytes?: number; maxCompressionRatio?: number } }
  | { id: number; action: 'export'; files: Array<{ path: string; kind: 'file' | 'directory'; content: string | Blob }> };

type ArchiveOutput =
  | { id: number; ok: true; entries: Array<{ path: string; directory: boolean; content?: Blob }> }
  | { id: number; ok: true; archive: Blob }
  | { id: number; ok: false; error: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ArchiveInput>) => void) | null;
  postMessage(message: ArchiveOutput): void;
};

workerScope.onmessage = async (event) => {
  const request = event.data;
  try {
    if (request.action === 'import') {
      if (request.file.size > 256 * 1024 * 1024) throw new Error('ZIP files are limited to 256 MiB.');
      const zip = await JSZip.loadAsync(request.file);
      const archiveEntries = Object.values(zip.files);
      const limits = request.limits ?? {};
      const maxEntries = Math.min(10_000, limits.maxEntries ?? 10_000);
      const maxTotalBytes = Math.min(512 * 1024 * 1024, limits.maxTotalBytes ?? 512 * 1024 * 1024);
      const maxEntryBytes = Math.min(128 * 1024 * 1024, limits.maxEntryBytes ?? 128 * 1024 * 1024);
      const maxCompressionRatio = Math.min(200, limits.maxCompressionRatio ?? 200);
      if (archiveEntries.length > maxEntries) throw new Error('ZIP contains more than ' + maxEntries + ' entries.');
      const entries: Array<{ path: string; directory: boolean; content?: Blob }> = [];
      const paths = new Map<string, 'file' | 'directory'>();
      let totalUncompressed = 0;
      for (const entry of archiveEntries) {
        const originalName = (entry as typeof entry & { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name;
        const rawPath = originalName.replace(/\\/g, '/').replace(/\/$/, '');
        if (!rawPath || rawPath.startsWith('/') || /^[a-z]:/i.test(rawPath) || rawPath.includes('\0')) throw new Error('ZIP contains an unsafe path.');
        const parts = rawPath.split('/');
        if (parts.some(part => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) throw new Error('ZIP contains a path traversal or invalid path.');
        const path = parts.join('/');
        const folded = path.toLocaleLowerCase('en-US');
        if (paths.has(folded)) throw new Error('ZIP contains duplicate or case-colliding paths: ' + path);
        const kind = entry.dir ? 'directory' : 'file';
        const permissions = (entry as typeof entry & { unixPermissions?: number | string }).unixPermissions;
        const mode = typeof permissions === 'number' ? permissions : typeof permissions === 'string' ? Number.parseInt(permissions, 8) : 0;
        if ((mode & 0o170000) === 0o120000) throw new Error('ZIP symbolic links are not supported: ' + path);
        paths.set(folded, kind);
        const metadata = (entry as unknown as { _data?: { compressedSize?: number; uncompressedSize?: number } })._data;
        const compressed = metadata?.compressedSize;
        const uncompressed = metadata?.uncompressedSize;
        if (!entry.dir) {
          if (typeof uncompressed !== 'number' || !Number.isFinite(uncompressed) || typeof compressed !== 'number' || !Number.isFinite(compressed)) {
            throw new Error('ZIP entry has missing or invalid size metadata: ' + path);
          }
          if (uncompressed > maxEntryBytes) throw new Error('A ZIP entry exceeds the configured size limit: ' + path);
          totalUncompressed += uncompressed;
          if (totalUncompressed > maxTotalBytes) throw new Error('ZIP exceeds the configured uncompressed size limit.');
          if (compressed === 0 && uncompressed > 0) throw new Error('ZIP contains an invalid compressed entry.');
          if (compressed > 0 && uncompressed / compressed > maxCompressionRatio) throw new Error('ZIP compression ratio exceeds the safety limit: ' + path);
        }
        if (entry.dir) entries.push({ path, directory: true });
        else {
          const content = await entry.async('blob');
          if (content.size !== uncompressed) throw new Error('ZIP entry size does not match its directory metadata: ' + path);
          entries.push({ path, directory: false, content });
        }
      }
      for (const path of paths.keys()) {
        const parts = path.split('/');
        for (let index = 1; index < parts.length; index += 1) {
          if (paths.get(parts.slice(0, index).join('/').toLocaleLowerCase('en-US')) === 'file') throw new Error('ZIP path conflicts with a file.');
        }
      }
      workerScope.postMessage({ id: request.id, ok: true, entries });
      return;
    }

    const zip = new JSZip();
    for (const file of request.files) {
      if (file.kind === 'directory') zip.folder(file.path);
      else zip.file(file.path, file.content);
    }
    const archive = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } });
    workerScope.postMessage({ id: request.id, ok: true, archive });
  } catch (error) {
    workerScope.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : 'Archive operation failed.' });
  }
};
