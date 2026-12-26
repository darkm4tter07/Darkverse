// Puts everything that every version of the game shares into one folder, world-package/: the built map, the settings, the
// quests, the models and the shapes of all these files. This repository stays the only place where any of it is changed;
// another version of the game copies the package and never edits it.
//
//   npm run world:export

import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { MeshoptDecoder } from 'meshoptimizer';
import * as z from 'zod';
import { mapArea } from '../src/config/worldConfig';
import { chunkSchema, manifestSchema, walkingNetworkSchema } from '../src/schema/mapOutputSchemas';
import { readGlb, writeGlb } from './glb';

const PACKAGE = 'world-package';
const PACKED = 'EXT_meshopt_compression';

/** The models as plain .glb files: not every engine can open the packed ones. */
function unpackModel(file: Buffer): Buffer {
  const { gltf, contents } = readGlb(file);
  if (!gltf.extensionsUsed?.includes(PACKED)) return file;
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (const view of gltf.bufferViews) {
    const packed = view.extensions?.[PACKED] as { byteOffset: number; byteLength: number; byteStride: number; count: number; mode: string; filter: string } | undefined;
    const bytes = new Uint8Array(Math.ceil(view.byteLength / 4) * 4);
    if (packed) MeshoptDecoder.decodeGltfBuffer(bytes.subarray(0, packed.count * packed.byteStride), packed.count, packed.byteStride, contents.subarray(packed.byteOffset, packed.byteOffset + packed.byteLength), packed.mode, packed.filter);
    else bytes.set(contents.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
    delete view.extensions;
    Object.assign(view, { buffer: 0, byteOffset: length });
    pieces.push(bytes);
    length += bytes.length;
  }
  gltf.buffers = [{ byteLength: length }];
  const others = (names?: string[]) => names?.filter((name) => name !== PACKED);
  gltf.extensionsUsed = others(gltf.extensionsUsed);
  gltf.extensionsRequired = others(gltf.extensionsRequired);
  return writeGlb(gltf, Buffer.concat(pieces));
}

await MeshoptDecoder.ready;
// Made new every time, so nothing old stays behind.
await rm(PACKAGE, { recursive: true, force: true });
await mkdir(`${PACKAGE}/models`, { recursive: true });
await mkdir(`${PACKAGE}/map-schemas`);
await cp('public/chunks', `${PACKAGE}/map`, { recursive: true });
await cp('data/config', `${PACKAGE}/config`, { recursive: true });
await cp('data/story', `${PACKAGE}/story`, { recursive: true });
await cp('docs/WORLD-PACKAGE.md', `${PACKAGE}/README.md`);
for (const fileName of await readdir('public/models')) await writeFile(`${PACKAGE}/models/${fileName}`, unpackModel(await readFile(`public/models/${fileName}`)));
for (const [name, schema] of Object.entries({ chunk: chunkSchema, manifest: manifestSchema, 'walking-network': walkingNetworkSchema })) {
  await writeFile(`${PACKAGE}/map-schemas/${name}.schema.json`, `${JSON.stringify(z.toJSONSchema(schema), null, 2)}\n`);
}
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const hasOpenChanges = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
await writeFile(`${PACKAGE}/world.json`, `${JSON.stringify({ madeFromCommit: commit, hadUncommittedChanges: hasOpenChanges, mapCentre: mapArea.centre }, null, 2)}\n`);
console.log(`${PACKAGE}/ is ready, made from commit ${commit}${hasOpenChanges ? ' plus changes that are not committed' : ''}`);
