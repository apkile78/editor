import { detectBrowserCapabilities, type BrowserCapabilitySnapshot } from './capabilities';

export type ExecutionTarget = 'browser' | 'wasm' | 'local' | 'remote';
export type BrowserProjectAction = 'browser-preview' | 'game-playtest';

export interface RuntimeExecutionRequest {
  target: ExecutionTarget;
  projectId: string;
  projectName: string;
  entryFile?: string;
  command?: string;
  action?: BrowserProjectAction;
  /** Optional .wasm module bytes. Treat all supplied bytes as untrusted input. */
  wasmBytes?: Uint8Array;
}

export interface RuntimeExecutionResult {
  status: 'started' | 'prepared' | 'completed';
  message: string;
  details?: string[];
}

export interface RuntimeAvailability {
  target: ExecutionTarget;
  available: boolean;
  label: string;
  message: string;
}

export interface RuntimeAdapter {
  readonly target: ExecutionTarget;
  inspect(): RuntimeAvailability | Promise<RuntimeAvailability>;
  execute(request: RuntimeExecutionRequest): Promise<RuntimeExecutionResult>;
}

export class RuntimeManager {
  private readonly adapters = new Map<ExecutionTarget, RuntimeAdapter>();

  register(adapter: RuntimeAdapter): void {
    if (this.adapters.has(adapter.target)) {
      throw new Error('A runtime adapter for "' + adapter.target + '" is already registered.');
    }
    this.adapters.set(adapter.target, adapter);
  }

  unregister(target: ExecutionTarget): void {
    this.adapters.delete(target);
  }

  async inspect(): Promise<RuntimeAvailability[]> {
    const targets: ExecutionTarget[] = ['browser', 'wasm', 'local', 'remote'];
    return Promise.all(targets.map(async (target) => {
      const adapter = this.adapters.get(target);
      if (!adapter) {
        return {
          target,
          available: false,
          label: target === 'local' ? 'Local executor' : 'Remote executor',
          message: target === 'local'
            ? 'No explicitly connected local executor is installed.'
            : target === 'remote'
              ? 'No remote build or execution service is connected.'
              : 'No adapter is registered for this target.',
        };
      }
      return adapter.inspect();
    }));
  }

  async execute(request: RuntimeExecutionRequest): Promise<RuntimeExecutionResult> {
    const adapter = this.adapters.get(request.target);
    if (!adapter) {
      const status = (await this.inspect()).find((item) => item.target === request.target);
      throw new Error(status?.message ?? 'No runtime adapter is registered for "' + request.target + '".');
    }
    const availability = await adapter.inspect();
    if (!availability.available) throw new Error(availability.message);
    return adapter.execute(request);
  }
}

export class BrowserPreviewAdapter implements RuntimeAdapter {
  readonly target = 'browser' as const;

  constructor(
    private readonly launch: (request: RuntimeExecutionRequest) => Promise<RuntimeExecutionResult>,
  ) {}

  inspect(): RuntimeAvailability {
    return {
      target: this.target,
      available: true,
      label: 'Browser runtime',
      message: 'Sandboxed HTML preview and the built-in 2D playtest are available.',
    };
  }

  execute(request: RuntimeExecutionRequest): Promise<RuntimeExecutionResult> {
    if (request.target !== this.target) throw new Error('The browser adapter received a mismatched execution target.');
    return this.launch(request);
  }
}

/**
 * WebAssembly foundation adapter. It compiles and inspects a module, but does
 * not instantiate guest code or invoke exports until a permissioned host API
 * and explicit execution flow have been designed.
 */
const MAX_WASM_MODULE_BYTES = 64 * 1024 * 1024;

export class WebAssemblyRuntimeAdapter implements RuntimeAdapter {
  readonly target = 'wasm' as const;

  inspect(): RuntimeAvailability {
    const supported = detectBrowserCapabilities().webAssembly;
    return {
      target: this.target,
      available: supported,
      label: 'WebAssembly',
      message: supported
        ? 'Module compilation is available; execution and host bindings are not enabled yet.'
        : 'This browser does not expose WebAssembly.',
    };
  }

  async execute(request: RuntimeExecutionRequest): Promise<RuntimeExecutionResult> {
    if (request.target !== this.target) throw new Error('The WebAssembly adapter received a mismatched execution target.');
    if (!request.wasmBytes?.byteLength) {
      throw new Error('Select a .wasm module before requesting WebAssembly preparation.');
    }
    if (request.wasmBytes.byteLength > MAX_WASM_MODULE_BYTES) {
      throw new Error('This WebAssembly foundation limits module input to 64 MiB.');
    }
    const module = await WebAssembly.compile(request.wasmBytes as BufferSource);
    const imports = WebAssembly.Module.imports(module).map((item) => item.module + '.' + item.name + ' (' + item.kind + ')');
    const exports = WebAssembly.Module.exports(module).map((item) => item.name + ' (' + item.kind + ')');
    return {
      status: 'prepared',
      message: 'WebAssembly module compiled successfully. No guest exports were instantiated or invoked.',
      details: [
        'Imports: ' + (imports.length ? imports.join(', ') : 'none'),
        'Exports: ' + (exports.length ? exports.join(', ') : 'none'),
      ],
    };
  }
}

export function getBrowserCapabilitySnapshot(): BrowserCapabilitySnapshot {
  return detectBrowserCapabilities();
}
