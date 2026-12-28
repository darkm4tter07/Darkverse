// Keeps the player out of buildings, parked vehicles, poles, heaps of rubble and the canal, and behind the nala's wall where it still stands.
// Low things (world/steps.ts) are a step or a wall, by who comes along: feet, small wheels or big ones.
// The player is a circle on the ground; anything solid is a polygon on the ground.

import { isWithin } from '../world/mapBounds';
import { streetStyles } from '../config/worldConfig';
import type { ChunkData, MapManifest } from '../schema/mapOutputSchemas';
import { boxAround, isInsidePolygon, pointsFromFlat, rectangle, squaresIn, type Box } from '../world/geometry';
import type { NalaShape } from '../world/nalaShape';
import type { WorldPoint } from '../world/projection';
import { stepsOfChunk, stepsOfWholeMap, wallOutline, type Step } from '../world/steps';
import { directionOfHeading } from '../world/viewAngles';

interface Obstacle extends Box {
  outline: WorldPoint[];
  /** Its top above the ground, for things low enough to jump over; Infinity for all others. */
  heightMetres: number;
}

function obstacleFrom(outline: WorldPoint[], heightMetres = Infinity): Obstacle {
  return { outline, heightMetres, ...boxAround(outline) };
}

/** A round thing on the ground. */
export interface Circle {
  x: number;
  z: number;
  radius: number;
}

/** A row of circles covering a vehicle-shaped rectangle: as wide as it is, spaced along its length. */
export function circlesCovering(centre: WorldPoint, headingDegrees: number, length: number, width: number): Circle[] {
  const along = directionOfHeading(headingDegrees);
  const radius = width / 2;
  const reach = Math.max(0, length / 2 - radius);
  const circleCount = Math.max(1, Math.ceil((2 * reach) / radius) + 1);
  return Array.from({ length: circleCount }, (_, index) => {
    const alongMetres = circleCount === 1 ? 0 : -reach + (2 * reach * index) / (circleCount - 1);
    return { x: centre.x + along.x * alongMetres, z: centre.z + along.z * alongMetres, radius };
  });
}

/** The smallest circle around an outline's middle that covers all of it. */
export function circleAround(outline: WorldPoint[]): Circle {
  const x = outline.reduce((sum, point) => sum + point.x, 0) / outline.length;
  const z = outline.reduce((sum, point) => sum + point.z, 0) / outline.length;
  return { x, z, radius: Math.max(...outline.map((point) => Math.hypot(point.x - x, point.z - z))) };
}

/**
 * A chunk's solid things. Parked vehicles the player has taken (`takenVehicleIds`) are
 * left out: they're drivable vehicles now, and collide as those instead.
 */
function obstaclesOf(chunk: ChunkData, takenVehicleIds: ReadonlySet<string>): Obstacle[] {
  const obstacles = [
    ...chunk.buildings.map((building) => obstacleFrom(pointsFromFlat(building.footprint))),
    ...chunk.parkedVehicles
      .filter((vehicle) => !takenVehicleIds.has(vehicle.id))
      .map((vehicle) => {
        const model = streetStyles.vehicles[vehicle.type];
        return obstacleFrom(rectangle(vehicle, vehicle.headingDegrees, model.lengthMetres, model.widthMetres));
      }),
  ];
  const poleWidth = streetStyles.poles.radiusMetres.bottom * 2;
  for (let index = 0; index < chunk.poles.length; index += 3) {
    obstacles.push(obstacleFrom(rectangle({ x: chunk.poles[index], z: chunk.poles[index + 1] }, 0, poleWidth, poleWidth)));
  }
  // The railing on a divider stops everybody. Its kerb is a step to feet and to big wheels, like a pavement's (world/steps.ts):
  // solid all across, it would throw a jumper who comes down on it back out to the side.
  const { dividers } = chunk.roadDetails;
  const dividerStyle = streetStyles.roadDetails.dividers;
  const dividerHeight = dividerStyle.kerbHeightMetres + dividerStyle.railing.heightMetres;
  for (let index = 0; index < dividers.length; index += 5) {
    obstacles.push(obstacleFrom(rectangle({ x: dividers[index], z: dividers[index + 1] }, dividers[index + 2], dividers[index + 3], dividerStyle.railing.postWidthMetres), dividerHeight));
  }
  // Fences and walls, and the solid foot of each single roadside thing.
  for (const [kind, pieces] of Object.entries(chunk.fences)) {
    // A kind missing from street-styles.json isn't drawn (roadside.ts), so it mustn't be an invisible wall either.
    const look = streetStyles.fences.kinds[kind];
    if (!look) continue;
    for (let index = 0; index < pieces.length; index += 4) {
      obstacles.push(obstacleFrom(rectangle({ x: pieces[index], z: pieces[index + 1] }, pieces[index + 2], pieces[index + 3], look.thicknessMetres ?? streetStyles.fences.solidThicknessMetres), (look.footMetres ?? 0) + look.heightMetres));
    }
  }
  for (let index = 0; index < chunk.rampWalls.length; index += 4) {
    const [x, z, headingDegrees, lengthMetres] = chunk.rampWalls.slice(index, index + 4);
    obstacles.push(obstacleFrom(rectangle({ x, z }, headingDegrees, lengthMetres, streetStyles.fences.solidThicknessMetres)));
  }
  for (const thing of chunk.roadsideThings) {
    const look = streetStyles.roadsideThings.kinds[thing.kind];
    if (!look || look.solidAlongMetres === 0) continue;
    if (look.openingMetres === undefined) {
      obstacles.push(obstacleFrom(rectangle(thing, thing.headingDegrees, look.solidAlongMetres, look.solidAcrossMetres)));
      continue;
    }
    // An open gate: only what stands on either side of the way through is solid.
    const sideMetres = (look.solidAlongMetres - look.openingMetres) / 2;
    const along = directionOfHeading(thing.headingDegrees);
    for (const side of [1, -1]) {
      const outMetres = (side * (look.openingMetres + sideMetres)) / 2;
      obstacles.push(obstacleFrom(rectangle({ x: thing.x + along.x * outMetres, z: thing.z + along.z * outMetres }, thing.headingDegrees, sideMetres, look.solidAcrossMetres)));
    }
  }
  // People who stay put (shopkeepers on their stools, vendors) are solid too.
  const personWidth = streetStyles.stillPeople.solidWidthMetres;
  for (const person of chunk.stillPeople) obstacles.push(obstacleFrom(rectangle(person, person.headingDegrees, personWidth, personWidth)));
  return obstacles;
}

/** The point on a polygon's edge closest to `point`. */
function closestPointOnEdge(point: WorldPoint, outline: WorldPoint[]): WorldPoint {
  let closest = outline[0];
  let closestDistance = Infinity;
  for (let index = 0; index < outline.length; index++) {
    const start = outline[index];
    const end = outline[(index + 1) % outline.length];
    const edgeX = end.x - start.x;
    const edgeZ = end.z - start.z;
    const lengthSquared = edgeX * edgeX + edgeZ * edgeZ;
    const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * edgeX + (point.z - start.z) * edgeZ) / lengthSquared));
    const candidate = { x: start.x + along * edgeX, z: start.z + along * edgeZ };
    const distance = Math.hypot(candidate.x - point.x, candidate.z - point.z);
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = candidate;
    }
  }
  return closest;
}

/** Steps by the squares of the map they reach into: every house has some, and everybody on the street asks every frame. */
class StepIndex {
  private readonly bySquare = new Map<number, Step[]>();

  constructor(steps: Step[]) {
    for (const step of steps) {
      for (const square of squaresIn(step.minX, step.maxX, step.minZ, step.maxZ)) {
        if (!this.bySquare.has(square)) this.bySquare.set(square, []);
        this.bySquare.get(square)!.push(step);
      }
    }
  }

  near(x: number, z: number, reachMetres: number): Step[] {
    const near = new Set<Step>();
    for (const square of squaresIn(x - reachMetres, x + reachMetres, z - reachMetres, z + reachMetres)) {
      for (const step of this.bySquare.get(square) ?? []) {
        if (x > step.minX - reachMetres && x < step.maxX + reachMetres && z > step.minZ - reachMetres && z < step.maxZ + reachMetres) near.add(step);
      }
    }
    return [...near];
  }
}

export class CollisionWorld {
  // Things that are solid everywhere on the map, whichever chunks are loaded: the canal, the standing pieces of the nala's wall, and the heaps along the nala and in the dump yards.
  private readonly waterObstacles: Obstacle[];
  private readonly nalaWallObstacles: Obstacle[] = [];
  private readonly wholeMapSteps: StepIndex;
  private readonly detailedBounds: MapManifest['bounds'];
  // Worked out once per loaded chunk; keyed by the chunk data object, so an unloaded chunk's entry can be forgotten.
  // The box around them all is asked first: most chunks are out of reach, and these are asked for several times a frame.
  private readonly obstaclesByChunk = new WeakMap<ChunkData, { obstacles: Obstacle[]; box: Box }>();
  private readonly stepsByChunk = new WeakMap<ChunkData, StepIndex>();

  constructor(
    manifest: MapManifest,
    private readonly takenVehicleIds: ReadonlySet<string>,
    nalaShape: NalaShape | null,
    /** How far anyone can go. */
    private readonly bounds: MapManifest['bounds'],
  ) {
    this.detailedBounds = manifest.bounds;
    this.waterObstacles = manifest.areas.filter((area) => area.kind === 'water').map((area) => obstacleFrom(pointsFromFlat(area.outline)));
    this.wholeMapSteps = new StepIndex(stepsOfWholeMap(manifest, nalaShape));
    const walls = manifest.nala?.walls ?? [];
    for (let index = 0; index < walls.length; index += 6) {
      const [startX, startZ, endX, endZ, , standing] = walls.slice(index, index + 6);
      // Crumbled pieces are low rubble, only a step (world/steps.ts), which is how the player gets down to the water.
      if (standing !== 1) continue;
      this.nalaWallObstacles.push(obstacleFrom(wallOutline(startX, startZ, endX, endZ)));
    }
  }

  private chunkObstacles(chunk: ChunkData): { obstacles: Obstacle[]; box: Box } {
    let ofChunk = this.obstaclesByChunk.get(chunk);
    if (!ofChunk) {
      const obstacles = obstaclesOf(chunk, this.takenVehicleIds);
      ofChunk = { obstacles, box: boxAround(obstacles.flatMap((obstacle) => obstacle.outline)) };
      this.obstaclesByChunk.set(chunk, ofChunk);
    }
    return ofChunk;
  }

  /** The kerbs, heaps, slabs and other low things within reach of a spot. */
  stepsNear({ x, z }: WorldPoint, reachMetres: number, loadedChunks: Iterable<ChunkData>): Step[] {
    const near = this.wholeMapSteps.near(x, z, reachMetres);
    for (const chunk of loadedChunks) {
      let steps = this.stepsByChunk.get(chunk);
      if (!steps) this.stepsByChunk.set(chunk, (steps = new StepIndex(stepsOfChunk(chunk))));
      near.push(...steps.near(x, z, reachMetres));
    }
    return near;
  }

  /** Call after taking a vehicle from this chunk, so its old parking spot stops being solid. */
  forgetChunk(chunk: ChunkData): void {
    this.obstaclesByChunk.delete(chunk);
  }

  /**
   * Where a circle of `radius` ends up if it tries to stand at `wanted`: pushed out
   * of anything it overlaps. A few passes settle corners where two things meet.
   * `extraOutlines` are solid things that aren't in the map files, like the player's own vehicle.
   * `climbsMetres`: for vehicles. Steps higher than this are walls to their wheels, lower ones are not in the way.
   * `stepsUpMetres`: for feet. A pavement or the steps of a house higher than this are a wall; heaps they always walk around.
   * `clearsMetres`: for someone in the air, who passes over fences and dividers no higher than this.
   */
  resolve(wanted: WorldPoint, radius: number, loadedChunks: Iterable<ChunkData>, extraOutlines: WorldPoint[][] = [], climbsMetres = Infinity, clearsMetres = 0, stepsUpMetres = Infinity): WorldPoint {
    const position = { ...wanted };
    // Half a metre of slack: the passes below can push the circle a little past where it started, towards things just out of reach.
    const reach = radius + 0.5;
    const extras = extraOutlines.map((outline) => obstacleFrom(outline));
    const isNearby = (obstacle: Box) =>
      position.x > obstacle.minX - reach && position.x < obstacle.maxX + reach && position.z > obstacle.minZ - reach && position.z < obstacle.maxZ + reach;
    // Picked out chunk by chunk: one list of every loaded chunk's obstacles, made anew on each call, was slow on a phone.
    const nearby: Array<{ outline: WorldPoint[] }> = [];
    for (const chunk of loadedChunks) {
      const { obstacles, box } = this.chunkObstacles(chunk);
      if (isNearby(box)) for (const obstacle of obstacles) if (obstacle.heightMetres > clearsMetres && isNearby(obstacle)) nearby.push(obstacle);
    }
    // Beyond the detailed map the same canal runs under roads that have to stay open, and is swum in instead (outerCity.ts).
    if (isWithin(this.detailedBounds, position)) nearby.push(...this.waterObstacles.filter(isNearby));
    nearby.push(...this.nalaWallObstacles.filter(isNearby), ...extras.filter(isNearby));
    const isInTheWay = (step: Step) => {
      if (climbsMetres < Infinity) return step.riseMetres > climbsMetres;
      return step.jumpedOverAtMetres === null ? step.riseMetres > stepsUpMetres : step.jumpedOverAtMetres > clearsMetres;
    };
    nearby.push(...this.stepsNear(position, reach, loadedChunks).filter(isInTheWay));

    for (let pass = 0; pass < 3; pass++) {
      for (const { outline } of nearby) {
        const edgePoint = closestPointOnEdge(position, outline);
        const awayX = position.x - edgePoint.x;
        const awayZ = position.z - edgePoint.z;
        const distance = Math.hypot(awayX, awayZ);
        if (isInsidePolygon(position.x, position.z, outline)) {
          // Inside: step out through the nearest edge, then clear it by the radius.
          const outX = distance === 0 ? 0 : -awayX / distance;
          const outZ = distance === 0 ? 0 : -awayZ / distance;
          position.x = edgePoint.x + outX * radius;
          position.z = edgePoint.z + outZ * radius;
        } else if (distance < radius && distance > 0) {
          position.x = edgePoint.x + (awayX / distance) * radius;
          position.z = edgePoint.z + (awayZ / distance) * radius;
        }
      }
    }

    position.x = Math.min(this.bounds.maxX - radius, Math.max(this.bounds.minX + radius, position.x));
    position.z = Math.min(this.bounds.maxZ - radius, Math.max(this.bounds.minZ + radius, position.z));
    return position;
  }
}
