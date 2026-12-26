// Draws what the map builder put on a chunk's roads: speed breakers, sewer covers,
// potholes, the side drains (nalas) and the kerb and railing on a highway's divider. Where they are comes from the chunk file;
// every size and colour comes from data/config/street-styles.json → roadDetails.
//
// This file only draws them. Vehicles feel the breakers and potholes through roadBumps.ts,
// which works out the same hump shape from the same numbers.

import * as THREE from 'three';
import { colourHex, streetStyles, scene as sceneSettings } from '../config/worldConfig';
import { drawCopiesOnlyNear } from './nearOnly';
import type { RoadDetails } from '../schema/mapOutputSchemas';
import { createStreetRailingTexture } from './facadeTextures';
import type { GroundHeight } from './raisedGround';
import { breakerPiecesOf } from './roadBumps';
import { unitBox } from './streetFurniture';
import { directionOfHeading } from './viewAngles';
import { SeededRandom } from './seededRandom';
import { instanceSurfacesByColour, surfaceMaterial } from './surfaces';

const { speedBreakers: breakerStyle, manholes: manholeStyle, potholes: potholeStyle, patches: patchStyle, dividers: dividerStyle, drains: drainStyle } = streetStyles.roadDetails;
const roadHeight = streetStyles.surfaceHeightsMetres.road;

// Shapes shared by every chunk, each one unit big with its base at y = 0, then stretched per use.
const boxShape = unitBox.clone().translate(0, 0.5, 0);
const discShape = (sides: number) => new THREE.CylinderGeometry(1, 1, 1, sides).translate(0, 0.5, 0);
const manholeCoverShape = discShape(manholeStyle.coverSides);
/**
 * Low islands with a ragged outline: nothing on these roads broke off, or was filled up, in a neat shape.
 * Each is three rings round a middle, see-through at the outermost, so that it grows out of the road instead of lying on it.
 */
const patchShapes = Array.from({ length: patchStyle.outlines }, (_, outline) => {
  const random = new SeededRandom(`road-patch:${outline}`);
  const { sides, raggedness } = patchStyle;
  const rings = [{ reach: 1, height: 0.1, opacity: 0 }, { reach: 0.86, height: 0.45, opacity: 0.8 }, { reach: 0.6, height: 1, opacity: 1 }];
  const pulledIn = Array.from({ length: sides }, () => 1 - raggedness * random.next());
  const positions = [0, 0.9, 0];
  const colours = [1, 1, 1, 1];
  const cornerNumbers: number[] = [];
  rings.forEach(({ reach, height, opacity }, ring) => {
    for (let side = 0; side < sides; side++) {
      const angle = (side / sides) * Math.PI * 2;
      const lumpiness = 1 - raggedness * 0.5 * random.next();
      positions.push(Math.sin(angle) * reach * pulledIn[side], height * lumpiness, Math.cos(angle) * reach * pulledIn[side]);
      colours.push(1, 1, 1, opacity);
      const [here, next] = [1 + ring * sides + side, 1 + ring * sides + ((side + 1) % sides)];
      if (ring === rings.length - 1) cornerNumbers.push(0, here, next);
      else cornerNumbers.push(here, next, here + sides, next, next + sides, here + sides);
    }
  });
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shape.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
  shape.setIndex(cornerNumbers);
  shape.computeVertexNormals();
  return shape;
});
const patchMaterial = surfaceMaterial('dirt', { vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
// Half a cylinder lying on its flat side: the round top of a speed breaker. It lies across the road (along z).
const humpShape = new THREE.CylinderGeometry(1, 1, 1, breakerStyle.roundSides * 2, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2);

// One material for all of them; each piece brings its own colour. The small offset keeps
// thin things like potholes from flickering against the road right under them.
const detailMaterial = surfaceMaterial('concrete', { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

// alphaTest makes the gaps between the railing's bars see-through without slow transparency sorting.
const dividerRailingMaterial = surfaceMaterial('metal', { ...createStreetRailingTexture(dividerStyle.railing), alphaTest: 0.5, side: THREE.DoubleSide });

const colourCache = new Map<string, THREE.Color>();
function colourOf(colourName: string): THREE.Color {
  if (!colourCache.has(colourName)) colourCache.set(colourName, new THREE.Color(colourHex(colourName)));
  return colourCache.get(colourName)!;
}

/** Collects pieces of one shape, then makes a single instanced mesh of them. */
class PieceList {
  private placements: THREE.Matrix4[] = [];
  private colours: THREE.Color[] = [];

  constructor(
    private shape: THREE.BufferGeometry,
    private groundHeightAt: GroundHeight,
    private material: THREE.Material = detailMaterial,
  ) {}

  /**
   * Adds a piece standing on the road. `alongOffset` and `acrossOffset` move it from the
   * spot along and across the road; the sizes are along the road, upwards and across it.
   */
  add(spot: RoadSpot, alongOffset: number, acrossOffset: number, sizeAlong: number, sizeUp: number, sizeAcross: number, colourName: string): void {
    const roadDirection = directionOfHeading(spot.headingDegrees);
    const along = new THREE.Vector3(roadDirection.x, 0, roadDirection.z);
    const up = new THREE.Vector3(0, 1, 0);
    const across = new THREE.Vector3().crossVectors(along, up);
    const pieceX = spot.x + along.x * alongOffset + across.x * acrossOffset;
    const pieceZ = spot.z + along.z * alongOffset + across.z * acrossOffset;
    const placement = new THREE.Matrix4()
      .makeBasis(along, up, across)
      .scale(new THREE.Vector3(sizeAlong, sizeUp, sizeAcross))
      .setPosition(pieceX, this.groundHeightAt(pieceX, pieceZ) + roadHeight, pieceZ);
    this.placements.push(placement);
    this.colours.push(colourOf(colourName));
  }

  toMesh(): THREE.InstancedMesh | null {
    if (this.placements.length === 0) return null;
    const mesh = new THREE.InstancedMesh(this.shape, this.material, this.placements.length);
    this.placements.forEach((placement, index) => {
      mesh.setMatrixAt(index, placement);
      mesh.setColorAt(index, this.colours[index]);
    });
    mesh.receiveShadow = true;
    return instanceSurfacesByColour(mesh);
  }
}

interface RoadSpot {
  x: number;
  z: number;
  headingDegrees: number;
}

/** Reads a flat list from the chunk file `groupSize` numbers at a time. */
export function* groupsOf(numbers: number[], groupSize: number): Generator<number[]> {
  for (let index = 0; index < numbers.length; index += groupSize) yield numbers.slice(index, index + groupSize);
}

/**
 * A railing or fence as one mesh: one upright flat picture per straight piece, repeating along the piece by its length.
 * `pieces` are [middleX, middleZ, headingDegrees, lengthMetres]; `footHeightAt` says how high each end stands.
 * Not a PieceList, because the picture has to repeat along each piece by its own length.
 */
export function buildUprightPictureMesh(pieces: Iterable<number[]>, footHeightAt: GroundHeight, heightMetres: number, material: THREE.Material): THREE.Mesh | null {
  const positions: number[] = [];
  const pictureSpots: number[] = [];
  const cornerOrder: number[] = [];
  let metresAlongRailing = 0;
  for (const [x, z, headingDegrees, lengthMetres] of pieces) {
    const pieceDirection = directionOfHeading(headingDegrees);
    const halfAlong = { x: (pieceDirection.x * lengthMetres) / 2, z: (pieceDirection.z * lengthMetres) / 2 };
    const firstCorner = positions.length / 3;
    for (const end of [-1, 1]) {
      const endX = x + halfAlong.x * end;
      const endZ = z + halfAlong.z * end;
      const foot = footHeightAt(endX, endZ);
      positions.push(endX, foot, endZ, endX, foot + heightMetres, endZ);
      const metresAlong = metresAlongRailing + (end === 1 ? lengthMetres : 0);
      pictureSpots.push(metresAlong, 0, metresAlong, heightMetres);
    }
    // Two triangles over the four corners: bottom and top at the near end, then bottom and top at the far end.
    cornerOrder.push(firstCorner, firstCorner + 2, firstCorner + 1, firstCorner + 1, firstCorner + 2, firstCorner + 3);
    // Carried on from piece to piece so the posts keep their even spacing along the whole railing.
    metresAlongRailing += lengthMetres;
  }
  if (positions.length === 0) return null;
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(pictureSpots, 2));
  shape.setIndex(cornerOrder);
  shape.computeVertexNormals();
  return new THREE.Mesh(shape, material);
}

/** `standing`: dividers and drains, seen from afar. `flat`: speed breakers, sewer covers, potholes and the bits in a divider's dirt, which from further off nobody can make out. */
export function buildRoadDetails(details: RoadDetails, groundHeightAt: GroundHeight): { standing: THREE.Mesh[]; flat: THREE.Mesh[] } {
  const boxes = new PieceList(boxShape, groundHeightAt);
  const bitsInDirt = new PieceList(boxShape, groundHeightAt);
  const humps = new PieceList(humpShape, groundHeightAt);
  const manholeCovers = new PieceList(manholeCoverShape, groundHeightAt);
  const patches = patchShapes.map((shape) => new PieceList(shape, groundHeightAt, patchMaterial));
  /** Which outline and colour a patch has: by its place, so it is the same on every visit. */
  const addPatch = ([x, z, headingDegrees, lengthMetres, widthMetres]: number[], heightMetres: number, colours: string[]) => {
    const random = new SeededRandom(`patch:${x}:${z}`);
    random.pick(patches).add({ x, z, headingDegrees }, 0, 0, lengthMetres / 2, heightMetres, widthMetres / 2, random.pick(colours));
  };

  for (const [x, z, headingDegrees, lengthMetres] of groupsOf(details.speedBreakers, 5)) {
    // The same pieces vehicles ride over (roadBumps.ts), so what is seen is what is felt.
    for (const piece of breakerPiecesOf(x, z, lengthMetres)) {
      humps.add({ x, z, headingDegrees }, 0, piece.acrossOffsetMetres, breakerStyle.depthAlongRoadMetres / 2, piece.heightMetres, piece.lengthAcrossMetres, piece.colourName);
    }
  }

  for (const [x, z, headingDegrees] of groupsOf(details.manholes, 3)) {
    const spot = { x, z, headingDegrees };
    boxes.add(spot, 0, 0, manholeStyle.frameSizeMetres, manholeStyle.frameHeightMetres, manholeStyle.frameSizeMetres, manholeStyle.frameColour);
    manholeCovers.add(spot, 0, 0, manholeStyle.coverRadiusMetres, manholeStyle.coverHeightMetres, manholeStyle.coverRadiusMetres, manholeStyle.coverColour);
  }

  for (const pothole of groupsOf(details.potholes, 5)) addPatch(pothole, potholeStyle.heightMetres, [potholeStyle.colour]);
  for (const [kind, spots] of Object.entries(details.patches)) {
    const { heightMetres, colours } = patchStyle.kinds[kind];
    for (const patch of groupsOf(spots, 5)) addPatch(patch, heightMetres, colours);
  }

  let kerbBandNumber = 0;
  /** A strip between two roads: a painted kerbstone along both edges, and dirt with a little grass and litter between them. */
  const addKerbedStrip = (pieces: number[], heightMetres: number) => {
    const { kerbstoneMetres, dirt } = dividerStyle;
    for (const [x, z, headingDegrees, lengthMetres, widthMetres] of groupsOf(pieces, 5)) {
      const spot = { x, z, headingDegrees };
      const bandCount = Math.max(1, Math.round(lengthMetres / dividerStyle.kerbBandLengthMetres));
      const bandLength = lengthMetres / bandCount;
      const stoneMetres = Math.min(kerbstoneMetres, widthMetres / 2);
      for (let band = 0; band < bandCount; band++) {
        const colourName = dividerStyle.kerbColours[kerbBandNumber++ % dividerStyle.kerbColours.length];
        for (const side of [1, -1]) boxes.add(spot, -lengthMetres / 2 + (band + 0.5) * bandLength, (side * (widthMetres - stoneMetres)) / 2, bandLength, heightMetres, stoneMetres, colourName);
      }
      const dirtMetres = widthMetres - stoneMetres * 2;
      if (dirtMetres < dirt.minWidthMetres) continue;
      const dirtHeight = heightMetres - dirt.belowKerbMetres;
      const random = new SeededRandom(`divider-dirt:${x}:${z}`);
      boxes.add(spot, 0, 0, lengthMetres, dirtHeight, dirtMetres, dirt.colours[Math.floor(random.next() * dirt.colours.length)]);
      for (const { colours, perPiece, sizeMetres, heightMetres: thickMetres } of dirt.scattered) {
        for (let left = Math.round(random.between(perPiece.min, perPiece.max)); left > 0; left--) {
          const size = random.between(sizeMetres.min, sizeMetres.max);
          const across = Math.min(size * 0.6, dirtMetres);
          bitsInDirt.add(spot, random.between(-0.5, 0.5) * (lengthMetres - size), random.between(-0.5, 0.5) * (dirtMetres - across), size, dirtHeight + thickMetres, across, colours[Math.floor(random.next() * colours.length)]);
        }
      }
    }
  };
  addKerbedStrip(details.dividers, dividerStyle.kerbHeightMetres);
  addKerbedStrip(details.lowKerbs, streetStyles.roadDetails.pavements.heightMetres);

  const edgeOffset = (drainStyle.channelWidthMetres + drainStyle.edgeWidthMetres) / 2;
  const widthWithEdges = drainStyle.channelWidthMetres + drainStyle.edgeWidthMetres * 2;
  let slabNumber = 0;
  for (const [x, z, headingDegrees, lengthMetres, covered] of groupsOf(details.drains, 5)) {
    const spot = { x, z, headingDegrees };
    if (!covered) {
      // Open drain: the dark water, with a low cement edge on each side.
      boxes.add(spot, 0, 0, lengthMetres, drainStyle.channelHeightMetres, drainStyle.channelWidthMetres, drainStyle.channelColour);
      for (const side of [1, -1]) boxes.add(spot, 0, side * edgeOffset, lengthMetres, drainStyle.edgeHeightMetres, drainStyle.edgeWidthMetres, drainStyle.edgeColour);
      continue;
    }
    // Covered drain: a row of slabs with thin gaps, over a dark strip that shows through the gaps.
    boxes.add(spot, 0, 0, lengthMetres, drainStyle.channelHeightMetres, widthWithEdges, drainStyle.channelColour);
    const slabCount = Math.max(1, Math.round(lengthMetres / drainStyle.slabLengthMetres));
    const slabSpace = lengthMetres / slabCount;
    for (let slab = 0; slab < slabCount; slab++) {
      const alongOffset = -lengthMetres / 2 + (slab + 0.5) * slabSpace;
      // Slabs are cast at different times, so neighbours rarely match.
      const colourName = drainStyle.slabColours[(slabNumber++ * 7) % drainStyle.slabColours.length];
      boxes.add(spot, alongOffset, 0, slabSpace - drainStyle.slabGapMetres, drainStyle.slabHeightMetres, widthWithEdges, colourName);
    }
  }

  const standing: THREE.Mesh[] = [boxes.toMesh()].filter((mesh) => mesh !== null);
  const { litterWithinMetres, dustWithinMetres } = sceneSettings.smallThings;
  const flat: THREE.Mesh[] = [[bitsInDirt, litterWithinMetres] as const, ...[humps, manholeCovers, ...patches].map((pieces) => [pieces, dustWithinMetres] as const)].flatMap(([pieces, withinMetres]) => {
    const mesh = pieces.toMesh();
    return mesh ? [drawCopiesOnlyNear(mesh, withinMetres)] : [];
  });
  // The railing stands in the dirt, midway between the two kerbs.
  const kerbTopAt: GroundHeight = (x, z) => groundHeightAt(x, z) + roadHeight + dividerStyle.kerbHeightMetres - dividerStyle.dirt.belowKerbMetres;
  const dividerRailing = buildUprightPictureMesh(groupsOf(details.dividers, 5), kerbTopAt, dividerStyle.railing.heightMetres, dividerRailingMaterial);
  if (dividerRailing) standing.push(dividerRailing);
  return { standing, flat };
}
