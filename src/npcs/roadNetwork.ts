// The road network as people and traffic use it: the points along the roads, and for each
// point which points it leads to and how wide the road between them is. Read from
// public/chunks/walking-network.json, which the map builder writes.

import { traffic } from '../config/worldConfig';
import type { RoadKind } from '../schema/common';
import type { SignalJunction, WalkingNetwork } from '../schema/mapOutputSchemas';
import { laneMiddles } from '../world/lanes';
import type { WorldPoint } from '../world/projection';

const KMH_PER_METRE_PER_SECOND = 3.6;

export interface RoadLink {
  /** The point this stretch of road leads to. */
  point: number;
  /** Half the road's width on this stretch. */
  halfWidth: number;
  /** How far the nearest building wall really is from the middle of the road here; never more than halfWidth. */
  clearHalfWidth: number;
  /** main, local, gali or footpath. */
  kind: RoadKind;
  /** It runs over a flyover, not on the ground. */
  isFlyover: boolean;
  /** Driven only this way: there is no link back. */
  isOneWay: boolean;
  /** How fast traffic drives here when the road is free. */
  metresPerSecond: number;
  /** How far left of the middle each painted lane that goes this way runs, the leftmost first; empty = no lines. */
  laneMiddles: number[];
  /** Not a real road: where traffic turns round at the edge of the map. */
  isTurnRound?: boolean;
}

/** Whether a vehicle that needs this much room to either side can use a road. Where nobody comes the other way it needs less. */
export const fitsOn = (link: RoadLink, neededHalfWidthMetres: number) => link.clearHalfWidth >= neededHalfWidthMetres * (link.isOneWay ? traffic.oneWay.neededWidthShare : 1);

/** traffic.json → oneWay. */
interface OneWayRules {
  turnRoundWithinMetres: number;
  wideEnoughHalfWidthMetres: number;
}

export interface RoadNetwork {
  points: WorldPoint[];
  /** For each point, the stretches of road leaving it. */
  neighbours: RoadLink[][];
  signals: SignalJunction[];
  /** How high the road stands at the points on flyovers, for a network in which two of them may cross. */
  deckLevels?: Map<number, number>;
}

/**
 * The map's road network, keeping only the stretches of the given kinds (people and traffic use different ones).
 * `keepsToOneWay`: for traffic. People walk along a one-way road whichever way they like.
 */
export function readRoadNetwork(network: WalkingNetwork & Pick<RoadNetwork, 'deckLevels'>, roadKinds: readonly RoadKind[], keepsToOneWay?: OneWayRules): RoadNetwork {
  const points: WorldPoint[] = [];
  for (let index = 0; index < network.points.length; index += 2) points.push({ x: network.points[index], z: network.points[index + 1] });
  const neighbours: RoadLink[][] = points.map(() => []);
  const flyoverLinks = new Set(network.flyoverLinks);
  const oneWayLinks = new Set(network.oneWayLinks);
  for (let link = 0; link < network.links.length / 2; link++) {
    const [from, to] = [network.links[link * 2], network.links[link * 2 + 1]];
    const halfWidth = network.linkHalfWidths[link];
    const clearHalfWidth = network.linkClearHalfWidths[link];
    const kind = network.linkKinds[link];
    if (!roadKinds.includes(kind)) continue;
    const isFlyover = flyoverLinks.has(link);
    const isOneWay = keepsToOneWay !== undefined && oneWayLinks.has(link);
    const lanes = network.linkLanes[link];
    const looks = { halfWidth, clearHalfWidth, kind, isFlyover, isOneWay, metresPerSecond: network.linkSpeedsKmh[link] / KMH_PER_METRE_PER_SECOND, laneMiddles: lanes > 0 ? laneMiddles(halfWidth * 2, lanes, oneWayLinks.has(link)) : [] };
    neighbours[from].push({ point: to, ...looks });
    if (!isOneWay) neighbours[to].push({ point: from, ...looks });
  }
  if (keepsToOneWay) joinRoadEnds({ points, neighbours }, keepsToOneWay);
  return { points, neighbours, signals: network.signals, ...(network.deckLevels ? { deckLevels: network.deckLevels } : {}) };
}

/**
 * A one-way road ends at the edge of the map, and the one coming the other way passes beside it. Both really go on; here
 * the end of the one is joined to the nearest spot of the other, so traffic turns round there instead of driving back the wrong way.
 * A road that goes on only as a gali too narrow for what arrives has ended too.
 */
function joinRoadEnds({ points, neighbours }: Pick<RoadNetwork, 'points' | 'neighbours'>, { turnRoundWithinMetres, wideEnoughHalfWidthMetres }: OneWayRules): void {
  const directionOf = (from: number, to: number): WorldPoint => {
    const metres = Math.hypot(points[to].x - points[from].x, points[to].z - points[from].z) || 1;
    return { x: (points[to].x - points[from].x) / metres, z: (points[to].z - points[from].z) / metres };
  };
  const joins: Array<{ end: number; link: RoadLink }> = [];
  neighbours.forEach((links, before) => {
    for (const arriving of links) {
      if (!arriving.isOneWay) continue;
      const end = arriving.point;
      const neededHalfWidth = Math.min(arriving.clearHalfWidth, wideEnoughHalfWidthMetres);
      if (neighbours[end].some((link) => link.clearHalfWidth >= neededHalfWidth)) continue;
      const arrivingWay = directionOf(before, end);
      let nearest: number | undefined;
      let nearestMetres = turnRoundWithinMetres;
      points.forEach((point, start) => {
        const metres = Math.hypot(point.x - points[end].x, point.z - points[end].z);
        if (start === end || start === before || metres > nearestMetres) return;
        const goesBack = neighbours[start].some((link) => {
          const way = directionOf(start, link.point);
          // On the same level: from the ground nobody turns up onto the middle of a flyover.
          return link.isOneWay && link.isFlyover === arriving.isFlyover && link.clearHalfWidth >= neededHalfWidth && way.x * arrivingWay.x + way.z * arrivingWay.z < 0;
        });
        if (goesBack) [nearest, nearestMetres] = [start, metres];
      });
      if (nearest !== undefined) joins.push({ end, link: { ...arriving, point: nearest, isTurnRound: true } });
    }
  });
  for (const { end, link } of joins) if (!neighbours[end].some((known) => known.point === link.point)) neighbours[end].push(link);
}
