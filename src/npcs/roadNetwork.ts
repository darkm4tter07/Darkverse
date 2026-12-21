// The road network as people and traffic use it: the points along the roads, and for each
// point which points it leads to and how wide the road between them is. Read from
// public/chunks/walking-network.json, which the map builder writes.

import type { RoadKind } from '../schema/common';
import type { WalkingNetwork } from '../schema/mapOutputSchemas';
import type { WorldPoint } from '../world/projection';

export interface RoadLink {
  /** The point this stretch of road leads to. */
  point: number;
  /** Half the road's width on this stretch. */
  halfWidth: number;
  /** How far the nearest building wall really is from the middle of the road here; never more than halfWidth. */
  clearHalfWidth: number;
  /** main, local, gali or footpath. */
  kind: RoadKind;
}

export interface RoadNetwork {
  points: WorldPoint[];
  /** For each point, the stretches of road leaving it. */
  neighbours: RoadLink[][];
}

/** The map's road network, keeping only the stretches of the given kinds (people and traffic use different ones). */
export function readRoadNetwork(network: WalkingNetwork, roadKinds: readonly RoadKind[]): RoadNetwork {
  const points: WorldPoint[] = [];
  for (let index = 0; index < network.points.length; index += 2) points.push({ x: network.points[index], z: network.points[index + 1] });
  const neighbours: RoadLink[][] = points.map(() => []);
  for (let link = 0; link < network.links.length / 2; link++) {
    const [from, to] = [network.links[link * 2], network.links[link * 2 + 1]];
    const halfWidth = network.linkHalfWidths[link];
    const clearHalfWidth = network.linkClearHalfWidths[link];
    const kind = network.linkKinds[link];
    if (!roadKinds.includes(kind)) continue;
    neighbours[from].push({ point: to, halfWidth, clearHalfWidth, kind });
    neighbours[to].push({ point: from, halfWidth, clearHalfWidth, kind });
  }
  return { points, neighbours };
}
