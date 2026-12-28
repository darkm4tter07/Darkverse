// Reads what OpenStreetMap says of a road besides its line: its speed limit and its lanes.

import { generationRules } from '../src/config/worldConfig';

type Tags = Record<string, string>;

/** How many lanes, both ways together, or undefined where nobody counted them. */
export const knownLanes = (tags: Tags): number | undefined => Number.parseInt(tags.lanes ?? '', 10) || undefined;

/** The speed limit; where the data has none, what is usual for its kind of road. */
export function speedKmhOf(tags: Tags): number {
  const limit = Number.parseInt(tags.maxspeed ?? '', 10);
  if (limit > 0) return limit;
  return (generationRules.roadTypes[tags.highway] ?? generationRules.roadTypes.residential).speedKmh;
}
