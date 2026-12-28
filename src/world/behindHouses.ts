// Leaves out what stands behind houses ("occlusion culling"). In a gali the nearest walls hide nearly everything beyond
// them, yet the graphics card would still work through every street in that direction and paint over it afterwards.
// Round the camera we keep how steeply one has to look up, in every direction, to see over the houses up to a given distance:
// a skyline. Whatever stays below the skyline of the houses in front of it cannot be seen.

import * as THREE from 'three';
import { scene as sceneSettings } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { buildingBaseHeight, buildingHeight } from './buildingMeshes';
import type { GroundHeight } from './raisedGround';

const { directions, ringMetres, wallsWithinMetres, shortestWallMetres, marginMetres, lookAgainAfterMetres } = sceneSettings.behindHouses;
const RADIANS_PER_DIRECTION = (Math.PI * 2) / directions;
const ringCount = Math.ceil(wallsWithinMetres / ringMetres) + 1;

/** Things on this layer are only drawn by a camera that asks for it. Not a game decision. */
const BEHIND_HOUSES_LAYER = 1;

/** The mirrors look the other way than the skyline was worked out for: this camera sees everything. */
export function seesBehindHouses(camera: THREE.Camera): void {
  camera.layers.enable(BEHIND_HOUSES_LAYER);
}

/** Call once: what is behind a house still throws its shadow over it. */
export function keepShadowsFromBehindHouses(renderer: THREE.WebGLRenderer): void {
  const { shadowMap } = renderer;
  const drawShadows = shadowMap.render;
  shadowMap.render = (lights, scene, camera) => {
    const seenBefore = camera.layers.mask;
    camera.layers.enable(BEHIND_HOUSES_LAYER);
    drawShadows.call(shadowMap, lights, scene, camera);
    camera.layers.mask = seenBefore;
  };
}

/** The walls of a square's houses that can hide something: flat [startX, startZ, endX, endZ, topMetres, ...]. */
export type HidingWalls = Float32Array;

export function hidingWallsOf(buildings: Building[], groundHeightAt: GroundHeight): HidingWalls {
  const walls: number[] = [];
  for (const building of buildings) {
    const { footprint } = building;
    // Up to the roof only: the parapet above it can have gaps.
    const topMetres = buildingBaseHeight(building, groundHeightAt) + buildingHeight(building);
    for (let corner = 0; corner < footprint.length; corner += 2) {
      const next = (corner + 2) % footprint.length;
      const wall = [footprint[corner], footprint[corner + 1], footprint[next], footprint[next + 1]];
      if (Math.hypot(wall[2] - wall[0], wall[3] - wall[1]) >= shortestWallMetres) walls.push(...wall, topMetres);
    }
  }
  return new Float32Array(walls);
}

/** One drawn part of a square and the box that holds all of it. */
export interface BoxedPart {
  part: THREE.Object3D;
  box: THREE.Box3;
}

/** The parts of a finished square that can be left out one by one. Call it while the square stands where it belongs. */
export function boxedPartsOf(group: THREE.Object3D): BoxedPart[] {
  const parts: BoxedPart[] = [];
  group.traverse((part) => {
    if (!(part instanceof THREE.Mesh || part instanceof THREE.LineSegments || part instanceof THREE.Points)) return;
    // Drawn only into the shadows (shadowShapes.ts).
    if (!Array.isArray(part.material) && !part.material.visible) return;
    const box = part instanceof THREE.InstancedMesh ? boxAroundCopies(part) : new THREE.Box3().setFromBufferAttribute(part.geometry.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(part.matrixWorld);
    // Lights and leaves reach a little beyond their corners.
    if (!box.isEmpty()) parts.push({ part, box: box.expandByScalar(marginMetres) });
  });
  return parts;
}

function boxAroundCopies(copies: THREE.InstancedMesh): THREE.Box3 {
  copies.computeBoundingBox();
  const box = copies.boundingBox!.clone().applyMatrix4(copies.matrixWorld);
  copies.boundingBox = null;
  return box;
}

/** A direction as a share of the way round, 0 to `directions`. */
const directionTo = (x: number, z: number) => (Math.atan2(z, x) + Math.PI) / RADIANS_PER_DIRECTION;

export class Skyline {
  /** How steeply one has to look up to see over the walls: for each ring, all directions. Each ring counts the walls of the rings inside it as well. */
  private readonly steepness = new Float32Array(ringCount * directions);
  private readonly seenFrom = new THREE.Vector3(Infinity, 0, 0);
  private seenWalls = -1;

  /** Whether the camera has moved, or the walls are others (`wallsVersion`), since the last look. */
  hasToLook(eyes: THREE.Vector3, wallsVersion: number): boolean {
    return this.seenWalls !== wallsVersion || eyes.distanceTo(this.seenFrom) >= lookAgainAfterMetres;
  }

  lookFrom(eyes: THREE.Vector3, squares: Iterable<HidingWalls>, wallsVersion: number): void {
    this.seenFrom.copy(eyes);
    this.seenWalls = wallsVersion;
    this.steepness.fill(-Infinity);
    for (const walls of squares) for (let wall = 0; wall < walls.length; wall += 5) this.addWall(walls[wall] - eyes.x, walls[wall + 1] - eyes.z, walls[wall + 2] - eyes.x, walls[wall + 3] - eyes.z, walls[wall + 4] - eyes.y);
    for (let place = directions; place < this.steepness.length; place++) this.steepness[place] = Math.max(this.steepness[place], this.steepness[place - directions]);
  }

  private addWall(startX: number, startZ: number, endX: number, endZ: number, topMetres: number): void {
    // A roof below the eyes is looked over, not up at.
    if (topMetres <= 0) return;
    const farthestMetres = Math.max(Math.hypot(startX, startZ), Math.hypot(endX, endZ));
    if (farthestMetres >= wallsWithinMetres) return;
    let [from, to] = [directionTo(startX, startZ), directionTo(endX, endZ)];
    if (from > to) [from, to] = [to, from];
    // The short way round is across the seam behind the camera's back, where the count starts anew.
    if (to - from > directions / 2) [from, to] = [to, from + directions];
    // Everything beyond its farther end lies behind the wall, so it counts from the next ring on.
    const firstPlace = Math.ceil(farthestMetres / ringMetres) * directions;
    const wallSteepness = topMetres / farthestMetres;
    // Only directions the wall fills from side to side.
    for (let direction = Math.ceil(from); direction + 1 <= to; direction++) {
      const place = firstPlace + (direction % directions);
      if (wallSteepness > this.steepness[place]) this.steepness[place] = wallSteepness;
    }
  }

  /** Whether houses hide all of this box from where the skyline was seen. */
  hides({ min, max }: THREE.Box3): boolean {
    const { x: eyesX, y: eyesY, z: eyesZ } = this.seenFrom;
    const [west, east, north, south] = [min.x - eyesX, max.x - eyesX, min.z - eyesZ, max.z - eyesZ];
    const nearestMetres = Math.hypot(Math.max(west, 0, -east), Math.max(north, 0, -south));
    const ring = Math.min(ringCount - 1, Math.floor(nearestMetres / ringMetres));
    if (ring === 0) return false;
    const topMetres = max.y - eyesY;
    const steepest = topMetres > 0 ? topMetres / nearestMetres : 0;
    const middle = directionTo((west + east) / 2, (north + south) / 2);
    let [left, right] = [0, 0];
    for (const [x, z] of [[west, north], [east, north], [west, south], [east, south]]) {
      // How far this corner is to the left or right of the middle, the short way round.
      const aside = ((directionTo(x, z) - middle + directions * 1.5) % directions) - directions / 2;
      left = Math.min(left, aside);
      right = Math.max(right, aside);
    }
    const lastDirection = Math.floor(middle + right);
    for (let direction = Math.floor(middle + left); direction <= lastDirection; direction++) {
      if (this.steepness[ring * directions + ((direction + directions) % directions)] < steepest) return false;
    }
    return true;
  }
}

/** Leaves the part out of the picture, or puts it back. Its own `visible` belongs to others (what is near, what is on). */
export function hideBehindHouses(part: THREE.Object3D, isHidden: boolean): void {
  part.layers.set(isHidden ? BEHIND_HOUSES_LAYER : 0);
}
