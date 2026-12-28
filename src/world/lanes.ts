// Where the painted lanes of a road lie: the painter of the white lines, the map builders and the drivers all ask here,
// so that vehicles keep between the lines one sees.

import { generationRules, streetStyles } from '../config/worldConfig';
import type { RoadKind } from '../schema/common';

const { paintedLanes: rules } = generationRules;
const { edgeInsetMetres } = streetStyles.roadSurface.laneLines;

/** From the middle of a road to the white line along its edge. */
export const edgeLineMetres = (widthMetres: number) => widthMetres / 2 - edgeInsetMetres;

/** How far to the left of the middle each lane that goes one's own way runs, the leftmost first. On a two-way road that is the left half of them. */
export function laneMiddles(widthMetres: number, lanes: number, isOneWay: boolean): number[] {
  const edgeMetres = edgeLineMetres(widthMetres);
  const laneMetres = (edgeMetres * 2) / lanes;
  const lanesMyWay = isOneWay ? lanes : Math.max(1, Math.floor(lanes / 2));
  return Array.from({ length: lanesMyWay }, (_, lane) => edgeMetres - (lane + 0.5) * laneMetres);
}

/** How many lanes to paint on a road, 0 for none. `known`: as many as the map data says it has. */
export function lanesFor(kind: RoadKind, widthMetres: number, isOneWay: boolean, known?: number): number {
  if (!rules.onRoadKinds.includes(kind)) return 0;
  const mostThatFit = Math.floor((widthMetres - rules.edgesMetres) / rules.narrowestLaneMetres);
  const usual = Math.round((widthMetres - rules.edgesMetres) / rules.laneMetres);
  // A two-way road has as many one way as the other.
  const lanes = isOneWay ? Math.max(1, Math.min(known ?? usual, mostThatFit)) : Math.floor(Math.min(known ?? usual, mostThatFit) / 2) * 2;
  return Math.max(0, lanes);
}
