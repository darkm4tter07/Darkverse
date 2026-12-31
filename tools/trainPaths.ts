// The ways trains go all over the outer city: the tracks of OpenStreetMap joined end to end, those of the metro laid on its
// deck as the game draws it. How fast trains go and how often is in data/config/landmarks.json → trains.

import { landmarks as rules, streetStyles } from '../src/config/worldConfig';
import { nearestPointOnSegment, withPointsEvery } from '../src/world/geometry';
import { toWorld, type WorldPoint } from '../src/world/projection';
import type { OuterWay } from './download-outer-roads';
import type { MetroLine, MetroStation } from './outerLandmarks';
import { RoadSegments } from './roadSegments';

const { joinWithinDegrees, shortestPathMetres, pointEveryMetres, stopWithinMetres } = rules.trains;

export interface TrainPath {
  kind: string;
  /** The way it is driven. */
  line: WorldPoint[];
  /** Top of the rails above the street where the player starts. */
  heightsMetres: number[];
  /** How far along it the middle of a train stands in a station. */
  stops: Array<{ metres: number; name: string }>;
}

const isYes = (tag: string | undefined) => tag !== undefined && tag !== 'no';
const lineOf = ({ geometry }: OuterWay) => geometry.map(({ lat, lon }) => toWorld(lat, lon));
const lengthOf = (line: WorldPoint[]) => line.slice(1).reduce((sum, { x, z }, index) => sum + Math.hypot(x - line[index].x, z - line[index].z), 0);

/** `lineColours` → the first part of a kind's name that OpenStreetMap's name of the line has in it. */
export const colourOfLine = (name: string | undefined): string => Object.keys(rules.metroStations.lineColours).find((colour) => name?.includes(colour)) ?? Object.keys(rules.metroStations.lineColours)[0];

/** Joins ways that meet at an end and go straight on, the longest first. */
function joined(ways: OuterWay[]): Array<{ line: WorldPoint[]; names: string[] }> {
  const straightest = Math.cos((joinWithinDegrees * Math.PI) / 180);
  const unused = new Set([...ways].sort((one, other) => lengthOf(lineOf(other)) - lengthOf(lineOf(one))));
  const paths: Array<{ line: WorldPoint[]; names: string[] }> = [];
  const direction = (from: WorldPoint, to: WorldPoint) => {
    const metres = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    return { x: (to.x - from.x) / metres, z: (to.z - from.z) / metres };
  };
  for (const first of unused) {
    unused.delete(first);
    let [nodes, line] = [[...first.nodes], lineOf(first)];
    const names = [first.tags.name ?? ''];
    const goOn = (isForwards: boolean): boolean => {
      const [end, beforeEnd] = isForwards ? [line.at(-1)!, line.at(-2)!] : [line[0], line[1]];
      const node = isForwards ? nodes.at(-1) : nodes[0];
      const away = direction(beforeEnd, end);
      let best: { way: OuterWay; points: WorldPoint[]; nodes: number[]; straight: number } | null = null;
      for (const way of unused) {
        const isSameWay = way.nodes.at(isForwards ? 0 : -1) === node;
        if (!isSameWay && way.nodes.at(isForwards ? -1 : 0) !== node) continue;
        const [points, wayNodes] = [lineOf(way), [...way.nodes]];
        // Turned so that it begins at the joint, seen from the path's end.
        if (isSameWay !== isForwards) [points, wayNodes].forEach((list) => list.reverse());
        const next = direction(points[0], points[1]);
        const straight = next.x * away.x + next.z * away.z;
        if (straight > (best?.straight ?? straightest)) best = { way, points, nodes: wayNodes, straight };
      }
      if (!best) return false;
      unused.delete(best.way);
      names.push(best.way.tags.name ?? '');
      if (isForwards) [line, nodes] = [[...line, ...best.points.slice(1)], [...nodes, ...best.nodes.slice(1)]];
      else [line, nodes] = [[...best.points.slice(1).reverse(), ...line], [...best.nodes.slice(1).reverse(), ...nodes]];
      return true;
    };
    while (goOn(true));
    while (goOn(false));
    paths.push({ line, names });
  }
  return paths;
}

export function railPaths(ways: OuterWay[], isIn: (spot: WorldPoint) => boolean, groundAt: (spot: WorldPoint) => number): TrainPath[] {
  const { bed, rails } = rules.tracks;
  return joined(ways.filter(({ tags, geometry }) => tags.railway === 'rail' && !tags.service && !isYes(tags.tunnel) && geometry.length > 1))
    .map(({ line }) => withPointsEvery(line, pointEveryMetres).filter(isIn))
    .filter((line) => line.length > 1 && lengthOf(line) >= shortestPathMetres)
    .map((line) => ({ kind: 'rail', line, heightsMetres: line.map((point) => groundAt(point) + bed.heightMetres + rails.heightMetres), stops: stopsOn(line) }));
}

/** Beside the halls of the big stations. */
function stopsOn(line: WorldPoint[]): TrainPath['stops'] {
  return rules.railwayStations.placed
    .flatMap(({ name, lat, lon }): TrainPath['stops'] => {
      const hall = toWorld(lat, lon);
      let [nearestMetres, stopMetres, alongMetres] = [rules.trains.stopAtHallWithinMetres, -1, 0];
      line.slice(1).forEach((end, index) => {
        const spot = nearestPointOnSegment(hall.x, hall.z, line[index], end);
        const metres = Math.hypot(spot.x - hall.x, spot.z - hall.z);
        if (metres < nearestMetres) [nearestMetres, stopMetres] = [metres, alongMetres + Math.hypot(spot.x - line[index].x, spot.z - line[index].z)];
        alongMetres += Math.hypot(end.x - line[index].x, end.z - line[index].z);
      });
      return stopMetres < 0 ? [] : [{ metres: stopMetres, name }];
    })
    .sort((one, other) => one.metres - other.metres);
}

export function metroPaths(ways: OuterWay[], viaducts: MetroLine[], deckLevelAt: (spot: WorldPoint) => number, stations: MetroStation[]): TrainPath[] {
  const { fromMiddleMetres, bedHeightMetres, railHeightMetres } = streetStyles.flyovers.tracks;
  const middles = new RoadSegments();
  viaducts.forEach(({ line }, number) => middles.addRoad(number, line, 0));
  /** Where a track lies on the viaduct under it, for each of its points that has one. */
  const onViaduct = (points: WorldPoint[]) =>
    points.flatMap((point, index) => {
      const next = points[index + 1] ?? point;
      const before = points[index - 1] ?? point;
      const metres = Math.hypot(next.x - before.x, next.z - before.z) || 1;
      const left = { x: (next.z - before.z) / metres, z: -(next.x - before.x) / metres };
      const middle = middles
        .near(point)
        .map(({ wayId, start, end }) => ({ ...nearestPointOnSegment(point.x, point.z, start, end), isSingleTrack: viaducts[wayId].isSingleTrack }))
        .sort((one, other) => Math.hypot(one.x - point.x, one.z - point.z) - Math.hypot(other.x - point.x, other.z - point.z))[0];
      if (!middle || Math.hypot(middle.x - point.x, middle.z - point.z) > fromMiddleMetres * 3) return [];
      const leftMetres = (point.x - middle.x) * left.x + (point.z - middle.z) * left.z;
      return [{ middle, left, leftOrRight: middle.isSingleTrack ? 0 : leftMetres < -0.3 ? -1 : 1 }];
    });
  const tracks = joined(ways.filter(({ tags, geometry }) => tags.railway === 'subway' && isYes(tags.bridge) && !tags.service && geometry.length > 1));
  return tracks.flatMap(({ line, names }) => {
    const path: TrainPath = { kind: `metro:${colourOfLine(names.find((name) => colourOfLine(name) && name.includes('Line')))}`, line: [], heightsMetres: [], stops: [] };
    let places = onViaduct(withPointsEvery(line, pointEveryMetres));
    // Trains keep to the left. Some tracks are drawn against that, and nobody could ever ride back.
    if (places.reduce((sum, { leftOrRight }) => sum + leftOrRight, 0) < 0) places = onViaduct(withPointsEvery(line, pointEveryMetres).reverse());
    for (const { middle, left, leftOrRight } of places) {
      path.line.push({ x: middle.x + left.x * leftOrRight * fromMiddleMetres, z: middle.z + left.z * leftOrRight * fromMiddleMetres });
      path.heightsMetres.push(deckLevelAt(middle) + bedHeightMetres + railHeightMetres);
    }
    if (path.line.length < 2 || lengthOf(path.line) < shortestPathMetres / 2) return [];
    let alongMetres = 0;
    // A line that turns round at its end passes a station twice, and stops there both times.
    const passes: Array<{ station: MetroStation; lastPoint: number; metres: number; alongMetres: number }> = [];
    path.line.forEach((point, index) => {
      const before = path.line[index - 1] ?? point;
      for (const station of stations) {
        const beside = nearestPointOnSegment(station.x, station.z, before, point);
        const metres = Math.hypot(station.x - beside.x, station.z - beside.z);
        if (metres >= stopWithinMetres) continue;
        let pass = passes.find((other) => other.station === station && other.lastPoint === index - 1);
        if (!pass) passes.push((pass = { station, lastPoint: index, metres: Infinity, alongMetres: 0 }));
        pass.lastPoint = index;
        if (metres < pass.metres) Object.assign(pass, { metres, alongMetres: alongMetres + Math.hypot(beside.x - before.x, beside.z - before.z) });
      }
      alongMetres += Math.hypot(point.x - before.x, point.z - before.z);
    });
    path.stops = passes.map((pass) => ({ metres: pass.alongMetres, name: pass.station.name })).sort((one, other) => one.metres - other.metres);
    makeRoomAtTheEnds(path);
    return [path];
  });
}

/** Where the track ends in the middle of a platform it goes on straight, so that a whole train can stand there. */
function makeRoomAtTheEnds({ line, heightsMetres, stops }: TrainPath): void {
  const { carEveryMetres, trains } = rules.trains.kinds.metro;
  const neededMetres = (Math.max(...trains.map(({ cars }) => cars)) * carEveryMetres) / 2 + rules.trains.endsBeyondTrainMetres;
  if (stops.length === 0) return;
  const beyond = (end: WorldPoint, beforeEnd: WorldPoint, metres: number) => {
    const share = metres / (Math.hypot(end.x - beforeEnd.x, end.z - beforeEnd.z) || 1);
    return { x: end.x + (end.x - beforeEnd.x) * share, z: end.z + (end.z - beforeEnd.z) * share };
  };
  const missingAfter = neededMetres - (lengthOf(line) - stops.at(-1)!.metres);
  if (missingAfter > 0) {
    line.push(beyond(line.at(-1)!, line.at(-2)!, missingAfter));
    heightsMetres.push(heightsMetres.at(-1)!);
  }
  const missingBefore = neededMetres - stops[0].metres;
  if (missingBefore > 0) {
    line.unshift(beyond(line[0], line[1], missingBefore));
    heightsMetres.unshift(heightsMetres[0]);
    for (const stop of stops) stop.metres += missingBefore;
  }
}
