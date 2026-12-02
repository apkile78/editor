import { readZipInWorker } from '../core/archive';
import { validateProjectArchiveEntries } from '../core/project-interchange';
import type { CommandRegistry } from './workspace-manager';

export type ExtensionPackagePermission = 'commands' | 'network';
export interface ExtensionPackageManifest {
  format: 'editor-extension';
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  entry: string;
  permissions: ExtensionPackagePermission[];
}
interface StoredExtensionPackage {
  manifest: ExtensionPackageManifest;
  source: string;
  grantedPermissions: ExtensionPackagePermission[];
  enabled: boolean;
  installedAt: number;
}
export interface InstalledExtensionSummary {
  manifest: ExtensionPackageManifest;
  grantedPermissions: ExtensionPackagePermission[];
  enabled: boolean;
  active: boolean;
  installedAt: number;
}
const DB_NAME = 'editor-extension-packages';
const STORE_NAME = 'packages';
const PACKAGE_MANIFEST_PATH = 'editor-extension.json';
const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;
const MAX_ENTRY_BYTES = 1024 * 1024;
const activePackageFrames = new Map<string, { frame: HTMLIFrameElement; listener: (event: MessageEvent) => void; commands: string[]; token: string }>();

function openExtensionDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'manifest.id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open extension storage.'));
  });
}

async function readStoredPackages(): Promise<StoredExtensionPackage[]> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
    request.onsuccess = () => { db.close(); resolve((request.result as StoredExtensionPackage[]) ?? []); };
    request.onerror = () => { db.close(); reject(request.error ?? new Error('Could not read installed extensions.')); };
  });
}

async function writeStoredPackage(record: StoredExtensionPackage): Promise<void> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(record);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error ?? new Error('Could not save the extension package.')); };
    transaction.onabort = () => { db.close(); reject(transaction.error ?? new Error('Extension package storage was aborted.')); };
  });
}

async function deleteStoredPackage(id: string): Promise<void> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error ?? new Error('Could not remove the extension package.')); };
  });
}

function validateManifest(value: unknown): ExtensionPackageManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Extension manifest must be a JSON object.');
  const manifest = value as Partial<ExtensionPackageManifest>;
  if (manifest.format !== 'editor-extension' || manifest.manifestVersion !== 1) throw new Error('Unsupported extension package format.');
  if (typeof manifest.id !== 'string' || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(manifest.id) || manifest.id.length > 100) throw new Error('Extension ID is invalid.');
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 80) throw new Error('Extension name must be 1–80 characters.');
  if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(manifest.version)) throw new Error('Extension version must use semantic versioning.');
  if (typeof manifest.description !== 'string' || manifest.description.length > 500) throw new Error('Extension description must be 500 characters or fewer.');
  if (typeof manifest.entry !== 'string' || !manifest.entry || manifest.entry.startsWith('/') || manifest.entry.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Extension entry path is invalid.');
  if (!Array.isArray(manifest.permissions) || manifest.permissions.some(permission => permission !== 'commands' && permission !== 'network')) {
    throw new Error('This release supports only the commands and network extension permissions. Project access, UI panels, and runtime execution are not exposed to packages.');
  }
  if (new Set(manifest.permissions).size !== manifest.permissions.length) throw new Error('Extension permissions must not contain duplicates.');
  return {
    format: 'editor-extension',
    manifestVersion: 1,
    id: manifest.id,
    name: manifest.name.trim(),
    version: manifest.version,
    description: manifest.description,
    entry: manifest.entry,
    permissions: [...manifest.permissions],
  };
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export async function inspectExtensionPackage(file: File): Promise<{ manifest: ExtensionPackageManifest; source: string }> {
  if (file.size > MAX_PACKAGE_BYTES) throw new Error('Extension packages are limited to 16 MiB.');
  const validated = await validateProjectArchiveEntries(await readZipInWorker(file, { maxEntries: 64, maxTotalBytes: MAX_PACKAGE_BYTES, maxEntryBytes: MAX_ENTRY_BYTES, maxCompressionRatio: 100 }));
  if (validated.entries.length > 64) throw new Error('Extension packages are limited to 64 archive entries.');
  const manifestEntry = validated.entries.find(entry => entry.path === PACKAGE_MANIFEST_PATH && !entry.directory);
  if (!manifestEntry?.content) throw new Error('Extension package is missing editor-extension.json.');
  if (manifestEntry.content.size > 64 * 1024) throw new Error('Extension manifest is limited to 64 KiB.');
  let parsed: unknown;
  try { parsed = JSON.parse(await manifestEntry.content.text()); }
  catch { throw new Error('Extension manifest is not valid JSON.'); }
  const manifest = validateManifest(parsed);
  if (manifest.entry === PACKAGE_MANIFEST_PATH) throw new Error('Extension entry must be separate from its manifest.');
  const entry = validated.entries.find(item => item.path === manifest.entry && !item.directory);
  if (!entry?.content) throw new Error('Extension entry file was not found: ' + manifest.entry);
  if (entry.content.size > MAX_ENTRY_BYTES) throw new Error('Extension entry file is limited to 1 MiB.');
  const unexpected = validated.entries.filter(item => !item.directory && item.path !== PACKAGE_MANIFEST_PATH && item.path !== manifest.entry);
  if (unexpected.length) throw new Error('This release supports a single entry script and manifest; unexpected package files were found.');
  const source = await entry.content.text();
  if (!source.trim()) throw new Error('Extension entry file is empty.');
  return { manifest, source };
}

function createSandboxDocument(source: string, token: string, networkAllowed: boolean): string {
  const encoded = encodeBase64Utf8(source);
  const tokenLiteral = JSON.stringify(token);
  const encodedLiteral = JSON.stringify(encoded);
  const connectSource = networkAllowed ? 'https: wss:' : "'none'";
  const csp = "default-src 'none'; script-src 'unsafe-inline'; connect-src " + connectSource + "; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'; navigate-to 'none'";
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<script>const token=' + tokenLiteral + ';const encoded=' + encodedLiteral + ';const send=(type,payload={})=>parent.postMessage({channel:"editor-extension",token,type,payload},"*");const handlers=new Map();const api=Object.freeze({registerCommand(definition,handler){if(!definition||typeof definition.id!=="string"||typeof definition.title!=="string"||typeof handler!=="function")throw new Error("registerCommand requires an id, title, and handler.");handlers.set(definition.id,handler);send("register-command",{id:definition.id,title:definition.title,description:typeof definition.description==="string"?definition.description:""});},log(message){send("log",{message:String(message).slice(0,1000)});}});window.addEventListener("message",event=>{if(event.source!==parent||!event.data||event.data.channel!=="editor-extension-host"||event.data.token!==token)return;if(event.data.type==="execute-command"){const handler=handlers.get(event.data.payload?.id);if(handler)Promise.resolve().then(()=>handler()).catch(error=>send("log",{message:String(error).slice(0,1000)}));}if(event.data.type==="deactivate"&&globalThis.EditorExtensionPackage?.deactivate)Promise.resolve(globalThis.EditorExtensionPackage.deactivate()).finally(()=>send("deactivated"));});try{const source=new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));const script=document.createElement("script");script.textContent="(function(){\n"+source+"\n})();";document.head.append(script);const extension=globalThis.EditorExtensionPackage;if(!extension||typeof extension.activate!=="function")throw new Error("Entry must define globalThis.EditorExtensionPackage.activate(api).");Promise.resolve(extension.activate(api)).then(()=>send("ready")).catch(error=>send("error",{message:String(error)}));}catch(error){send("error",{message:String(error)});}</script>';
}

export class SandboxedExtensionManager {
  constructor(private readonly commands: CommandRegistry) {}

  async list(): Promise<InstalledExtensionSummary[]> {
    const stored = await readStoredPackages();
    return stored.map(record => ({
      manifest: record.manifest,
      grantedPermissions: [...record.grantedPermissions],
      enabled: record.enabled,
      active: activePackageFrames.has(record.manifest.id),
      installedAt: record.installedAt,
    })).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }

  async install(file: File, grants: ExtensionPackagePermission[]): Promise<InstalledExtensionSummary> {
    const inspected = await inspectExtensionPackage(file);
    const current = (await readStoredPackages()).find(record => record.manifest.id === inspected.manifest.id);
    if (current) throw new Error('An extension with this ID is already installed. Remove it before installing a replacement.');
    const grantedPermissions = [...new Set(grants)].filter(permission => inspected.manifest.permissions.includes(permission));
    const record: StoredExtensionPackage = {
      ...inspected,
      grantedPermissions,
      enabled: true,
      installedAt: Date.now(),
    };
    await writeStoredPackage(record);
    try {
      await this.activateRecord(record);
    } catch (error) {
      await writeStoredPackage({ ...record, enabled: false });
      throw error;
    }
    return {
      manifest: record.manifest,
      grantedPermissions,
      enabled: true,
      active: activePackageFrames.has(record.manifest.id),
      installedAt: record.installedAt,
    };
  }

  async restore(): Promise<void> {
    const stored = await readStoredPackages();
    for (const record of stored) {
      if (!record.enabled || activePackageFrames.has(record.manifest.id)) continue;
      try { await this.activateRecord(record); }
      catch (error) {
        console.warn('Extension could not be restored:', record.manifest.id, error);
        await writeStoredPackage({ ...record, enabled: false }).catch(() => undefined);
      }
    }
  }

  async enable(id: string): Promise<void> {
    const record = (await readStoredPackages()).find(item => item.manifest.id === id);
    if (!record) throw new Error('Installed extension was not found.');
    await this.activateRecord({ ...record, enabled: true });
    await writeStoredPackage({ ...record, enabled: true });
  }

  async disable(id: string): Promise<void> {
    await this.deactivate(id);
    const record = (await readStoredPackages()).find(item => item.manifest.id === id);
    if (record) await writeStoredPackage({ ...record, enabled: false });
  }

  async remove(id: string): Promise<void> {
    await this.deactivate(id);
    await deleteStoredPackage(id);
  }

  private async activateRecord(record: StoredExtensionPackage): Promise<void> {
    if (activePackageFrames.has(record.manifest.id)) return;
    const token = crypto.randomUUID();
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('title', 'Isolated extension: ' + record.manifest.name);
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10000px;top:-10000px;border:0;opacity:0;pointer-events:none;';
    const commands: string[] = [];
    let settled = false;
    let resolveReady: (() => void) | undefined;
    let rejectReady: ((error: Error) => void) | undefined;
    const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    const listener = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || !event.data || event.data.channel !== 'editor-extension' || event.data.token !== token) return;
      const payload = event.data.payload ?? {};
      if (event.data.type === 'ready') {
        settled = true;
        resolveReady?.();
      } else if (event.data.type === 'error') {
        const message = typeof payload.message === 'string' ? payload.message.slice(0, 1000) : 'Extension activation failed.';
        if (!settled) { settled = true; rejectReady?.(new Error(message)); }
      } else if (event.data.type === 'register-command') {
        if (!record.grantedPermissions.includes('commands')) return;
        if (typeof payload.id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(payload.id) || payload.id.length > 80 ||
            typeof payload.title !== 'string' || !payload.title.trim() || payload.title.length > 100) return;
        const commandId = 'extension.' + record.manifest.id + '.' + payload.id;
        try {
          this.commands.register({
            id: commandId,
            title: payload.title.trim(),
            category: 'Extension · ' + record.manifest.name,
            description: typeof payload.description === 'string' ? payload.description.slice(0, 240) : record.manifest.description,
            run: () => frame.contentWindow?.postMessage({ channel: 'editor-extension-host', token, type: 'execute-command', payload: { id: payload.id } }, '*'),
          });
          commands.push(commandId);
        } catch (error) {
          frame.contentWindow?.postMessage({ channel: 'editor-extension-host', token, type: 'command-error', payload: { id: payload.id, message: String(error) } }, '*');
        }
      }
    };
    window.addEventListener('message', listener);
    frame.srcdoc = createSandboxDocument(record.source, token, record.grantedPermissions.includes('network'));
    document.body.append(frame);
    const timeout = window.setTimeout(() => {
      if (!settled) { settled = true; rejectReady?.(new Error('Extension did not finish activating within 10 seconds.')); }
    }, 10_000);
    try {
      await ready;
      activePackageFrames.set(record.manifest.id, { frame, listener, commands, token });
    } catch (error) {
      window.clearTimeout(timeout);
      window.removeEventListener('message', listener);
      frame.remove();
      for (const command of commands) this.commands.unregister(command);
      throw error;
    }
    window.clearTimeout(timeout);
  }

  private async deactivate(id: string): Promise<void> {
    const active = activePackageFrames.get(id);
    if (!active) return;
    await new Promise<void>(resolve => {
      let finished = false;
      let timeout = 0;
      const finish = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(timeout);
        window.removeEventListener('message', acknowledgement);
        resolve();
      };
      const acknowledgement = (event: MessageEvent) => {
        if (event.source === active.frame.contentWindow && event.data?.channel === 'editor-extension' &&
            event.data?.token === active.token && event.data?.type === 'deactivated') finish();
      };
      timeout = window.setTimeout(finish, 500);
      window.addEventListener('message', acknowledgement);
      active.frame.contentWindow?.postMessage({ channel: 'editor-extension-host', token: active.token, type: 'deactivate', payload: {} }, '*');
    });
    window.removeEventListener('message', active.listener);
    for (const command of active.commands) this.commands.unregister(command);
    active.frame.remove();
    activePackageFrames.delete(id);
  }
}
