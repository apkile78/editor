export type MaterialNodeType = 'pbr' | 'output';

export interface MaterialNode {
  id: string;
  type: MaterialNodeType;
  color?: string;
  roughness?: number;
  metalness?: number;
}

export interface MaterialLink {
  from: string;
  to: string;
  output: 'surface';
  input: 'surface';
}

export interface MaterialGraph {
  version: 1;
  nodes: MaterialNode[];
  links: MaterialLink[];
}

export interface PbrMaterialValues {
  color: string;
  roughness: number;
  metalness: number;
}

export function createDefaultMaterialGraph(values: PbrMaterialValues = { color: '#7f9ed1', roughness: 0.62, metalness: 0.05 }): MaterialGraph {
  return {
    version: 1,
    nodes: [
      { id: 'pbr', type: 'pbr', ...values },
      { id: 'output', type: 'output' },
    ],
    links: [{ from: 'pbr', to: 'output', output: 'surface', input: 'surface' }],
  };
}

export function validateMaterialGraph(graph: MaterialGraph): string[] {
  const errors: string[] = [];
  if (!graph || graph.version !== 1 || !Array.isArray(graph.nodes) || !Array.isArray(graph.links)) return ['Unsupported material graph format.'];
  if (graph.nodes.some((node) => !node || typeof node.id !== 'string' || !['pbr', 'output'].includes(node.type))) return ['Material graph contains an invalid node.'];
  const pbr = graph.nodes.filter((node) => node.type === 'pbr');
  const output = graph.nodes.filter((node) => node.type === 'output');
  if (pbr.length !== 1 || output.length !== 1) errors.push('A material graph needs one PBR node and one output node.');
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (graph.nodes.some((node) => !node.id.trim())) errors.push('Material node IDs cannot be empty.');
  if (ids.size !== graph.nodes.length) errors.push('Material node IDs must be unique.');
  if (graph.links.length !== 1 || graph.links[0]?.from !== pbr[0]?.id || graph.links[0]?.to !== output[0]?.id || graph.links[0]?.output !== 'surface' || graph.links[0]?.input !== 'surface') errors.push('Connect the PBR surface output to the material output.');
  if (pbr[0]) {
    if (typeof pbr[0].color !== 'string' || !/^#[0-9a-f]{6}$/i.test(pbr[0].color)) errors.push('PBR base color must be a six-digit hex color.');
    if (!Number.isFinite(pbr[0].roughness) || (pbr[0].roughness as number) < 0 || (pbr[0].roughness as number) > 1) errors.push('Roughness must be between 0 and 1.');
    if (!Number.isFinite(pbr[0].metalness) || (pbr[0].metalness as number) < 0 || (pbr[0].metalness as number) > 1) errors.push('Metalness must be between 0 and 1.');
  }
  return errors;
}

export function updatePbrNode(graph: MaterialGraph, values: Partial<PbrMaterialValues>): MaterialGraph {
  const errors = validateMaterialGraph(graph);
  if (errors.length) throw new Error(errors.join(' '));
  const nodes = graph.nodes.map((node) => node.type === 'pbr' ? { ...node, ...values } : { ...node });
  const next = { version: 1 as const, nodes, links: graph.links.map((link) => ({ ...link })) };
  const nextErrors = validateMaterialGraph(next);
  if (nextErrors.length) throw new Error(nextErrors.join(' '));
  return next;
}

export function evaluateMaterialGraph(graph: MaterialGraph): PbrMaterialValues {
  const errors = validateMaterialGraph(graph);
  if (errors.length) throw new Error(errors.join(' '));
  const node = graph.nodes.find((item) => item.type === 'pbr')!;
  return { color: node.color!, roughness: node.roughness!, metalness: node.metalness! };
}
