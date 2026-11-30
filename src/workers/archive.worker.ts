import JSZip from 'jszip';

type ArchiveInput =
  | { id: number; action: 'import'; file: File }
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
      const zip = await JSZip.loadAsync(request.file);
      const entries: Array<{ path: string; directory: boolean; content?: Blob }> = [];
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) entries.push({ path: entry.name, directory: true });
        else entries.push({ path: entry.name, directory: false, content: await entry.async('blob') });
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
