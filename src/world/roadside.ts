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
import { directionOfHeading } from './viewAngles';
import { instanceSurfacesByColour, surfaceMaterial } from './surfaces';

const fenceKinds = streetStyles.fences.kinds;
const thingKinds = streetStyles.roadsideThings.kinds;

// One material per kind of fence, made the first time a chunk shows that kind and shared after that.
const fenceMaterials = new Map<string, THREE.Material>();
function fenceMaterialOf(kind: string): THREE.Material {
  if (!fenceMaterials.has(kind)) {
    // alphaTest makes the gaps between the bars see-through without slow transparency sorting.
    fenceMaterials.set(kind, surfaceMaterial(fenceKinds[kind].fillFinish ?? (fenceKinds[kind].fillColour ? 'plaster' : 'metal'), { ...createStreetRailingTexture(fenceKinds[kind]), alphaTest: 0.5, side: THREE.DoubleSide }));
  }
  return fenceMaterials.get(kind)!;
}

/** Both ends of every piece of thick wall in a chunk, and the way the wall runs there. */
function thickWallEndsOf(fences: ChunkData['fences']): Array<{ x: number; z: number; along: { x: number; z: number } }> {
  return Object.entries(fences)
    .filter(([kind]) => fenceKinds[kind]?.thicknessMetres)
    .flatMap(([, pieces]) => [...groupsOf(pieces, 4)])
    .flatMap(([x, z, headingDegrees, lengthMetres]) => {
      const along = directionOfHeading(headingDegrees);
      return [1, -1].map((end) => ({ x: x + (along.x * lengthMetres * end) / 2, z: z + (along.z * lengthMetres * end) / 2, along }));
    });
}

/** Walls with a real thickness: the picture on both faces, its top rail along the top and its post at the ends. */
function buildThickWallMesh(pieces: Iterable<number[]>, wallEnds: ReturnType<typeof thickWallEndsOf>, groundHeightAt: GroundHeight, kind: string, thicknessMetres: number): THREE.Mesh | null {
  const { heightMetres, railThicknessMetres, postWidthMetres } = fenceKinds[kind];
  const positions: number[] = [];
  const pictureSpots: number[] = [];
  let metresAlongWall = 0;
  const addPiece = (corners: Array<[THREE.Vector3, number, number]>) => {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [spot, across, up] = corners[corner];
      positions.push(spot.x, spot.y, spot.z);
      pictureSpots.push(across, up);
    }
  };
  for (const [x, z, headingDegrees, lengthMetres] of pieces) {
    const along = directionOfHeading(headingDegrees);
    // Half its thickness further at an end, so that two walls meeting at a corner close it. Where the wall just
    // goes on, the two pieces would lie in each other and flicker.
    const goesOnAt = (end: number) => {
      const [endX, endZ] = [x + (along.x * lengthMetres * end) / 2, z + (along.z * lengthMetres * end) / 2];
      return wallEnds.filter((other) => Math.hypot(other.x - endX, other.z - endZ) < thicknessMetres / 2 && Math.abs(other.along.x * along.z - other.along.z * along.x) < 0.05).length > 1;
    };
    const halfLengthTo = { [-1]: (lengthMetres + (goesOnAt(-1) ? 0 : thicknessMetres)) / 2, 1: (lengthMetres + (goesOnAt(1) ? 0 : thicknessMetres)) / 2 };
    const spotAt = (end: -1 | 1, side: number, upMetres: number) => {
      const halfLength = halfLengthTo[end];
      const [spotX, spotZ] = [x + along.x * halfLength * end - (along.z * thicknessMetres * side) / 2, z + along.z * halfLength * end + (along.x * thicknessMetres * side) / 2];
      return new THREE.Vector3(spotX, groundHeightAt(spotX, spotZ) + upMetres, spotZ);
    };
    const [from, to] = [metresAlongWall, metresAlongWall + lengthMetres];
    const onRail = heightMetres - railThicknessMetres / 2;
    const onPost = postWidthMetres / 2;
    for (const side of [1, -1]) addPiece([[spotAt(-1, side, 0), from, 0], [spotAt(1, side, 0), to, 0], [spotAt(1, side, heightMetres), to, heightMetres], [spotAt(-1, side, heightMetres), from, heightMetres]]);
    addPiece([[spotAt(-1, 1, heightMetres), from, onRail], [spotAt(1, 1, heightMetres), to, onRail], [spotAt(1, -1, heightMetres), to, onRail], [spotAt(-1, -1, heightMetres), from, onRail]]);
    for (const end of [1, -1] as const) addPiece([[spotAt(end, 1, 0), onPost, 0], [spotAt(end, -1, 0), onPost, 0], [spotAt(end, -1, heightMetres), onPost, heightMetres], [spotAt(end, 1, heightMetres), onPost, heightMetres]]);
    metresAlongWall = to;
  }
  if (positions.length === 0) return null;
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(pictureSpots, 2));
  shape.computeVertexNormals();
  const mesh = new THREE.Mesh(shape, fenceMaterialOf(kind));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A chunk's fences: one mesh per kind. A kind the styles file doesn't know is left out, with a warning. */
export function buildFencesGroup(fences: ChunkData['fences'], groundHeightAt: GroundHeight): THREE.Group | null {
  const group = new THREE.Group();
  const wallEnds = thickWallEndsOf(fences);
  for (const [kind, pieces] of Object.entries(fences)) {
    if (!fenceKinds[kind]) {
      console.warn(`Fence kind "${kind}" is in the map but not in street-styles.json → fences → kinds`);
      continue;
    }
    const { heightMetres, thicknessMetres, footMetres = 0 } = fenceKinds[kind];
    const mesh = thicknessMetres
      ? buildThickWallMesh(groupsOf(pieces, 4), wallEnds, groundHeightAt, kind, thicknessMetres)
      : buildUprightPictureMesh(groupsOf(pieces, 4), (x, z) => groundHeightAt(x, z) + footMetres, heightMetres, fenceMaterialOf(kind));
    if (mesh) group.add(mesh);
  }
  return group.children.length > 0 ? group : null;
}

// A box one metre each way, standing on the ground; each part of a thing stretches it to its own size.
const boxOnGround = unitBox.clone().translate(0, 0.5, 0);
const thingMaterial = surfaceMaterial('metal', {});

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
    for (const part of look.parts) {
      // The way the thing's long side runs on the ground, for this part.
      const longSideDirection = directionOfHeading(thing.headingDegrees + (part.turnDegrees ?? 0));
      const along = new THREE.Vector3(longSideDirection.x, 0, longSideDirection.z);
      const across = new THREE.Vector3().crossVectors(along, upwards);
      const offsetAlong = part.offsetAlongMetres ?? 0;
      const offsetAcross = part.offsetAcrossMetres ?? 0;
      const tilt = THREE.MathUtils.degToRad(part.tiltDegrees ?? 0);
      const partAlong = along.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(upwards, Math.sin(tilt));
      const partUp = upwards.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(along, -Math.sin(tilt));
      const placement = new THREE.Matrix4().makeBasis(partAlong, partUp, across).scale(new THREE.Vector3(part.alongMetres, part.upMetres, part.acrossMetres));
      // The box stands on its own foot, but a tilted part turns round its middle.
      const middle = new THREE.Vector3(thing.x, groundHeight + part.bottomMetres + part.upMetres / 2, thing.z).addScaledVector(along, offsetAlong).addScaledVector(across, offsetAcross);
      placement.setPosition(middle.addScaledVector(partUp, -part.upMetres / 2));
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
  return instanceSurfacesByColour(mesh);
}
