// The building blocks of everything built by hand on a house: triangles collected per
// material, walls, roofs, flat pieces and blocks. Used by buildingMeshes.ts (the house
// itself), shopfronts.ts (open shops) and closeUpDetails.ts (what sticks out of the walls).

import * as THREE from 'three';
import { buildingStyles } from '../config/worldConfig';
import { surfacesByColour } from './surfaces';

const { bayWidthMetres, wallFitting } = buildingStyles;

const UP = new THREE.Vector3(0, 1, 0);
/** For surfaces whose picture has its own colours. */
export const UNTINTED = new THREE.Color(1, 1, 1);

/** How the building being added stands: see SurfaceCollector. */
export interface BuildingBase {
  metres: number;
  heightTimes: number;
}

/**
 * Collects triangles for one material, then turns them into a mesh. Heights are given from the building's own
 * ground floor; `base.metres` is how high that floor stands, set before each building is added. `base.heightTimes`
 * makes a house with lower or higher floors than usual: everything on it is drawn at the usual size and squeezed or stretched upwards.
 */
export class SurfaceCollector {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private colours: number[] = [];

  constructor(private readonly base: BuildingBase) {}

  addVertex(x: number, y: number, z: number, normal: THREE.Vector3, u: number, v: number, colour: THREE.Color): void {
    this.positions.push(x, this.base.metres + y * this.base.heightTimes, z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.uvs.push(u, v);
    this.colours.push(colour.r, colour.g, colour.b);
  }

  /** `outward` is the side it is seen from; the corners may be given in either direction round. */
  addTriangle(corners: THREE.Vector3[], uvs: Array<[number, number]>, outward: THREE.Vector3, colour: THREE.Color): void {
    const normal = corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0])).normalize();
    const facesOutward = normal.dot(outward) >= 0;
    if (!facesOutward) normal.negate();
    for (const index of facesOutward ? [0, 1, 2] : [0, 2, 1]) this.addVertex(corners[index].x, corners[index].y, corners[index].z, normal, uvs[index][0], uvs[index][1], colour);
  }

  /** A flat four-cornered piece; the corners go round its edge. Leave `uvs` out for plain colour. */
  addPiece(corners: THREE.Vector3[], outward: THREE.Vector3, colour: THREE.Color, uvs: Array<[number, number]> = NO_PICTURE): void {
    this.addTriangle([corners[0], corners[1], corners[2]], [uvs[0], uvs[1], uvs[2]], outward, colour);
    this.addTriangle([corners[0], corners[2], corners[3]], [uvs[0], uvs[2], uvs[3]], outward, colour);
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.positions.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    const mesh = new THREE.Mesh(surfacesByColour(geometry), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
const NO_PICTURE: Array<[number, number]> = [[0, 0], [0, 0], [0, 0], [0, 0]];

/** How many windows, doors or shops fit a wall this long: a whole number, 0 when it is too short for any. */
export function baysAcross(wallLengthMetres: number): number {
  return wallLengthMetres < wallFitting.blankUnderMetres ? 0 : Math.max(1, Math.round(wallLengthMetres / bayWidthMetres));
}

/**
 * A band of plain wall along the edges of a footprint, or along an open line when `closed` is false
 * (a railing). `isWanted` leaves out edges, by the corner they start at. UVs are in metres: u runs along the line, v up from the band's bottom.
 */
export function addWallBand(collector: SurfaceCollector, corners: THREE.Vector2[], bottom: number, top: number, colour: THREE.Color, closed = true, isWanted: (edge: number) => boolean = () => true): void {
  // Which way is "outside" depends on whether the outline goes clockwise or anticlockwise.
  const isAnticlockwise = THREE.ShapeUtils.area(corners) > 0;
  const edgeCount = closed ? corners.length : corners.length - 1;
  let travelled = 0;
  for (let index = 0; index < edgeCount; index++) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    const wallLength = start.distanceTo(end);
    if (isWanted(index)) addWall(collector, start, end, isAnticlockwise, bottom, top, [travelled, travelled + wallLength], 0, colour);
    travelled += wallLength;
  }
}

/** One straight upright wall from `start` to `end`; `uRange` is the part of the picture shown from start to end, `vBottom` its lower edge. */
function addWall(
  collector: SurfaceCollector,
  start: THREE.Vector2,
  end: THREE.Vector2,
  isAnticlockwise: boolean,
  bottom: number,
  top: number,
  uRange: [number, number],
  vBottom: number,
  colour: THREE.Color,
): void {
  const wallLength = start.distanceTo(end);
  if (wallLength < 0.01) return;
  const alongX = (end.x - start.x) / wallLength;
  const alongZ = (end.y - start.y) / wallLength;
  const outward = isAnticlockwise ? new THREE.Vector3(alongZ, 0, -alongX) : new THREE.Vector3(-alongZ, 0, alongX);
  const vTop = vBottom + top - bottom;
  collector.addPiece(
    [new THREE.Vector3(start.x, bottom, start.y), new THREE.Vector3(end.x, bottom, end.y), new THREE.Vector3(end.x, top, end.y), new THREE.Vector3(start.x, top, start.y)],
    outward,
    colour,
    [[uRange[0], vBottom], [uRange[1], vBottom], [uRange[1], vTop], [uRange[0], vTop]],
  );
}

/**
 * Walls with windows, doors or shops on them, all round a footprint. `firstBay` is the place in the picture's
 * row of bays every wall starts at, `firstFloor` the row. `isWanted` says which walls to build, by the corner they start at.
 */
export function addBayWalls(
  collector: SurfaceCollector,
  corners: THREE.Vector2[],
  bottom: number,
  top: number,
  firstBay: number,
  firstFloor: number,
  colour: THREE.Color,
  isWanted: (edge: number) => boolean = () => true,
): void {
  const isAnticlockwise = THREE.ShapeUtils.area(corners) > 0;
  corners.forEach((start, index) => {
    if (!isWanted(index)) return;
    const end = corners[(index + 1) % corners.length];
    const bayCount = baysAcross(start.distanceTo(end));
    // Seen from the street, the picture must run left to right or its writing comes out mirrored.
    const left = firstBay * bayWidthMetres;
    const right = left + bayCount * bayWidthMetres;
    // A wall too short for a window shows the thin strip where two bays meet, which is always bare wall.
    const uRange: [number, number] = bayCount === 0 ? [left, left] : isAnticlockwise ? [right, left] : [left, right];
    addWall(collector, start, end, isAnticlockwise, bottom, top, uRange, firstFloor * buildingStyles.floorHeightMetres, colour);
  });
}

export function addRoof(collector: SurfaceCollector, corners: THREE.Vector2[], height: number, colour: THREE.Color): void {
  for (const triangle of THREE.ShapeUtils.triangulateShape(corners, [])) {
    // A triangle whose corners go anticlockwise in (x, z) faces down; reverse those.
    const [first, second, third] = triangle.map((cornerIndex) => corners[cornerIndex]);
    const facesDown = (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x) > 0;
    const ordered = facesDown ? [...triangle].reverse() : triangle;
    for (const cornerIndex of ordered) {
      const corner = corners[cornerIndex];
      collector.addVertex(corner.x, height, corner.y, UP, corner.x, corner.y, colour);
    }
  }
}

/** A flat box (e.g. a balcony slab): top face plus four sides. */
export function addSlab(collector: SurfaceCollector, corners: THREE.Vector2[], bottom: number, top: number, colour: THREE.Color): void {
  addRoof(collector, corners, top, colour);
  addWallBand(collector, corners, bottom, top, colour);
}

/** A building's outline as corners: x across, y = the map's z. */
export function cornersOf(footprint: number[]): THREE.Vector2[] {
  const corners: THREE.Vector2[] = [];
  for (let index = 0; index < footprint.length; index += 2) corners.push(new THREE.Vector2(footprint[index], footprint[index + 1]));
  return corners;
}

/** Directions measured from one wall of a building; see frontWallFrame. */
export type WallFrame = NonNullable<ReturnType<typeof frontWallFrame>>;

/**
 * Directions measured from a building's road-facing wall, as someone in the street sees it: `along` runs
 * left to right along that wall, `inward` points into the building. `pointAt(a, b)` is `a` metres along the
 * wall and `b` metres in from it (negative = out over the street); `spotAt` is the same with a height.
 */
export function frontWallFrame(corners: THREE.Vector2[], frontEdge: number) {
  let start = corners[frontEdge];
  let end = corners[(frontEdge + 1) % corners.length];
  const length = start.distanceTo(end);
  if (length < 0.5) return null;
  // Left to right from the street puts the building on this side of the line; if the outline goes round the other way, the ends must swap.
  const isBuildingBehind = THREE.ShapeUtils.area(corners) < 0;
  if (!isBuildingBehind) [start, end] = [end, start];
  const along = end.clone().sub(start).divideScalar(length);
  const inward = new THREE.Vector2(along.y, -along.x);
  const depth = Math.max(...corners.map((corner) => corner.clone().sub(start).dot(inward)));
  const pointAt = (alongMetres: number, inMetres: number) => start.clone().addScaledVector(along, alongMetres).addScaledVector(inward, inMetres);
  const spotAt = (alongMetres: number, inMetres: number, heightMetres: number) => {
    const point = pointAt(alongMetres, inMetres);
    return new THREE.Vector3(point.x, heightMetres, point.y);
  };
  return { length, depth, pointAt, spotAt, right: new THREE.Vector3(along.x, 0, along.y), outward: new THREE.Vector3(-inward.x, 0, -inward.y) };
}

/** Where a block is, measured from a wall: along it, in from it (negative = out over the street) and up. */
export interface BlockPlace {
  along: [number, number];
  inward: [number, number];
  up: [number, number];
}

/** A plain box. Its back is left out unless asked for: most stand against a wall. */
export function addBlock(collector: SurfaceCollector, frame: WallFrame, place: BlockPlace, colour: THREE.Color, hasBack = false): void {
  const [left, right] = place.along;
  const [front, back] = place.inward;
  const [bottom, top] = place.up;
  const { spotAt } = frame;
  const leftwards = frame.right.clone().negate();
  collector.addPiece([spotAt(left, front, bottom), spotAt(right, front, bottom), spotAt(right, front, top), spotAt(left, front, top)], frame.outward, colour);
  collector.addPiece([spotAt(left, front, bottom), spotAt(left, back, bottom), spotAt(left, back, top), spotAt(left, front, top)], leftwards, colour);
  collector.addPiece([spotAt(right, front, bottom), spotAt(right, back, bottom), spotAt(right, back, top), spotAt(right, front, top)], frame.right, colour);
  collector.addPiece([spotAt(left, front, top), spotAt(right, front, top), spotAt(right, back, top), spotAt(left, back, top)], UP, colour);
  collector.addPiece([spotAt(left, front, bottom), spotAt(right, front, bottom), spotAt(right, back, bottom), spotAt(left, back, bottom)], UP.clone().negate(), colour);
  if (hasBack) collector.addPiece([spotAt(left, back, bottom), spotAt(right, back, bottom), spotAt(right, back, top), spotAt(left, back, top)], frame.outward.clone().negate(), colour);
}
