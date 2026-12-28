// How hard a vehicle's engine pulls at any speed, and from that how each model gathers speed.

import { driving, drivingProfileOf } from '../config/worldConfig';

const { fullPullUpToShare, leastPullShare } = driving.enginePull;

/**
 * The share of its full pull an engine has left at this share of its top speed. Pulling away, the tyres get all there is.
 * From then on the engine gives all its power, and power is pull × speed: twice as fast, half the pull. The air takes a
 * part that grows with the square of the speed, until at top speed nothing is left over.
 */
export function pullShareAt(shareOfTopSpeed: number): number {
  if (shareOfTopSpeed <= fullPullUpToShare) return 1;
  const leftOver = (share: number) => 1 / share - share ** 2;
  return Math.max(leastPullShare, leftOver(shareOfTopSpeed) / leftOver(fullPullUpToShare));
}

const METRES_PER_SECOND_PER_KMH = 1 / 3.6;

/** How hard it has to pull away to reach a speed in the time a real one takes. */
function accelerationToReach(speedShare: number, topSpeedMetresPerSecond: number, seconds: number): number {
  const STEPS = 200;
  let sum = 0;
  for (let step = 0; step < STEPS; step++) sum += 1 / pullShareAt(((step + 0.5) / STEPS) * speedShare);
  return (sum * speedShare * topSpeedMetresPerSecond) / STEPS / seconds;
}

/** The driving profile of the vehicle's kind, with the top speed and the pull of this very model where they are known. */
export function profileOfModel(vehicleType: string): ReturnType<typeof drivingProfileOf> {
  const profile = drivingProfileOf(vehicleType);
  const pace = driving.realPace.models[vehicleType];
  if (!pace) return profile;
  const topSpeedMetresPerSecond = pace.topSpeedKmh * METRES_PER_SECOND_PER_KMH;
  const accelerationMetresPerSecondSquared = accelerationToReach(pace.reachesKmh / pace.topSpeedKmh, topSpeedMetresPerSecond, pace.inSeconds);
  return { ...profile, handling: { ...profile.handling, topSpeedMetresPerSecond, accelerationMetresPerSecondSquared } };
}
