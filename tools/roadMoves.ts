// Moving a point of a road sideways, when several pieces of road meet at it and each asks for its own move.
// Used by the survey (roads moved to the middle of the gap between houses) and by the map builder
// (roads moved to the middle of the paint a person laid on the satellite picture).

import type { WorldPoint } from '../src/world/projection';

/** What one straight piece of road asks of a point at its end: to move this far towards `across`. */
export interface MoveAsked {
  across: WorldPoint;
  metres: number;
}

/** The side of a road that "across" is measured towards, for a road heading `along`. */
export const acrossOf = (along: WorldPoint): WorldPoint => ({ x: -along.z, z: along.x });

// The small pull towards "stay put" keeps a point from sliding along a road that nothing else pins:
// a maths safeguard, not a game decision.
const STAY_PUT_PULL = 0.05;

/**
 * Where pieces meet (a bend, or two galis joining), each asks for a move across itself.
 * This is the one move that suits them all best (least squares), in metres east and south.
 */
export function moveThatSuitsAll(movesAsked: MoveAsked[]): { eastMetres: number; southMetres: number } {
  let sumXX = STAY_PUT_PULL;
  let sumXZ = 0;
  let sumZZ = STAY_PUT_PULL;
  let askedX = 0;
  let askedZ = 0;
  for (const { across, metres } of movesAsked) {
    sumXX += across.x * across.x;
    sumXZ += across.x * across.z;
    sumZZ += across.z * across.z;
    askedX += across.x * metres;
    askedZ += across.z * metres;
  }
  const determinant = sumXX * sumZZ - sumXZ * sumXZ;
  return { eastMetres: (askedX * sumZZ - askedZ * sumXZ) / determinant, southMetres: (askedZ * sumXX - askedX * sumXZ) / determinant };
}
