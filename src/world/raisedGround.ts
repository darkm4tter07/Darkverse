// How high the ground stands above street level. The map is flat (0) everywhere except on the
// banks under the raised roads. One place answers "how high is the ground here?", for the map
// builder, the map checker and the game alike, so that the road, the houses beside it and
// whoever walks on it all agree.

import type { RaisedRoad } from '../schema/mapOutputSchemas';

/** How high the ground is at a spot, in metres above street level. */
export type GroundHeight = (x: number, z: number) => number;

/** One straight piece of a raised road's centre line, with the road's height at both ends. */
interface Stretch {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  startHeight: number;
  endHeight: number;
}

/** A raised road with the bank under it: its stretches, and the box that holds every spot the bank reaches. */
interface Bank {
  stretches: Stretch[];
  flatHalfWidthMetres: number;
  slopeWidthMetres: number;
  reachMetres: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Goes from 0 to 1 as `share` does, but starts and ends gently: a bank's shoulder and foot are rounded, not creased. */
export function easeInOut(share: number): number {
  const clamped = Math.max(0, Math.min(1, share));
  return clamped * clamped * (3 - 2 * clamped);
}

/** How sloping ground tips something lying on it: its nose up or down, and one side higher than the other. Both 0 on flat ground. */
export interface GroundTilt {
  noseUpRadians: number;
  rightSideUpRadians: number;
}

/**
 * How the ground tips a vehicle standing at a spot and facing `headingDegrees` (compass: 0 = north = -z).
 * Measured between where its two ends and its two sides touch the ground, so a long vehicle
 * rides over the start of a ramp gradually, as a real one does.
 */
export function groundTiltUnder(groundHeightAt: GroundHeight, x: number, z: number, headingDegrees: number, lengthMetres: number, widthMetres: number): GroundTilt {
  const headingRadians = (headingDegrees * Math.PI) / 180;
  const forward = { x: Math.sin(headingRadians), z: -Math.cos(headingRadians) };
  const right = { x: -forward.z, z: forward.x };
  const heightOut = (direction: { x: number; z: number }, metres: number) => groundHeightAt(x + direction.x * metres, z + direction.z * metres);
  return {
    noseUpRadians: Math.atan2(heightOut(forward, lengthMetres / 2) - heightOut(forward, -lengthMetres / 2), lengthMetres),
    rightSideUpRadians: Math.atan2(heightOut(right, widthMetres / 2) - heightOut(right, -widthMetres / 2), widthMetres),
  };
}

// The slope at a spot is measured between two points this far to either side of it: small enough
// to follow a bank's curve, big enough not to drown in rounding. Not a game decision.
const SLOPE_PROBE_METRES = 0.25;

export class RaisedGround {
  private readonly banks: Bank[];

  constructor(raisedRoads: RaisedRoad[]) {
    this.banks = raisedRoads.map((road) => {
      const stretches: Stretch[] = [];
      for (let point = 0; point + 1 < road.centreLine.length / 2; point++) {
        stretches.push({
          startX: road.centreLine[point * 2],
          startZ: road.centreLine[point * 2 + 1],
          endX: road.centreLine[point * 2 + 2],
          endZ: road.centreLine[point * 2 + 3],
          startHeight: road.heightsMetres[point],
          endHeight: road.heightsMetres[point + 1],
        });
      }
      const reachMetres = road.flatHalfWidthMetres + road.slopeWidthMetres;
      const xs = stretches.flatMap((stretch) => [stretch.startX, stretch.endX]);
      const zs = stretches.flatMap((stretch) => [stretch.startZ, stretch.endZ]);
      return {
        stretches,
        flatHalfWidthMetres: road.flatHalfWidthMetres,
        slopeWidthMetres: road.slopeWidthMetres,
        reachMetres,
        minX: Math.min(...xs) - reachMetres,
        maxX: Math.max(...xs) + reachMetres,
        minZ: Math.min(...zs) - reachMetres,
        maxZ: Math.max(...zs) + reachMetres,
      };
    });
  }

  /** The boxes that hold all the raised ground: outside them the map is flat. */
  get boxes(): ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }> {
    return this.banks;
  }

  /** Calls `visit` for every stretch of `bank` with how far the spot is from it and the road's height at the nearest point. */
  private static forEachStretchNear(bank: Bank, x: number, z: number, visit: (distanceMetres: number, roadHeightMetres: number) => void): void {
    for (const stretch of bank.stretches) {
      const alongX = stretch.endX - stretch.startX;
      const alongZ = stretch.endZ - stretch.startZ;
      const lengthSquared = alongX * alongX + alongZ * alongZ;
      const share = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - stretch.startX) * alongX + (z - stretch.startZ) * alongZ) / lengthSquared));
      const distanceMetres = Math.hypot(x - (stretch.startX + alongX * share), z - (stretch.startZ + alongZ * share));
      visit(distanceMetres, stretch.startHeight + (stretch.endHeight - stretch.startHeight) * share);
    }
  }

  /** How high the ground is at a spot: the road's own height on the flat top of a bank, less down its slope, 0 everywhere else. */
  heightAt = (x: number, z: number): number => {
    let heightMetres = 0;
    for (const bank of this.banks) {
      // Nearly every spot on the map is nowhere near a bank; this keeps asking cheap.
      if (x < bank.minX || x > bank.maxX || z < bank.minZ || z > bank.maxZ) continue;
      // The bank falls away from the nearest point of the road, at that point's height. Taking the highest
      // of all the stretches instead would let the high part of a ramp spill out sideways past its own foot.
      let nearestMetres = bank.reachMetres;
      let roadHeightThere = 0;
      RaisedGround.forEachStretchNear(bank, x, z, (distanceMetres, roadHeightMetres) => {
        if (distanceMetres >= nearestMetres) return;
        nearestMetres = distanceMetres;
        roadHeightThere = roadHeightMetres;
      });
      const shareDownTheSlope = (nearestMetres - bank.flatHalfWidthMetres) / bank.slopeWidthMetres;
      heightMetres = Math.max(heightMetres, roadHeightThere * (1 - easeInOut(shareDownTheSlope)));
    }
    return heightMetres;
  };

  /** How steeply the ground climbs at a spot, as rise per metre going east (+x) and going south (+z). Both 0 on flat ground. */
  slopeAt(x: number, z: number): { risePerMetreEast: number; risePerMetreSouth: number } {
    return {
      risePerMetreEast: (this.heightAt(x + SLOPE_PROBE_METRES, z) - this.heightAt(x - SLOPE_PROBE_METRES, z)) / (SLOPE_PROBE_METRES * 2),
      risePerMetreSouth: (this.heightAt(x, z + SLOPE_PROBE_METRES) - this.heightAt(x, z - SLOPE_PROBE_METRES)) / (SLOPE_PROBE_METRES * 2),
    };
  }

  /** True when no bank comes within `radiusMetres` of the spot: anything that small and that far lies on flat ground. */
  isFlatAround(x: number, z: number, radiusMetres: number): boolean {
    for (const bank of this.banks) {
      if (x < bank.minX - radiusMetres || x > bank.maxX + radiusMetres || z < bank.minZ - radiusMetres || z > bank.maxZ + radiusMetres) continue;
      let isNearTheBank = false;
      RaisedGround.forEachStretchNear(bank, x, z, (distanceMetres, roadHeightMetres) => {
        if (roadHeightMetres > 0 && distanceMetres < bank.reachMetres + radiusMetres) isNearTheBank = true;
      });
      if (isNearTheBank) return false;
    }
    return true;
  }
}
