// The map builder cuts a road where its width changes. These two give the pieces their ids, and find the road back.

/**
 * The id the map builder gives a later stretch of an OSM road it has cut where the width changes.
 * The first stretch keeps the OSM id. Negative, so it can never be mistaken for a real OSM way.
 */
export function stretchWayId(osmWayId: number, stretchNumber: number): number {
  return stretchNumber === 0 ? osmWayId : -(osmWayId * 100 + stretchNumber);
}

/** The OSM road a stretch was cut from (the undo of stretchWayId); a real OSM id comes back as it is. */
export function osmWayIdOfStretch(wayId: number): number {
  return wayId < 0 ? Math.floor(-wayId / 100) : wayId;
}
