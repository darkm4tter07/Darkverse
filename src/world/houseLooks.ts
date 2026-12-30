// What a house nobody has described looks like: how tall it is, its colours, what stands on its roof. The map builder
// uses it for the detailed map, the game itself for the simple houses round it. Chances: data/config/generation-rules.json → buildings.

import { generationRules } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { polygonArea, roundToDecimetre } from './geometry';
import type { WorldPoint } from './projection';
import type { SeededRandom } from './seededRandom';

/** The tallest a building standing on this much ground may be (generation-rules.json → buildings → mostFloorsByFootprint). */
export function mostFloorsOn(footprintSquareMetres: number): number {
  const limits = generationRules.buildings.mostFloorsByFootprint;
  // The list runs from small to big; the last entry that starts at or below this size is the one that holds.
  return limits.filter((limit) => limit.fromSquareMetres <= footprintSquareMetres).at(-1)!.mostFloors;
}

/** `wallColours`: with their chances; left out = those of the detailed map. */
export function pickLooks(random: SeededRandom, outline: WorldPoint[], wallColours = generationRules.buildings.wallColours) {
  const { floors, roofColours } = generationRules.buildings;
  const pick = <Value>(options: Array<{ value: Value; weight: number }>) =>
    random.pickWeighted(
      options.map((option) => option.value),
      options.map((option) => option.weight),
    );
  const wall = random.pickWeighted(wallColours, wallColours.map((option) => option.weight));
  return { floors: Math.min(pick(floors), mostFloorsOn(polygonArea(outline))), wallColour: wall.value, wallFinish: wall.finish, roofColour: pick(roofColours) };
}

export function pickRooftopAndBalconies(random: SeededRandom, outline: WorldPoint[], frontEdge: number | null, floors: number, balconyShare = generationRules.buildings.balconies.share) {
  const { stairRoom, balconies } = generationRules.buildings;
  const frontLength = frontEdge === null ? 0 : Math.hypot(outline[(frontEdge + 1) % outline.length].x - outline[frontEdge].x, outline[(frontEdge + 1) % outline.length].z - outline[frontEdge].z);
  const hasStairRoom = random.next() < stairRoom.share && polygonArea(outline) >= stairRoom.minRoofAreaSquareMetres;
  const hasBalconies = random.next() < balconyShare && floors >= 2 && frontLength >= balconies.minFrontageMetres;
  const hasLaundry = hasBalconies && random.next() < balconies.laundryShare;
  return { frontEdge, stairRoom: hasStairRoom, balconies: hasBalconies, laundry: hasLaundry };
}

export function pickWaterTank(random: SeededRandom, position: WorldPoint): Building['waterTank'] {
  const { shareOfRoofs, colours } = generationRules.buildings.waterTanks;
  if (random.next() > shareOfRoofs) return null;
  const colour = random.pickWeighted(
    colours.map((option) => option.value),
    colours.map((option) => option.weight),
  );
  return { x: roundToDecimetre(position.x), z: roundToDecimetre(position.z), colour };
}
