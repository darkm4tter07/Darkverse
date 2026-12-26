// Crossing the road the way people here do: stop at the edge, look both ways, wait for a gap,
// and if none comes hold a hand out to the traffic. The people's side of it is in crowd.ts
// (rules: npc-spawns.json → crowd → crossing); the drivers' side is in traffic.ts
// (rules: traffic.json → givingWay). This file is what the two share.

import { npcSpawns } from '../config/worldConfig';
import type { WorldPoint } from '../world/projection';

const crossingRules = npcSpawns.crowd.crossing;

/** A vehicle as someone at the roadside sees it: where it is, which way it's going and how fast. */
export interface VehicleOnTheMove {
  /** The same for one vehicle every time it is asked for. */
  id: string;
  x: number;
  z: number;
  /** Unit direction of travel (backwards for one that is reversing). */
  travelX: number;
  travelZ: number;
  metresPerSecond: number;
  lengthMetres: number;
  widthMetres: number;
}

/** A horn being blown: from where, and which way the vehicle points. */
export interface HornBlown extends WorldPoint {
  headingDegrees: number;
}

/** A hand held out to the traffic, as drivers see it. */
export interface ShownHand {
  /** Whose hand: a driver makes up their mind once per person. */
  personNumber: number;
  x: number;
  z: number;
  secondsShown: number;
}

/** Where someone is in crossing a road. */
export interface Crossing {
  step: 'looking' | 'waiting' | 'walkingAcross';
  secondsInStep: number;
  /** The arm held out to the traffic, once they've started asking; it comes down when no vehicle is facing them any more. */
  handArm: 'left' | 'right' | null;
  secondsHandShown: number;
  /** Crossing a wide road one half at a time: with this many metres still to go they stop in the middle and check the other half. Null until they set off, once that stop is done, and on a narrow road. */
  stopInMiddleAtMetresLeft: number | null;
  hasStoppedInMiddle: boolean;
}

export function newCrossing(): Crossing {
  return { step: 'looking', secondsInStep: 0, handArm: null, secondsHandShown: 0, stopInMiddleAtMetresLeft: null, hasStoppedInMiddle: false };
}

/** How far a vehicle still has to go to reach the line `from` → `to`, or null if it is past it, too far off, or will never meet it. */
function metresUntilLine(vehicle: VehicleOnTheMove, from: WorldPoint, to: WorldPoint): number | null {
  const aheadMetres = ((from.x + to.x) / 2 - vehicle.x) * vehicle.travelX + ((from.z + to.z) / 2 - vehicle.z) * vehicle.travelZ;
  // Already past the line, or too far off to matter yet.
  if (aheadMetres <= 0 || aheadMetres > crossingRules.noticeVehiclesWithinMetres) return null;
  // The line they'll walk, made longer at the far end by the room a vehicle needs: one brushing past where they'll end up still counts.
  const lineMetres = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
  const stretch = (lineMetres + vehicle.widthMetres / 2 + crossingRules.besideLineMetres) / lineMetres;
  const farEnd = { x: from.x + (to.x - from.x) * stretch, z: from.z + (to.z - from.z) * stretch };
  // Which side of the vehicle's path a spot is on: + one side, - the other.
  const sideOfPath = (spot: WorldPoint) => -(spot.x - vehicle.x) * vehicle.travelZ + (spot.z - vehicle.z) * vehicle.travelX;
  // Its path only cuts their line if the two ends are on opposite sides of it. Passing behind
  // their back, or running alongside the way they're walking, it never crosses in front of them.
  if (sideOfPath(from) * sideOfPath(farEnd) >= 0) return null;
  return aheadMetres;
}

/**
 * The first vehicle that would get to the line someone is about to walk (`from` → `to`) before
 * they're safely across, or null if the road is clear. A vehicle that has slowed right down or
 * stopped doesn't count: that's a driver letting them go. `safetyMarginSeconds` is the spare time
 * they want on top; someone who has waited long settles for less than the usual.
 */
export function vehicleComingAt(from: WorldPoint, to: WorldPoint, secondsToWalkAcross: number, vehicles: VehicleOnTheMove[], safetyMarginSeconds = crossingRules.safetyMarginSeconds): VehicleOnTheMove | null {
  let soonest: VehicleOnTheMove | null = null;
  let soonestSeconds = secondsToWalkAcross + safetyMarginSeconds;
  for (const vehicle of vehicles) {
    if (vehicle.metresPerSecond < crossingRules.ignoreVehiclesSlowerThanMetresPerSecond) continue;
    const aheadMetres = metresUntilLine(vehicle, from, to);
    if (aheadMetres === null) continue;
    const secondsAway = aheadMetres / vehicle.metresPerSecond;
    if (secondsAway < soonestSeconds) {
      soonest = vehicle;
      soonestSeconds = secondsAway;
    }
  }
  return soonest;
}

/** Whether any vehicle, moving or stopped for them, still has the line `from` → `to` in front of it. */
export function isVehicleFacingLine(from: WorldPoint, to: WorldPoint, vehicles: VehicleOnTheMove[]): boolean {
  return vehicles.some((vehicle) => metresUntilLine(vehicle, from, to) !== null);
}
