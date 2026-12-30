// Puts together the roads traffic drives on in a district: those of the detailed map (walking-network.json) if it lies there, and out
// of it the bigger roads of OpenStreetMap, joined where the detailed ones end. Used by build-outer-district.ts.

import { generationRules } from '../src/config/worldConfig';
import type { RoadPiece, WalkingNetwork } from '../src/schema/mapOutputSchemas';
import type { OuterTraffic } from '../src/schema/outerSchemas';
import { distanceToSegment, pointsFromFlat, roundToDecimetre } from '../src/world/geometry';
import { toDecimetres } from '../src/world/outerPlaces';
import type { WorldPoint } from '../src/world/projection';
import { findRoadControls, type MarkedPoints } from './roadControls';

const { trafficNetwork: rules } = generationRules.outerArea;

export interface DrivenRoad {
  /** In the way it is driven, if it is one-way. A point at least wherever the data has one. */
  line: WorldPoint[];
  /** How high it stands above the ground at each point. */
  heights: number[];
  kind: RoadPiece['kind'];
  widthMetres: number;
  lanes: number;
  speedKmh: number;
  isOneWay: boolean;
  /** Whether the stretch round this spot belongs to the outer map; the rest the detailed map has. */
  isOuterStretch(spot: WorldPoint): boolean;
}

export interface MarkedSpot extends WorldPoint {
  kind: 'signal' | 'crossing';
  onlyWay?: 'forward' | 'backward';
}

interface Sources {
  detailed: WalkingNetwork;
  roads: DrivenRoad[];
  marks: MarkedSpot[];
  isRaised(heightMetres: number): boolean;
  /** How high the road of the detailed map stands above the ground there, for its flyovers. */
  heightOnDetailedFlyover(spot: WorldPoint): number;
  dryLandAt(spot: WorldPoint): number;
  isInDetailedMap(spot: WorldPoint): boolean;
  /** Whether the road goes on in the next district there. */
  isOnDistrictBorder(spot: WorldPoint): boolean;
}

const spotKey = ({ x, z }: WorldPoint) => `${toDecimetres(x)},${toDecimetres(z)}`;
const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(one.x - other.x, one.z - other.z);

export function buildOuterTraffic({ detailed, roads, marks, isRaised, heightOnDetailedFlyover, dryLandAt, isInDetailedMap, isOnDistrictBorder }: Sources): { network: WalkingNetwork; deckLevels: Map<number, number>; meetsOthersAt: number[]; looseEnds: number } {
  const network: Omit<WalkingNetwork, 'signals' | 'zebras'> = structuredClone({ ...detailed, signals: undefined, zebras: undefined });
  const deckLevels = new Map<number, number>();
  const detailedPoints = pointsFromFlat(detailed.points);
  const detailedOnFlyover = new Set(detailed.flyoverLinks);
  /** The points of the detailed map a road from outside may go on from. */
  const joinable = new Map<number, { isFlyover: boolean }>();
  detailed.linkKinds.forEach((kind, link) => {
    const isFlyover = detailedOnFlyover.has(link);
    for (const point of [detailed.links[link * 2], detailed.links[link * 2 + 1]]) {
      if (isFlyover) deckLevels.set(point, dryLandAt(detailedPoints[point]) + heightOnDetailedFlyover(detailedPoints[point]));
      if (rules.joinsRoadKinds.includes(kind)) joinable.set(point, { isFlyover });
    }
  });
  function detailedPointNear(spot: WorldPoint, isFlyover: boolean): number | null {
    let [nearest, nearestMetres]: [number | null, number] = [null, rules.joinWithinMetres];
    for (const [point, looks] of joinable) {
      const metres = metresBetween(detailedPoints[point], spot);
      if (looks.isFlyover === isFlyover && metres < nearestMetres) [nearest, nearestMetres] = [point, metres];
    }
    return nearest;
  }

  // Where roads meet, and where something stands on them, they need a point.
  const roadsAt = new Map<string, number>();
  for (const { line } of roads) for (const key of new Set(line.map(spotKey))) roadsAt.set(key, (roadsAt.get(key) ?? 0) + 1);
  const markedAt = new Map(marks.map((mark) => [spotKey(mark), mark]));
  const pointAt = new Map<string, number>();
  const newPoint = (spot: WorldPoint): number => {
    const key = spotKey(spot);
    let point = pointAt.get(key);
    if (point === undefined) {
      pointAt.set(key, (point = network.points.length / 2));
      network.points.push(roundToDecimetre(spot.x), roundToDecimetre(spot.z));
    }
    return point;
  };

  let looseEnds = 0;
  const middleOf = (one: WorldPoint, other: WorldPoint) => ({ x: (one.x + other.x) / 2, z: (one.z + other.z) / 2 });
  for (const road of roads) {
    const { line, heights, isOuterStretch } = road;
    const isUp = (index: number) => isRaised(Math.max(heights[index], heights[index + 1]));
    let run: number[] = [];
    const finishRun = () => {
      const [first, last] = [run[0], run.at(-1)!];
      const numbers = new Map<number, number>();
      for (const [end, stretch] of [[first, first], [last, last - 1]]) {
        // The end of the road itself is a real end, or a junction with another road out here.
        if ((end === 0 || end === line.length - 1 || isOnDistrictBorder(line[end])) && !isInDetailedMap(line[end])) continue;
        const joined = detailedPointNear(line[end], isUp(stretch)) ?? detailedPointNear(line[end], !isUp(stretch));
        if (joined === null) looseEnds += Number(isInDetailedMap(line[end]));
        else numbers.set(end, joined);
      }
      let before = first;
      for (const index of run.slice(1)) {
        const key = spotKey(line[index]);
        const isNeeded = index === last || (roadsAt.get(key) ?? 0) > 1 || markedAt.has(key) || isUp(index - 1) || isUp(index) || metresBetween(line[index], line[before]) > rules.longestLinkMetres;
        // Where it only bends a little, one straight stretch does.
        if (!isNeeded && run.filter((each) => each > before && each <= index).every((each) => distanceToSegment(line[each].x, line[each].z, line[before], line[index + 1]) < rules.bendMetres)) continue;
        const start = before;
        const [from, to] = [start, index].map((end) => numbers.get(end) ?? newPoint(line[end]));
        before = index;
        if (from === to) continue;
        const link = network.linkKinds.length;
        network.links.push(from, to);
        network.linkKinds.push(road.kind);
        network.linkHalfWidths.push(road.widthMetres / 2);
        network.linkClearHalfWidths.push(road.widthMetres / 2);
        network.linkSpeedsKmh.push(road.speedKmh);
        network.linkLanes.push(road.lanes);
        if (road.isOneWay) network.oneWayLinks.push(link);
        if (!isUp(index - 1)) continue;
        network.flyoverLinks.push(link);
        for (const [end, point] of [[start, from], [index, to]]) if (!deckLevels.has(point)) deckLevels.set(point, dryLandAt(line[end]) + heights[end]);
      }
    };
    for (let index = 0; index + 1 < line.length; index++) {
      if (!isOuterStretch(middleOf(line[index], line[index + 1]))) {
        if (run.length > 1) finishRun();
        run = [];
        continue;
      }
      if (run.length === 0) run.push(index);
      run.push(index + 1);
    }
    if (run.length > 1) finishRun();
  }

  const markedPoints: MarkedPoints = { signals: new Map(), crossings: [] };
  for (const [key, { kind, onlyWay }] of markedAt) {
    const point = pointAt.get(key);
    if (point === undefined) continue;
    if (kind === 'signal') markedPoints.signals.set(point, onlyWay);
    else markedPoints.crossings.push(point);
  }
  const controls = findRoadControls(network, markedPoints);
  return { network: { ...network, signals: [...detailed.signals, ...controls.signals], zebras: [...detailed.zebras, ...controls.zebras] }, deckLevels, meetsOthersAt: [...pointAt.values()].filter((point) => isOnDistrictBorder({ x: network.points[point * 2], z: network.points[point * 2 + 1] })), looseEnds };
}

/** The same, small: see outerTrafficSchema. */
export function packTraffic(network: WalkingNetwork, deckLevels: Map<number, number>, meetsOthersAt: number[]): OuterTraffic {
  const oneWay = new Set(network.oneWayLinks);
  const onFlyover = new Set(network.flyoverLinks);
  const drivable = generationRules.drivableRoadKinds;
  const roads: OuterTraffic['roads'] = [];
  let looksBefore = '';
  network.linkKinds.forEach((kind, link) => {
    if (!drivable.includes(kind)) return;
    const [from, to] = [network.links[link * 2], network.links[link * 2 + 1]];
    const [halfWidth, clearHalfWidth] = [network.linkHalfWidths[link], network.linkClearHalfWidths[link]].map((metres) => Math.round(metres * 100));
    const looks = {
      kind,
      halfWidth,
      ...(clearHalfWidth === halfWidth ? {} : { clearHalfWidth }),
      speedKmh: network.linkSpeedsKmh[link],
      ...(network.linkLanes[link] > 0 ? { lanes: network.linkLanes[link] } : {}),
      ...(oneWay.has(link) ? { isOneWay: true as const } : {}),
      ...(onFlyover.has(link) ? { isFlyover: true as const } : {}),
    };
    if (JSON.stringify(looks) === looksBefore && roads.at(-1)!.points.at(-1) === from) roads.at(-1)!.points.push(to);
    else roads.push({ ...looks, points: [from, to] });
    looksBefore = JSON.stringify(looks);
  });
  const places = network.points.map(toDecimetres);
  return {
    points: places.map((place, index) => place - (places[index - 2] ?? 0)),
    roads,
    deckLevels: [...deckLevels].flatMap(([point, metres]) => [point, toDecimetres(metres)]),
    signals: network.signals,
    zebras: network.zebras,
    meetsOthersAt,
  };
}
