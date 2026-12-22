// Draws what was placed by hand beside the roads (data/reality/roadside.json): fences and walls, and single
// things like a flagpole, a hoarding or a transformer. Where they stand comes from the chunk file; how each
// kind looks comes from data/config/street-styles.json → fences and roadsideThings.

import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import { createStreetRailingTexture } from './facadeTextures';
import type { GroundHeight } from './raisedGround';
import { buildUprightPictureMesh, groupsOf } from './roadDetails';
import { unitBox } from './streetFurniture';

const fenceKinds = streetStyles.fences.kinds;
const thingKinds = streetStyles.roadsideThings.kinds;

// One material per kind of fence, made the first time a chunk shows that kind and shared after that.
const fenceMaterials = new Map<string, THREE.Material>();
function fenceMaterialOf(kind: string): THREE.Material {
  if (!fenceMaterials.has(kind)) {
    // alphaTest makes the gaps between the bars see-through without slow transparency sorting.
    fenceMaterials.set(kind, new THREE.MeshLambertMaterial({ map: createStreetRailingTexture(fenceKinds[kind]), alphaTest: 0.5, side: THREE.DoubleSide }));
  }
  return fenceMaterials.get(kind)!;
}

/** A chunk's fences: one mesh per kind. A kind the styles file doesn't know is left out, with a warning. */
export function buildFencesGroup(fences: ChunkData['fences'], groundHeightAt: GroundHeight): THREE.Group | null {
  const group = new THREE.Group();
  for (const [kind, pieces] of Object.entries(fences)) {
    if (!fenceKinds[kind]) {
      console.warn(`Fence kind "${kind}" is in the map but not in street-styles.json → fences → kinds`);
      continue;
    }
    const mesh = buildUprightPictureMesh(groupsOf(pieces, 4), groundHeightAt, fenceKinds[kind].heightMetres, fenceMaterialOf(kind));
    if (mesh) group.add(mesh);
  }
  return group.children.length > 0 ? group : null;
}

// A box one metre each way, standing on the ground; each part of a thing stretches it to its own size.
const boxOnGround = unitBox.clone().translate(0, 0.5, 0);
const thingMaterial = new THREE.MeshLambertMaterial();

/** A chunk's single roadside things as one instanced mesh of stretched, coloured boxes. */
export function buildRoadsideThingsMesh(things: ChunkData['roadsideThings'], groundHeightAt: GroundHeight): THREE.InstancedMesh | null {
  const placements: THREE.Matrix4[] = [];
  const colours: THREE.Color[] = [];
  const upwards = new THREE.Vector3(0, 1, 0);
  for (const thing of things) {
    const look = thingKinds[thing.kind];
    if (!look) {
      console.warn(`Roadside thing "${thing.kind}" is in the map but not in street-styles.json → roadsideThings → kinds`);
      continue;
    }
    const groundHeight = groundHeightAt(thing.x, thing.z);
    // Compass heading (0 = north = -z, 90 = east = +x) to the way the thing's long side runs on the ground.
    const headingRadians = THREE.MathUtils.degToRad(thing.headingDegrees);
    const along = new THREE.Vector3(Math.sin(headingRadians), 0, -Math.cos(headingRadians));
    const across = new THREE.Vector3().crossVectors(along, upwards);
    for (const part of look.parts) {
      const offsetAlong = part.offsetAlongMetres ?? 0;
      const offsetAcross = part.offsetAcrossMetres ?? 0;
      const placement = new THREE.Matrix4().makeBasis(along, upwards, across).scale(new THREE.Vector3(part.alongMetres, part.upMetres, part.acrossMetres));
      placement.setPosition(thing.x + along.x * offsetAlong + across.x * offsetAcross, groundHeight + part.bottomMetres, thing.z + along.z * offsetAlong + across.z * offsetAcross);
      placements.push(placement);
      colours.push(new THREE.Color(colourHex(part.colour)));
    }
  }
  if (placements.length === 0) return null;
  const mesh = new THREE.InstancedMesh(boxOnGround, thingMaterial, placements.length);
  placements.forEach((placement, index) => {
    mesh.setMatrixAt(index, placement);
    mesh.setColorAt(index, colours[index]);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
