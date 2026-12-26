// Packs the model files in public/models with meshoptimizer (github.com/zeux/meshoptimizer, MIT), so the game opens faster:
// about a quarter of the size. The game unpacks them with the small decoder that comes with three. meshoptimizer's own
// tool, gltfpack, throws away the column that says which body part a corner belongs to, so this does the packing itself.
// Whole numbers come back exactly; places come back to a fraction of a millimetre. Every packed file is unpacked and compared.
//
//   npm run models:pack        (after making a model file anew; files that are packed already are left alone)

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const FOLDER = 'public/models';
const PACKED = 'EXT_meshopt_compression';
// How exactly decimals are kept, in bits: 15 is under 0.1 mm on a person.
const PLACE_BITS = 15;
const OTHER_DECIMAL_BITS = 12;
const FLOAT = 5126;
const NOWHERE = 0xffffffff;
const NUMBERS_PER: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const BYTES_PER: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

interface Accessor { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }
interface BufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number; extensions?: Record<string, unknown> }
interface Gltf {
  accessors: Accessor[];
  bufferViews: BufferView[];
  buffers: Array<{ byteLength: number; extensions?: Record<string, unknown> }>;
  meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number }> }>;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

function readGlb(file: Buffer): { gltf: Gltf; contents: Uint8Array } {
  const jsonLength = file.readUInt32LE(12);
  return { gltf: JSON.parse(file.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf, contents: new Uint8Array(file.subarray(28 + jsonLength)) };
}

function writeGlb(gltf: Gltf, contents: Uint8Array): Buffer {
  const padded = (bytes: Uint8Array, filler: number) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, filler)]);
  const [json, binary] = [padded(Buffer.from(JSON.stringify(gltf)), 0x20), padded(contents, 0)];
  const header = Buffer.alloc(12);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + binary.length, 8);
  const chunkHeader = (length: number, type: string) => {
    const bytes = Buffer.alloc(8);
    bytes.writeUInt32LE(length, 0);
    bytes.write(type, 4, 'latin1');
    return bytes;
  };
  return Buffer.concat([header, chunkHeader(json.length, 'JSON'), json, chunkHeader(binary.length, 'BIN\0'), binary]);
}

function pack(name: string, file: Buffer): Buffer | null {
  const { gltf, contents } = readGlb(file);
  if (gltf.extensionsUsed?.includes(PACKED)) return null;
  const usedBy = new Map<number, number>();
  for (const { bufferView } of gltf.accessors) usedBy.set(bufferView, (usedBy.get(bufferView) ?? 0) + 1);
  if ([...usedBy.values()].some((count) => count > 1) || gltf.accessors.some((accessor) => accessor.byteOffset)) throw new Error(`${name}: this tool expects every list of numbers to lie by itself`);

  const strideOf = (accessor: Accessor) => gltf.bufferViews[accessor.bufferView].byteStride ?? NUMBERS_PER[accessor.type] * BYTES_PER[accessor.componentType];
  const bytesOf = (accessor: Accessor) => {
    const { byteOffset = 0 } = gltf.bufferViews[accessor.bufferView];
    const stride = strideOf(accessor);
    const bytes = new Uint8Array(accessor.count * stride);
    // The last row may be shorter than the others: its padding is left out of some files.
    bytes.set(contents.subarray(byteOffset, Math.min(byteOffset + bytes.length, byteOffset + gltf.bufferViews[accessor.bufferView].byteLength)));
    return bytes;
  };
  const listOf = new Map<Accessor, Uint8Array>(gltf.accessors.map((accessor) => [accessor, bytesOf(accessor)]));

  // Corners and triangles in the order the graphics card likes best, which also packs smallest.
  const triangleLists = new Set<Accessor>();
  for (const { primitives } of gltf.meshes) {
    for (const { attributes, indices } of primitives) {
      const triangles = gltf.accessors[indices];
      if (triangleLists.has(triangles)) throw new Error(`${name}: two shapes share their triangles`);
      triangleLists.add(triangles);
      const bytes = listOf.get(triangles)!;
      const corners = triangles.componentType === 5125 ? new Uint32Array(bytes.buffer) : Uint32Array.from(new Uint16Array(bytes.buffer));
      const [newPlaceOf, cornerCount] = MeshoptEncoder.reorderMesh(corners, true, true);
      listOf.set(triangles, new Uint8Array(triangles.componentType === 5125 ? corners.buffer : Uint16Array.from(corners).buffer));
      for (const accessor of Object.values(attributes).map((index) => gltf.accessors[index])) {
        const [before, stride] = [listOf.get(accessor)!, strideOf(accessor)];
        const after = new Uint8Array(cornerCount * stride);
        // A corner that belongs to no triangle is left out.
        for (let corner = 0; corner < accessor.count; corner++) if (newPlaceOf[corner] !== NOWHERE) after.set(before.subarray(corner * stride, (corner + 1) * stride), newPlaceOf[corner] * stride);
        accessor.count = cornerCount;
        listOf.set(accessor, after);
      }
    }
  }
  const placeLists = new Set(gltf.meshes.flatMap(({ primitives }) => primitives.map(({ attributes }) => gltf.accessors[attributes.POSITION])));
  const cornerLists = new Set(gltf.meshes.flatMap(({ primitives }) => primitives.flatMap(({ attributes }) => Object.values(attributes).map((index) => gltf.accessors[index]))));

  const pieces: Uint8Array[] = [];
  let length = 0;
  let unpackedLength = 0;
  const add = (bytes: Uint8Array) => {
    const byteOffset = length;
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    pieces.push(padded);
    length += padded.length;
    return byteOffset;
  };
  gltf.bufferViews = gltf.accessors.map((accessor): BufferView => {
    const list = listOf.get(accessor)!;
    const stride = strideOf(accessor);
    const { target } = gltf.bufferViews[accessor.bufferView];
    const isTriangles = triangleLists.has(accessor);
    // The bones' resting places are few, and must stay exact.
    if (!isTriangles && !cornerLists.has(accessor)) return { buffer: 0, byteOffset: add(list), byteLength: list.length };

    const hasDecimals = accessor.componentType === FLOAT;
    const rows = hasDecimals ? MeshoptEncoder.encodeFilterExp(new Float32Array(list.buffer), accessor.count, stride, placeLists.has(accessor) ? PLACE_BITS : OTHER_DECIMAL_BITS) : list;
    const mode = isTriangles ? 'TRIANGLES' : 'ATTRIBUTES';
    const packed = MeshoptEncoder.encodeGltfBuffer(rows, accessor.count, stride, mode);
    const filter = hasDecimals ? 'EXPONENTIAL' : 'NONE';
    const unpacked = new Uint8Array(list.length);
    MeshoptDecoder.decodeGltfBuffer(unpacked, accessor.count, stride, packed, mode, filter);
    checkSame(name, accessor, list, unpacked, isTriangles);

    const view = { buffer: 1, byteOffset: unpackedLength, byteLength: list.length, ...(!isTriangles && { byteStride: stride }), ...(target && { target }), extensions: { [PACKED]: { buffer: 0, byteOffset: add(packed), byteLength: packed.length, byteStride: stride, count: accessor.count, mode, filter } } };
    unpackedLength += Math.ceil(list.length / 4) * 4;
    return view;
  });
  gltf.accessors.forEach((accessor, index) => (accessor.bufferView = index));
  // The second buffer is only a promise of what unpacking gives; it has no bytes in the file.
  gltf.buffers = [{ byteLength: length }, { byteLength: unpackedLength, extensions: { [PACKED]: { fallback: true } } }];
  gltf.extensionsUsed = [...(gltf.extensionsUsed ?? []), PACKED];
  gltf.extensionsRequired = [...(gltf.extensionsRequired ?? []), PACKED];
  return writeGlb(gltf, Buffer.concat(pieces));
}

function checkSame(name: string, accessor: Accessor, before: Uint8Array, after: Uint8Array, isTriangles: boolean): void {
  if (accessor.componentType === FLOAT) {
    const [exact, close] = [new Float32Array(before.buffer), new Float32Array(after.buffer)];
    const furthest = exact.reduce((most, value, index) => Math.max(most, Math.abs(value - close[index])), 0);
    if (furthest > 0.001) throw new Error(`${name}: packing moved something by ${furthest}`);
    return;
  }
  if (isTriangles) {
    // A triangle may start at another of its corners, as long as they go round the same way.
    const read = (bytes: Uint8Array) => (accessor.componentType === 5125 ? new Uint32Array(bytes.buffer) : new Uint16Array(bytes.buffer));
    const [one, other] = [read(before), read(after)];
    for (let first = 0; first < one.length; first += 3) {
      const isSame = [0, 1, 2].some((turn) => [0, 1, 2].every((corner) => one[first + corner] === other[first + ((corner + turn) % 3)]));
      if (!isSame) throw new Error(`${name}: packing changed a triangle`);
    }
    return;
  }
  if (before.some((byte, index) => byte !== after[index])) throw new Error(`${name}: packing changed a number`);
}

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
for (const fileName of (await readdir(FOLDER)).filter((each) => each.endsWith('.glb'))) {
  const before = await readFile(`${FOLDER}/${fileName}`);
  const after = pack(fileName, before);
  if (after) await writeFile(`${FOLDER}/${fileName}`, after);
  console.log(after ? `${fileName}: ${Math.round(before.length / 1024)} KB → ${Math.round(after.length / 1024)} KB` : `${fileName}: packed already`);
}
