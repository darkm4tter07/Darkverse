// The shape of the nala: where its channel runs, and how high the ground and how deep the
// water is at any spot in it. The map builder, the checker, the drawing and the game all ask
// this one file, so the bed the player stands on is the bed that is drawn.
//
// Across the channel, from the left wall to the right wall: bank sloping down to the water,
// water (0 deep at the edge, deepest away from it), bank sloping up again.
// The numbers come from the map files (public/chunks/manifest.json → nala).

import type { Nala } from '../schema/mapOutputSchemas';
import { pointsFromFlat } from './geometry';
import type { WorldPoint } from './projection';

/** The ground at a spot: how far it is above street level (negative = below), and how much water stands on it. */
export interface Ground {
  heightMetres: number;
  waterDepthMetres: number;
}

/** Everywhere that isn't in the nala. */
export const STREET_LEVEL: Ground = { heightMetres: 0, waterDepthMetres: 0 };

/** Where a spot is in the channel: how far along the centre line (in points, with a fraction), and how far to the right of it. */
interface PlaceInChannel {
  alongPoints: number;
  rightMetres: number;
}

/** Points of its centre line, at each end. Not a game decision. */
const HOLE_SHORTER_BY_POINTS = 2;

export class NalaShape {
  /** The points down the middle of the water. */
  readonly centreLine: WorldPoint[];
  readonly halfWaterMetres: number;
  /** From the centre line to the wall. */
  readonly wallOffsetMetres: number;
  private readonly waterSurfaceMetres: number;
  // For each centre-line point, the unit direction pointing to the right of the channel there.
  private readonly rightwards: WorldPoint[];
  private readonly box: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(private readonly nala: Nala) {
    this.centreLine = pointsFromFlat(nala.centreLine);
    this.halfWaterMetres = nala.waterWidthMetres / 2;
    this.wallOffsetMetres = this.halfWaterMetres + nala.bankWidthMetres;
    this.waterSurfaceMetres = -nala.waterSurfaceBelowGroundMetres;

    const lastPoint = this.centreLine.length - 1;
    this.rightwards = this.centreLine.map((_, index) => {
      // The direction of the line at a point: from the point before it to the point after it.
      const before = this.centreLine[Math.max(0, index - 1)];
      const after = this.centreLine[Math.min(lastPoint, index + 1)];
      const length = Math.hypot(after.x - before.x, after.z - before.z);
      // With x east and z south, turning the line's direction a quarter turn clockwise (seen from above) points to its right.
      return { x: -(after.z - before.z) / length, z: (after.x - before.x) / length };
    });

    const xs = this.centreLine.map((point) => point.x);
    const zs = this.centreLine.map((point) => point.z);
    this.box = {
      minX: Math.min(...xs) - this.wallOffsetMetres,
      maxX: Math.max(...xs) + this.wallOffsetMetres,
      minZ: Math.min(...zs) - this.wallOffsetMetres,
      maxZ: Math.max(...zs) + this.wallOffsetMetres,
    };
  }

  /** Height of the water's surface (below street level, so negative). */
  get waterSurfaceHeightMetres(): number {
    return this.waterSurfaceMetres;
  }

  /** The spot `rightMetres` to the right of the centre line at `alongPoints` (a point number, fractions allowed). */
  pointAt(alongPoints: number, rightMetres: number): WorldPoint {
    const lastPoint = this.centreLine.length - 1;
    const pointBefore = Math.min(lastPoint - 1, Math.max(0, Math.floor(alongPoints)));
    const share = alongPoints - pointBefore;
    const from = this.centreLine[pointBefore];
    const to = this.centreLine[pointBefore + 1];
    const fromRight = this.rightwards[pointBefore];
    const toRight = this.rightwards[pointBefore + 1];
    return {
      x: from.x + (to.x - from.x) * share + (fromRight.x + (toRight.x - fromRight.x) * share) * rightMetres,
      z: from.z + (to.z - from.z) * share + (fromRight.z + (toRight.z - fromRight.z) * share) * rightMetres,
    };
  }

  /**
   * The hole to leave for it in the ground, wall to wall: down the left wall and back up the right one. The hole is a little
   * shorter than the channel: at both ends the canal that carries on (waterways.ts) reaches into it, so no gap shows.
   */
  outline(): WorldPoint[] {
    const inTheHole = this.centreLine.map((_, index) => index).slice(HOLE_SHORTER_BY_POINTS, -HOLE_SHORTER_BY_POINTS);
    const leftWall = inTheHole.map((index) => this.pointAt(index, -this.wallOffsetMetres));
    const rightWall = inTheHole.map((index) => this.pointAt(index, this.wallOffsetMetres));
    return [...leftWall, ...rightWall.reverse()];
  }

  /** Where a spot is in the channel, or null when it is outside the walls or past either end. */
  private placeOf(x: number, z: number): PlaceInChannel | null {
    if (x < this.box.minX || x > this.box.maxX || z < this.box.minZ || z > this.box.maxZ) return null;
    let nearest: PlaceInChannel | null = null;
    let nearestMetres = this.wallOffsetMetres;
    for (let index = 0; index < this.centreLine.length - 1; index++) {
      const from = this.centreLine[index];
      const to = this.centreLine[index + 1];
      const stretchX = to.x - from.x;
      const stretchZ = to.z - from.z;
      const lengthSquared = stretchX * stretchX + stretchZ * stretchZ;
      if (lengthSquared === 0) continue;
      const share = ((x - from.x) * stretchX + (z - from.z) * stretchZ) / lengthSquared;
      // Past the first or the last point there is no channel: it has ended.
      if ((index === 0 && share < 0) || (index === this.centreLine.length - 2 && share > 1)) continue;
      const shareOnStretch = Math.max(0, Math.min(1, share));
      const awayX = x - (from.x + stretchX * shareOnStretch);
      const awayZ = z - (from.z + stretchZ * shareOnStretch);
      const metresAway = Math.hypot(awayX, awayZ);
      if (metresAway > nearestMetres) continue;
      nearestMetres = metresAway;
      // Which side of the line the spot is on: the same quarter turn as `rightwards`.
      const isOnTheRight = awayX * -stretchZ + awayZ * stretchX >= 0;
      nearest = { alongPoints: index + shareOnStretch, rightMetres: isOnTheRight ? metresAway : -metresAway };
    }
    return nearest;
  }

  /** Whether a spot is between the nala's two walls. */
  isInside(x: number, z: number): boolean {
    return this.placeOf(x, z) !== null;
  }

  /** How deep the water is at a place in the channel; 0 on the banks. */
  waterDepthAt(alongPoints: number, rightMetres: number): number {
    // -1 at the left edge of the water, 0 in the middle, 1 at the right edge.
    const acrossWater = rightMetres / this.halfWaterMetres;
    if (Math.abs(acrossWater) >= 1) return 0;
    const lastPoint = this.centreLine.length - 1;
    const pointBefore = Math.min(lastPoint - 1, Math.max(0, Math.floor(alongPoints)));
    const share = alongPoints - pointBefore;
    const depths = this.nala.bedDepthsMetres;
    // Five depths across the water: nothing at each edge, and the three from the map file between them.
    const depthAcross = (station: number) => {
      if (station === 0 || station === 4) return 0;
      const before = depths[pointBefore * 3 + station - 1];
      const after = depths[(pointBefore + 1) * 3 + station - 1];
      return before + (after - before) * share;
    };
    const stationPosition = (acrossWater + 1) * 2;
    const stationBefore = Math.min(3, Math.floor(stationPosition));
    const depthBefore = depthAcross(stationBefore);
    return depthBefore + (depthAcross(stationBefore + 1) - depthBefore) * (stationPosition - stationBefore);
  }

  /** The ground's height at a place in the channel: the bank's slope, or the bed under the water. */
  heightAt(alongPoints: number, rightMetres: number): number {
    const fromCentre = Math.abs(rightMetres);
    if (fromCentre >= this.wallOffsetMetres) return 0;
    if (fromCentre >= this.halfWaterMetres) {
      // The bank: from the water line up to street level at the wall.
      const shareUpTheBank = (fromCentre - this.halfWaterMetres) / this.nala.bankWidthMetres;
      return this.waterSurfaceMetres * (1 - shareUpTheBank);
    }
    return this.waterSurfaceMetres - this.waterDepthAt(alongPoints, rightMetres);
  }

  /** The land the channel is dug into: under the water as low on one side as on the other, or the water would lie aslant. */
  landUnder(x: number, z: number, landHeightAt: (x: number, z: number) => number): number {
    const place = this.placeOf(x, z);
    if (!place) return landHeightAt(x, z);
    const walls = [-this.wallOffsetMetres, this.wallOffsetMetres].map((rightMetres) => this.pointAt(place.alongPoints, rightMetres));
    const waterLandMetres = Math.min(...walls.map((wall) => landHeightAt(wall.x, wall.z)));
    const shareUpTheBank = Math.max(0, (Math.abs(place.rightMetres) - this.halfWaterMetres) / this.nala.bankWidthMetres);
    return shareUpTheBank === 0 ? waterLandMetres : waterLandMetres + (landHeightAt(x, z) - waterLandMetres) * shareUpTheBank;
  }

  /** The ground at a spot of the map: street level unless it is in the nala. */
  groundAt(x: number, z: number): Ground {
    const place = this.placeOf(x, z);
    if (!place) return STREET_LEVEL;
    return { heightMetres: this.heightAt(place.alongPoints, place.rightMetres), waterDepthMetres: this.waterDepthAt(place.alongPoints, place.rightMetres) };
  }
}
