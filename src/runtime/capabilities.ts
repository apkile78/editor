export interface BrowserCapabilitySnapshot {
  secureContext: boolean;
  webAssembly: boolean;
  webGL2: boolean;
  webGPU: boolean;
  webWorkers: boolean;
  offscreenCanvas: boolean;
  fileSystemAccess: boolean;
  opfs: boolean;
  webAudio: boolean;
  webCodecs: boolean;
}

/** Detect browser APIs without requesting permissions or creating persistent resources. */
export function detectBrowserCapabilities(): BrowserCapabilitySnapshot {
  let webGL2 = false;
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('webgl2');
      webGL2 = Boolean(context);
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      webGL2 = false;
    }
  }

  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const storage = nav?.storage as StorageManager | undefined;
  const navWithOptionalApis = nav as (Navigator & { gpu?: unknown }) | undefined;
  const windowWithOptionalApis = typeof window === 'undefined' ? undefined : window as Window & {
    showDirectoryPicker?: unknown;
  };

  return {
    secureContext: typeof isSecureContext === 'boolean' ? isSecureContext : false,
    webAssembly: typeof WebAssembly !== 'undefined',
    webGL2,
    webGPU: Boolean(navWithOptionalApis?.gpu),
    webWorkers: typeof Worker !== 'undefined',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    fileSystemAccess: typeof windowWithOptionalApis?.showDirectoryPicker === 'function',
    opfs: typeof storage?.getDirectory === 'function',
    webAudio: typeof AudioContext !== 'undefined',
    webCodecs: typeof VideoDecoder !== 'undefined' || typeof VideoEncoder !== 'undefined',
  };
}
