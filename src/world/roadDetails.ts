// Draws what the map builder put on a chunk's roads: speed breakers, sewer covers,
// potholes and the side drains (nalas). Where they are comes from the chunk file;
// every size and colour comes from data/config/street-styles.json → roadDetails.
//
// This file only draws them. Vehicles feel the breakers and potholes through roadBumps.ts,
// which works out the same hump shape from the same numbers.

import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { RoadDetails } from '../schema/mapOutputSchemas';
import { breakerPiecesOf } from './roadBumps';
import { unitBox } from './streetFurniture';

const { speedBreakers: breakerStyle, manholes: manholeStyle, potholes: potholeStyle, drains: drainStyle } = streetStyles.roadDetails;
const roadHeight = streetStyles.surfaceHeightsMetres.road;

// Shapes shared by every chunk, each one unit big with its base at y = 0, then stretched per use.
const boxShape = unitBox.clone().translate(0, 0.5, 0);
const discShape = (sides: number) => new THREE.CylinderGeometry(1, 1, 1, sides).translate(0, 0.5, 0);
const manholeCoverShape = discShape(manholeStyle.coverSides);
const potholeShape = discShape(potholeStyle.sides);
// Half a cylinder lying on its flat side: the round top of a speed breaker. It lies across the road (along z).
const humpShape = new THREE.CylinderGeometry(1, 1, 1, breakerStyle.roundSides * 2, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2);

// One material for all of them; each piece brings its own colour. The small offset keeps
// thin things like potholes from flickering against the road right under them.
const detailMaterial = new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

const colourCache = new Map<string, THREE.Color>();
function colourOf(colourName: string): THREE.Color {
  if (!colourCache.has(colourName)) colourCache.set(colourName, new THREE.Color(colourHex(colourName)));
  return colourCache.get(colourName)!;
}

/** Collects pieces of one shape, then makes a single instanced mesh of them. */
class PieceList {
  private placements: THREE.Matrix4[] = [];
  private colours: THREE.Color[] = [];

  constructor(private shape: THREE.BufferGeometry) {}

  /**
   * Adds a piece standing on the road. `alongOffset` and `acrossOffset` move it from the
   * spot along and across the road; the sizes are along the road, upwards and across it.
   */
  add(spot: RoadSpot, alongOffset: number, acrossOffset: number, sizeAlong: number, sizeUp: number, sizeAcross: number, colourName: string): void {
    // Compass heading (0 = north = -z, 90 = east = +x) to the road's direction on the ground.
    const headingRadians = THREE.MathUtils.degToRad(spot.headingDegrees);
    const along = new THREE.Vector3(Math.sin(headingRadians), 0, -Math.cos(headingRadians));
    const up = new THREE.Vector3(0, 1, 0);
    const across = new THREE.Vector3().crossVectors(along, up);
    const placement = new THREE.Matrix4()
      .makeBasis(along, up, across)
      .scale(new THREE.Vector3(sizeAlong, sizeUp, sizeAcross))
      .setPosition(spot.x + along.x * alongOffset + across.x * acrossOffset, roadHeight, spot.z + along.z * alongOffset + across.z * acrossOffset);
    this.placements.push(placement);
    this.colours.push(colourOf(colourName));
  }

  toMesh(): THREE.InstancedMesh | null {
    if (this.placements.length === 0) return null;
    const mesh = new THREE.InstancedMesh(this.shape, detailMaterial, this.placements.length);
    this.placements.forEach((placement, index) => {
      mesh.setMatrixAt(index, placement);
      mesh.setColorAt(index, this.colours[index]);
    });
    mesh.receiveShadow = true;
    return mesh;
  }
}

interface RoadSpot {
  x: number;
  z: number;
  headingDegrees: number;
}

/** Reads a flat list from the chunk file `groupSize` numbers at a time. */
function* groupsOf(numbers: number[], groupSize: number): Generator<number[]> {
  for (let index = 0; index < numbers.length; index += groupSize) yield numbers.slice(index, index + groupSize);
}

export function buildRoadDetailsGroup(details: RoadDetails): THREE.Group | null {
  const boxes = new PieceList(boxShape);
  const humps = new PieceList(humpShape);
  const manholeCovers = new PieceList(manholeCoverShape);
  const potholes = new PieceList(potholeShape);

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

  for (const [x, z, headingDegrees, lengthMetres, widthMetres] of groupsOf(details.potholes, 5)) {
    potholes.add({ x, z, headingDegrees }, 0, 0, lengthMetres / 2, potholeStyle.heightMetres, widthMetres / 2, potholeStyle.colour);
  }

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

  const meshes = [boxes, humps, manholeCovers, potholes].map((pieces) => pieces.toMesh()).filter((mesh) => mesh !== null);
  if (meshes.length === 0) return null;
  const group = new THREE.Group();
  group.add(...meshes);
  return group;
}
