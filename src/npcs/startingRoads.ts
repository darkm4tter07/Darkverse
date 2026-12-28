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

  constructor({ points, neighbours }: RoadNetwork, isRight: (link: RoadLink) => boolean) {
    let metres = 0;
    neighbours.forEach((links, fromPoint) => {
      for (const link of links) {
        if (!isRight(link)) continue;
        metres += Math.hypot(points[link.point].x - points[fromPoint].x, points[link.point].z - points[fromPoint].z);
        this.stretches.push({ fromPoint, toPoint: link.point });
        this.metresUpTo.push(metres);
      }
    });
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
