export type GraphValueType = 'number' | 'boolean' | 'string' | 'vector2' | 'vector3' | 'color' | 'any';

export interface GraphPortDefinition {
  id: string;
  label: string;
  type: GraphValueType;
  defaultValue?: unknown;
}

export interface GraphNodeDefinition {
  type: string;
  label: string;
  category: string;
  inputs: GraphPortDefinition[];
  outputs: GraphPortDefinition[];
  evaluate: (inputs: Record<string, unknown>, values: Record<string, unknown>) => Record<string, unknown>;
}

export interface GraphNodeRecord {
  id: string;
  type: string;
  x: number;
  y: number;
  values: Record<string, unknown>;
}

export interface GraphLinkRecord {
  id: string;
  fromNode: string;
  fromPort: string;
  toNode: string;
  toPort: string;
}

export interface NodeGraphDocument {
  version: 1;
  nodes: GraphNodeRecord[];
  links: GraphLinkRecord[];
}

const numberPort = (id: string, label: string, defaultValue = 0): GraphPortDefinition => ({ id, label, type: 'number', defaultValue });

export const GRAPH_NODE_DEFINITIONS: GraphNodeDefinition[] = [
  { type: 'math.constant', label: 'Number', category: 'Values', inputs: [], outputs: [numberPort('value', 'Value')], evaluate: (_inputs, values) => ({ value: finiteNumber(values.value, 0) }) },
  { type: 'math.add', label: 'Add', category: 'Math', inputs: [numberPort('a', 'A'), numberPort('b', 'B')], outputs: [numberPort('value', 'Result')], evaluate: (inputs) => ({ value: finiteNumber(inputs.a, 0) + finiteNumber(inputs.b, 0) }) },
  { type: 'math.multiply', label: 'Multiply', category: 'Math', inputs: [numberPort('a', 'A'), numberPort('b', 'B')], outputs: [numberPort('value', 'Result')], evaluate: (inputs) => ({ value: finiteNumber(inputs.a, 0) * finiteNumber(inputs.b, 0) }) },
  { type: 'math.clamp', label: 'Clamp', category: 'Math', inputs: [numberPort('value', 'Value'), numberPort('min', 'Min', 0), numberPort('max', 'Max', 1)], outputs: [numberPort('value', 'Result')], evaluate: (inputs) => ({ value: Math.min(finiteNumber(inputs.max, 1), Math.max(finiteNumber(inputs.min, 0), finiteNumber(inputs.value, 0))) }) },
  { type: 'core.output', label: 'Output', category: 'Core', inputs: [numberPort('value', 'Value')], outputs: [], evaluate: (inputs) => ({ value: finiteNumber(inputs.value, 0) }) },
];

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function createDefaultNodeGraph(): NodeGraphDocument {
  return {
    version: 1,
    nodes: [
      { id: 'number-a', type: 'math.constant', x: 100, y: 130, values: { value: 12 } },
      { id: 'number-b', type: 'math.constant', x: 100, y: 360, values: { value: 8 } },
      { id: 'add-main', type: 'math.add', x: 440, y: 220, values: {} },
      { id: 'output-main', type: 'core.output', x: 790, y: 220, values: {} },
    ],
    links: [
      { id: 'link-a', fromNode: 'number-a', fromPort: 'value', toNode: 'add-main', toPort: 'a' },
      { id: 'link-b', fromNode: 'number-b', fromPort: 'value', toNode: 'add-main', toPort: 'b' },
      { id: 'link-result', fromNode: 'add-main', fromPort: 'value', toNode: 'output-main', toPort: 'value' },
    ],
  };
}

export function validateNodeGraph(value: unknown): NodeGraphDocument | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const graph = value as Partial<NodeGraphDocument>;
  if (graph.version !== 1 || !Array.isArray(graph.nodes) || !Array.isArray(graph.links) || graph.nodes.length > 500 || graph.links.length > 2000) return undefined;
  const definitions = new Map(GRAPH_NODE_DEFINITIONS.map((definition) => [definition.type, definition]));
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || node.id.length > 128 || ids.has(node.id) || !definitions.has(node.type)) return undefined;
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || Math.abs(node.x) > 100000 || Math.abs(node.y) > 100000 || !node.values || typeof node.values !== 'object' || Array.isArray(node.values)) return undefined;
    ids.add(node.id);
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const linkIds = new Set<string>();
  const occupiedInputs = new Set<string>();
  for (const link of graph.links) {
    if (!link || typeof link.id !== 'string' || !link.id || link.id.length > 128 || linkIds.has(link.id)) return undefined;
    linkIds.add(link.id);
    const source = byId.get(link.fromNode);
    const target = byId.get(link.toNode);
    const sourcePort = source && definitions.get(source.type)?.outputs.find((port) => port.id === link.fromPort);
    const targetPort = target && definitions.get(target.type)?.inputs.find((port) => port.id === link.toPort);
    if (!sourcePort || !targetPort || (sourcePort.type !== targetPort.type && sourcePort.type !== 'any' && targetPort.type !== 'any')) return undefined;
    const inputKey = `${link.toNode}:${link.toPort}`;
    if (occupiedInputs.has(inputKey)) return undefined;
    occupiedInputs.add(inputKey);
  }
  if (hasCycle(graph.nodes, graph.links)) return undefined;
  return structuredClone(graph as NodeGraphDocument);
}

function hasCycle(nodes: GraphNodeRecord[], links: GraphLinkRecord[]): boolean {
  const outgoing = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const link of links) outgoing.get(link.fromNode)?.push(link.toNode);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of outgoing.get(id) ?? []) if (visit(next)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return nodes.some((node) => visit(node.id));
}

export interface NodeGraphEvaluation {
  values: Record<string, Record<string, unknown>>;
  outputs: Array<{ nodeId: string; label: string; value: unknown }>;
  order: string[];
}

export function evaluateNodeGraph(graph: NodeGraphDocument): NodeGraphEvaluation {
  const valid = validateNodeGraph(graph);
  if (!valid) throw new Error('The graph is invalid or contains a cycle.');
  const definitions = new Map(GRAPH_NODE_DEFINITIONS.map((definition) => [definition.type, definition]));
  const incoming = new Map<string, GraphLinkRecord[]>();
  const dependencies = new Map(valid.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(valid.nodes.map((node) => [node.id, [] as string[]]));
  for (const link of valid.links) {
    const key = `${link.toNode}:${link.toPort}`;
    incoming.set(key, [...(incoming.get(key) ?? []), link]);
    dependencies.set(link.toNode, (dependencies.get(link.toNode) ?? 0) + 1);
    outgoing.get(link.fromNode)?.push(link.toNode);
  }
  const queue = valid.nodes.filter((node) => dependencies.get(node.id) === 0).map((node) => node.id);
  const byId = new Map(valid.nodes.map((node) => [node.id, node]));
  const results: Record<string, Record<string, unknown>> = {};
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    const node = byId.get(id)!;
    const definition = definitions.get(node.type)!;
    const inputs: Record<string, unknown> = {};
    for (const port of definition.inputs) {
      const link = incoming.get(`${id}:${port.id}`)?.[0];
      inputs[port.id] = link ? results[link.fromNode]?.[link.fromPort] : port.defaultValue;
    }
    results[id] = definition.evaluate(inputs, node.values);
    order.push(id);
    for (const next of outgoing.get(id) ?? []) {
      const remaining = (dependencies.get(next) ?? 1) - 1;
      dependencies.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  const outputs = valid.nodes.filter((node) => node.type === 'core.output').map((node) => ({
    nodeId: node.id, label: node.values.label ? String(node.values.label) : 'Output', value: results[node.id]?.value ?? 0,
  }));
  return { values: results, outputs, order };
}

export class NodeGraphEditor {
  private graph: NodeGraphDocument;
  private selectedId?: string;
  private pendingSource?: { nodeId: string; portId: string };
  private dragging?: { nodeId: string; startX: number; startY: number; originX: number; originY: number };
  private readonly definitions = new Map(GRAPH_NODE_DEFINITIONS.map((definition) => [definition.type, definition]));

  constructor(private readonly host: HTMLElement, graph: NodeGraphDocument, private readonly onChange: (graph: NodeGraphDocument) => void) {
    this.graph = structuredClone(graph);
    this.render();
  }

  dispose(): void { this.host.replaceChildren(); }

  private commit(): void {
    this.onChange(structuredClone(this.graph));
    this.render();
  }

  private addNode(type: string): void {
    if (this.graph.nodes.length >= 500) { window.alert('This graph has reached the 500-node limit.'); return; }
    const definition = this.definitions.get(type);
    if (!definition) return;
    const id = `node-${crypto.randomUUID()}`;
    const node: GraphNodeRecord = { id, type, x: 180 + Math.random() * 260, y: 130 + Math.random() * 180, values: type === 'math.constant' ? { value: 1 } : {} };
    this.graph.nodes.push(node);
    this.selectedId = id;
    this.commit();
  }

  private removeSelected(): void {
    if (!this.selectedId) return;
    const id = this.selectedId;
    this.graph.nodes = this.graph.nodes.filter((node) => node.id !== id);
    this.graph.links = this.graph.links.filter((link) => link.fromNode !== id && link.toNode !== id);
    this.selectedId = undefined;
    this.commit();
  }

  private render(): void {
    const evaluation = evaluateNodeGraph(this.graph);
    this.host.innerHTML = `
      <div class="node-studio">
        <div class="node-toolbar">
          <div class="node-add-menu">${GRAPH_NODE_DEFINITIONS.map((definition) => `<button type="button" data-add-node="${definition.type}">＋ ${definition.label}</button>`).join('')}</div>
          <div class="node-toolbar-actions"><button type="button" data-node-action="delete" ${this.selectedId ? '' : 'disabled'}>Delete node</button><button type="button" data-node-action="export">Export JSON</button><button type="button" data-node-action="import">Import JSON</button></div>
        </div>
        <div class="node-workspace">
          <div class="node-canvas-scroll"><div class="node-canvas" id="node-canvas">
            <svg class="node-links" viewBox="0 0 1800 1100" aria-hidden="true">${this.graph.links.map((link) => this.renderLink(link)).join('')}</svg>
            ${this.graph.nodes.map((node) => this.renderNode(node)).join('')}
          </div></div>
          <aside class="node-inspector">
            <strong>GRAPH EVALUATION</strong>
            <div class="node-evaluation-order">${evaluation.order.length} nodes evaluated · topological order</div>
            ${evaluation.outputs.map((output, index) => `<div class="node-output-value"><span>${escapeHtml(output.label || `Output ${index + 1}`)}</span><b>${escapeHtml(String(output.value))}</b></div>`).join('') || '<div class="node-empty">Add an Output node to inspect a result.</div>'}
            <div class="node-connection-help">${this.pendingSource ? 'Choose an input port to complete this connection.' : 'Click an output port, then a compatible input port to connect nodes.'}</div>
            <div class="node-validation">✓ Graph validated · cycles blocked · typed ports</div>
          </aside>
        </div>
      </div>`;
    this.host.querySelectorAll<HTMLButtonElement>('[data-add-node]').forEach((button) => button.addEventListener('click', () => this.addNode(button.dataset.addNode!)));
    this.host.querySelector<HTMLButtonElement>('[data-node-action="delete"]')?.addEventListener('click', () => this.removeSelected());
    this.host.querySelector<HTMLButtonElement>('[data-node-action="export"]')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(this.graph, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'graph.json'; anchor.click(); URL.revokeObjectURL(url);
    });
    this.host.querySelector<HTMLButtonElement>('[data-node-action="import"]')?.addEventListener('click', () => {
      const raw = window.prompt('Paste a version 1 node graph JSON document:');
      if (!raw) return;
      try {
        const parsed = validateNodeGraph(JSON.parse(raw));
        if (!parsed) throw new Error('The graph failed schema, port, or cycle validation.');
        this.graph = parsed; this.selectedId = undefined; this.pendingSource = undefined; this.commit();
      } catch (error) { window.alert(error instanceof Error ? error.message : 'Could not import graph.'); }
    });
    this.host.querySelectorAll<HTMLButtonElement>('[data-node-select]').forEach((button) => button.addEventListener('click', () => {
      this.selectedId = button.dataset.nodeSelect;
      this.render();
    }));
    this.host.querySelectorAll<HTMLButtonElement>('[data-port]').forEach((button) => button.addEventListener('click', () => {
      const nodeId = button.dataset.nodeNode!;
      const portId = button.dataset.port!;
      const direction = button.dataset.direction!;
      if (direction === 'output') { this.pendingSource = { nodeId, portId }; this.render(); return; }
      if (!this.pendingSource || this.pendingSource.nodeId === nodeId) return;
      const link: GraphLinkRecord = { id: `link-${crypto.randomUUID()}`, fromNode: this.pendingSource.nodeId, fromPort: this.pendingSource.portId, toNode: nodeId, toPort: portId };
      const candidate = { ...this.graph, links: [...this.graph.links.filter((item) => !(item.toNode === nodeId && item.toPort === portId)), link] };
      const validated = validateNodeGraph(candidate);
      if (!validated) { window.alert('Connection rejected: ports must have compatible types and cannot create a cycle.'); return; }
      this.graph = validated; this.pendingSource = undefined; this.commit();
    }));
    this.host.querySelectorAll<HTMLInputElement>('[data-node-value]').forEach((input) => input.addEventListener('change', () => {
      const node = this.graph.nodes.find((item) => item.id === input.dataset.nodeId);
      if (!node) return;
      node.values.value = Number(input.value);
      this.commit();
    }));
    this.host.querySelectorAll<HTMLElement>('[data-node-drag]').forEach((handle) => {
      handle.addEventListener('pointerdown', (event) => {
        const nodeId = handle.dataset.nodeDrag!;
        const node = this.graph.nodes.find((item) => item.id === nodeId);
        if (!node) return;
        this.selectedId = nodeId;
        this.dragging = { nodeId, startX: event.clientX, startY: event.clientY, originX: node.x, originY: node.y };
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', (event) => {
        if (!this.dragging || this.dragging.nodeId !== handle.dataset.nodeDrag) return;
        const node = this.graph.nodes.find((item) => item.id === this.dragging!.nodeId);
        if (!node) return;
        node.x = Math.max(0, this.dragging.originX + event.clientX - this.dragging.startX);
        node.y = Math.max(0, this.dragging.originY + event.clientY - this.dragging.startY);
        const card = handle.closest<HTMLElement>('.graph-node');
        if (card) { card.style.left = `${node.x}px`; card.style.top = `${node.y}px`; }
        this.host.querySelector('.node-links')?.replaceChildren();
        const svg = this.host.querySelector<SVGSVGElement>('.node-links');
        if (svg) svg.innerHTML = this.graph.links.map((link) => this.renderLink(link)).join('');
      });
      handle.addEventListener('pointerup', () => {
        if (!this.dragging) return;
        this.dragging = undefined;
        this.onChange(structuredClone(this.graph));
      });
    });
  }

  private renderNode(node: GraphNodeRecord): string {
    const definition = this.definitions.get(node.type)!;
    const selected = node.id === this.selectedId;
    const safeId = escapeHtml(node.id);
    const inputs = definition.inputs.map((port) => `<button type="button" class="graph-port input-port" data-port="${port.id}" data-node-node="${safeId}" data-direction="input" title="${port.label}: ${port.type}"><i></i><span>${port.label}</span></button>`).join('');
    const outputs = definition.outputs.map((port) => `<button type="button" class="graph-port output-port" data-port="${port.id}" data-node-node="${safeId}" data-direction="output" title="${port.label}: ${port.type}"><span>${port.label}</span><i></i></button>`).join('');
    const editor = node.type === 'math.constant' ? `<label class="graph-value-editor">Value<input type="number" step="any" data-node-value data-node-id="${node.id}" value="${finiteNumber(node.values.value, 0)}"></label>` : '';
    return `<article class="graph-node ${selected ? 'selected' : ''}" data-node-card="${safeId}" style="left:${node.x}px;top:${node.y}px">
      <header class="graph-node-header" data-node-drag="${safeId}"><span>${definition.category}</span><button type="button" data-node-select="${safeId}" aria-label="Select ${definition.label} node">${definition.label}</button></header>
      ${editor}<div class="graph-node-ports"><div class="graph-node-inputs">${inputs}</div><div class="graph-node-outputs">${outputs}</div></div>
    </article>`;
  }

  private renderLink(link: GraphLinkRecord): string {
    const source = this.graph.nodes.find((node) => node.id === link.fromNode);
    const target = this.graph.nodes.find((node) => node.id === link.toNode);
    if (!source || !target) return '';
    const sourceDefinition = this.definitions.get(source.type)!;
    const targetDefinition = this.definitions.get(target.type)!;
    const sourceIndex = sourceDefinition.outputs.findIndex((port) => port.id === link.fromPort);
    const targetIndex = targetDefinition.inputs.findIndex((port) => port.id === link.toPort);
    const sourceOffset = 34 + (source.type === 'math.constant' ? 42 : 0) + 17 + Math.max(0, sourceIndex) * 26;
    const targetOffset = 34 + (target.type === 'math.constant' ? 42 : 0) + 17 + Math.max(0, targetIndex) * 26;
    const sx = source.x + 220; const sy = source.y + sourceOffset;
    const tx = target.x; const ty = target.y + targetOffset;
    const bend = Math.max(45, Math.abs(tx - sx) * 0.45);
    return `<path d="M ${sx} ${sy} C ${sx + bend} ${sy}, ${tx - bend} ${ty}, ${tx} ${ty}" />`;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}
