// Where the pillars and the low side walls of a road on pillars stand, for the builders of both maps.

import { generationRules } from '../config/worldConfig';
import { roundToDecimetre } from './geometry';
import type { WorldPoint } from './projection';

const rules = generationRules.flyovers;

/** Compass heading of a direction: 0 = facing north (-z), 90 = east (+x). */
export const compassHeading = (direction: WorldPoint): number => (Math.atan2(direction.x, -direction.z) * 180) / Math.PI;

/** The low, closed-in part of a ramp is a wall to whoever is on the ground: one piece on each side, as [x, z, heading, length, ...]; none where the ramp is too low or stands on pillars. */
export function rampWallsAt(point: WorldPoint, direction: WorldPoint, aboveGroundMetres: number, halfWidthMetres: number, lengthMetres: number): number[] {
  // Lower than a kerb it is only the foot of the ramp, which anyone may cross.
  if (aboveGroundMetres < rules.wallFromMetres || aboveGroundMetres >= rules.solidBelowMetres) return [];
  return [1, -1].flatMap((side) => [roundToDecimetre(point.x - direction.z * side * halfWidthMetres), roundToDecimetre(point.z + direction.x * side * halfWidthMetres), Math.round(compassHeading(direction)), lengthMetres]);
}
