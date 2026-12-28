// Which part of town a spot is in (data/reality/places.json, written into the map by the builder).

import { placeNames } from '../config/worldConfig';
import type { Region, RoadPiece } from '../schema/mapOutputSchemas';
import { distanceToSegment, isInsidePolygon, metresToLine, pointsFromFlat } from './geometry';
import type { WorldPoint } from './projection';

export function regionAt(spot: WorldPoint, regions: Region[]): Region | null {
  return regions.find(({ outline }) => isInsidePolygon(spot.x, spot.z, pointsFromFlat(outline))) ?? null;
}

/** The region the player is in now, coming from `before`. Roads are often the border: the old one stays until they are well past it. */
export function regionFrom(before: Region | null, spot: WorldPoint, regions: Region[]): Region | null {
  const here = regionAt(spot, regions);
  if (!before || here === before) return here;
  const corners = pointsFromFlat(before.outline);
  const metresPastBorder = Math.min(...corners.map((corner, index) => distanceToSegment(spot.x, spot.z, corner, corners[(index + 1) % corners.length])));
  return metresPastBorder > placeNames.pastBorderMetres ? here : before;
}

/** The road that names a spot beyond the detailed map. The one from `before` stays as long as it is near: at every crossing the name would jump otherwise. */
export function roadNameNear(before: string | null, { x, z }: WorldPoint, roads: RoadPiece[]): string | null {
  const near = roads
    .flatMap(({ name, points, widthMetres }) => (name ? [{ name, metresAway: metresToLine({ x, z }, points) - widthMetres / 2 }] : []))
    .filter(({ metresAway }) => metresAway < placeNames.outside.roadWithinMetres)
    .sort((one, other) => one.metresAway - other.metresAway);
  return (near.find(({ name }) => name === before) ?? near[0])?.name ?? null;
}
