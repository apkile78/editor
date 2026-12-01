/** Versioned, local-only workspace preferences and typed extension contracts. */
export type WorkspaceKey = 'code' | 'assets' | 'visual' | 'nodes' | 'game' | 'model3d';
export interface WorkspaceLayoutSnapshot { version: 1; activeWorkspace: WorkspaceKey; sidebarWidth: number; inspectorWidth: number; bottomHeight: number; bottomVisible: boolean; updatedAt: number; }
export interface WorkspaceLayoutProfile { name: string; snapshot: WorkspaceLayoutSnapshot; }
interface WorkspaceStoreDocument { version: 1; current?: WorkspaceLayoutSnapshot; profiles: WorkspaceLayoutProfile[]; }
const STORAGE_KEY = 'editor-workspace-v2';
const WORKSPACES = new Set<WorkspaceKey>(['code','assets','visual','nodes','game','model3d']);
function validSnapshot(value: unknown): value is WorkspaceLayoutSnapshot {
 if (!value || typeof value !== 'object') return false; const v=value as Partial<WorkspaceLayoutSnapshot>;
 return v.version===1 && typeof v.activeWorkspace==='string' && WORKSPACES.has(v.activeWorkspace as WorkspaceKey) && Number.isFinite(v.sidebarWidth) && Number.isFinite(v.inspectorWidth) && Number.isFinite(v.bottomHeight) && typeof v.bottomVisible==='boolean' && Number.isFinite(v.updatedAt);
}
function normalizeName(value:string):string{return value.trim().replace(/\s+/g,' ').slice(0,40);}
export class WorkspaceLayoutStore {
 private readDocument():WorkspaceStoreDocument {
  try { const raw:unknown=JSON.parse(localStorage.getItem(STORAGE_KEY)??'null'); if(!raw||typeof raw!=='object')return{version:1,profiles:[]}; const v=raw as Partial<WorkspaceStoreDocument>;
   const profiles=Array.isArray(v.profiles)?v.profiles.filter((p):p is WorkspaceLayoutProfile=>Boolean(p&&typeof p.name==='string'&&validSnapshot(p.snapshot))).slice(0,30):[];
   return{version:1,...(validSnapshot(v.current)?{current:v.current}:{}),profiles};
  }catch{return{version:1,profiles:[]};}
 }
 private writeDocument(doc:WorkspaceStoreDocument):void{try{localStorage.setItem(STORAGE_KEY,JSON.stringify(doc));}catch{/* Preferences are optional. */}}
 getCurrent():WorkspaceLayoutSnapshot|undefined{return this.readDocument().current;}
 getLastWorkspace(fallback:WorkspaceKey='code'):WorkspaceKey{return this.getCurrent()?.activeWorkspace??fallback;}
 saveCurrent(snapshot:Omit<WorkspaceLayoutSnapshot,'version'|'updatedAt'>):void{const doc=this.readDocument();doc.current={...snapshot,version:1,updatedAt:Date.now()};this.writeDocument(doc);}
 listProfiles():WorkspaceLayoutProfile[]{return this.readDocument().profiles.map(p=>({...p,snapshot:{...p.snapshot}}));}
 saveProfile(name:string,snapshot:Omit<WorkspaceLayoutSnapshot,'version'|'updatedAt'>):string{
  const normalized=normalizeName(name);if(!normalized)throw new Error('Enter a name for this workspace layout.');
  const doc=this.readDocument(),profile={name:normalized,snapshot:{...snapshot,version:1 as const,updatedAt:Date.now()}};
  const index=doc.profiles.findIndex(p=>p.name.toLocaleLowerCase()===normalized.toLocaleLowerCase());
  if(index>=0)doc.profiles[index]=profile;else{if(doc.profiles.length>=30)throw new Error('The workspace profile limit (30) has been reached.');doc.profiles.push(profile);}
  this.writeDocument(doc);return normalized;
 }
 loadProfile(name:string):WorkspaceLayoutSnapshot|undefined{const p=this.readDocument().profiles.find(x=>x.name===name);return p?{...p.snapshot}:undefined;}
 deleteProfile(name:string):boolean{const doc=this.readDocument(),next=doc.profiles.filter(p=>p.name!==name);if(next.length===doc.profiles.length)return false;doc.profiles=next;this.writeDocument(doc);return true;}
}
export type ExtensionPermission='project.read'|'project.write'|'ui.panels'|'commands'|'network'|'runtime.execute';
export interface ExtensionManifest{id:string;name:string;version:string;description:string;permissions:ExtensionPermission[];}
export interface ExtensionHostApi{registerCommand(command:{id:string;title:string;run:()=>void|Promise<void>}):void;}
export interface EditorExtension{manifest:ExtensionManifest;activate(api:ExtensionHostApi):void|Promise<void>;deactivate?():void|Promise<void>;}
export class ExtensionRegistry{
 private extensions=new Map<string,{extension:EditorExtension;active:boolean}>();
 register(extension:EditorExtension):void{
  const m=extension.manifest;if(!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(m.id))throw new Error('Extension IDs must use lowercase letters, numbers, dots, and hyphens.');
  if(!m.name.trim()||!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(m.version))throw new Error('Extension name and semantic version are required.');
  if(this.extensions.has(m.id))throw new Error(`Extension "${m.id}" is already registered.`);
  const allowed=new Set<ExtensionPermission>(['project.read','project.write','ui.panels','commands','network','runtime.execute']);
  if(!Array.isArray(m.permissions)||m.permissions.some(p=>!allowed.has(p)))throw new Error('The extension requests an unknown permission.');
  this.extensions.set(m.id,{extension,active:false});
 }
 list():Array<{manifest:ExtensionManifest;active:boolean}>{return[...this.extensions.values()].map(({extension,active})=>({manifest:{...extension.manifest,permissions:[...extension.manifest.permissions]},active}));}
 async activate(id:string,granted:ReadonlySet<ExtensionPermission>,api:ExtensionHostApi):Promise<void>{
  const entry=this.extensions.get(id);if(!entry)throw new Error(`Extension "${id}" is not registered.`);if(entry.active)return;
  const missing=entry.extension.manifest.permissions.filter(p=>!granted.has(p));if(missing.length)throw new Error(`Missing explicit permission grants: ${missing.join(', ')}.`);
  await entry.extension.activate(api);entry.active=true;
 }
 async deactivate(id:string):Promise<void>{const entry=this.extensions.get(id);if(!entry||!entry.active)return;await entry.extension.deactivate?.();entry.active=false;}
}
export interface EditorCommand{id:string;title:string;category:string;description?:string;run:()=>void|Promise<void>;}
export class CommandRegistry{
 private commands=new Map<string,EditorCommand>();
 register(command:EditorCommand):void{if(!/^[a-z0-9][a-z0-9._-]*$/.test(command.id)||!command.title.trim()||typeof command.run!=='function')throw new Error('A command requires a valid ID, title, and handler.');if(this.commands.has(command.id))throw new Error(`Command "${command.id}" is already registered.`);this.commands.set(command.id,command);}
 list(query=''):EditorCommand[]{const needle=query.trim().toLocaleLowerCase();return[...this.commands.values()].filter(c=>!needle||`${c.title} ${c.category} ${c.description??''}`.toLocaleLowerCase().includes(needle)).sort((a,b)=>a.category.localeCompare(b.category)||a.title.localeCompare(b.title));}
 unregister(id:string):boolean{return this.commands.delete(id);}
 async execute(id:string):Promise<void>{const command=this.commands.get(id);if(!command)throw new Error(`Command "${id}" is not available.`);await command.run();}
}
