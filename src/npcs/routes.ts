// Finds the way along the road network, for people and for traffic: the cheapest list of points
// from one point to another. Cost is metres of road, plus whatever the traveller dislikes.

import type { RoadLink, RoadNetwork } from './roadNetwork';

/** What a stretch of road costs this traveller, in metres (its length, or more if they'd rather not); Infinity for one they can't use. */
export type CostOfRoad = (fromPoint: number, link: RoadLink, lengthMetres: number) => number;

export class RouteFinder {
  private cheapest = new Float64Array();
  private cameFrom = new Int32Array();

  constructor(private readonly network: RoadNetwork) {}

  /** The points to walk through after `start`, ending with `goal`; null if there is no way, or none that costs less than `costAtMost`. */
  find(start: number, goal: number, costOf: CostOfRoad, costAtMost = Infinity): number[] | null {
    const { points, neighbours } = this.network;
    // The network grows as the player gets about the city.
    if (this.cheapest.length < points.length) [this.cheapest, this.cameFrom] = [new Float64Array(points.length), new Int32Array(points.length)];
    this.cheapest.fill(Infinity);
    this.cheapest[start] = 0;
    this.cameFrom[start] = -1;
    const straightLine = (point: number) => Math.hypot(points[goal].x - points[point].x, points[goal].z - points[point].z);
    // Points still to look at, the most promising first (a binary heap: each entry is no worse than the two below it).
    const waiting: Array<{ point: number; estimate: number }> = [{ point: start, estimate: straightLine(start) }];
    while (waiting.length > 0) {
      const { point, estimate } = takeBest(waiting);
      if (point === goal) return this.pathTo(goal);
      if (estimate > costAtMost) return null;
      // An older, dearer entry for a point that has since been reached more cheaply.
      if (estimate > this.cheapest[point] + straightLine(point) + 0.001) continue;
      for (const link of neighbours[point]) {
        const lengthMetres = Math.hypot(points[link.point].x - points[point].x, points[link.point].z - points[point].z);
        const cost = this.cheapest[point] + costOf(point, link, lengthMetres);
        if (cost >= this.cheapest[link.point]) continue;
        this.cheapest[link.point] = cost;
        this.cameFrom[link.point] = point;
        addWaiting(waiting, { point: link.point, estimate: cost + straightLine(link.point) });
      }
    }
    return null;
  }

  private pathTo(goal: number): number[] {
    const path: number[] = [];
    for (let point = goal; this.cameFrom[point] !== -1; point = this.cameFrom[point]) path.push(point);
    return path.reverse();
  }
}

function addWaiting(waiting: Array<{ point: number; estimate: number }>, entry: { point: number; estimate: number }): void {
  let place = waiting.push(entry) - 1;
  while (place > 0) {
    const above = (place - 1) >> 1;
    if (waiting[above].estimate <= entry.estimate) break;
    waiting[place] = waiting[above];
    place = above;
  }
  waiting[place] = entry;
}

function takeBest(waiting: Array<{ point: number; estimate: number }>): { point: number; estimate: number } {
  const best = waiting[0];
  const last = waiting.pop()!;
  if (waiting.length === 0) return best;
  let place = 0;
  for (;;) {
    let below = place * 2 + 1;
    if (below >= waiting.length) break;
    if (below + 1 < waiting.length && waiting[below + 1].estimate < waiting[below].estimate) below++;
    if (waiting[below].estimate >= last.estimate) break;
    waiting[place] = waiting[below];
    place = below;
  }
  waiting[place] = last;
  return best;
}
