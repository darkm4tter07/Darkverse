// Keeps the player out of buildings, parked vehicles, poles and the canal, and behind the nala's wall where it still stands.
// The player is a circle on the ground; anything solid is a polygon on the ground.

import { streetStyles } from '../config/worldConfig';
import type { ChunkData, MapManifest } from '../schema/mapOutputSchemas';
import { isInsidePolygon, pointsFromFlat } from '../world/geometry';
import type { WorldPoint } from '../world/projection';
import { directionOfHeading } from '../world/viewAngles';

interface Obstacle {
  outline: WorldPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function obstacleFrom(outline: WorldPoint[]): Obstacle {
  const xs = outline.map((point) => point.x);
  const zs = outline.map((point) => point.z);
  return { outline, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** A rectangle on the ground, `length` along the heading and `width` across it. */
export function rectangle(centre: WorldPoint, headingDegrees: number, length: number, width: number): WorldPoint[] {
  const along = directionOfHeading(headingDegrees);
  const across = { x: -along.z, z: along.x };
  return [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([alongSign, acrossSign]) => ({
    x: centre.x + (along.x * length * alongSign + across.x * width * acrossSign) / 2,
    z: centre.z + (along.z * length * alongSign + across.z * width * acrossSign) / 2,
  }));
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
  // A divider's kerb carries a railing, so nobody walks or drives across it.
  const { dividers } = chunk.roadDetails;
  for (let index = 0; index < dividers.length; index += 5) {
    obstacles.push(obstacleFrom(rectangle({ x: dividers[index], z: dividers[index + 1] }, dividers[index + 2], dividers[index + 3], dividers[index + 4])));
  }
  // Fences and walls, and the solid foot of each single roadside thing.
  for (const pieces of Object.values(chunk.fences)) {
    for (let index = 0; index < pieces.length; index += 4) {
      obstacles.push(obstacleFrom(rectangle({ x: pieces[index], z: pieces[index + 1] }, pieces[index + 2], pieces[index + 3], streetStyles.fences.solidThicknessMetres)));
    }
  }
  for (const thing of chunk.roadsideThings) {
    const look = streetStyles.roadsideThings.kinds[thing.kind];
    if (look) obstacles.push(obstacleFrom(rectangle(thing, thing.headingDegrees, look.solidAlongMetres, look.solidAcrossMetres)));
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

export class CollisionWorld {
  // Things that are solid everywhere on the map, whichever chunks are loaded: the canal, and the standing pieces of the nala's wall.
  private readonly waterObstacles: Obstacle[];
  private readonly nalaWallObstacles: Obstacle[] = [];
  private readonly bounds: MapManifest['bounds'];
  // Worked out once per loaded chunk; keyed by the chunk data object, so an unloaded chunk's entry can be forgotten.
  private readonly obstaclesByChunk = new WeakMap<ChunkData, Obstacle[]>();

  constructor(
    manifest: MapManifest,
    private readonly takenVehicleIds: ReadonlySet<string>,
  ) {
    this.bounds = manifest.bounds;
    this.waterObstacles = manifest.areas.filter((area) => area.kind === 'water').map((area) => obstacleFrom(pointsFromFlat(area.outline)));
    const walls = manifest.nala?.walls ?? [];
    for (let index = 0; index < walls.length; index += 6) {
      const [startX, startZ, endX, endZ, , standing] = walls.slice(index, index + 6);
      // Crumbled pieces are low rubble: anyone can walk or drive over them, which is how the player gets down to the water.
      if (standing !== 1) continue;
      const middle = { x: (startX + endX) / 2, z: (startZ + endZ) / 2 };
      const headingDegrees = (Math.atan2(endX - startX, -(endZ - startZ)) * 180) / Math.PI;
      this.nalaWallObstacles.push(obstacleFrom(rectangle(middle, headingDegrees, Math.hypot(endX - startX, endZ - startZ), streetStyles.nala.wall.thicknessMetres)));
    }
  }

  private chunkObstacles(chunk: ChunkData): Obstacle[] {
    let obstacles = this.obstaclesByChunk.get(chunk);
    if (!obstacles) {
      obstacles = obstaclesOf(chunk, this.takenVehicleIds);
      this.obstaclesByChunk.set(chunk, obstacles);
    }
    return obstacles;
  }

  /** Call after taking a vehicle from this chunk, so its old parking spot stops being solid. */
  forgetChunk(chunk: ChunkData): void {
    this.obstaclesByChunk.delete(chunk);
  }

  /**
   * Where a circle of `radius` ends up if it tries to stand at `wanted`: pushed out
   * of anything it overlaps. A few passes settle corners where two things meet.
   * `extraOutlines` are solid things that aren't in the map files, like the player's own vehicle.
   */
  resolve(wanted: WorldPoint, radius: number, loadedChunks: Iterable<ChunkData>, extraOutlines: WorldPoint[][] = []): WorldPoint {
    const position = { ...wanted };
    const reach = radius + 0.5;
    const extras = extraOutlines.map(obstacleFrom);
    const isNearby = (obstacle: Obstacle) =>
      position.x > obstacle.minX - reach && position.x < obstacle.maxX + reach && position.z > obstacle.minZ - reach && position.z < obstacle.maxZ + reach;
    // Picked out chunk by chunk: one list of every loaded chunk's obstacles, made anew on each call, was slow on a phone.
    const nearby: Obstacle[] = [];
    for (const chunk of loadedChunks) {
      for (const obstacle of this.chunkObstacles(chunk)) if (isNearby(obstacle)) nearby.push(obstacle);
    }
    nearby.push(...this.waterObstacles.filter(isNearby), ...this.nalaWallObstacles.filter(isNearby), ...extras.filter(isNearby));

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
