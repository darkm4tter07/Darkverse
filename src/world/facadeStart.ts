// Draws nothing, so the map builder and the collisions can use it as well as the drawing.

import { buildingStyles } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { hashText } from './seededRandom';

/** Where in the repeating pictures a building's walls start, so neighbours don't all look alike. The same every time for the same building. */
export function facadeStartOf(building: Building): { firstWindow: number; firstFloor: number; firstShop: number; firstGroundBay: number } {
  const number = hashText(building.id);
  const { patternBays, patternFloors } = buildingStyles.nightLights.windows;
  // A house front starts at a door or a gate, never at a window: a narrow one has room for nothing else.
  const waysIn = buildingStyles.homeGroundFloor.bays.flatMap((kind, bay) => (kind === 'window' ? [] : [bay]));
  return {
    firstWindow: number % patternBays,
    firstFloor: (number >>> 4) % patternFloors,
    firstShop: (number >>> 7) % buildingStyles.shopGroundFloor.shops.length,
    firstGroundBay: waysIn[(number >>> 11) % waysIn.length],
  };
}
