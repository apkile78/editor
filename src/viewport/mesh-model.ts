export interface EditableMeshData {
  vertices: Array<[number, number, number]>;
  faces: number[][];
}

export interface MeshValidation {
  valid: boolean;
  errors: string[];
}

export function createEditableCube(size = 1.25): EditableMeshData {
  const h = size / 2;
  return {
    vertices: [
      [-h,-h,-h], [h,-h,-h], [h,h,-h], [-h,h,-h],
      [-h,-h,h], [h,-h,h], [h,h,h], [-h,h,h],
    ],
    faces: [
      [0,3,2,1], [4,5,6,7], [0,1,5,4],
      [1,2,6,5], [2,3,7,6], [3,0,4,7],
    ],
  };
}

export function validateEditableMesh(mesh: EditableMeshData): MeshValidation {
  const errors: string[] = [];
  if (!Array.isArray(mesh.vertices) || mesh.vertices.length < 3) errors.push('A mesh needs at least three vertices.');
  if (!Array.isArray(mesh.faces) || mesh.faces.length < 1) errors.push('A mesh needs at least one face.');
  mesh.vertices.forEach((vertex, index) => {
    if (!Array.isArray(vertex) || vertex.length !== 3 || !vertex.every(Number.isFinite)) errors.push(`Vertex ${index} is not a finite 3D coordinate.`);
  });
  mesh.faces.forEach((face, index) => {
    if (!Array.isArray(face) || face.length < 3) { errors.push(`Face ${index} needs at least three vertices.`); return; }
    if (new Set(face).size !== face.length) errors.push(`Face ${index} repeats a vertex.`);
    if (face.some((vertex) => !Number.isInteger(vertex) || vertex < 0 || vertex >= mesh.vertices.length)) errors.push(`Face ${index} references a missing vertex.`);
  });
  return { valid: errors.length === 0, errors };
}

export function moveMeshVertex(mesh: EditableMeshData, vertexIndex: number, position: [number, number, number]): EditableMeshData {
  if (!validateEditableMesh(mesh).valid) throw new Error('Cannot edit an invalid mesh.');
  if (!Number.isInteger(vertexIndex) || !mesh.vertices[vertexIndex]) throw new RangeError('Vertex index is out of range.');
  if (!position.every(Number.isFinite)) throw new TypeError('Vertex coordinates must be finite numbers.');
  const vertices = mesh.vertices.map((vertex) => [...vertex] as [number, number, number]);
  vertices[vertexIndex] = [...position];
  return { vertices, faces: mesh.faces.map((face) => [...face]) };
}

export function extrudeMeshFace(mesh: EditableMeshData, faceIndex: number, distance = 0.5): EditableMeshData {
  const validation = validateEditableMesh(mesh);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const face = mesh.faces[faceIndex];
  if (!face) throw new RangeError('Face index is out of range.');
  if (!Number.isFinite(distance) || distance <= 0 || distance > 100) throw new RangeError('Extrusion distance must be greater than zero and no more than 100.');
  const points = face.map((index) => mesh.vertices[index]);
  const a = points[0], b = points[1], c = points[2];
  const ab: [number,number,number] = [b[0]-a[0],b[1]-a[1],b[2]-a[2]];
  const ac: [number,number,number] = [c[0]-a[0],c[1]-a[1],c[2]-a[2]];
  const normal: [number,number,number] = [ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
  const length = Math.hypot(...normal);
  if (length < 1e-8) throw new Error('Cannot extrude a degenerate face.');
  const offset = normal.map((value) => value / length * distance) as [number,number,number];
  const vertices = mesh.vertices.map((vertex) => [...vertex] as [number,number,number]);
  const raised = face.map((index) => {
    const vertex = mesh.vertices[index];
    vertices.push([vertex[0]+offset[0],vertex[1]+offset[1],vertex[2]+offset[2]]);
    return vertices.length - 1;
  });
  const faces = mesh.faces.filter((_, index) => index !== faceIndex).map((item) => [...item]);
  faces.push(raised);
  for (let i=0;i<face.length;i++) {
    const next=(i+1)%face.length;
    faces.push([face[i],face[next],raised[next],raised[i]]);
  }
  return { vertices, faces };
}

export function toBufferGeometry(mesh: EditableMeshData): { positions: number[]; indices: number[] } {
  const validation = validateEditableMesh(mesh);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const positions = mesh.vertices.flatMap((vertex) => vertex);
  const indices: number[] = [];
  for (const face of mesh.faces) {
    for (let i=1;i<face.length-1;i++) indices.push(face[0],face[i],face[i+1]);
  }
  return { positions, indices };
}
