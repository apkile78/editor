import type { GameSceneDocument } from '../core/types';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 24 * 1024 * 1024;
const MAX_SCRIPT_BYTES = 256 * 1024;
const MAX_SCRIPT_COUNT = 20;
const MAX_RUNTIME_TILE_CELLS = 32768;

export interface GameRuntimeAssets {
  scripts: Record<string, string>;
  images: Record<string, string>;
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildGameRuntimeDocument(scene: GameSceneDocument, assets: GameRuntimeAssets): string {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>Editor Game Runtime</title>
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#0c111a;color:#e7eefb;font:13px system-ui,sans-serif}body{display:flex;flex-direction:column}.runtime-bar{height:38px;flex:0 0 38px;display:flex;align-items:center;gap:12px;padding:0 12px;background:#151e2b;border-bottom:1px solid #303d52}.runtime-brand{font-weight:800;letter-spacing:.06em;font-size:10px;color:#c8d9f5}.runtime-help{color:#9cabc1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.runtime-status{margin-left:auto;color:#9baecb;font-size:10px;white-space:nowrap}.stage-wrap{flex:1;min-height:0;display:grid;place-items:center;padding:12px;background:radial-gradient(ellipse at center,#1d2a3b,#0e141e 75%)}canvas{display:block;max-width:100%;max-height:100%;width:auto;height:auto;background:#151d2e;box-shadow:0 12px 34px #0009;border:1px solid #536783;touch-action:none}.runtime-message{position:fixed;left:12px;bottom:12px;max-width:min(520px,calc(100vw - 24px));padding:7px 10px;border-radius:6px;background:#121b29eF;border:1px solid #3a4b64;color:#cbd9ef;font:11px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none}.runtime-message.error{border-color:#a34e5a;color:#ffd2d6}.runtime-message:empty{display:none}
</style>
</head>
<body>
<header class="runtime-bar"><span class="runtime-brand">EDITOR · GAME RUNTIME</span><span class="runtime-help" id="runtime-help">Playtest running</span><span class="runtime-status" id="runtime-status">Starting…</span></header>
<main class="stage-wrap"><canvas id="stage" width="960" height="540" tabindex="0" aria-label="Playable game"></canvas></main>
<div class="runtime-message" id="runtime-message" aria-live="polite"></div>
<script>
'use strict';
const scene = __SCENE_JSON__;
const scriptSources = __SCRIPT_JSON__;
const imageSources = __IMAGE_JSON__;
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const statusNode = document.getElementById('runtime-status');
const helpNode = document.getElementById('runtime-help');
const messageNode = document.getElementById('runtime-message');
canvas.width = scene.width; canvas.height = scene.height;
const input = new Set();
const pressedThisFrame = new Set();
const keyNames = (key) => [key, String(key).toLowerCase()];
const states = scene.objects.map((raw) => ({
  ...raw,
  x: Number(raw.x) || 0, y: Number(raw.y) || 0,
  velocityX: 0, velocityY: 0, grounded: false,
  bodyType: ['static','dynamic','none'].includes(raw.bodyType) ? raw.bodyType : 'none',
  solid: raw.solid === true,
  trigger: raw.trigger === true,
  controls: raw.controls === true,
  gravityScale: Number.isFinite(raw.gravityScale) ? Math.max(0, Math.min(4, raw.gravityScale)) : 1,
  moveSpeed: Number.isFinite(raw.moveSpeed) ? Math.max(0, Math.min(2000, raw.moveSpeed)) : 260,
  jumpSpeed: Number.isFinite(raw.jumpSpeed) ? Math.max(0, Math.min(2000, raw.jumpSpeed)) : 560,
}));
const byId = new Map(states.map((item) => [item.id, item]));
const staticSolids = states.filter((item) => item.visible && item.solid && item.bodyType === 'static' && item.type !== 'tilemap');
const tileSolids = [];
let collisionTileCells = 0;
for (const map of states.filter((item) => item.visible && item.solid && item.bodyType === 'static' && item.type === 'tilemap')) {
  const size = Math.max(8, Math.min(128, Number(map.tileSize) || 32));
  const columns = Math.max(1, Math.min(128, Number(map.tileColumns) || 16));
  const rows = Math.max(1, Math.min(128, Number(map.tileRows) || 10));
  const tiles = Array.isArray(map.tiles) ? map.tiles : [];
  for (let row = 0; row < rows && row * columns < 4096 && collisionTileCells < ${MAX_RUNTIME_TILE_CELLS}; row++) for (let column = 0; column < columns && row * columns + column < 4096 && collisionTileCells < ${MAX_RUNTIME_TILE_CELLS}; column++) {
    collisionTileCells++;
    if ((tiles[row * columns + column] ?? -1) < 0) continue;
    tileSolids.push({ id: map.id + ':' + row + ':' + column, type: 'rectangle', x: map.x + column * size, y: map.y + row * size, width: size, height: size, bodyType: 'static', solid: true, collisionShape: 'box' });
  }
}
const staticCollisionTargets = [...staticSolids, ...tileSolids];
let renderedTileCells = 0;
const keyframesById = new Map();
for (const frame of scene.keyframes) {
  if (!keyframesById.has(frame.objectId)) keyframesById.set(frame.objectId, []);
  keyframesById.get(frame.objectId).push(frame);
}
for (const frames of keyframesById.values()) frames.sort((a,b) => a.frame-b.frame);
const images = new Map();
for (const [path, source] of Object.entries(imageSources)) {
  const image = new Image(); image.src = source; images.set(path, image);
}
const eventHandlers = { keyDown: [], keyUp: [], collisionEnter: [], collisionExit: [] };
const activeTriggerPairs = new Map();
const api = {
  input: { isDown: (key) => keyNames(key).some((name) => input.has(name)) },
  entities: states,
  get: (id) => byId.get(id),
  setVelocity: (id, x, y) => { const item = byId.get(id); if (item) { item.velocityX = Number(x) || 0; item.velocityY = Number(y) || 0; } },
  getVelocity: (id) => { const item = byId.get(id); return item ? { x: item.velocityX, y: item.velocityY } : null; },
  on: (event, callback) => { if (eventHandlers[event] && typeof callback === 'function') eventHandlers[event].push(callback); },
  overlaps: (firstId, secondId) => { const first = byId.get(firstId); const second = byId.get(secondId); return Boolean(first && second && shapeOverlap(first, second, first.x, first.y)); },
  log: (...values) => showMessage(values.map((value) => typeof value === 'string' ? value : JSON.stringify(value)).join(' '), false),
  scene: { width: scene.width, height: scene.height, fps: scene.fps },
};
function showMessage(text, isError) {
  messageNode.textContent = String(text).slice(0, 1200);
  messageNode.classList.toggle('error', Boolean(isError));
  messageNode.style.display = 'block';
}
function callSafely(callback, args, label) {
  if (typeof callback !== 'function') return;
  try { callback(...args); }
  catch (error) { showMessage(label + ': ' + (error && error.message ? error.message : String(error)), true); }
}
const hooks = [];
for (const entity of states) {
  if (!entity.scriptPath) continue;
  const source = scriptSources[entity.scriptPath];
  if (typeof source !== 'string') {
    showMessage('Missing script: ' + entity.scriptPath, true);
    continue;
  }
  try {
    const factory = new Function('game', 'entity', source + '\\n;return {onStart:typeof onStart === "function" ? onStart : null,onUpdate:typeof onUpdate === "function" ? onUpdate : null,onKeyDown:typeof onKeyDown === "function" ? onKeyDown : null,onKeyUp:typeof onKeyUp === "function" ? onKeyUp : null,onCollisionEnter:typeof onCollisionEnter === "function" ? onCollisionEnter : null,onCollisionExit:typeof onCollisionExit === "function" ? onCollisionExit : null};');
    const callbacks = factory(api, entity) || {};
    hooks.push({ entity, callbacks });
  } catch (error) {
    showMessage('Script compile error (' + entity.scriptPath + '): ' + (error && error.message ? error.message : String(error)), true);
  }
}
for (const hook of hooks) callSafely(hook.callbacks.onStart, [api, hook.entity], 'Script start error');
if (states.some((item) => item.controls)) helpNode.textContent = 'Move: A/D or ←/→ · Jump: Space / W / ↑';
else helpNode.textContent = 'Playtest · Esc to return to the editor';
statusNode.textContent = 'Running';
function keyDown(event) {
  if (event.key === 'Escape') window.parent.postMessage({ type: 'editor-game-runtime-exit' }, '*');
  const names = keyNames(event.key);
  names.forEach((name) => { input.add(name); if (!event.repeat) pressedThisFrame.add(name); });
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown',' '].includes(event.key)) event.preventDefault();
  for (const callback of eventHandlers.keyDown) callSafely(callback, [api, event.key], 'Input handler error');
  for (const hook of hooks) callSafely(hook.callbacks.onKeyDown, [api, hook.entity, event.key], 'Script input error');
}
function keyUp(event) {
  keyNames(event.key).forEach((name) => input.delete(name));
  for (const callback of eventHandlers.keyUp) callSafely(callback, [api, event.key], 'Input handler error');
  for (const hook of hooks) callSafely(hook.callbacks.onKeyUp, [api, hook.entity, event.key], 'Script input error');
}
window.addEventListener('keydown', keyDown);
window.addEventListener('keyup', keyUp);
window.addEventListener('blur', () => input.clear());
canvas.addEventListener('pointerdown', () => canvas.focus());
function poseAt(entity, frame) {
  if (entity.bodyType === 'dynamic') return entity;
  const frames = keyframesById.get(entity.id) || [];
  if (!frames.length) return entity;
  let left = frames.filter((item) => item.frame <= frame).at(-1);
  let right = frames.find((item) => item.frame >= frame);
  if (!left) left = { frame: 1, x: entity.x, y: entity.y, rotation: entity.rotation, opacity: entity.opacity };
  if (!right) right = left;
  const span = right.frame - left.frame;
  const t = span > 0 ? Math.max(0, Math.min(1, (frame-left.frame)/span)) : 0;
  return { ...entity, x:left.x+(right.x-left.x)*t, y:left.y+(right.y-left.y)*t, rotation:left.rotation+(right.rotation-left.rotation)*t, opacity:left.opacity+(right.opacity-left.opacity)*t };
}
function collisionShape(entity, x = entity.x, y = entity.y) {
  const width = Math.max(1, Math.min(4096, Number(entity.collisionWidth) || entity.width));
  const height = Math.max(1, Math.min(4096, Number(entity.collisionHeight) || entity.height));
  const offsetX = Number(entity.collisionOffsetX) || 0;
  const offsetY = Number(entity.collisionOffsetY) || 0;
  const centerX = x + entity.width / 2 + offsetX;
  const centerY = y + entity.height / 2 + offsetY;
  if (entity.collisionShape === 'circle') return { kind: 'circle', x: centerX, y: centerY, radius: Math.min(width, height) / 2 };
  return { kind: 'box', x: centerX - width / 2, y: centerY - height / 2, width, height };
}
function shapeOverlap(firstEntity, secondEntity, firstX, firstY) {
  const first = collisionShape(firstEntity, firstX, firstY);
  const second = collisionShape(secondEntity);
  if (first.kind === 'circle' && second.kind === 'circle') {
    const dx = first.x - second.x; const dy = first.y - second.y;
    const radius = first.radius + second.radius;
    return dx * dx + dy * dy < radius * radius;
  }
  if (first.kind === 'circle' && second.kind === 'box') {
    const nearestX = Math.max(second.x, Math.min(first.x, second.x + second.width));
    const nearestY = Math.max(second.y, Math.min(first.y, second.y + second.height));
    const dx = first.x - nearestX; const dy = first.y - nearestY;
    return dx * dx + dy * dy < first.radius * first.radius;
  }
  if (first.kind === 'box' && second.kind === 'circle') {
    const nearestX = Math.max(first.x, Math.min(second.x, first.x + first.width));
    const nearestY = Math.max(first.y, Math.min(second.y, first.y + first.height));
    const dx = second.x - nearestX; const dy = second.y - nearestY;
    return dx * dx + dy * dy < second.radius * second.radius;
  }
  return first.x < second.x + second.width && first.x + first.width > second.x && first.y < second.y + second.height && first.y + first.height > second.y;
}
function collisionTargetsFor(entity) {
  const dynamic = states.filter((other) => other !== entity && other.visible && other.solid && other.bodyType === 'dynamic' && other.type !== 'tilemap');
  return [...staticCollisionTargets, ...dynamic];
}
function collide(entity, dt) {
  if (entity.bodyType !== 'dynamic') return;
  if (entity.controls) {
    const left = input.has('a') || input.has('arrowleft');
    const right = input.has('d') || input.has('arrowright');
    entity.velocityX = ((right ? 1 : 0) - (left ? 1 : 0)) * entity.moveSpeed;
    const jumpPressed = pressedThisFrame.has(' ') || pressedThisFrame.has('w') || pressedThisFrame.has('arrowup');
    if (jumpPressed && entity.grounded) { entity.velocityY = -entity.jumpSpeed; entity.grounded = false; }
  }
  entity.velocityY += 1500 * entity.gravityScale * dt;
  entity.velocityY = Math.min(entity.velocityY, 1800);
  const targets = entity.solid ? collisionTargetsFor(entity) : [];
  const distance = Math.max(Math.abs(entity.velocityX * dt), Math.abs(entity.velocityY * dt));
  const steps = Math.max(1, Math.min(32, Math.ceil(distance / 8)));
  const stepX = entity.velocityX * dt / steps;
  const stepY = entity.velocityY * dt / steps;
  entity.grounded = false;
  for (let step = 0; step < steps; step++) {
    if (stepX) {
      const previousX = entity.x;
      const nextX = Math.max(0, Math.min(scene.width - entity.width, previousX + stepX));
      let blocked = false;
      for (const other of targets) {
        if (shapeOverlap(entity, other, nextX, entity.y)) { blocked = true; break; }
      }
      if (blocked) { entity.x = previousX; entity.velocityX = 0; }
      else entity.x = nextX;
    }
    if (stepY) {
      const previousY = entity.y;
      const nextY = Math.max(0, Math.min(scene.height - entity.height, previousY + stepY));
      let blocked = false;
      for (const other of targets) {
        if (shapeOverlap(entity, other, entity.x, nextY)) { blocked = true; break; }
      }
      if (blocked) {
        if (entity.velocityY > 0) entity.grounded = true;
        entity.y = previousY;
        entity.velocityY = 0;
      } else entity.y = nextY;
    }
  }
  if (entity.y >= scene.height - entity.height) { entity.y = scene.height - entity.height; entity.grounded = true; entity.velocityY = 0; }
}
function dispatchTriggerEvents() {
  const nextPairs = new Map();
  const movers = states.filter((item) => item.visible && item.bodyType === 'dynamic');
  const triggers = states.filter((item) => item.visible && item.trigger);
  for (const mover of movers) for (const trigger of triggers) {
    if (mover.id === trigger.id || !shapeOverlap(mover, trigger, mover.x, mover.y)) continue;
    const ids = [mover.id, trigger.id].sort();
    const key = ids.join(':');
    nextPairs.set(key, { entity: mover, other: trigger });
  }
  for (const [key, pair] of nextPairs) {
    if (activeTriggerPairs.has(key)) continue;
    const event = { entity: pair.entity, other: pair.other };
    for (const callback of eventHandlers.collisionEnter) callSafely(callback, [api, event], 'Collision enter handler error');
    for (const hook of hooks) {
      if (hook.entity.id === pair.entity.id) callSafely(hook.callbacks.onCollisionEnter, [api, hook.entity, pair.other], 'Script collision enter error');
      else if (hook.entity.id === pair.other.id) callSafely(hook.callbacks.onCollisionEnter, [api, hook.entity, pair.entity], 'Script collision enter error');
    }
  }
  for (const [key, pair] of activeTriggerPairs) {
    if (nextPairs.has(key)) continue;
    const event = { entity: pair.entity, other: pair.other };
    for (const callback of eventHandlers.collisionExit) callSafely(callback, [api, event], 'Collision exit handler error');
    for (const hook of hooks) {
      if (hook.entity.id === pair.entity.id) callSafely(hook.callbacks.onCollisionExit, [api, hook.entity, pair.other], 'Script collision exit error');
      else if (hook.entity.id === pair.other.id) callSafely(hook.callbacks.onCollisionExit, [api, hook.entity, pair.entity], 'Script collision exit error');
    }
  }
  activeTriggerPairs.clear();
  for (const [key, pair] of nextPairs) activeTriggerPairs.set(key, pair);
}
function drawEntity(raw, frame) {
  if (!raw.visible) return;
  const entity = poseAt(raw, frame);
  const image = raw.assetPath ? images.get(raw.assetPath) : null;
  ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, entity.opacity));
  ctx.translate(entity.x + entity.width/2, entity.y + entity.height/2);
  ctx.rotate((entity.rotation || 0) * Math.PI / 180);
  if (entity.type === 'tilemap') {
    const size = Math.max(8, Math.min(128, Number(entity.tileSize) || 32));
    const columns = Math.max(1, Math.min(128, Number(entity.tileColumns) || 16));
    const rows = Math.max(1, Math.min(128, Number(entity.tileRows) || 10));
    const tiles = Array.isArray(entity.tiles) ? entity.tiles : [];
    const palette = Array.isArray(entity.tilePalette) ? entity.tilePalette : ['#668b55','#a7c77b','#6d758a','#b98156'];
    for (let row = 0; row < rows && row * columns < 4096 && renderedTileCells < ${MAX_RUNTIME_TILE_CELLS}; row++) for (let column = 0; column < columns && row * columns + column < 4096 && renderedTileCells < ${MAX_RUNTIME_TILE_CELLS}; column++) {
      renderedTileCells++;
      const tile = tiles[row * columns + column] ?? -1; if (tile < 0) continue;
      ctx.fillStyle = palette[tile] || palette[0] || '#668b55';
      ctx.fillRect(-entity.width/2 + column*size, -entity.height/2 + row*size, size, size);
      ctx.strokeStyle = '#10182055'; ctx.lineWidth = 1; ctx.strokeRect(-entity.width/2 + column*size, -entity.height/2 + row*size, size, size);
    }
  } else if (entity.type === 'ellipse') {
    ctx.fillStyle = entity.color; ctx.beginPath(); ctx.ellipse(0,0,entity.width/2,entity.height/2,0,0,Math.PI*2); ctx.fill();
  } else if (entity.type === 'text') {
    ctx.fillStyle = entity.color; ctx.font = '600 ' + (entity.fontSize || 32) + 'px system-ui,sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle';
    const lines = String(entity.text || '').split('\\n').slice(0,8);
    lines.forEach((line,index) => ctx.fillText(line.slice(0,180),0,(index-(lines.length-1)/2)*(entity.fontSize || 32)*1.2,entity.width));
  } else if (entity.type === 'sprite' && image && image.complete && image.naturalWidth) {
    const frameWidth = Number(entity.frameWidth) > 0 ? Math.min(Number(entity.frameWidth), image.naturalWidth) : image.naturalWidth;
    const frameHeight = Number(entity.frameHeight) > 0 ? Math.min(Number(entity.frameHeight), image.naturalHeight) : image.naturalHeight;
    const columns = Math.max(1, Math.floor(image.naturalWidth / frameWidth));
    const availableFrames = Math.max(1, columns * Math.floor(image.naturalHeight / frameHeight));
    const count = Math.max(1, Math.min(256, availableFrames, Number(entity.frameCount) || 1));
    const rate = Math.max(1, Math.min(60, Number(entity.frameRate) || 8));
    const frameIndex = Math.floor(elapsed * rate) % count;
    const sx = (frameIndex % columns) * frameWidth; const sy = Math.floor(frameIndex / columns) * frameHeight;
    ctx.drawImage(image, sx, sy, Math.min(frameWidth, image.naturalWidth - sx), Math.min(frameHeight, image.naturalHeight - sy), -entity.width/2, -entity.height/2, entity.width, entity.height);
  } else {
    ctx.fillStyle = entity.color || '#70a2ee'; ctx.fillRect(-entity.width/2,-entity.height/2,entity.width,entity.height);
  }
  ctx.restore();
}
let last = performance.now();
let elapsed = 0;
let running = true;
function tick(now) {
  if (!running) return;
  const dt = Math.min(0.05, Math.max(0, (now-last)/1000)); last = now; elapsed += dt;
  for (const entity of states) collide(entity, dt);
  dispatchTriggerEvents();
  pressedThisFrame.clear();
  for (const hook of hooks) callSafely(hook.callbacks.onUpdate, [api, hook.entity, dt], 'Script update error');
  const frame = ((elapsed * (scene.fps || 24)) % Math.max(1, scene.duration || 120)) + 1;
  ctx.clearRect(0,0,canvas.width,canvas.height); ctx.fillStyle = scene.background || '#151d2e'; ctx.fillRect(0,0,canvas.width,canvas.height);
  renderedTileCells = 0;
  for (const entity of states) drawEntity(entity, frame);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
window.addEventListener('pagehide', () => { running = false; window.removeEventListener('keydown',keyDown); window.removeEventListener('keyup',keyUp); });
</script>
</body>
</html>`;
  return html
    .replace('__SCENE_JSON__', safeJson(scene))
    .replace('__SCRIPT_JSON__', safeJson(assets.scripts))
    .replace('__IMAGE_JSON__', safeJson(assets.images));
}

/**
 * A playtest surface isolated in a sandboxed iframe. The iframe gets no
 * same-origin access, storage access, or network connection. Project scripts
 * are user code and execute only inside this isolated frame.
 */
export class GameRuntime {
  private readonly root: HTMLDivElement;
  private readonly frame: HTMLIFrameElement;
  private disposed = false;
  private readonly messageListener: (event: MessageEvent) => void;

  constructor(host: HTMLElement, scene: GameSceneDocument, assets: GameRuntimeAssets, onExit: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'game-runtime-overlay';
    this.root.innerHTML = `<div class="game-runtime-toolbar"><strong>GAME PLAYTEST</strong><span>Sandboxed local runtime</span><button class="tool-button" type="button" data-runtime-exit>← Back to Studio</button></div><div class="game-runtime-frame"></div>`;
    this.frame = document.createElement('iframe');
    this.frame.title = 'Editor game playtest';
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.referrerPolicy = 'no-referrer';
    this.frame.srcdoc = buildGameRuntimeDocument(scene, assets);
    this.root.querySelector('[data-runtime-exit]')?.addEventListener('click', onExit);
    this.messageListener = (event: MessageEvent) => {
      if (event.source === this.frame.contentWindow && event.data?.type === 'editor-game-runtime-exit') onExit();
    };
    window.addEventListener('message', this.messageListener);
    this.frame.addEventListener('load', () => this.frame.contentWindow?.focus(), { once: true });
    this.root.querySelector('.game-runtime-frame')?.append(this.frame);
    host.append(this.root);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('message', this.messageListener);
    this.frame.src = 'about:blank';
    this.root.remove();
  }
}

export async function collectGameRuntimeAssets(
  scene: GameSceneDocument,
  listScripts: () => string[],
  loadText: (path: string) => Promise<string>,
  loadAsset: (path: string) => Promise<Blob>,
): Promise<GameRuntimeAssets> {
  const scriptPaths = [...new Set(scene.objects.map((object) => object.scriptPath).filter((path): path is string => Boolean(path)))];
  if (scriptPaths.length > MAX_SCRIPT_COUNT) throw new Error(`A scene can run at most ${MAX_SCRIPT_COUNT} attached scripts.`);
  const allowedScripts = new Set(listScripts());
  const scripts: Record<string, string> = {};
  for (const path of scriptPaths) {
    if (!allowedScripts.has(path) || !/\.js$/i.test(path) || path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error(`The attached script “${path}” is not a JavaScript file in this project.`);
    }
    const source = await loadText(path);
    if (new Blob([source]).size > MAX_SCRIPT_BYTES) throw new Error(`The script “${path}” is larger than 256 KiB.`);
    scripts[path] = source;
  }
  const imagePaths = [...new Set(scene.objects.filter((object) => object.type === 'sprite' && object.assetPath).map((object) => object.assetPath!))];
  const images: Record<string, string> = {};
  let totalImageBytes = 0;
  for (const path of imagePaths) {
    if (path.startsWith('/') || path.split('/').includes('..')) throw new Error(`The image path “${path}” is not a valid project-relative path.`);
    const blob = await loadAsset(path);
    if (!blob.type.startsWith('image/')) continue;
    if (blob.size > MAX_IMAGE_BYTES) throw new Error(`The image “${path}” is larger than 8 MiB and cannot be embedded in this playtest.`);
    totalImageBytes += blob.size;
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) throw new Error('The scene uses more than 24 MiB of images. Reduce the image sizes before playtesting.');
    images[path] = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(`Could not read image “${path}”.`));
      reader.onerror = () => reject(reader.error ?? new Error(`Could not read image “${path}”.`));
      reader.readAsDataURL(blob);
    });
  }
  return { scripts, images };
}
