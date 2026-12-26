// Everything low that a wheel can get up onto: kerbs and pavements, side drains, heaps, slabs, broken bricks and the
// crumbled pieces of the nala's wall. Whether a vehicle rolls up one or is stopped by it depends on the size of its
// wheels (player/drivableVehicle.ts); a heap too tall to step onto stops people as well (player/collision.ts).

import { streetStyles } from '../config/worldConfig';
import type { ChunkData, MapManifest } from '../schema/mapOutputSchemas';
import { boxAround, distanceToSegment, isInsidePolygon, pointsFromFlat, rectangle, type Box } from './geometry';
import { heapsAmong, stopsFeet, type Heap } from './heaps';
import type { NalaShape } from './nalaShape';
import { pavementPiecesOf } from './pavements';
import type { WorldPoint } from './projection';
import { directionOfHeading } from './viewAngles';

// Where along its radius a wheel is checked against the edge of a kerb or a slab, back and front: close enough together that it rolls up smoothly. Not a game decision.
const WHEEL_TOUCHES_AT = [-0.95, -0.8, -0.65, -0.5, -0.35, -0.2, 0, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95];

const roadMetres = streetStyles.surfaceHeightsMetres.road;
const { drains, pavements } = streetStyles.roadDetails;

export interface Step extends Box {
  outline: WorldPoint[];
  /** Its highest point above the level of the road, which is what wheels stand on. */
  riseMetres: number;
  /** How far above the level of the road its top is at a spot; 0 beside it. */
  heightAt(spot: WorldPoint): number;
  /** Somebody on foot has to walk around it, unless they jump this high. null: they step onto it. */
  jumpedOverAtMetres: number | null;
  isPavement: boolean;
}

/** Whether a spot lies on one of a chunk's roads: what lies there lies on the road's surface, a few centimetres above the ground. */
export function isOnARoad(chunk: ChunkData, x: number, z: number): boolean {
  return chunk.roads.some((road) => {
    const line = pointsFromFlat(road.points);
    return line.some((start, index) => index + 1 < line.length && distanceToSegment(x, z, start, line[index + 1]) <= road.widthMetres / 2);
  });
}

/** A step with a flat top, the same height all over. */
function flatStep(outline: WorldPoint[], riseMetres: number, isPavement = false): Step {
  return { outline, ...boxAround(outline), riseMetres, heightAt: (spot) => (isInsidePolygon(spot.x, spot.z, outline) ? riseMetres : 0), jumpedOverAtMetres: null, isPavement };
}

/** `liesAtMetres`: what it lies on, above the level of the road; beside the road that is a little below it. */
function heapStep(heap: Heap, liesAtMetres: number): Step {
  return {
    outline: heap.outline,
    ...boxAround(heap.outline),
    riseMetres: heap.heightMetres + liesAtMetres,
    heightAt: (spot) => Math.max(0, heap.heightAt(spot) + liesAtMetres),
    jumpedOverAtMetres: stopsFeet(heap) ? heap.heightMetres : null,
    isPavement: false,
  };
}

/** All the steps of one chunk. */
export function stepsOfChunk(chunk: ChunkData): Step[] {
  const steps = pavementPiecesOf(chunk).map((piece) => flatStep(rectangle(piece, piece.headingDegrees, piece.lengthMetres + pavements.jointSlackMetres * 2, piece.widthMetres), piece.topMetres - roadMetres, true));
  const numbers = chunk.roadDetails.drains;
  for (let index = 0; index < numbers.length; index += 5) {
    const [x, z, headingDegrees, lengthMetres, isCovered] = numbers.slice(index, index + 5);
    if (isCovered) {
      steps.push(flatStep(rectangle({ x, z }, headingDegrees, lengthMetres, drains.channelWidthMetres + drains.edgeWidthMetres * 2), drains.slabHeightMetres));
      continue;
    }
    // An open one: a low edge on either side.
    const along = directionOfHeading(headingDegrees);
    for (const side of [1, -1]) {
      const outMetres = (side * (drains.channelWidthMetres + drains.edgeWidthMetres)) / 2;
      steps.push(flatStep(rectangle({ x: x - along.z * outMetres, z: z + along.x * outMetres }, headingDegrees, lengthMetres, drains.edgeWidthMetres), drains.edgeHeightMetres));
    }
  }
  steps.push(...heapsAmong(chunk.streetMess).map((heap) => heapStep(heap, isOnARoad(chunk, heap.x, heap.z) ? 0 : -roadMetres)));
  return steps.filter((step) => step.riseMetres > 0);
}

/** The steps that are in no chunk: the heaps of the dump yards, and along the nala its heaps and the crumbled pieces of its wall. */
export function stepsOfWholeMap(manifest: MapManifest, nalaShape: NalaShape | null): Step[] {
  const heaps = heapsAmong(manifest.groundLitter);
  // What lies on the water floats there: it gives way.
  if (manifest.nala && nalaShape) heaps.push(...heapsAmong(manifest.nala.litter).filter((heap) => nalaShape.groundAt(heap.x, heap.z).waterDepthMetres === 0));
  const steps = heaps.map((heap) => heapStep(heap, -roadMetres));
  const walls = manifest.nala?.walls ?? [];
  for (let index = 0; index < walls.length; index += 6) {
    const [startX, startZ, endX, endZ, heightMetres, isStanding] = walls.slice(index, index + 6);
    if (isStanding !== 1) steps.push(flatStep(wallOutline(startX, startZ, endX, endZ), heightMetres - roadMetres));
  }
  return steps.filter((step) => step.riseMetres > 0);
}

/** A piece of the nala's wall, seen from above. */
export function wallOutline(startX: number, startZ: number, endX: number, endZ: number): WorldPoint[] {
  const headingDegrees = (Math.atan2(endX - startX, -(endZ - startZ)) * 180) / Math.PI;
  return rectangle({ x: (startX + endX) / 2, z: (startZ + endZ) / 2 }, headingDegrees, Math.hypot(endX - startX, endZ - startZ), streetStyles.nala.wall.thicknessMetres);
}

/** The highest of some steps at a spot, above the level of the road; 0 where there is none. */
export const stepHeightAt = (spot: WorldPoint, steps: Step[]): number => steps.reduce((highest, step) => Math.max(highest, step.heightAt(spot)), 0);

/** How high steps hold up a wheel that stands at a spot. A round wheel meets an edge before its middle is over it, and rolls up it. */
export function stepUnderWheel(spot: WorldPoint, headingDegrees: number, wheelRadius: number, steps: Step[]): number {
  if (steps.length === 0) return 0;
  const forward = directionOfHeading(headingDegrees);
  const heights = WHEEL_TOUCHES_AT.map((share) => {
    const touch = { x: spot.x + forward.x * share * wheelRadius, z: spot.z + forward.z * share * wheelRadius };
    return stepHeightAt(touch, steps) - wheelRadius * (1 - Math.sqrt(1 - share * share));
  });
  return Math.max(0, ...heights);
}
