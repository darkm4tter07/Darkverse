// Draws the nala: its sloping banks and uneven bed, the dark water on top, the low broken wall
// along each bank, and the garbage, bushes and gobar lying about. Where everything is comes
// from the map files (the builder decided it); how it looks from street-styles.json → nala.

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colourHex, streetStyles, scene as sceneSettings } from '../config/worldConfig';
import { drawCopiesOnlyNear } from './nearOnly';
import type { ModelPart } from './standIns';
import type { Nala } from '../schema/mapOutputSchemas';
import type { NalaShape } from './nalaShape';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { instanceSurfacesByColour, surfaceMaterial, surfacesByColour } from './surfaces';

const style = streetStyles.nala;

function colourOf(colourName: string): THREE.Color {
  return new THREE.Color(colourHex(colourName));
}

interface SlopeCorner {
  x: number;
  y: number;
  z: number;
  colour: THREE.Color;
}

/** Collects triangles that may slope, with a colour at each corner, then makes one geometry. */
class SlopeBuilder {
  private positions: number[] = [];
  private colours: number[] = [];

  addTriangle(first: SlopeCorner, second: SlopeCorner, third: SlopeCorner): void {
    // The same rule as flat surfaces (meshBuilders.ts): corners must go round one way for the triangle to face up and be lit from above.
    const facesUp = (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z) > 0;
    for (const corner of facesUp ? [first, second, third] : [first, third, second]) {
      this.positions.push(corner.x, corner.y, corner.z);
      this.colours.push(corner.colour.r, corner.colour.g, corner.colour.b);
    }
  }

  /** A four-cornered piece, its corners given going round it. */
  addQuad(first: SlopeCorner, second: SlopeCorner, third: SlopeCorner, fourth: SlopeCorner): void {
    this.addTriangle(first, second, third);
    this.addTriangle(first, third, fourth);
  }

  toGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** The banks and the bed: one strip of ground from wall to wall, following the nala. */
function buildBedMesh(shape: NalaShape): THREE.Mesh {
  const bankColour = colourOf(style.bankColour);
  const mudColour = colourOf(style.mudColour);
  const bedColour = colourOf(style.bedColour);
  const halfWater = shape.halfWaterMetres;
  // Across the channel, left wall to right wall: the places where the slope changes.
  const lanes = [
    { rightMetres: -shape.wallOffsetMetres, colour: bankColour },
    { rightMetres: -halfWater, colour: mudColour },
    { rightMetres: -halfWater / 2, colour: bedColour },
    { rightMetres: 0, colour: bedColour },
    { rightMetres: halfWater / 2, colour: bedColour },
    { rightMetres: halfWater, colour: mudColour },
    { rightMetres: shape.wallOffsetMetres, colour: bankColour },
  ];
  const cornerAt = (pointIndex: number, lane: (typeof lanes)[number]): SlopeCorner => {
    const spot = shape.pointAt(pointIndex, lane.rightMetres);
    return { x: spot.x, y: shape.heightAt(pointIndex, lane.rightMetres), z: spot.z, colour: lane.colour };
  };

  const builder = new SlopeBuilder();
  for (let pointIndex = 0; pointIndex < shape.centreLine.length - 1; pointIndex++) {
    for (let laneIndex = 0; laneIndex < lanes.length - 1; laneIndex++) {
      builder.addQuad(
        cornerAt(pointIndex, lanes[laneIndex]),
        cornerAt(pointIndex, lanes[laneIndex + 1]),
        cornerAt(pointIndex + 1, lanes[laneIndex + 1]),
        cornerAt(pointIndex + 1, lanes[laneIndex]),
      );
    }
  }
  const bed = new THREE.Mesh(surfacesByColour(builder.toGeometry()), surfaceMaterial('dirt', { vertexColors: true }));
  bed.receiveShadow = true;
  return bed;
}

/** The water: a flat dark sheet from edge to edge, a little see-through so the bed and a swimmer show. */
function buildWaterMesh(shape: NalaShape): THREE.Mesh {
  const waterColour = colourOf(style.waterColour);
  const cornerAt = (pointIndex: number, rightMetres: number): SlopeCorner => {
    const spot = shape.pointAt(pointIndex, rightMetres);
    return { x: spot.x, y: shape.waterSurfaceHeightMetres, z: spot.z, colour: waterColour };
  };
  const builder = new SlopeBuilder();
  for (let pointIndex = 0; pointIndex < shape.centreLine.length - 1; pointIndex++) {
    builder.addQuad(
      cornerAt(pointIndex, -shape.halfWaterMetres),
      cornerAt(pointIndex, shape.halfWaterMetres),
      cornerAt(pointIndex + 1, shape.halfWaterMetres),
      cornerAt(pointIndex + 1, -shape.halfWaterMetres),
    );
  }
  const water = new THREE.Mesh(builder.toGeometry(), surfaceMaterial('water', { vertexColors: true, transparent: style.waterOpacity < 1, opacity: style.waterOpacity }));
  water.receiveShadow = true;
  return water;
}

/**
 * A wall of earth across each end of the dug-out stretch. Without it, someone looking along
 * the channel would see under the ground where the digging stops.
 */
function buildEndWallsMesh(shape: NalaShape, nala: Nala): THREE.Mesh {
  const deepestMetres = shape.waterSurfaceHeightMetres - Math.max(...nala.bedDepthsMetres);
  const positions: number[] = [];
  for (const pointIndex of [0, shape.centreLine.length - 1]) {
    const left = shape.pointAt(pointIndex, -shape.wallOffsetMetres);
    const right = shape.pointAt(pointIndex, shape.wallOffsetMetres);
    positions.push(left.x, 0, left.z, right.x, 0, right.z, right.x, deepestMetres, right.z);
    positions.push(left.x, 0, left.z, right.x, deepestMetres, right.z, left.x, deepestMetres, left.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  // Seen from inside the channel only, but from either end: both faces are drawn.
  return new THREE.Mesh(geometry, surfaceMaterial('dirt', { color: colourOf(style.bankColour), side: THREE.DoubleSide }));
}

/** Every piece of the low wall, standing or crumbled, as one instanced mesh of stretched boxes. */
function buildWallsMesh(nala: Nala): THREE.InstancedMesh {
  const pieceCount = nala.walls.length / 6;
  // A box one metre each way, standing on the ground; each piece stretches it to its own length and height.
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), surfaceMaterial('concrete', {}), pieceCount);
  const placement = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const upwards = new THREE.Vector3(0, 1, 0);
  const standingColours = style.wall.colours.map(colourOf);
  const crumbledColour = colourOf(style.wall.crumbledColour);
  for (let piece = 0; piece < pieceCount; piece++) {
    const [startX, startZ, endX, endZ, heightMetres, standing] = nala.walls.slice(piece * 6, piece * 6 + 6);
    const lengthMetres = Math.hypot(endX - startX, endZ - startZ);
    // Turning the box about the upward axis by an angle swings its long side from +x towards -z.
    turn.setFromAxisAngle(upwards, Math.atan2(-(endZ - startZ), endX - startX));
    placement.compose(new THREE.Vector3((startX + endX) / 2, 0, (startZ + endZ) / 2), turn, new THREE.Vector3(lengthMetres, heightMetres, style.wall.thicknessMetres));
    walls.setMatrixAt(piece, placement);
    // A piece's height is already random, so it doubles as a cheap way to vary the colour.
    walls.setColorAt(piece, standing === 1 ? standingColours[Math.round(heightMetres * 100) % standingColours.length] : crumbledColour);
  }
  walls.castShadow = true;
  walls.receiveShadow = true;
  return walls;
}

/** Pushes every corner of a round shape in or out (displacement), so a heap is lumpy and not a ball; `share` of 1 is as lumpy as they get. */
function crumpled(ball: THREE.BufferGeometry, share = 1): THREE.BufferGeometry {
  // Corners in the same spot are made one, or they would be pushed apart and the shape would tear.
  ball.deleteAttribute('normal');
  ball.deleteAttribute('uv');
  const shape = mergeVertices(ball);
  const corners = shape.getAttribute('position');
  const random = new SeededRandom('crumpled-heap');
  for (let corner = 0; corner < corners.count; corner++) {
    const push = 1 + random.between(-style.litter.lumpUnevenness, style.litter.lumpUnevenness) * share;
    corners.setXYZ(corner, corners.getX(corner) * push, corners.getY(corner) * push, corners.getZ(corner) * push);
  }
  shape.computeVertexNormals();
  return shape;
}

// One simple shape per kind of litter, a metre across, resting on the ground; each bit stretches it to its own size.
// Made once and shared: chunks come and go, and each would leave its own copy behind.
export const litterShapes = {
  // Part buried, so a heap or a bush sits in the dirt instead of balancing on it.
  lump: crumpled(new THREE.IcosahedronGeometry(0.5, 1)).translate(0, 0.3, 0),
  pile: crumpled(new THREE.LatheGeometry([[0.62, -0.05], [0.44, 0.2], [0.29, 0.55], [0.17, 0.85], [0.08, 0.97], [0, 1]].map(([out, up]) => new THREE.Vector2(out, up)), 18), 0.35),
  // For things as small as a fist, which lie about in hundreds: a quarter of the corners of a lump.
  pebble: crumpled(new THREE.IcosahedronGeometry(0.5, 0)).translate(0, 0.3, 0),
  scrap: new THREE.BoxGeometry(1, 1, 0.7).translate(0, 0.5, 0),
  disc: new THREE.CylinderGeometry(0.5, 0.55, 1, 8).translate(0, 0.5, 0),
};
const litterMaterial = surfaceMaterial('rubbish', {});
/** What the cards of far heaps and bushes are photographed from. */
export const heapModel: ModelPart[] = [{ geometry: litterShapes.lump, colour: new THREE.Color(1, 1, 1), isTinted: true }];
const { smallThings } = sceneSettings;

/**
 * All the litter of one kind, as one instanced mesh; `spots` is a flat [x, z, sizeMetres, turnDegrees, ...] list.
 * `restsAtHeight` says how high each bit lies: on the ground, or on the water if it floats.
 */
function buildLitterMesh(kind: string, spots: number[], restsAtHeight: (x: number, z: number) => number): THREE.InstancedMesh {
  const look = style.litter.kinds[kind];
  const spotCount = spots.length / 4;
  const litter = new THREE.InstancedMesh(litterShapes[look.shape], litterMaterial, spotCount);
  const placement = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const upwards = new THREE.Vector3(0, 1, 0);
  const colours = look.colours.map(colourOf);
  for (let spot = 0; spot < spotCount; spot++) {
    const [x, z, sizeMetres, turnDegrees] = spots.slice(spot * 4, spot * 4 + 4);
    turn.setFromAxisAngle(upwards, THREE.MathUtils.degToRad(turnDegrees));
    placement.compose(new THREE.Vector3(x, restsAtHeight(x, z), z), turn, new THREE.Vector3(sizeMetres, sizeMetres * look.heightShareOfSize, sizeMetres));
    litter.setMatrixAt(spot, placement);
    // The turn is already random, so it doubles as a cheap way to pick the colour. Rounded and made positive, or it is no list index.
    litter.setColorAt(spot, colours[Math.abs(Math.round(turnDegrees)) % colours.length]);
  }
  litter.receiveShadow = true;
  // Heaps and bushes are big enough to be missed far off, the rest is not.
  const isBig = look.shape === 'lump';
  return drawCopiesOnlyNear(instanceSurfacesByColour(litter), isBig ? smallThings.heapsWithinMetres : smallThings.litterWithinMetres, isBig);
}

/** Litter keyed by kind, as the map files store it, one instanced mesh per kind. Used for the nala's banks and for the dump yards. */
export function buildLitterGroup(litter: Record<string, number[]>, restsAtHeight: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group();
  for (const [kind, spots] of Object.entries(litter)) {
    // A kind the map has but street-styles.json no longer describes can't be drawn (the checker reports it).
    if (style.litter.kinds[kind] && spots.length > 0) group.add(buildLitterMesh(kind, spots, restsAtHeight));
  }
  return group;
}

/** The nala is shaped as if the land were level. This lifts or lowers every corner, and every thing lying on it, by the slope of the land there. */
function layOnTheLand(group: THREE.Group, groundHeightAt: GroundHeight): void {
  const placement = new THREE.Matrix4();
  group.traverse((part) => {
    if (part instanceof THREE.InstancedMesh) {
      for (let index = 0; index < part.count; index++) {
        part.getMatrixAt(index, placement);
        placement.elements[13] += groundHeightAt(placement.elements[12], placement.elements[14]);
        part.setMatrixAt(index, placement);
      }
    } else if (part instanceof THREE.Mesh) {
      const corners = part.geometry.getAttribute('position');
      for (let corner = 0; corner < corners.count; corner++) corners.setY(corner, corners.getY(corner) + groundHeightAt(corners.getX(corner), corners.getZ(corner)));
    }
  });
}

/** Everything of the nala that is drawn. It is always shown, like the parks and canals: it crosses the whole map. */
export function buildNalaGroup(shape: NalaShape, nala: Nala, groundHeightAt: GroundHeight): THREE.Group {
  const group = new THREE.Group();
  group.add(buildBedMesh(shape), buildWaterMesh(shape), buildEndWallsMesh(shape, nala), buildWallsMesh(nala));
  // Each bit lies on the bank, or floats if it is over water.
  const floatsAt = (x: number, z: number) => {
    const ground = shape.groundAt(x, z);
    return ground.heightMetres + ground.waterDepthMetres;
  };
  group.add(buildLitterGroup(nala.litter, floatsAt));
  layOnTheLand(group, groundHeightAt);
  return group;
}
