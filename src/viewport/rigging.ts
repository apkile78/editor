export interface RigBone {
  id: string;
  name: string;
  parentId: string | null;
  position: [number, number, number];
  rotation: [number, number, number];
}

export interface RigDefinition {
  version: 1;
  bones: RigBone[];
  /** Four normalized bone influences for each geometry vertex. */
  weights: Array<[number, number, number, number]>;
}

export function createDefaultRig(minY: number, maxY: number, vertexY: number[]): RigDefinition {
  const height = Math.max(0.001, maxY - minY);
  return {
    version: 1,
    bones: [
      { id: 'root', name: 'Root', parentId: null, position: [0, minY, 0], rotation: [0, 0, 0] },
      { id: 'middle', name: 'Middle', parentId: 'root', position: [0, height / 2, 0], rotation: [0, 0, 0] },
      { id: 'tip', name: 'Tip', parentId: 'middle', position: [0, height / 2, 0], rotation: [0, 0, 0] },
    ],
    weights: vertexY.map((y) => {
      const t = Math.max(0, Math.min(1, (y - minY) / height));
      return (t < 0.5 ? [1 - t * 2, t * 2, 0, 0] : [0, 2 - t * 2, t * 2 - 1, 0]) as [number, number, number, number];
    }),
  };
}

export function validateRigDefinition(value: unknown): value is RigDefinition {
  if (!value || typeof value !== 'object') return false;
  const rig = value as Partial<RigDefinition>;
  if (rig.version !== 1 || !Array.isArray(rig.bones) || rig.bones.length < 2 || rig.bones.length > 128 || !Array.isArray(rig.weights) || rig.weights.length > 2000000) return false;
  if (rig.weights.some((weights) => !Array.isArray(weights) || weights.length !== 4 || !weights.every((weight) => typeof weight === 'number' && Number.isFinite(weight) && weight >= 0 && weight <= 1) || Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 1) > 0.001 || weights.some((weight, index) => index >= rig.bones!.length && weight > 0))) return false;
  const ids = new Set<string>();
  let roots = 0;
  for (const bone of rig.bones) {
    if (!bone || typeof bone.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(bone.id) || ids.has(bone.id) || typeof bone.name !== 'string' || !bone.name.trim() || bone.name.length > 80 || !Array.isArray(bone.position) || bone.position.length !== 3 || !bone.position.every((v) => typeof v === 'number' && Number.isFinite(v)) || !Array.isArray(bone.rotation) || bone.rotation.length !== 3 || !bone.rotation.every((v) => typeof v === 'number' && Number.isFinite(v))) return false;
    if (bone.parentId === null) roots++;
    else if (typeof bone.parentId !== 'string' || bone.parentId === bone.id) return false;
    ids.add(bone.id);
  }
  if (roots !== 1) return false;
  const byId = new Map(rig.bones.map((bone) => [bone.id, bone]));
  for (const bone of rig.bones) if (bone.parentId !== null && !byId.has(bone.parentId)) return false;
  for (const bone of rig.bones) {
    const seen = new Set<string>([bone.id]);
    let parent = bone.parentId;
    while (parent !== null) {
      if (seen.has(parent)) return false;
      seen.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
  }
  return true;
}
