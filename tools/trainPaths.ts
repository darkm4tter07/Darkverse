// The ways trains go all over the outer city: the tracks of OpenStreetMap joined end to end, those of the metro laid on its
// deck as the game draws it. How fast trains go and how often is in data/config/landmarks.json → trains.

import { landmarks as rules, streetStyles } from '../src/config/worldConfig';
import { nearestPointOnSegment, withPointsEvery } from '../src/world/geometry';
import { toWorld, type WorldPoint } from '../src/world/projection';
import type { OuterWay } from './download-outer-roads';
import type { MetroStation } from './outerLandmarks';
import { RoadSegments } from './roadSegments';

const { joinWithinDegrees, shortestPathMetres, pointEveryMetres, stopWithinMetres } = rules.trains;

export interface TrainPath {
  kind: string;
  /** The way it is driven. */
  line: WorldPoint[];
  /** Top of the rails above the street where the player starts. */
  heightsMetres: number[];
  /** How far along it the middle of a train stands in a station. */
  stopsMetres: number[];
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
    .map((line) => ({ kind: 'rail', line, heightsMetres: line.map((point) => groundAt(point) + bed.heightMetres + rails.heightMetres), stopsMetres: [] }));
}

export function metroPaths(ways: OuterWay[], viaductLines: WorldPoint[][], deckLevelAt: (spot: WorldPoint) => number, stations: MetroStation[]): TrainPath[] {
  const { fromMiddleMetres, bedHeightMetres, railHeightMetres } = streetStyles.flyovers.tracks;
  const middles = new RoadSegments();
  viaductLines.forEach((line, number) => middles.addRoad(number, line, 0));
  const tracks = joined(ways.filter(({ tags, geometry }) => tags.railway === 'subway' && isYes(tags.bridge) && !tags.service && geometry.length > 1));
  return tracks.flatMap(({ line, names }) => {
    const path: TrainPath = { kind: `metro:${colourOfLine(names.find((name) => colourOfLine(name) && name.includes('Line')))}`, line: [], heightsMetres: [], stopsMetres: [] };
    const points = withPointsEvery(line, pointEveryMetres);
    points.forEach((point, index) => {
      const next = points[index + 1] ?? point;
      const before = points[index - 1] ?? point;
      const metres = Math.hypot(next.x - before.x, next.z - before.z) || 1;
      const left = { x: (next.z - before.z) / metres, z: -(next.x - before.x) / metres };
      const middle = middles.near(point).map(({ start, end }) => nearestPointOnSegment(point.x, point.z, start, end)).sort((one, other) => Math.hypot(one.x - point.x, one.z - point.z) - Math.hypot(other.x - point.x, other.z - point.z))[0];
      if (!middle || Math.hypot(middle.x - point.x, middle.z - point.z) > fromMiddleMetres * 3) return;
      const isOnTheRight = (point.x - middle.x) * left.x + (point.z - middle.z) * left.z < -0.3;
      const side = isOnTheRight ? -fromMiddleMetres : fromMiddleMetres;
      path.line.push({ x: middle.x + left.x * side, z: middle.z + left.z * side });
      path.heightsMetres.push(deckLevelAt(middle) + bedHeightMetres + railHeightMetres);
    });
    if (path.line.length < 2 || lengthOf(path.line) < shortestPathMetres / 2) return [];
    let alongMetres = 0;
    const near = stations.map(() => ({ metres: stopWithinMetres, alongMetres: 0 }));
    path.line.forEach((point, index) => {
      if (index > 0) alongMetres += Math.hypot(point.x - path.line[index - 1].x, point.z - path.line[index - 1].z);
      stations.forEach((station, number) => {
        const metres = Math.hypot(station.x - point.x, station.z - point.z);
        if (metres < near[number].metres) near[number] = { metres, alongMetres };
      });
    });
    path.stopsMetres = near.filter(({ metres }) => metres < stopWithinMetres).map((stop) => stop.alongMetres).sort((one, other) => one - other);
    return [path];
  });
}
