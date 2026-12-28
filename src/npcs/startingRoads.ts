// The stretches of road a kind of vehicle may be put down on. A long stretch is picked more often than a short one, so
// that the traffic is as thick on a straight road as on a winding one, which has far more points on the map.

import type { SeededRandom } from '../world/seededRandom';
import type { RoadLink, RoadNetwork } from './roadNetwork';

export interface Stretch {
  fromPoint: number;
  toPoint: number;
}

export class StartingRoads {
  private readonly stretches: Stretch[] = [];
  /** How many metres of road there are up to the end of each stretch. */
  private readonly metresUpTo: number[] = [];

  /** `fromPoints`: only the stretches that begin at these; left out = all of them. */
  constructor({ points, neighbours }: RoadNetwork, isRight: (link: RoadLink) => boolean, fromPoints: Iterable<number> = points.keys()) {
    let metres = 0;
    for (const fromPoint of fromPoints) {
      for (const link of neighbours[fromPoint]) {
        if (!isRight(link)) continue;
        metres += Math.hypot(points[link.point].x - points[fromPoint].x, points[link.point].z - points[fromPoint].z);
        this.stretches.push({ fromPoint, toPoint: link.point });
        this.metresUpTo.push(metres);
      }
    }
  }

  get metres(): number {
    return this.metresUpTo.at(-1) ?? 0;
  }

  get areThere(): boolean {
    return this.stretches.length > 0;
  }

  pick(random: SeededRandom): Stretch {
    const metres = random.next() * this.metresUpTo[this.metresUpTo.length - 1];
    let [first, last] = [0, this.stretches.length - 1];
    while (first < last) {
      const middle = (first + last) >> 1;
      if (this.metresUpTo[middle] < metres) first = middle + 1;
      else last = middle;
    }
    return this.stretches[first];
  }
}
