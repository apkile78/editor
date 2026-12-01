export interface ImportedArchiveEntry {
  path: string;
  directory: boolean;
  content?: Blob;
}

interface WorkerSuccessImport { id: number; ok: true; entries: ImportedArchiveEntry[] }
interface WorkerSuccessExport { id: number; ok: true; archive: Blob }
interface WorkerFailure { id: number; ok: false; error: string }
type WorkerResult = WorkerSuccessImport | WorkerSuccessExport | WorkerFailure;

let nextRequestId = 1;

function requestWorker<T extends WorkerSuccessImport | WorkerSuccessExport>(
  payload: Record<string, unknown>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/archive.worker.ts', import.meta.url), { type: 'module' });
    const id = nextRequestId++;
    worker.onmessage = (event: MessageEvent<WorkerResult>) => {
      const result = event.data;
      if (result.id !== id) return;
      worker.terminate();
      if (!result.ok) reject(new Error(result.error));
      else resolve(result as T);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Background archive worker failed.'));
    };
    worker.postMessage({ ...payload, id });
  });
}

export async function readZipInWorker(file: File, limits?: { maxEntries?: number; maxTotalBytes?: number; maxEntryBytes?: number; maxCompressionRatio?: number }): Promise<ImportedArchiveEntry[]> {
  const response = await requestWorker<WorkerSuccessImport>({ action: 'import', file, limits });
  return response.entries;
}

export async function writeZipInWorker(files: Array<{ path: string; kind: 'file' | 'directory'; content: string | Blob }>): Promise<Blob> {
  const response = await requestWorker<WorkerSuccessExport>({ action: 'export', files });
  return response.archive;
}
