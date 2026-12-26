// Reading and writing .glb model files: a header, a JSON part that describes the lists of numbers, and the numbers themselves.

export interface Accessor { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }
export interface BufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number; extensions?: Record<string, unknown> }
export interface Gltf {
  accessors: Accessor[];
  bufferViews: BufferView[];
  buffers: Array<{ byteLength: number; extensions?: Record<string, unknown> }>;
  meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number }> }>;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export function readGlb(file: Buffer): { gltf: Gltf; contents: Uint8Array } {
  const jsonLength = file.readUInt32LE(12);
  return { gltf: JSON.parse(file.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf, contents: new Uint8Array(file.subarray(28 + jsonLength)) };
}

export function writeGlb(gltf: Gltf, contents: Uint8Array): Buffer {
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
