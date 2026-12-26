// Grows the trees the game draws near the player, with ez-tree (github.com/dgreenheck/ez-tree, MIT), and writes them
// to public/models/trees.glb. ez-tree itself is 4 MB, so it stays here: the game only loads what it grew.
// Which trees, and how slim, is in data/config/street-styles.json → trees → grown.
//
//   npm run trees:grow        (after changing anything there)

import { writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { streetStyles } from '../src/config/worldConfig';
import { SeededRandom } from '../src/world/seededRandom';

const TREES_FILE = 'public/models/trees.glb';
const { grown, canopyUndersideBrightness } = streetStyles.trees;

// ez-tree and the exporter expect a browser. Its bark and leaf pictures are never used, so an image that never loads will do.
Object.assign(globalThis, {
  self: globalThis,
  document: { createElementNS: () => ({ addEventListener: () => {}, removeEventListener: () => {} }) },
  FileReader: class {
    result: ArrayBuffer | null = null;
    onloadend: () => void = () => {};
    readAsArrayBuffer(blob: Blob): void {
      void blob.arrayBuffer().then((contents) => {
        this.result = contents;
        this.onloadend();
      });
    }
  },
});
const { Tree } = await import('@dgreenheck/ez-tree');

/** Lays the wanted settings over a preset's own, at any depth. */
function change(settings: Record<string, unknown>, changes: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(changes)) {
    if (!(name in settings)) throw new Error(`street-styles.json → trees → grown: ez-tree has no setting "${name}"`);
    if (value !== null && typeof value === 'object') change(settings[name] as Record<string, unknown>, value as Record<string, unknown>);
    else settings[name] = value;
  }
}

const scene = new THREE.Scene();
for (const [number, { preset, seed, changes }] of grown.trees.entries()) {
  const tree = new Tree();
  tree.loadPreset(preset);
  const options = tree.options as unknown as Record<string, unknown>;
  change(options, grown.changesToAll);
  change(options, changes);
  options.seed = seed;
  tree.generate();
  const wood = tree.branchesMesh.geometry.clone();
  const leaves = tree.leavesMesh.geometry.clone();

  // Every tree is made a metre high, standing on the ground; the map stretches it to its own height.
  leaves.computeBoundingBox();
  wood.computeBoundingBox();
  const stretch = 1 / Math.max(leaves.boundingBox!.max.y, wood.boundingBox!.max.y);
  for (const shape of [wood, leaves]) shape.scale(stretch, stretch, stretch);
  wood.deleteAttribute('uv');

  // Leaves are lit as if the whole crown were one round thing, and darker inside; card by card they would sparkle.
  leaves.computeBoundingBox();
  const middle = leaves.boundingBox!.getCenter(new THREE.Vector3());
  const reach = leaves.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const spots = leaves.getAttribute('position');
  const facings = leaves.getAttribute('normal');
  const shades = new Float32Array(spots.count * 3);
  const random = new SeededRandom(`leaf-shades:${number}`);
  const spot = new THREE.Vector3();
  let shadeOfCard = 1;
  for (let corner = 0; corner < spots.count; corner++) {
    spot.fromBufferAttribute(spots, corner).sub(middle).divide(reach);
    if (corner % 4 === 0) shadeOfCard = THREE.MathUtils.lerp(canopyUndersideBrightness, 1, Math.min(1, spot.length())) * random.between(0.85, 1.1);
    shades.fill(Math.min(1, shadeOfCard), corner * 3, corner * 3 + 3);
    spot.y += 0.35;
    spot.normalize();
    facings.setXYZ(corner, spot.x, spot.y, spot.z);
  }
  leaves.setAttribute('color', new THREE.BufferAttribute(shades, 3));

  const triangles = (shape: THREE.BufferGeometry) => shape.index!.count / 3;
  const total = triangles(wood) + triangles(leaves);
  console.log(`${preset} (seed ${seed}): ${triangles(wood)} triangles of wood, ${triangles(leaves)} of leaves`);
  if (total > grown.mostTriangles) throw new Error(`Tree ${number} has ${total} triangles, more than trees → grown → mostTriangles (${grown.mostTriangles}); make it slimmer`);
  for (const [part, shape] of Object.entries({ wood, leaves })) {
    const mesh = new THREE.Mesh(shape);
    mesh.name = `tree-${number}-${part}`;
    scene.add(mesh);
  }
}
const file = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
await writeFile(TREES_FILE, Buffer.from(file));
console.log(`Wrote ${TREES_FILE}: ${Math.round(file.byteLength / 1024)} KB`);
