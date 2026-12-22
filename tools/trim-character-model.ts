// Makes the player's model file from a downloaded original:
//   npm run model:trim -- path/to/original.glb
// The original (Universal Animation Library by Quaternius) carries dozens of animations, fighting ones among
// them. The game has no combat, so only the animations named in data/config/character.json → model → clips
// are kept. That also makes the file much smaller.
//
// A GLB file is a header, a block of JSON that describes the model, and a block of raw numbers. The JSON points
// into the numbers through "accessors", which point at "buffer views" (slices of the block).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { character } from '../src/config/worldConfig';

const GLB_MAGIC = 0x46546c67; // the letters "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const BINARY_CHUNK = 0x004e4942; // "BIN"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

interface GltfDocument {
  accessors: Array<{ bufferView?: number }>;
  bufferViews: Array<{ buffer: number; byteOffset?: number; byteLength: number }>;
  buffers: Array<{ byteLength: number }>;
  meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices?: number }> }>;
  skins?: Array<{ inverseBindMatrices?: number }>;
  animations: Array<{ name: string; samplers: Array<{ input: number; output: number }> }>;
}

const originalPath = process.argv[2];
if (!originalPath) throw new Error('Say which file to trim: npm run model:trim -- path/to/original.glb');

const model = character.model;
const clipNamesToKeep = new Set(Object.values(model.clips));

const original = await readFile(originalPath);
if (original.readUInt32LE(0) !== GLB_MAGIC) throw new Error(`${originalPath} is not a GLB file`);
const jsonBytes = original.readUInt32LE(HEADER_BYTES);
if (original.readUInt32LE(HEADER_BYTES + 4) !== JSON_CHUNK) throw new Error('The first block of the file is not its JSON');
const document = JSON.parse(original.subarray(HEADER_BYTES + CHUNK_HEADER_BYTES, HEADER_BYTES + CHUNK_HEADER_BYTES + jsonBytes).toString('utf8')) as GltfDocument;
const binaryStart = HEADER_BYTES + CHUNK_HEADER_BYTES + jsonBytes + CHUNK_HEADER_BYTES;
const binary = original.subarray(binaryStart, binaryStart + original.readUInt32LE(binaryStart - CHUNK_HEADER_BYTES));

const namesInFile = new Set(document.animations.map((animation) => animation.name));
for (const clipName of clipNamesToKeep) {
  if (!namesInFile.has(clipName)) throw new Error(`character.json names the animation "${clipName}", but the file has none of that name. It has: ${[...namesInFile].join(', ')}`);
}
const animationsBefore = document.animations.length;
document.animations = document.animations.filter((animation) => clipNamesToKeep.has(animation.name));

// Every accessor still pointed at, in the order they were, with its new number.
const accessorsInUse = new Set<number>();
for (const mesh of document.meshes) {
  for (const primitive of mesh.primitives) {
    for (const accessor of Object.values(primitive.attributes)) accessorsInUse.add(accessor);
    if (primitive.indices !== undefined) accessorsInUse.add(primitive.indices);
  }
}
for (const skin of document.skins ?? []) if (skin.inverseBindMatrices !== undefined) accessorsInUse.add(skin.inverseBindMatrices);
for (const animation of document.animations) {
  for (const sampler of animation.samplers) {
    accessorsInUse.add(sampler.input);
    accessorsInUse.add(sampler.output);
  }
}
const newAccessorNumber = new Map([...accessorsInUse].sort((first, second) => first - second).map((oldNumber, newNumber) => [oldNumber, newNumber]));
const renumbered = (oldNumber: number) => newAccessorNumber.get(oldNumber)!;

// The numbers those accessors read are copied into a new, smaller block, each slice starting on a multiple of
// four bytes as the format asks.
const viewsInUse = [...new Set([...accessorsInUse].flatMap((accessor) => document.accessors[accessor].bufferView ?? []))].sort((first, second) => first - second);
const newViewNumber = new Map(viewsInUse.map((oldNumber, newNumber) => [oldNumber, newNumber]));
const slices: Buffer[] = [];
let bytesSoFar = 0;
const newViews = viewsInUse.map((oldNumber) => {
  const view = document.bufferViews[oldNumber];
  const slice = binary.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  const padding = Buffer.alloc((4 - (slice.length % 4)) % 4);
  const moved = { ...view, byteOffset: bytesSoFar };
  slices.push(slice, padding);
  bytesSoFar += slice.length + padding.length;
  return moved;
});
const newBinary = Buffer.concat(slices);

document.accessors = [...newAccessorNumber.keys()].map((oldNumber) => {
  const accessor = document.accessors[oldNumber];
  return accessor.bufferView === undefined ? accessor : { ...accessor, bufferView: newViewNumber.get(accessor.bufferView)! };
});
document.bufferViews = newViews;
document.buffers = [{ byteLength: newBinary.length }];
for (const mesh of document.meshes) {
  for (const primitive of mesh.primitives) {
    for (const attribute of Object.keys(primitive.attributes)) primitive.attributes[attribute] = renumbered(primitive.attributes[attribute]);
    if (primitive.indices !== undefined) primitive.indices = renumbered(primitive.indices);
  }
}
for (const skin of document.skins ?? []) if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = renumbered(skin.inverseBindMatrices);
for (const animation of document.animations) {
  for (const sampler of animation.samplers) {
    sampler.input = renumbered(sampler.input);
    sampler.output = renumbered(sampler.output);
  }
}

// The JSON block is padded with spaces to a multiple of four bytes.
const jsonText = JSON.stringify(document);
const newJson = Buffer.from(jsonText + ' '.repeat((4 - (Buffer.byteLength(jsonText) % 4)) % 4), 'utf8');
const header = Buffer.alloc(HEADER_BYTES);
header.writeUInt32LE(GLB_MAGIC, 0);
header.writeUInt32LE(2, 4); // version 2 of the format
header.writeUInt32LE(HEADER_BYTES + CHUNK_HEADER_BYTES + newJson.length + CHUNK_HEADER_BYTES + newBinary.length, 8);
const chunkHeader = (byteLength: number, kind: number) => {
  const bytes = Buffer.alloc(CHUNK_HEADER_BYTES);
  bytes.writeUInt32LE(byteLength, 0);
  bytes.writeUInt32LE(kind, 4);
  return bytes;
};
const trimmedPath = `public/${model.file}`;
await mkdir(dirname(trimmedPath), { recursive: true });
await writeFile(trimmedPath, Buffer.concat([header, chunkHeader(newJson.length, JSON_CHUNK), newJson, chunkHeader(newBinary.length, BINARY_CHUNK), newBinary]));
console.log(`Kept ${document.animations.length} of ${animationsBefore} animations: ${document.animations.map((animation) => animation.name).join(', ')}`);
console.log(`Wrote ${trimmedPath}: ${(original.length / 1e6).toFixed(1)} MB → ${((HEADER_BYTES + 2 * CHUNK_HEADER_BYTES + newJson.length + newBinary.length) / 1e6).toFixed(1)} MB`);
