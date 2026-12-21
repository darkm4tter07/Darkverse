// How a slope changes the pace of anyone on foot: the player walking or running, and the
// player pushing a handcart. The numbers are in data/config/character.json → movement → slopes.

import { character } from '../config/worldConfig';

/**
 * The pace on a slope as a share of the pace on flat ground (Tobler's hiking function): slower
 * uphill, a little quicker on a gentle downhill, slower again down a steep one. `slope` is rise
 * over distance in the direction walked, uphill positive.
 */
export function paceShareOnSlope(slope: number): number {
  const { steepnessCost, easiestSlope, slowestShare } = character.movement.slopes;
  const paceOn = (anySlope: number) => Math.exp(-steepnessCost * Math.abs(anySlope - easiestSlope));
  return Math.max(slowestShare, paceOn(slope) / paceOn(0));
}
