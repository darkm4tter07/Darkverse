// The line down the middle of the metro's viaduct, out of the tracks of OpenStreetMap: two tracks beside each other share
// one deck, a track alone has a narrow one of its own (generation-rules.json → outerArea.flyovers.metro).

import { generationRules } from '../src/config/worldConfig';
import { nearestPointOnSegment, withPointsEvery } from '../src/world/geometry';
import type { WorldPoint } from '../src/world/projection';
import type { OuterWay } from './download-outer-roads';
import { wayLine } from './outerRoadWidths';
import { RoadSegments } from './roadSegments';

const { tracksApartAtMostMetres } = generationRules.outerArea.flyovers.metro;
/** Closer than this it is the same track. */
const SAME_TRACK_METRES = 1;
/** The other track lies beside, not ahead: there the next piece of the same track begins. */
const AHEAD_AT_MOST_SHARE = 0.5;

export interface MiddlePoint extends WorldPoint {
  /** No other track beside it. */
  isAlone: boolean;
}

export function metroMiddleLines(tracks: OuterWay[]): Array<{ id: number; line: MiddlePoint[] }> {
  const segments = new RoadSegments();
  for (const track of tracks) segments.addRoad(track.id, wayLine(track), tracksApartAtMostMetres);
  return tracks.map((track) => {
    const points = withPointsEvery(wayLine(track), generationRules.flyovers.sampleEveryMetres);
    const line = points.map((point, index): MiddlePoint => {
      const [before, after] = [points[index - 1] ?? point, points[index + 1] ?? point];
      const metres = Math.hypot(after.x - before.x, after.z - before.z) || 1;
      const along = { x: (after.x - before.x) / metres, z: (after.z - before.z) / metres };
      let [middle, nearestMetres]: [MiddlePoint, number] = [{ ...point, isAlone: true }, tracksApartAtMostMetres];
      for (const { wayId, start, end } of segments.near(point)) {
        if (wayId === track.id) continue;
        const beside = nearestPointOnSegment(point.x, point.z, start, end);
        const [east, south] = [beside.x - point.x, beside.z - point.z];
        const apartMetres = Math.hypot(east, south);
        if (apartMetres < SAME_TRACK_METRES || apartMetres >= nearestMetres || Math.abs(east * along.x + south * along.z) > apartMetres * AHEAD_AT_MOST_SHARE) continue;
        [middle, nearestMetres] = [{ x: point.x + east / 2, z: point.z + south / 2, isAlone: false }, apartMetres];
      }
      return middle;
    });
    return { id: track.id, line };
  });
}
