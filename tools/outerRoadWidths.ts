// How wide the roads of OpenStreetMap are in the outer city: from their lanes, and from how much room there is beside them.
// Worked out for the whole city at once, or a road would change its width at the border of a district.

import { generationRules } from '../src/config/worldConfig';
import { distanceToSegment } from '../src/world/geometry';
import { toWorld, type WorldPoint } from '../src/world/projection';
import type { OuterWay } from './download-outer-roads';
import { RoadSegments } from './roadSegments';
import { walkAlong } from './walkAlong';

const { lanes: laneRules, otherRoadTypes, roadTypesLeftOut } = generationRules.outerArea;

export const typeOfRoad = (roadClass: string) => {
  const type = generationRules.roadTypes[roadClass] ?? generationRules.roadTypes[otherRoadTypes[roadClass]];
  if (!type) throw new Error(`generation-rules.json says nothing about roads of the kind "${roadClass}" (roadTypes or outerArea → otherRoadTypes)`);
  return type;
};
export const isForFeet = (roadClass: string) => typeOfRoad(roadClass).kind === 'footpath';
/** Kinds of road that are taken whole from OpenStreetMap: it knows their lanes. The small ones come from Overture, but for their bridges. */
export const isBigger = (roadClass: string) => laneRules.whenUnknown[roadClass] !== undefined;
export const isYes = (tag: string | undefined) => tag !== undefined && tag !== 'no';
export const wayLine = ({ geometry }: OuterWay): WorldPoint[] => geometry.map(({ lat, lon }) => toWorld(lat, lon));
export const isRealRoad = (roadClass: string | undefined): roadClass is string => roadClass !== undefined && !roadTypesLeftOut.includes(roadClass);
/** The roads among the ways. A footbridge or a subway for people would only be a path lying across the road here. */
export const roadsAmong = (ways: OuterWay[]) => ways.filter(({ tags, geometry }) => isRealRoad(tags.highway) && geometry.length > 1 && !(isForFeet(tags.highway) && (isYes(tags.bridge) || isYes(tags.tunnel))));
export const isOneWay = ({ oneway, highway, junction }: Record<string, string>) => (oneway ? oneway !== 'no' : highway.startsWith('motorway') || junction === 'roundabout');
const widthsOfLanes = ({ tags }: OuterWay) => {
  if (!isBigger(tags.highway)) return { widthMetres: typeOfRoad(tags.highway).widthMetres, narrowestMetres: typeOfRoad(tags.highway).widthMetres };
  const lanes = Number.parseInt(tags.lanes ?? '', 10) || laneRules.whenUnknown[tags.highway] * (isOneWay(tags) ? 1 : 2);
  return { widthMetres: lanes * laneRules.laneMetres + laneRules.edgesMetres, narrowestMetres: lanes * laneRules.narrowestLaneMetres };
};

/** Two carriageways, or a road and the ramp beside it, are drawn apart in the data by less than their width now and then. Each gives way then. */
function widthsBesideEachOther(ways: OuterWay[]): Map<number, number> {
  const LOOK_EVERY_METRES = 15;
  const WIDEST_METRES = 24;
  const PARALLEL_FROM = Math.cos((12 * Math.PI) / 180);
  /** A road that only touches another at its end is not beside it. */
  const BESIDE_FROM_METRES = 3;
  const own = new Map(ways.map((way) => [way.id, widthsOfLanes(way)]));
  const segments = new RoadSegments();
  for (const way of ways) segments.addRoad(way.id, wayLine(way), WIDEST_METRES);
  return new Map(
    ways.map((way) => {
      const { widthMetres, narrowestMetres } = own.get(way.id)!;
      const roomAlong: number[] = [];
      walkAlong(wayLine(way), LOOK_EVERY_METRES / 2, () => LOOK_EVERY_METRES, (point, direction) => {
        let roomMetres = widthMetres;
        for (const { wayId, start, end } of segments.near(point)) {
          const length = Math.hypot(end.x - start.x, end.z - start.z);
          if (wayId === way.id || length === 0 || Math.abs(((end.x - start.x) * direction.x + (end.z - start.z) * direction.z) / length) < PARALLEL_FROM) continue;
          const apartMetres = distanceToSegment(point.x, point.z, start, end);
          const other = own.get(wayId)!.widthMetres;
          if (apartMetres > BESIDE_FROM_METRES) roomMetres = Math.min(roomMetres, ((apartMetres - laneRules.medianMetres) * 2 * widthMetres) / (widthMetres + other));
        }
        roomAlong.push(roomMetres);
      });
      // Where they part they are close together for a while; the middle one of all looks is how it is along most of the road.
      const usualRoom = roomAlong.sort((one, other) => one - other)[Math.floor(roomAlong.length / 2)] ?? widthMetres;
      return [way.id, Math.max(narrowestMetres, Math.min(widthMetres, usualRoom))];
    }),
  );
}
/** The data cuts one road into many ways. Those that carry straight on with the same lanes get one width, or the edge of the road would jump at every joint. */
function sameWidthAlongARoad(ways: OuterWay[], widths: Map<number, number>): Map<number, number> {
  const CARRIES_ON_WITHIN = Math.cos((30 * Math.PI) / 180);
  const headOf = new Map(ways.map(({ id }) => [id, id]));
  const headFor = (id: number): number => (headOf.get(id) === id ? id : headFor(headOf.get(id)!));
  const endsAt = new Map<number, Array<{ way: OuterWay; away: WorldPoint }>>();
  for (const way of ways) {
    const line = wayLine(way);
    for (const [node, end, inner] of [[way.nodes[0], line[0], line[1]], [way.nodes.at(-1)!, line.at(-1)!, line.at(-2)!]] as const) {
      const length = Math.hypot(inner.x - end.x, inner.z - end.z) || 1;
      endsAt.set(node, [...(endsAt.get(node) ?? []), { way, away: { x: (inner.x - end.x) / length, z: (inner.z - end.z) / length } }]);
    }
  }
  for (const ends of endsAt.values()) {
    for (const [index, one] of ends.entries()) {
      for (const other of ends.slice(index + 1)) {
        const goesStraightOn = -(one.away.x * other.away.x + one.away.z * other.away.z) > CARRIES_ON_WITHIN;
        if (goesStraightOn && widthsOfLanes(one.way).widthMetres === widthsOfLanes(other.way).widthMetres) headOf.set(headFor(one.way.id), headFor(other.way.id));
      }
    }
  }
  const sums = new Map<number, { metres: number; squareMetres: number }>();
  for (const way of ways) {
    const line = wayLine(way);
    const metres = line.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - line[index].x, point.z - line[index].z), 0);
    const sum = sums.get(headFor(way.id)) ?? { metres: 0, squareMetres: 0 };
    sums.set(headFor(way.id), { metres: sum.metres + metres, squareMetres: sum.squareMetres + metres * widths.get(way.id)! });
  }
  return new Map(ways.map(({ id }) => [id, sums.get(headFor(id))!.squareMetres / sums.get(headFor(id))!.metres]));
}

export const widthsOfRoads = (roads: OuterWay[]): Map<number, number> => sameWidthAlongARoad(roads, widthsBesideEachOther(roads));
